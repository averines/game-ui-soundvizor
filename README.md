# SoundVizor

Assign your sounds to game UI events, hear them in action, and export the mapping. Bring the audio files you've already created or downloaded. Audio stays in your browser. The standalone app works offline.

![SoundVizor Playground with sound cards, connection wires, and the event list](media/screenshots/01-playground.png)

[Watch the demo](media/video/demo.mp4)

**Try it:** https://averines.itch.io/game-ui-soundvizor


## Why

You've downloaded 123 promising sounds for your game. Which ones fit the interface and sound good together? Trying each swap in the game can mean renaming files, rebuilding or restarting, and clicking through the same menus all over again.

SoundVizor gives you a ready-made game UI where you can hear sounds in context and swap them on the spot. Once the set feels right, export the selected audio with your chosen filenames and the event mapping.

## Quick start

1. Click **Try a sample** for three connected sounds, or drag in WAV, MP3, or OGG files.
2. Drag a sound card’s output to an event in **Playground** or the **Events** list.
3. Trigger the controls in **Playground**, or test the same assignments across menus, settings, and a scene in **Game**.
4. Open **Export** to rename output files and download the mapping and audio. Use **?** next to the view switcher for help.

## Features

- Connect one sound to multiple events, audition alternatives before applying them, or mark an event as **Keep silent**.
- Search by filename and switch between **All**, **Favorites**, and **Unused**.
- Arrange cards with group selection, alignment, grid snapping, and undo/redo.
- Export CSV, renamed audio, or a ZIP bundle with audio, mappings, and a JSON manifest. Exported audio keeps its original format and bytes. Direct folder export is available in supported browsers when opened outside an embed.

## Screenshots

| Connect a sound | Audition alternatives |
| --- | --- |
| ![A sound card being connected to the Go to main menu event](media/screenshots/02-connect-sound.png) | ![An audition candidate highlighted for the Start click event](media/screenshots/03-audition.png) |
| **Game audio settings** | **Export** |
| ![Audio settings in the Game demo](media/screenshots/04-game-settings.png) | ![The export table with source files, output names, and download controls](media/screenshots/05-export.png) |

### Gameplay

![The Game demo with three revealed loot cards and the Claim reward button](media/screenshots/06-gameplay.png)

## Save your work

The browser autosaves the workspace and copies of your sounds when storage is available. Browser storage depends on the profile and app address. Use **Project → Save** to download a portable `project.sfxproj` with the audio, assignments, and layout.

## Run locally

Download [index.html](index.html) and open it in a desktop browser. The app runs offline from a single HTML file.
Tested on Windows in Chrome, Edge, and Firefox. The workspace is designed for a mouse and keyboard and works best at widths of at least 1100 px.

## Changelog

See [CHANGELOG.md](CHANGELOG.md).

## Feedback

Found a bug or have an idea? [Open an issue](https://github.com/averines/game-ui-soundvizor/issues).

## License

Copyright © 2026 Averines. Licensed under the [GNU AGPL v3](LICENSE).

Third-party icon notices are included in the [icon source](src/icons.js) and the standalone app.
