using System.Collections.Generic;
using Windows.Data.Json;
using Windows.Foundation.Collections;
using Xunit;

namespace MochiPaw.GameBarWidget.Tests
{
    public class OverlayProtocolTests
    {
        private readonly OverlayProtocol protocol = new OverlayProtocol();
        private const string Prefix = "overlay.";

        private static ValueSet Request(string type, params (string Key, object Value)[] fields)
        {
            var request = new ValueSet
            {
                ["protocol_version"] = OverlayProtocol.CurrentVersion,
                ["type"] = type,
            };
            foreach (var (key, value) in fields) request[key] = value;
            return request;
        }

        private static void AssertAccepted(ValueSet response, string type)
        {
            Assert.True((bool)response["accepted"], response.TryGetValue("error", out var e) ? e as string : null);
            Assert.Equal(type, response["type"]);
            Assert.Equal(OverlayProtocol.CurrentVersion, response["protocol_version"]);
        }

        private static void AssertRejected(ValueSet response, string expectedError)
        {
            Assert.False((bool)response["accepted"]);
            Assert.Equal(expectedError, response["error"]);
            Assert.Equal(OverlayProtocol.CurrentVersion, response["protocol_version"]);
        }

        // ---- Envelope validation ----

        [Fact]
        public void NullRequest_IsRejected()
        {
            var response = protocol.Handle(null, new Dictionary<string, object>());
            AssertRejected(response, "request is missing");
            Assert.False(response.ContainsKey("type"));
        }

        [Fact]
        public void MissingProtocolVersion_IsRejected()
        {
            var request = new ValueSet { ["type"] = "get-overlay-state" };
            var response = protocol.Handle(request, new Dictionary<string, object>());
            AssertRejected(response, "unsupported protocol_version");
            Assert.Equal("get-overlay-state", response["type"]);
        }

        public static IEnumerable<object[]> BadProtocolVersions => new[]
        {
            new object[] { 0 },
            new object[] { 2 },
            new object[] { 1L },   // long instead of int
            new object[] { 1.0 },  // double instead of int
            new object[] { "1" },
        };

        [Theory]
        [MemberData(nameof(BadProtocolVersions))]
        public void UnsupportedProtocolVersion_IsRejected(object version)
        {
            var request = new ValueSet { ["protocol_version"] = version, ["type"] = "get-overlay-state" };
            AssertRejected(protocol.Handle(request, new Dictionary<string, object>()), "unsupported protocol_version");
        }

        [Theory]
        [InlineData(null)]
        [InlineData("")]
        [InlineData("   ")]
        public void MissingType_IsRejected(string type)
        {
            var request = new ValueSet { ["protocol_version"] = OverlayProtocol.CurrentVersion };
            if (type != null) request["type"] = type;
            var response = protocol.Handle(request, new Dictionary<string, object>());
            AssertRejected(response, "type is required");
            Assert.False(response.ContainsKey("type"));
        }

        [Fact]
        public void UnknownType_IsRejected()
        {
            AssertRejected(
                protocol.Handle(Request("explode"), new Dictionary<string, object>()),
                "unknown message type");
        }

        // ---- set-overlay-fps ----

        [Theory]
        [InlineData(60)]
        [InlineData(90)]
        [InlineData(120)]
        public void SetFps_SupportedValues_AreStoredAndEchoed(int fps)
        {
            var settings = new Dictionary<string, object>();
            var response = protocol.Handle(Request("set-overlay-fps", ("target_fps", fps)), settings);

            AssertAccepted(response, "set-overlay-fps");
            Assert.Equal(fps, response["target_fps"]);
            Assert.Equal(fps, settings[Prefix + "target_fps"]);
        }

        [Theory]
        [InlineData(0)]
        [InlineData(-60)]
        [InlineData(30)]
        [InlineData(59)]
        [InlineData(61)]
        [InlineData(144)]
        [InlineData(240)]
        public void SetFps_UnsupportedValues_AreRejectedWithoutWriting(int fps)
        {
            var settings = new Dictionary<string, object>();
            AssertRejected(
                protocol.Handle(Request("set-overlay-fps", ("target_fps", fps)), settings),
                "target_fps must be 60, 90, or 120");
            Assert.Empty(settings);
        }

        // The protocol uses `is int`, so numerically valid values of other types are rejected.
        // The bridge converts JSON integers with TryGetInt32, so senders must not send 60.0 or Int64.
        public static IEnumerable<object[]> NonInt32Fps => new[]
        {
            new object[] { 60L },
            new object[] { 60.0 },
            new object[] { (short)60 },
            new object[] { (uint)60 },
            new object[] { "60" },
            new object[] { true },
        };

        [Theory]
        [MemberData(nameof(NonInt32Fps))]
        public void SetFps_NonInt32Types_AreRejected(object fps)
        {
            var settings = new Dictionary<string, object>();
            AssertRejected(
                protocol.Handle(Request("set-overlay-fps", ("target_fps", fps)), settings),
                "target_fps must be 60, 90, or 120");
            Assert.Empty(settings);
        }

        [Fact]
        public void SetFps_MissingValue_IsRejected()
        {
            AssertRejected(
                protocol.Handle(Request("set-overlay-fps"), new Dictionary<string, object>()),
                "target_fps must be 60, 90, or 120");
        }

        // ---- set-overlay-session ----

        [Fact]
        public void SetSession_ValidRequest_StoresAllFields()
        {
            var settings = new Dictionary<string, object>();
            var response = protocol.Handle(Request("set-overlay-session",
                ("enabled", true), ("target_fps", 120), ("pass_through", false), ("model_id", "keyboard")), settings);

            AssertAccepted(response, "set-overlay-session");
            Assert.Equal(true, response["enabled"]);
            Assert.Equal(120, response["target_fps"]);
            Assert.Equal(false, response["click_through"]);
            Assert.Equal("keyboard", response["model_id"]);
        }

        [Fact]
        public void SetSession_OptionalFieldsOmitted_UsesDefaults()
        {
            var response = protocol.Handle(Request("set-overlay-session",
                ("enabled", false), ("target_fps", 90)), new Dictionary<string, object>());

            AssertAccepted(response, "set-overlay-session");
            Assert.Equal(true, response["click_through"]);
            Assert.Equal(string.Empty, response["model_id"]);
        }

        [Fact]
        public void SetSession_MissingEnabled_IsRejectedWithoutWriting()
        {
            var settings = new Dictionary<string, object>();
            AssertRejected(
                protocol.Handle(Request("set-overlay-session", ("target_fps", 60)), settings),
                "enabled must be a boolean");
            Assert.Empty(settings);
        }

        [Theory]
        [InlineData(1)]
        [InlineData("true")]
        public void SetSession_NonBooleanEnabled_IsRejected(object enabled)
        {
            AssertRejected(
                protocol.Handle(Request("set-overlay-session", ("enabled", enabled), ("target_fps", 60)),
                    new Dictionary<string, object>()),
                "enabled must be a boolean");
        }

        [Theory]
        [InlineData(144)]
        [InlineData(60L)]
        [InlineData(60.0)]
        public void SetSession_InvalidFps_IsRejectedWithoutWriting(object fps)
        {
            var settings = new Dictionary<string, object>();
            AssertRejected(
                protocol.Handle(Request("set-overlay-session", ("enabled", true), ("target_fps", fps)), settings),
                "target_fps must be 60, 90, or 120");
            Assert.Empty(settings);
        }

        [Fact]
        public void SetSession_MissingFps_IsRejected()
        {
            AssertRejected(
                protocol.Handle(Request("set-overlay-session", ("enabled", true)), new Dictionary<string, object>()),
                "target_fps must be 60, 90, or 120");
        }

        [Fact]
        public void SetSession_NonBooleanPassThrough_IsRejected()
        {
            AssertRejected(
                protocol.Handle(Request("set-overlay-session",
                    ("enabled", true), ("target_fps", 60), ("pass_through", "yes")), new Dictionary<string, object>()),
                "pass_through must be a boolean");
        }

        [Fact]
        public void SetSession_NonStringModelId_IsRejected()
        {
            AssertRejected(
                protocol.Handle(Request("set-overlay-session",
                    ("enabled", true), ("target_fps", 60), ("model_id", 7)), new Dictionary<string, object>()),
                "model_id must be a string");
        }

        // ---- set-overlay-state ----

        [Fact]
        public void SetState_ActiveOnly_IsAccepted()
        {
            var response = protocol.Handle(Request("set-overlay-state", ("active", true)),
                new Dictionary<string, object>());
            AssertAccepted(response, "set-overlay-state");
            Assert.Equal(true, response["active"]);
            Assert.Equal(60, response["target_fps"]);
        }

        [Fact]
        public void SetState_MissingActive_IsRejectedWithoutWriting()
        {
            var settings = new Dictionary<string, object>();
            AssertRejected(
                protocol.Handle(Request("set-overlay-state", ("target_fps", 90)), settings),
                "active must be a boolean");
            Assert.Empty(settings);
        }

        [Theory]
        [InlineData(60)]
        [InlineData(90)]
        [InlineData(120)]
        public void SetState_OptionalSupportedFps_IsStored(int fps)
        {
            var response = protocol.Handle(Request("set-overlay-state", ("active", true), ("target_fps", fps)),
                new Dictionary<string, object>());
            AssertAccepted(response, "set-overlay-state");
            Assert.Equal(fps, response["target_fps"]);
        }

        [Theory]
        [InlineData(30)]
        [InlineData(144)]
        [InlineData(60L)]
        [InlineData(60.0)]
        [InlineData("60")]
        public void SetState_OptionalInvalidFps_IsRejected(object fps)
        {
            AssertRejected(
                protocol.Handle(Request("set-overlay-state", ("active", true), ("target_fps", fps)),
                    new Dictionary<string, object>()),
                "target_fps must be 60, 90, or 120");
        }

        [Fact]
        public void SetState_NonBooleanEnabled_IsRejected()
        {
            AssertRejected(
                protocol.Handle(Request("set-overlay-state", ("active", true), ("enabled", 1)),
                    new Dictionary<string, object>()),
                "enabled must be a boolean");
        }

        // ---- Rejected requests must not partially write settings ----

        private static Dictionary<string, object> SeededSettings() => new Dictionary<string, object>
        {
            [Prefix + "active"] = false,
            [Prefix + "enabled"] = false,
            [Prefix + "target_fps"] = 60,
            [Prefix + "pass_through"] = true,
            [Prefix + "model_id"] = "standard",
        };

        [Fact]
        public void SetState_ActiveTrueWithInvalidFps_DoesNotSaveActive()
        {
            var empty = new Dictionary<string, object>();
            AssertRejected(
                protocol.Handle(Request("set-overlay-state", ("active", true), ("target_fps", 144)), empty),
                "target_fps must be 60, 90, or 120");
            Assert.False(empty.ContainsKey(Prefix + "active"));
            Assert.Empty(empty);

            var seeded = SeededSettings();
            protocol.Handle(Request("set-overlay-state", ("active", true), ("target_fps", 144)), seeded);
            Assert.Equal(false, seeded[Prefix + "active"]);
            Assert.Equal(SeededSettings(), seeded);

            var state = protocol.Handle(Request("get-overlay-state"), seeded);
            Assert.Equal(false, state["active"]);
        }

        public static IEnumerable<object[]> InvalidStateRequests => new[]
        {
            new object[] { "enabled", 1, "enabled must be a boolean" },
            new object[] { "target_fps", 60L, "target_fps must be 60, 90, or 120" },
            new object[] { "pass_through", "yes", "pass_through must be a boolean" },
            new object[] { "model_id", 7, "model_id must be a string" },
        };

        [Theory]
        [MemberData(nameof(InvalidStateRequests))]
        public void SetState_AnyInvalidField_LeavesSettingsUnchanged(string field, object value, string error)
        {
            var settings = SeededSettings();
            AssertRejected(
                protocol.Handle(Request("set-overlay-state",
                    ("active", true), ("enabled", true), ("target_fps", 120), ("pass_through", false),
                    ("model_id", "keyboard"), ("process_name", "game.exe"), ("width", 1920),
                    (field, value)), settings),
                error);
            Assert.Equal(SeededSettings(), settings);
        }

        public static IEnumerable<object[]> InvalidSessionRequests => new[]
        {
            new object[] { "pass_through", "yes", "pass_through must be a boolean" },
            new object[] { "model_id", 7, "model_id must be a string" },
        };

        [Theory]
        [MemberData(nameof(InvalidSessionRequests))]
        public void SetSession_InvalidOptionalField_LeavesSettingsUnchanged(string field, object value, string error)
        {
            var settings = SeededSettings();
            AssertRejected(
                protocol.Handle(Request("set-overlay-session",
                    ("enabled", true), ("target_fps", 120), (field, value)), settings),
                error);
            Assert.Equal(SeededSettings(), settings);
        }

        [Fact]
        public void SetState_IgnoresLegacyTargetAndRemovesStoredWindowData()
        {
            var settings = new Dictionary<string, object>
            {
                [Prefix + "process_name"] = "old.exe",
                [Prefix + "window_handle"] = 123L,
                [Prefix + "width"] = 100,
            };
            var response = protocol.Handle(Request("set-overlay-state",
                ("active", true),
                ("process_name", "game.exe"),
                ("process_id", 4242),
                ("window_handle", 0x1234L),
                ("x", -10), ("y", 20), ("width", 1920), ("height", 1080),
                ("dpi_scale", 1.5),
                ("minimized", true)), settings);

            AssertAccepted(response, "set-overlay-state");
            Assert.Equal(true, response["active"]);
            Assert.Equal(string.Empty, response["process_name"]);
            Assert.Equal(0, response["process_id"]);
            Assert.Equal(0L, response["window_handle"]);
            Assert.Equal(0, response["x"]);
            Assert.Equal(0, response["y"]);
            Assert.Equal(0, response["width"]);
            Assert.Equal(0, response["height"]);
            Assert.Equal(1.0, response["dpi_scale"]);
            Assert.Equal(false, response["minimized"]);
            Assert.Single(settings);
            Assert.Equal(true, settings[Prefix + "active"]);
        }

        [Theory]
        [InlineData(true)]
        [InlineData(false)]
        public void RestartedWidget_DoesNotInheritAnOldDesktopSession(bool wasActive)
        {
            var settings = SeededSettings();
            settings[Prefix + "enabled"] = true;
            settings[Prefix + "active"] = wasActive;
            settings[Prefix + "model_id"] = "keyboard";
            settings[Prefix + "target_fps"] = 90;

            var snapshot = protocol.Handle(Request("get-overlay-state"), settings);
            Assert.False((bool)snapshot["enabled"]);
            Assert.False((bool)snapshot["active"]);
            Assert.False((bool)snapshot["rendering"]);
            Assert.Equal("keyboard", snapshot["model_id"]);
            Assert.Equal(90, snapshot["target_fps"]);
        }

        [Fact]
        public void DesktopTimeout_PollsAndInvalidRequestsCannotKeepAStaleGameAlive()
        {
            long now = 0;
            var session = new OverlayProtocol(() => now);
            var settings = SeededSettings();
            var active = Request("set-overlay-state", ("enabled", true), ("active", true));
            session.Handle(active, settings);
            now = 4 * System.Diagnostics.Stopwatch.Frequency;
            Assert.True((bool)session.Handle(Request("get-overlay-state"), settings)["enabled"]);
            AssertRejected(session.Handle(Request("set-overlay-state", ("active", "invalid")), settings),
                "active must be a boolean");
            session.Handle(Request("set-overlay-fps", ("target_fps", 120)), settings);
            now += System.Diagnostics.Stopwatch.Frequency;
            var expired = session.Handle(Request("get-overlay-state"), settings);
            Assert.Equal(OverlayPresentationMode.Preview, OverlayPresentation.Resolve(
                (bool)expired["enabled"], (bool)expired["active"], true));
            Assert.False((bool)expired["active"]);
            Assert.Equal(120, expired["target_fps"]);
        }

        [Fact]
        public void ReconnectWithoutInterveningPoll_RequiresNewFrames()
        {
            long now = 0;
            var session = new OverlayProtocol(() => now);
            var settings = SeededSettings();
            var active = Request("set-overlay-state", ("enabled", true), ("active", true));
            session.Handle(active, settings);
            OverlayRenderLease.SetEligibility(true, "standard");
            OverlayRenderLease.RecordHeartbeat("standard", 3);
            now = 4 * System.Diagnostics.Stopwatch.Frequency;
            Assert.True((bool)session.Handle(active, settings)["rendering"]);
            now += 2 * System.Diagnostics.Stopwatch.Frequency;
            Assert.True((bool)session.Handle(Request("get-overlay-state"), settings)["rendering"]);
            now += 4 * System.Diagnostics.Stopwatch.Frequency;
            var resumed = session.Handle(active, settings);
            Assert.True((bool)resumed["active"]);
            Assert.False((bool)resumed["rendering"]);
            OverlayRenderLease.SetEligibility(true, "standard");
            OverlayRenderLease.RecordHeartbeat("standard", 1);
            Assert.True((bool)session.Handle(Request("get-overlay-state"), settings)["rendering"]);
            OverlayRenderLease.Invalidate();
        }

        // ---- get-overlay-state ----

        [Fact]
        public void GetState_EmptySettings_ReturnsDefaults()
        {
            var response = protocol.Handle(Request("get-overlay-state"), new Dictionary<string, object>());

            AssertAccepted(response, "get-overlay-state");
            Assert.Equal(false, response["enabled"]);
            Assert.Equal(false, response["active"]);
            Assert.Equal(false, response["visible"]);
            Assert.Equal(60, response["target_fps"]);
            Assert.Equal(true, response["click_through"]);
            Assert.Equal(string.Empty, response["process_name"]);
            Assert.Equal(0L, response["window_handle"]);
            Assert.Equal(1.0, response["dpi_scale"]);
            Assert.Equal(string.Empty, response["model_id"]);
        }

        [Fact]
        public void GetState_ReflectsPreviouslyStoredSettings()
        {
            var settings = new Dictionary<string, object>();
            protocol.Handle(Request("set-overlay-fps", ("target_fps", 90)), settings);
            var response = protocol.Handle(Request("get-overlay-state"), settings);

            Assert.Equal(90, response["target_fps"]);
        }

        [Fact]
        public void GetState_CorruptStoredFps_FallsBackToDefault()
        {
            var settings = new Dictionary<string, object> { [Prefix + "target_fps"] = "fast" };
            var response = protocol.Handle(Request("get-overlay-state"), settings);

            Assert.Equal(60, response["target_fps"]);
        }

        [Fact]
        public void LeaseRequiresVisibleMatchingFramesAndExpires()
        {
            OverlayRenderLease.Invalidate();
            OverlayRenderLease.RecordHeartbeat("standard", 20);
            OverlayRenderLease.SetEligibility(true, "standard");
            OverlayRenderLease.RecordHeartbeat("standard", 0);
            Assert.False(OverlayRenderLease.IsRendering(true, true, "standard"));
            OverlayRenderLease.RecordHeartbeat("standard", 20);
            Assert.True(OverlayRenderLease.IsRendering(true, true, "standard"));
            Assert.False(OverlayRenderLease.IsRendering(true, false, "standard"));
            Assert.False(OverlayRenderLease.IsRendering(false, true, "standard"));
            Assert.False(OverlayRenderLease.IsRendering(true, true, "keyboard"));
            OverlayRenderLease.SetEligibility(false, "standard");
            OverlayRenderLease.SetEligibility(true, "standard");
            Assert.False(OverlayRenderLease.IsRendering(true, true, "standard"));
            OverlayRenderLease.RecordHeartbeat("standard", 20);
            System.Threading.Thread.Sleep(2100);
            Assert.False(OverlayRenderLease.IsRendering(true, true, "standard"));
            OverlayRenderLease.Invalidate();
        }

        [Theory]
        [InlineData("get-overlay-state")]
        [InlineData("set-overlay-state")]
        public void InputFrame_OnlyReachesLiveRendererAndNeverTouchesSettings(string type)
        {
            var settings = new Dictionary<string, object>();
            var state = Request("set-overlay-state", ("enabled", true), ("active", true),
                ("model_id", "keyboard"), ("target_fps", 90), ("pass_through", true));
            protocol.Handle(state, settings);
            var readOnly = new System.Collections.ObjectModel.ReadOnlyDictionary<string, object>(settings);
            var request = type == "get-overlay-state" ? Request(type) : state;
            request["input_frame"] = "{\"modelId\":\"keyboard\",\"params\":{\"p\":0.5},\"layers\":[\"left\"]}";
            var messages = new List<(string Model, string Json)>();
            protocol.DesktopInputReceived += (modelId, message) => messages.Add((modelId, message));

            OverlayRenderLease.SetEligibility(true, "keyboard");
            protocol.Handle(request, readOnly);
            Assert.Empty(messages);
            OverlayRenderLease.RecordHeartbeat("keyboard", 1);
            var reply = protocol.Handle(request, readOnly);
            AssertAccepted(reply, type);
            Assert.False(reply.ContainsKey("input_frame"));
            var delivered = Assert.Single(messages);
            Assert.Equal("keyboard", delivered.Model);
            var message = JsonObject.Parse(delivered.Json);
            Assert.Equal("desktop-input", message.GetNamedString("type"));
            var frame = message.GetNamedObject("frame");
            Assert.Equal(0.5, frame.GetNamedObject("params").GetNamedNumber("p"));
            Assert.Equal("left", frame.GetNamedArray("layers").GetStringAt(0));

            OverlayRenderLease.SetEligibility(false, "keyboard");
            protocol.Handle(request, readOnly);
            Assert.Single(messages);
        }

        [Fact]
        public void InputFrame_SkipsInvalidStaleAndExpiredInput()
        {
            long now = 1;
            var service = new OverlayProtocol(() => now);
            var settings = new Dictionary<string, object>();
            var received = 0;
            service.DesktopInputReceived += (_, __) => received++;
            service.Handle(Request("set-overlay-state", ("enabled", true), ("active", true),
                ("model_id", "gamepad")), settings);
            OverlayRenderLease.SetEligibility(true, "gamepad");
            OverlayRenderLease.RecordHeartbeat("gamepad", 1);
            const string input = "{\"modelId\":\"gamepad\"}";
            foreach (var frame in new object[] { 42, "", "{", "[]", "{}", "{\"modelId\":7}",
                "{\"modelId\":\"keyboard\"}", input + new string(' ', 8192) })
            {
                var reply = service.Handle(Request("get-overlay-state", ("input_frame", frame)), settings);
                AssertAccepted(reply, "get-overlay-state");
                Assert.Equal(true, reply["rendering"]);
            }
            service.Handle(Request("set-overlay-fps", ("target_fps", 90), ("input_frame", input)), settings);
            var rejected = service.Handle(Request("set-overlay-state", ("active", "bad"), ("input_frame", input)), settings);
            Assert.Equal(false, rejected["accepted"]);
            now += 6 * System.Diagnostics.Stopwatch.Frequency;
            var expired = service.Handle(Request("get-overlay-state", ("input_frame", input)), settings);
            Assert.Equal(false, expired["rendering"]);
            Assert.Equal(0, received);
        }

        [Fact]
        public void WidgetBounds_OnlyReturnedWithLiveFramesAndNeverPersisted()
        {
            var settings = new Dictionary<string, object>();
            protocol.Handle(Request("set-overlay-state", ("enabled", true), ("active", true),
                ("model_id", "standard")), settings);
            ValueSet Read() => protocol.Handle(Request("get-overlay-state"), settings);
            const string bounds = "{\"x\":-5,\"y\":35,\"width\":600,\"height\":600}";
            OverlayRenderLease.SetEligibility(true, "standard", bounds);
            Assert.False(Read().ContainsKey("widget_bounds"));
            OverlayRenderLease.RecordHeartbeat("standard", 10);
            Assert.Equal(bounds, Read()["widget_bounds"]);
            Assert.Equal(0, Read()["width"]);
            Assert.False(settings.ContainsKey(Prefix + "widget_bounds"));
            OverlayRenderLease.SetEligibility(false, "standard");
            Assert.False(Read().ContainsKey("widget_bounds"));
        }

        [Fact]
        public void Handoff_RequiresFreshVisibleFramesAfterReopeningTheWidget()
        {
            var settings = new Dictionary<string, object>();
            var state = protocol.Handle(Request("set-overlay-state",
                ("enabled", true), ("active", true), ("model_id", "gamepad")), settings);
            AssertAccepted(state, "set-overlay-state");

            bool Rendering() => (bool)protocol.Handle(Request("get-overlay-state"), settings)["rendering"];
            void SetVisible(bool visible)
            {
                var mode = OverlayPresentation.Resolve((bool)state["enabled"], (bool)state["active"], visible);
                OverlayRenderLease.SetEligibility(OverlayPresentation.CanReportFrames(mode, true, true), "gamepad");
            }

            SetVisible(true);
            Assert.False(Rendering());
            OverlayRenderLease.RecordHeartbeat("gamepad", 24);
            Assert.True(Rendering());
            SetVisible(false);
            OverlayRenderLease.RecordHeartbeat("gamepad", 24);
            Assert.False(Rendering());
            SetVisible(true);
            Assert.False(Rendering());
            OverlayRenderLease.RecordHeartbeat("gamepad", 24);
            Assert.True(Rendering());
            OverlayRenderLease.Invalidate();
        }

        [Fact]
        public void ProtocolRevokesAcknowledgementOnChangeDisableAndReactivation()
        {
            var settings = new Dictionary<string, object>();
            ValueSet State(string model, bool enabled, bool active) =>
                protocol.Handle(Request("set-overlay-state",
                    ("enabled", enabled), ("active", active), ("model_id", model)), settings);

            Assert.Equal(false, State("standard", true, true)["rendering"]);
            OverlayRenderLease.SetEligibility(true, "standard");
            OverlayRenderLease.RecordHeartbeat("standard", 30);
            Assert.Equal(true, State("standard", true, true)["rendering"]);
            Assert.Equal(false, State("keyboard", true, true)["rendering"]);
            OverlayRenderLease.SetEligibility(true, "keyboard");
            OverlayRenderLease.RecordHeartbeat("standard", 30);
            Assert.Equal(false, State("keyboard", true, true)["rendering"]);
            OverlayRenderLease.RecordHeartbeat("keyboard", 30);
            Assert.Equal(true, State("keyboard", true, true)["rendering"]);
            Assert.Equal(false, State("keyboard", true, false)["rendering"]);
            Assert.Equal(false, State("keyboard", true, true)["rendering"]);
            OverlayRenderLease.SetEligibility(true, "keyboard");
            OverlayRenderLease.RecordHeartbeat("keyboard", 30);
            Assert.Equal(false, State("keyboard", false, false)["rendering"]);
            Assert.Equal(false, State("keyboard", true, true)["rendering"]);
        }
    }
}
