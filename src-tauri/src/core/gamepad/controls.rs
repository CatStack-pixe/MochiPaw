// SPDX-FileCopyrightText: 2026 InfinityXCat
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0

use super::{GamepadEvent, GamepadEventKind};
use std::collections::HashMap;

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Source {
    Gilrs(usize),
    #[cfg(any(windows, test))]
    DualSense(isize),
}

// Pets consume one stream. Keep non-neutral inputs per controller so releasing
// a control on one pad restores the most recent value still held on another.
#[derive(Default)]
pub(super) struct Controls {
    active: HashMap<(GamepadEventKind, String), Vec<(Source, f32)>>,
}

impl Controls {
    pub(super) fn update(
        &mut self,
        source: Source,
        mut event: GamepadEvent,
        emit: impl FnOnce(GamepadEvent),
    ) {
        let values = self
            .active
            .entry((event.kind, event.name.clone()))
            .or_default();
        let previous = current(values);
        values.retain(|(id, _)| *id != source);
        if event.value != 0.0 {
            values.push((source, event.value));
        }
        event.value = current(values);
        if event.value != previous {
            emit(event);
        }
    }

    pub(super) fn disconnect(&mut self, source: Source, mut emit: impl FnMut(GamepadEvent)) {
        for ((kind, name), values) in &mut self.active {
            let previous = current(values);
            values.retain(|(id, _)| *id != source);
            let value = current(values);
            if value != previous {
                emit(GamepadEvent {
                    kind: *kind,
                    name: name.clone(),
                    value,
                });
            }
        }
    }
}

fn current(values: &[(Source, f32)]) -> f32 {
    values.last().map_or(0.0, |(_, value)| *value)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn button(value: f32) -> GamepadEvent {
        GamepadEvent {
            kind: GamepadEventKind::ButtonChanged,
            name: "South".into(),
            value,
        }
    }

    fn axis(value: f32) -> GamepadEvent {
        GamepadEvent {
            kind: GamepadEventKind::AxisChanged,
            name: "LeftStickX".into(),
            value,
        }
    }

    #[test]
    fn same_button_is_released_only_after_the_last_pad() {
        let mut inputs = Controls::default();
        let mut values = vec![];
        let mut emit = |event: GamepadEvent| values.push(event.value);
        let a = Source::Gilrs(1);
        let b = Source::DualSense(1);
        inputs.update(a, button(1.0), &mut emit);
        inputs.update(b, button(1.0), &mut emit);
        inputs.update(a, button(0.0), &mut emit);
        inputs.disconnect(a, &mut emit);
        inputs.update(b, button(0.0), &mut emit);
        assert_eq!(values, [1.0, 0.0]);
    }

    #[test]
    fn disconnect_restores_held_axis_and_releases_other_controls_once() {
        let mut inputs = Controls::default();
        let mut axes = vec![];
        let mut buttons = vec![];
        let mut emit = |event: GamepadEvent| match event.kind {
            GamepadEventKind::AxisChanged => axes.push(event.value),
            GamepadEventKind::ButtonChanged => buttons.push(event.value),
        };
        let a = Source::Gilrs(0);
        let b = Source::Gilrs(1);
        inputs.update(a, axis(-0.5), &mut emit);
        inputs.update(b, axis(0.7), &mut emit);
        inputs.update(b, axis(0.9), &mut emit);
        inputs.update(b, button(1.0), &mut emit);
        inputs.disconnect(b, &mut emit);
        inputs.disconnect(b, &mut emit);
        inputs.update(a, axis(0.0), &mut emit);
        inputs.update(b, button(1.0), &mut emit);
        assert_eq!(axes, [-0.5, 0.7, 0.9, -0.5, 0.0]);
        assert_eq!(buttons, [1.0, 0.0, 1.0]);
    }
}
