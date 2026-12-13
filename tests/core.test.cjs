const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const context = vm.createContext({ Blob, TextEncoder, Uint8Array, Uint32Array, DataView });
vm.runInContext(fs.readFileSync(require('node:path').join(__dirname, '../src/core.js'), 'utf8'), context);
const core = context.SFXCore;
const bytes = new Blob([new Uint8Array([1, 2, 3])]);
const sound = { id: 'one', name: 'original.take.WAV', blob: bytes };

test('catalog has 38 unique immutable events with shared menu and tabs and six button events', () => {
  assert.equal(core.EVENTS.length, 38);
  assert.equal(new Set(core.EVENTS.map(event => event.id)).size, 38);
  assert.ok(Object.isFrozen(core.EVENTS));
  assert.ok(core.EVENTS.every(event => event.group && event.label && Object.isFrozen(event)));
  assert.equal(core.EVENTS.filter(event => event.group === 'Tabs').map(event => event.id).join(','), 'ui_tab_hover,ui_tab_select');
  assert.equal(core.EVENTS.find(event => event.id === 'ui_tab_hover').label, 'Tabs · hover');
  assert.equal(core.EVENTS.find(event => event.id === 'ui_tab_select').label, 'Tabs · select');
  assert.equal(core.EVENTS.filter(event => event.group === 'Buttons').map(event => event.id).join(','), 'ui_button_hover,ui_button_click,ui_button_disabled_click,ui_button_attention,ui_back_click,ui_close_click');
  assert.equal(core.EVENTS.some(event => event.id.startsWith('ui_action_')), false);
  assert.equal(core.EVENTS.filter(event => event.group === 'Main menu').map(event => `${event.id}:${event.label}`).join(','), 'ui_menu_hover:Menu · hover,ui_menu_click:Menu · click');
  assert.equal(core.EVENTS.some(event => /^ui_menu_(play|settings|exit)_/.test(event.id)), false);
});

function workspace(assignments = {}, overrides = {}, extra = {}) {
  return { schemaVersion: 1, sounds: [{ ...sound, position: { x: 24, y: 42 } }], assignments, overrides, ...extra };
}

test('tab migration returns unchanged modern workspaces by reference', () => {
  const original = workspace({ ui_tab_select: 'one', ui_tab_hover: 'one' }, { ui_tab_select: 'TabClick' });
  const result = core.migrateTabEvents(original);
  assert.equal(result.state, original);
  assert.equal(result.changed, false);
  assert.equal(result.conflict, false);
});

test('tab migration moves an agreed legacy sound and export name without mutating audio or positions', () => {
  const assignments = Object.freeze({ ui_tab_general_select: 'one', ui_tab_audio_select: 'one', ui_start_click: 'one' });
  const overrides = Object.freeze({ ui_tab_general_select: '  TabClick  ', ui_tab_controls_select: 'TabClick' });
  const original = Object.freeze(workspace(assignments, overrides));
  const result = core.migrateTabEvents(original);
  assert.equal(result.changed, true);
  assert.equal(result.conflict, false);
  assert.deepEqual({ ...result.state.assignments }, { ui_start_click: 'one', ui_tab_select: 'one' });
  assert.deepEqual({ ...result.state.overrides }, { ui_tab_select: 'TabClick' });
  assert.equal(result.state.sounds, original.sounds);
  assert.equal(result.state.sounds[0].blob, bytes);
  assert.equal(result.state.sounds[0].position, original.sounds[0].position);
  assert.equal(original.assignments.ui_tab_general_select, 'one');
  assert.equal(original.overrides.ui_tab_general_select, '  TabClick  ');
  assert.equal(result.state.legacyTabEvents, undefined);
  const rows = core.getExportRows(result.state.sounds, result.state.assignments, result.state.overrides);
  assert.equal(rows.find(row => row.eventId === 'ui_tab_select').outputName, 'TabClick.WAV');
});

test('a single populated legacy event migrates and subsequent calls are idempotent', () => {
  const first = core.migrateTabEvents(workspace({ ui_tab_audio_select: 'one' }, { ui_tab_audio_select: 'Select' }));
  assert.equal(first.state.assignments.ui_tab_select, 'one');
  assert.equal(first.state.overrides.ui_tab_select, 'Select');
  const second = core.migrateTabEvents(first.state);
  assert.equal(second.changed, false);
  assert.equal(second.conflict, false);
  assert.equal(second.state, first.state);
});

test('different legacy values leave the corresponding shared slots empty and preserve exact legacy data', () => {
  const assignments = { ui_tab_general_select: 'one', ui_tab_audio_select: 'two' };
  const overrides = { ui_tab_general_select: 'General', ui_tab_audio_select: 'Audio' };
  const original = workspace(assignments, overrides);
  const result = core.migrateTabEvents(original);
  assert.equal(result.changed, true);
  assert.equal(result.conflict, true);
  assert.deepEqual({ ...result.state.assignments }, {});
  assert.deepEqual({ ...result.state.overrides }, {});
  assert.deepEqual({ ...result.state.legacyTabEvents.assignments }, assignments);
  assert.deepEqual({ ...result.state.legacyTabEvents.overrides }, overrides);
  assert.equal(original.legacyTabEvents, undefined);
  const again = core.migrateTabEvents(result.state);
  assert.equal(again.changed, false);
  assert.equal(again.state, result.state);
});

test('legacy assignment conflicts do not discard an agreed export override', () => {
  const result = core.migrateTabEvents(workspace({ ui_tab_general_select: 'one', ui_tab_controls_select: 'two' }, { ui_tab_general_select: 'TabClick', ui_tab_controls_select: 'TabClick' }));
  assert.equal(result.conflict, true);
  assert.equal(result.state.assignments.ui_tab_select, undefined);
  assert.equal(result.state.overrides.ui_tab_select, 'TabClick');
  assert.equal(result.state.legacyTabEvents.assignments.ui_tab_controls_select, 'two');
});

test('existing shared assignments and names have priority and differing legacy values are archived', () => {
  const result = core.migrateTabEvents(workspace({ ui_tab_select: 'current', ui_tab_hover: 'hover', ui_tab_audio_select: 'old' }, { ui_tab_select: '', ui_tab_audio_select: 'OldName' }));
  assert.equal(result.conflict, true);
  assert.deepEqual({ ...result.state.assignments }, { ui_tab_select: 'current', ui_tab_hover: 'hover' });
  assert.deepEqual({ ...result.state.overrides }, { ui_tab_select: '' });
  assert.equal(result.state.legacyTabEvents.assignments.ui_tab_audio_select, 'old');
  assert.equal(result.state.legacyTabEvents.overrides.ui_tab_audio_select, 'OldName');
});

test('identical existing shared and legacy values migrate without a conflict or redundant archive', () => {
  const result = core.migrateTabEvents(workspace({ ui_tab_select: 'one', ui_tab_general_select: 'one' }, { ui_tab_select: 'Name', ui_tab_audio_select: ' Name ' }));
  assert.equal(result.changed, true);
  assert.equal(result.conflict, false);
  assert.equal(result.state.assignments.ui_tab_select, 'one');
  assert.equal(result.state.overrides.ui_tab_select, 'Name');
  assert.equal(result.state.legacyTabEvents, undefined);
});

test('a newer conflicting legacy snapshot never overwrites older archived values without retaining history', () => {
  const archive = Object.freeze({ assignments: Object.freeze({ ui_tab_general_select: 'older' }), overrides: Object.freeze({ ui_tab_general_select: 'OlderName' }) });
  const result = core.migrateTabEvents(workspace({ ui_tab_select: 'current', ui_tab_general_select: 'newer' }, { ui_tab_select: 'CurrentName', ui_tab_general_select: 'NewerName' }, { legacyTabEvents: archive }));
  assert.equal(result.state.legacyTabEvents.assignments.ui_tab_general_select, 'newer');
  assert.equal(result.state.legacyTabEvents.overrides.ui_tab_general_select, 'NewerName');
  assert.equal(result.state.legacyTabEvents.history[0], archive);
  assert.equal(archive.assignments.ui_tab_general_select, 'older');
  assert.equal(archive.overrides.ui_tab_general_select, 'OlderName');
});

test('button aliases migrate one to one without inventing hover or close assignments and retain audio references', () => {
  const assignments = Object.freeze({ ui_action_confirm: 'one', ui_action_cancel: 'two', ui_action_error: 'three', ui_tab_select: 'one' });
  const overrides = Object.freeze({ ui_action_confirm: 'Confirm', ui_action_cancel: 'Back', ui_action_error: 'Disabled' });
  const original = Object.freeze(workspace(assignments, overrides));
  const result = core.migrateButtonEvents(original);
  assert.equal(result.changed, true);
  assert.equal(result.conflict, false);
  assert.deepEqual({ ...result.state.assignments }, { ui_button_click: 'one', ui_back_click: 'two', ui_button_disabled_click: 'three', ui_tab_select: 'one' });
  assert.deepEqual({ ...result.state.overrides }, { ui_button_click: 'Confirm', ui_back_click: 'Back', ui_button_disabled_click: 'Disabled' });
  assert.equal(result.state.assignments.ui_button_hover, undefined);
  assert.equal(result.state.assignments.ui_close_click, undefined);
  assert.equal(result.state.sounds, original.sounds);
  assert.equal(result.state.sounds[0].blob, bytes);
  assert.equal(result.state.sounds[0].position, original.sounds[0].position);
  assert.equal(original.assignments.ui_action_confirm, 'one');
  assert.equal(result.state.legacyButtonEvents, undefined);
  const repeated = core.migrateButtonEvents(result.state);
  assert.equal(repeated.state, result.state);
  assert.equal(repeated.changed, false);
  assert.equal(repeated.conflict, false);
});

test('current button assignments and override resets take priority while conflicting aliases remain archived', () => {
  const original = workspace({ ui_button_click: 'current', ui_action_confirm: 'old', ui_back_click: 'same', ui_action_cancel: 'same' }, { ui_button_click: '', ui_action_confirm: 'OldClick', ui_action_cancel: 'Back' });
  const result = core.migrateButtonEvents(original);
  assert.equal(result.changed, true);
  assert.equal(result.conflict, true);
  assert.deepEqual({ ...result.state.assignments }, { ui_button_click: 'current', ui_back_click: 'same' });
  assert.deepEqual({ ...result.state.overrides }, { ui_button_click: '', ui_back_click: 'Back' });
  assert.deepEqual({ ...result.state.legacyButtonEvents.assignments }, { ui_action_confirm: 'old' });
  assert.deepEqual({ ...result.state.legacyButtonEvents.overrides }, { ui_action_confirm: 'OldClick' });
  assert.equal(core.migrateButtonEvents(result.state).state, result.state);
  assert.equal(core.migrateButtonEvents(result.state).changed, false);
});

test('modern button state remains unchanged and repeated conflicting migration preserves earlier archives', () => {
  const archive = { assignments: { ui_action_confirm: 'oldest' }, overrides: {} };
  const current = workspace({ ui_button_click: 'one' }, { ui_button_click: 'Click' }, { legacyButtonEvents: archive });
  const unchanged = core.migrateButtonEvents(current);
  assert.equal(unchanged.state, current);
  assert.equal(unchanged.changed, false);
  assert.equal(unchanged.conflict, false);
  const result = core.migrateButtonEvents({ ...current, assignments: { ...current.assignments, ui_action_confirm: 'newer' } });
  assert.equal(result.state.legacyButtonEvents.assignments.ui_action_confirm, 'newer');
  assert.equal(result.state.legacyButtonEvents.history[0], archive);
  assert.equal(archive.assignments.ui_action_confirm, 'oldest');
});

test('menu migration independently combines agreed hover and click fields and keeps audio and positions intact', () => {
  const assignments = Object.freeze({ ui_menu_play_hover: 'hover', ui_menu_settings_hover: 'hover', ui_menu_exit_hover: 'hover', ui_menu_play_click: 'click', ui_menu_settings_click: 'click', ui_menu_exit_click: 'click', ui_start_click: 'one' });
  const overrides = Object.freeze({ ui_menu_play_hover: ' Hover ', ui_menu_exit_hover: 'Hover', ui_menu_settings_click: 'Click' });
  const original = Object.freeze(workspace(assignments, overrides));
  const result = core.migrateMenuEvents(original);
  assert.equal(result.changed, true);
  assert.equal(result.conflict, false);
  assert.deepEqual({ ...result.state.assignments }, { ui_start_click: 'one', ui_menu_hover: 'hover', ui_menu_click: 'click' });
  assert.deepEqual({ ...result.state.overrides }, { ui_menu_hover: 'Hover', ui_menu_click: 'Click' });
  assert.equal(result.state.sounds, original.sounds);
  assert.equal(result.state.sounds[0].blob, bytes);
  assert.equal(result.state.sounds[0].position, original.sounds[0].position);
  assert.equal(original.assignments.ui_menu_play_hover, 'hover');
  assert.equal(result.state.legacyMenuEvents, undefined);
  const again = core.migrateMenuEvents(result.state);
  assert.equal(again.state, result.state);
  assert.equal(again.changed, false);
  assert.equal(again.conflict, false);
});

test('menu conflicts archive only ambiguous fields without coupling hover and click migration', () => {
  const result = core.migrateMenuEvents(workspace({ ui_menu_play_hover: 'one', ui_menu_exit_hover: 'two', ui_menu_play_click: 'one', ui_menu_exit_click: 'one' }, { ui_menu_play_hover: 'Hover', ui_menu_settings_hover: 'Hover', ui_menu_play_click: 'PlayClick', ui_menu_exit_click: 'ExitClick' }));
  assert.equal(result.changed, true);
  assert.equal(result.conflict, true);
  assert.deepEqual({ ...result.state.assignments }, { ui_menu_click: 'one' });
  assert.deepEqual({ ...result.state.overrides }, { ui_menu_hover: 'Hover' });
  assert.deepEqual({ ...result.state.legacyMenuEvents.assignments }, { ui_menu_play_hover: 'one', ui_menu_exit_hover: 'two' });
  assert.deepEqual({ ...result.state.legacyMenuEvents.overrides }, { ui_menu_play_click: 'PlayClick', ui_menu_exit_click: 'ExitClick' });
  const again = core.migrateMenuEvents(result.state);
  assert.equal(again.state, result.state);
  assert.equal(again.changed, false);
});

test('current shared menu assignments and names have priority and older values are archived', () => {
  const result = core.migrateMenuEvents(workspace({ ui_menu_hover: 'current', ui_menu_play_hover: 'old', ui_menu_click: 'same', ui_menu_exit_click: 'same' }, { ui_menu_hover: '', ui_menu_play_hover: 'OldHover', ui_menu_click: 'Click', ui_menu_play_click: ' Click ' }));
  assert.equal(result.conflict, true);
  assert.deepEqual({ ...result.state.assignments }, { ui_menu_hover: 'current', ui_menu_click: 'same' });
  assert.deepEqual({ ...result.state.overrides }, { ui_menu_hover: '', ui_menu_click: 'Click' });
  assert.deepEqual({ ...result.state.legacyMenuEvents.assignments }, { ui_menu_play_hover: 'old' });
  assert.deepEqual({ ...result.state.legacyMenuEvents.overrides }, { ui_menu_play_hover: 'OldHover' });
});

test('modern menu workspaces return unchanged and existing conflict archives survive later migrations', () => {
  const archive = { assignments: { ui_menu_play_click: 'earlier' }, overrides: {} };
  const original = workspace({ ui_menu_click: 'current' }, {}, { legacyMenuEvents: archive });
  assert.equal(core.migrateMenuEvents(original).state, original);
  assert.equal(core.migrateMenuEvents(original).changed, false);
  const migrated = core.migrateMenuEvents({ ...original, assignments: { ...original.assignments, ui_menu_play_click: 'later' } });
  assert.equal(migrated.state.legacyMenuEvents.assignments.ui_menu_play_click, 'later');
  assert.equal(migrated.state.legacyMenuEvents.history[0], archive);
  assert.equal(archive.assignments.ui_menu_play_click, 'earlier');
});

test('export uses event or trimmed override and retains only source extension', () => {
  const rows = core.getExportRows([sound], { ui_start_click: 'one', ui_start_hover: 'one' }, { ui_start_click: '  MyStart  ' });
  assert.equal(rows.find(row => row.eventId === 'ui_start_click').outputName, 'MyStart.WAV');
  assert.equal(rows.find(row => row.eventId === 'ui_start_hover').outputName, 'ui_start_hover.WAV');
  assert.equal(rows.filter(row => row.status === 'ready').length, 2);
  assert.equal(rows.filter(row => row.status === 'unassigned').length, core.EVENTS.length - 2);
});

test('Windows validation rejects paths, control characters, devices and excessive length', () => {
  for (const name of ['', '.', '..', '../escape', 'C:\\path', 'x/y', 'a|b', 'a?b', 'a\u0000b', 'bad.', 'bad ', 'CON', 'con.WAV', 'NUL', 'LPT9', 'COM¹', 'CONIN$', 'a'.repeat(252)]) {
    assert.ok(core.validateExportName(name, '.wav'), `Should reject ${JSON.stringify(name)}`);
  }
  for (const name of ['normal', 'Name', 'com0', 'conifer', 'button.v2', 'name with space']) assert.equal(core.validateExportName(name, '.wav'), '');
});

test('missing sources and invalid overrides remain visible; collisions block every affected event', () => {
  const rows = core.getExportRows([sound, { id: 'missing', name: 'lost.wav' }], {
    ui_start_click: 'one', ui_start_hover: 'one', ui_modal_open: 'missing', ui_modal_close: 'unknown', ui_button_disabled_click: 'one'
  }, { ui_start_click: 'Play', ui_start_hover: 'pLaY', ui_button_disabled_click: '../escape' });
  for (const eventId of ['ui_start_click', 'ui_start_hover', 'ui_button_disabled_click']) assert.equal(rows.find(row => row.eventId === eventId).status, 'invalid');
  for (const eventId of ['ui_modal_open', 'ui_modal_close']) assert.equal(rows.find(row => row.eventId === eventId).status, 'missing');
});

test('CSV contains BOM, CRLF, correct quoting and formula neutralization', () => {
  const csv = core.toCsv([{ eventId: 'ui_test', label: 'Unicode, "sound"', sourceName: '=1+2.wav', override: '  @SUM(A1)', outputName: '-2.wav', status: 'ready' }]);
  assert.ok(csv.startsWith('\uFEFF"event_id"'));
  assert.ok(csv.includes('"Unicode, ""sound"""'));
  assert.ok(csv.includes('"\'=1+2.wav"'));
  assert.ok(csv.includes('"\'  @SUM(A1)"'));
  assert.ok(csv.includes('"\'-2.wav"'));
  assert.ok(csv.endsWith('\r\n'));
});

test('ZIP has STORE records, UTF-8 names, correct CRC and unmodified data', async () => {
  const zip = await core.makeZip([{ name: 'sound-ä.wav', blob: new Blob(['123456789']) }, { name: 'second.wav', blob: bytes }]);
  const buffer = Buffer.from(await zip.arrayBuffer());
  assert.equal(zip.type, 'application/zip');
  assert.equal(buffer.readUInt32LE(0), 0x04034b50);
  assert.equal(buffer.readUInt16LE(6), 0x0800);
  assert.equal(buffer.readUInt16LE(8), 0);
  assert.equal(buffer.readUInt32LE(14), 0xcbf43926);
  const firstNameLength = buffer.readUInt16LE(26);
  assert.equal(buffer.subarray(30, 30 + firstNameLength).toString(), 'sound-ä.wav');
  assert.equal(buffer.subarray(30 + firstNameLength, 39 + firstNameLength).toString(), '123456789');
  const end = buffer.length - 22;
  assert.equal(buffer.readUInt32LE(end), 0x06054b50);
  assert.equal(buffer.readUInt16LE(end + 10), 2);
  const directory = buffer.readUInt32LE(end + 16);
  assert.equal(buffer.readUInt32LE(directory), 0x02014b50);
  const secondHeader = 39 + firstNameLength;
  const secondNameLength = buffer.readUInt16LE(secondHeader + 26);
  assert.deepEqual(buffer.subarray(secondHeader + 30 + secondNameLength, secondHeader + 33 + secondNameLength), Buffer.from([1, 2, 3]));
  const secondDirectory = directory + 46 + firstNameLength;
  assert.equal(buffer.readUInt32LE(secondDirectory + 42), secondHeader);
});

test('ZIP rejects empty sets, invalid names and case-insensitive collisions', async () => {
  await assert.rejects(core.makeZip([]), /No assigned/);
  await assert.rejects(core.makeZip([{ name: '../bad.wav', blob: bytes }]), /invalid/);
  await assert.rejects(core.makeZip([{ name: 'A.wav', blob: bytes }, { name: 'a.WAV', blob: bytes }]), /Duplicate/);
});

function unzipStored(buffer) {
  const files = new Map();
  let offset = 0;
  while (buffer.readUInt32LE(offset) === 0x04034b50) {
    const size = buffer.readUInt32LE(offset + 18);
    const nameLength = buffer.readUInt16LE(offset + 26);
    const extraLength = buffer.readUInt16LE(offset + 28);
    const start = offset + 30 + nameLength + extraLength;
    files.set(buffer.subarray(offset + 30, offset + 30 + nameLength).toString(), buffer.subarray(start, start + size));
    offset = start + size;
  }
  return files;
}

test('intentional silence has an explicit CSV state and no stale assignment or filename', () => {
  const rows = core.getExportRows([sound], { ui_start_click: 'one' }, { ui_start_click: 'Obsolete' }, ['ui_start_click']);
  const row = rows.find(row => row.eventId === 'ui_start_click');
  assert.equal(row.status, 'silent');
  assert.equal(row.soundId, '');
  assert.equal(row.outputName, '');
  assert.ok(core.toCsv(rows).includes('"ui_start_click","Start · click","","","","silent"'));
});

test('bundle audio, CSV and JSON describe one snapshot and preserve source bytes', async () => {
  const original = workspace({ ui_start_click: 'one', ui_start_hover: 'one' }, { ui_start_click: 'assignments' }, { silentEvents: ['ui_modal_open'] });
  const pending = core.makeBundle(original);
  original.assignments.ui_start_click = 'lost';
  original.overrides.ui_start_click = 'Changed';
  original.silentEvents.length = 0;
  const files = unzipStored(Buffer.from(await (await pending).arrayBuffer()));
  assert.deepEqual([...files.keys()], ['assignments.csv', 'manifest.json', 'audio/ui_start_hover.WAV', 'audio/assignments.WAV']);
  assert.deepEqual(files.get('audio/assignments.WAV'), Buffer.from([1, 2, 3]));
  assert.deepEqual(files.get('audio/ui_start_hover.WAV'), Buffer.from([1, 2, 3]));
  const manifest = JSON.parse(files.get('manifest.json').toString());
  assert.equal(manifest.schemaVersion, 1);
  assert.equal(manifest.events.length, core.EVENTS.length);
  for (const event of manifest.events) {
    if (event.status === 'ready') assert.ok(files.has(event.file));
    else assert.equal(event.file, null);
  }
  assert.equal(manifest.events.find(event => event.eventId === 'ui_modal_open').status, 'silent');
  assert.ok(files.get('assignments.csv').toString().includes('"assignments.WAV","ready"'));
});

test('bundle supports silence-only and unassigned projects without empty audio files', async () => {
  for (const silentEvents of [[], ['ui_start_click']]) {
    const files = unzipStored(Buffer.from(await (await core.makeBundle({ sounds: [], assignments: {}, overrides: {}, silentEvents })).arrayBuffer()));
    assert.deepEqual([...files.keys()], ['assignments.csv', 'manifest.json']);
    const event = JSON.parse(files.get('manifest.json').toString()).events.find(row => row.eventId === 'ui_start_click');
    assert.equal(event.status, silentEvents.length ? 'silent' : 'unassigned');
    assert.equal(event.file, null);
  }
});

test('bundle isolates metadata names and blocks invalid or unavailable audio', async () => {
  const metadataNamedSound = { id: 'one', name: 'source.json', blob: bytes };
  const files = unzipStored(Buffer.from(await (await core.makeBundle({ sounds: [metadataNamedSound], assignments: { ui_start_click: 'one' }, overrides: { ui_start_click: 'manifest' } })).arrayBuffer()));
  assert.ok(files.has('manifest.json'));
  assert.ok(files.has('audio/manifest.json'));
  for (const invalid of [
    workspace({ ui_start_click: 'one', ui_start_hover: 'one' }, { ui_start_click: 'Same', ui_start_hover: 'same' }),
    workspace({ ui_start_click: 'lost' }),
    workspace({ ui_start_click: 'one' }, { ui_start_click: '../escape' })
  ]) await assert.rejects(core.makeBundle(invalid));
});

function fakeDirectory(existingNames = [], failingName = '') {
  const files = new Map(existingNames.map(name => [name, 'existing']));
  const attempted = [];
  return {
    files, attempted,
    async *keys() { yield* files.keys(); },
    async getFileHandle(name, options = {}) {
      if (!options.create) {
        if (!files.has(name)) throw Object.assign(new Error('Missing'), { name: 'NotFoundError' });
        return {};
      }
      attempted.push(name);
      return { async createWritable() { return {
        async write(blob) { if (name === failingName) throw new Error('Disk full'); files.set(name, Buffer.from(await blob.arrayBuffer())); },
        async close() {}, async abort() {}
      }; } };
    }
  };
}

test('directory preflight prevents writing when any existing filename conflicts', async () => {
  const directory = fakeDirectory(['SECOND.WAV']);
  await assert.rejects(core.exportToDirectory(directory, [{ name: 'first.wav', blob: bytes }, { name: 'second.wav', blob: bytes }]), error => {
    assert.equal(error.writtenFiles.length, 0);
    assert.equal(error.partial, false);
    return /already contains/.test(error.message);
  });
  assert.equal(directory.attempted.length, 0);
  assert.equal(directory.files.get('SECOND.WAV'), 'existing');
});

test('directory writes exact bytes and returns successful filenames', async () => {
  const directory = fakeDirectory();
  const result = await core.exportToDirectory(directory, [{ name: 'one.wav', blob: bytes }]);
  assert.equal(result.writtenFiles.join(','), 'one.wav');
  assert.deepEqual(directory.files.get('one.wav'), Buffer.from([1, 2, 3]));
});

test('directory partial failure reports confirmed files and unwritten files', async () => {
  const directory = fakeDirectory([], 'second.wav');
  await assert.rejects(core.exportToDirectory(directory, [{ name: 'first.wav', blob: bytes }, { name: 'second.wav', blob: bytes }, { name: 'third.wav', blob: bytes }]), error => {
    assert.equal(error.partial, true);
    assert.equal(error.writtenFiles.join(','), 'first.wav');
    assert.equal(error.pendingFiles.join(','), 'second.wav,third.wav');
    assert.match(error.message, /Saved 1 of 3/);
    return true;
  });
  assert.deepEqual(directory.attempted, ['first.wav', 'second.wav']);
});

test('directory catches files appearing after the initial preflight', async () => {
  const directory = fakeDirectory();
  const originalGetHandle = directory.getFileHandle;
  let probes = 0;
  directory.getFileHandle = async function (name, options) {
    if (!options?.create && ++probes === 3) this.files.set('second.wav', 'external file');
    return originalGetHandle.call(this, name, options);
  };
  await assert.rejects(core.exportToDirectory(directory, [{ name: 'first.wav', blob: bytes }, { name: 'second.wav', blob: bytes }]), /already contains/);
  assert.equal(directory.files.get('second.wav'), 'external file');
  assert.deepEqual(directory.attempted, ['first.wav']);
});
