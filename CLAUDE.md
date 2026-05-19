# CLAUDE.md

Guidance for Claude Code when working in this repo.

## What this is

EngLoop is a **static, single-page** YouTube controller for English learners. Three source files, no build step, no dependencies beyond the YouTube IFrame API loaded from a `<script>` tag.

```
index.html   # markup
app.js       # one IIFE; all logic
style.css    # Neo-Brutalist theme via CSS custom properties
```

## Running

There is no build, install, or test command. To try changes, open `index.html` directly in a browser, or run any static server (`python3 -m http.server 8000`). The YouTube IFrame API requires the page be served over `http(s)://` or `file://` — both work.

## Architecture notes

- **Single IIFE in `app.js`.** All state lives on one `state` object at the top. DOM handles are cached in `els`. There are no modules — keep it that way unless explicitly asked to introduce a build step.
- **Update loop runs at 100ms** (`startUpdateLoop` → `updateTick`). It drives the timeline playhead, AB-loop snap-back, segment-loop snap-back, and active-segment highlighting. New time-dependent behaviors should live in `updateTick`, not new intervals.
- **YouTube IFrame API** is loaded async; `window.onYouTubeIframeAPIReady` is the entry point. The player is created lazily on first **Load** click via `loadVideo()`.
- **Persistence** is `localStorage` only:
  - `engloop_lastVideoId` — the most recently loaded video ID
  - `engloop_segments_<videoId>` — per-video segment array (JSON)
- **Segments** are plain `{ name, start, end, color }`. Colors cycle through `SEGMENT_COLORS` by index.
- **Two looping modes** — AB loop (`state.abLoop`) and segment loop (`state.loopingSegmentIndex`) — are mutually exclusive in practice; starting one cancels the other. Preserve that invariant.
- **Keyboard shortcuts** are bound globally but bail out when the event target is an `INPUT` or `TEXTAREA`. Add new shortcuts to the `keydown` switch in `app.js`.

## Styling

`style.css` is a Neo-Brutalist theme: hard 2–4px black borders, hard-offset shadows (`Xpx Xpx 0 0 #000`), zero border-radius, electric orange accent (`#FF5C00`). All design tokens are CSS custom properties under `:root` — prefer adjusting tokens over hard-coding values. Fonts come from Google Fonts (Space Grotesk / Archivo Black / JetBrains Mono).

## Conventions

- Vanilla JS, no frameworks. Don't introduce React, jQuery, build tooling, or a package manager without being asked.
- Keep DOM lookups going through `els` (cached at startup) rather than ad-hoc `querySelector` calls in hot paths.
- New user-facing events should go through `showToast(msg, type)` rather than `alert()` / `console.log`.
- Time formatting: use `formatTime` (clock) and `formatDuration` (human) — don't reimplement.
- Time parsing from user input: `parseTimeInput` accepts `S`, `M:SS`, or `H:MM:SS`.

## What to avoid

- Don't add a build step, framework, or dependency manager unless explicitly requested.
- Don't break the no-modules, single-IIFE structure of `app.js`.
- Don't add error handling, validation, or abstractions beyond what the task requires.
