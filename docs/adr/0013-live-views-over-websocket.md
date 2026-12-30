# ADR-0013: Live views over WebSocket: one endpoint, its own checks, a screencast only while watched

| Field | Value |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-12-30 |

## Context
Two screens show a remote browser as it works. Run detail shows a run's browser step while it runs, read-only. The recorder shows the page being recorded, and the person drives it with their own mouse and keyboard. Four forces shape how the picture gets there:

- **Pictures are binary and frequent.** A page changes many times a second while someone types or scrolls.
- **The recorder needs input going the other way:** clicks, wheel, keys and pasted text, in the order they were made.
- **The API's checks don't apply.** Express never sees a WebSocket upgrade, so the session, workspace and permission checks every route gets (ADR-0006, ADR-0009) don't run by themselves.
- **Watching costs the server.** A screencast keeps Chromium encoding JPEGs for as long as it runs, and a run usually has no one watching it.

## Decision
- **One WebSocket endpoint for both views.** `/api/live/runs/:id?workspace=<id>` and `/api/live/recordings/:id?workspace=<id>`. The workspace is in the address because a browser can't set headers on a WebSocket.
- **Messages.**
  - The server sends binary JPEG frames, plus JSON text messages: `waiting` (the run hasn't reached a browser step yet), `page` with its `url` (the page shown, or its address, changed) and `ended`.
  - A recording's viewer sends `{type:'mouse'}` (move, down, up and wheel, at the page's own 1280×800 coordinates), `{type:'key'}` (down and up) and `{type:'text'}` (typed or pasted characters). The server checks each message and drops anything else. It applies them as real Playwright input, in the order sent, so the recorder's capture script sees them like any other input.
  - A run's view is read-only: what its viewer sends is ignored.
- **The endpoint repeats the API's checks.**
  - A handshake from another site (its `Origin` isn't the server's own or `RUNVEY_PUBLIC_URL`) is refused with 403, before any socket opens.
  - Without a signed-in session, the socket closes with code 4401.
  - The viewer needs `read` in the workspace named (runs) or `write` (recordings), and the run or recording must belong to it. Anything else closes with 4404, the same as an id that doesn't exist, so ids reveal nothing.
  - The session and access are checked again **every 15 seconds**. Signing out, removal from the workspace or deactivation ends the view. Input is applied only while the viewer may still drive the recording.
  - When the view ends normally (the run finished, the recording stopped), the socket closes with 1000 after `ended`.
- **A screencast only while someone watches.** Chromium's own screencast (CDP `Page.startScreencast`: JPEG at quality 60, at most 1280 wide, every second frame) starts with the first viewer and stops when the last one leaves. It follows the page the run says is active, so a popup is shown when the flow switches to it. A viewer with too much unsent data skips frames until it catches up.
- **The web app reconnects by itself.** A socket that drops reconnects after 1, 2, 4 and then 8 seconds, and says so ("Reconnecting in N s…"). A 4404 or 4401 close does not reconnect: the view says it isn't available, or asks the person to sign in again.

## Alternatives considered
- **Server-sent events, like run events.** SSE carries text only, so every frame would grow by a third as base64, and the recorder's input would need a second channel. One WebSocket serves both directions.
- **Polling for screenshots.** Simple, but far slower to show a change, and it costs the same whether or not the picture changed.
- **A headed browser on a virtual display (Stitch's way to watch).** It needs Xvfb in the image and only shows a run on the server's own screen. The screencast works in any container and any browser.
- **Checking access only at the handshake.** Cheaper, but a person removed from a workspace could keep watching, or keep driving a recording, for as long as the socket stays open.

## Consequences
- Live views work behind any proxy that passes WebSocket upgrades. A proxy that doesn't shows "Reconnecting…" while runs and recordings still work.
- Every new kind of live view must bring its own access check to the endpoint: Express's route table (ADR-0009) doesn't cover it.
- A viewer costs one screencast per watched page, so many people watching one run cost little more than one, and an unwatched run costs nothing.
- The 15-second re-check means access lost mid-view can last up to 15 seconds longer.
