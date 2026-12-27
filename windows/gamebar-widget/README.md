# MochiPaw Game Bar overlay

This directory contains the packaged Xbox Game Bar widget and the current-user
full-trust bridge used by the desktop Tauri app.

## Runtime flow

1. The Tauri app detects the foreground target process/window.
2. In **Desktop** mode, it positions its transparent, click-through pet window
   over a matching windowed or borderless game and restores its prior frame
   when the game is no longer active.
3. In **Xbox Game Bar** mode, the app sends versioned state over the
   `MochiPaw.GameBarOverlay` named pipe. The packaged bridge restricts that pipe
   to the current Windows user and forwards requests to the widget's
   `com.catstack.mochipaw.overlay` AppService. Game Bar hosts the transparent
   Live2D widget, including for pinned fullscreen use.
4. The widget reads overlay state from package-local settings, pauses rendering
   when it is not visible or the configured game is not foreground, and applies
   the selected 60/90/120 FPS cap. The page reports its measured render rate;
   Game Bar scheduling and the display may keep actual FPS below that cap.

No game-process injection, DLL loading, graphics hooks, or game-memory access is
used.

## Models and controls

The widget contains a production Pixi/WebGL Live2D page, motion and expression
controls, and three bundled modes (`standard`, `keyboard`, `gamepad`). Those
preset models can run in the widget. For imported models the desktop keeps
rendering the original model and the widget waits. No custom files are copied.

As in the desktop pet, each mode's `resources/background.png` (the desk with its
mouse pad, keyboard or gamepad) is drawn under the Live2D model in a box that
keeps the model's aspect ratio. The pressed-key highlight images are not shown,
because the widget does not receive keyboard, mouse or gamepad events.

## Desktop handoff and fallback

The desktop keeps rendering until the visible widget reports frames for the
active preset. A heartbeat is sent every 500 ms while frames are produced and
expires after two seconds. Closing or hiding the widget, changing models,
losing WebGL or losing the bridge invalidates that handoff. The desktop then
restores its normal WebView2 memory target and reloads Live2D. The desktop
uses one async pipe exchange per poll with a two-second deadline.
When WebGL returns, the widget reloads its local page and receives the current
model, visibility and frame cap from the host. The desktop waits for fresh
frames before handing rendering back.

On Windows, test a matching windowed game, a pinned widget and each 60/90/120
FPS setting. Hide and reopen the widget, stop and restart the bridge, alt-tab
away and back, switch to a custom model, then disable overlay mode. Check that
the desktop returns to the original frame and the pet never stays missing.
Use the RAM/GPU validation guide for before-and-after measurements. A successful
bridge response alone does not prove the model is rendering.

## Standalone preview

The widget also works without the desktop app. When MochiPaw desktop has not
enabled the Game Bar overlay, the widget renders a bundled pet (`standard`
unless the desktop app last selected another mode) with its motion and
expression controls whenever Game Bar shows it, and the status
reads `Preview · start MochiPaw desktop to follow games`. Once the desktop app
enables the overlay, the widget switches to following the selected game: it
renders only while that game is in the foreground and uses the configured model
and FPS cap. Rendering always pauses while Game Bar hides the widget.

If the desktop or bridge exits without disabling the overlay, the widget
returns to preview after five seconds without a desktop state update. When
the widget process restarts, preview is available immediately. Reconnection
keeps the chosen model and FPS and waits for fresh frames before handoff.

FPS and backend selection are configured in MochiPaw preferences. The widget's
input behavior is controlled by Game Bar's own pin/click-through UI; the
desktop pet's pass-through setting does not override Game Bar's input mode.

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
