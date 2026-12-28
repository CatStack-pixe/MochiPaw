// SPDX-FileCopyrightText: 2026 InfinityXCat
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0

use futures_channel::oneshot;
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

struct OverlaySession {
    config: OverlaySessionConfig,
    snapshot: OverlayWindowState,
    poller: Option<tauri::async_runtime::JoinHandle<()>>,
    last_sent: Option<(serde_json::Value, Instant)>,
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
            last_sent: None,
            restore_visible: None,
            snapshot: Default::default(),
            poller: None,
        });
        current.config = config;
        if current.poller.is_none() {
            current.poller = Some(tauri::async_runtime::spawn(monitor_widget(
                app_handle.clone(),
            )));
        }
        current.poll(&app_handle).await?
    } else {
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
    loop {
        tokio::time::sleep(Duration::from_millis(250)).await;
        let mut session = OVERLAY_SESSION_STATE.lock().await;
        let Some(current) = session.as_mut() else {
            return;
        };
        let previous = current.snapshot.clone();
        if let Ok(snapshot) = current.poll(&app).await
            && snapshot != previous
        {
            let _ = app.emit(OVERLAY_STATE_CHANGED_EVENT, snapshot);
        }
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

    async fn send_gamebar_state(&mut self) -> Result<bool, String> {
        // Query between heartbeats. A disconnect or a restarted bridge forces a full resend.
        let state = self.state_message();
        let unchanged = self
            .last_sent
            .as_ref()
            .is_some_and(|(last, sent)| *last == state && sent.elapsed() < Duration::from_secs(2));
        let query = serde_json::json!({"protocol_version": 1, "type": "get-overlay-state"});
        let message = if unchanged { &query } else { &state };
        let snapshot = match gamebar_request(GAMEBAR_PIPE, message, GAMEBAR_IPC_TIMEOUT).await {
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
        if !unchanged {
            self.last_sent = Some((state, Instant::now()));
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
