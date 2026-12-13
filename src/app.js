(() => {
  'use strict';
  const core = globalThis.SFXCore;
  const player = SFXMedia.createPlayer();
  const store = SFXMedia.createStore();
  const $ = selector => document.querySelector(selector);
  // Keep the downloaded HTML self-contained, like ixpix. Hosted icons use
  // document-relative paths so repository Pages and itch.io subpaths both work.
  if (location.protocol === 'https:' || location.protocol === 'http:') {
    const manifest = document.createElement('link');
    manifest.rel = 'manifest'; manifest.href = './manifest.webmanifest';
    const touchIcon = document.createElement('link');
    touchIcon.rel = 'apple-touch-icon'; touchIcon.sizes = '180x180'; touchIcon.href = './media/icons/apple-touch-icon.png';
    document.head.append(manifest, touchIcon);
  }
  const canExportFolder = 'showDirectoryPicker' in window && window.top === window.self;
  const canvas = $('#sound-canvas');
  const viewport = $('#sound-viewport');
  const projectSaveButton = $('#save-project');
  const wireToggle = $('#wire-toggle');
  const snapToggle = $('#snap-toggle');
  const gridStyle = getComputedStyle(canvas);
  const soundGrid = {
    x: parseFloat(gridStyle.getPropertyValue('--sound-grid-x')),
    y: parseFloat(gridStyle.getPropertyValue('--sound-grid-y')),
    origin: parseFloat(gridStyle.getPropertyValue('--sound-grid-origin'))
  };
  const palette = [
    { accent: '#77c2ce', wire: '#26393e' },
    { accent: '#b19dd9', wire: '#352f41' },
    { accent: '#daad85', wire: '#3f342b' },
    { accent: '#d69cbc', wire: '#3e2f39' },
    { accent: '#8dc5a9', wire: '#2b3a34' },
    { accent: '#d5bf7e', wire: '#3e3829' }
  ];
  for (const target of document.querySelectorAll('[data-icon]')) target.replaceChildren(SFXIcons.create(target.dataset.icon));
  let state = { schemaVersion: 1, sounds: [], assignments: {}, overrides: {}, silentEvents: [], wiresVisible: true, snapToGrid: true };
  const history = SFXProject.createHistory({ limit: 50 });
  let historyState;
  let projectBaseline;
  let projectBusy = false;
  let pendingProject = null;
  let audition = null;
  let searchQuery = '';
  let soundFilter = $('#sound-filter :checked').value;
  let ready = false;
  let canSave = false;
  let saving = false;
  let revision = 0;
  let savedRevision = 0;
  let selectedSounds = new Set();
  let wireSound = '';
  let wireOriginEvent = '';
  let suppressWireClick = false;
  let wirePoint = null;
  let wireTarget = null;
  let assignmentContext = null;
  let lastPointerPoint = null;
  let menuHoverBlockedAt = null;
  let contextOpener = null;
  let dismissContextClick = false;
  let gesture = null;
  let spacePan = false;
  let suppressPanClick = false;
  let suppressPanContext = false;
  let technicalPointer = null;
  let layoutEditing = false;
  let activeView = 'stand';
  const viewNames = { stand: 'Playground', game: 'Game', export: 'Export' };
  let muted = false;
  let previewSound = '';
  let previewGeneration = 0;
  let previewTimer;
  let toastTimer;
  let wireFrame;
  let relinkId = '';
  let deletingIds = [];
  let clearingAll = false;
  let importing = false;
  const firedTimers = new Map();
  const endpointPreference = new Map();
  const cardElements = new Map();
  const cardSizes = new WeakMap();
  const slotElements = new Map();
  const exportElements = new Map();
  const selectionBox = element('div', 'selection-box');
  selectionBox.hidden = true;
  canvas.append(selectionBox);

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function notify(message, error = false, duration = 5000) {
    const toast = $('#toast');
    clearTimeout(toastTimer);
    toast.textContent = message;
    toast.classList.toggle('is-error', error);
    toast.hidden = false;
    toastTimer = setTimeout(() => { toast.hidden = true; }, duration);
  }
  function setSaveState(value) { document.body.dataset.saveState = value; }
  function updateProjectSave(snapshot) {
    const dirty = !SFXProject.equal(projectBaseline, snapshot);
    projectSaveButton.classList.toggle('button--primary', dirty);
    projectSaveButton.classList.toggle('button--outline', !dirty);
    projectSaveButton.title = dirty ? 'Save project (Ctrl+S) · Unsaved changes' : 'Save project (Ctrl+S)';
  }
  function changed({ record = true } = {}) {
    if (!ready) return;
    const snapshot = SFXProject.capture(state);
    if (record && !state.sounds.some(sound => sound.loading)) {
      if (historyState) history.record(historyState, snapshot);
      historyState = snapshot;
    }
    updateProjectSave(snapshot);
    updateHistoryTools();
    if (!canSave) {
      setSaveState('unavailable');
      return;
    }
    revision += 1;
    setSaveState('saving');
    void persist();
  }
  async function persist() {
    if (saving) return;
    saving = true;
    try {
      while (savedRevision < revision) {
        const currentRevision = revision;
        await store.save(state);
        savedRevision = currentRevision;
      }
      setSaveState('saved');
    } catch (error) {
      setSaveState('error');
      notify(error.message, true, 9000);
    } finally { saving = false; }
  }
  function soundById(id) { return state.sounds.find(sound => sound.id === id); }
  function workspaceBusy() { return !ready || importing || projectBusy || state.sounds.some(sound => sound.loading); }
  function updateHistoryTools() {
    const workspaceLocked = workspaceBusy();
    const busy = workspaceLocked || !!gesture;
    $('#undo').disabled = busy || !history.canUndo;
    $('#redo').disabled = busy || !history.canRedo;
    projectSaveButton.disabled = busy;
    $('#open-project').disabled = busy;
    wireToggle.disabled = workspaceLocked;
    snapToggle.disabled = workspaceLocked;
    updateEventTools();
  }
  function updateEventTools() {
    const busy = workspaceBusy();
    const hasCandidates = candidates().length > 0;
    for (const [eventId, row] of slotElements) {
      const silent = state.silentEvents.includes(eventId);
      row.querySelector('.event-slot__audition').disabled = busy || silent || !hasCandidates;
      row.querySelector('.event-slot__silence').disabled = busy;
      const clear = row.querySelector('.event-slot__clear');
      clear.hidden = false;
      clear.disabled = busy || (!state.assignments[eventId] && !silent);
      clear.title = silent ? 'Allow sound assignment' : 'Disconnect';
    }
  }
  function matchesSound(sound) {
    return sound.name.toLocaleLowerCase().includes(searchQuery) &&
      (soundFilter !== 'favorites' || sound.favorite === true) &&
      (soundFilter !== 'unused' || !Object.values(state.assignments).includes(sound.id));
  }
  function updateFilters() {
    for (const sound of state.sounds) {
      const card = cardElements.get(sound.id);
      const matches = matchesSound(sound);
      card?.classList.toggle('is-filtered-out', !matches);
      card?.classList.toggle('is-search-match', matches && searchQuery !== '');
    }
    updateEventTools(); refreshAudition();
    scheduleWires();
  }
  $('#sound-search').addEventListener('input', event => {
    searchQuery = event.target.value.trim().toLocaleLowerCase(); updateFilters();
  });
  $('#sound-filter').addEventListener('change', event => { soundFilter = event.target.value; updateFilters(); });

  function restoreWorkspace(snapshot) {
    SFXProject.validate(snapshot);
    cancelAudition();
    if (gesture) finishGesture({ pointerId: gesture.pointerId }, true);
    stopPreview(); player.reset(); cancelWire(); closeAssignmentMenu(); hideCardInfo();
    for (const timer of firedTimers.values()) clearTimeout(timer);
    firedTimers.clear();
    document.querySelectorAll('.is-fired').forEach(node => node.classList.remove('is-fired'));
    for (const card of cardElements.values()) card.remove();
    cardElements.clear(); endpointPreference.clear();
    state = SFXProject.capture(snapshot);
    state.silentEvents ??= [];
    updateWorkspaceSettings();
    selectedSounds = new Set();
    relinkId = ''; deletingIds = []; clearingAll = false; technicalPointer = null;
    for (const sound of state.sounds) renderCard(sound);
    viewport.scrollTo(0, 0);
    updateAssignments(); updateCanvasSize(); updateExport();
  }
  function stepHistory(direction) {
    if (workspaceBusy() || gesture || wireSound || assignmentContext || document.querySelector('dialog[open]')) return;
    const snapshot = history[direction]();
    if (!snapshot) return;
    restoreWorkspace(snapshot);
    historyState = SFXProject.capture(state);
    changed();
  }
  $('#undo').addEventListener('click', () => stepHistory('undo'));
  $('#redo').addEventListener('click', () => stepHistory('redo'));
  document.addEventListener('keydown', event => {
    if (event.defaultPrevented || !(event.ctrlKey || event.metaKey) || event.altKey || event.key.toLowerCase() !== 'z') return;
    if (event.target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return;
    event.preventDefault(); stepHistory(event.shiftKey ? 'redo' : 'undo');
  });

  function candidates() { return state.sounds.filter(sound => matchesSound(sound) && sound.blob && sound.available !== false && !sound.loading); }
  function startAudition(eventId) {
    if (workspaceBusy() || state.silentEvents.includes(eventId) || !candidates().length) return;
    cancelAudition(); cancelWire(); closeAssignmentMenu();
    const list = candidates();
    const current = list.find(sound => sound.id === state.assignments[eventId]) || list[0];
    audition = { eventId, soundId: current?.id || '' };
    refreshAudition();
    $('#audition-next').focus({ preventScroll: true });
  }
  function refreshAudition() {
    $('#audition-panel').hidden = !audition;
    document.body.classList.toggle('is-auditioning', !!audition);
    for (const [eventId, row] of slotElements) row.classList.toggle('is-auditioning', audition?.eventId === eventId);
    for (const [id, card] of cardElements) card.classList.toggle('is-candidate', audition?.soundId === id);
    if (!audition) return;
    const list = candidates();
    if (!list.some(sound => sound.id === audition.soundId)) {
      player.stop(audition.eventId);
      audition.soundId = list[0]?.id || '';
      for (const [id, card] of cardElements) card.classList.toggle('is-candidate', audition.soundId === id);
    }
    const sound = soundById(audition.soundId);
    $('#audition-name').textContent = core.EVENTS.find(event => event.id === audition.eventId).label;
    $('#audition-source').textContent = sound ? `Candidate: ${sound.name}` : 'No candidates available. Change the search or filter.';
    const assigned = soundById(state.assignments[audition.eventId]);
    $('#audition-current').textContent = `Saved: ${assigned?.name || (state.silentEvents.includes(audition.eventId) ? 'Keep silent' : 'Unassigned')}`;
    for (const id of ['audition-name', 'audition-source', 'audition-current']) $(`#${id}`).title = $(`#${id}`).textContent;
    $('#audition-prev').disabled = $('#audition-next').disabled = list.length < 2;
    $('#audition-apply').disabled = !sound;
  }
  function moveCandidate(offset) {
    if (!audition) return;
    const list = candidates();
    if (!list.length) return;
    player.stop(audition.eventId);
    const index = list.findIndex(sound => sound.id === audition.soundId);
    audition.soundId = list[(index + offset + list.length) % list.length].id;
    refreshAudition();
  }
  function cancelAudition() {
    if (!audition) return;
    player.stop(audition.eventId); audition = null; refreshAudition();
  }
  $('#audition-prev').addEventListener('click', () => moveCandidate(-1));
  $('#audition-next').addEventListener('click', () => moveCandidate(1));
  $('#audition-cancel').addEventListener('click', cancelAudition);
  $('#audition-apply').addEventListener('click', () => {
    if (!audition || workspaceBusy() || !candidates().some(sound => sound.id === audition.soundId)) return;
    const { eventId, soundId } = audition;
    cancelAudition(); assign(eventId, soundId, slotElements.get(eventId));
  });
  document.addEventListener('keydown', event => {
    if (audition && activeView === 'stand' && ['ArrowLeft', 'ArrowRight'].includes(event.key)) {
      if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || workspaceBusy() || wireSound || gesture || assignmentContext) return;
      if (event.target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="tablist"], [role="listbox"], [role="menu"], [role="menubar"], [role="slider"], [role="spinbutton"], [role="radiogroup"], .sound-card__header')) return;
      if (document.querySelector('dialog[open]') && !event.target.closest('#game-host .game-dialog')) return;
      event.preventDefault();
      moveCandidate(event.key === 'ArrowLeft' ? -1 : 1);
      return;
    }
    if (event.key === 'Escape' && !event.defaultPrevented && audition && !document.querySelector('dialog[open]') && !wireSound && !gesture) {
      event.preventDefault(); cancelAudition();
    }
  });
  function cardSize(card) {
    if (!card) return { width: 226, height: 100 };
    if (cardSizes.has(card)) return cardSizes.get(card);
    let width = card.offsetWidth, height = card.offsetHeight;
    if (!width || !height) {
      // Hidden views have no layout boxes. Measure the same card outside them.
      const measure = card.cloneNode(true);
      measure.removeAttribute('data-sound-id');
      measure.inert = true;
      measure.setAttribute('aria-hidden', 'true');
      Object.assign(measure.style, { position: 'fixed', left: '-10000px', top: '0', visibility: 'hidden' });
      document.body.append(measure);
      width = measure.offsetWidth; height = measure.offsetHeight;
      measure.remove();
    }
    const size = { width, height };
    cardSizes.set(card, size);
    return size;
  }
  function updateClearButton() {
    $('#clear-sounds').disabled = !ready || importing || state.sounds.length === 0 || state.sounds.some(sound => sound.loading);
    $('#empty-add').disabled = workspaceBusy();
    $('#try-sample').disabled = workspaceBusy() || state.sounds.length > 0;
    updateSelectionTools();
    updateHistoryTools();
  }
  function updateSelectionTools() {
    const selected = state.sounds.filter(sound => selectedSounds.has(sound.id));
    const busy = !ready || importing || selected.some(sound => sound.loading);
    $('#delete-selected').disabled = busy || selected.length === 0;
    $('#unlink-selected').disabled = workspaceBusy() || !Object.values(state.assignments).some(id => selectedSounds.has(id));
    for (const button of document.querySelectorAll('[data-align]')) button.disabled = busy || selected.length < 2;
  }
  function soundColor(sound, tone = 'accent') { return palette[Math.max(0, Number(sound?.colorIndex) || 0) % palette.length][tone]; }
  function setSelection(ids) {
    selectedSounds = new Set(Array.from(ids).filter(id => soundById(id)));
    for (const [soundId, card] of cardElements) card.classList.toggle('is-selected', selectedSounds.has(soundId));
    for (const [eventId, slot] of slotElements) slot.classList.toggle('is-selected', selectedSounds.has(state.assignments[eventId]));
    updateSelectionTools();
    scheduleWires();
  }
  function selectSound(id) { setSelection(id ? [id] : []); }
  function toggleEventSilence(eventId) {
    if (workspaceBusy()) return;
    cancelAudition(); cancelWire(); player.stop(eventId);
    delete state.assignments[eventId];
    endpointPreference.delete(eventId);
    state.silentEvents = state.silentEvents.includes(eventId)
      ? state.silentEvents.filter(id => id !== eventId) : [...state.silentEvents, eventId];
    updateAssignments(); changed();
  }
  function renderSlots() {
    const list = $('#slot-list');
    let group = '';
    for (const event of core.EVENTS) {
      if (event.group !== group) {
        group = event.group;
        list.append(element('h3', 'slot-group-title', group));
      }
      const row = element('div', 'event-slot');
      row.dataset.event = event.id;
      const port = element('button', 'port port--input');
      port.type = 'button';
      port.dataset.event = event.id;
      port.setAttribute('aria-label', `Assign: ${event.label}`);
      port.title = event.id;
      const text = element('div', 'event-slot__text');
      text.append(element('span', 'event-slot__label', event.label), element('span', 'event-slot__file', 'Unassigned'));
      const clear = element('button', 'event-slot__clear');
      clear.append(SFXIcons.create('close'));
      clear.type = 'button';
      clear.setAttribute('aria-label', `Disconnect: ${event.label}`);
      clear.title = 'Disconnect';
      clear.disabled = true;
      clear.addEventListener('click', () => {
        if (workspaceBusy()) return;
        cancelAudition(); cancelWire();
        player.stop(event.id);
        delete state.assignments[event.id];
        state.silentEvents = state.silentEvents.filter(id => id !== event.id);
        updateAssignments();
        changed();
      });
      const auditionButton = element('button', 'event-slot__audition');
      auditionButton.append(SFXIcons.create('music'));
      auditionButton.type = 'button';
      auditionButton.disabled = true;
      auditionButton.setAttribute('aria-label', `Audition sound: ${event.label}`);
      auditionButton.title = 'Audition sound';
      auditionButton.addEventListener('click', () => startAudition(event.id));
      const silence = element('button', 'event-slot__silence');
      silence.append(SFXIcons.create('silence'));
      silence.type = 'button'; silence.title = 'Keep silent';
      silence.disabled = true;
      silence.setAttribute('aria-label', `Keep silent: ${event.label}`);
      silence.setAttribute('aria-pressed', 'false');
      silence.addEventListener('click', () => toggleEventSilence(event.id));
      row.append(port, text, auditionButton, silence, clear);
      list.append(row);
      slotElements.set(event.id, row);
    }
  }
  function updateAssignments() {
    updateClearButton();
    const assignedSounds = new Set(Object.values(state.assignments));
    for (const [soundId, card] of cardElements) card.querySelector('.port--output').classList.toggle('is-connected', assignedSounds.has(soundId));
    for (const event of core.EVENTS) {
      const sound = soundById(state.assignments[event.id]);
      const row = slotElements.get(event.id);
      row.classList.toggle('is-connected', !!sound);
      row.classList.toggle('is-selected', !!sound && selectedSounds.has(sound.id));
      row.style.setProperty('--sound-color', soundColor(sound));
      const silent = state.silentEvents.includes(event.id);
      row.classList.toggle('is-silent', silent);
      row.classList.toggle('is-unassigned', !sound && !silent && !state.assignments[event.id]);
      row.querySelector('.event-slot__file').textContent = sound ? `${sound.available === false ? 'Unavailable · ' : ''}${sound.name}` : (silent ? 'Keep silent' : state.assignments[event.id] ? 'File unavailable' : 'Unassigned');
      row.querySelector('.event-slot__silence').setAttribute('aria-pressed', String(silent));
      row.querySelector('.event-slot__silence').title = silent ? 'Allow sound assignment' : 'Keep silent';
      for (const port of document.querySelectorAll(`.port--input[data-event="${event.id}"]`)) {
        port.classList.toggle('is-connected', !!sound);
        if (port.classList.contains('is-silent') !== silent) {
          port.classList.toggle('is-silent', silent);
          if (silent) port.append(SFXIcons.create('silence'));
          else port.replaceChildren();
        }
        port.setAttribute('aria-disabled', String(silent));
        port.closest('.game-event')?.classList.toggle('is-silent', silent);
        port.style.setProperty('--sound-color', soundColor(sound));
        port.title = `${event.id}${sound ? ` ← ${sound.name}` : silent ? ' · keep silent' : ' · unassigned'}`;
      }
    }
    if (activeView === 'export') updateExport();
    updateFilters();
    scheduleWires();
  }
  function updateCanvasSize() {
    let width = viewport.clientWidth;
    let height = viewport.clientHeight;
    for (const sound of state.sounds) {
      const size = cardSize(cardElements.get(sound.id));
      width = Math.max(width, sound.position.x + size.width + 32);
      height = Math.max(height, sound.position.y + size.height + 28);
    }
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    $('#empty-field').hidden = state.sounds.length > 0;
  }
  function paintWave(svg, peaks, color) {
    svg.replaceChildren();
    svg.setAttribute('viewBox', '0 0 198 44');
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('aria-label', 'Audio waveform');
    // Scale to the track peak without overemphasizing near-silent signals.
    const referencePeak = peaks.reduce((max, peak) => Math.max(max, peak), 0.05);
    for (let i = 0; i < peaks.length; i += 1) {
      const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      const height = Math.max(1, peaks[i] / referencePeak * 40);
      const x = (i + .5) * 198 / peaks.length;
      line.setAttribute('x1', x); line.setAttribute('x2', x);
      line.setAttribute('y1', 22 - height / 2); line.setAttribute('y2', 22 + height / 2);
      line.setAttribute('stroke', color); line.setAttribute('stroke-width', '1.4');
      svg.append(line);
    }
  }
  function previewButton(card, sound) {
    const button = card.querySelector('.sound-card__play');
    const isPlaying = previewSound === sound.id;
    const icon = SFXIcons.create(sound.available === false ? 'restore' : isPlaying ? 'stop' : 'play');
    button.replaceChildren(icon);
    const action = sound.available === false ? 'Restore' : isPlaying ? 'Stop' : 'Preview';
    button.setAttribute('aria-label', `${action} ${sound.name}`);
  }
  function stopPreview() {
    previewGeneration += 1;
    if (previewSound) player.stop(previewSound);
    const previous = soundById(previewSound);
    previewSound = '';
    clearTimeout(previewTimer);
    if (previous && cardElements.has(previous.id)) previewButton(cardElements.get(previous.id), previous);
  }
  let cardInfo = null;
  let cardInfoShowTimer;
  let cardInfoHideTimer;
  let cardInfoSequence = 0;
  function hideCardInfo() {
    clearTimeout(cardInfoShowTimer);
    clearTimeout(cardInfoHideTimer);
    if (!cardInfo) return;
    const { popup } = cardInfo;
    if ('popover' in HTMLElement.prototype && popup.matches(':popover-open')) popup.hidePopover();
    popup.hidden = true; cardInfo = null;
  }
  function attachCardInfo(card, header, sound) {
    const name = header.querySelector('.sound-card__name');
    const popup = element('div', 'sound-card__tooltip');
    popup.id = `sound-info-${sound.id}`;
    popup.setAttribute('role', 'tooltip'); popup.hidden = true;
    const nativePopover = 'popover' in HTMLElement.prototype;
    if (nativePopover) popup.setAttribute('popover', 'hint');
    // Anchor to the whole card: a title-row anchor would cover the play button.
    if (CSS.supports('anchor-name: --sound-info')) {
      const anchor = `--sound-info-${++cardInfoSequence}`;
      card.style.anchorName = anchor;
      popup.style.positionAnchor = anchor;
    }
    header.setAttribute('aria-describedby', popup.id);
    popup.append(element('strong', '', sound.name), element('span', '', `${sound.name.split('.').pop().toUpperCase()} · ${Math.round((sound.size || sound.blob?.size || 0) / 1024)} KB`));
    header.append(popup);
    const keyboardFocus = () => document.activeElement === header && header.matches(':focus-visible');
    const interested = () => name.matches(':hover') || keyboardFocus() || popup.matches(':hover');
    const canShow = () => card.isConnected && card.getClientRects().length && !gesture && !wireSound && !assignmentContext && !document.querySelector('dialog[open]');
    const show = () => {
      if (!canShow() || (!name.matches(':hover') && !keyboardFocus())) return;
      if (cardInfo?.popup !== popup) hideCardInfo();
      cardInfo = { popup, header };
      popup.hidden = false;
      if (nativePopover && !popup.matches(':popover-open')) popup.showPopover({ source: header });
      if (!nativePopover || !CSS.supports('position-area: block-end')) {
        const rect = card.getBoundingClientRect();
        popup.style.left = `${Math.max(8, Math.min(rect.left, innerWidth - popup.offsetWidth - 8))}px`;
        popup.style.top = `${Math.max(8, Math.min(rect.bottom + 4, innerHeight - popup.offsetHeight - 8))}px`;
      }
    };
    const scheduleShow = () => {
      clearTimeout(cardInfoHideTimer);
      if (!canShow()) return;
      if (cardInfo?.popup === popup) return;
      hideCardInfo();
      cardInfoShowTimer = setTimeout(show, 600);
    };
    const scheduleHide = () => {
      if (interested()) return;
      clearTimeout(cardInfoShowTimer);
      clearTimeout(cardInfoHideTimer);
      cardInfoHideTimer = setTimeout(() => {
        if (cardInfo?.popup === popup && !interested()) hideCardInfo();
      }, 180);
    };
    name.addEventListener('pointerenter', scheduleShow);
    name.addEventListener('pointerleave', scheduleHide);
    header.addEventListener('focus', () => { if (keyboardFocus()) scheduleShow(); });
    header.addEventListener('blur', scheduleHide);
    popup.addEventListener('pointerenter', () => clearTimeout(cardInfoHideTimer));
    popup.addEventListener('pointerleave', scheduleHide);
    if (nativePopover) popup.addEventListener('toggle', event => {
      if (event.newState === 'closed' && cardInfo?.popup === popup && !popup.matches(':popover-open')) hideCardInfo();
    });
  }
  document.addEventListener('keydown', event => { if (event.key === 'Escape') hideCardInfo(); });
  document.addEventListener('scroll', hideCardInfo, true);
  document.addEventListener('pointerdown', event => {
    if (!event.target.closest('.sound-card__tooltip')) hideCardInfo();
  }, { capture: true });
  document.addEventListener('focusin', event => {
    if (cardInfo && event.target !== cardInfo.header && !cardInfo.popup.contains(event.target)) hideCardInfo();
  });
  window.addEventListener('blur', hideCardInfo);
  window.addEventListener('resize', hideCardInfo);
  async function preview(sound) {
    if (sound.available === false || !sound.blob) {
      relinkId = sound.id;
      $('#relink-input').click();
      return;
    }
    if (previewSound === sound.id) { stopPreview(); return; }
    stopPreview();
    const generation = ++previewGeneration;
    previewSound = sound.id;
    selectSound(sound.id);
    previewButton(cardElements.get(sound.id), sound);
    try {
      await player.play(sound.id, sound.blob, { preview: true });
      if (previewGeneration === generation) previewTimer = setTimeout(stopPreview, sound.duration * 1000 + 50);
    } catch (error) {
      if (previewGeneration !== generation) return;
      stopPreview(); notify(`Could not play ${sound.name}: ${error.message}`, true);
    }
  }
  function renderCard(sound) {
    const existing = cardElements.get(sound.id);
    if (cardInfo?.popup.closest('.sound-card') === existing) hideCardInfo();
    existing?.remove();
    const card = element('article', 'sound-card');
    card.dataset.soundId = sound.id;
    card.classList.toggle('is-missing', sound.available === false);
    card.style.setProperty('--sound-color', soundColor(sound));
    card.style.left = `${sound.position.x}px`;
    card.style.top = `${sound.position.y}px`;
    const header = element('div', 'sound-card__header');
    header.tabIndex = 0;
    header.setAttribute('aria-label', `Move ${sound.name}; use arrow keys to move`);
    const name = element('h3', 'sound-card__name', sound.name);
    const remove = element('button', 'sound-card__delete');
    remove.append(SFXIcons.create('close'));
    remove.type = 'button';
    remove.disabled = !!sound.loading;
    remove.setAttribute('aria-label', `Delete ${sound.name}`);
    remove.addEventListener('click', () => askDelete(sound.id));
    const favorite = element('button', 'sound-card__favorite');
    favorite.append(SFXIcons.create('star'));
    favorite.type = 'button'; favorite.disabled = !!sound.loading;
    favorite.setAttribute('aria-label', `Favorites: ${sound.name}`);
    favorite.setAttribute('aria-pressed', String(sound.favorite === true));
    favorite.addEventListener('click', () => {
      sound.favorite = !sound.favorite;
      favorite.setAttribute('aria-pressed', String(sound.favorite));
      updateFilters(); changed();
    });
    header.append(name, favorite);
    attachCardInfo(card, header, sound);
    header.append(remove);
    const meta = element('div', 'sound-card__meta');
    const duration = element('span', 'sound-card__duration', sound.loading ? 'Decoding…' : sound.available === false ? 'File unavailable' : sound.duration.toFixed(2));
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.classList.add('sound-card__wave');
    paintWave(svg, sound.peaks, soundColor(sound));
    const play = element('button', 'sound-card__play');
    play.type = 'button';
    play.disabled = !!sound.loading;
    play.addEventListener('click', () => void preview(sound));
    const port = element('button', 'port port--output');
    port.classList.toggle('is-connected', Object.values(state.assignments).includes(sound.id));
    port.type = 'button';
    port.dataset.soundId = sound.id;
    port.disabled = !!sound.loading || sound.available === false;
    port.setAttribute('aria-label', `Connect ${sound.name}`);
    meta.append(play, svg, duration, port);
    card.append(header, meta);
    if (sound.error) { const error = element('small', 'export-error', sound.error); card.append(error); }
    canvas.append(card);
    cardElements.set(sound.id, card);
    previewButton(card, sound);
    card.classList.toggle('is-selected', selectedSounds.has(sound.id));
    updateFilters();
    updateClearButton();
    updateCanvasSize();
    scheduleWires();
  }
  function askDelete(id) {
    const sound = soundById(id);
    if (!sound) return;
    const count = Object.values(state.assignments).filter(value => value === id).length;
    clearingAll = false;
    deletingIds = [id];
    $('#delete-heading').textContent = 'Delete sound?';
    $('#delete-dialog button[value="delete"]').textContent = 'Delete';
    $('#delete-description').textContent = `“${sound.name}” will be removed from the field${count ? ` along with its assignments (${count})` : ''}. The original file on disk will be kept.`;
    $('#delete-dialog').showModal();
  }
  function askDeleteSelected() {
    if ($('#delete-selected').disabled || $('#delete-dialog').open) return;
    deletingIds = Array.from(selectedSounds);
    clearingAll = false;
    const count = Object.values(state.assignments).filter(id => selectedSounds.has(id)).length;
    $('#delete-heading').textContent = 'Delete selected sounds?';
    $('#delete-dialog button[value="delete"]').textContent = 'Delete selected';
    $('#delete-description').textContent = `The selected sounds (${deletingIds.length}) and their assignments (${count}) will be deleted. Original files on disk will be kept.`;
    $('#delete-dialog').showModal();
  }
  $('#delete-selected').addEventListener('click', askDeleteSelected);
  $('#unlink-selected').addEventListener('click', () => {
    if (workspaceBusy() || $('#unlink-selected').disabled) return;
    cancelAudition(); cancelWire();
    unassignEvents(Object.keys(state.assignments).filter(eventId => selectedSounds.has(state.assignments[eventId])));
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Delete' || event.defaultPrevented || activeView !== 'stand' || gesture || wireSound || assignmentContext || document.querySelector('dialog[open]')) return;
    if (event.target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), #game-host, [role="menu"]')) return;
    if ($('#delete-selected').disabled) return;
    event.preventDefault();
    askDeleteSelected();
  });
  for (const button of document.querySelectorAll('[data-align]')) button.addEventListener('click', () => {
    if (button.disabled || gesture) return;
    const sounds = state.sounds.filter(sound => selectedSounds.has(sound.id));
    const axis = ['left', 'right'].includes(button.dataset.align) ? 'x' : 'y';
    const trailing = ['right', 'bottom'].includes(button.dataset.align);
    const dimension = axis === 'x' ? 'width' : 'height';
    const offsets = sounds.map(sound => trailing ? cardSize(cardElements.get(sound.id))[dimension] : 0);
    const desiredEdge = (trailing ? Math.max : Math.min)(...sounds.map((sound, index) => sound.position[axis] + offsets[index]));
    // One shared edge must keep every card within the same bounds as dragging and restore.
    const edge = Math.max(8 + Math.max(...offsets), Math.min((axis === 'x' ? 5000 : 15000) + Math.min(...offsets), desiredEdge));
    for (const [index, sound] of sounds.entries()) {
      sound.position[axis] = edge - offsets[index];
      cardElements.get(sound.id).style[axis === 'x' ? 'left' : 'top'] = `${sound.position[axis]}px`;
    }
    updateCanvasSize(); scheduleWires(); changed();
  });
  $('#clear-sounds').addEventListener('click', () => {
    if ($('#clear-sounds').disabled) return;
    clearingAll = true;
    deletingIds = [];
    $('#delete-heading').textContent = 'Clear the sound field?';
    $('#delete-description').textContent = `All sounds (${state.sounds.length}) and their assignments (${Object.keys(state.assignments).length}) will be deleted. Original files on disk will be kept.`;
    $('#delete-dialog button[value="delete"]').textContent = 'Clear all';
    $('#delete-dialog').showModal();
  });
  function clearSounds() {
    cancelAudition(); hideCardInfo();
    stopPreview();
    player.stopAll();
    for (const sound of state.sounds) player.forget(sound.id);
    for (const eventId of Object.keys(state.assignments)) player.forget(eventId);
    for (const timer of firedTimers.values()) clearTimeout(timer);
    firedTimers.clear();
    document.querySelectorAll('.is-fired').forEach(node => node.classList.remove('is-fired'));
    state.sounds = [];
    state.assignments = {};
    for (const card of cardElements.values()) card.remove();
    cardElements.clear();
    endpointPreference.clear();
    relinkId = '';
    cancelWire();
    selectSound('');
    viewport.scrollTo(0, 0);
    updateCanvasSize(); updateAssignments(); changed();
  }
  $('#delete-dialog').addEventListener('close', () => {
    const dialog = $('#delete-dialog');
    const result = dialog.returnValue;
    dialog.returnValue = '';
    if (result === 'delete' && clearingAll) clearSounds();
    else if (result === 'delete' && deletingIds.length) {
      const removed = new Set(deletingIds);
      if (removed.has(previewSound)) stopPreview();
      for (const [eventId, id] of Object.entries(state.assignments)) if (removed.has(id)) { player.forget(eventId); delete state.assignments[eventId]; }
      for (const id of removed) {
        player.forget(id);
        cardElements.get(id)?.remove();
        cardElements.delete(id);
      }
      state.sounds = state.sounds.filter(sound => !removed.has(sound.id));
      if (removed.has(wireSound)) cancelWire();
      setSelection(Array.from(selectedSounds).filter(id => !removed.has(id)));
      updateCanvasSize(); updateAssignments(); changed();
    }
    deletingIds = [];
    clearingAll = false;
  });
  async function fingerprint(file) {
    const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  }
  function contentPoint(clientX, clientY) {
    const bounds = canvas.getBoundingClientRect();
    return { x: clientX - bounds.left, y: clientY - bounds.top };
  }
  function freePosition(origin, { excludeId, width, height, rightEdge = viewport.scrollLeft + viewport.clientWidth } = {}) {
    return SFXPlacement.findPosition({
      origin, width, height,
      viewportWidth: rightEdge,
      grid: state.snapToGrid ? soundGrid : undefined,
      occupied: state.sounds.filter(sound => sound.id !== excludeId).map(sound => ({ ...sound.position, ...cardSize(cardElements.get(sound.id)) }))
    });
  }
  async function importFiles(files, origin = { x: viewport.scrollLeft + 24, y: viewport.scrollTop + 24 }, { initialAssignments = {}, successMessage } = {}) {
    if (workspaceBusy()) { notify('Wait for the current import to finish.'); return; }
    importing = true;
    const rightEdge = viewport.scrollLeft + viewport.clientWidth;
    $('#add-files').disabled = true;
    updateClearButton();
    let added = 0; let skipped = 0; let failed = 0;
    const importedSounds = [];
    try {
      for (const file of files) {
        let hash = '';
        try { hash = await fingerprint(file); }
        catch (error) { failed += 1; notify(`Could not read ${file.name}: ${error.message}`, true); continue; }
        if (state.sounds.some(sound => sound.fingerprint === hash)) { skipped += 1; continue; }
        let position;
        try { position = freePosition(origin, { rightEdge }); }
        catch (error) { failed += 1; notify(error.message, true); continue; }
        const sound = { id: crypto.randomUUID(), name: file.name, size: file.size, lastModified: file.lastModified || 0, fingerprint: hash, blob: null, available: false, duration: 0, peaks: [], position, colorIndex: state.sounds.length % palette.length, loading: true };
        state.sounds.push(sound);
        renderCard(sound);
        try {
          const decoded = await player.decode(file);
          Object.assign(sound, decoded, { blob: file, available: true });
          importedSounds.push(sound);
          added += 1;
        } catch {
          sound.error = 'Unsupported format or corrupted file. Choose another file.';
          failed += 1;
        } finally {
          sound.loading = false;
          renderCard(sound);
          if (sound.error) {
            const card = cardElements.get(sound.id);
            try {
              sound.position = freePosition(sound.position, { excludeId: sound.id, ...cardSize(card), rightEdge });
              card.style.left = `${sound.position.x}px`; card.style.top = `${sound.position.y}px`;
            } catch (error) {
              // A larger error card must not remain on top of an existing card.
              state.sounds = state.sounds.filter(item => item.id !== sound.id);
              card.remove(); cardElements.delete(sound.id);
              setSelection(selectedSounds);
              notify(`${file.name}: ${error.message}`, true);
            }
            updateCanvasSize(); scheduleWires();
          }
        }
      }
      for (const sound of importedSounds) {
        for (const eventId of Object.hasOwn(initialAssignments, sound.name) ? initialAssignments[sound.name] : []) {
          if (!Object.hasOwn(state.assignments, eventId) && !state.silentEvents.includes(eventId)) state.assignments[eventId] = sound.id;
        }
      }
      updateAssignments(); changed();
      notify(!failed && added && successMessage ? successMessage : `Added: ${added}${skipped ? ` · already in the field: ${skipped}` : ''}${failed ? ` · errors: ${failed}` : ''}`, failed > 0);
    } finally { importing = false; $('#add-files').disabled = false; updateClearButton(); }
  }
  async function restoreFile(file) {
    const sound = soundById(relinkId);
    relinkId = '';
    if (!sound || !file || sound.loading) return;
    sound.loading = true;
    renderCard(sound);
    try {
      const decoded = await player.decode(file);
      const hash = await fingerprint(file);
      if (soundById(sound.id) !== sound) return;
      player.forget(sound.id);
      for (const [eventId, id] of Object.entries(state.assignments)) if (id === sound.id) player.forget(eventId);
      Object.assign(sound, decoded, { blob: file, available: true, name: file.name, size: file.size, lastModified: file.lastModified || 0, fingerprint: hash, error: '' });
      notify('The card source has been replaced. All assignments were kept.');
    } catch (error) { notify(`Could not restore audio: ${error.message}`, true); }
    finally {
      if (soundById(sound.id) === sound) {
        sound.loading = false;
        renderCard(sound); updateAssignments(); changed();
      }
    }
  }
  $('#file-input').addEventListener('change', event => { void importFiles(Array.from(event.target.files)); event.target.value = ''; });
  $('#relink-input').addEventListener('change', event => { void restoreFile(event.target.files[0]); event.target.value = ''; });
  for (const selector of ['#add-files', '#empty-add']) $(selector).addEventListener('click', () => { if (ready) $('#file-input').click(); });
  $('#try-sample').addEventListener('click', async () => {
    if (workspaceBusy() || state.sounds.length) return;
    try {
      await importFiles(SFXSamples.createFiles(), undefined, {
        initialAssignments: SFXSamples.assignments,
        successMessage: 'Sample ready — try Boot screen action, Apply, or Success in the playground.'
      });
    } catch (error) { notify(`Could not load the sample: ${error.message}`, true); }
  });
  document.addEventListener('dragover', event => { if (event.dataTransfer?.types.includes('Files')) event.preventDefault(); });
  document.addEventListener('drop', event => {
    if (!event.dataTransfer?.files.length) return;
    event.preventDefault();
    viewport.classList.remove('is-dropping');
    if (viewport.contains(event.target)) {
      const bounds = viewport.getBoundingClientRect();
      const inside = event.clientX >= bounds.left && event.clientX < bounds.left + viewport.clientWidth && event.clientY >= bounds.top && event.clientY < bounds.top + viewport.clientHeight;
      void importFiles(Array.from(event.dataTransfer.files), inside ? contentPoint(event.clientX, event.clientY) : undefined);
    }
    else notify('Drop audio files into the sound field.');
  });
  viewport.addEventListener('dragenter', event => { if (event.dataTransfer?.types.includes('Files')) viewport.classList.add('is-dropping'); });
  viewport.addEventListener('dragleave', event => { if (!viewport.contains(event.relatedTarget)) viewport.classList.remove('is-dropping'); });

  function isEditing() { return !!gesture || !!wireSound || !!assignmentContext || technicalPointer !== null || layoutEditing; }
  function emit(eventId) {
    if (isEditing()) return;
    if (menuHoverBlockedAt && eventId.endsWith('_hover')) return;
    const sound = state.silentEvents.includes(eventId) ? null : soundById(audition?.eventId === eventId ? audition.soundId : state.assignments[eventId]);
    clearTimeout(firedTimers.get(eventId));
    const targets = document.querySelectorAll(`[data-event="${eventId}"]`);
    targets.forEach(target => target.classList.add('is-fired'));
    firedTimers.set(eventId, setTimeout(() => targets.forEach(target => target.classList.remove('is-fired')), 220));
    if (sound?.blob && sound.available !== false) {
      const card = cardElements.get(sound.id);
      if (card) {
        // Several events can share a sound; the latest one owns its highlight.
        const key = `sound:${sound.id}`;
        clearTimeout(firedTimers.get(key));
        card.classList.add('is-fired');
        firedTimers.set(key, setTimeout(() => {
          card.classList.remove('is-fired');
          firedTimers.delete(key);
        }, 220));
      }
      return player.play(eventId, sound.blob).then(started => started ? sound.name : null).catch(error => {
        notify(error.message, true);
        return null;
      });
    }
    return null;
  }
  const stand = SFXStand.mount($('#game-host'), { emit, stop: player.stop, isEditing, onLayout: scheduleWires });
  const game = SFXGame.create($('#play-host'), { onEvent: emit, onStopEvent: player.stop, onVolume: value => player.setVolume(value) });
  renderSlots();

  function eventTarget(node) {
    const zone = node?.closest('.event-slot, .game-event');
    const port = zone?.querySelector('.port--input[data-event]');
    return port && !port.disabled && !state.silentEvents.includes(port.dataset.event) ? { zone, port, eventId: port.dataset.event } : null;
  }
  function highlightWireTarget(node) {
    const next = wireSound ? eventTarget(node) : null;
    if (wireTarget?.zone === next?.zone) return;
    wireTarget?.zone.classList.remove('is-wire-target');
    wireTarget?.port.classList.remove('is-target');
    wireTarget = next;
    wireTarget?.zone.classList.add('is-wire-target');
    wireTarget?.port.classList.add('is-target');
  }
  function unassignEvents(eventIds) {
    for (const eventId of eventIds) {
      player.forget(eventId);
      delete state.assignments[eventId];
      state.silentEvents = state.silentEvents.filter(id => id !== eventId);
      endpointPreference.delete(eventId);
    }
    updateAssignments();
    changed();
  }
  const assignmentMenu = element('div', 'assignment-menu');
  const assignmentAnchor = element('span', 'assignment-menu-anchor');
  const assignmentMenuGroup = element('div');
  const nativeMenuPopover = 'popover' in HTMLElement.prototype;
  const nativeMenuFocus = 'focusGroup' in HTMLElement.prototype;
  const nativeMenuPosition = nativeMenuPopover && CSS.supports('position-area: block-end') && 'source' in ToggleEvent.prototype;
  assignmentMenu.hidden = true;
  if (nativeMenuPopover) assignmentMenu.setAttribute('popover', 'auto');
  assignmentMenu.classList.toggle('assignment-menu--anchored', nativeMenuPosition);
  assignmentMenuGroup.tabIndex = -1;
  assignmentMenuGroup.setAttribute('focusgroup', 'menu nomemory');
  assignmentMenuGroup.setAttribute('aria-label', 'Assignment actions');
  const disconnectItem = element('button', 'assignment-menu__item');
  disconnectItem.type = 'button';
  const silenceItem = element('button', 'assignment-menu__item assignment-menu__silence', 'Keep silent');
  silenceItem.prepend(SFXIcons.create('lucide-check'));
  silenceItem.type = 'button'; silenceItem.hidden = true;
  silenceItem.setAttribute('role', 'menuitemcheckbox');
  silenceItem.setAttribute('aria-label', 'Keep silent');
  silenceItem.setAttribute('aria-checked', 'false');
  if (!nativeMenuFocus) {
    assignmentMenuGroup.setAttribute('role', 'menu');
    disconnectItem.setAttribute('role', 'menuitem');
  }
  assignmentMenuGroup.append(disconnectItem, silenceItem);
  assignmentMenu.append(assignmentMenuGroup);
  document.body.append(assignmentAnchor, assignmentMenu);
  for (const type of ['pointerover', 'pointermove']) document.addEventListener(type, event => {
    if (menuHoverBlockedAt && (event.clientX !== menuHoverBlockedAt.x || event.clientY !== menuHoverBlockedAt.y)) menuHoverBlockedAt = null;
    lastPointerPoint = { x: event.clientX, y: event.clientY };
  }, { capture: true });
  function closeAssignmentMenu(restoreFocus = false) {
    // Hiding a menu can expose a game control under a stationary pointer.
    if (!assignmentMenu.hidden) menuHoverBlockedAt = lastPointerPoint;
    assignmentContext = null;
    if (restoreFocus && contextOpener?.isConnected) contextOpener.focus({ preventScroll: true });
    if (nativeMenuPopover && assignmentMenu.matches(':popover-open')) assignmentMenu.hidePopover();
    assignmentMenu.hidden = true;
    contextOpener = null;
  }
  function openAssignmentMenu(target, x, y) {
    const card = target.closest('.sound-card');
    const eventPort = target.closest('.event-slot, .game-event')?.querySelector('.port--input[data-event]');
    const eventId = eventPort?.dataset.event;
    if (!card && !eventId) return false;
    if (gesture) finishGesture({ pointerId: gesture.pointerId }, true);
    cancelWire();
    assignmentContext = card ? { soundId: card.dataset.soundId } : { eventId };
    contextOpener = card?.querySelector('.sound-card__header') || eventPort;
    disconnectItem.textContent = card ? 'Disconnect from all events' : 'Disconnect sound';
    const hasAssignment = card
      ? Object.values(state.assignments).includes(assignmentContext.soundId)
      : Boolean(state.assignments[eventId]);
    const busy = workspaceBusy();
    disconnectItem.disabled = busy || !hasAssignment;
    silenceItem.hidden = !!card;
    silenceItem.disabled = busy;
    silenceItem.setAttribute('aria-checked', String(!card && state.silentEvents.includes(eventId)));
    assignmentMenu.hidden = false;
    assignmentAnchor.style.left = `${x}px`;
    assignmentAnchor.style.top = `${y}px`;
    if (nativeMenuPopover && !assignmentMenu.matches(':popover-open')) assignmentMenu.showPopover({ source: assignmentAnchor });
    const bounds = assignmentMenu.getBoundingClientRect();
    if (!nativeMenuPosition) {
      assignmentMenu.style.left = `${Math.max(8, Math.min(x, innerWidth - bounds.width - 8))}px`;
      assignmentMenu.style.top = `${Math.max(8, Math.min(y, innerHeight - bounds.height - 8))}px`;
    }
    ([disconnectItem, silenceItem].find(item => !item.disabled && !item.hidden) || assignmentMenuGroup).focus({ preventScroll: true });
    return true;
  }
  disconnectItem.addEventListener('click', () => {
    if (!assignmentContext || disconnectItem.disabled || workspaceBusy()) return;
    const { soundId, eventId } = assignmentContext;
    const eventIds = soundId
      ? Object.keys(state.assignments).filter(id => state.assignments[id] === soundId)
      : [eventId];
    unassignEvents(eventIds);
    closeAssignmentMenu(true);
  });
  silenceItem.addEventListener('click', () => {
    if (!assignmentContext?.eventId || silenceItem.disabled) return;
    toggleEventSilence(assignmentContext.eventId);
    closeAssignmentMenu(true);
  });
  for (const item of [disconnectItem, silenceItem]) item.addEventListener('pointermove', () => {
    if (!item.disabled && !item.hidden) item.focus({ preventScroll: true, focusVisible: false });
  });
  assignmentMenu.addEventListener('toggle', event => {
    if (event.newState === 'closed' && !assignmentMenu.matches(':popover-open')) closeAssignmentMenu();
  });
  document.addEventListener('focusin', event => {
    if (assignmentContext && !assignmentMenu.contains(event.target)) closeAssignmentMenu();
  });
  document.addEventListener('contextmenu', event => {
    if (gesture?.type === 'pan' && gesture.button === 2) {
      gesture.context = { target: event.target, x: event.clientX, y: event.clientY };
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (suppressPanContext) {
      suppressPanContext = false;
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const bounds = event.target.getBoundingClientRect();
    if (openAssignmentMenu(event.target, event.clientX || bounds.left, event.clientY || bounds.bottom)) {
      event.preventDefault();
      event.stopPropagation();
    }
  }, { capture: true });
  document.addEventListener('pointerdown', event => {
    if (!assignmentContext) { dismissContextClick = false; return; }
    if (assignmentMenu.contains(event.target)) return;
    dismissContextClick = event.button === 0;
    closeAssignmentMenu();
    event.preventDefault();
    event.stopImmediatePropagation();
  }, { capture: true });
  document.addEventListener('keydown', event => {
    if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
      const bounds = event.target.getBoundingClientRect();
      if (openAssignmentMenu(event.target, bounds.left, bounds.bottom)) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    } else if (assignmentContext) {
      if (event.key === 'Escape' || event.key === 'Tab') {
        closeAssignmentMenu(true);
        if (event.key === 'Escape') event.preventDefault();
        event.stopImmediatePropagation();
      } else if (!nativeMenuFocus && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        const items = [disconnectItem, silenceItem].filter(item => !item.disabled && !item.hidden);
        if (items.length) {
          const index = items.indexOf(document.activeElement);
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
            : (index + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length;
          items[next].focus();
        }
      }
    }
  }, { capture: true });

  function beginWire(id, x, y, originEvent = '') {
    const sound = soundById(id);
    if (!sound || (sound.available === false && !originEvent)) return;
    cancelAudition(); hideCardInfo();
    wireSound = id;
    wireOriginEvent = originEvent;
    wirePoint = { x, y };
    document.body.classList.add('is-connecting');
    highlightWireTarget(document.elementFromPoint(x, y));
    selectSound(id);
    scheduleWires();
  }
  function cancelWire() {
    wireSound = ''; wirePoint = null; wireOriginEvent = '';
    document.body.classList.remove('is-connecting');
    highlightWireTarget(null);
    scheduleWires();
  }
  function assign(eventId, soundId, port) {
    if (!core.EVENTS.some(event => event.id === eventId) || !soundById(soundId) || state.silentEvents.includes(eventId)) return;
    player.forget(eventId);
    state.assignments[eventId] = soundId;
    state.silentEvents = state.silentEvents.filter(id => id !== eventId);
    endpointPreference.set(eventId, port?.closest('#slot-list') ? 'list' : 'stand');
    cancelWire(); updateAssignments(); selectSound(soundId); changed();
  }
  function selectedPositions() {
    return state.sounds.filter(sound => selectedSounds.has(sound.id)).map(sound => ({ id: sound.id, ...sound.position }));
  }
  function moveGroup(positions, dx, dy, { snap = state.snapToGrid, anchorId } = {}) {
    if (!positions.length) return false;
    const minX = 8 - Math.min(...positions.map(p => p.x)), maxX = 5000 - Math.max(...positions.map(p => p.x));
    const minY = 8 - Math.min(...positions.map(p => p.y)), maxY = 15000 - Math.max(...positions.map(p => p.y));
    dx = Math.max(minX, Math.min(maxX, dx));
    dy = Math.max(minY, Math.min(maxY, dy));
    if (snap) {
      // Snap the grabbed card; apply one bounded delta to preserve group offsets.
      const anchor = positions.find(position => position.id === anchorId) || positions[0];
      dx = SFXPlacement.snapCoordinate(anchor.x + dx, { step: soundGrid.x, origin: soundGrid.origin, min: anchor.x + minX, max: anchor.x + maxX }) - anchor.x;
      dy = SFXPlacement.snapCoordinate(anchor.y + dy, { step: soundGrid.y, origin: soundGrid.origin, min: anchor.y + minY, max: anchor.y + maxY }) - anchor.y;
    }
    for (const position of positions) {
      const sound = soundById(position.id);
      const card = cardElements.get(position.id);
      if (!sound || !card) continue;
      sound.position = { x: position.x + dx, y: position.y + dy };
      card.style.left = `${sound.position.x}px`; card.style.top = `${sound.position.y}px`;
    }
    updateCanvasSize(); scheduleWires();
    return dx !== 0 || dy !== 0;
  }
  function updateMarquee(current, point) {
    const left = Math.min(current.origin.x, point.x), top = Math.min(current.origin.y, point.y);
    const right = Math.max(current.origin.x, point.x), bottom = Math.max(current.origin.y, point.y);
    Object.assign(selectionBox.style, { left: `${left}px`, top: `${top}px`, width: `${right - left}px`, height: `${bottom - top}px` });
    selectionBox.hidden = false;
    const ids = current.additive ? new Set(current.selection) : new Set();
    for (const sound of state.sounds) {
      const card = cardElements.get(sound.id);
      if (sound.position.x < right && sound.position.x + card.offsetWidth > left && sound.position.y < bottom && sound.position.y + card.offsetHeight > top) ids.add(sound.id);
    }
    setSelection(ids);
  }
  document.addEventListener('pointerdown', event => {
    if (!ready || event.isPrimary === false || gesture) return;
    suppressPanClick = suppressPanContext = false;
    if (activeView === 'stand' && viewport.contains(event.target) && (event.button === 2 || (event.button === 0 && spacePan))) {
      const bounds = viewport.getBoundingClientRect();
      if (event.clientX >= bounds.left + viewport.clientWidth || event.clientY >= bounds.top + viewport.clientHeight) return;
      hideCardInfo(); cancelWire();
      technicalPointer = event.pointerId;
      gesture = { type: 'pan', button: event.button, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, scrollX: viewport.scrollLeft, scrollY: viewport.scrollTop, moved: false, capture: viewport };
      if (event.button === 0) {
        event.preventDefault();
        viewport.focus({ preventScroll: true });
      }
      return;
    }
    if (event.button !== 0) return;
    suppressWireClick = false;
    // Run before the stand's bubbling dismiss handlers, including native popovers.
    technicalPointer = !event.target.closest('#game-host, #play-host') || event.target.closest('.port, .game-event') || wireSound ? event.pointerId : null;
    const input = event.target.closest('.port--input[data-event]')
      || event.target.closest('#game-host .game-event')?.querySelector('.port--input[data-event]');
    if (input && !input.disabled && !wireSound && !workspaceBusy()) {
      const originEvent = input.dataset.event;
      const soundId = state.assignments[originEvent];
      if (soundId && soundById(soundId)) {
        event.preventDefault();
        beginWire(soundId, event.clientX, event.clientY, originEvent);
        gesture = { type: 'rewire', originEvent, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, moved: false, capture: input };
        input.setPointerCapture(event.pointerId);
        return;
      }
    }
    const output = event.target.closest('.port--output');
    if (output && !output.disabled) {
      event.preventDefault();
      beginWire(output.dataset.soundId, event.clientX, event.clientY);
      gesture = { type: 'wire', pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, moved: false, capture: output };
      output.setPointerCapture(event.pointerId);
      return;
    }
    const card = event.target.closest('.sound-card');
    if (card && !event.target.closest('button, .sound-card__tooltip')) {
      hideCardInfo();
      event.preventDefault();
      cancelWire();
      const sound = soundById(card.dataset.soundId);
      if (event.ctrlKey || event.metaKey) {
        const ids = new Set(selectedSounds);
        if (ids.has(sound.id)) { ids.delete(sound.id); setSelection(ids); return; }
        ids.add(sound.id); setSelection(ids);
      } else if (!selectedSounds.has(sound.id)) selectSound(sound.id);
      gesture = { type: 'card', pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, positions: selectedPositions(), scrollX: viewport.scrollLeft, scrollY: viewport.scrollTop, moved: false, capture: card };
      card.querySelector('.sound-card__header').focus({ preventScroll: true });
      card.setPointerCapture(event.pointerId);
      return;
    }
    if (viewport.contains(event.target) && !card && !event.target.closest('button')) {
      event.preventDefault(); cancelWire();
      const additive = event.ctrlKey || event.metaKey;
      gesture = { type: 'marquee', pointerId: event.pointerId, origin: contentPoint(event.clientX, event.clientY), startX: event.clientX, startY: event.clientY, selection: new Set(selectedSounds), additive, capture: canvas, moved: false };
      if (!additive) setSelection([]);
      canvas.setPointerCapture(event.pointerId);
    }
  }, { capture: true });
  document.addEventListener('pointermove', event => {
    if (gesture && gesture.pointerId !== event.pointerId) return;
    if (gesture?.type === 'pan') {
      if (!(event.buttons & (gesture.button === 2 ? 2 : 1))) {
        finishGesture(event);
        technicalPointer = null;
        return;
      }
      gesture.moved ||= Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY) > 3;
      if (gesture.moved) {
        viewport.setPointerCapture(event.pointerId);
        document.body.classList.add('is-panning-field');
        viewport.scrollLeft = gesture.scrollX - (event.clientX - gesture.startX);
        viewport.scrollTop = gesture.scrollY - (event.clientY - gesture.startY);
        event.preventDefault();
      }
      return;
    }
    if (wireSound) {
      wirePoint = { x: event.clientX, y: event.clientY };
      highlightWireTarget(document.elementFromPoint(event.clientX, event.clientY));
      scheduleWires();
    }
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    if (gesture.type === 'card') hideCardInfo();
    if (gesture.type === 'wire' || gesture.type === 'rewire') {
      gesture.moved ||= Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY) > 5;
      return;
    }
    gesture.moved ||= Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY) > 3;
    if (!gesture.moved) return;
    const bounds = viewport.getBoundingClientRect();
    if (event.clientX > bounds.right - 30) viewport.scrollLeft += 12;
    if (event.clientX < bounds.left + 30) viewport.scrollLeft -= 12;
    if (event.clientY > bounds.bottom - 30) viewport.scrollTop += 12;
    if (event.clientY < bounds.top + 30) viewport.scrollTop -= 12;
    if (gesture.type === 'marquee') updateMarquee(gesture, contentPoint(event.clientX, event.clientY));
    else {
      document.body.classList.add('is-dragging-card');
      moveGroup(gesture.positions, event.clientX - gesture.startX + viewport.scrollLeft - gesture.scrollX, event.clientY - gesture.startY + viewport.scrollTop - gesture.scrollY, { anchorId: gesture.capture.dataset.soundId });
    }
  });
  document.addEventListener('focusin', event => {
    if (wireSound) highlightWireTarget(event.target);
  });
  function finishGesture(event, cancelled = false) {
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const current = gesture;
    gesture = null;
    if (current.type === 'pan') {
      if (current.capture.hasPointerCapture(event.pointerId)) current.capture.releasePointerCapture(event.pointerId);
      document.body.classList.remove('is-panning-field');
      suppressPanClick = current.button === 0;
      suppressPanContext = current.button === 2 && (current.moved || cancelled);
      if (cancelled) viewport.scrollTo(current.scrollX, current.scrollY);
      if (current.moved) menuHoverBlockedAt = lastPointerPoint;
      if (!cancelled && !current.moved && current.context) {
        openAssignmentMenu(current.context.target, current.context.x, current.context.y);
      }
      return;
    }
    if (current.type === 'rewire' && current.moved) suppressWireClick = true;
    if (current.capture.hasPointerCapture(event.pointerId)) current.capture.releasePointerCapture(event.pointerId);
    document.body.classList.remove('is-dragging-card');
    selectionBox.hidden = true;
    if (current.type === 'marquee') { if (cancelled) setSelection(current.selection); return; }
    if (current.type === 'card') {
      if (cancelled) moveGroup(current.positions, 0, 0, { snap: false });
      if (current.moved) changed();
      return;
    }
    if (cancelled) { cancelWire(); return; }
    const hit = document.elementFromPoint(event.clientX, event.clientY);
    const target = eventTarget(hit);
    if (current.type === 'rewire') {
      if (!wireSound || state.assignments[current.originEvent] !== wireSound) { cancelWire(); return; }
      if (current.moved && target && target.eventId !== current.originEvent) {
        player.forget(current.originEvent);
        delete state.assignments[current.originEvent];
        endpointPreference.delete(current.originEvent);
        // assign records the removal and replacement as one undoable change.
        assign(target.eventId, wireSound, target.port);
      } else if (current.moved && !target && viewport.contains(hit)) {
        cancelWire();
        unassignEvents([current.originEvent]);
      } else cancelWire();
      return;
    }
    if (target && wireSound) assign(target.eventId, wireSound, target.port);
    else if (current.moved) cancelWire();
  }
  document.addEventListener('pointerup', event => {
    finishGesture(event);
    if (technicalPointer === event.pointerId) technicalPointer = null;
  });
  document.addEventListener('pointercancel', event => {
    finishGesture(event, true);
    if (technicalPointer === event.pointerId) technicalPointer = null;
  });
  document.addEventListener('lostpointercapture', event => {
    if (gesture?.pointerId === event.pointerId) {
      finishGesture(event, true);
      technicalPointer = null;
    }
  });
  document.addEventListener('click', event => {
    if (suppressPanClick && event.detail > 0) {
      suppressPanClick = false;
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    if (suppressWireClick && event.detail > 0) {
      suppressWireClick = false;
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    if (dismissContextClick) {
      dismissContextClick = false;
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    // Row commands remain commands while a click-to-connect wire is pending.
    if (event.target.closest('.event-slot button:not(.port)')) return;
    const target = eventTarget(event.target);
    if (target && wireSound) {
      event.preventDefault();
      event.stopPropagation();
      assign(target.eventId, wireSound, target.port);
      return;
    }
    if (target?.zone.classList.contains('event-slot')) {
      event.stopPropagation();
      selectSound(state.assignments[target.eventId] || '');
      return;
    }
    const port = event.target.closest('.port');
    if (!port) return;
    event.stopPropagation();
    if (port.classList.contains('port--output') && event.detail === 0) {
      const rect = port.getBoundingClientRect();
      beginWire(port.dataset.soundId, rect.x + rect.width / 2, rect.y + rect.height / 2);
    } else if (port.classList.contains('port--input')) {
      if (state.silentEvents.includes(port.dataset.event)) { event.preventDefault(); return; }
      if (wireSound) assign(port.dataset.event, wireSound, port);
      else selectSound(state.assignments[port.dataset.event] || '');
    }
  }, { capture: true });
  function clearSpacePan() {
    spacePan = false;
    viewport.classList.remove('is-pan-ready');
  }
  document.addEventListener('keydown', event => {
    if (event.code !== 'Space' || event.isComposing || event.ctrlKey || event.metaKey || event.altKey || activeView !== 'stand') return;
    if (document.querySelector('dialog[open]') || assignmentContext || event.target.closest('input, textarea, select, .game-hold, [contenteditable]:not([contenteditable="false"])')) return;
    spacePan = true;
    viewport.classList.add('is-pan-ready');
    if (event.target === document.body || event.target === viewport || event.target === canvas || event.target.matches('.sound-card__header')) event.preventDefault();
  }, { capture: true });
  document.addEventListener('keyup', event => { if (event.code === 'Space') clearSpacePan(); }, { capture: true });
  document.addEventListener('keydown', event => {
    const grip = event.target.matches('.sound-card__header') ? event.target : null;
    const stepX = state.snapToGrid ? soundGrid.x : 15, stepY = state.snapToGrid ? soundGrid.y : 15;
    const steps = { ArrowLeft: [-stepX, 0], ArrowRight: [stepX, 0], ArrowUp: [0, -stepY], ArrowDown: [0, stepY] };
    if (grip && steps[event.key] && !gesture) {
      event.preventDefault();
      const id = grip.closest('.sound-card').dataset.soundId;
      if (!selectedSounds.has(id)) selectSound(id);
      if (moveGroup(selectedPositions(), ...steps[event.key], { anchorId: id })) changed();
    }
    if (event.key === 'Escape' && (wireSound || gesture)) {
      event.preventDefault();
      if (gesture) finishGesture({ pointerId: gesture.pointerId }, true);
      technicalPointer = null;
      cancelWire();
    }
  });
  window.addEventListener('blur', () => {
    clearSpacePan();
    if (gesture) finishGesture({ pointerId: gesture.pointerId }, true);
    technicalPointer = null; cancelWire();
    closeAssignmentMenu();
  });
  document.addEventListener('scroll', () => {
    closeAssignmentMenu();
    if (wireSound && wirePoint) highlightWireTarget(document.elementFromPoint(wirePoint.x, wirePoint.y));
  }, { capture: true });
  window.addEventListener('resize', () => closeAssignmentMenu());

  function centerVisible(node) {
    if (!node || !node.getClientRects().length) return null;
    const rect = node.getBoundingClientRect();
    const point = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    if (point.x < 0 || point.y < 0 || point.x > innerWidth || point.y > innerHeight) return null;
    for (let parent = node.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
      const style = getComputedStyle(parent);
      if (/(auto|scroll|hidden)/.test(style.overflow + style.overflowX + style.overflowY)) {
        const bounds = parent.getBoundingClientRect();
        if (point.x < bounds.left || point.x > bounds.right || point.y < bounds.top || point.y > bounds.bottom) return null;
      }
    }
    return point;
  }
  function scheduleWires() { if (!wireFrame) wireFrame = requestAnimationFrame(drawWires); }
  function offscreenEndpoint(port) {
    const host = port.closest('#game-host, #slot-list');
    if (!host || !port.getClientRects().length) return null;
    const bounds = host.getBoundingClientRect();
    if (bounds.right <= 0 || bounds.left >= innerWidth || bounds.bottom <= 0 || bounds.top >= innerHeight) return null;
    const box = port.getBoundingClientRect();
    const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    return point.y < Math.max(0, bounds.top) || point.y > Math.min(innerHeight, bounds.bottom) ? point : null;
  }
  function layoutListWires(bundles) {
    if (!bundles.length) return bundles;
    const field = viewport.getBoundingClientRect();
    const cards = Array.from(cardElements, ([id, node]) => ({ id, bounds: node.getBoundingClientRect() }))
      .filter(({ bounds }) => bounds.width && bounds.bottom > field.top && bounds.top < field.bottom);
    const right = Math.min(field.right + 4, bundles[0].wires[0].point.x - 12);
    const spacing = Math.min(12, Math.min(126, field.width / 3) / Math.max(1, bundles.length - 1));
    const top = Math.max(0, field.top) + 4;
    const bottom = Math.min(innerHeight, field.bottom) - 4;
    const approaches = [];
    return bundles.sort((a, b) => b.from.x - a.from.x || a.from.y - b.from.y).map((bundle, index) => {
      const { from } = bundle;
      // Give cards next to the panel first use of the tracks, compressing the
      // spacing if their outputs leave little room for a turn.
      const clearance = (right - from.x) * (bundles.length - index) / (bundles.length + 1);
      const x = Math.max(right - index * spacing, from.x + clearance);
      const obstacles = cards.filter(({ id, bounds }) => id !== bundle.soundId && bounds.left < x && bounds.right > from.x)
        .map(({ bounds }) => bounds);
      const blocked = obstacles.map(card => ({ top: card.top - 5, bottom: card.bottom + 5 }));
      blocked.push(...approaches.filter(approach => approach.right > from.x && approach.left < x)
        .map(approach => ({ top: approach.y - 8, bottom: approach.y + 8 })));
      const candidates = [from.y, ...blocked.flatMap(band => [band.top, band.bottom])];
      const y = candidates.filter(y => y >= top && y <= bottom && blocked.every(band => y <= band.top || y >= band.bottom))
        .sort((a, b) => Math.abs(a - from.y) - Math.abs(b - from.y))[0] ?? from.y;
      const lead = Math.min(from.x + 18, (from.x + x) / 2,
        ...obstacles.filter(card => card.left > from.x).map(card => card.left));
      approaches.push({ left: from.x, right: x, y });
      return { ...bundle, track: { x, y, lead } };
    });
  }
  function listWirePath(from, to, { x, y, lead }) {
    let d = `M${from.x},${from.y}`;
    if (y !== from.y) {
      const middle = (from.x + lead) / 2;
      d += ` C${middle},${from.y} ${middle},${y} ${lead},${y}`;
    }
    if (to.y === y) return `${d} L${to.x},${to.y}`;
    const radius = Math.max(0, Math.min(8, x - (y === from.y ? from.x : lead), to.x - x, Math.abs(to.y - y) / 2));
    const turn = Math.sign(to.y - y) * radius;
    return `${d} L${x - radius},${y} Q${x},${y} ${x},${y + turn} L${x},${to.y - turn} Q${x},${to.y} ${x + radius},${to.y} L${to.x},${to.y}`;
  }
  function maskWiresBehindCards(svg) {
    if (!svg.querySelector('path')) return;
    const field = viewport.getBoundingClientRect();
    const cards = Array.from(cardElements.values(), card => card.getBoundingClientRect())
      .filter(card => card.width && card.height && card.right > field.left && card.left < field.right && card.bottom > field.top && card.top < field.bottom);
    if (!cards.length) return;
    const dimensions = ({ x, y, width, height }) => `x="${x}" y="${y}" width="${width}" height="${height}"`;
    // Keep wires out of the card surface even while its opacity changes.
    svg.insertAdjacentHTML('afterbegin', `<defs>
      <clipPath id="wire-card-field"><rect ${dimensions(field)}/></clipPath>
      <mask id="wire-card-mask" maskUnits="userSpaceOnUse" x="0" y="0" width="100%" height="100%" style="forced-color-adjust: none">
        <rect width="100%" height="100%" fill="white"/>
        <g clip-path="url(#wire-card-field)" fill="black">
          ${cards.map(card => `<rect ${dimensions(card)} style="rx: var(--radius)"/>`).join('')}
        </g>
      </mask>
    </defs>`);
    svg.setAttribute('mask', 'url(#wire-card-mask)');
  }
  function drawWires() {
    wireFrame = null;
    const svg = $('#wires');
    svg.classList.toggle('has-selection', selectedSounds.size > 0);
    svg.removeAttribute('mask');
    svg.replaceChildren();
    if (activeView !== 'stand') return;
    let standClip = null;
    let listClip = null;
    function clipListWire() {
      if (listClip) return;
      const namespace = 'http://www.w3.org/2000/svg';
      const definitions = document.createElementNS(namespace, 'defs');
      listClip = document.createElementNS(namespace, 'clipPath');
      listClip.id = 'list-wire-clip'; listClip.setAttribute('clipPathUnits', 'userSpaceOnUse');
      for (const node of [viewport, $('#slot-list')]) {
        const bounds = node.getBoundingClientRect();
        const rectangle = document.createElementNS(namespace, 'rect');
        for (const key of ['x', 'y', 'width', 'height']) rectangle.setAttribute(key, bounds[key]);
        listClip.append(rectangle);
      }
      definitions.append(listClip); svg.prepend(definitions);
    }
    function clipStandWire() {
      if (standClip) return;
      const namespace = 'http://www.w3.org/2000/svg';
      const definitions = document.createElementNS(namespace, 'defs');
      standClip = document.createElementNS(namespace, 'clipPath');
      standClip.id = 'stand-wire-clip';
      standClip.setAttribute('clipPathUnits', 'userSpaceOnUse');
      const stand = $('#game-host').getBoundingClientRect();
      const field = viewport.getBoundingClientRect();
      const bridge = { x: stand.right, y: Math.min(stand.top, field.top), width: Math.max(0, field.left - stand.right), height: Math.max(stand.bottom, field.bottom) - Math.min(stand.top, field.top) };
      for (const bounds of [stand, field, bridge]) {
        if (!bounds.width || !bounds.height) continue;
        const rectangle = document.createElementNS(namespace, 'rect');
        for (const key of ['x', 'y', 'width', 'height']) rectangle.setAttribute(key, bounds[key]);
        standClip.append(rectangle);
      }
      definitions.append(standClip); svg.prepend(definitions);
    }
    function path(from, to, color, { selected = false, filtered = false, pending = false, port, offscreen = false, track, layer = svg } = {}) {
      const line = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      if (track) {
        line.setAttribute('d', listWirePath(from, to, track));
        if (offscreen) {
          clipListWire(); line.setAttribute('clip-path', 'url(#list-wire-clip)');
        }
      } else if (port) {
        // Descending lanes nest the leftmost wire below wires from ports to its right.
        const row = Array.from(document.querySelectorAll('#game-host .port--input')).map(node => ({ node, bounds: node.getBoundingClientRect() }))
          .filter(({ bounds }) => bounds.height && Math.abs(bounds.y + bounds.height / 2 - to.y) < 1)
          .sort((left, right) => left.bounds.x - right.bounds.x);
        const index = row.findIndex(entry => entry.node === port);
        const railY = to.y + 10 + (row.length - index - 1) * 3;
        const gateX = $('#game-host').getBoundingClientRect().right + 6;
        const curve = Math.min(180, Math.max(0, from.x - gateX) * .45);
        line.setAttribute('d', `M${from.x},${from.y} C${from.x - curve},${from.y} ${gateX + curve},${railY} ${gateX},${railY} L${to.x + 6},${railY} L${to.x},${to.y}`);
        clipStandWire();
        line.setAttribute('clip-path', 'url(#stand-wire-clip)');
      } else {
        const direction = to.x >= from.x ? 1 : -1;
        const curve = Math.min(180, Math.max(60, Math.abs(to.x - from.x) * .45));
        line.setAttribute('d', `M${from.x},${from.y} C${from.x + direction * curve},${from.y} ${to.x - direction * curve},${to.y} ${to.x},${to.y}`);
      }
      if (port) line.dataset.event = port.dataset.event;
      line.setAttribute('stroke', 'currentColor');
      line.style.color = color;
      line.classList.toggle('is-selected', selected); line.classList.toggle('wire-preview', pending);
      line.classList.toggle('is-filtered-out', filtered);
      line.classList.toggle('wire-offscreen', offscreen);
      layer.append(line);
    }
    const listBundles = new Map();
    if (state.wiresVisible) for (const [eventId, soundId] of Object.entries(state.assignments)) {
      const sound = soundById(soundId);
      const card = cardElements.get(soundId);
      const from = centerVisible(card?.querySelector('.port--output'));
      if (!from || !sound) continue;
      const candidates = Array.from(document.querySelectorAll(`.port--input[data-event="${eventId}"]`));
      candidates.sort((a, b) => {
        const preferred = endpointPreference.get(eventId) || 'stand';
        const rank = port => (port.closest('#slot-list') ? 'list' : 'stand') === preferred ? 0 : 1;
        return rank(a) - rank(b);
      });
      const visible = candidates.map(port => ({ port, point: centerVisible(port) })).find(entry => entry.point);
      const target = visible || candidates.map(port => ({ port, point: offscreenEndpoint(port) })).find(entry => entry.point);
      if (!target) continue;
      const { port, point } = target;
      const selected = selectedSounds.has(soundId);
      const color = soundColor(sound, selected ? 'accent' : 'wire');
      const filtered = card.classList.contains('is-filtered-out');
      const offscreen = !visible;
      if (port.closest('#slot-list')) {
        if (!listBundles.has(soundId)) listBundles.set(soundId, { soundId, from, color, selected, filtered, wires: [] });
        listBundles.get(soundId).wires.push({ port, point, offscreen });
      } else if (eventId !== wireOriginEvent) {
        path(from, point, color, { selected, filtered, port, offscreen });
      }
    }
    const bundles = layoutListWires(Array.from(listBundles.values()));
    for (const { from, color, selected, filtered, wires, track } of bundles.sort((a, b) => a.selected - b.selected)) {
      const layer = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      layer.classList.add('wire-bundle');
      layer.classList.toggle('is-selected', selected);
      layer.classList.toggle('is-filtered-out', filtered);
      for (const { port, point, offscreen } of wires) {
        // Keep the other routes in place while the original assignment follows the pointer.
        if (port.dataset.event !== wireOriginEvent) path(from, point, color, { selected, filtered, port, offscreen, track, layer });
      }
      if (layer.childElementCount) svg.append(layer);
    }
    if (wireSound && wirePoint) {
      const from = centerVisible(cardElements.get(wireSound)?.querySelector('.port--output'));
      if (from) path(from, wirePoint, soundColor(soundById(wireSound)), { selected: true, pending: true });
    }
    maskWiresBehindCards(svg);
  }
  document.addEventListener('scroll', scheduleWires, true);
  new ResizeObserver(() => { updateCanvasSize(); scheduleWires(); }).observe(viewport);
  window.addEventListener('resize', scheduleWires);
  function updateWorkspaceSettings() {
    // Projects saved before these settings existed retain the previous defaults.
    state.wiresVisible ??= true;
    state.snapToGrid ??= false;
    wireToggle.setAttribute('aria-pressed', String(state.wiresVisible));
    snapToggle.setAttribute('aria-pressed', String(state.snapToGrid));
    document.body.classList.toggle('wires-hidden', !state.wiresVisible);
    scheduleWires();
  }
  wireToggle.addEventListener('click', () => {
    if (workspaceBusy() || gesture) return;
    state.wiresVisible = !state.wiresVisible;
    updateWorkspaceSettings();
    changed();
  });
  snapToggle.addEventListener('click', () => {
    if (workspaceBusy() || gesture) return;
    state.snapToGrid = !state.snapToGrid;
    updateWorkspaceSettings();
    changed();
  });
  $('#mute').addEventListener('click', () => {
    muted = !muted; player.setMuted(muted); stopPreview();
    $('#mute').setAttribute('aria-pressed', String(muted));
    $('#mute').setAttribute('aria-label', muted ? 'Unmute audio' : 'Mute audio');
    $('#mute').title = muted ? 'Unmute audio' : 'Mute audio';
  });
  $('#stop-all').addEventListener('click', () => { stand.stopAttention(); stopPreview(); player.stopAll(); });

  function renderExport() {
    const tbody = $('#export-rows');
    for (const event of core.EVENTS) {
      const tr = element('tr'); tr.dataset.event = event.id;
      const name = element('td', '', event.label);
      const key = element('td', 'export-event-key', event.id);
      const source = element('td');
      const custom = element('td');
      const input = element('input'); input.type = 'text'; input.spellcheck = false;
      input.placeholder = event.id;
      input.setAttribute('aria-label', `Filename for ${event.id}`);
      input.addEventListener('input', () => {
        state.overrides[event.id] = input.value;
        updateExport(); changed({ record: false });
      });
      input.addEventListener('change', () => {
        const trimmed = input.value.trim(); input.value = trimmed;
        if (trimmed) state.overrides[event.id] = trimmed; else delete state.overrides[event.id];
        updateExport(); changed();
      });
      const error = element('span', 'export-error');
      error.id = `export-error-${event.id}`;
      input.setAttribute('aria-describedby', error.id);
      custom.append(input, error);
      const output = element('td');
      const status = element('td', 'export-status');
      const readyIcon = SFXIcons.create('lucide-check');
      readyIcon.removeAttribute('aria-hidden');
      readyIcon.setAttribute('role', 'img');
      readyIcon.setAttribute('aria-label', 'Ready');
      const statusText = document.createTextNode('');
      status.append(readyIcon, statusText);
      tr.append(name, key, source, custom, output, status); tbody.append(tr);
      exportElements.set(event.id, { input, error, source, output, status, statusText });
    }
  }
  function updateExport() {
    const rows = core.getExportRows(state.sounds, state.assignments, state.overrides, state.silentEvents);
    const labels = { unassigned: 'Unassigned', silent: 'Keep silent', missing: 'File unavailable', invalid: 'Invalid filename' };
    for (const row of rows) {
      const nodes = exportElements.get(row.eventId);
      if (!nodes) continue;
      if (document.activeElement !== nodes.input) nodes.input.value = state.overrides[row.eventId] || '';
      nodes.input.setAttribute('aria-invalid', String(row.status === 'invalid'));
      nodes.source.textContent = row.sourceName || '—';
      nodes.output.textContent = row.outputName || '—';
      nodes.output.classList.toggle('output-name', Boolean(row.outputName));
      nodes.error.textContent = row.error;
      nodes.statusText.data = labels[row.status] ?? '';
      nodes.status.className = `export-status export-status--${row.status}`;
    }
    const invalidCount = rows.filter(row => row.status === 'invalid' || row.status === 'missing').length;
    $('#export-summary').textContent = invalidCount ? 'Fix the errors in the table before exporting.' : '';
    return rows;
  }
  function updateModeControls() {
    for (const controls of document.querySelectorAll('[data-view-controls]')) {
      controls.inert = controls.dataset.viewControls !== activeView;
    }
    $('#mode-help-button').setAttribute('aria-label', `Help for ${viewNames[activeView]}`);
    $('#mode-help-button').title = `Help for ${viewNames[activeView]}`;
  }
  if (!('closedBy' in HTMLDialogElement.prototype)) {
    for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
      dialog.removeAttribute('closedby');
      let backdropPointerDown = false;
      const onBackdrop = event => {
        if (event.target !== dialog) return false;
        const box = dialog.getBoundingClientRect();
        return event.clientX < box.left || event.clientX >= box.right || event.clientY < box.top || event.clientY >= box.bottom;
      };
      dialog.addEventListener('pointerdown', event => { backdropPointerDown = event.button === 0 && onBackdrop(event); });
      dialog.addEventListener('pointercancel', () => { backdropPointerDown = false; });
      dialog.addEventListener('click', event => {
        const dismiss = dialog.open && backdropPointerDown && onBackdrop(event);
        backdropPointerDown = false;
        if (!dismiss) return;
        if (dialog.requestClose) dialog.requestClose();
        else if (dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) dialog.close();
      });
    }
  }
  $('#mode-help-button').addEventListener('click', () => {
    if (projectBusy || $('#mode-help').open) return;
    if (gesture) finishGesture({ pointerId: gesture.pointerId }, true);
    hideCardInfo(); cancelWire(); closeAssignmentMenu();
    $('#mode-help-heading').textContent = `${viewNames[activeView]} help`;
    for (const section of document.querySelectorAll('[data-help-view]')) section.hidden = section.dataset.helpView !== activeView;
    $('#mode-help').showModal();
  });
  function setView(view) {
    if (projectBusy) return;
    if (gesture?.type === 'pan') finishGesture({ pointerId: gesture.pointerId }, true);
    clearSpacePan();
    hideCardInfo();
    if (view !== 'stand') { stand.stopAttention(); cancelAudition(); }
    if (activeView === 'game' && view !== 'game') { stopPreview(); player.stopAll(); }
    activeView = view;
    cancelWire();
    closeAssignmentMenu();
    $('#stand-view').hidden = view !== 'stand'; $('#export-view').hidden = view !== 'export'; $('#game-view').hidden = view !== 'game';
    updateModeControls();
    game.setActive(view === 'game');
    for (const button of document.querySelectorAll('[data-view]')) {
      const active = button.dataset.view === view;
      button.classList.toggle('is-active', active);
      if (active) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current');
    }
    if (view === 'export') updateExport();
    scheduleWires();
  }
  for (const button of document.querySelectorAll('[data-view]')) button.addEventListener('click', () => setView(button.dataset.view));
  $('.brand').addEventListener('click', event => { event.preventDefault(); setView('stand'); });
  renderExport();
  function download(blob, name) {
    const url = URL.createObjectURL(blob);
    const anchor = element('a'); anchor.href = url; anchor.download = name;
    document.body.append(anchor); anchor.click(); anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  function setProjectBusy(value) {
    projectBusy = value;
    $('main').inert = value;
    $('.app-header').inert = value;
    $('#add-files').disabled = value || importing || !ready;
    updateHistoryTools();
  }
  async function saveProject() {
    if (workspaceBusy() || gesture) return false;
    if (document.activeElement?.matches('.export-table input')) document.activeElement.blur();
    setProjectBusy(true);
    try {
      const snapshot = SFXProject.capture(state);
      download(await SFXProject.encode(snapshot), 'project.sfxproj');
      projectBaseline = snapshot;
      updateProjectSave(SFXProject.capture(state));
      notify('The project file is ready to download.');
      return true;
    } catch (error) { notify(error.message, true); return false; }
    finally { setProjectBusy(false); }
  }
  projectSaveButton.addEventListener('click', () => void saveProject());
  document.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.isComposing || !event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    if (event.key.toLowerCase() !== 's' && event.code !== 'KeyS') return;
    event.preventDefault();
    if (!event.repeat && !document.querySelector('dialog[open]')) void saveProject();
  });
  $('#open-project').addEventListener('click', () => { if (!workspaceBusy()) $('#project-input').click(); });
  async function openProject(file) {
    if (!file || workspaceBusy()) return;
    cancelAudition(); hideCardInfo();
    setProjectBusy(true);
    let decoded;
    try {
      decoded = await SFXProject.decode(file);
      // Container integrity does not prove that a target browser can decode audio.
      for (const sound of decoded.sounds) {
        Object.assign(sound, await player.decode(sound.blob), { loading: false, available: true });
        sound.position.x = Math.max(8, Math.min(5000, sound.position.x));
        sound.position.y = Math.max(8, Math.min(15000, sound.position.y));
      }
    } catch (error) { notify(`Could not open project: ${error.message}`, true, 9000); return; }
    finally { setProjectBusy(false); }
    if (state.sounds.length || Object.keys(state.assignments).length || Object.keys(state.overrides).length || state.silentEvents.length || !state.wiresVisible || !state.snapToGrid) {
      pendingProject = decoded;
      $('#project-replace-dialog').returnValue = '';
      $('#project-replace-dialog').showModal();
    } else replaceProject(decoded);
  }
  function replaceProject(decoded) {
    const previous = SFXProject.capture(state);
    const selection = new Set(selectedSounds);
    const scroll = { x: viewport.scrollLeft, y: viewport.scrollTop };
    try { restoreWorkspace(decoded); }
    catch (error) {
      restoreWorkspace(previous);
      setSelection(selection);
      viewport.scrollTo(scroll.x, scroll.y);
      updateHistoryTools();
      notify(`Could not open project: ${error.message} Your previous workspace has been restored.`, true, 9000);
      return;
    }
    history.reset(); historyState = SFXProject.capture(state);
    projectBaseline = historyState;
    changed();
    notify('Project opened. Audio and assignments restored.');
  }
  $('#project-input').addEventListener('change', event => { void openProject(event.target.files[0]); event.target.value = ''; });
  $('#project-replace-dialog').addEventListener('close', async () => {
    const dialog = $('#project-replace-dialog');
    const choice = dialog.returnValue;
    dialog.returnValue = '';
    const decoded = pendingProject; pendingProject = null;
    if (!decoded || !['open', 'save'].includes(choice)) return;
    if (choice === 'save' && !await saveProject()) return;
    replaceProject(decoded);
  });
  $('#export-bundle').addEventListener('click', async () => {
    if (workspaceBusy()) return;
    const button = $('#export-bundle'); button.disabled = true;
    try {
      const snapshot = SFXProject.capture(state);
      download(await core.makeBundle(snapshot), 'sfx-bundle.zip');
      notify('The bundle with audio, CSV and JSON is ready to download.');
    } catch (error) { notify(error.message, true); }
    finally { button.disabled = false; }
  });
  function exportEntries() {
    const rows = updateExport();
    const errors = rows.filter(row => row.status === 'invalid' || row.status === 'missing');
    if (errors.length) throw new Error(`Fix the issues before exporting: ${errors[0].label}. ${errors[0].error}`);
    const entries = rows.filter(row => row.status === 'ready').map(row => ({ name: row.outputName, blob: soundById(row.soundId).blob }));
    if (!entries.length) throw new Error('No sounds assigned yet. Connect a card to at least one event.');
    return entries;
  }
  $('#export-csv').addEventListener('click', () => {
    download(new Blob([core.toCsv(updateExport())], { type: 'text/csv;charset=utf-8' }), 'sfx-mapping.csv');
    notify('The table is ready to download.');
  });
  $('#export-zip').addEventListener('click', async () => {
    const button = $('#export-zip');
    try {
      const entries = exportEntries(); button.disabled = true;
      download(await core.makeZip(entries), 'sfx-sounds.zip');
      notify(`Audio archive ready: ${entries.length} files.`);
    } catch (error) { notify(error.message, true); }
    finally { button.disabled = false; }
  });
  $('#export-folder').addEventListener('click', async () => {
    let entries;
    try { entries = exportEntries(); }
    catch (error) { notify(error.message, true); return; }
    if (!canExportFolder) { notify('Folder selection is unavailable here. Download the audio ZIP instead.', true); return; }
    const button = $('#export-folder'); button.disabled = true;
    try {
      const directory = await window.showDirectoryPicker({ mode: 'readwrite', id: 'sfx-export' });
      const result = await core.exportToDirectory(directory, entries);
      notify(`Saved ${result.writtenFiles.length} files to “${directory.name}”.`);
    } catch (error) {
      if (error.name === 'AbortError') notify('Save cancelled.');
      else notify(`${error.message}${error.pendingFiles?.length ? ` Not saved: ${error.pendingFiles.join(', ')}` : ''} Download the ZIP if needed.`, true, 14000);
    } finally { button.disabled = false; }
  });
  if (!canExportFolder) {
    $('#export-folder').disabled = true;
    $('#export-folder').title = 'Folder selection is unavailable in this browser or embedded view. Use ZIP instead.';
  }
  window.addEventListener('beforeunload', event => {
    if (importing || (canSave && savedRevision < revision)) { event.preventDefault(); event.returnValue = ''; }
  });
  async function initialize() {
    $('#add-files').disabled = true;
    let migrated = false;
    try {
      const restored = await store.load();
      if (restored) {
        const tabs = core.migrateTabEvents(restored);
        const buttons = core.migrateButtonEvents(tabs.state);
        const menu = core.migrateMenuEvents(buttons.state);
        state = menu.state;
        state.silentEvents ??= [];
        migrated = tabs.changed || buttons.changed || menu.changed;
        if (tabs.conflict || buttons.conflict || menu.conflict) {
          notify('Shared events updated. Review the assignments: conflicting legacy assignments were preserved in the project data, and sounds remain in the field.', true, 12000);
        }
      }
      for (const sound of state.sounds) {
        sound.position.x = Math.max(8, Math.min(5000, sound.position.x));
        sound.position.y = Math.max(8, Math.min(15000, sound.position.y));
        sound.loading = false;
        if (!sound.blob) sound.available = false;
        renderCard(sound);
      }
      canSave = true;
      setSaveState('ready');
    } catch (error) {
      canSave = false;
      setSaveState('unavailable');
      notify(`${error.message} You can keep working in this tab and export the result.`, true, 12000);
    } finally {
      ready = true; $('#add-files').disabled = false;
      updateWorkspaceSettings();
      historyState = SFXProject.capture(state);
      projectBaseline = historyState;
      updateAssignments(); updateCanvasSize();
      if (migrated && canSave) changed();
    }
  }
  SFXPanels.mount({
    onBeforeChange() { layoutEditing = true; cancelWire(); },
    onLayout() {
      if ($('.panel--game').hidden) stand.stopAttention();
      layoutEditing = false; updateCanvasSize(); scheduleWires();
    }
  });
  void initialize();
})();
