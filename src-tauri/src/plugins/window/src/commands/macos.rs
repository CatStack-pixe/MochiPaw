// SPDX-FileCopyrightText: 2026 InfinityXCat
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0

#![allow(deprecated)]
use crate::MAIN_WINDOW_LABEL;
use tauri::{AppHandle, Runtime, WebviewWindow, command};
use tauri_nspanel::{
    ManagerExt, NSWindow, PanelLevel, objc2_app_kit::NSWindowCollectionBehavior as Behavior,
    objc2_foundation::MainThreadMarker,
};

use super::WebviewMemoryTarget;

fn submodel_behavior(mut behavior: Behavior) -> Behavior {
    // AppKit requires mutually exclusive Space and full-screen roles.
    behavior.remove(
        Behavior::MoveToActiveSpace | Behavior::FullScreenPrimary | Behavior::FullScreenNone,
    );
    behavior.insert(Behavior::CanJoinAllSpaces | Behavior::FullScreenAuxiliary);
    behavior
}

// Secondary pets use ordinary NSWindows. Tauri's visibleOnAllWorkspaces only
// adds CanJoinAllSpaces. Apply the full-screen role on every new webview, since
// hiding a secondary pet destroys its window.
pub(crate) fn configure_submodel_spaces<R: Runtime>(window: &WebviewWindow<R>) {
    if !window.label().starts_with("sub-model-") || MainThreadMarker::new().is_none() {
        return;
    }
    let Ok(raw) = window.ns_window() else {
        return;
    };
    // SAFETY: Tauri's webview-ready hook runs on the main thread. The live
    // window owns this NSWindow and the borrow stays within the callback.
    if let Some(native) = unsafe { raw.cast::<NSWindow>().as_ref() } {
        native.setCollectionBehavior(submodel_behavior(native.collectionBehavior()));
    }
}

enum MacOSPanelStatus {
    Show,
    Hide,
    SetAlwaysOnTop(bool),
}

fn is_main_window<R: Runtime>(window: &WebviewWindow<R>) -> bool {
    window.label() == MAIN_WINDOW_LABEL
}

fn set_macos_panel<R: Runtime>(
    app_handle: &AppHandle<R>,
    window: &WebviewWindow<R>,
    status: MacOSPanelStatus,
) {
    if is_main_window(window) {
        let app_handle_clone = app_handle.clone();

        let _ = app_handle.run_on_main_thread(move || {
            if let Ok(panel) = app_handle_clone.get_webview_panel(MAIN_WINDOW_LABEL) {
                match status {
                    MacOSPanelStatus::Show => panel.show(),
                    MacOSPanelStatus::Hide => panel.hide(),
                    MacOSPanelStatus::SetAlwaysOnTop(always_on_top) => {
                        if always_on_top {
                            panel.set_level(PanelLevel::Dock.value());
                        } else {
                            panel.set_level(-1);
                        };
                    }
                }
            }
        });
    }
}

#[command]
pub async fn show_window<R: Runtime>(app_handle: AppHandle<R>, window: WebviewWindow<R>) {
    if is_main_window(&window) {
        set_macos_panel(&app_handle, &window, MacOSPanelStatus::Show);
    } else {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

#[command]
pub async fn hide_window<R: Runtime>(app_handle: AppHandle<R>, window: WebviewWindow<R>) {
    if is_main_window(&window) {
        set_macos_panel(&app_handle, &window, MacOSPanelStatus::Hide);
    } else {
        let _ = window.hide();
    }
}

#[command]
pub async fn set_always_on_top<R: Runtime>(
    app_handle: AppHandle<R>,
    window: WebviewWindow<R>,
    always_on_top: bool,
) {
    if is_main_window(&window) {
        return set_macos_panel(
            &app_handle,
            &window,
            MacOSPanelStatus::SetAlwaysOnTop(always_on_top),
        );
    }

    if always_on_top {
        let _ = window.set_always_on_bottom(false);
        let _ = window.set_always_on_top(true);
    } else {
        let _ = window.set_always_on_top(false);
        let _ = window.set_always_on_bottom(true);
    }
}

#[command]
pub async fn set_taskbar_visibility<R: Runtime>(app_handle: AppHandle<R>, visible: bool) {
    let _ = app_handle.set_dock_visibility(visible);
}

#[command]
pub async fn set_webview_memory_target<R: Runtime>(
    _window: WebviewWindow<R>,
    _target: WebviewMemoryTarget,
) -> bool {
    false
}

pub fn request_webview_memory_target<R: Runtime>(
    _window: &WebviewWindow<R>,
    _target: WebviewMemoryTarget,
) {
}

#[cfg(test)]
mod tests {
    use super::{Behavior, submodel_behavior};

    #[test]
    fn submodels_join_spaces_without_overwriting_other_window_options() {
        let preserved = Behavior::IgnoresCycle | Behavior::Stationary;
        let expected = preserved | Behavior::CanJoinAllSpaces | Behavior::FullScreenAuxiliary;
        for initial in [
            Behavior::CanJoinAllSpaces,
            Behavior::MoveToActiveSpace | Behavior::FullScreenPrimary,
            Behavior::FullScreenNone,
            expected,
        ] {
            assert_eq!(submodel_behavior(preserved | initial), expected);
        }
    }
}
