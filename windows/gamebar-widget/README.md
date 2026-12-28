# MochiPaw Game Bar overlay

This directory contains the packaged Xbox Game Bar widget and the current-user
full-trust bridge used by the desktop Tauri app.

## Runtime flow

1. Press **Win+G**, open **MochiPaw Overlay** from the Widgets menu and
   pin it to keep it visible when you close Game Bar. The widget works on
   its own. To sync the desktop pet, enable Xbox Game Bar in MochiPaw.
2. The desktop sends the session, model and frame cap over the
   `MochiPaw.GameBarOverlay` named pipe. The packaged bridge restricts that pipe
   to the current Windows user and forwards requests to the widget's
   `com.catstack.mochipaw.overlay` AppService.
3. Game Bar controls widget visibility. A visible widget renders the available
   desktop pet at up to 60, 90 or 120 FPS. Hiding the widget pauses rendering.
   Switching apps or games does not interrupt a visible pinned widget.
   Game Bar scheduling and the display may keep actual FPS below the cap.

No game-process injection, DLL loading, graphics hooks, or game-memory access is
used.

## Models and live input

The widget shows only the pet and its background. It supports three bundled
models (`standard`, `keyboard`, `gamepad`). For imported models the desktop keeps
rendering the original model and the widget waits. No custom files are copied.

As in the desktop pet, each mode's `resources/background.png` (the desk with its
mouse pad, keyboard or gamepad) is drawn under the Live2D model in a box that
keeps the model's aspect ratio. With desktop sync enabled, the visible widget
receives animation updates for that model, including input highlights and
look direction. The app service forwards these updates in memory. It does
not save them in package settings. Hiding the widget or ending desktop sync
clears the last animation state. While the widget renders, it reports its
rectangle in physical pixels to the desktop for hover and look calculations.
The pointer's screen coordinates stay in the desktop app.

## Desktop handoff and fallback

The desktop keeps rendering until the visible widget reports frames for the
active preset. A heartbeat is sent every 500 ms while frames are produced and
expires after two seconds. Closing or hiding the widget, changing models,
losing WebGL or losing the bridge invalidates that handoff. The desktop then
restores its normal WebView2 memory target and reloads Live2D. The desktop
polls the pipe from Rust every 250 ms while idle and up to 30 times per
second during live input, with a two-second deadline per poll.
This continues when the hidden desktop WebView throttles JavaScript timers.
Preferences read the cached state and never open a second pipe connection.
When WebGL returns, the widget reloads its local page and receives the current
model, visibility and frame cap from the host. The desktop waits for fresh
frames before handing rendering back.

On Windows, test with no game running. Open the widget and close Game Bar
without pinning it. Verify that the pet returns to the desktop. Repeat with
a pinned widget and switch apps. The pet should stay in the widget. Test each
FPS cap and check that the cat reacts to input. Hold a key while disabling
sync and confirm that the highlight clears in preview. Re-enable sync, hide
and reopen the widget, stop and restart the bridge, switch to a
custom model and disable the integration. Verify desktop rendering resumes
with the original window placement and always-on-top preference.
Use the RAM/GPU validation guide for before-and-after measurements. A successful
bridge response alone does not prove the model is rendering.

## Standalone preview

The widget also works without the desktop app. When MochiPaw desktop has not
enabled the Game Bar overlay, the widget renders a bundled pet (`standard`
unless the desktop app last selected another mode) whenever Game Bar shows it.
Launching from the Start menu also opens a preview. Preview frames never
trigger a desktop handoff. During a connected session, hiding the desktop pet
or selecting an imported model pauses the widget. Rendering always pauses
while Game Bar hides the widget.

If the desktop or bridge exits without disabling the overlay, the widget
returns to preview after five seconds without a desktop state update. When
the widget process restarts, preview is available immediately. Reconnection
keeps the chosen model and FPS and waits for fresh frames before handoff.

Configure the Game Bar integration and FPS cap in MochiPaw preferences. The widget's
input behavior is controlled by Game Bar's own pin/click-through UI; the
desktop pet's pass-through setting does not override Game Bar's input mode.

## Updating older installations

For live input, use widget 1.0.2.0 or newer with a desktop build that sends
animation frames. Desktop builds with a target process list can pause the widget
when no matching game is active. If the desktop reports an outdated widget,
update the companion package too. Older widgets may accept a connection
without confirming that they rendered a frame. The desktop keeps rendering
in that case.

The bridge runs in the background without a console. The widget opens
before it starts the bridge, so an unavailable bridge does not block preview.

## Build and package

Requirements:

- Windows 10/11 and Windows 10 SDK 10.0.19041 or newer
- Visual Studio with the **Universal Windows Platform development** workload
  and MSBuild/XAML targets
- Node/pnpm and .NET 8 SDK
- A signing certificate whose publisher matches `CN=CatStack` for sideload
  installation (the generated package is unsigned by default)

Run:

```text
pnpm package:gamebar-widget
```

The script builds the Vite Live2D page, copies its three preset asset folders,
publishes the self-contained bridge, then invokes Visual Studio MSBuild to
produce the `.appx` package under `windows/gamebar-widget/GameBar/Packages/`.
Generated web assets, bridge binaries, and package outputs are ignored by Git.
To use a specific Visual Studio installation, set `MSBUILD_EXE` to its
`MSBuild.exe` path.

## Microsoft Store upload

```text
pnpm package:gamebar-widget:store
```

This produces a `.msixupload` under
`windows/gamebar-widget/GameBar/StorePackages/` for Partner Center. Store
packages are unsigned; the Store signs them after certification. The build
uses the reserved Partner Center identity from these environment variables,
which are listed on the product's **Product identity** page:

| Variable                               | Partner Center field                    |
| -------------------------------------- | --------------------------------------- |
| `GAMEBAR_STORE_IDENTITY_NAME`          | Package/Identity/Name                   |
| `GAMEBAR_STORE_PUBLISHER`              | Package/Identity/Publisher (`CN=…`)     |
| `GAMEBAR_STORE_PUBLISHER_DISPLAY_NAME` | Package/Properties/PublisherDisplayName |
| `GAMEBAR_STORE_DISPLAY_NAME`           | Optional reserved product name          |

The identity is applied to `Package.appxmanifest` only for that build and the
file is restored afterwards, so the sideload package keeps `CN=CatStack`.
CI reads the same names from the repository's Actions **variables** and uploads
the result as the `gamebar-widget-store-upload-<sha>` artifact, so a machine
without the UWP workload can still produce a submittable package.
Without these variables the Store build still runs, but Partner Center rejects
the upload because the identity does not match. Store versions must end in
`.0`; bump `Version` in `Package.appxmanifest` before each submission.

The package also contains `Web/legal/LICENSE.txt` and `Web/legal/NOTICE.md`,
because the bundled models and parts of the widget are MIT-licensed BongoCat
material. Store listing text and the review notes are in
[`store/listing.md`](store/listing.md), and the privacy policy is in
[`store/privacy-policy.md`](store/privacy-policy.md).

## Validation status

The frontend, Rust window plugin, and standalone bridge build on the current
development machine. The machine does not have the Visual Studio UWP/XAML
targets, so the actual UWP/MSIX project cannot compile or install here. The
manifest and project/XAML files can be parsed, but a Windows machine with the
required workload and a matching signing certificate must still build, install,
and exercise the widget through `Win+G`, pinning, fullscreen, and Game Bar's
click-through mode before release.
