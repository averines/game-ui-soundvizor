/* Local audio and durable workspace storage. No network or autoplay on restore. */
(() => {
  'use strict';

  function validateState(state) {
    const record = value => value !== null && typeof value === 'object' &&
      (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
    const validString = value => typeof value === 'string' && value.length > 0;
    const invalid = () => { throw new Error('The saved project is corrupted or has an unsupported structure. Your data has not been overwritten.'); };
    if (!record(state) || state.schemaVersion !== 1 || !Array.isArray(state.sounds) ||
        !record(state.assignments) || !record(state.overrides)) invalid();
    if ((state.wiresVisible !== undefined && typeof state.wiresVisible !== 'boolean') ||
        (state.snapToGrid !== undefined && typeof state.snapToGrid !== 'boolean')) invalid();
    const ids = new Set();
    for (const sound of state.sounds) {
      if (!record(sound) || !validString(sound.id) || ids.has(sound.id) || !validString(sound.name) ||
          !record(sound.position) || !Number.isFinite(sound.position.x) || !Number.isFinite(sound.position.y) ||
          !Number.isFinite(sound.duration) || sound.duration < 0 || !Array.isArray(sound.peaks) ||
          sound.peaks.some(value => !Number.isFinite(value) || value < 0 || value > 1) ||
          (sound.blob != null && !(sound.blob instanceof Blob))) invalid();
      if ((sound.colorIndex !== undefined && (!Number.isSafeInteger(sound.colorIndex) || sound.colorIndex < 0)) ||
          (sound.error !== undefined && typeof sound.error !== 'string') ||
          (sound.fingerprint !== undefined && typeof sound.fingerprint !== 'string') ||
          (sound.lastModified !== undefined && !Number.isFinite(sound.lastModified)) ||
          (sound.loading !== undefined && typeof sound.loading !== 'boolean') ||
          (sound.available !== undefined && typeof sound.available !== 'boolean')) invalid();
      ids.add(sound.id);
    }
    if (Object.entries(state.assignments).some(([key, value]) => !validString(key) || !validString(value)) ||
        Object.entries(state.overrides).some(([key, value]) => !validString(key) || typeof value !== 'string')) invalid();
    if (state.silentEvents !== undefined && (!Array.isArray(state.silentEvents) ||
        state.silentEvents.some(id => !validString(id) || !globalThis.SFXCore?.EVENTS.some(event => event.id === id) || Object.hasOwn(state.assignments, id)) ||
        new Set(state.silentEvents).size !== state.silentEvents.length)) invalid();
    if (state.sounds.some(sound => sound.favorite !== undefined && typeof sound.favorite !== 'boolean')) invalid();
    return state;
  }

  function createStore() {
    let connection;
    let openPromise;
    function open() {
      if (connection) return Promise.resolve(connection);
      if (openPromise) return openPromise;
      openPromise = new Promise((resolve, reject) => {
        if (!globalThis.indexedDB) {
          reject(new Error('IndexedDB storage is unavailable in this browser.'));
          return;
        }
        const request = indexedDB.open('sfx-placer', 1);
        let settled = false;
        request.onupgradeneeded = () => request.result.createObjectStore('workspace');
        request.onerror = () => reject(request.error || new Error('Could not open storage.'));
        request.onblocked = () => {
          settled = true;
          reject(new Error('Storage is blocked by another tab. Close the other app windows.'));
        };
        request.onsuccess = () => {
          if (settled) { request.result.close(); return; }
          connection = request.result;
          connection.onversionchange = () => { connection.close(); connection = null; openPromise = null; };
          resolve(connection);
        };
      }).catch(error => { openPromise = null; throw error; });
      return openPromise;
    }

    return {
      async load() {
        const db = await open();
        return new Promise((resolve, reject) => {
          const transaction = db.transaction('workspace', 'readonly');
          const request = transaction.objectStore('workspace').get('current');
          transaction.onabort = () => reject(transaction.error || new Error('Could not read the saved project.'));
          transaction.onerror = () => reject(transaction.error || request.error);
          transaction.oncomplete = () => {
            try { resolve(request.result === undefined ? null : validateState(request.result)); }
            catch (error) { reject(error); }
          };
        });
      },
      async save(state) {
        validateState(state);
        // Clone before awaiting the database, so a queued save has its own snapshot.
        const snapshot = structuredClone(state);
        const db = await open();
        return new Promise((resolve, reject) => {
          const transaction = db.transaction('workspace', 'readwrite');
          transaction.onabort = () => reject(transaction.error || new Error('Could not save the project.'));
          transaction.onerror = () => reject(transaction.error || new Error('Storage error. Check available disk space.'));
          transaction.oncomplete = () => resolve();
          try { transaction.objectStore('workspace').put(snapshot, 'current'); }
          catch (error) { transaction.abort(); reject(error); }
        });
      }
    };
  }

  function createPlayer() {
    let context;
    let master;
    let volume = 1;
    let muted = false;
    let epoch = 0;
    let previewKey = null;
    const active = new Map();
    const generations = new Map();
    const buffers = new Map();

    function audioContext() {
      if (!context) {
        const Context = globalThis.AudioContext || globalThis.webkitAudioContext;
        if (!Context) throw new Error('This browser does not support Web Audio.');
        context = new Context();
        master = context.createGain();
        master.gain.value = volume;
        master.connect(context.destination);
      }
      return context;
    }

    async function decodeBuffer(blob) {
      if (!(blob instanceof Blob) || blob.size === 0) throw new Error('The audio file is empty or unavailable.');
      const buffer = await audioContext().decodeAudioData(await blob.arrayBuffer());
      if (!Number.isFinite(buffer.duration) || buffer.duration <= 0 || buffer.length === 0) {
        throw new Error('Could not determine the audio duration.');
      }
      return buffer;
    }

    function halt(key) {
      generations.set(key, (generations.get(key) || 0) + 1);
      const source = active.get(key);
      if (source) {
        active.delete(key);
        source.onended = null;
        try { source.stop(); } catch { /* The node can have already ended. */ }
        source.disconnect();
      }
      if (previewKey === key) previewKey = null;
    }

    function stopAll() {
      epoch += 1;
      for (const key of [...active.keys()]) halt(key);
      // Pending decodes have no source yet; epoch invalidates their eventual starts.
      previewKey = null;
    }

    return {
      async decode(blob) {
        const buffer = await decodeBuffer(blob);
        const peaks = Array.from({ length: 72 }, () => 0);
        for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
          const samples = buffer.getChannelData(channel);
          for (let index = 0; index < samples.length; index += 1) {
            const bucket = Math.min(71, Math.floor(index * 72 / samples.length));
            peaks[bucket] = Math.max(peaks[bucket], Math.min(1, Math.abs(samples[index])));
          }
        }
        return { duration: buffer.duration, peaks };
      },
      async play(id, blob, { preview = false } = {}) {
        if (muted) return;
        const key = `${preview ? 'preview' : 'event'}:${id}`;
        if (preview && previewKey !== null) halt(previewKey);
        halt(key);
        if (preview) previewKey = key;
        const generation = generations.get(key);
        const startEpoch = epoch;
        const ctx = audioContext();
        // Resume immediately within the caller's user action, before async decode.
        const resumed = ctx.state === 'running' ? Promise.resolve() : ctx.resume();
        let entry = buffers.get(id);
        if (!entry || entry.blob !== blob) {
          entry = { blob, promise: decodeBuffer(blob) };
          buffers.set(id, entry);
          entry.promise.catch(() => { if (buffers.get(id) === entry) buffers.delete(id); });
        }
        const [, buffer] = await Promise.all([resumed, entry.promise]);
        if (muted || epoch !== startEpoch || generations.get(key) !== generation) return;
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.connect(master);
        active.set(key, source);
        source.onended = () => {
          source.disconnect();
          if (active.get(key) === source) active.delete(key);
          if (previewKey === key) previewKey = null;
        };
        try { source.start(); }
        catch (error) { halt(key); throw error; }
        return true;
      },
      stop(id) { halt(`event:${id}`); halt(`preview:${id}`); },
      stopAll,
      setMuted(value) { muted = Boolean(value); if (muted) stopAll(); },
      setVolume(value) {
        if (!Number.isFinite(value) || value < 0 || value > 1) throw new RangeError('Volume must be between 0 and 1.');
        volume = value;
        if (master) master.gain.setTargetAtTime(value, context.currentTime, 0.01);
      },
      reset() { stopAll(); buffers.clear(); generations.clear(); },
      forget(id) { halt(`event:${id}`); halt(`preview:${id}`); buffers.delete(id); }
    };
  }

  globalThis.SFXMedia = Object.freeze({ createStore, createPlayer });
})();
