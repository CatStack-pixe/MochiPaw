// SPDX-FileCopyrightText: 2026 InfinityXCat
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0

use tauri::{
    Runtime, generate_handler,
    plugin::{Builder, TauriPlugin},
};

mod commands;

pub use commands::*;

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    let builder = Builder::new("custom-window").invoke_handler(generate_handler![
        commands::show_window,
        commands::hide_window,
        commands::set_always_on_top,
        commands::set_pass_through,
        commands::set_overlay_session,
        commands::set_overlay_input,
        commands::get_overlay_window_state,
        commands::set_taskbar_visibility,
        commands::set_webview_memory_target,
    ]);
    #[cfg(target_os = "macos")]
    let builder = builder.on_webview_ready(|webview| {
        use tauri::Manager;
        if let Some(window) = webview.app_handle().get_webview_window(webview.label()) {
            commands::configure_submodel_spaces(&window);
        }
    });
    builder.build()
}
