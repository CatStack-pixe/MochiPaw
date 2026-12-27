// SPDX-FileCopyrightText: 2026 InfinityXCat
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0

//! The Windows Gilrs build uses XInput. Receive DualSense HID reports alongside
//! it on the same listener thread, without opening devices or polling for devices.
use super::{
    GamepadEvent,
    dualsense::{BT_SIZE, State, supports_size},
    is_session_active,
};
use std::{
    collections::{HashMap, hash_map::Entry},
    mem::{offset_of, size_of},
    sync::{Mutex, MutexGuard},
};
use windows::{
    Win32::{
        Foundation::{HANDLE, HWND},
        UI::{
            Input::{
                GetRawInputData, GetRawInputDeviceInfoW, HRAWINPUT, RAWINPUTDEVICE, RAWINPUTHEADER,
                RID_DEVICE_INFO, RID_INPUT, RIDEV_DEVNOTIFY, RIDEV_INPUTSINK, RIDEV_REMOVE,
                RIDI_DEVICEINFO, RIM_TYPEHID, RegisterRawInputDevices,
            },
            WindowsAndMessaging::{
                CreateWindowExW, DestroyWindow, DispatchMessageW, HWND_MESSAGE, MSG, PM_REMOVE,
                PeekMessageW, WM_INPUT, WM_INPUT_DEVICE_CHANGE, WS_OVERLAPPED,
            },
        },
    },
    core::{PCWSTR, w},
};

// Windows permits one Raw Input target per usage in a process. If the pet
// switches model twice quickly, the old session must unregister first.
static REGISTRATION: Mutex<()> = Mutex::new(());

pub(super) struct Listener {
    _registration: MutexGuard<'static, ()>,
    window: HWND,
    devices: HashMap<isize, Option<State>>,
}

impl Listener {
    pub(super) fn start(session: u64) -> windows::core::Result<Option<Self>> {
        let guard = REGISTRATION.lock().unwrap_or_else(|err| err.into_inner());
        if !is_session_active(session) {
            return Ok(None);
        }
        // The system STATIC class supplies a default window procedure. This
        // message-only window is created, pumped and destroyed on this thread.
        let window = unsafe {
            CreateWindowExW(
                Default::default(),
                w!("STATIC"),
                PCWSTR::null(),
                WS_OVERLAPPED,
                0,
                0,
                0,
                0,
                Some(HWND_MESSAGE),
                None,
                None,
                None,
            )?
        };
        if let Err(err) = register(Some(window)) {
            unsafe {
                let _ = DestroyWindow(window);
            }
            return Err(err);
        }
        Ok(Some(Self {
            _registration: guard,
            window,
            devices: HashMap::new(),
        }))
    }

    pub(super) fn poll(&mut self, mut emit: impl FnMut(isize, GamepadEvent)) {
        let mut msg = MSG::default();
        // Bound each pass so noisy devices cannot starve XInput or shutdown.
        for _ in 0..64 {
            if !unsafe { PeekMessageW(&mut msg, Some(self.window), 0, 0, PM_REMOVE) }.as_bool() {
                break;
            }
            match msg.message {
                WM_INPUT => self.read(HRAWINPUT(msg.lParam.0 as *mut _), &mut emit),
                WM_INPUT_DEVICE_CHANGE => {
                    // Also forget cached identity on arrival (handle reuse).
                    if let Some(Some(mut state)) = self.devices.remove(&msg.lParam.0) {
                        state.apply(State::default(), &mut |event| emit(msg.lParam.0, event));
                    }
                }
                _ => {}
            }
            // Let DefWindowProc release the raw input message.
            unsafe {
                DispatchMessageW(&msg);
            }
        }
    }

    fn read(&mut self, input: HRAWINPUT, emit: &mut impl FnMut(isize, GamepadEvent)) {
        let mut packet = Packet::default();
        let mut size = size_of::<Packet>() as u32;
        // SAFETY: Packet has RAWINPUTHEADER alignment and the RAWINPUT/RAWHID
        // layout with space for multiple reports. Check bytes copied before use.
        let bytes = unsafe {
            GetRawInputData(
                input,
                RID_INPUT,
                Some((&raw mut packet).cast()),
                &mut size,
                size_of::<RAWINPUTHEADER>() as u32,
            )
        } as usize;
        let Some(reports) = packet.reports(bytes) else {
            return;
        };
        let handle = packet.header.hDevice;
        let state = match self.devices.entry(handle.0 as isize) {
            Entry::Occupied(entry) => entry.into_mut(),
            Entry::Vacant(entry) => {
                // A device may still be initializing. Retry a failed identity
                // lookup on the next report instead of requiring a replug.
                let Some(sony) = is_dualsense(handle) else {
                    return;
                };
                entry.insert(sony.then(State::default))
            }
        };
        if let Some(state) = state {
            for report in reports.chunks_exact(packet.report_size as usize) {
                if let Some(next) = State::decode(report) {
                    state.apply(next, &mut |event| emit(handle.0 as isize, event));
                }
            }
        }
    }
}

impl Drop for Listener {
    fn drop(&mut self) {
        let _ = register(None);
        unsafe {
            let _ = DestroyWindow(self.window);
        }
    }
}

fn register(window: Option<HWND>) -> windows::core::Result<()> {
    let device = RAWINPUTDEVICE {
        usUsagePage: 1, // Generic Desktop
        usUsage: 5,     // Game Pad, independent of mouse and keyboard
        dwFlags: if window.is_some() {
            RIDEV_INPUTSINK | RIDEV_DEVNOTIFY
        } else {
            RIDEV_REMOVE
        },
        hwndTarget: window.unwrap_or_default(),
    };
    unsafe { RegisterRawInputDevices(&[device], size_of::<RAWINPUTDEVICE>() as u32) }
}

fn is_dualsense(handle: HANDLE) -> Option<bool> {
    let mut size = size_of::<RID_DEVICE_INFO>() as u32;
    let mut info = RID_DEVICE_INFO {
        cbSize: size,
        ..Default::default()
    };
    let read = unsafe {
        GetRawInputDeviceInfoW(
            Some(handle),
            RIDI_DEVICEINFO,
            Some((&raw mut info).cast()),
            &mut size,
        )
    };
    if read != size_of::<RID_DEVICE_INFO>() as u32 || info.dwType != RIM_TYPEHID {
        return None;
    }
    let hid = unsafe { info.Anonymous.hid };
    Some(hid.dwVendorId == 0x054c && hid.dwProductId == 0x0ce6)
}

#[repr(C)]
struct Packet {
    header: RAWINPUTHEADER,
    report_size: u32,
    count: u32,
    data: [u8; BT_SIZE * 16],
}

impl Default for Packet {
    fn default() -> Self {
        Self {
            header: RAWINPUTHEADER::default(),
            report_size: 0,
            count: 0,
            data: [0; BT_SIZE * 16],
        }
    }
}

impl Packet {
    fn reports(&self, copied: usize) -> Option<&[u8]> {
        if copied > size_of::<Self>()
            || self.header.dwType != RIM_TYPEHID.0
            || !supports_size(self.report_size as usize)
            || self.count == 0
        {
            return None;
        }
        let available = copied.checked_sub(offset_of!(Self, data))?;
        let len = (self.count as usize).checked_mul(self.report_size as usize)?;
        self.data.get(..available)?.get(..len)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_batched_reports_and_rejects_partial_copies() {
        let mut packet = Packet::default();
        packet.header.dwType = RIM_TYPEHID.0;
        packet.report_size = BT_SIZE as u32;
        packet.count = 2;
        let size = offset_of!(Packet, data) + BT_SIZE * 2;
        assert_eq!(packet.reports(size).unwrap().len(), 2 * BT_SIZE);
        assert!(packet.reports(size - 1).is_none());
        assert!(packet.reports(u32::MAX as usize).is_none());
        packet.report_size = 10;
        assert_eq!(
            packet.reports(offset_of!(Packet, data) + 20).unwrap().len(),
            20
        );
        packet.report_size = 64;
        assert_eq!(
            packet
                .reports(offset_of!(Packet, data) + 128)
                .unwrap()
                .len(),
            128
        );
        packet.report_size = 63;
        assert!(packet.reports(size).is_none());
        packet.report_size = BT_SIZE as u32;
        packet.count = u32::MAX;
        assert!(packet.reports(size).is_none());
    }

    #[test]
    fn packet_data_offset_matches_windows_abi() {
        // Do not register global input in tests. Check the expected ABI offsets.
        use windows::Win32::UI::Input::{RAWHID, RAWINPUT};
        assert_eq!(
            offset_of!(Packet, data),
            offset_of!(RAWINPUT, data) + offset_of!(RAWHID, bRawData)
        );
    }
}
