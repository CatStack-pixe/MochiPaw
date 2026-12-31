// SPDX-FileCopyrightText: 2026 InfinityXCat
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0

use futures_channel::oneshot;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{
    AppHandle, Emitter, Manager, Runtime, WebviewWindow, command, webview::PlatformWebview,
};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::windows::named_pipe::ClientOptions;
use webview2_com::Microsoft::Web::WebView2::Win32::{
    COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL, ICoreWebView2_19,
};
use windows::Win32::Foundation::HWND;
use windows::Win32::UI::WindowsAndMessaging::{
    HWND_NOTOPMOST, HWND_TOPMOST, IsWindowVisible, SW_HIDE, SW_SHOWNOACTIVATE, SWP_NOACTIVATE,
    SWP_NOMOVE, SWP_NOSIZE, SetWindowPos, ShowWindow,
};
use windows::core::Interface;

use super::{
    MAIN_WINDOW_LABEL, OVERLAY_STATE_CHANGED_EVENT, OverlaySessionConfig, OverlayWindowState,
    WebviewMemoryTarget, normalize_overlay_target_fps,
};

// Serialize polls and settings updates so an older reply cannot suspend a new session.
static OVERLAY_SESSION_STATE: tauri::async_runtime::Mutex<Option<OverlaySession>> =
    tauri::async_runtime::Mutex::const_new(None);
const GAMEBAR_PIPE: &str = r"\\.\pipe\MochiPaw.GameBarOverlay";
const GAMEBAR_IPC_TIMEOUT: Duration = Duration::from_secs(2);
const GAMEBAR_HEARTBEAT: Duration = Duration::from_secs(2);
const IDLE_POLL_INTERVAL: Duration = Duration::from_millis(250);
const INPUT_POLL_INTERVAL: Duration = Duration::from_micros(1_000_000 / 30);
const MAX_INPUT_BYTES: usize = 8 * 1024;

// Input must never queue behind pipe I/O. Keep only the latest complete snapshot.
static OVERLAY_INPUT: Mutex<Option<String>> = Mutex::new(None);

fn validate_input_frame(frame: &str) -> Result<(), String> {
    if frame.len() > MAX_INPUT_BYTES {
        return Err("Game Bar input frame too large".into());
    }
    if !frame.is_empty()
        && !matches!(
            serde_json::from_str(frame),
            Ok(serde_json::Value::Object(_))
        )
    {
        return Err("Game Bar input frame must be a JSON object".into());
    }
    Ok(())
}

#[command]
pub fn set_overlay_input<R: Runtime>(
    window: WebviewWindow<R>,
    frame: String,
) -> Result<(), String> {
    if window.label() != MAIN_WINDOW_LABEL {
        return Err("Only the main window can update Game Bar input".into());
    }
    validate_input_frame(&frame)?;
    *OVERLAY_INPUT.lock().unwrap() = (!frame.is_empty()).then_some(frame);
    Ok(())
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Deserialize, serde::Serialize)]
struct WidgetBounds {
    x: i32,
    y: i32,
    width: i32,
    height: i32,
}

fn parse_widget_bounds(snapshot: &serde_json::Value) -> Option<WidgetBounds> {
    let json = snapshot.get("widget_bounds")?.as_str()?;
    // Serde can also deserialize structs from positional arrays. Only accept
    // the named rectangle, and allow monitors left of or above the primary.
    if !json.trim_start().starts_with('{') {
        return None;
    }
    let bounds: WidgetBounds = serde_json::from_str(json).ok()?;
    if bounds.width <= 0 || bounds.height <= 0 {
        return None;
    }
    bounds.x.checked_add(bounds.width)?;
    bounds.y.checked_add(bounds.height)?;
    Some(bounds)
}

struct OverlaySession {
    // Ephemeral geometry is for the main WebView only, never the settings snapshot.
    widget_bounds: Option<WidgetBounds>,
    config: OverlaySessionConfig,
    snapshot: OverlayWindowState,
    poller: Option<tauri::async_runtime::JoinHandle<()>>,
    last_sent: Option<(OverlaySessionConfig, Instant)>,
    // Some means the widget owns rendering. The bool records whether to show
    // the desktop again, including explicit show/hide requests during handoff.
    restore_visible: Option<bool>,
}

#[command]
pub async fn set_overlay_session<R: Runtime>(
    app_handle: AppHandle<R>,
    mut config: OverlaySessionConfig,
) -> Result<OverlayWindowState, String> {
    config.target_fps = normalize_overlay_target_fps(config.target_fps);
    // Never send a local model name or path to the widget.
    if !matches!(
        config.model_id.as_deref(),
        Some("standard" | "keyboard" | "gamepad")
    ) {
        config.model_id = None;
    }
    let mut session = OVERLAY_SESSION_STATE.lock().await;
    let snapshot = if config.enabled {
        let current = session.get_or_insert_with(|| OverlaySession {
            config: config.clone(),
            widget_bounds: None,
            last_sent: None,
            restore_visible: None,
            snapshot: Default::default(),
            poller: None,
        });
        if current.config.model_id != config.model_id {
            *OVERLAY_INPUT.lock().unwrap() = None;
        }
        current.config = config;
        if current.poller.is_none() {
            current.poller = Some(tauri::async_runtime::spawn(monitor_widget(
                app_handle.clone(),
            )));
        }
        current.poll(&app_handle).await?
    } else {
        *OVERLAY_INPUT.lock().unwrap() = None;
        if let Some(previous) = session.as_mut() {
            previous.config = config;
            previous.set_handoff(&app_handle, false)?;
            if let Some(poller) = previous.poller.take() {
                poller.abort();
            }
            // A cold start with the switch off must not contact the bridge.
            let _ = previous.send_gamebar_state().await;
            *session = None;
        }
        OverlayWindowState::default()
    };
    let _ = app_handle.emit(OVERLAY_STATE_CHANGED_EVENT, snapshot.clone());
    Ok(snapshot)
}

// A hidden WebView can suspend JS timers. Keep the heartbeat and window
// restoration on the native runtime, even when no settings page is open.
async fn monitor_widget<R: Runtime>(app: AppHandle<R>) {
    let mut delay = IDLE_POLL_INTERVAL;
    loop {
        tokio::time::sleep(delay).await;
        let mut session = OVERLAY_SESSION_STATE.lock().await;
        let Some(current) = session.as_mut() else {
            return;
        };
        let started = Instant::now();
        let previous = current.snapshot.clone();
        let rendering = match current.poll(&app).await {
            Ok(snapshot) => {
                let rendering = snapshot.gamebar_rendering;
                if snapshot != previous {
                    let _ = app.emit(OVERLAY_STATE_CHANGED_EVENT, snapshot);
                }
                rendering
            }
            Err(_) => false,
        };
        delay = if rendering {
            // The hidden main WebView cannot rely on requestAnimationFrame. Give it
            // the time between polls to sample and publish the next input snapshot.
            let _ = app.emit_to(
                MAIN_WINDOW_LABEL,
                "overlay-input-tick",
                current.widget_bounds,
            );
            // Account for IPC latency while allowing the single-use pipe to reopen.
            INPUT_POLL_INTERVAL
                .saturating_sub(started.elapsed())
                .max(Duration::from_millis(5))
        } else {
            IDLE_POLL_INTERVAL
        };
    }
}

#[command]
pub async fn get_overlay_window_state() -> Result<OverlayWindowState, String> {
    let session = OVERLAY_SESSION_STATE.lock().await;
    Ok(session
        .as_ref()
        .map(|s| s.snapshot.clone())
        .unwrap_or_default())
}

impl OverlaySession {
    fn active(&self) -> bool {
        self.config.enabled && self.config.visible && self.config.model_id.is_some()
    }

    async fn poll<R: Runtime>(&mut self, app: &AppHandle<R>) -> Result<OverlayWindowState, String> {
        if !self.active() {
            // Local changes take effect even if the widget is unreachable.
            self.set_handoff(app, false)?;
        }
        let reply = self.send_gamebar_state().await;
        let rendering = matches!(reply, Ok(true));
        self.set_handoff(app, rendering)?;
        self.snapshot = OverlayWindowState {
            enabled: self.config.enabled,
            active: self.active(),
            target_fps: self.config.target_fps,
            model_id: self.config.model_id.clone(),
            gamebar_active: reply.is_ok(),
            gamebar_rendering: rendering,
            error: reply.err(),
        };
        Ok(self.snapshot.clone())
    }

    fn set_handoff<R: Runtime>(
        &mut self,
        app: &AppHandle<R>,
        rendering: bool,
    ) -> Result<(), String> {
        if self.restore_visible.is_some() == rendering {
            return Ok(());
        }
        let window = app
            .get_webview_window(MAIN_WINDOW_LABEL)
            .ok_or("Main window unavailable")?;
        let hwnd = window.hwnd().map_err(|error| error.to_string())?;
        // Never replay a previous handoff's input on reconnect.
        *OVERLAY_INPUT.lock().unwrap() = None;
        if rendering {
            let was_visible = unsafe { ShowWindow(hwnd, SW_HIDE).as_bool() };
            if unsafe { IsWindowVisible(hwnd).as_bool() } {
                return Err("Could not hide the desktop pet".into());
            }
            self.restore_visible = Some(was_visible);
            request_webview_memory_target(&window, WebviewMemoryTarget::Low);
        } else {
            if self.restore_visible == Some(true) && self.config.visible {
                request_webview_memory_target(&window, WebviewMemoryTarget::Normal);
                let _ = unsafe { ShowWindow(hwnd, SW_SHOWNOACTIVATE) };
            }
            self.restore_visible = None;
        }
        Ok(())
    }

    fn state_message(&self) -> serde_json::Value {
        serde_json::json!({
            "protocol_version": 1,
            "type": "set-overlay-state",
            "enabled": self.config.enabled,
            "target_fps": self.config.target_fps,
            "pass_through": self.config.pass_through,
            "model_id": self.config.model_id,
            "active": self.active(),
        })
    }

    fn rendering_status(&self, snapshot: &serde_json::Value) -> Option<bool> {
        if snapshot["enabled"] != self.config.enabled
            || snapshot["active"] != self.active()
            || (self.active() && snapshot["model_id"].as_str() != self.config.model_id.as_deref())
        {
            return None;
        }
        Some(self.active() && snapshot["rendering"] == true)
    }

    fn request_message(&self, frame: Option<String>) -> (serde_json::Value, bool) {
        // Compare configuration only. Changing input must not cause settings writes.
        let send_state = self
            .last_sent
            .as_ref()
            .is_none_or(|(last, sent)| *last != self.config || sent.elapsed() >= GAMEBAR_HEARTBEAT);
        let mut message = if send_state {
            self.state_message()
        } else {
            serde_json::json!({"protocol_version": 1, "type": "get-overlay-state"})
        };
        if self.active()
            && self.snapshot.gamebar_rendering
            && self.config.model_id == self.snapshot.model_id
            && let Some(frame) = frame
        {
            message["input_frame"] = frame.into();
        }
        (message, send_state)
    }

    async fn send_gamebar_state(&mut self) -> Result<bool, String> {
        self.widget_bounds = None;
        let frame = OVERLAY_INPUT.lock().unwrap().clone();
        let (message, send_state) = self.request_message(frame);
        let snapshot = match gamebar_request(GAMEBAR_PIPE, &message, GAMEBAR_IPC_TIMEOUT).await {
            Ok(response) => response,
            Err(error) => {
                self.last_sent = None;
                return Err(error);
            }
        };
        let Some(rendering) = self.rendering_status(&snapshot) else {
            self.last_sent = None;
            return Ok(false);
        };
        if rendering {
            self.widget_bounds = parse_widget_bounds(&snapshot);
        }
        if send_state {
            self.last_sent = Some((self.config.clone(), Instant::now()));
        }
        Ok(rendering)
    }
}

#[command]
pub async fn show_window<R: Runtime>(
    _app_handle: AppHandle<R>,
    window: WebviewWindow<R>,
) -> Result<(), String> {
    set_window_visibility(window, true).await
}

#[command]
pub async fn hide_window<R: Runtime>(_app_handle: AppHandle<R>, window: WebviewWindow<R>) {
    let _ = set_window_visibility(window, false).await;
}

async fn set_window_visibility<R: Runtime>(
    window: WebviewWindow<R>,
    visible: bool,
) -> Result<(), String> {
    // Keep desktop visibility changes ordered with widget handoffs, without
    // blocking settings or submodel windows on bridge I/O.
    let mut session = if window.label() == MAIN_WINDOW_LABEL {
        Some(OVERLAY_SESSION_STATE.lock().await)
    } else {
        None
    };
    if let Some(current) = session.as_deref_mut().and_then(Option::as_mut)
        && let Some(restore_visible) = current.restore_visible.as_mut()
    {
        *restore_visible = visible;
        return Ok(());
    }

    if !visible {
        let _ = set_webview_memory_target(window.clone(), WebviewMemoryTarget::Low).await;
        return window.hide().map_err(|error| error.to_string());
    }
    let _ = set_webview_memory_target(window.clone(), WebviewMemoryTarget::Normal).await;
    window.show().map_err(|error| error.to_string())?;
    window.unminimize().map_err(|error| error.to_string())?;
    window.set_focus().map_err(|error| error.to_string())
}

#[command]
pub async fn set_always_on_top<R: Runtime>(
    _app_handle: AppHandle<R>,
    window: WebviewWindow<R>,
    always_on_top: bool,
) -> Result<(), String> {
    set_window_topmost(&window, always_on_top)
}

#[command]
pub async fn set_pass_through<R: Runtime>(
    _app_handle: AppHandle<R>,
    window: WebviewWindow<R>,
    pass_through: bool,
) -> Result<(), String> {
    window
        .set_ignore_cursor_events(pass_through)
        .map_err(|error| error.to_string())
}

#[command]
pub async fn set_taskbar_visibility<R: Runtime>(window: WebviewWindow<R>, visible: bool) {
    let _ = window.set_skip_taskbar(!visible);
}

#[command]
pub async fn set_webview_memory_target<R: Runtime>(
    window: WebviewWindow<R>,
    target: WebviewMemoryTarget,
) -> bool {
    let (sender, receiver) = oneshot::channel();
    let scheduled = window.with_webview(move |webview| {
        let _ = sender.send(apply_webview_memory_target(webview, target));
    });

    if scheduled.is_err() {
        return false;
    }

    receiver.await.unwrap_or(false)
}

fn validate_gamebar_response(response: &serde_json::Value) -> Result<(), String> {
    if response["accepted"] != true || !response["error"].is_null() {
        return Err(response
            .get("error")
            .and_then(serde_json::Value::as_str)
            .unwrap_or("Game Bar widget rejected the overlay request")
            .to_owned());
    }

    // Earlier widgets accepted state updates without reporting frame delivery.
    // A current widget can legitimately report false while it starts rendering.
    match response.get("rendering") {
        None => Err("gamebar-widget-outdated".to_owned()),
        Some(serde_json::Value::Bool(_)) => Ok(()),
        Some(_) => Err("Invalid Game Bar rendering status".to_owned()),
    }
}

async fn gamebar_request(
    path: &str,
    message: &serde_json::Value,
    deadline: Duration,
) -> Result<serde_json::Value, String> {
    // Dropping the async pipe on timeout cancels pending I/O. A blocked bridge
    // cannot retain a worker, a lock or an in-flight flag across future polls.
    tokio::time::timeout(deadline, async {
        let mut pipe = ClientOptions::new()
            .open(path)
            .map_err(|error| format!("Game Bar companion pipe is unavailable: {error}"))?;
        let mut payload = serde_json::to_vec(message).map_err(|error| error.to_string())?;
        payload.push(b'\n');
        pipe.write_all(&payload)
            .await
            .map_err(|error| error.to_string())?;
        let mut line = String::new();
        BufReader::new(pipe)
            .take(64 * 1024)
            .read_line(&mut line)
            .await
            .map_err(|error| error.to_string())?;
        if !line.ends_with('\n') {
            return Err("Incomplete or oversized Game Bar reply".into());
        }
        let response = serde_json::from_str(&line).map_err(|error| error.to_string())?;
        validate_gamebar_response(&response)?;
        Ok(response)
    })
    .await
    .map_err(|_| "Game Bar IPC timed out".to_owned())?
}

pub fn request_webview_memory_target<R: Runtime>(
    window: &WebviewWindow<R>,
    target: WebviewMemoryTarget,
) {
    let _ = window.with_webview(move |webview| {
        apply_webview_memory_target(webview, target);
    });
}

fn set_window_topmost<R: Runtime>(window: &WebviewWindow<R>, topmost: bool) -> Result<(), String> {
    let hwnd = window.hwnd().map_err(|error| error.to_string())?;
    set_hwnd_topmost(hwnd, topmost)
}

fn set_hwnd_topmost(hwnd: HWND, topmost: bool) -> Result<(), String> {
    unsafe {
        SetWindowPos(
            hwnd,
            Some(if topmost {
                HWND_TOPMOST
            } else {
                HWND_NOTOPMOST
            }),
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
        )
        .map_err(|error| error.to_string())
    }
}

fn apply_webview_memory_target(webview: PlatformWebview, target: WebviewMemoryTarget) -> bool {
    let level = match target {
        WebviewMemoryTarget::Normal => COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL(0),
        WebviewMemoryTarget::Low => COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL(1),
    };

    unsafe {
        webview
            .controller()
            .CoreWebView2()
            .and_then(|webview| webview.cast::<ICoreWebView2_19>())
            .and_then(|webview| webview.SetMemoryUsageTargetLevel(level))
            .is_ok()
    }
}

#[cfg(test)]
mod tests {

    use super::{OverlaySession, OverlaySessionConfig};

    fn enabled_session() -> OverlaySession {
        OverlaySession {
            widget_bounds: None,
            config: OverlaySessionConfig {
                enabled: true,
                visible: true,
                model_id: Some("gamepad".into()),
                target_fps: 90,
                pass_through: true,
            },
            restore_visible: None,
            snapshot: Default::default(),
            poller: None,
            last_sent: None,
        }
    }

    #[test]
    fn gamebar_activates_for_visible_presets_without_a_target_window() {
        let mut session = enabled_session();
        assert_eq!(
            session.state_message(),
            serde_json::json!({
                "protocol_version": 1,
                "type": "set-overlay-state",
                "enabled": true,
                "target_fps": 90,
                "pass_through": true,
                "model_id": "gamepad",
                "active": true
            })
        );
        session.config.visible = false;
        assert_eq!(session.state_message()["active"], false);
        assert_eq!(session.state_message()["enabled"], true);
        session.config.visible = true;
        session.config.model_id = None;
        assert!(!session.active());
        session.config.model_id = Some("keyboard".into());
        session.config.enabled = false;
        assert!(!session.active());
    }

    #[test]
    fn tick_payload_is_a_valid_physical_rectangle_or_null() {
        use super::parse_widget_bounds;
        use serde_json::json;

        let rect = json!({"x": -123, "y": -200, "width": 900, "height": 900});
        let reply = json!({"widget_bounds": rect.to_string()});
        assert_eq!(
            serde_json::to_value(parse_widget_bounds(&reply)).unwrap(),
            rect
        );
        for invalid in [
            json!({}),
            json!({"widget_bounds": rect}),
            json!({"widget_bounds": "bad json"}),
            json!({"widget_bounds": "[0,0,1,1]"}),
            json!({"widget_bounds": r#"{"x":0,"width":20,"height":20}"#}),
            json!({"widget_bounds": r#"{"x":0,"y":0,"width":0,"height":10}"#}),
            json!({"widget_bounds": r#"{"x":0,"y":0,"width":1,"height":-1}"#}),
            json!({"widget_bounds": r#"{"x":2147483647,"y":0,"width":1,"height":1}"#}),
        ] {
            assert!(parse_widget_bounds(&invalid).is_none());
        }
    }

    #[test]
    fn input_is_a_bounded_json_object_or_an_explicit_reset() {
        use super::{MAX_INPUT_BYTES, validate_input_frame};
        assert!(validate_input_frame("").is_ok());
        assert!(validate_input_frame(r#"{"x":0.5,"y":0.2}"#).is_ok());
        for invalid in ["null", "[]", "true", "not json", "{"] {
            assert!(validate_input_frame(invalid).is_err());
        }
        let oversized = format!(r#"{{"value":"{}"}}"#, "x".repeat(MAX_INPUT_BYTES));
        assert!(validate_input_frame(&oversized).is_err());
    }

    #[test]
    fn latest_input_rides_queries_and_heartbeats_without_rewriting_configuration() {
        use super::{GAMEBAR_HEARTBEAT, Instant};
        let mut session = enabled_session();
        let first = r#"{"x":1}"#;
        let latest = r#"{"x":2}"#;
        let (pending, send_state) = session.request_message(Some(first.into()));
        assert!(send_state);
        assert!(pending.get("input_frame").is_none());

        session.snapshot.gamebar_rendering = true;
        session.snapshot.model_id = session.config.model_id.clone();
        session.last_sent = Some((session.config.clone(), Instant::now()));
        for frame in [first, latest, latest] {
            let (query, send_state) = session.request_message(Some(frame.into()));
            assert!(!send_state);
            assert_eq!(query["type"], "get-overlay-state");
            assert_eq!(query["input_frame"], frame);
        }

        session.last_sent = Some((session.config.clone(), Instant::now() - GAMEBAR_HEARTBEAT));
        let (heartbeat, send_state) = session.request_message(Some(latest.into()));
        assert!(send_state);
        assert_eq!(heartbeat["type"], "set-overlay-state");
        assert_eq!(heartbeat["input_frame"], latest);
        assert!(session.request_message(None).0.get("input_frame").is_none());

        session.config.visible = false;
        assert!(
            session
                .request_message(Some(latest.into()))
                .0
                .get("input_frame")
                .is_none()
        );
        session.config.visible = true;
        session.config.model_id = Some("keyboard".into());
        assert!(
            session
                .request_message(Some(latest.into()))
                .0
                .get("input_frame")
                .is_none()
        );
    }

    #[test]
    fn only_accepted_replies_missing_rendering_report_an_outdated_widget() {
        use super::validate_gamebar_response;

        let session = enabled_session();
        let mut snapshot = session.state_message();
        snapshot["accepted"] = true.into();
        assert_eq!(
            validate_gamebar_response(&snapshot).unwrap_err(),
            "gamebar-widget-outdated"
        );

        for invalid in [serde_json::Value::Null, "true".into(), 1.into()] {
            snapshot["rendering"] = invalid;
            assert_eq!(
                validate_gamebar_response(&snapshot).unwrap_err(),
                "Invalid Game Bar rendering status"
            );
        }
        for response in [
            serde_json::json!({"accepted": false, "error": "rejected"}),
            serde_json::json!({"accepted": true, "error": "rejected", "rendering": true}),
        ] {
            assert_eq!(
                validate_gamebar_response(&response).unwrap_err(),
                "rejected"
            );
        }
        assert!(validate_gamebar_response(&serde_json::json!({"rendering": true})).is_err());
    }

    #[test]
    fn stale_widget_snapshots_cannot_take_over() {
        let session = enabled_session();
        let mut snapshot = session.state_message();
        snapshot["accepted"] = true.into();
        snapshot["rendering"] = false.into();
        assert!(super::validate_gamebar_response(&snapshot).is_ok());
        assert_eq!(session.rendering_status(&snapshot), Some(false));
        snapshot["rendering"] = true.into();
        assert_eq!(session.rendering_status(&snapshot), Some(true));
        snapshot["model_id"] = "keyboard".into();
        assert_eq!(session.rendering_status(&snapshot), None);
        snapshot["model_id"] = "gamepad".into();
        snapshot["active"] = false.into();
        assert_eq!(session.rendering_status(&snapshot), None);
        let incomplete = serde_json::json!({"accepted": true, "rendering": true});
        assert_eq!(session.rendering_status(&incomplete), None);
    }

    #[test]
    fn unresponsive_gamebar_pipe_does_not_block_the_next_poll() {
        use std::time::Duration;
        use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
        use tokio::net::windows::named_pipe::ServerOptions;
        tauri::async_runtime::block_on(async {
            let path = format!(
                r"\\.\pipe\MochiPaw.GameBarOverlay.Test.{}",
                std::process::id()
            );
            let stalled = ServerOptions::new().create(&path).unwrap();
            let query = serde_json::json!({"type":"get-overlay-state"});
            let result = super::gamebar_request(&path, &query, Duration::from_millis(100)).await;
            assert_eq!(result.unwrap_err(), "Game Bar IPC timed out");
            drop(stalled);

            let mut server = ServerOptions::new().create(&path).unwrap();
            let responder = tauri::async_runtime::spawn(async move {
                server.connect().await.unwrap();
                let mut request = String::new();
                BufReader::new(&mut server)
                    .read_line(&mut request)
                    .await
                    .unwrap();
                assert!(request.contains("get-overlay-state"));
                server
                    .write_all(b"{\"accepted\":true,\"rendering\":true}\n")
                    .await
                    .unwrap();
                server
            });
            let result = super::gamebar_request(&path, &query, Duration::from_secs(2)).await;
            assert_eq!(result.unwrap()["rendering"], true);
            responder.await.unwrap();
        });
    }
}
