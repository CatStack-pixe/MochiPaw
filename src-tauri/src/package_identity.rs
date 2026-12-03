// SPDX-FileCopyrightText: 2026 InfinityXCat
// SPDX-License-Identifier: MIT AND PolyForm-Noncommercial-1.0.0

//! Microsoft Store installs run as an MSIX package. Windows gives such a
//! process a package identity, keeps its install directory read-only, and
//! manages its updates and startup registration itself.

#[cfg(target_os = "windows")]
use std::path::PathBuf;

/// Whether this process was started from an installed MSIX package.
#[cfg(target_os = "windows")]
pub fn is_packaged() -> bool {
    use std::sync::OnceLock;
    static PACKAGED: OnceLock<bool> = OnceLock::new();
    *PACKAGED.get_or_init(|| windows::ApplicationModel::Package::Current().is_ok())
}

#[cfg(not(target_os = "windows"))]
pub fn is_packaged() -> bool {
    false
}

/// The package's per-user LocalState folder. Windows removes it together with
/// the package, which is what Store policy expects of application data.
#[cfg(target_os = "windows")]
pub fn local_state_directory() -> Result<PathBuf, String> {
    let path = windows::Storage::ApplicationData::Current()
        .and_then(|data| data.LocalFolder())
        .and_then(|folder| folder.Path())
        .map_err(|error| format!("The package data folder is unavailable: {error}"))?;
    Ok(PathBuf::from(path.to_os_string()))
}
