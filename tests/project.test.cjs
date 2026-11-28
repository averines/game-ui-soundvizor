const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const context = vm.createContext({ Blob, TextEncoder, TextDecoder, structuredClone, Uint8Array, Uint32Array, DataView });
for (const file of ['core', 'project']) vm.runInContext(fs.readFileSync(path.join(__dirname, `../src/${file}.js`), 'utf8'), context);
const project = context.SFXProject;
const audio = new Blob([new Uint8Array([0, 255, 12, 9, 0])], { type: 'audio/wav' });
function state() {
  return { schemaVersion: 1, sounds: [{ id: 'one', name: 'sound-ä.wav', blob: audio, size: 5, available: true, favorite: true, duration: 0.3, peaks: [0, 0.4, 1], position: { x: 31, y: 29 } }], assignments: { ui_start_click: 'one' }, overrides: { ui_start_click: 'Start' }, silentEvents: ['ui_start_hover'] };
}
async function rewrite(file, edit) {
  const buffer = Buffer.from(await file.arrayBuffer());
  const length = buffer.readUInt32LE(12);
  const manifest = JSON.parse(buffer.subarray(24, 24 + length).toString());
  edit(manifest);
  const bytes = Buffer.from(JSON.stringify(manifest));
  const header = Buffer.from(buffer.subarray(0, 24));
  header.writeUInt32LE(bytes.length, 12);
  header.writeUInt32LE(context.SFXCore.crc32(bytes), 16);
  return new Blob([header, bytes, buffer.subarray(24 + length)]);
}

test('project roundtrip retains exact audio, names, positions, silence, favorite and archives', async () => {
  const original = state();
  original.legacyButtonEvents = { assignments: { ui_action_confirm: 'one' }, overrides: {} };
  const file = await project.encode(original);
  const loaded = await project.decode(file);
  assert.equal(loaded.schemaVersion, 1);
  assert.equal(loaded.sounds[0].blob.type, 'audio/wav');
  assert.deepEqual(Buffer.from(await loaded.sounds[0].blob.arrayBuffer()), Buffer.from(await audio.arrayBuffer()));
  assert.equal(loaded.sounds[0].name, 'sound-ä.wav');
  assert.equal(loaded.sounds[0].favorite, true);
  assert.equal(loaded.sounds[0].position.x, 31);
  assert.equal(loaded.assignments.ui_start_click, 'one');
  assert.equal(loaded.silentEvents[0], 'ui_start_hover');
  assert.equal(loaded.overrides.ui_start_click, 'Start');
  assert.equal(loaded.legacyButtonEvents.assignments.ui_action_confirm, 'one');
  assert.equal(original.sounds[0].blob, audio);
});

test('empty and old schemaVersion 1 projects without optional fields roundtrip', async () => {
  const empty = { schemaVersion: 1, sounds: [], assignments: {}, overrides: {} };
  const loaded = await project.decode(await project.encode(empty));
  assert.equal(loaded.sounds.length, 0);
  const old = state();
  delete old.silentEvents;
  delete old.sounds[0].favorite;
  assert.equal((await project.decode(await project.encode(old))).sounds[0].favorite, undefined);
});

test('save captures immutable metadata before asynchronous audio reads', async () => {
  const original = state();
  const saving = project.encode(original);
  original.sounds[0].position.x = 999;
  original.overrides.ui_start_click = 'Changed';
  const loaded = await project.decode(await saving);
  assert.equal(loaded.sounds[0].position.x, 31);
  assert.equal(loaded.overrides.ui_start_click, 'Start');
});

test('unsupported version, truncation, appended data and corrupted audio or manifest reject', async () => {
  const file = await project.encode(state());
  const bytes = Buffer.from(await file.arrayBuffer());
  const version = Buffer.from(bytes); version.writeUInt32LE(2, 8);
  await assert.rejects(project.decode(new Blob([version])), /version/);
  const manifest = Buffer.from(bytes); manifest[25] ^= 1;
  await assert.rejects(project.decode(new Blob([manifest])), /metadata/);
  const corrupt = Buffer.from(bytes); corrupt[corrupt.length - 1] ^= 1;
  await assert.rejects(project.decode(new Blob([corrupt])), /Audio data/);
  await assert.rejects(project.decode(file.slice(0, -1)), /corrupted/);
  await assert.rejects(project.decode(new Blob([file, 'unexpected'])), /extra/);
  await assert.rejects(project.decode(new Blob(['{}'])), /corrupted/);
});

test('valid checksums do not bypass missing references, duplicates or malformed metadata checks', async () => {
  const file = await project.encode(state());
  for (const edit of [
    manifest => { manifest.workspace.assignments.ui_start_click = 'lost'; },
    manifest => { manifest.workspace.assignments.unknown_event = 'one'; },
    manifest => { manifest.workspace.sounds[0].position.x = 'bad'; },
    manifest => { manifest.workspace.sounds[0].audio.size += 1; },
    manifest => { manifest.workspace.sounds[0].favorite = 'yes'; },
    manifest => { manifest.workspace.sounds[0].colorIndex = { valueOf: null, toString: null }; },
    manifest => { manifest.workspace.sounds[0].colorIndex = -1; },
    manifest => { manifest.workspace.sounds[0].colorIndex = 0.5; },
    manifest => { manifest.workspace.sounds[0].error = { valueOf: null, toString: null }; },
    manifest => { manifest.workspace.sounds[0].fingerprint = {}; },
    manifest => { manifest.workspace.sounds[0].lastModified = 'yesterday'; },
    manifest => { manifest.workspace.sounds[0].loading = 'false'; },
    manifest => { manifest.workspace.sounds[0].available = 'yes'; },
    manifest => { manifest.workspace.wiresVisible = 'false'; },
    manifest => { manifest.workspace.snapToGrid = null; },
    manifest => { manifest.workspace.silentEvents.push('ui_start_click'); },
    manifest => { manifest.workspace.silentEvents.push('unknown'); }
  ]) await assert.rejects(project.decode(await rewrite(file, edit)));
});

test('saving unavailable or loading audio rejects rather than silently dropping data', async () => {
  for (const edit of [sound => { sound.blob = null; }, sound => { sound.available = false; }, sound => { sound.loading = true; }, sound => { sound.size = 999; }]) {
    const workspace = state(); edit(workspace.sounds[0]);
    await assert.rejects(project.encode(workspace));
  }
});

test('bounded history restores bytes and isolates snapshots without copying Blob references', () => {
  const history = project.createHistory({ limit: 2 });
  const initial = state();
  const moved = project.capture(initial); moved.sounds[0].position.x = 50;
  history.record(initial, moved);
  const removed = project.capture(moved); removed.sounds = []; removed.assignments = {};
  history.record(moved, removed);
  const restored = history.undo();
  assert.equal(restored.sounds[0].blob, audio);
  assert.equal(restored.sounds[0].position.x, 50);
  restored.sounds[0].position.x = -1;
  const origin = history.undo();
  assert.equal(origin.sounds[0].position.x, 31);
  assert.equal(history.undo(), null);
  assert.equal(history.redo().sounds[0].position.x, 50);
  assert.equal(history.redo().sounds.length, 0);
  assert.equal(history.canRedo, false);
  assert.equal(history.canUndo, true);
});

test('new edits clear redo, identical state preserves redo and oldest entries expire', () => {
  const history = project.createHistory({ limit: 2 });
  const a = state(); const b = project.capture(a); b.overrides.ui_start_click = 'B';
  const c = project.capture(b); c.overrides.ui_start_click = 'C';
  const d = project.capture(c); d.overrides.ui_start_click = 'D';
  history.record(a, b); history.record(b, c); history.record(c, d);
  assert.equal(history.undo().overrides.ui_start_click, 'C');
  assert.equal(history.record(c, project.capture(c)), false);
  assert.equal(history.canRedo, true);
  history.record(c, a);
  assert.equal(history.canRedo, false);
  assert.equal(history.undo().overrides.ui_start_click, 'C');
  assert.equal(history.undo().overrides.ui_start_click, 'B');
  assert.equal(history.undo(), null);
  history.reset();
  assert.equal(history.canUndo, false);
});

test('pending imported cards are excluded from durable capture until ready', () => {
  const workspace = state();
  workspace.sounds[0].loading = true;
  const captured = project.capture(workspace);
  assert.equal(captured.sounds.length, 0);
  assert.equal(Object.keys(captured.assignments).length, 0);
  assert.equal(workspace.sounds.length, 1);
});
