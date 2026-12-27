# Main pet microphone input

Enable lip sync under **Preferences → Cat → Microphone**. The main pet alone
starts with the system default input. Once the microphone is in use, select an
input in Cat settings to switch microphones. The selected device is kept only
in memory while enabled or awaiting a manual retry after disconnect. Turning
the switch off clears it. Sub-pets, model previews and the Game Bar
widget never start an audio stream. Only sensitivity, threshold and smoothing
are saved. Each session starts with capture off. The main webview reads
short, in-memory time-domain samples to compute volume and only samples while
the model renders. There is no speaker output, recording or network transfer.

The feature uses the webview's media permission prompt and Web Audio. It adds
no native Tauri commands or permissions. The main webview enumerates input
devices only after microphone permission has been granted and capture starts.
Preferences receives microphone labels and temporary numbers instead of device
identifiers. If the webview cannot list devices, the default still works.
The macOS bundle includes a microphone usage description. The desktop MSIX
declares the microphone device capability. Webviews without capture support
report that state instead of attempting an alternative input path.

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
7. With two microphones connected, select a specific input and check that the
   first stream stops. Reopen Preferences to confirm the same selection.
   Unplug the chosen microphone and confirm capture stops. Reconnect and
   choose **Retry** to resume that device or **Use default** to explicitly
   switch to the system input. Check that plugging in a device alone never
   resumes capture. Turning lip sync off and back on starts with the default.

## Browser regression check

After a frontend build, set `BROWSER_TEST_DIR` to a directory containing
`node_modules/playwright`, set `BROWSER_CHANNEL=chrome` and run
`node scripts/rendererSmoke.mjs`. The runner launches a fresh browser with
synthetic media devices and tests granted and denied access in separate
contexts. Check for active input, a nonzero mouth signal, device switching
and stream release. A browser that rejects capture with `NotSupportedError`
only exercises the unsupported state. Native webview permission prompts and
physical inputs still need the checks above.
