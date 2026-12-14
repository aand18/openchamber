# QA: event-stream data-saver (PR-A branch)

This branch compresses the mobile event-stream downlink behind a default-off setting. It cuts the wire 2.6-8.3x on the shapes measured 2026-12-14 (thinking-heavy 8.3x flush-stream, tool-heavy ~4x estimate), with coalescing at 200 ms when the setting is on. Nothing here touches the production server, its config, or the installed app.

## What the branch changes

- Server: clients that announce `z=deflate-stream` on `/api/global/event/ws` receive every frame as a binary `[0x01][deflate]` message on a per-connection deflate-9 stream (context takeover across frames, `Z_SYNC_FLUSH` per message). Everyone else gets byte-identical plain frames (pinned in tests).
- Setting: `eventStreamDataSaver` in `settings.json` (server-wide, default off). Off: plain frames, 50 ms coalesce. On: compression for announcing clients, 200 ms coalesce. `OPENCHAMBER_EVENT_DELTA_COALESCE_MS` overrides the window in both directions.
- Client (every surface sharing `packages/ui`): announces the capability when its runtime has Compression Streams, and inflates tagged binary frames through one persistent `DecompressionStream('deflate-raw')` per connection. Text frames keep the old path.

## Isolation from production

Run the fork server with its own data dir, its own port, and its own OpenCode instance:

```bash
# dev mode (no build; fastest QA path)
cd /home/dev/openchamber/fork
OPENCHAMBER_DATA_DIR=/tmp/oc-qa-data bun run dev
# UI at http://localhost:5180, API proxied with ws:true

# or a packaged build (the fork checkout cannot build on this box:
# the stray /home/dev/node_modules breaks the server build's declaration
# emit with 27 bogus errors in untouched files; a /tmp worktree is clean)
git worktree add --detach /tmp/oc-qa feat/event-stream-data-saver
cd /tmp/oc-qa && bun install --frozen-lockfile
OPENCHAMBER_DATA_DIR=/tmp/oc-qa-data bun run build
OPENCHAMBER_DATA_DIR=/tmp/oc-qa-data OPENCHAMBER_PORT=3100 bun run start:web
```

Before steering, confirm the fork server's OpenCode is not the production one on :4096 (the startup log names its port; `ss -tlnp | grep <port>`). A separate `OPENCHAMBER_DATA_DIR` means a separate managed OpenCode; give that instance your provider config of choice (copying configs is your call; nothing in this packet does it for you).

## Turning the setting

`$OPENCHAMBER_DATA_DIR/settings.json`: `"eventStreamDataSaver": true`. The server watches the file, so no restart: new connections pick the setting up immediately, established connections keep the stream state they started with. Refresh the client page to reconnect. Off = remove the key or set `false`.

## Phone surface

- Hosted mobile: phone browser at `http://<host>:5180/mobile.html` (dev) or `http://<host>:3100/mobile.html` (packaged). It runs the same `packages/ui` sync code as the APK: capability announcement and inflate included.
- The installed app is never touched. An APK from `packages/mobile` would carry the same app id as the installed one and replace it; that is your call and outside this packet's default path.
- Direct LAN exercises the same frame path as the relay (compression is payload-level, inside the E2EE frame). A relay pass is an optional second round.

## GlassWire before/after protocol

1. Baseline, production untouched: phone on cellular, your usual 4-stream steering pattern, at least 10 minutes of active streaming. Record MB/min (the Dec 11 heavy window measured ~1 MB/min).
2. Fork, setting on: same pattern, same duration, against the fork server. Record MB/min.
3. Match window shape as closely as you can: thinking-heavy and tool-heavy windows compress differently (8.3x vs ~4x measured/estimated).
4. Expectation: ~1 MB/min down to roughly 120-380 KB/min. These are estimates from the 2026-12-14 capture; this run is the measurement.
5. UX check while steering: streaming feels the same (200 ms coalescing is under reading speed), and the first delta after a quiet spell still arrives at once.

## Regression gate (capture + analyze)

Both scripts are durable at `/home/dev/openchamber/repro/`:

```bash
# negotiated capture + inflate-equality gate (exit 0 = every frame inflated)
node /home/dev/openchamber/repro/capture-compressed.js ws://127.0.0.1:3100/api/global/event/ws 45000

# same script with the setting OFF measures the plain wire through the same path
```

`capture.js` (the older script) targets `:3000` and stays the production-side baseline tool. Gate criteria for the compressed run: exit 0; ratio (inflated/wire) at least ~4x tool-heavy, ~8x thinking-heavy; inflated frames saved to `/tmp/opencode/capture-compressed.ndjson` for eyeballing against a plain capture's type histogram and delta-text bytes.

Repo tests for the same behavior (run from the fork):

```bash
cd packages/web && bunx vitest run server/lib/event-stream   # 116 tests: protocol, compressor round trip, reconnect sequence, gate matrix
cd packages/ui && bun test src/sync/event-pipeline.test.ts src/sync/event-stream-ws-frames.test.ts
```

Replay/reconnect under compression is covered by the reconnect-sequence test (resume from a valid cursor, ordered, no loss or duplicates). Cursor semantics themselves are untouched by this branch.

## Rollback

Setting off (or key removed): new connections get plain frames and the 50 ms window; no restart needed. Or stop the fork server. Production was never a dependency of any step above.

## Known environment issues on this box (not branch bugs)

- The stray `/home/dev/node_modules` (old `@octokit` packages) breaks type-check and the server build from checkouts under `/home/dev`; `/tmp` worktrees are clean. Measured 2026-12-14; do not delete the home directory's `node_modules` without deciding that separately.
- Load-flaky timing tests (`controlClient.test.ts`, `event-pipeline.test.ts` "retries a WebSocket route", `spaces/host.test.js`) fail on unmodified main too under a full-suite run.

## Draft PR text (for user approval before anything is published)

Duplicate-issue search 2026-12-14: no existing issue for stream compression, a data-saver setting, or event-stream bandwidth; #1098 and #3737 (both closed) cover different mechanisms. No issue link; per CONTRIBUTING this is a feature PR judged on merits, and it names its product decisions above.

Title: `feat(event-stream): optional stream compression behind a data-saver setting`

> ## What and why
>
> On cellular, the event stream is the app's dominant data cost: the phone subscribes to the unscoped global event WebSocket, receives per-token deltas for every active session, and nothing compresses that path today. A measured capture of the production stream (498 frames / 205 KB, thinking-heavy window) showed 96-97% of the wire is repeated JSON structure, and a persistent deflate stream with a per-message flush takes it 8.3x smaller. Per-frame gzip only reaches 1.5x, and permessage-deflate as a socket extension cannot cross the relay tunnel, whose only real WS hop is server-to-host loopback, so the compression has to sit inside the frame.
>
> This adds an opt-in data-saver. A client that announces `z=deflate-stream` and has Compression Streams in its runtime receives event-stream frames as tagged binary messages on a per-connection deflate-9 stream with context takeover and `Z_SYNC_FLUSH` per message. The server honors the announcement only while the new server-wide `eventStreamDataSaver` setting is on (default off). With the setting off, or a client that does not announce, frames are byte-identical to today. The same setting raises the delta-coalesce window from 50 ms to 200 ms; `OPENCHAMBER_EVENT_DELTA_COALESCE_MS` still overrides. 200 ms of delivery pacing is under reading speed, so streaming feels the same, and the first delta after a quiet spell still arrives at once.
>
> Product decisions this carries: a new default-off server setting, and a new wire capability. Deliberately untouched: SSE fallback, event IDs, fan-out scoping.
>
> ## Affected surfaces
>
> | Runtime | What you ran and saw |
> |---|---|
> | Web | <QA result: dev instance, setting on, steered a session; deltas streamed identically; capture-compressed gate exit 0 at NxB> |
> | Desktop (Electron) | Same code as web, runs there (packages/ui sync). Not run separately in QA. |
> | VS Code | Does not run here: VS Code uses the SSE transport, which this branch does not touch. |
> | Hosted mobile | <QA result: /mobile.html at phone viewport; compressed frames inflate in the WebView> |
> | Capacitor mobile | Same code as hosted mobile, runs there (the APK bundles packages/ui). QA ran the hosted surface; the installed app was never touched. |
> | Relay | Payload-level compression crosses the tunnel inside the E2EE frame. <QA result: relay pass or direct-LAN note> |
>
> ## Validation
>
> | Check | Result |
> |---|---|
> | `bunx vitest run server/lib/event-stream` (packages/web) | 116/116: plain-frame pin for uncapable clients, compressor round trip on a recorded-shape fixture (11.7x wire, 12.6 B/msg flush overhead), reconnect sequence with a valid cursor, setting gate matrix |
> | `bun test src/sync/event-pipeline.test.ts src/sync/event-stream-ws-frames.test.ts` (packages/ui) | 45/45: a pipeline fed real server-compressor bytes delivers events identical to a plain feed |
> | `node repro/capture-compressed.js` (45 s window) | <QA result: exit 0, ratio Nx> |
> | type-check, lint, ratchet, file size | Clean from a /tmp worktree. The fork checkout's server type-check shows 27 errors in untouched github/git files caused by a stray `/home/dev/node_modules` on the test box (old @octokit types); the same diff checks clean in an isolated worktree. |
>
> **Live run:** <QA result: runtime, OS, what you saw; ordinary breaks: reconnect mid-stream, setting toggled live, old client unaffected>
>
> ## Visual evidence
>
> No visible change by design: the wire format changes, the rendered stream does not. Streaming, reconnect, and coalescing behavior are covered by the tests and the live run above.
>
> ## Known problems
>
> None. (QA.md is fork scaffolding and is deleted from the diff before this opens upstream.)

## Before an upstream PR

Delete this `QA.md` from the diff: it is fork QA scaffolding, not product documentation.