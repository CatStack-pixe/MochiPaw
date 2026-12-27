# Windows DualSense input

Select a gamepad model on the main pet or a sub-pet. Connect a standard Sony
DualSense with a USB data cable or pair it in Windows Bluetooth settings.
MochiPaw reads device `054c:0ce6` via Windows Raw Input. Supported formats
include USB (64 bytes), Bluetooth basic (10 bytes or padded to 78), and
Bluetooth extended (78 bytes, checked with CRC32). The listener never sends
commands to change the controller's mode. Gilrs continues to handle XInput
controllers. DualSense Edge, rumble and adaptive trigger output are outside
this input path.

The native listener runs only while a pet needs gamepad input. The pets share
one stream of control names. A shared button stays down until the last
controller releases it. When a stick axis returns to center or a pad disconnects,
the most recent nonzero value held by another pad takes over on that axis.

For a hardware check, turn off remapping software
that exposes the same physical device as a second virtual controller.

## Hardware verification

1. Launch MochiPaw with the pad disconnected. Select the gamepad model,
   plug in the pad, focus another application and press Cross, Circle, Square
   and Triangle. Check for South, East, West and North respectively.
2. Hold a diagonal on the D-pad, roll to a single direction, then release.
   The bundled model shows one image per hand. Check that the remaining
   direction is shown, then clears. Try both shoulders, triggers and stick clicks.
3. Sweep both sticks in all four directions. Verify correct Y orientation
   and no drift at rest. Unplug while holding a button and a stick off-center.
   Both the button and the axis should return to neutral.
4. Reconnect without restarting. Repeat after switching between standard and
   gamepad models and with only a sub-pet in gamepad mode.
5. Check an Xbox controller with the DualSense plugged in and at rest, then
   again after unplugging it. The Xbox mappings should remain the same.
6. Disconnect USB and pair over Bluetooth. Repeat steps 1–5, including
   turning the pad off while holding a button and reconnecting it. Test
   Bluetooth again after a game enables extended controller features.
7. Hold South on two controllers. Release one or disconnect it, and check
   that South stays highlighted until the other pad releases it. Repeat
   with opposite stick directions and confirm the held direction returns.
8. Hold a button and tilt a stick while switching between two gamepad models
   or returning from a Game Bar handoff. Check that both inputs reappear on
   the desktop without having to release and press again.
