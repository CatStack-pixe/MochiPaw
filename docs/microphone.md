# Main pet microphone input

Enable lip sync under **Preferences → Cat → Microphone**. The main pet alone
requests the default audio input. Sub-pets, model previews and the Game Bar
widget never start an audio stream. Only sensitivity, threshold and smoothing
are saved. Each session starts with capture off. The main webview reads
short, in-memory time-domain samples to compute volume and only samples while
the model renders. There is no speaker output, recording or network transfer.

The feature uses the webview's media permission prompt and Web Audio. It adds
no native Tauri commands, capability grants or device enumeration. The macOS
bundle includes a microphone usage description. The desktop MSIX declares the
microphone device capability. Webviews without capture support report that
state instead of attempting an alternative input path.

## Device checks

Run on Windows (installer and MSIX), macOS and Linux with an input device.
Use a fresh profile for the initial permission prompt.

1. Confirm no permission prompt on startup, including with sub-pets open.
2. Enable lip sync. Deny access and check the switch returns to off with a
   permission message. Restore permission in system settings and enable again.
3. With an included model, speak softly and loudly. Check both the mouth and
   existing mouse, keyboard or gamepad reactions. Adjust the noise threshold
   for silence and verify that increasing smoothing softens mouth transitions.
4. Close and reopen Preferences. Confirm active status. Disable capture and
   verify the system microphone indicator turns off and expressions work.
5. Repeat with a model change, hiding the main pet, exiting and unplugging the
   input device. Confirm capture stops and never restarts on its own.
6. A model with neither ParamMouthOpenY nor ParamMouthForm should produce a
   model warning before permission is requested. On a webview without media
   capture support, verify the unsupported status.
