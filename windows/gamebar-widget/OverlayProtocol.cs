using System;
using System.Collections.Generic;
using System.Diagnostics;
using Windows.Data.Json;
using Windows.Foundation.Collections;
using Windows.Storage;

namespace MochiPaw.GameBarWidget
{
    internal sealed class OverlayProtocol
    {
        public const int CurrentVersion = 1;
        private const string Prefix = "overlay.";
        private const int MaxInputBytes = 8 * 1024;
        internal event Action<string, string> DesktopInputReceived;

        // The app service and the page share a process. Persist preferences,
        // but never treat a previous process's activity flags as a live desktop session.
        public static readonly OverlayProtocol Shared = new OverlayProtocol();
        private readonly object gate = new object();
        private readonly Func<long> timestamp;
        private long desktopExpiresAt;
        private bool legacySettingsCleared;

        internal OverlayProtocol(Func<long> timestamp = null)
        {
            this.timestamp = timestamp ?? Stopwatch.GetTimestamp;
        }

        // Desktop state is refreshed every two seconds, even if unchanged.
        // Allow one missed refresh. Read-only polls must never extend the lease.
        private void CheckDesktopSession(IDictionary<string, object> settings, bool renew)
        {
            if (!legacySettingsCleared)
            {
                // Older v1 builds stored the foreground window in package settings.
                foreach (var field in new[]
                {
                    "process_name", "process_id", "window_handle", "x", "y",
                    "width", "height", "dpi_scale", "minimized",
                })
                {
                    settings.Remove(Key(field));
                }
                legacySettingsCleared = true;
            }
            var now = timestamp();
            if (desktopExpiresAt == 0 || now >= desktopExpiresAt)
            {
                if (ReadBool(settings, "enabled", false)) settings[Key("enabled")] = false;
                if (ReadBool(settings, "active", false)) settings[Key("active")] = false;
                OverlayRenderLease.Invalidate();
                desktopExpiresAt = 0;
            }
            if (renew) desktopExpiresAt = now + Stopwatch.Frequency * 5;
        }

        public ValueSet Handle(ValueSet request)
        {
            return Handle(request, ApplicationData.Current.LocalSettings.Values);
        }

        // Settings are injected so the validation logic can be unit-tested without package identity.
        internal ValueSet Handle(ValueSet request, IDictionary<string, object> settings)
        {
            if (settings == null) throw new ArgumentNullException(nameof(settings));
            if (request == null) return Error(null, "request is missing");
            if (!request.TryGetValue("protocol_version", out var rawVersion) ||
                !(rawVersion is int version) ||
                version != CurrentVersion)
            {
                return Error(ReadString(request, "type"), "unsupported protocol_version");
            }

            var type = ReadString(request, "type");
            if (String.IsNullOrWhiteSpace(type)) return Error(null, "type is required");

            ValueSet snapshot;
            lock (gate)
            {
                switch (type)
                {
                    case "set-overlay-fps":
                        if (!request.TryGetValue("target_fps", out var rawFps) ||
                            !(rawFps is int fps) ||
                            (fps != 60 && fps != 90 && fps != 120))
                        {
                            return Error(type, "target_fps must be 60, 90, or 120");
                        }
                        settings[Key("target_fps")] = fps;
                        break;

                    case "set-overlay-session":
                        if (!request.TryGetValue("enabled", out var enabledValue) ||
                            !(enabledValue is bool enabled))
                        {
                            return Error(type, "enabled must be a boolean");
                        }
                        if (!request.TryGetValue("target_fps", out var targetValue) ||
                            !(targetValue is int targetFps) ||
                            (targetFps != 60 && targetFps != 90 && targetFps != 120))
                        {
                            return Error(type, "target_fps must be 60, 90, or 120");
                        }
                        var hasSessionPassThrough = request.TryGetValue("pass_through", out var sessionPassThroughValue);
                        if (hasSessionPassThrough && !(sessionPassThroughValue is bool))
                        {
                            return Error(type, "pass_through must be a boolean");
                        }
                        var hasSessionModelId = request.TryGetValue("model_id", out var sessionModelValue);
                        if (hasSessionModelId && !(sessionModelValue is string))
                        {
                            return Error(type, "model_id must be a string");
                        }

                        CheckDesktopSession(settings, renew: true);
                        var previousEnabled = ReadBool(settings, "enabled", false);
                        var previousModelId = ReadString(settings, "model_id") ?? String.Empty;
                        settings[Key("enabled")] = enabled;
                        if (!enabled) settings[Key("active")] = false;
                        settings[Key("target_fps")] = targetFps;
                        if (hasSessionPassThrough) settings[Key("pass_through")] = (bool)sessionPassThroughValue;
                        if (hasSessionModelId) settings[Key("model_id")] = (string)sessionModelValue;
                        var nextModelId = hasSessionModelId
                            ? (string)sessionModelValue
                            : previousModelId;
                        if (!enabled || previousEnabled != enabled ||
                            !String.Equals(previousModelId, nextModelId, StringComparison.Ordinal))
                        {
                            OverlayRenderLease.Invalidate();
                        }
                        break;

                    case "set-overlay-state":
                        if (!request.TryGetValue("active", out var activeValue) ||
                            !(activeValue is bool active))
                        {
                            return Error(type, "active must be a boolean");
                        }
                        // Validate every field before writing so a rejected request leaves settings untouched.
                        var hasStateEnabled = request.TryGetValue("enabled", out var stateEnabledValue);
                        if (hasStateEnabled && !(stateEnabledValue is bool))
                        {
                            return Error(type, "enabled must be a boolean");
                        }
                        var hasStateFps = request.TryGetValue("target_fps", out var stateFpsValue);
                        if (hasStateFps &&
                            (!(stateFpsValue is int stateFps) ||
                             (stateFps != 60 && stateFps != 90 && stateFps != 120)))
                        {
                            return Error(type, "target_fps must be 60, 90, or 120");
                        }
                        var hasPassThrough = request.TryGetValue("pass_through", out var passThroughValue);
                        if (hasPassThrough && !(passThroughValue is bool))
                        {
                            return Error(type, "pass_through must be a boolean");
                        }
                        var hasModelId = request.TryGetValue("model_id", out var modelValue);
                        if (hasModelId && !(modelValue is string))
                        {
                            return Error(type, "model_id must be a string");
                        }

                        CheckDesktopSession(settings, renew: true);
                        var previousStateEnabled = ReadBool(settings, "enabled", false);
                        var previousStateActive = ReadBool(settings, "active", false);
                        var previousStateModelId = ReadString(settings, "model_id") ?? String.Empty;
                        SetIfChanged(settings, "active", active);
                        if (hasStateEnabled) SetIfChanged(settings, "enabled", stateEnabledValue);
                        if (hasStateFps) SetIfChanged(settings, "target_fps", stateFpsValue);
                        if (hasPassThrough) SetIfChanged(settings, "pass_through", passThroughValue);
                        if (hasModelId) SetIfChanged(settings, "model_id", modelValue);
                        var nextStateEnabled = hasStateEnabled ? (bool)stateEnabledValue : previousStateEnabled;
                        var nextStateModelId = hasModelId ? (string)modelValue : previousStateModelId;
                        if (!nextStateEnabled || !active || previousStateActive != active ||
                            !String.Equals(previousStateModelId, nextStateModelId, StringComparison.Ordinal))
                        {
                            OverlayRenderLease.Invalidate();
                        }
                        break;

                    case "get-overlay-state":
                        break;

                    default:
                        return Error(type, "unknown message type");
                }

                snapshot = Snapshot(type, settings);
            }

            // Input is a transient animation snapshot. Never put it in LocalSettings
            // or a reply, and never call the UI subscriber under the settings lock.
            if ((type == "get-overlay-state" || type == "set-overlay-state") &&
                (bool)snapshot["rendering"])
            {
                ForwardDesktopInput(ReadString(request, "input_frame"), (string)snapshot["model_id"]);
            }
            return snapshot;
        }

        private void ForwardDesktopInput(string json, string modelId)
        {
            var handler = DesktopInputReceived;
            if (handler == null || String.IsNullOrEmpty(json) ||
                json.Length > MaxInputBytes || System.Text.Encoding.UTF8.GetByteCount(json) > MaxInputBytes ||
                !JsonObject.TryParse(json, out var frame) ||
                !frame.TryGetValue("modelId", out var model) || model.ValueType != JsonValueType.String ||
                model.GetString() != modelId) return;

            var message = new JsonObject
            {
                ["type"] = JsonValue.CreateStringValue("desktop-input"),
                ["frame"] = frame,
            };
            handler(modelId, message.Stringify());
        }

        private static void SetIfChanged(IDictionary<string, object> settings, string field, object value)
        {
            var key = Key(field);
            if (!settings.TryGetValue(key, out var previous) || !Object.Equals(previous, value))
            {
                settings[key] = value;
            }
        }

        public ValueSet ReadStoredState()
        {
            lock (gate)
            {
                return Snapshot("widget-state", ApplicationData.Current.LocalSettings.Values);
            }
        }

        private ValueSet Snapshot(string type, IDictionary<string, object> settings)
        {
            CheckDesktopSession(settings, renew: false);
            var state = new ValueSet
            {
                ["protocol_version"] = CurrentVersion,
                ["accepted"] = true,
                ["type"] = type,
                ["enabled"] = ReadBool(settings, "enabled", false),
                ["active"] = ReadBool(settings, "active", false),
                ["visible"] = ReadBool(settings, "visible", false),
                ["target_fps"] = ReadInt(settings, "target_fps", 60),
                ["click_through"] = ReadBool(settings, "pass_through", true),
                // Preserve the v1 reply shape without tracking a game or window.
                ["process_name"] = String.Empty,
                ["process_id"] = 0,
                ["window_handle"] = 0L,
                ["x"] = 0,
                ["y"] = 0,
                ["width"] = 0,
                ["height"] = 0,
                ["dpi_scale"] = 1.0,
                ["minimized"] = false,
                ["model_id"] = ReadString(settings, "model_id") ?? String.Empty,
            };
            state["rendering"] = OverlayRenderLease.IsRendering(
                (bool)state["enabled"], (bool)state["active"], (string)state["model_id"], out var bounds);
            if (bounds != null) state["widget_bounds"] = bounds;
            return state;
        }

        private static string Key(string field) => Prefix + field;

        private static int ReadInt(IDictionary<string, object> settings, string field, int fallback)
        {
            return settings.TryGetValue(Key(field), out var value) && value is int number ? number : fallback;
        }

        private static bool ReadBool(IDictionary<string, object> settings, string field, bool fallback)
        {
            return settings.TryGetValue(Key(field), out var value) && value is bool flag ? flag : fallback;
        }

        private static string ReadString(IDictionary<string, object> settings, string field)
        {
            return settings.TryGetValue(Key(field), out var value) ? value as string : null;
        }

        private static string ReadString(ValueSet values, string field)
        {
            return values.TryGetValue(field, out var value) ? value as string : null;
        }

        private static ValueSet Error(string type, string error)
        {
            var response = new ValueSet
            {
                ["protocol_version"] = CurrentVersion,
                ["accepted"] = false,
                ["error"] = error,
            };
            if (!String.IsNullOrWhiteSpace(type)) response["type"] = type;
            return response;
        }
    }

    /// <summary>
    /// A short-lived, process-local proof that the visible Game Bar widget is
    /// producing frames for the selected model. It is deliberately not persisted
    /// in LocalSettings, so a crashed or suspended widget cannot leave a stale ACK.
    /// </summary>
    internal static class OverlayRenderLease
    {
        private static readonly object Gate = new object();
        private static readonly long LeaseTicks = Stopwatch.Frequency * 2;
        private static bool eligible;
        private static string modelId = String.Empty;
        private static long expiresAt;
        private static string widgetBounds;

        public static void SetEligibility(bool isEligible, string selectedModelId, string bounds = null)
        {
            lock (Gate)
            {
                var normalizedModelId = selectedModelId ?? String.Empty;
                if (eligible != isEligible ||
                    !String.Equals(modelId, normalizedModelId, StringComparison.Ordinal))
                {
                    expiresAt = 0;
                }
                eligible = isEligible;
                widgetBounds = isEligible ? bounds : null;
                modelId = normalizedModelId;
            }
        }

        public static void RecordHeartbeat(string renderedModelId, int renderedFrames)
        {
            if (renderedFrames <= 0) return;

            lock (Gate)
            {
                if (!eligible ||
                    !String.Equals(modelId, renderedModelId, StringComparison.Ordinal))
                {
                    expiresAt = 0;
                    return;
                }

                expiresAt = Stopwatch.GetTimestamp() + LeaseTicks;
            }
        }

        public static void Invalidate()
        {
            lock (Gate)
            {
                eligible = false;
                widgetBounds = null;
                expiresAt = 0;
            }
        }

        public static bool IsRendering(bool overlayEnabled, bool sessionActive, string selectedModelId)
        {
            return IsRendering(overlayEnabled, sessionActive, selectedModelId, out _);
        }

        public static bool IsRendering(bool overlayEnabled, bool sessionActive, string selectedModelId, out string bounds)
        {
            bounds = null;
            if (!overlayEnabled || !sessionActive) return false;

            lock (Gate)
            {
                if (!eligible ||
                    !String.Equals(modelId, selectedModelId, StringComparison.Ordinal))
                {
                    return false;
                }

                if (expiresAt == 0 || Stopwatch.GetTimestamp() >= expiresAt)
                {
                    expiresAt = 0;
                    return false;
                }

                bounds = widgetBounds;
                return true;
            }
        }
    }
}
