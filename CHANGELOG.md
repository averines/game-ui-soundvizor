# Changelog

## [Unreleased]

- Add eight assignable events for keyboard focus, press and hold, and drag and drop. Try them in Playground.
- Add keyboard navigation, interactive cards, inventory drag and drop, and a sound event log to Game.
- Prevent duplicate hover sounds from controls on outgoing game screens.
- Dim the game scene behind the pause drawer. Keep the event log above the scene and drawer.
- List the fictional crew in the Game Credits dialog.
- Remove the decorative line above Game Settings.
- Animate dialogs when they open and close, and dismiss them by clicking outside.
- Keep the header at the same height when switching views and align segmented controls with the other buttons.
- Mark the existing SoundVizor title as the main page heading.
- Soften the background grid in the sound card area.
- Add spacing above the Playground menu’s keyboard hint.
- Use a slashed circle and a standard cursor for silent events. Give the Playground’s button examples clearer labels and a neutral color for the standard button.
- Enlarge the view switch and use the accent color for its border and active segment.
- Use the Lucide Check icon for the checked Keep silent menu item.
- Remove the extra indent from the unchecked Keep silent menu item.
- Put the icon before the Open dialog label and add a side-quest joke to the Playground dialog.
- Highlight inactive view switch segments on hover.
- Scale each sound card waveform to make quiet clicks visible, and show durations without a unit suffix.
- Move the duration slightly right on sound cards.
- Reduce the sound card’s top border to one pixel.
- Use a 6px gap between the icon and text in the Open dialog and Item buttons.
- Match the Export table order to Events, mark ready rows with an accent check, and use consistent empty values and row hover feedback.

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
