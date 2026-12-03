# MochiPaw for Microsoft Store (MSIX)

The Store version is the regular MochiPaw desktop app. It uses the same
executable, models and settings UI as the installer and the portable zip,
wrapped as a full-trust MSIX package. Partner Center signs the package, so no
code-signing certificate has to be bought.

This is the product to submit to the Store. The Xbox Game Bar widget
(`windows/gamebar-widget`) is shelved as an optional extra: a widget runs
sandboxed and cannot read keyboard or mouse input, so it cannot offer the
desktop pet's reactions.

## What differs from the installer

The app detects its package identity at runtime
(`src-tauri/src/package_identity.rs`) and then:

| Feature                  | Installer / portable          | Store package                                                     |
| ------------------------ | ----------------------------- | ----------------------------------------------------------------- |
| Data directory           | `data\` beside `MochiPaw.exe` | the package's `LocalState` folder, removed on uninstall           |
| Updates                  | GitHub updater                | Microsoft Store; GitHub checks and the update settings are hidden |
| Start with Windows       | `Run` registry entry          | `windows.startupTask` (`MochiPawStartup`)                         |
| Restart as administrator | available                     | hidden: an elevated copy would lose the package identity          |

Because it cannot run elevated, the Store version does not see input while a
window that runs as administrator is in the foreground (Windows UIPI).

## Build

```powershell
pnpm install
pnpm package:msix                       # release build + package
node scripts/packageMsix.mjs --skip-build --version 1.2.3.0
```

The package is written to `target/release/bundle/msix/MochiPaw_<version>_x64.msix`.
The version comes from `package.json`; pre-release versions such as `1.2.3-1`
need `--version`, because Partner Center requires the last part to be `0` and
every upload to have a higher version. MakeAppx.exe from the Windows SDK is
required (or set `MAKEAPPX_EXE`).

Set these variables to the values from **Partner Center → Product management →
Product identity** to build the upload for the reserved product:

- `MOCHIPAW_STORE_IDENTITY_NAME` ← Package/Identity/Name
- `MOCHIPAW_STORE_PUBLISHER` ← Package/Identity/Publisher
- `MOCHIPAW_STORE_PUBLISHER_DISPLAY_NAME` ← Package/Properties/PublisherDisplayName
- `MOCHIPAW_STORE_DISPLAY_NAME` (optional) ← the reserved name, if it is not `MochiPaw`

The Game Bar widget is a separate, currently shelved product and uses
`GAMEBAR_STORE_*`.

## Local test install

The unsigned package has to be signed with a certificate whose subject matches
`Publisher` (`CN=CatStack` by default) and that certificate has to be trusted in
`LocalMachine\TrustedPeople`. Remove the test certificate again afterwards.
Store installs need none of this.

## Submission checklist

1. Partner Center → **Apps and games → New product → MSIX or PWA app**, reserve
   **MochiPaw** (or set `MOCHIPAW_STORE_DISPLAY_NAME` to the reserved name).
2. Build with the `MOCHIPAW_STORE_*` identity and upload the `.msix` on the
   **Packages** page.
3. **Pricing and availability:** Free.
4. **Properties:** category _Entertainment_. Privacy policy URL:
   <https://github.com/CatStack-pixe/MochiPaw/blob/master/src-tauri/packaging/windows/msix/privacy-policy.md>
   Website and support: <https://github.com/CatStack-pixe/MochiPaw>
5. **Age ratings:** complete the IARC questionnaire (no violence, user
   interaction, purchases, location sharing, or personal data collection).
6. **Store listings:** paste the text below and add screenshots (PNG,
   1366×768 or larger).
7. **Submission options:** paste the certification notes and the restricted
   capability explanation below.
8. Confirm that the bundled Live2D Cubism Core use is covered by the current
   Live2D license terms for this release.

## Store listing — English (en-US)

**Product name:** MochiPaw

**Short description:**
A Live2D desktop cat that taps along with your keyboard, mouse and gamepad.

**Description:**

MochiPaw puts a Live2D cat on your desktop that reacts to what you do: its paws
tap when you type, it follows your mouse, and it plays along with your gamepad.

- Keyboard, mouse and gamepad models, plus your own Live2D models.
- Pressed keys light up on the model's keyboard.
- Stays on top, can be made click-through, and can follow a chosen game.
- Typing statistics, a Pomodoro timer and configurable shortcuts.
- Input is processed on your device only.

MochiPaw is made by CatStack. The source code is available on GitHub.

**Search terms:** desktop pet, Live2D, cat, bongo cat, keyboard, MochiPaw

## 商店页面 — 简体中文 (zh-CN)

**产品名称：** MochiPaw

**简短说明：**
会跟着你的键盘、鼠标和手柄一起动的 Live2D 桌面猫咪。

**说明：**

MochiPaw 在桌面上放一只 Live2D 猫咪，它会对你的操作做出反应：打字时爪子跟着敲，
目光跟着鼠标走，玩手柄时也一起动。

- 内置键盘、鼠标和手柄模型，也可以导入自己的 Live2D 模型。
- 按下的按键会在模型的键盘上亮起。
- 始终置顶，可设置鼠标穿透，可跟随所选游戏显示。
- 打字统计、番茄钟和可自定义的快捷键。
- 输入只在你的设备上处理。

MochiPaw 由 CatStack 制作，源代码公开在 GitHub。

**搜索词：** 桌宠, Live2D, 猫, bongo cat, 键盘, MochiPaw

## Notes for certification

```text
MochiPaw is a desktop pet. It needs no account or sign-in.

To test:
1. Launch MochiPaw from the Start menu. A cat appears on the desktop and an
   icon appears in the notification area.
2. Type on the keyboard or click the mouse: the cat's paws tap and the pressed
   keys light up on the model's keyboard. Move the mouse: the cat follows it.
3. Right-click the cat or the tray icon and choose Preferences to change the
   model, size and other settings.
```

## Restricted capability: runFullTrust

```text
MochiPaw is a Win32 desktop app (Tauri/WebView2) packaged as MSIX. It needs
runFullTrust to read keyboard, mouse and gamepad input system-wide so the pet
can react while other apps have focus, to show an always-on-top transparent
window, and to show a notification-area icon. Input is used only to animate the
pet and to count keystrokes for local typing statistics; it is not recorded as
text or sent anywhere. The app does not inject into or read the memory of
other processes.
```
