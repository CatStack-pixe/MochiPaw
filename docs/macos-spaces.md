# macOS Spaces verification

Use a Mac with at least two desktops in Mission Control. If a Dock assignment
exists for MochiPaw, clear it before testing so the app controls each window.

1. Launch on desktop 1 with the main pet visible and always on top. Switch to
   desktop 2 without opening settings or using a show shortcut. The pet should
   already be visible there, and desktop 1 should retain it when you return.
2. Add a second pet. Switch desktops in both directions and confirm both pets
   remain visible. Hide each one, switch desktops, then show it again. Hidden
   pets must stay hidden until shown, and restored pets must follow both Spaces.
3. With both pets always on top, put another app in native full screen.
   Switch between its Space and a normal desktop. Check that both pets remain
   visible as the other app gains focus. Hide and reopen the second pet and
   repeat the switch to verify the recreated window. Preferences should stay
   on its original desktop.
4. Turn always-on-top off and back on. Check stacking against another window
   separately from visibility by looking at an unobstructed area of each desktop.
5. Open Preferences. Confirm it stays on its own desktop. Toggle **Show Taskbar
   Icon** and confirm the Dock icon changes independently of pet visibility.
6. Close and reopen Preferences. Repeat the switch after restarting MochiPaw
   with a second pet configured to open at launch.

Record the macOS version, chip, monitor arrangement and any failure at each step.
