# 🎧 EngLoop

**Master English by looping, slowing, and segmenting YouTube videos.**

EngLoop is a zero-dependency, single-page YouTube controller designed for English language learners. Paste any YouTube URL and gain fine-grained control over playback: slow down speech, loop tricky phrases, define reusable segments, and practice with built-in captions.

## Features

- **Variable speed** — drag the slider or click markers (0.25× – 2×) to slow down dense dialogue or speed through familiar passages.
- **A/B loop** — set point A and point B to repeat any region indefinitely. Great for shadowing pronunciation.
- **Named segments** — carve a video into reusable, color-coded segments. Click to jump, loop N times, or rename inline. Segments persist per-video in `localStorage`.
- **Interactive timeline** — click to seek; segments are rendered as colored bars; playhead updates at 10 Hz.
- **YouTube captions** — built-in caption track is auto-loaded (English when available).
- **Keyboard shortcuts** — Space, `[` / `]`, `←` / `→`, `A`, `B`, `Esc`.
- **Persistent state** — last loaded video and per-video segments are remembered across sessions.
- **Neo-Brutalist UI** — bold borders, hard-offset shadows, electric accents. No frameworks, no build step.

## Getting Started

EngLoop is a static site — no build, no install, no server required.

```bash
# Just open index.html in a browser
xdg-open index.html
```

Or serve it locally if you prefer (any static server works):

```bash
python3 -m http.server 8000
# then visit http://localhost:8000
```

## Usage

1. Paste a YouTube URL into the input at the top and hit **Load** (or press Enter).
2. Use the playback controls or keyboard shortcuts to navigate.
3. Drag the **Speed** slider or click a marker to change rate.
4. Press **A** then **B** at two points to start an A/B loop. **Esc** cancels.
5. Use the **Now** buttons in the Segments panel to capture the current time as start/end, then click **+ Add**.
6. Click a segment to play it, the 🔁 icon to loop it (with optional count), or ✕ to delete.

### Keyboard shortcuts

| Key | Action |
| --- | --- |
| `Space` | Play / Pause |
| `[` / `]` | Speed down / up |
| `←` / `→` | Skip 5s back / forward |
| `A` / `B` | Set A / B loop points |
| `Esc` | Cancel active loop |

## Project Structure

```
engloop/
├── index.html   # Markup and DOM scaffolding
├── app.js       # All application logic (IIFE, no modules)
├── style.css    # Neo-Brutalist theme + design tokens
└── README.md
```

## Tech

- Vanilla JavaScript (ES2017+), no framework, no bundler.
- [YouTube IFrame Player API](https://developers.google.com/youtube/iframe_api_reference) for playback control.
- `localStorage` for persistence (`engloop_lastVideoId`, `engloop_segments_<videoId>`).

## License

No license specified — treat as all rights reserved unless updated.
