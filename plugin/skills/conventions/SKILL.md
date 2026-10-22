---
name: conventions
description: Conventions for projects tracked by Whim, the design-history tool. Use when editing UI, copy, colors or assets in a project that has a whim.config.json, so each prompt's design change gets a card of its own.
user-invocable: false
---

# Whim conventions

Whim records every prompt in this project: the prompt, what changed, and a screenshot of each tagged element on the pages listed in `whim.config.json`. These conventions make that history legible. Apply them whenever you touch the interface.

- **Buttons and form fields need no tag.** Whim captures every visible button, button-styled link, input, select and textarea as a pattern (one card per family, instances tiled). Tag the larger pieces around them.
- **Tag each meaningful piece of UI** with `data-whim="<slug>"` on its root element: `sidebar`, `logo`, `pricing-table`, `new-project-cta`. One tag per thing a person would want to compare across versions. Keep slugs stable once used; a renamed slug is a new subject.
- **Save explorations** in `/explorations/<subject>/`, one file per variant, when you produce several options (logo marks, icon sets, hero images).
- **Save palettes** as JSON in `/explorations/palette/`: `{"name": "...", "colors": {"primary": "#d70000"}}`. Keep token names stable so versions align.
- **Keep copy you are iterating on** in `.md` files or `copy.json`, so each revision is a version.
- When the user asks to restore a version and gives you a snapshot sha and a code block from Whim, change only that part.

Whim's viewer is a separate app that must be running (by default at http://localhost:3200) for captures to land; the plugin starts it when it knows where it lives, and captures wait in `.whim/queue/` otherwise. Whim is paused when `.whim/paused` reads `true`; `/whim status` says what it is doing. Never edit `.whim/`.

What leaves the machine: the prompt, the agent's last reply, the diff and changed files under `include`, and screenshots. Env files, keys and certificates never go, strings that look like credentials are replaced with `[redacted]`, and paths listed in `.whimignore` (one glob per line) are left out. `/whim dry-run` prints exactly what the next capture would send.
