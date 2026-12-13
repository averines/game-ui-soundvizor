(function () {
  'use strict';

  const groups = [
    ['Start', [['ui_start_hover', 'Start · hover'], ['ui_start_click', 'Start · click'], ['ui_start_transition', 'Go to main menu']]],
    ['Buttons', [['ui_button_hover', 'Button · hover'], ['ui_button_click', 'Button · click'], ['ui_button_disabled_click', 'Button · disabled click'], ['ui_back_click', 'Back · click'], ['ui_close_click', 'Close · click'], ['ui_button_attention', 'Button · attention']]],
    ['Hold', [['ui_hold_start', 'Hold Start'], ['ui_hold_progress', 'Hold Progress'], ['ui_hold_complete', 'Hold Complete'], ['ui_hold_cancel', 'Hold Cancel']]],
    ['Main menu', [['ui_menu_hover', 'Menu · hover'], ['ui_menu_click', 'Menu · click']]],
    ['Navigation', [['ui_focus_move', 'Focus Move']]],
    ['Dialog', [['ui_modal_open', 'Dialog · open'], ['ui_modal_close', 'Dialog · close']]],
    ['Tabs', [['ui_tab_hover', 'Tabs · hover'], ['ui_tab_select', 'Tabs · select']]],
    ['Toggles', [
      ['ui_checkbox_on', 'Checkbox · on'], ['ui_checkbox_off', 'Checkbox · off'],
      ['ui_toggle_on', 'Switch · on'], ['ui_toggle_off', 'Switch · off'],
      ['ui_select_open', 'Dropdown · open'], ['ui_select_change', 'Dropdown · select'], ['ui_select_close', 'Dropdown · close'],
      ['ui_slider_drag_start', 'Slider · start'], ['ui_slider_change', 'Slider · change'], ['ui_slider_drag_end', 'Slider · end']
    ]],
    ['Scrolling', [['ui_scroll_step', 'Scrolling · step'], ['ui_scroll_boundary', 'Scrolling · boundary']]],
    ['Drag & Drop', [['ui_drag_start', 'Drag Start'], ['ui_drop_valid', 'Drop Valid'], ['ui_drop_invalid', 'Drop Invalid']]],
    ['Notifications', [['ui_notification_info', 'Notification · info'], ['ui_notification_success', 'Notification · success'], ['ui_notification_warning', 'Notification · warning']]]
  ];
  const EVENTS = Object.freeze(groups.flatMap(([group, definitions]) => definitions.map(([id, label]) => Object.freeze({ id, label, group }))));

  function migrateGroupedEvents(workspace, mappings, archiveKey) {
    const oldIds = mappings.flatMap(([, ids]) => ids);
    const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
    const legacy = {};
    for (const field of ['assignments', 'overrides']) {
      legacy[field] = Object.fromEntries(oldIds.filter(id => own(workspace[field], id)).map(id => [id, workspace[field][id]]));
    }
    if (!Object.keys(legacy.assignments).length && !Object.keys(legacy.overrides).length) {
      return { state: workspace, changed: false, conflict: false };
    }
    // Audio Blobs, sound IDs and card positions retain their original references.
    const state = { ...workspace, assignments: { ...workspace.assignments }, overrides: { ...workspace.overrides } };
    const archived = { assignments: {}, overrides: {} };
    let conflict = false;
    for (const field of ['assignments', 'overrides']) {
      for (const [newId, groupedIds] of mappings) {
        const groupedLegacy = Object.fromEntries(groupedIds.filter(id => own(legacy[field], id)).map(id => [id, legacy[field][id]]));
        const normalize = value => field === 'overrides' ? value.trim() : value;
        const values = [...new Set(Object.values(groupedLegacy).map(normalize).filter(value => value !== ''))];
        const hasCurrent = own(state[field], newId);
        const differsFromCurrent = hasCurrent && values.some(value => value !== normalize(state[field][newId]));
        if (values.length > 1 || differsFromCurrent) {
          conflict = true;
          Object.assign(archived[field], groupedLegacy);
        } else if (!hasCurrent && values.length === 1) {
          state[field][newId] = values[0];
        }
      }
      for (const id of oldIds) delete state[field][id];
    }
    if (conflict) {
      const previous = workspace[archiveKey];
      const previousRecord = previous && typeof previous === 'object' && !Array.isArray(previous) ? previous : {};
      const previousAssignments = previousRecord.assignments || {};
      const previousOverrides = previousRecord.overrides || {};
      const archiveCollision = ['assignments', 'overrides'].some(field => Object.entries(archived[field]).some(([id, value]) => own(previousRecord[field] || {}, id) && previousRecord[field][id] !== value));
      const archive = {
        ...previousRecord,
        assignments: { ...previousAssignments, ...archived.assignments },
        overrides: { ...previousOverrides, ...archived.overrides }
      };
      // A later migration must not overwrite an earlier archived version of the same event.
      if (archiveCollision || (previous != null && previous !== previousRecord)) {
        archive.history = [...(Array.isArray(previousRecord.history) ? previousRecord.history : []), previous];
      }
      state[archiveKey] = archive;
    }
    return { state, changed: true, conflict };
  }

  function migrateTabEvents(workspace) {
    return migrateGroupedEvents(workspace, [['ui_tab_select', ['ui_tab_general_select', 'ui_tab_audio_select', 'ui_tab_controls_select']]], 'legacyTabEvents');
  }

  function migrateMenuEvents(workspace) {
    return migrateGroupedEvents(workspace, [
      ['ui_menu_hover', ['ui_menu_play_hover', 'ui_menu_settings_hover', 'ui_menu_exit_hover']],
      ['ui_menu_click', ['ui_menu_play_click', 'ui_menu_settings_click', 'ui_menu_exit_click']]
    ], 'legacyMenuEvents');
  }

  function migrateButtonEvents(workspace) {
    const aliases = { ui_action_confirm: 'ui_button_click', ui_action_cancel: 'ui_back_click', ui_action_error: 'ui_button_disabled_click' };
    const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
    if (!['assignments', 'overrides'].some(field => Object.keys(aliases).some(id => own(workspace[field], id)))) {
      return { state: workspace, changed: false, conflict: false };
    }
    const state = { ...workspace, assignments: { ...workspace.assignments }, overrides: { ...workspace.overrides } };
    const archived = { assignments: {}, overrides: {} };
    let conflict = false;
    for (const field of ['assignments', 'overrides']) {
      for (const [oldId, newId] of Object.entries(aliases)) {
        if (!own(state[field], oldId)) continue;
        const value = state[field][oldId];
        if (!own(state[field], newId)) state[field][newId] = value;
        else if (state[field][newId] !== value) {
          archived[field][oldId] = value;
          conflict = true;
        }
        delete state[field][oldId];
      }
    }
    if (conflict) {
      const previous = workspace.legacyButtonEvents;
      const previousRecord = previous && typeof previous === 'object' && !Array.isArray(previous) ? previous : {};
      const archiveCollision = ['assignments', 'overrides'].some(field => Object.entries(archived[field]).some(([id, value]) => own(previousRecord[field] || {}, id) && previousRecord[field][id] !== value));
      const archive = {
        ...previousRecord,
        assignments: { ...previousRecord.assignments, ...archived.assignments },
        overrides: { ...previousRecord.overrides, ...archived.overrides }
      };
      if (archiveCollision || (previous != null && previous !== previousRecord)) {
        archive.history = [...(Array.isArray(previousRecord.history) ? previousRecord.history : []), previous];
      }
      state.legacyButtonEvents = archive;
    }
    return { state, changed: true, conflict };
  }

  function validateExportName(base, extension = '') {
    if (typeof base !== 'string' || !base) return 'Enter a filename.';
    if (typeof extension !== 'string') return 'Invalid file extension.';
    const name = base + extension;
    if (/[<>:"/\\|?*\u0000-\u001f\u007f]/.test(name)) return 'The filename contains invalid Windows characters or a path.';
    if (/[. ]$/.test(base) || /[. ]$/.test(name)) return 'The filename must not end with a period or space.';
    if (base === '.' || base === '..') return 'Use a filename, not a path.';
    if (/^(con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])(?:[ .]|$)/i.test(name)) return 'This is a reserved Windows device name.';
    if (name.length > 255) return 'The filename including its extension exceeds 255 characters.';
    return '';
  }

  function extensionOf(name) {
    const match = /\.[^.\\/]+$/.exec(name || '');
    return match ? match[0] : '';
  }

  function getExportRows(sounds, assignments = {}, overrides = {}, silentEvents = []) {
    const byId = new Map(sounds.map(sound => [sound.id, sound]));
    const silent = new Set(silentEvents);
    const rows = EVENTS.map(event => {
      if (silent.has(event.id)) return { eventId: event.id, label: event.label, sourceName: '', override: '', outputName: '', status: 'silent', error: '', soundId: '' };
      const soundId = assignments[event.id] || '';
      const sound = byId.get(soundId);
      const override = String(overrides[event.id] || '').trim();
      const row = { eventId: event.id, label: event.label, sourceName: sound?.name || '', override, outputName: '', status: 'unassigned', error: '', soundId };
      if (!soundId) return row;
      row.outputName = (override || event.id) + extensionOf(sound?.name);
      if (!sound || !sound.blob || sound.available === false) {
        row.status = 'missing';
        row.error = 'The source audio file is unavailable.';
        return row;
      }
      row.error = validateExportName(override || event.id, extensionOf(sound.name));
      row.status = row.error ? 'invalid' : 'ready';
      return row;
    });
    const names = new Map();
    for (const row of rows) {
      if (!row.soundId || !row.outputName) continue;
      const key = row.outputName.toLowerCase();
      const prior = names.get(key);
      if (prior) {
        for (const collision of [prior, row]) {
          if (collision.status !== 'missing') collision.status = 'invalid';
          collision.error = 'The output filename matches another event (case-insensitive).';
        }
      } else names.set(key, row);
    }
    return rows;
  }

  function csvCell(value) {
    let text = String(value ?? '');
    // Spreadsheet programs can treat leading whitespace followed by =,+,-,@ as a formula.
    if (/^[\s\uFEFF]*[=+\-@]/.test(text) || /^[\t\r\n]/.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  }

  function toCsv(rows) {
    const header = ['event_id', 'event_label', 'source_file', 'export_name_override', 'output_file', 'status'];
    const values = rows.map(row => [row.eventId, row.label, row.sourceName, row.override, row.outputName, row.status]);
    return '\uFEFF' + [header, ...values].map(row => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
  }

  const crcTable = Uint32Array.from({ length: 256 }, (_, number) => {
    let value = number;
    for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    return value >>> 0;
  });
  function crc32(bytes) {
    let crc = 0xffffffff;
    for (const byte of bytes) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  }

  function checkEntries(entries, { directories = false } = {}) {
    if (!entries.length) throw new Error('No assigned sounds to export.');
    const names = new Set();
    for (const entry of entries) {
      const segments = directories ? entry.name.split('/') : [entry.name];
      const error = segments.map(segment => validateExportName(segment)).find(Boolean);
      if (error) throw new Error(`${entry.name}: ${error}`);
      const key = entry.name.toLowerCase();
      if (names.has(key)) throw new Error(`Duplicate filename: ${entry.name}`);
      names.add(key);
      if (!entry.blob || typeof entry.blob.arrayBuffer !== 'function') throw new Error(`Source unavailable: ${entry.name}`);
    }
  }

  async function makeZip(entries, options) {
    checkEntries(entries, options);
    if (entries.length > 65535) throw new Error('Too many files for ZIP.');
    const encoder = new TextEncoder();
    const parts = [];
    const directory = [];
    let offset = 0;
    let directorySize = 0;
    for (const entry of entries) {
      const name = encoder.encode(entry.name);
      const size = entry.blob.size;
      if (name.length > 65535 || size > 0xffffffff || offset + 30 + name.length + size > 0xffffffff) throw new Error('The archive is too large for ZIP without ZIP64.');
      const checksum = crc32(new Uint8Array(await entry.blob.arrayBuffer()));
      const local = new Uint8Array(30 + name.length);
      const view = new DataView(local.buffer);
      view.setUint32(0, 0x04034b50, true);
      view.setUint16(4, 20, true);
      view.setUint16(6, 0x0800, true); // UTF-8, STORE, no data descriptor.
      view.setUint16(12, 33, true); // 1980-01-01.
      view.setUint32(14, checksum, true);
      view.setUint32(18, size, true);
      view.setUint32(22, size, true);
      view.setUint16(26, name.length, true);
      local.set(name, 30);
      parts.push(local, entry.blob);

      const central = new Uint8Array(46 + name.length);
      const index = new DataView(central.buffer);
      index.setUint32(0, 0x02014b50, true);
      index.setUint16(4, 20, true);
      index.setUint16(6, 20, true);
      index.setUint16(8, 0x0800, true);
      index.setUint16(14, 33, true);
      index.setUint32(16, checksum, true);
      index.setUint32(20, size, true);
      index.setUint32(24, size, true);
      index.setUint16(28, name.length, true);
      index.setUint32(42, offset, true);
      central.set(name, 46);
      directory.push(central);
      directorySize += central.length;
      offset += local.length + size;
    }
    if (offset + directorySize > 0xffffffff) throw new Error('The archive is too large for ZIP without ZIP64.');
    const end = new Uint8Array(22);
    const view = new DataView(end.buffer);
    view.setUint32(0, 0x06054b50, true);
    view.setUint16(8, entries.length, true);
    view.setUint16(10, entries.length, true);
    view.setUint32(12, directorySize, true);
    view.setUint32(16, offset, true);
    return new Blob([...parts, ...directory, end], { type: 'application/zip' });
  }

  async function makeBundle(workspace) {
    // Capture all mutable mapping and naming data before awaiting any audio reads.
    const sounds = workspace.sounds.map(sound => ({ ...sound }));
    const rows = getExportRows(sounds, { ...workspace.assignments }, { ...workspace.overrides }, [...(workspace.silentEvents || [])]);
    const problem = rows.find(row => row.status === 'invalid' || row.status === 'missing');
    if (problem) throw new Error(`${problem.label}: ${problem.error}`);
    const byId = new Map(sounds.map(sound => [sound.id, sound]));
    const manifest = {
      schemaVersion: 1,
      events: rows.map(row => ({ eventId: row.eventId, status: row.status, file: row.status === 'ready' ? `audio/${row.outputName}` : null }))
    };
    const entries = [
      { name: 'assignments.csv', blob: new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8' }) },
      { name: 'manifest.json', blob: new Blob([JSON.stringify(manifest, null, 2) + '\n'], { type: 'application/json' }) },
      ...rows.filter(row => row.status === 'ready').map(row => ({ name: `audio/${row.outputName}`, blob: byId.get(row.soundId).blob }))
    ];
    return makeZip(entries, { directories: true });
  }

  async function exportToDirectory(directory, entries) {
    const writtenFiles = [];
    let attemptedName = '';
    async function requireAbsent(name) {
      try {
        await directory.getFileHandle(name);
      } catch (error) {
        if (error.name === 'NotFoundError') return;
        throw error;
      }
      throw new Error(`The folder already contains “${name}”. Choose another folder.`);
    }
    try {
      checkEntries(entries);
      // Enumerating also catches case collisions in case-sensitive filesystem test doubles.
      const existing = new Set();
      if (typeof directory.keys === 'function') {
        for await (const name of directory.keys()) existing.add(name.toLowerCase());
      }
      for (const entry of entries) {
        if (existing.has(entry.name.toLowerCase())) throw new Error(`The folder already contains “${entry.name}”. Choose another folder.`);
        await requireAbsent(entry.name);
      }
      for (const entry of entries) {
        // Catch files created after the preflight, including while earlier files were written.
        // This API has no atomic create-if-absent operation; external filesystem races remain possible.
        await requireAbsent(entry.name);
        attemptedName = entry.name;
        const handle = await directory.getFileHandle(entry.name, { create: true });
        const writer = await handle.createWritable();
        try {
          await writer.write(entry.blob);
          await writer.close();
        } catch (error) {
          try { await writer.abort(); } catch { /* Preserve the original failure. */ }
          throw error;
        }
        writtenFiles.push(entry.name);
        attemptedName = '';
      }
      return { writtenFiles };
    } catch (cause) {
      const pendingFiles = entries.filter(entry => !writtenFiles.includes(entry.name)).map(entry => entry.name);
      const error = new Error(`Saved ${writtenFiles.length} of ${entries.length}. ${cause.message}${attemptedName ? ` The file “${attemptedName}” may be empty or incomplete.` : ''}`);
      error.cause = cause;
      error.writtenFiles = writtenFiles;
      error.pendingFiles = pendingFiles;
      error.partial = writtenFiles.length > 0 || !!attemptedName;
      throw error;
    }
  }

  globalThis.SFXCore = Object.freeze({ EVENTS, migrateTabEvents, migrateMenuEvents, migrateButtonEvents, getExportRows, validateExportName, toCsv, crc32, makeZip, makeBundle, exportToDirectory });
})();
