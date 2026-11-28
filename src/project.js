/* Portable project container and bounded session history. No network or dependencies. */
(() => {
  'use strict';

  const MAGIC = new TextEncoder().encode('SFXPLCR1');
  const HEADER_SIZE = 24;
  const MAX_MANIFEST_SIZE = 16 * 1024 * 1024;
  const record = value => value !== null && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Blob);
  const text = value => typeof value === 'string' && value.length > 0;
  function invalid(message = 'The project file is corrupted or has an unsupported structure.') { throw new Error(message); }

  function validate(state, { portable = false } = {}) {
    if (!record(state) || state.schemaVersion !== 1 || !Array.isArray(state.sounds) || !record(state.assignments) || !record(state.overrides)) invalid();
    if ((state.wiresVisible !== undefined && typeof state.wiresVisible !== 'boolean') ||
        (state.snapToGrid !== undefined && typeof state.snapToGrid !== 'boolean')) invalid();
    const soundIds = new Set();
    for (const sound of state.sounds) {
      if (!record(sound) || !text(sound.id) || soundIds.has(sound.id) || !text(sound.name) ||
          !record(sound.position) || !Number.isFinite(sound.position.x) || !Number.isFinite(sound.position.y) ||
          !Number.isFinite(sound.duration) || sound.duration < 0 || !Array.isArray(sound.peaks) ||
          sound.peaks.some(peak => !Number.isFinite(peak) || peak < 0 || peak > 1) ||
          (sound.blob != null && !(sound.blob instanceof Blob)) ||
          (sound.favorite !== undefined && typeof sound.favorite !== 'boolean')) invalid();
      if ((sound.colorIndex !== undefined && (!Number.isSafeInteger(sound.colorIndex) || sound.colorIndex < 0)) ||
          (sound.error !== undefined && typeof sound.error !== 'string') ||
          (sound.fingerprint !== undefined && typeof sound.fingerprint !== 'string') ||
          (sound.lastModified !== undefined && !Number.isFinite(sound.lastModified)) ||
          (sound.loading !== undefined && typeof sound.loading !== 'boolean') ||
          (sound.available !== undefined && typeof sound.available !== 'boolean')) invalid();
      if (portable && (!(sound.blob instanceof Blob) || sound.blob.size === 0 || sound.available === false || sound.loading)) {
        invalid(`Cannot save the project: audio data for “${sound.name}” is unavailable or still loading.`);
      }
      if (sound.size !== undefined && (!Number.isSafeInteger(sound.size) || sound.size < 0 || (portable && sound.size !== sound.blob.size))) invalid();
      soundIds.add(sound.id);
    }
    if (Object.entries(state.assignments).some(([id, soundId]) => !text(id) || !text(soundId) || (portable && !soundIds.has(soundId))) ||
        Object.entries(state.overrides).some(([id, value]) => !text(id) || typeof value !== 'string')) invalid();
    const silent = state.silentEvents ?? [];
    const known = new Set(globalThis.SFXCore.EVENTS.map(event => event.id));
    if (!Array.isArray(silent) || new Set(silent).size !== silent.length || silent.some(id => !known.has(id) || Object.hasOwn(state.assignments, id))) invalid();
    if (portable && [...Object.keys(state.assignments), ...Object.keys(state.overrides)].some(id => !known.has(id))) invalid('The project file contains unknown events.');
    return state;
  }

  function capture(state) {
    // Pending imports are transient UI. Blobs are immutable: retain references while
    // structuredClone isolates positions, peaks and future serializable settings.
    const pending = new Set(state.sounds.filter(sound => sound.loading).map(sound => sound.id));
    const sounds = state.sounds.filter(sound => !pending.has(sound.id));
    const snapshot = structuredClone({
      ...state,
      sounds: sounds.map(({ blob, ...sound }) => sound),
      assignments: Object.fromEntries(Object.entries(state.assignments).filter(([, id]) => !pending.has(id)))
    });
    snapshot.sounds.forEach((sound, index) => { sound.blob = sounds[index].blob; });
    return snapshot;
  }

  function equal(left, right) {
    if (Object.is(left, right)) return true;
    if (left instanceof Blob || right instanceof Blob || !left || !right || typeof left !== 'object' || typeof right !== 'object') return false;
    const keys = Object.keys(left);
    return keys.length === Object.keys(right).length && keys.every(key => Object.hasOwn(right, key) && equal(left[key], right[key]));
  }

  function createHistory({ limit = 50 } = {}) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw new RangeError('History must contain between 1 and 200 steps.');
    const past = [];
    const future = [];
    return {
      get canUndo() { return past.length > 0; },
      get canRedo() { return future.length > 0; },
      reset() { past.length = 0; future.length = 0; },
      record(before, after) {
        const entry = { before: capture(before), after: capture(after) };
        if (equal(entry.before, entry.after)) return false;
        past.push(entry);
        if (past.length > limit) past.shift();
        future.length = 0;
        return true;
      },
      undo() {
        if (!past.length) return null;
        const entry = past.pop();
        future.push(entry);
        return capture(entry.before);
      },
      redo() {
        if (!future.length) return null;
        const entry = future.pop();
        past.push(entry);
        return capture(entry.after);
      }
    };
  }

  async function encode(state) {
    validate(state, { portable: true });
    const workspace = capture(state);
    const blobs = workspace.sounds.map(sound => sound.blob);
    for (const sound of workspace.sounds) {
      sound.audio = { size: sound.blob.size, type: sound.blob.type, checksum: globalThis.SFXCore.crc32(new Uint8Array(await sound.blob.arrayBuffer())) };
      delete sound.blob;
    }
    const manifest = new TextEncoder().encode(JSON.stringify({ format: 'SFX Placer', version: 1, workspace }));
    if (manifest.length > MAX_MANIFEST_SIZE) invalid('Project metadata exceeds the size limit (16 MiB).');
    const header = new Uint8Array(HEADER_SIZE);
    header.set(MAGIC);
    const view = new DataView(header.buffer);
    view.setUint32(8, 1, true);
    view.setUint32(12, manifest.length, true);
    view.setUint32(16, globalThis.SFXCore.crc32(manifest), true);
    return new Blob([header, manifest, ...blobs], { type: 'application/x-sfx-placer-project' });
  }

  async function decode(blob) {
    if (!(blob instanceof Blob) || blob.size < HEADER_SIZE) invalid();
    const header = new Uint8Array(await blob.slice(0, HEADER_SIZE).arrayBuffer());
    if (!MAGIC.every((byte, index) => header[index] === byte)) invalid();
    const view = new DataView(header.buffer);
    if (view.getUint32(8, true) !== 1) invalid('The project file version is not supported.');
    const length = view.getUint32(12, true);
    if (view.getUint32(20, true) !== 0 || !length || length > MAX_MANIFEST_SIZE || HEADER_SIZE + length > blob.size) invalid();
    const bytes = new Uint8Array(await blob.slice(HEADER_SIZE, HEADER_SIZE + length).arrayBuffer());
    if (globalThis.SFXCore.crc32(bytes) !== view.getUint32(16, true)) invalid('Project metadata is corrupted.');
    let manifest;
    try { manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
    catch (cause) { throw new Error('Project metadata is corrupted.', { cause }); }
    if (!record(manifest) || manifest.format !== 'SFX Placer' || manifest.version !== 1 || !record(manifest.workspace) || !Array.isArray(manifest.workspace.sounds)) invalid();
    let offset = HEADER_SIZE + length;
    for (const sound of manifest.workspace.sounds) {
      const audio = sound?.audio;
      if (!record(sound) || Object.hasOwn(sound, 'blob') || !record(audio) || !Number.isSafeInteger(audio.size) || audio.size <= 0 ||
          typeof audio.type !== 'string' || !Number.isInteger(audio.checksum) || audio.checksum < 0 || audio.checksum > 0xffffffff ||
          !Number.isSafeInteger(offset + audio.size) || offset + audio.size > blob.size) invalid();
      sound.blob = blob.slice(offset, offset + audio.size, audio.type);
      if (globalThis.SFXCore.crc32(new Uint8Array(await sound.blob.arrayBuffer())) !== audio.checksum) invalid(`Audio data for “${sound.name}” is corrupted.`);
      offset += audio.size;
      delete sound.audio;
    }
    if (offset !== blob.size) invalid('The project file contains extra or incomplete audio data.');
    // Existing migrations preserve archived conflicts and run before known-ID checks.
    let state = validate(manifest.workspace);
    for (const migrate of [globalThis.SFXCore.migrateTabEvents, globalThis.SFXCore.migrateMenuEvents, globalThis.SFXCore.migrateButtonEvents]) state = migrate(state).state;
    validate(state, { portable: true });
    return state;
  }

  globalThis.SFXProject = Object.freeze({ validate, capture, equal, createHistory, encode, decode });
})();
