# MochiPaw Game Bar Overlay privacy policy

Effective date: 2026-12-03

This policy covers the **MochiPaw Game Bar Overlay** widget distributed through
the Microsoft Store, and the optional **MochiPaw desktop app** that can work
with it. Both are made by CatStack.

## The Game Bar widget

- The widget does not require an account and does not collect, sell, or share
  personal information.
- The widget does not send data over the network. Its Live2D page loads only
  files packaged with the widget.
- It stores its overlay settings on your device in the app's local settings:
  session status, frame-rate cap, selected built-in model and desktop
  click-through preference.
  Uninstalling the widget removes them.
- The widget's helper process (`MochiPaw.GameBarBridge.exe`) only accepts local
  connections from your own Windows user account, so the desktop app can send
  those settings and animation updates. The widget handles animation updates
  in memory. The helper does not access the network.

Xbox Game Bar and Microsoft Edge WebView2, which host the widget, are provided
by Microsoft and are covered by the
[Microsoft Privacy Statement](https://privacy.microsoft.com/privacystatement).

## The optional MochiPaw desktop app

The desktop app is a separate download from
<https://github.com/CatStack-pixe/MochiPaw/releases>.

- **Input:** it reads keyboard, mouse, and gamepad input on your device to
  animate the pet. During Game Bar sync, the desktop sends animation state to
  the local widget. Input stays on your device.
- **Updates:** it requests update information and release notes from GitHub.
  GitHub receives the request as described in the
  [GitHub Privacy Statement](https://docs.github.com/site-policy/privacy-policies/github-general-privacy-statement).
- **Protected model packages:** when you import and use a model package that
  includes a MochiPaw author proof, the app contacts `https://www.catpithos.top`
  to obtain a usage lease and to report package events (imported, opened, used,
  heartbeat, failed). Each request contains the package ID, the event type, the
  package's author proof, the app version, a hashed installation identifier,
  and the platform name. The built-in models never trigger these requests.
- **Diagnostics:** diagnostic logs are written to your device and are not
  uploaded.

## Contact

Questions about this policy:
<https://github.com/CatStack-pixe/MochiPaw/issues>

---

# MochiPaw Game Bar Overlay 隐私政策

生效日期：2026-12-03

本政策适用于在 Microsoft Store 发布的 **MochiPaw Game Bar Overlay** 小组件，
以及可与其搭配使用的 **MochiPaw 桌面版**（可选）。两者均由 CatStack 制作。

## Game Bar 小组件

- 小组件不需要账号，不收集、出售或分享任何个人信息。
- 小组件不通过网络发送数据；其 Live2D 页面只加载随小组件一同打包的文件。
- 小组件在设备本地保存会话状态、帧率上限、所选内置模型和桌面版的点击穿透偏好。
  卸载小组件后，这些数据会被删除。
- 小组件的辅助进程（`MochiPaw.GameBarBridge.exe`）只接受来自你当前 Windows
  用户账户的本地连接，用于接收桌面版发送的设置和动画状态。小组件只在内存中
  处理动画状态。辅助进程不访问网络。

承载小组件的 Xbox Game Bar 和 Microsoft Edge WebView2 由 Microsoft 提供，
适用 [Microsoft 隐私声明](https://privacy.microsoft.com/privacystatement)。

## MochiPaw 桌面版（可选）

桌面版需单独下载：<https://github.com/CatStack-pixe/MochiPaw/releases>

- **输入：** 桌面版在你的设备上读取键盘、鼠标和手柄输入，用于驱动桌宠动画；
  启用 Game Bar 同步后，桌面版会将动画状态发送到本地小组件。输入内容不会离开设备。
- **更新：** 桌面版会向 GitHub 请求更新信息和更新说明，GitHub 对该请求的处理
  适用 [GitHub 隐私声明](https://docs.github.com/site-policy/privacy-policies/github-general-privacy-statement)。
- **受保护的模型包：** 当你导入并使用带有 MochiPaw 作者证明的模型包时，
  桌面版会访问 `https://www.catpithos.top`，以获取使用授权并上报模型包事件
  （导入、打开、使用、心跳、失败）。每次请求包含：模型包 ID、事件类型、
  模型包的作者证明、应用版本、安装标识的哈希值和平台名称。内置模型不会触发
  这些请求。
- **诊断：** 诊断日志只写入你的设备，不会上传。

## 联系方式

如对本政策有疑问，请在此反馈：
<https://github.com/CatStack-pixe/MochiPaw/issues>
