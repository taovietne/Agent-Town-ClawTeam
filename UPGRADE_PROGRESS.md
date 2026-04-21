# Agent Town Upgrade Progress

## Current release

- Release tag: `agent-town-v1.0`
- Code version: `1.0.0`
- Project path: `/home/dell/agent-town-clean`

## What has been updated

### OpenClaw compatibility and connection flow

- Switched Agent Town runtime connection model to behave like `openclaw-control-ui`.
- User-entered gateway URL remains raw (for example `ws://127.0.0.1:18789`), while runtime connects through same-origin backend proxy.
- Fixed OpenClaw session identity/mode so the session is treated as operator UI instead of an unbound backend client.
- Fixed granted scope parsing from OpenClaw `hello-ok` payload/snapshot.
- Removed unsupported `chat.send` fields (`seatLabel`, `seatRole`) that OpenClaw rejects.

### Logging and diagnostics

- Added verbose structured logging for:
  - chat submit flow
  - task routing and dispatch
  - gateway request/response/error frames
  - gateway handler events
- Added browser debug event bus surface:
  - `window.__AGENT_TOWN_EVENT_BUS__`

### Session history

- Replaced truncated `sessions.preview` history lane with full `chat.history` loading for old sessions.
- Added mapping for full OpenClaw history blocks, including:
  - text
  - thinking
  - tool calls
  - tool results
- Expanded session history modal data source so remote sessions are no longer hidden behind local task-only filtering.

### Seat/avatar agent assignment persistence

- Added backend persistence for seat configs at:
  - `~/.openclaw/agent-town/seat-configs.json`
- Added API routes:
  - `GET /api/internal/seat-configs`
  - `POST /api/internal/seat-configs`
- Wired frontend bootstrap/save flow to backend persistence.
- Fixed startup bug where empty seat state could overwrite backend config with `[]`.

## Operational notes

- App runs from:
  - `node /home/dell/agent-town-clean/server.prod.mjs`
- Default local URL:
  - `http://127.0.0.1:3000`

## Upgrade journal policy

For every future upgrade:

1. append the release tag and version
2. list code-path changes
3. list migration or compatibility notes
4. record verification results
5. never replace old entries; append new sections only
