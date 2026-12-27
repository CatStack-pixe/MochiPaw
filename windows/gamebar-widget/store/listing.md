# Microsoft Store listing

Copy-ready text for the Partner Center submission of the MochiPaw Game Bar
widget. Package build steps are in [`../README.md`](../README.md#microsoft-store-upload).

## Submission checklist

1. Register a Microsoft Partner Center developer account (individual).
2. Create a new app and reserve the product name **MochiPaw Game Bar Overlay**.
   This matches the package display name. If a different name is reserved,
   also set `GAMEBAR_STORE_DISPLAY_NAME` to it.
3. Open **Product management → Product identity** and copy these values into
   the GitHub repository's **Settings → Secrets and variables → Actions →
   Variables**:
   - `GAMEBAR_STORE_IDENTITY_NAME` ← Package/Identity/Name
   - `GAMEBAR_STORE_PUBLISHER` ← Package/Identity/Publisher
   - `GAMEBAR_STORE_PUBLISHER_DISPLAY_NAME` ← Package/Properties/PublisherDisplayName
4. Run CI on a pull request and download the
   `gamebar-widget-store-upload-<sha>` artifact. It contains the `.msixupload`
   for the **Packages** page.
5. **Pricing and availability:** Free, all markets.
6. **Properties:** category _Entertainment_. Privacy policy URL:
   <https://github.com/CatStack-pixe/MochiPaw/blob/master/windows/gamebar-widget/store/privacy-policy.md>
   Website and support: <https://github.com/CatStack-pixe/MochiPaw>
7. **Age ratings:** complete the IARC questionnaire. There is no violence, user
   interaction, purchasing, location sharing, or data collection in the widget.
8. **Store listings:** paste the text below for English and Simplified Chinese,
   and add at least one screenshot of the widget in Game Bar (PNG, 1366×768
   or larger).
9. **Submission options:** paste the certification notes and the restricted
   capability explanation below.
10. Before submitting, confirm that the bundled Live2D Cubism Core use is
    covered by the current Live2D license terms for this release.

## Store listing — English (en-US)

**Product name:** MochiPaw Game Bar Overlay

**Short description:**
A lightweight Live2D cat from MochiPaw that keeps you company in Xbox Game Bar,
even over fullscreen games.

**Description:**

MochiPaw brings its Live2D cat into Xbox Game Bar. Press Win+G, open the
Widgets menu, add MochiPaw Overlay, and pin it so the cat stays with you while
you play.

- Lightweight and standalone. Install it and it works; no account or other
  software is required.
- Live2D cat with motion and expression buttons.
- Renders at up to 60 FPS (90 or 120 FPS with the desktop app) and pauses
  whenever Game Bar hides the widget.
- No game-process injection, DLL loading, graphics hooks, or game-memory
  access.
- Works with the free MochiPaw desktop app (optional). It shows the pet only
  while your chosen game is in the foreground and lets you switch models and
  the frame-rate cap.

MochiPaw is made by CatStack. The source code is available on GitHub.

**Features (one per line):**

```text
Live2D cat that lives in Xbox Game Bar
Pin it over windowed, borderless, and fullscreen games
Lightweight standalone widget, no account required
Motion and expression controls
Up to 60 FPS, or 90 / 120 FPS with the desktop app; paused while hidden
Optional MochiPaw desktop app follows your chosen game
```

**Search terms:** desktop pet, Live2D, cat, Game Bar, overlay, widget, MochiPaw

## 商店页面 — 简体中文 (zh-CN)

**产品名称：** MochiPaw Game Bar Overlay

**简短说明：**
MochiPaw 的 Live2D 猫咪住进了 Xbox Game Bar，轻量独立，全屏游戏时也能陪着你。

**说明：**

MochiPaw 把它的 Live2D 猫咪带进了 Xbox Game Bar。按 Win+G，打开小组件菜单，
添加 MochiPaw Overlay 并固定，玩游戏时猫咪就会一直陪在屏幕上。

- 轻量独立：安装即可使用，不需要账号，也不需要其他软件。
- Live2D 猫咪，可以点按钮切换动作和表情。
- 默认最高 60 FPS（搭配桌面版可选 90 / 120 FPS）；Game Bar 隐藏小组件时自动暂停渲染。
- 不注入游戏进程，不加载 DLL，不挂钩图形接口，不读取游戏内存。
- 可搭配免费的 MochiPaw 桌面版（可选）：只在你选定的游戏位于前台时显示，
  还能切换模型和帧率上限。

MochiPaw 由 CatStack 制作，源代码公开在 GitHub。

**产品功能（每行一条）：**

```text
住在 Xbox Game Bar 里的 Live2D 猫咪
可固定显示在窗口化、无边框和全屏游戏上
轻量独立的小组件，无需账号
动作和表情切换
默认 60 FPS，搭配桌面版可选 90 / 120 FPS，隐藏时自动暂停
可选搭配 MochiPaw 桌面版，自动跟随所选游戏
```

**搜索词：** 桌宠, Live2D, 猫, Game Bar, 游戏覆盖, 小组件, MochiPaw

## Notes for certification

```text
MochiPaw Game Bar Overlay is an Xbox Game Bar widget. It needs no account,
sign-in, or additional software.

To test:
1. Press Win+G to open Xbox Game Bar.
2. Open the Widgets menu and select "MochiPaw Overlay".
3. The widget shows the MochiPaw Live2D cat with the status
   "Preview · start MochiPaw desktop to follow games".
   Move the pointer over the faint toolbar at the top of the widget to reveal
   the "Motion" and "Expression" buttons, then click them to play animations.
4. Pin the widget and close Game Bar: the cat stays on screen. Unpin or close
   the widget to remove it.
Launching the app from the Start menu opens the same preview in a window.

Optional companion app: the free MochiPaw desktop app
(https://github.com/CatStack-pixe/MochiPaw/releases) can drive the widget.
In MochiPaw, open Preferences > Cat, turn on "In-game overlay" and set
"Overlay backend" to "Xbox Game Bar". The widget then shows the cat only while
the selected game is in the foreground.
```

## Restricted capability: runFullTrust

```text
The package declares runFullTrust for MochiPaw.GameBarBridge.exe, a small
full-trust process registered through windows.fullTrustProcess and started by
the widget when Game Bar launches it. The bridge hosts a named pipe that only
the current Windows user can open, so the optional MochiPaw desktop app can send
overlay settings (on/off, target game window, frame-rate cap, model) to the
widget's app service. The bridge does not access the network, inject into or
load DLLs into other processes, hook graphics APIs, or read game memory.
```
