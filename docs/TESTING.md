# Testing

Tests use [Vitest](https://vitest.dev/) with `happy-dom` and [Testing Library](https://testing-library.com/). New behaviour starts with a failing test (see [CONTRIBUTING](../CONTRIBUTING.md#workflow)).

## Commands

```bash
npm test                     # watch mode
npm run test:unit            # unit tests once
npm run test:integration     # integration tests once
npm run test:coverage        # all tests with v8 coverage of src/ (text, coverage/index.html); fails below the thresholds
npx vitest run tests/unit/torrent.test.ts   # one file
npx vitest run -t "seek"                    # tests whose name matches
```

## Layout

| File | Covers |
| --- | --- |
| `tests/unit/torrent.test.ts` | Magnet link validation |
| `tests/unit/video-files.test.ts` | Video extensions and the choice of the file to play first: samples, extras, series |
| `tests/unit/torrent-magnet-load.test.ts` | The load contract with a mocked WebTorrent: TCP-only client, DHT bootstrap list, fallback trackers, timeout and removal, settling exactly once, stopping before re-adding |
| `tests/unit/corrupt-peers.test.ts` | Smart ban with EventEmitter fakes: a corrupt block is banned, an honest co-contributor and duplicate good blocks are not, no store read when digests agree, web seeds ignored, a read error bans no one, the tracked-piece cap, a wire that joins before the pieces exist |
| `tests/unit/peer-ban-list.test.ts` | Ban list address normalisation (brackets, IPv4-mapped IPv6, case) and the host of a peer address |
| `tests/unit/torrent-peer-ban.test.ts` | The engine's bans with a mocked WebTorrent: `client.blocked`, a banned wire destroyed, a banned peer not reconnected, bans kept across torrents but not across engines |
| `tests/integration/corrupt-peers.test.ts` | A real WebTorrent leecher, an honest seed and a peer that serves altered blocks: the liar is banned and never reconnected, the file reads back byte for byte, the honest seed stays, the ban holds for a second torrent but not for a new engine. The disconnect is watched on the leecher's socket, since macOS may tell the other side seconds later; public trackers are off (about a minute) |
| `tests/unit/torrent-optimization.test.ts` | Piece selection: file deselection, piece windows, critical and sequential ranges, episode switching, seek reprioritisation |
| `tests/unit/torrent-server.test.ts` | The streaming server binds to loopback only; a local file is served with byte ranges and replaces a loaded torrent; a server stopped or replaced before it starts listening reports nothing |
| `tests/unit/local-video.test.ts` | Opening a file on disk: range reads, and refusing relative paths, non-video files, directories and missing files |
| `tests/integration/local-file-playback.test.ts` | Real media end to end: a generated MKV with AC3 audio is probed, needs transcoding and streams out of ffmpeg as Matroska; a generated 10-bit HEVC clip is converted to H.264 at 1080p |
| `tests/unit/fetch-ffmpeg.test.ts` | `scripts/fetch-ffmpeg.mjs`: the asset chosen per platform, checksum refusal, unpacking only ffmpeg and ffprobe, skipping a download that is already installed |
| `tests/unit/media-tools.test.ts` | Where the bundled ffmpeg and ffprobe are: `vendor/ffmpeg` in development, the resources folder when installed, `.exe` on Windows |
| `tests/unit/video-conversion.test.ts` | Dolby Vision profile 5 detection from ffprobe JSON (the probed Netflix file, profile 8.1, SDR, H.264, no video), the 1080p size cap, VideoToolbox decoding on macOS only, and the ffmpeg arguments per platform |
| `tests/unit/torrent-conversion.test.ts` | The converted stream with ffmpeg replaced by a double: the URL the player gets, the input and output options ffmpeg receives with and without audio track and start time, and the fallback when the conversion cannot start |
| `tests/integration/open-local-file.test.tsx` | Dropping or picking a video or `.torrent`, routing each to its IPC call, and the status bar of a local file |
| `tests/unit/storage.test.ts` | Temp directory creation and cleanup, size and free-space checks, and stale-session cleanup that keeps live sessions (`session.pid`) |
| `tests/unit/launch-args.test.ts` | Picking the file to open out of `argv` (packaged and development, flags, relative paths) |
| `tests/unit/window-reveal.test.ts` | Bringing the window forward: restore, show, focus |
| `tests/unit/file-associations.test.ts` | `build.fileAssociations` equals `VIDEO_EXTENSIONS` plus `torrent`, as viewer |
| `tests/unit/utils.test.ts` | Speed and size formatting; magnet link validation |
| `tests/unit/time-format.test.ts` | `formatClock()`: `mm:ss` under an hour, `hh:mm:ss` from an hour, the format following the video's length, fractions, unknown and negative values |
| `tests/integration/time-display.test.tsx` | The control bar's time for a video under an hour and one of an hour or more |
| `tests/unit/icon.test.ts` | Icon geometry, the ICO encoder, and drift between `build/icon.svg` and the design code |
| `tests/unit/coverage-summary.test.ts` | The coverage table published in the CI run summary |
| `tests/unit/release.test.ts` | Release helpers: version bumps, cutting `[Unreleased]` into a version section, release notes |
| `tests/integration/ipc.test.ts` | Renderer-side calls through the `electronAPI` bridge |
| `tests/integration/components.test.tsx` | `TorrentInput` and `StatusBar` behaviour, including the speed colour |
| `tests/integration/videoplayer.test.tsx` | `VideoPlayer`: click and <kbd>Space</kbd> to play, seeking, episode selection, subtitles, audio track menu, auto-hiding controls |
| `tests/integration/titlebar-drag.test.tsx` | Drag versus click on the title strip |
| `tests/unit/window-fullscreen.test.ts` | Forwarding window fullscreen changes to the renderer |
| `tests/integration/statusbar-fullscreen.test.tsx` | Status bar hidden in window fullscreen; the video container can shrink so the status bar is never pushed off-screen |
| `tests/unit/ipc-handlers.test.ts` | IPC handlers: `window:setFullscreen`, `app:openExternal` refusing non-web URLs, `media:openFile` |
| `tests/unit/external-url.test.ts` | The URL scheme allow-list for opening links outside the app |
| `tests/integration/escape-fullscreen.test.tsx` | The ⛶ button toggles window fullscreen; <kbd>Esc</kbd> leaves it, but closes an open subtitle or audio menu first |
| `tests/integration/error-dismiss.test.tsx` | Error banner close button, hover pause and auto-dismiss timers |
| `tests/unit/remote-server.test.ts` | The phone remote's server over real HTTP on loopback: off until started, token, `Host` and `Origin` checks, rate limit, commands, event stream, security headers and CSP nonce, token expiry and swapping, `.local` Host, port fallback |
| `tests/unit/remote-control.test.ts` | `RemoteControl`: pairing links, QR code, the same link across off/on and restarts, 30-day expiry, Reset link, the `.local` link, port-changed flag, overlapping calls; `startRemoteAtLaunch()` |
| `tests/unit/remote-token-store.test.ts` | `RemoteTokenStore`: reuse, new token when missing, corrupt, malformed, future or 30 days old (injected clock), reset |
| `tests/unit/remote-page.test.ts` | The phone page's script: *Reconnecting…*, *link expired or was reset* (401) and *Remote control is off* |
| `tests/unit/rate-limiter.test.ts` | Fixed-window request limit per key, and expired windows being forgotten |
| `tests/unit/remote.test.ts` | Parsing of remote commands and player state, which are untrusted input |
| `tests/unit/network.test.ts` | Which local addresses are offered to the phone, and in what order |
| `tests/integration/remote-control.test.tsx` | The remote control dialog, *Remote on* in the status bar, a phone's play/pause command, and the state sent to the phone, the link's expiry, Reset link, the port warning and the start-at-launch checkbox |

`tests/helpers/electron-api.ts` provides `mockElectronAPI()`, a complete `electronAPI` mock for rendering `<App />` with helpers that deliver main-process events. `tests/setup.ts` installs a default mocked `window.electronAPI` and a `File` subclass with a `path` property for drag-and-drop tests. Main-process tests mock `electron` and, where needed, `webtorrent` with `vi.mock`; no test goes beyond the loopback interface.

ffprobe and ffmpeg are not mocked. Tests that need them run the bundled binaries on real media generated with the same ffmpeg (`local-file-playback.test.ts`; `npm install` fetches it into `vendor/ffmpeg`) and allow for a slow cold start on CI runners. Tests that are only about the server read its address directly instead of waiting for the probe. Temporary fixtures must not be named `saltplayer-*`: `StorageManager` deletes such folders as stale sessions, also while a parallel test uses them.

## Conventions

- Test behaviour through public methods and rendered output, not private state.
- One behaviour per test, named as a sentence: `it('keeps controls visible while paused')`.
- Use fake timers (`vi.useFakeTimers()`) for timeouts and intervals instead of real waiting.
- Drive the UI through Testing Library (`userEvent`, `fireEvent`), not raw `dispatchEvent`, so React updates happen inside `act()`. `tests/setup.ts` turns React's "not wrapped in act(...)" warning into a test failure.
- A bug fix includes the test that would have caught it.

## Continuous integration

`.github/workflows/test.yml` runs on every push to `master` and every pull request:

- **test:** unit and integration tests on Ubuntu, macOS and Windows with Node 18 and 20. On Ubuntu with Node 20 it also runs `npm run test:coverage`, which fails if coverage of `src/` drops below the thresholds in `vitest.config.ts` (lines and statements 60%, functions 55%, branches 75%), and writes the coverage table to the run's summary page (`scripts/coverage-summary.mjs`). Raise the thresholds when coverage grows.
- **build:** after the tests pass, the app is built and packaged (without publishing) on all three platforms. Linux packaging runs on `ubuntu-24.04`, not `ubuntu-latest`: on Ubuntu 26.04 the RPM target fails inside the `fpm` that electron-builder 24 downloads ([#117](https://github.com/knrerikh/saltplayer/issues/117)).

Dependencies are installed with `scripts/ci-install.sh`, which retries `npm ci` up to three times: downloads from GitHub during install (Electron, prebuilt native modules such as `node-datachannel`) fail now and then with 5xx errors. The test matrix does not fail fast, so one flaky job shows as one red job instead of cancelling the others.

The release workflow runs the same tests before publishing; see [Deployment](DEPLOYMENT.md).

## Manual smoke test before a release

Automated tests mock WebTorrent and ffmpeg. Before tagging a release, check the packaged app with a legal multi-episode torrent, for example public-domain or Creative Commons content.

1. **Load a magnet.** Playback starts within seconds; the status bar shows peers and speed.
2. **Selective download.** In a multi-file torrent only the current episode downloads; switching episode moves the download to the new one.
3. **Seek.** Seeking to ~30–40% resumes quickly in both an MP4 and an MKV.
4. **Transcoded audio.** An MKV with AC3/E-AC3/DTS audio plays with sound; switching audio track resumes from the same position.
5. **Subtitles.** An embedded subtitle track can be enabled and switched.
6. **Controls.** Controls and cursor hide after 2.5 s of playback without movement; the window can be dragged by the title strip; a click on the strip toggles playback.
7. **Cleanup.** After quitting, no `saltplayer-*` folder remains in the system temp directory.

In development (`npm run dev`), the main process logs the chosen piece window, for example `File pieces: 0 to 1999 (total: 2000)` and `Critical pieces: 10, Sequential: 1990`.
