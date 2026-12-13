# Changelog

## [Unreleased]

- Use the workspace font stacks throughout Game and Playground.
- Keep the error border visible when hovering an invalid export filename.
- Keep Game cards revealed when returning from Settings or choosing Continue.
- Cancel Playground drops onto the item's current slot.
- Match the order of exported events to the Export table.
- Find the shared Focus Move sound under Navigation, just after Main menu in Events.
- Display sound card filenames in regular weight.
- Use larger, muted sample text in the Playground Scrolling demo.
- Show a 40 px square sword tile and mark the invalid slot with a muted cross in Drag & Drop.
- Open event context menus from Events and Playground to disconnect a sound or keep the event silent.
- Follow shared wire routes from sound cards to their branches beside Events.
- Use dark, opaque wires by default and brighten connections from selected sound cards.
- Show match outlines during filename searches. Dim filtered-out cards and their wires, and hide wires under cards.
- Assign a Button attention sound and hover over Attention button in Playground for an accent glow and repeating audio that stop when you move away.
- Increase the spacing around the divider above Attention button in Playground.
- Label the compact hold control Hold button.
- Match the Hold label to other Playground button text and darken the Just btn fill.
- List Button attention after Back and Close in Events and Export.
- Claim the reward card in Game after its reveal. The button pulses and repeats the assigned Button attention sound until claimed.
- Hide Game notifications after two seconds.

## 1.1.0 - 2026-12-13

- Add 8 assignable sound events for keyboard focus, press and hold, and drag
  and drop. Try all eight in Playground.
- Refine the workspace controls, sound cards, and Export table. Waveform previews
  make quiet sounds easier to see.
- Update the Game demo with keyboard navigation, interactive cards, inventory
  drag and drop, and a log of recent sound events.

## 1.0.0 - 2026-11-28

First public release of SoundVizor.

- Import WAV, MP3, and OGG files. Arrange cards with grid snapping, undo/redo,
  and alignment controls above the sound field. Filter cards with the segmented
  All, Favorites, and Unused control.
- Connect sounds to 29 interface events shared by the interactive Playground
  and Game demo. Audition alternate sounds before applying them, or mark events
  as silent.
- Try the included sample sounds and assignments in an empty workspace.
- Resume work with browser autosave or move it with a portable `.sfxproj` file.
  Wire visibility and grid snapping are saved per project and start enabled in
  new projects.
- Export an assignment CSV, a ZIP of renamed audio, or a bundle with CSV,
  JSON, and audio. Exports preserve the original audio bytes.
- Run the app in a desktop browser or open the standalone HTML file offline.
