using Microsoft.Gaming.XboxGameBar;
using Microsoft.Web.WebView2.Core;
using System;
using System.Diagnostics;
using System.Threading;
using Windows.ApplicationModel;
using Windows.Data.Json;
using Windows.Foundation.Collections;
using Windows.Graphics.Display;
using Windows.UI.Core;
using Windows.UI.Xaml;
using Windows.UI.Xaml.Controls;
using Windows.UI.Xaml.Navigation;

namespace MochiPaw.GameBarWidget
{
    public sealed partial class MainPage : Page
    {
        private XboxGameBarWidget widget;
        private uint targetFps = 60;
        private bool overlayEnabled;
        private bool sessionActive;
        private string selectedModelId = "standard";
        private bool live2DReady;
        private bool modelLoaded;
        private bool? lastPostedVisibility;
        private bool desktopInputApplied;
        private Action pendingInput;
        private uint? lastPostedTargetFps;
        private string lastPostedModelId;
        private DispatcherTimer stateTimer;

        public MainPage()
        {
            InitializeComponent();
            Loaded += OnPageLoaded;
            Unloaded += OnPageUnloaded;
            _ = InitializeLive2DViewAsync();
        }

        private async System.Threading.Tasks.Task InitializeLive2DViewAsync()
        {
            try
            {
                Environment.SetEnvironmentVariable("WEBVIEW2_DEFAULT_BACKGROUND_COLOR", "00FFFFFF");
                await Live2DView.EnsureCoreWebView2Async();
                var webRoot = System.IO.Path.Combine(
                    Package.Current.InstalledLocation.Path,
                    "Web");
                Live2DView.CoreWebView2.SetVirtualHostNameToFolderMapping(
                    "mochipaw.local",
                    webRoot,
                    CoreWebView2HostResourceAccessKind.Allow);
                Live2DView.CoreWebView2.WebMessageReceived += OnWebMessageReceived;
                Live2DView.CoreWebView2.NavigationCompleted += OnLive2DNavigationCompleted;
                Live2DView.CoreWebView2.Navigate("https://mochipaw.local/src/gamebar/index.html");
            }
            catch (Exception error)
            {
                live2DReady = false;
                modelLoaded = false;
                OverlayRenderLease.Invalidate();
                Debug.WriteLine($"WebView2 initialization failed: {error.Message}");
            }
        }

        protected override void OnNavigatedTo(NavigationEventArgs e)
        {
            widget = e.Parameter as XboxGameBarWidget;
            if (widget != null)
            {
                widget.VisibleChanged += WidgetPresentationChanged;
                widget.WindowBoundsChanged += WidgetPresentationChanged;
            }

            ReadStoredOverlayState();
            stateTimer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(250) };
            stateTimer.Tick += StateTimerTick;
            stateTimer.Start();
        }

        protected override void OnNavigatedFrom(NavigationEventArgs e)
        {
            live2DReady = false;
            modelLoaded = false;
            OverlayRenderLease.Invalidate();
            if (stateTimer != null)
            {
                stateTimer.Stop();
                stateTimer.Tick -= StateTimerTick;
                stateTimer = null;
            }
            if (widget != null)
            {
                widget.VisibleChanged -= WidgetPresentationChanged;
                widget.WindowBoundsChanged -= WidgetPresentationChanged;
                widget = null;
            }
            if (Live2DView.CoreWebView2 != null)
            {
                Live2DView.CoreWebView2.WebMessageReceived -= OnWebMessageReceived;
                Live2DView.CoreWebView2.NavigationCompleted -= OnLive2DNavigationCompleted;
            }
            base.OnNavigatedFrom(e);
        }

        private void OnLive2DNavigationCompleted(
            CoreWebView2 sender,
            CoreWebView2NavigationCompletedEventArgs args)
        {
            Live2DView.Visibility = args.IsSuccess ? Visibility.Visible : Visibility.Collapsed;
            if (!args.IsSuccess)
            {
                live2DReady = false;
                modelLoaded = false;
                OverlayRenderLease.Invalidate();
                Debug.WriteLine($"Live2D widget load failed: {args.WebErrorStatus}");
                return;
            }
            ApplyOverlayState();
        }

        private void OnWebMessageReceived(
            CoreWebView2 sender,
            CoreWebView2WebMessageReceivedEventArgs args)
        {
            try
            {
                var message = JsonObject.Parse(args.WebMessageAsJson);
                if (!message.TryGetValue("type", out var type)) return;

                switch (type.GetString())
                {
                    case "widget-ready":
                        live2DReady = true;
                        lastPostedVisibility = null;
                        desktopInputApplied = false;
                        lastPostedTargetFps = null;
                        lastPostedModelId = null;
                        ApplyOverlayState();
                        break;
                    case "model-loading":
                        if (ReadMessageString(message, "modelId") == selectedModelId)
                        {
                            modelLoaded = false;
                            OverlayRenderLease.Invalidate();
                            ApplyOverlayState();
                        }
                        break;
                    case "model-ready":
                        if (ReadMessageString(message, "modelId") == selectedModelId)
                        {
                            modelLoaded = true;
                            ApplyOverlayState();
                        }
                        break;
                    case "model-failed":
                    case "model-unloaded":
                    case "render-failed":
                        var failedModelId = ReadMessageString(message, "modelId");
                        if (String.IsNullOrEmpty(failedModelId) || failedModelId == selectedModelId)
                        {
                            modelLoaded = false;
                            OverlayRenderLease.Invalidate();
                            ApplyOverlayState();
                        }
                        break;
                    case "render-heartbeat":
                        var heartbeatModelId = ReadMessageString(message, "modelId");
                        var renderedFrames = ReadMessageInt(message, "frames");
                        if (UpdateRenderLeaseEligibility() && heartbeatModelId == selectedModelId)
                        {
                            OverlayRenderLease.RecordHeartbeat(heartbeatModelId, renderedFrames);
                        }
                        break;
                }
            }
            catch (Exception error)
            {
                modelLoaded = false;
                OverlayRenderLease.Invalidate();
                Debug.WriteLine($"Invalid Live2D IPC message: {error.Message}");
            }
        }

        private static string ReadMessageString(JsonObject message, string key)
        {
            return message.TryGetValue(key, out var value) &&
                value.ValueType == JsonValueType.String
                ? value.GetString()
                : String.Empty;
        }

        private static int ReadMessageInt(JsonObject message, string key)
        {
            if (!message.TryGetValue(key, out var value) ||
                value.ValueType != JsonValueType.Number)
            {
                return 0;
            }

            var number = value.GetNumber();
            return number > 0 && number <= Int32.MaxValue && Math.Floor(number) == number
                ? (int)number
                : 0;
        }

        private void WidgetPresentationChanged(XboxGameBarWidget sender, object args)
        {
            _ = Dispatcher.RunAsync(CoreDispatcherPriority.Normal, () =>
            {
                if (widget == sender) ApplyOverlayState();
            });
        }

        private void OnPageLoaded(object sender, RoutedEventArgs args)
        {
            if (widget != null) OverlayProtocol.Shared.DesktopInputReceived += OnDesktopInput;
        }

        private void OnPageUnloaded(object sender, RoutedEventArgs args)
        {
            OverlayProtocol.Shared.DesktopInputReceived -= OnDesktopInput;
            Interlocked.Exchange(ref pendingInput, null);
        }

        private void OnDesktopInput(string modelId, string message)
        {
            // The service can run off the UI thread. Keep only the newest complete
            // frame when the dispatcher is busy, and recheck the lease on delivery.
            Action apply = () =>
            {
                if (modelId != selectedModelId || !CanReceiveDesktopInput()) return;
                Live2DView.CoreWebView2.PostWebMessageAsJson(message);
                desktopInputApplied = true;
            };
            if (Interlocked.Exchange(ref pendingInput, apply) != null) return;
            _ = Dispatcher.RunAsync(CoreDispatcherPriority.Normal, () =>
            {
                Interlocked.Exchange(ref pendingInput, null)?.Invoke();
            });
        }

        private bool CanReceiveDesktopInput()
        {
            return widget != null && widget.Visible && live2DReady && modelLoaded &&
                Live2DView.CoreWebView2 != null &&
                OverlayRenderLease.IsRendering(overlayEnabled, sessionActive, selectedModelId);
        }

        private void StateTimerTick(object sender, object args)
        {
            ReadStoredOverlayState();
        }

        private void ReadStoredOverlayState()
        {
            // Use the service's locked snapshot so polling cannot observe a
            // partially written state or resurrect a disconnected session.
            UpdateOverlayState(OverlayProtocol.Shared.ReadStoredState());
        }

        private void UpdateOverlayState(ValueSet state)
        {
            var previousModelId = selectedModelId;
            if (state.TryGetValue("target_fps", out var fpsValue) &&
                fpsValue is int fps &&
                (fps == 60 || fps == 90 || fps == 120))
            {
                targetFps = (uint)fps;
            }
            if (state.TryGetValue("model_id", out var modelValue) &&
                modelValue is string modelId &&
                (modelId == "standard" || modelId == "keyboard" || modelId == "gamepad"))
            {
                selectedModelId = modelId;
            }
            // A Start menu launch is a standalone preview, never a Game Bar host.
            overlayEnabled = widget != null && state.TryGetValue("enabled", out var enabledValue) &&
                enabledValue is bool isEnabled && isEnabled;
            sessionActive = state.TryGetValue("active", out var activeValue) &&
                activeValue is bool isActive && isActive;
            if (!String.Equals(previousModelId, selectedModelId, StringComparison.Ordinal))
            {
                modelLoaded = false;
                OverlayRenderLease.Invalidate();
            }
            ApplyOverlayState();
        }

        private bool IsWidgetVisible()
        {
            return widget == null || widget.Visible;
        }

        private OverlayPresentationMode CurrentPresentationMode()
        {
            return OverlayPresentation.Resolve(overlayEnabled, sessionActive, IsWidgetVisible());
        }

        private void ApplyOverlayState()
        {
            var renderVisible = OverlayPresentation.ShouldRender(CurrentPresentationMode());
            UpdateRenderLeaseEligibility();
            Live2DView.Visibility = renderVisible ? Visibility.Visible : Visibility.Collapsed;
            if (!live2DReady) return;
            if (desktopInputApplied && !CanReceiveDesktopInput())
            {
                desktopInputApplied = false;
                PostToLive2D(new JsonObject
                {
                    ["type"] = JsonValue.CreateStringValue("desktop-input"),
                    ["frame"] = new JsonObject(),
                });
            }
            if (lastPostedVisibility != renderVisible)
            {
                lastPostedVisibility = renderVisible;
                PostToLive2D(new JsonObject
                {
                    ["type"] = JsonValue.CreateStringValue("set-visible"),
                    ["visible"] = JsonValue.CreateBooleanValue(renderVisible),
                });
            }
            if (lastPostedTargetFps != targetFps)
            {
                lastPostedTargetFps = targetFps;
                PostToLive2D(new JsonObject
                {
                    ["type"] = JsonValue.CreateStringValue("set-overlay-fps"),
                    ["targetFPS"] = JsonValue.CreateNumberValue(targetFps),
                });
            }
            if (lastPostedModelId != selectedModelId)
            {
                lastPostedModelId = selectedModelId;
                PostToLive2D(new JsonObject
                {
                    ["type"] = JsonValue.CreateStringValue("set-model"),
                    ["modelId"] = JsonValue.CreateStringValue(selectedModelId),
                });
            }
        }

        private bool UpdateRenderLeaseEligibility()
        {
            if (widget == null) return false;
            var eligible = OverlayPresentation.CanReportFrames(CurrentPresentationMode(), live2DReady, modelLoaded);
            OverlayRenderLease.SetEligibility(eligible, selectedModelId, eligible ? ReadWidgetBounds() : null);
            return eligible;
        }

        private string ReadWidgetBounds()
        {
            try
            {
                return OverlayPresentation.PhysicalBounds(
                    widget.WindowBounds, ActualWidth, DisplayInformation.GetForCurrentView().RawPixelsPerViewPixel);
            }
            catch (Exception error)
            {
                // A display transition must not interrupt the render heartbeat.
                Debug.WriteLine($"Widget bounds unavailable: {error.Message}");
                return null;
            }
        }

        private void PostToLive2D(JsonObject message)
        {
            if (Live2DView.CoreWebView2 == null) return;
            Live2DView.CoreWebView2.PostWebMessageAsJson(message.Stringify());
        }
    }
}
