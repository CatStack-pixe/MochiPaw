# Game Bar companion IPC

The desktop app communicates with the same-package full-trust bridge through
the current-user-only named pipe `MochiPaw.GameBarOverlay`. The bridge connects
to the UWP widget's package-identity-bound AppService
`com.catstack.mochipaw.overlay`.

Every request includes `protocol_version: 1` and a `type`. The AppService
response includes `accepted`; malformed requests, unknown message types,
unsupported versions, and invalid FPS values are rejected.

## Messages

- `set-overlay-session` sets `enabled`, `target_fps` (`60`, `90`, or `120`)
  and optionally `pass_through` and `model_id`.
- `set-overlay-state` requires `active` and can include `enabled`, `target_fps`,
  `pass_through` and `model_id`. Set both `enabled` and `active` when a built-in
  desktop pet is available for handoff. An enabled session with `active` false
  pauses the widget. Disabling the session restores standalone preview.
- `get-overlay-state` returns the current package-local state.

Successful replies include the accepted state snapshot. The v1 process and
window fields are ignored on input and returned with neutral defaults.
Only `rendering: true` confirms that a visible Game Bar widget has produced
frames for the requested model within the last two seconds. Preview frames
never count. Pinning can keep the widget visible when Game Bar closes.
While rendering, the reply can include `widget_bounds` as a JSON string
containing integer `x`, `y`, `width` and `height` in physical screen pixels.
The widget reads its own bounds on the UI thread and stores them only in
memory. The desktop computes hover and look direction locally. No global
pointer coordinates are sent to the widget.

Both `get-overlay-state` and `set-overlay-state` may include `input_frame`,
a JSON object encoded as a string (maximum 8 KiB UTF-8). Its `modelId` must
match the preset currently rendering. Invalid or stale input is ignored
without rejecting a valid state request. Input never enters local settings
or the reply and cannot renew the desktop session by itself.

The app service raises an in-process event after releasing the settings lock.
The page keeps only the latest pending frame and checks visibility and the
rendering lease again on the UI thread. It passes the parsed object to
WebView2 as `{ "type": "desktop-input", "frame": { ... } }`. An empty frame
object resets the model when the widget stops rendering the desktop pet.

The desktop refreshes the full state at least every two seconds
while connected. Only valid session and state writes extend the five-second
desktop timeout. Reads and FPS changes do not count as a connected desktop.

The widget starts in preview after a process restart or timeout. It keeps
the model and FPS preference, clears stale session flags and drops the
previous rendering acknowledgement. A new connection must receive fresh
frames before the desktop releases its renderer.

The bridge accepts one newline-terminated UTF-8 JSON request per connection
(up to 64 KiB including the newline). After connection it allows 1.5 seconds
total to read, forward and reply, within the desktop's two-second deadline.
Incomplete requests are discarded. A stalled client cannot hold the only
pipe instance indefinitely.

The bridge must not expose a network listener. It is packaged with the widget
and the named pipe accepts only clients running as the current Windows user.
Game Bar itself owns pinning and click-through state; the desktop app cannot
force that host-level input mode.
