// SPDX-FileCopyrightText: 2025 ayangweb
// SPDX-FileCopyrightText: 2026 InfinityXCat
// SPDX-License-Identifier: MIT AND PolyForm-Noncommercial-1.0.0

mod controls;
#[cfg(any(windows, test))]
mod dualsense;
#[cfg(windows)]
mod raw_input;

use controls::{Controls, Source};
use gilrs::{EventType, Gilrs};
use serde::Serialize;
use std::{
    collections::HashSet,
    sync::{
        LazyLock, Mutex,
        atomic::{AtomicU64, Ordering},
    },
    thread,
    time::Duration,
};
use tauri::{AppHandle, Emitter, Runtime, command};
use tauri_plugin_log::log::{debug, error, info, warn};

static LISTENER: LazyLock<Listener> = LazyLock::new(Listener::default);

#[derive(Default)]
struct Listener {
    state: Mutex<ListenerState>,
    active: AtomicU64,
}

#[derive(Default)]
struct ListenerState {
    demands: HashSet<String>,
    generation: u64,
}

enum Request {
    Start,
    Stop,
    SetDemand(String, bool),
}

impl Listener {
    // Serialize the demand change and the corresponding start/stop decision.
    // The input thread only reads the session number and never needs this lock.
    fn update(
        &self,
        request: Request,
        start: impl FnOnce(u64) -> Result<(), String>,
    ) -> Result<(), String> {
        let mut state = self
            .state
            .lock()
            .map_err(|_| "Failed to lock gamepad listener state")?;
        let needed = match request {
            Request::Start => true,
            Request::Stop => {
                state.demands.clear();
                false
            }
            Request::SetDemand(label, enabled) => {
                if enabled {
                    state.demands.insert(label);
                } else {
                    state.demands.remove(&label);
                }
                !state.demands.is_empty()
            }
        };
        if !needed {
            self.active.store(0, Ordering::SeqCst);
            return Ok(());
        }
        // A failed backend start leaves demand in place, but must not suppress
        // the next enable request from the same window.
        if self.active.load(Ordering::SeqCst) != 0 {
            return Ok(());
        }
        state.generation = state.generation.wrapping_add(1).max(1);
        let session = state.generation;
        self.active.store(session, Ordering::SeqCst);
        start(session).inspect_err(|_| self.finish(session))
    }

    fn finish(&self, session: u64) {
        // Late teardown of an old thread must not stop a new one.
        let _ = self
            .active
            .compare_exchange(session, 0, Ordering::SeqCst, Ordering::SeqCst);
    }
}

const IDLE_POLL_INTERVAL: Duration = Duration::from_millis(8);

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq, Hash)]
pub enum GamepadEventKind {
    ButtonChanged,
    AxisChanged,
}

#[derive(Debug, Clone, Serialize)]
pub struct GamepadEvent {
    kind: GamepadEventKind,
    name: String,
    value: f32,
}

#[command]
pub async fn start_gamepad_listing<R: Runtime>(app_handle: AppHandle<R>) -> Result<(), String> {
    info!(target: "mochi_paw::gamepad", "gamepad listener start requested");
    LISTENER.update(Request::Start, |session| {
        spawn_listener(app_handle, session)
    })
}

fn spawn_listener<R: Runtime>(app_handle: AppHandle<R>, session: u64) -> Result<(), String> {
    let gilrs = Gilrs::new().map_err(|err| {
        error!(target: "mochi_paw::gamepad", "failed to initialize gamepad backend session={session}: {err}");

        err.to_string()
    })?;

    thread::Builder::new()
        .name("gamepad-listener".into())
        .spawn(move || listen_for_gamepad_events(app_handle, gilrs, session))
        .map_err(|err| {
            error!(target: "mochi_paw::gamepad", "failed to spawn gamepad listener session={session}: {err}");

            format!("Failed to spawn gamepad listener: {err}")
        })?;

    Ok(())
}

fn listen_for_gamepad_events<R: Runtime>(app_handle: AppHandle<R>, mut gilrs: Gilrs, session: u64) {
    info!(target: "mochi_paw::gamepad", "gamepad listener thread started session={session}");
    #[cfg(windows)]
    let mut dualsense = raw_input::Listener::start(session).unwrap_or_else(|error| {
        warn!(target: "mochi_paw::gamepad", "DualSense input unavailable, keeping XInput: {error}");
        None
    });
    let emit = |gamepad_event: GamepadEvent| {
        if !is_session_active(session) {
            return;
        }
        if let Err(error) = app_handle.emit_to("main", "gamepad-changed", &gamepad_event) {
            warn!(target: "mochi_paw::gamepad", "failed to emit gamepad event kind={:?}: {error}", gamepad_event.kind);
        }
    };
    let mut controls = Controls::default();
    while is_session_active(session) {
        #[cfg(windows)]
        if let Some(listener) = dualsense.as_mut() {
            listener.poll(|id, event| controls.update(Source::DualSense(id), event, emit));
        }

        let mut received_event = false;

        while let Some(event) = gilrs.next_event() {
            received_event = true;

            let source = Source::Gilrs(event.id.into());
            let gamepad_event = match event.event {
                EventType::Disconnected | EventType::Connected => {
                    controls.disconnect(source, emit);
                    continue;
                }
                EventType::ButtonChanged(button, value, ..) => GamepadEvent {
                    kind: GamepadEventKind::ButtonChanged,
                    name: format!("{:?}", button),
                    value,
                },
                EventType::AxisChanged(axis, value, ..) => GamepadEvent {
                    kind: GamepadEventKind::AxisChanged,
                    name: format!("{:?}", axis),
                    value,
                },
                _ => continue,
            };

            controls.update(source, gamepad_event, emit);
        }

        if !received_event {
            thread::sleep(IDLE_POLL_INTERVAL);
        }
    }

    LISTENER.finish(session);
    info!(target: "mochi_paw::gamepad", "gamepad listener thread stopped session={session}");
}

#[command]
pub async fn stop_gamepad_listing() {
    info!(target: "mochi_paw::gamepad", "gamepad listener stop requested");
    if let Err(err) = LISTENER.update(Request::Stop, |_| unreachable!()) {
        error!(target: "mochi_paw::gamepad", "failed to stop gamepad listener: {err}");
    }
}

#[command]
pub async fn set_gamepad_listener_enabled<R: Runtime>(
    app_handle: AppHandle<R>,
    window_label: String,
    enabled: bool,
) -> Result<(), String> {
    debug!(target: "mochi_paw::gamepad", "gamepad listener demand changed window={} enabled={enabled}", window_label);
    LISTENER.update(Request::SetDemand(window_label, enabled), |session| {
        spawn_listener(app_handle, session)
    })
}

fn is_session_active(session: u64) -> bool {
    LISTENER.active.load(Ordering::SeqCst) == session
}

#[cfg(test)]
mod tests {
    use super::{IDLE_POLL_INTERVAL, Listener, Ordering, Request};

    fn demand(label: &str, enabled: bool) -> Request {
        Request::SetDemand(label.into(), enabled)
    }

    #[test]
    fn failed_backend_can_retry_without_removing_the_window() {
        let listener = Listener::default();
        let failed = listener.update(demand("main", true), |_| Err("backend unavailable".into()));
        assert!(failed.is_err());
        assert_eq!(listener.active.load(Ordering::SeqCst), 0);
        listener.update(demand("main", true), |_| Ok(())).unwrap();
        assert_ne!(listener.active.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn multiple_windows_share_one_listener_until_the_last_release() {
        let listener = Listener::default();
        listener.update(demand("main", true), |_| Ok(())).unwrap();
        let session = listener.active.load(Ordering::SeqCst);
        for request in [
            demand("sub-model-1", true),
            demand("main", false),
            demand("main", false),
        ] {
            listener
                .update(request, |_| panic!("unexpected new listener"))
                .unwrap();
            assert_eq!(listener.active.load(Ordering::SeqCst), session);
        }
        listener
            .update(demand("sub-model-1", false), |_| unreachable!())
            .unwrap();
        assert_eq!(listener.active.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn rapid_model_switch_ignores_stale_listener_shutdown() {
        let listener = Listener::default();
        listener.update(Request::Start, |_| Ok(())).unwrap();
        let old = listener.active.load(Ordering::SeqCst);
        listener.update(Request::Stop, |_| unreachable!()).unwrap();
        listener.update(demand("main", true), |_| Ok(())).unwrap();
        let current = listener.active.load(Ordering::SeqCst);
        assert_ne!(current, old);
        listener.finish(old);
        assert_eq!(listener.active.load(Ordering::SeqCst), current);
        listener.finish(current);
        assert_eq!(listener.active.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn idle_polling_uses_the_configured_interval() {
        assert_eq!(IDLE_POLL_INTERVAL, std::time::Duration::from_millis(8));
    }
}
