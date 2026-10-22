// Which pages a turn should screenshot beyond the configured list: the routes of the page files the diff touched.
// A change to app/controls/page.tsx is a change to /controls, whether or not whim.config.json lists it. Dynamic
// routes cannot be guessed; a configured URL that fits them is used, and otherwise the gap is reported so the user
// can add a concrete URL. Additive: `urls` in the config stays as it was.
const PAGE_FILE = /^(?:src\/)?app\/(.*?)(?:page|layout|template)\.(?:tsx|jsx|ts|js|mdx)$/;
const PAGES_FILE = /^(?:src\/)?pages\/(.+?)\.(?:tsx|jsx|ts|js|mdx)$/;

/** App Router segments to a URL path: route groups and parallel slots vanish; private folders are not pages. */
function segmentsOf(dir) {
  const segs = dir.split("/").filter(Boolean);
  if (segs.some((s) => s.startsWith("_"))) return null;
  return segs.filter((s) => !s.startsWith("(") && !s.startsWith("@"));
}

function dynamicToRegExp(segs) {
  const parts = segs.map((s) => {
    if (/^\[\[\.\.\..*\]\]$/.test(s)) return "(?:.*)";
    if (/^\[\.\.\..*\]$/.test(s)) return ".+";
    if (/^\[.*\]$/.test(s)) return "[^/]+";
    return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  });
  return new RegExp(`^/${parts.join("/")}/?$`);
}

/**
 * @param {string[]} changedPaths paths from the diff, repo-relative
 * @param {string[]} urls the configured capture URLs; the first one's origin is used for derived routes
 * @returns {{ urls: string[], notes: string[], dynamic: { path: string, route: string, regex: RegExp, example: string }[] }}
 *   URLs to add (none already configured), one note per page that could not be mapped, and the dynamic routes behind
 *   those notes so a link found on a captured page can still resolve them (resolveDynamic).
 */
export function routesFromPaths(changedPaths, urls = []) {
  let origin = "http://localhost:3000";
  const configured = [];
  for (const u of urls) {
    try { const parsed = new URL(u); configured.push(parsed); } catch {}
  }
  if (configured[0]) origin = configured[0].origin;
  const out = new Set();
  const notes = [];
  const dynamic = [];
  const seenRoutes = new Set();
  for (const raw of changedPaths) {
    const path = raw.replace(/\\/g, "/");
    let segs = null;
    const app = path.match(PAGE_FILE);
    const pages = !app && path.match(PAGES_FILE);
    if (app) segs = segmentsOf(app[1]);
    else if (pages) {
      const stem = pages[1];
      if (stem.startsWith("api/") || /^_app$|^_document$|^_error$/.test(stem)) continue;
      segs = stem.replace(/(^|\/)index$/, "").split("/").filter(Boolean);
    }
    if (!segs) continue;
    const route = "/" + segs.join("/");
    if (seenRoutes.has(route)) continue;
    seenRoutes.add(route);
    if (segs.some((s) => s.startsWith("["))) {
      const re = dynamicToRegExp(segs);
      const match = configured.find((u) => re.test(u.pathname));
      if (match) { out.add(match.href.replace(/\/$/, "") || match.href); continue; }
      const example = `${origin}/${segs.map((s) => (s.startsWith("[") ? `<${s.replace(/^\[+(\.\.\.)?|\]+$/g, "")}>` : s)).join("/")}`;
      notes.push(`${path} changed but no page was screenshotted: add a concrete URL for ${route} (for example ${example}) to urls in whim.config.json`);
      dynamic.push({ path, route, regex: re, example, origin });
      continue;
    }
    const url = origin + (route === "/" ? "" : route);
    if (configured.some((u) => u.origin === origin && (u.pathname.replace(/\/$/, "") || "/") === route)) continue;
    out.add(url);
  }
  return { urls: [...out], notes, dynamic };
}

/**
 * Dynamic routes resolved from links seen on the pages already captured: the first same-origin link whose path
 * fits the route is the page to screenshot. What no link fits keeps its note.
 * @param {{ path: string, route: string, regex: RegExp, example: string, origin: string }[]} dynamic
 * @param {string[]} links absolute URLs collected from captured pages
 */
export function resolveDynamic(dynamic, links) {
  const urls = [];
  const notes = [];
  const parsed = [];
  for (const l of links) {
    try { parsed.push(new URL(l)); } catch {}
  }
  for (const d of dynamic) {
    const hit = parsed.find((u) => u.origin === d.origin && d.regex.test(u.pathname));
    if (hit) urls.push(hit.origin + hit.pathname.replace(/\/$/, ""));
    else notes.push(`${d.path} changed but no page was screenshotted: add a concrete URL for ${d.route} (for example ${d.example}) to urls in whim.config.json`);
  }
  return { urls: [...new Set(urls)], notes };
}
