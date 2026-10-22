// Element capture (hour-5 spike): open the configured localhost URL in Playwright and, for every
// [data-whim] element, save a screenshot plus a DOM snapshot (its rendered HTML and the page's CSS).
// Optional: if Playwright is not installed in the tracked project, capture is skipped silently.
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const MAX_ELEMENT_HEIGHT = 1600;
const MAX_SCREENSHOT_BYTES = 2_500_000;

export async function captureElements(cwd, url, { timeoutMs = 20_000 } = {}) {
  const chromium = loadChromium(cwd);
  if (!chromium) {
    return { elements: [], skipped: "no screenshots: the browser is not installed yet. Whim installs it in the background when a session starts (~/.whim/browser); /whim status shows progress." };
  }
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
    try {
      await page.goto(url, { waitUntil: "networkidle", timeout: timeoutMs });
    } catch (e) {
      // A dev server with a retry loop (HMR after a stale cache, long polling) never goes idle, yet the page is
      // there. Settle briefly and capture what rendered rather than lose the turn's screenshots.
      if (!/Timeout/i.test(String(e?.message ?? e))) throw e;
      await page.waitForLoadState("load", { timeout: 5_000 }).catch(() => {});
      await page.waitForTimeout(1_500);
    }
    await page.evaluate(() => document.fonts?.ready);
    const title = await page.title().catch(() => "");

    // Page CSS once: same-origin sheets are read as text; others are fetched.
    const css = await page.evaluate(async () => {
      const parts = [];
      for (const sheet of Array.from(document.styleSheets)) {
        try {
          parts.push(Array.from(sheet.cssRules).map((r) => r.cssText).join("\n"));
        } catch {
          if (sheet.href) {
            try { parts.push(await (await fetch(sheet.href)).text()); } catch {}
          }
        }
      }
      return parts.join("\n\n");
    });

    // Fonts referenced by @font-face: fetched once here (the server cannot reach localhost),
    // uploaded by content hash on ingest, and referenced by placeholder until then.
    const fonts = [];
    const seen = new Map();
    let cssOut = "";
    let last = 0;
    for (const m of css.matchAll(/@font-face\s*\{[^}]*\}/g)) {
      cssOut += css.slice(last, m.index);
      const family = (m[0].match(/font-family:\s*["']?([^;"']+)/) || [])[1] || "unknown";
      let block = m[0];
      for (const u of block.matchAll(/url\((['"]?)([^)'"]+)\1\)/g)) {
        const abs = new URL(u[2], url).href;
        let hash = seen.get(abs);
        if (!hash) {
          try {
            const res = await page.request.get(abs, { timeout: 10_000 });
            if (!res.ok()) continue;
            const body = await res.body();
            if (body.length > 3_000_000 || fonts.length >= 12) continue;
            hash = createHash("sha256").update(body).digest("hex");
            seen.set(abs, hash);
            fonts.push({ hash, family: family.trim(), mime: res.headers()["content-type"] || "font/woff2", data: body.toString("base64") });
          } catch {
            continue;
          }
        }
        block = block.replace(u[0], `url(whim-font:${hash})`);
      }
      cssOut += block;
      last = m.index + m[0].length;
    }
    cssOut += css.slice(last);

    // Root classes carry font variables (next/font) and theme tokens; the snapshot needs them to resolve.
    const roots = await page.evaluate(() => ({
      htmlClass: document.documentElement.className,
      htmlStyle: document.documentElement.getAttribute("style") || "",
      bodyClass: document.body.className,
    }));

    const handles = await page.$$("[data-whim]");
    // Zero tagged elements is not success: it is either an untagged page or another app on this port.
    const warning = handles.length ? null : `no data-whim elements on ${url}${title ? ` (title: ${JSON.stringify(title)})` : ""}`;
    const elements = [];
    const captured = new Set();
    for (const h of handles) {
      const slug = await h.getAttribute("data-whim");
      // One capture per slug per page: a list of fifty cards tagged alike is one subject, not fifty.
      if (!slug || captured.has(slug)) continue;
      captured.add(slug);
      const box = await h.boundingBox();
      if (!box || box.width < 2 || box.height < 2) continue;
      // A feed or a long grid can run thousands of pixels tall. The top MAX_ELEMENT_HEIGHT is what a card can show
      // anyway, and one prompt's upload must stay under the ingest limit (4.5 MB on Vercel), so tall elements are clipped.
      // The clip is taken from the full page: a tall element that starts below the fold is outside the viewport,
      // and a viewport-only clip there fails and took every other capture on the page down with it.
      const clipped = box.height > MAX_ELEMENT_HEIGHT;
      const png = clipped
        ? await page.screenshot({ type: "png", fullPage: true, clip: { x: box.x, y: box.y, width: box.width, height: MAX_ELEMENT_HEIGHT } })
        : await h.screenshot({ type: "png" });
      if (png.length > MAX_SCREENSHOT_BYTES) continue;
      const html = await h.evaluate((el) => el.outerHTML);
      elements.push({
        slug,
        screenshot: png.toString("base64"),
        hash: createHash("sha256").update(png).digest("hex"),
        html: html.slice(0, 400_000),
        width: Math.round(box.width),
        height: Math.round(clipped ? MAX_ELEMENT_HEIGHT : box.height),
      });
    }
    const patterns = await capturePatterns(page);
    // Same-origin links on the page: how a dynamic route that changed finds a concrete page to screenshot.
    const links = await page.evaluate(() => [...new Set([...document.querySelectorAll("a[href]")].map((a) => a.href).filter((h) => h.startsWith(location.origin)))].slice(0, 200)).catch(() => []);
    return { elements, patterns, links, css: cssOut.slice(0, 600_000), fonts, roots, pageUrl: url, title, warning };
  } finally {
    await browser.close();
  }
}

const MAX_INSTANCES_PER_PATTERN = 12;
const MAX_PATTERN_INSTANCES = 48;

/**
 * UI primitives, captured without a tag: buttons (and links styled like them), fields, selects, text areas. Every
 * visible instance on the page is screenshotted; identical renders collapse into one with a count; the rest travel
 * as a pattern with a reserved slug. Whim's own UI (data-whim="whim-*") and the Next.js overlay are skipped.
 */
async function capturePatterns(page) {
  const found = await page.evaluate(({ perPattern, total }) => {
    const alpha = (c) => {
      if (!c || c === "transparent") return 0;
      const m = c.match(/^(?:rgba?|hsla?|color)\(([^)]+)\)$/);
      if (!m) return 1;
      const parts = m[1].split(/[\s,/]+/).filter(Boolean);
      const last = parts[parts.length - 1];
      return parts.length >= 4 ? (last.endsWith("%") ? parseFloat(last) / 100 : parseFloat(last)) : 1;
    };
    // A link rendered as a button: a visible border or background, and the shape of a button (compact, no media).
    // A card that is one big link has a border too, and is a component, not a button.
    const buttonLike = (el) => {
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      if (r.height > 96 || r.width > 480) return false;
      if (el.querySelector("img, picture, video, canvas, iframe")) return false;
      if ((el.textContent || "").trim().length > 80) return false;
      const border = parseFloat(cs.borderTopWidth) > 0 && cs.borderTopStyle !== "none" && alpha(cs.borderTopColor) > 0;
      return border || alpha(cs.backgroundColor) > 0;
    };
    const visible = (el) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return r.width >= 2 && r.height >= 2 && cs.visibility !== "hidden" && cs.display !== "none" && cs.opacity !== "0";
    };
    const out = [];
    const counts = {};
    let i = 0;
    for (const el of document.querySelectorAll('button, [role="button"], input, select, textarea, a')) {
      if (out.length >= total) break;
      const tag = el.tagName.toLowerCase();
      let slug;
      if (tag === "button" || el.getAttribute("role") === "button") slug = "button";
      else if (tag === "a") { if (!buttonLike(el)) continue; slug = "button"; }
      else if (tag === "input") {
        const t = (el.getAttribute("type") || "text").toLowerCase();
        if (t === "hidden") continue;
        slug = t === "checkbox" ? "checkbox" : t === "radio" ? "radio" : t === "range" ? "range" : ["submit", "button", "reset", "image"].includes(t) ? "button" : "input";
      } else slug = tag;
      if (!visible(el) || el.closest('[data-whim^="whim-"], nextjs-portal, [data-nextjs-toast]')) continue;
      if ((counts[slug] = (counts[slug] || 0) + 1) > perPattern) continue;
      el.setAttribute("data-whim-prim", String(i));
      out.push({ idx: i++, slug });
    }
    return out;
  }, { perPattern: MAX_INSTANCES_PER_PATTERN, total: MAX_PATTERN_INSTANCES });
  const bySlug = new Map();
  for (const { idx, slug } of found) {
    const h = await page.$(`[data-whim-prim="${idx}"]`);
    if (!h) continue;
    try {
      const box = await h.boundingBox();
      if (!box || box.width < 2 || box.height < 2 || box.height > MAX_ELEMENT_HEIGHT) continue;
      const png = await h.screenshot({ type: "png" });
      if (png.length > MAX_SCREENSHOT_BYTES) continue;
      const hash = createHash("sha256").update(png).digest("hex");
      const html = (await h.evaluate((el) => el.outerHTML)).replace(/\s*data-whim-prim="\d+"/, "").slice(0, 40_000);
      const list = bySlug.get(slug) ?? [];
      const same = list.find((x) => x.hash === hash);
      if (same) same.count++;
      else list.push({ hash, screenshot: png.toString("base64"), html, width: Math.round(box.width), height: Math.round(box.height), count: 1 });
      bySlug.set(slug, list);
    } catch {
      // One element failing to screenshot (detached, moved) must not take the pattern down.
    }
  }
  return [...bySlug].map(([slug, instances]) => ({ slug, instances }));
}

/**
 * A contact sheet per pattern: its distinct renders tiled on one neutral sheet, so a version card shows the whole
 * family at once. Rendered by the browser from the screenshots already taken, one launch for every pattern.
 */
export async function contactSheets(cwd, patterns) {
  const chromium = loadChromium(cwd);
  if (!chromium || !patterns.length) return new Map();
  const browser = await chromium.launch();
  const sheets = new Map();
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 }, deviceScaleFactor: 2 });
    for (const p of patterns) {
      try {
        const tiles = p.instances
          .map((i) => `<div class="t"><img src="data:image/png;base64,${i.screenshot}" width="${i.width}" height="${i.height}" alt="">${i.count > 1 ? `<span class="n">×${i.count}</span>` : ""}</div>`)
          .join("");
        await page.setContent(
          `<!doctype html><html><head><style>html,body{margin:0}body{display:inline-block;background:#f4f4f5}#s{display:flex;flex-wrap:wrap;gap:20px;padding:20px;max-width:1160px;align-items:flex-start}.t{position:relative;display:inline-block}.t img{display:block}.n{position:absolute;right:-6px;top:-10px;font:600 11px/1 ui-sans-serif,system-ui,sans-serif;color:#52525b;background:#fff;border:1px solid #e4e4e7;border-radius:999px;padding:3px 6px}</style></head><body><div id="s">${tiles}</div></body></html>`,
          { waitUntil: "load" },
        );
        const h = await page.$("body");
        const box = await h.boundingBox();
        const png = await h.screenshot({ type: "png" });
        if (png.length <= MAX_SCREENSHOT_BYTES) sheets.set(p.slug, { screenshot: png.toString("base64"), width: Math.round(box.width), height: Math.round(box.height) });
      } catch {}
    }
  } finally {
    await browser.close();
  }
  return sheets;
}

/** Playwright from the tracked project if it has one, else the shared install under ~/.whim/browser. */
function loadChromium(cwd) {
  for (const base of [cwd, join(homedir(), ".whim", "browser")]) {
    if (!existsSync(join(base, "node_modules", "playwright"))) continue;
    try {
      const { chromium } = createRequire(join(base, "package.json"))("playwright");
      const exe = chromium.executablePath();
      if (exe && existsSync(exe)) return chromium;
    } catch {}
  }
  return null;
}
