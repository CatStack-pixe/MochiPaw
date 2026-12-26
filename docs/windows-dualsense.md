# Windows USB DualSense

Select a gamepad model on the main pet or a sub-pet. Connect a standard Sony
DualSense over a USB data cable. MochiPaw reads 64-byte USB input reports
from the gamepad collection of device `054c:0ce6` via Windows Raw Input.
Gilrs continues to handle XInput controllers. This path does not handle
Bluetooth reports, DualSense Edge, rumble or adaptive trigger output.

The native listener runs only while a pet needs gamepad input. The pets share
one stream of control names. For a hardware check, turn off remapping software
that exposes the same physical device as a second virtual controller.

## Hardware verification

1. Launch MochiPaw with the pad disconnected. Select the gamepad model,
   plug in the pad, focus another application and press Cross, Circle, Square
   and Triangle. Check for South, East, West and North respectively.
2. Hold a diagonal on the D-pad, roll to a single direction, then release.
   The two highlights should reduce to one and then disappear. Try both
   shoulder buttons, analog triggers and stick clicks.
3. Sweep both sticks in all four directions. Verify correct Y orientation
   and no drift at rest. Unplug while holding a button and a stick off-center.
   Both the button and the axis should return to neutral.
4. Reconnect without restarting. Repeat after switching between standard and
   gamepad models and with only a sub-pet in gamepad mode.
5. Check an Xbox controller with the DualSense plugged in and at rest, then
   again after unplugging it. The Xbox mappings should remain the same.
