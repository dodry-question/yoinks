# yoinks

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.svg">
  <img src="assets/logo-light.svg" alt="yoinks" width="288">
</picture>

yoink any video. paste. yoink. done.

Download videos from YouTube, X/Twitter, Instagram, Threads, TikTok and
1,800+ other sites — right from your terminal. Paste a url, pick a
resolution (or audio-only mp3), done. No popups, no fake download buttons,
no sketchy redirects.

<img src="assets/home.png" alt="yoinks home screen — paste a link and hit yoink" width="100%">

## Install

This is a maintained fork of the original `pablostanley/yoinks` (which has
been idle since July 2026 with 25 useful pull requests unmerged). It installs
the same way:

```sh
npm install -g github:dodry-question/yoinks
```

Upstream package, for reference:

```sh
npm install -g yoinks
```

Requires Node 18+. Everything else (yt-dlp, ffmpeg) is fetched or bundled
automatically.

### What this fork adds

- **Metadata and cover-art toggles** — `m` toggles tags, `p` toggles the
  cover in the format picker; the choice is remembered in
  `~/.config/yoinks/config.json`. Scriptable: `--metadata` /
  `--no-metadata`, `--thumbnail` / `--no-thumbnail`.
- **MP3 gets real id3 tags** (`title`, `artist`, `date`) plus the thumbnail
  as cover art. "Artist - Title" video titles are split into the two tags.
- **XDG Downloads folder** — respects `XDG_DOWNLOAD_DIR` from
  `~/.config/user-dirs.dirs` (e.g. `~/Загрузки`) instead of assuming
  `~/Downloads`. `-o <dir>` overrides it for one run.
- **Verified yt-dlp** — the binary downloaded on first run is checked against
  the release's `SHA2-256SUMS`; a failed check aborts instead of executing.
- **Fresh yt-dlp** — a system binary older than 60 days is not trusted; the
  bundled copy self-updates (`yt-dlp -U`) when stale.
- **YouTube 403 fallback** — retries probe/download through the `mweb` client
  when a PO-token-less URL returns HTTP 403.
- **Compatible output** — prefers H.264/AAC at the same resolution, so the
  mp4 opens in QuickTime, iOS and editors (AV1/VP9+Opus is still used when it
  is the only option).
- **No overwrites** — `[video id]` is part of the filename, so two videos
  called "video" cannot clobber each other.
- **Ctrl+V** pastes the system clipboard in the URL field.
- **Cleaner cancels** — `esc` removes `.part`, `.part-Frag*` and `.ytdl`
  leftovers immediately, not after a merge finishes.

## Usage

```sh
$ yoinks https://youtu.be/dQw4w9WgXcQ    # straight to the format picker
$ yoinks                                 # prompts for a url
$ yoinks --theme light                   # force the light palette
$ yoinks --no-metadata -o ~/Videos URL   # no tags, custom folder
```

yoinks takes over the terminal (full-screen, centered — and restores your
scrollback on exit). Pick a format with ↑/↓ (or j/k, or number keys) and
hit enter. `esc` goes back, `^c` quits. Or just use the mouse — the yoink
button, the format list and the footer hints are all clickable, and
clicking the logo takes you back home. Files are saved to your XDG Downloads
folder (usually `~/Downloads`; `-o` overrides it), and the file path is
printed to your terminal when you're done.

In the format picker, `m` switches tags on/off and `p` switches cover art
on/off — the current state is shown in the footer and saved for next time.

The default `auto` theme uses your terminal's own foreground and background,
so it follows light and dark terminal themes without guessing. Press `^t` or
click the theme control in the footer to cycle through `auto`, `light`, and
`dark` for the current session. Use `--theme auto`, `--theme light`, or
`--theme dark` to choose the starting theme for one launch.

<img src="assets/download-options.png" alt="yoinks format picker — resolutions with estimated file sizes, plus audio-only mp3" width="100%">

## How it works

- Powered by [yt-dlp](https://github.com/yt-dlp/yt-dlp). On first run,
  yoinks downloads the standalone yt-dlp binary to `~/.yoinks/bin` —
  no Python required — and verifies it against the release checksums. A
  recent system yt-dlp is used when available (older than 60 days is not).
- ffmpeg (needed for merging high-res streams and mp3 extraction) is found
  on your PATH, with `ffmpeg-static` as a bundled fallback.
- The UI is [Ink](https://github.com/vadimdemedes/ink) — React for the
  terminal.

## Development

```sh
npm install
npm run build        # bundle to dist/ with tsup
npm run dev          # rebuild on change
node dist/cli.js <url>
npm run typecheck
```

To try it as a global command without publishing: `npm link`, then run
`yoinks` anywhere.

## Roadmap

- [ ] `--best` / `--mp3` flags to skip the picker (scriptable mode)
- [x] `-o <dir>` to choose the output folder
- [ ] Playlist / thread-with-multiple-videos support
- [ ] Clipboard detection: launch bare and auto-suggest the url you copied
- [x] Self-update for the bundled yt-dlp binary (`yt-dlp -U`)
- [x] Publish to npm (`npm i -g yoinks` / `npx yoinks`)
- [ ] `curl yoinks.sh | sh` installer

## A note on fair use

yoinks is a personal-archiving tool. Downloading content may violate a
platform's terms of service — only download what you have the right to
keep, and be excellent to creators.

## License

[MIT](LICENSE)
