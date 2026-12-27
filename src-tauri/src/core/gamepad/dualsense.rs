// SPDX-FileCopyrightText: 2026 InfinityXCat
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0

//! Sony DualSense USB and Bluetooth reports, mapped to the same controls as Gilrs.
//! Layout reference: https://github.com/ayangweb/BongoCat/pull/986 (ShadyLeaf).

use super::{GamepadEvent, GamepadEventKind};

const USB_SIZE: usize = 64;
const SIMPLE_SIZE: usize = 10;
pub(super) const BT_SIZE: usize = 78;

pub(super) fn supports_size(size: usize) -> bool {
    matches!(size, SIMPLE_SIZE | USB_SIZE | BT_SIZE)
}

const AXES: [&str; 4] = ["LeftStickX", "LeftStickY", "RightStickX", "RightStickY"];
// Low four bits are the hat directions, followed by the order of the
// physical button bits in the two normalized button bytes.
const BUTTONS: [&str; 16] = [
    "DPadUp",
    "DPadRight",
    "DPadDown",
    "DPadLeft",
    "West",
    "South",
    "East",
    "North",
    "LeftTrigger",
    "RightTrigger",
    "LeftTrigger2",
    "RightTrigger2",
    "Select",
    "Start",
    "LeftThumb",
    "RightThumb",
];

#[derive(Default)]
pub(super) struct State {
    axes: [f32; 4],
    buttons: u16,
}

impl State {
    pub(super) fn decode(report: &[u8]) -> Option<Self> {
        // The simple Bluetooth layout can be padded by Windows to 78 bytes.
        // Extended Bluetooth has a transport byte before the USB payload.
        // https://github.com/libsdl-org/SDL/blob/main/src/joystick/hidapi/SDL_hidapi_ps5.c
        let (sticks, triggers, keys) = match (report.first()?, report.len()) {
            (0x01, USB_SIZE) => (&report[1..5], &report[5..7], &report[8..10]),
            (0x01, SIMPLE_SIZE | BT_SIZE) => (&report[1..5], &report[8..10], &report[5..7]),
            (0x31, BT_SIZE) => {
                let (data, checksum) = report.split_at(BT_SIZE - 4);
                let mut crc = crc32fast::Hasher::new();
                crc.update(&[0xa1]); // HID input header
                crc.update(data);
                if crc.finalize().to_le_bytes() != checksum {
                    return None;
                }
                (&report[2..6], &report[6..8], &report[9..11])
            }
            _ => return None,
        };

        // Hat positions run clockwise from north. 8 is centered.
        let hat = match keys[0] & 0xf {
            0 => 1,
            1 => 1 | 2,
            2 => 2,
            3 => 2 | 4,
            4 => 4,
            5 => 4 | 8,
            6 => 8,
            7 => 8 | 1,
            _ => 0,
        };
        let mut buttons = u16::from_le_bytes([keys[0] & 0xf0 | hat, keys[1]]);
        // Some devices send the analog travel before setting the digital bit.
        if triggers[0] > 15 {
            buttons |= 1 << 10;
        }
        if triggers[1] > 15 {
            buttons |= 1 << 11;
        }

        let axis = |sample: u8| {
            let value = f32::from(sample) / 127.5 - 1.0;
            if value.abs() < 0.08 { 0.0 } else { value }
        };
        Some(Self {
            axes: [
                axis(sticks[0]),
                -axis(sticks[1]),
                axis(sticks[2]),
                -axis(sticks[3]),
            ],
            buttons,
        })
    }

    pub(super) fn apply(&mut self, next: Self, emit: &mut impl FnMut(GamepadEvent)) {
        for (index, name) in AXES.iter().enumerate() {
            let value = next.axes[index];
            // Compare with the last emitted value, so slow movements accumulate.
            if (self.axes[index] - value).abs() >= 0.01 {
                self.axes[index] = value;
                emit(GamepadEvent {
                    kind: GamepadEventKind::AxisChanged,
                    name: (*name).into(),
                    value,
                });
            }
        }
        let changes = self.buttons ^ next.buttons;
        for (index, name) in BUTTONS.iter().enumerate() {
            let bit = 1 << index;
            if changes & bit != 0 {
                emit(GamepadEvent {
                    kind: GamepadEventKind::ButtonChanged,
                    name: (*name).into(),
                    value: if next.buttons & bit != 0 { 1.0 } else { 0.0 },
                });
            }
        }
        self.buttons = next.buttons;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn neutral() -> [u8; USB_SIZE] {
        let mut report = [0; USB_SIZE];
        report[0] = 1;
        report[1..5].fill(128);
        report[8] = 8;
        report
    }

    fn changes(state: &mut State, next: State) -> Vec<(String, f32)> {
        let mut events = Vec::new();
        state.apply(next, &mut |e| events.push((e.name, e.value)));
        events
    }

    #[test]
    fn rejects_truncation_unknown_ids_and_bad_bluetooth_checksums() {
        assert!(State::decode(&[]).is_none());
        assert!(State::decode(&neutral()[..9]).is_none());
        assert!(State::decode(&neutral()[..63]).is_none());
        let mut bluetooth = [0; BT_SIZE];
        bluetooth[0] = 0x31;
        assert!(State::decode(&bluetooth).is_none());
        assert!(State::decode(&bluetooth[..USB_SIZE]).is_none());
        bluetooth[0] = 0x32;
        assert!(State::decode(&bluetooth).is_none());
    }

    #[test]
    fn bluetooth_layouts_match_usb_and_can_switch_without_duplicate_events() {
        let mut usb = neutral();
        usb[1..10].copy_from_slice(&[255, 0, 128, 128, 64, 0, 7, 0x21, 0x80]);
        let mut simple = [0; BT_SIZE];
        simple[..10].copy_from_slice(&[1, 255, 0, 128, 128, 0x21, 0x80, 7, 64, 0]);
        let mut extended = [0; BT_SIZE];
        extended[..11].copy_from_slice(&[0x31, 0x12, 255, 0, 128, 128, 64, 0, 7, 0x21, 0x80]);
        // Fixture computed independently with zlib over 0xa1 and the report body.
        extended[74..].copy_from_slice(&[74, 48, 122, 74]);
        let mut state = State::default();
        let expected = changes(&mut state, State::decode(&usb).unwrap());
        assert_eq!(expected.len(), 7);
        for report in [&simple[..10], &simple[..], &extended[..]] {
            let decoded = State::decode(report).unwrap();
            assert_eq!(changes(&mut State::default(), decoded), expected);
            assert!(changes(&mut state, State::decode(report).unwrap()).is_empty());
        }
        extended[9] ^= 1;
        assert!(State::decode(&extended).is_none());
    }

    #[test]
    fn diagonal_and_face_controls_change_once_and_release_on_disconnect() {
        let mut state = State::default();
        let mut report = neutral();
        assert!(changes(&mut state, State::decode(&report).unwrap()).is_empty());
        report[8] = 0x21; // Cross + north-east
        report[9] = 0x89; // L1 + R2 + R3
        report[5] = 32; // L2 analog
        let pressed = changes(&mut state, State::decode(&report).unwrap());
        let names: Vec<_> = pressed.iter().map(|(n, _)| n.as_str()).collect();
        assert_eq!(
            names,
            [
                "DPadUp",
                "DPadRight",
                "South",
                "LeftTrigger",
                "LeftTrigger2",
                "RightTrigger2",
                "RightThumb"
            ]
        );
        assert!(pressed.iter().all(|(_, v)| *v == 1.0));
        assert!(changes(&mut state, State::decode(&report).unwrap()).is_empty());
        let released = changes(&mut state, State::default());
        assert_eq!(released.len(), pressed.len());
        assert!(released.iter().all(|(_, v)| *v == 0.0));
        assert_eq!(
            changes(&mut state, State::decode(&report).unwrap()),
            pressed
        );
    }

    #[test]
    fn sticks_center_invert_y_and_do_not_lose_slow_motion() {
        let mut state = State::default();
        let mut report = neutral();
        report[1..5].copy_from_slice(&[255, 0, 0, 255]);
        let moved = changes(&mut state, State::decode(&report).unwrap());
        assert_eq!(
            moved,
            [
                ("LeftStickX".into(), 1.0),
                ("LeftStickY".into(), 1.0),
                ("RightStickX".into(), -1.0),
                ("RightStickY".into(), -1.0)
            ]
        );
        report[1] -= 1;
        assert!(changes(&mut state, State::decode(&report).unwrap()).is_empty());
        report[1] -= 1;
        assert_eq!(
            changes(&mut state, State::decode(&report).unwrap()).len(),
            1
        );
        report[1..5].copy_from_slice(&[127, 128, 134, 121]);
        let centered = changes(&mut state, State::decode(&report).unwrap());
        assert_eq!(centered.len(), 4);
        assert!(centered.iter().all(|(_, v)| *v == 0.0));
    }
}
