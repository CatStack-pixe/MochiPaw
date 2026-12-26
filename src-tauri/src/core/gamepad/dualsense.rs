// SPDX-FileCopyrightText: 2026 InfinityXCat
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0

//! Sony DualSense USB reports, mapped to the same controls as Gilrs.
//! Layout reference: https://github.com/ayangweb/BongoCat/pull/986 (ShadyLeaf).

use super::{GamepadEvent, GamepadEventKind};

pub(super) const REPORT_SIZE: usize = 64;
const AXES: [&str; 4] = ["LeftStickX", "LeftStickY", "RightStickX", "RightStickY"];
// Low four bits are the hat directions, followed by the order of the
// physical button bits in bytes 8 and 9 of the 0x01 USB input report.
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
        if report.len() != REPORT_SIZE || report[0] != 0x01 {
            return None;
        }

        // Hat positions run clockwise from north. 8 is centered.
        let hat = match report[8] & 0xf {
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
        let mut buttons = u16::from_le_bytes([report[8] & 0xf0 | hat, report[9]]);
        // Some devices send the analog travel before setting the digital bit.
        if report[5] > 15 {
            buttons |= 1 << 10;
        }
        if report[6] > 15 {
            buttons |= 1 << 11;
        }

        let axis = |sample: u8| {
            let value = f32::from(sample) / 127.5 - 1.0;
            if value.abs() < 0.08 { 0.0 } else { value }
        };
        Some(Self {
            axes: [
                axis(report[1]),
                -axis(report[2]),
                axis(report[3]),
                -axis(report[4]),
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

    fn neutral() -> [u8; REPORT_SIZE] {
        let mut report = [0; REPORT_SIZE];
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
    fn rejects_truncation_and_bluetooth() {
        assert!(State::decode(&[]).is_none());
        assert!(State::decode(&neutral()[..10]).is_none());
        let mut bluetooth = [0; 78];
        bluetooth[0] = 0x31;
        assert!(State::decode(&bluetooth).is_none());
        assert!(State::decode(&bluetooth[..REPORT_SIZE]).is_none());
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
