(() => {
  'use strict';
  const eventLogLimit = 10;
  const rewardAttentionEvent = 'ui_button_attention';
  const rewardAttentionInterval = 1500;
  const notificationDuration = 2000;
  const settingControlSelector = '[data-play-setting], [data-play-action="select"]';
  const qualityLevels = ['Low', 'Medium', 'High', 'Ultra'];
  let instance = 0;

  function capturePointer(control, canStart, start, end) {
    control.addEventListener('pointerdown', event => {
      if (event.button !== 0 || !event.isPrimary || !canStart()) return;
      event.preventDefault();
      control.focus({ preventScroll: true });
      control.setPointerCapture(event.pointerId);
      start(event);
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      control.addEventListener(type, end);
    }
  }

  function mountScanner(card, { send, canInteract, setRevealed, onComplete, onRelease }) {
    const scan = card.querySelector('.play-scan');
    const status = card.querySelector('.play-scan-status');
    const holdDuration = 1000;
    let hold = null;
    let holdFrame = 0;

    function stopCardMotion() {
      delete card.dataset.scanning;
      card.style.removeProperty('--play-card-charge');
    }

    function updateHold() {
      const progress = Math.min(1, (performance.now() - hold.start) / holdDuration);
      scan.style.setProperty('--hold-progress', `${progress * 100}%`);
      card.style.setProperty('--play-card-charge', progress);
      if (progress >= .5 && !hold.passedThreshold) {
        hold.passedThreshold = true;
        send('ui_hold_progress');
      }
      if (progress === 1 && !hold.complete) {
        hold.complete = true;
        stopCardMotion();
        setRevealed(true);
        status.textContent = '';
        send('ui_hold_complete');
        onComplete();
      }
    }

    function drawHold() {
      updateHold();
      if (!hold.complete) holdFrame = requestAnimationFrame(drawHold);
    }

    function startHold(input) {
      hold = { ...input, start: performance.now(), passedThreshold: false, complete: false };
      setRevealed(false);
      card.dataset.scanning = '';
      status.textContent = 'Scanning…';
      send('ui_hold_start');
      holdFrame = requestAnimationFrame(drawHold);
    }

    function finishHold({ released = false, notify = true } = {}) {
      cancelAnimationFrame(holdFrame);
      if (released && !hold.complete) updateHold();
      const { pointerId, complete } = hold;
      hold = null;
      stopCardMotion();
      scan.style.removeProperty('--hold-progress');
      if (pointerId !== undefined && scan.hasPointerCapture(pointerId)) scan.releasePointerCapture(pointerId);
      if (complete) onRelease();
      else {
        status.textContent = notify ? 'Scan canceled.' : '';
        if (notify) send('ui_hold_cancel');
      }
    }

    function cancel(notify = false) {
      if (!hold) return false;
      finishHold({ notify });
      return true;
    }

    capturePointer(scan, () => !hold && canInteract(), event => startHold({ pointerId: event.pointerId }), event => {
      if (event.pointerId === hold?.pointerId) finishHold({ released: event.type === 'pointerup' });
    });
    scan.addEventListener('keydown', event => {
      if (!canInteract() || event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      if (!event.repeat && !hold) startHold({ key: event.key });
    });
    scan.addEventListener('keyup', event => {
      if (event.key === hold?.key) {
        event.preventDefault();
        finishHold({ released: true });
      }
    });
    scan.addEventListener('blur', () => { if (hold?.key) cancel(); });
    return { cancel, isHolding: () => hold !== null };
  }

  const cardArt = kind => `<div class="play-cards__art" aria-hidden="true">
    <div class="play-cards__light"></div>
    <div class="play-cards__card">
      <div class="play-cards__faces">
        <div class="play-cards__face play-cards__face--back"></div>
        <div class="play-cards__face play-cards__face--front">${SFXIcons.notifications[kind]}</div>
      </div>
    </div>
  </div>`;

  const inventoryColumns = 4;
  const inventoryItems = {
    'pack-1': { name: 'Healing tonic', count: 3, kind: 'tonic', icon: '<path d="M9 3h6v4H9zM10 7v3l-5 5a4 4 0 0 0 3 6h8a4 4 0 0 0 3-6l-5-5V7M6 16h12"/>' },
    'pack-3': { name: 'Field map', kind: 'map', icon: '<path d="m3 5 6-2 6 2 6-2v16l-6 2-6-2-6 2zM9 3v16m6-14v16M6 10v3m6-2v2"/>' },
    'pack-6': { name: 'Rations', count: 2, kind: 'rations', icon: '<path d="m4 8 8-4 8 4v10l-8 3-8-3zM4 8l8 3 8-3m-8 3v10M8 6l8 4v4"/>' },
    'belt-1': { name: 'Iron key', kind: 'key', icon: '<path d="M15.5 3a5.5 5.5 0 0 0-5.2 7.3L3 17.6V21h4v-3h3v-3l1.7-1.7A5.5 5.5 0 1 0 15.5 3z"/><circle cx="16.5" cy="7.5" r="1.5"/>' },
    'belt-3': { name: 'Torch', count: 2, kind: 'torch', icon: '<path d="M13 3c0 3-4 4-4 7a3 3 0 0 0 6 0c0-1.4-1-2.6-2-3m-5 7h8m-7 0 1.5 7h3l1.5-7"/>' }
  };

  function inventoryGrid(id, label, prefix, count) {
    const headingId = `${id}-${prefix}`;
    const slots = Array.from({ length: count }, (_, index) => {
      const item = inventoryItems[`${prefix}-${index + 1}`];
      if (prefix === 'belt' && index === count - 1) {
        return `<div class="play-inventory__slot" role="group" tabindex="-1" aria-disabled="true" data-slot-label="${label} slot ${index + 1}">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <rect x="6" y="10" width="12" height="10" rx="1"/><path d="M9 10V7a3 3 0 0 1 6 0v3m-3 4v2"/>
          </svg>
        </div>`;
      }
      return `<div class="play-inventory__slot" role="group" tabindex="-1" data-slot-label="${label} slot ${index + 1}">${item ? `
        <button type="button" class="play-item" data-kind="${item.kind}" data-name="${item.name}" aria-label="${item.name}${item.count ? `, quantity ${item.count}` : ''}">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${item.icon}</svg>
          <span>${item.name}</span>${item.count ? `<small>${item.count}</small>` : ''}
        </button>` : ''}</div>`;
    }).join('');
    return `<section class="play-inventory__section" aria-labelledby="${headingId}">
      <h3 id="${headingId}">${label}</h3>
      <div class="play-inventory__grid">${slots}</div>
    </section>`;
  }

  function mountInventory(dialog, { send, canInteract }) {
    const contents = dialog.querySelector('.play-inventory__contents');
    const status = dialog.querySelector('.play-inventory__status');
    const slots = [...contents.querySelectorAll('.play-inventory__slot')];
    const homes = [...contents.querySelectorAll('.play-item')].map(item => [item, item.parentElement]);
    let drag = null;
    let target = null;

    function isLocked(slot) {
      return slot.getAttribute('aria-disabled') === 'true';
    }

    function isBlocked(slot, item) {
      return isLocked(slot) || (slot.firstElementChild !== null && slot.firstElementChild !== item);
    }

    function updateSlot(slot) {
      const occupant = isLocked(slot) ? 'locked' : slot.firstElementChild?.getAttribute('aria-label') || 'empty';
      slot.setAttribute('aria-label', `${slot.dataset.slotLabel}, ${occupant}`);
    }

    function markSlot(slot) {
      if (target === slot) return;
      target?.classList.remove('is-targeted', 'is-blocked');
      target = slot;
      if (target) {
        target.classList.add('is-targeted');
        if (isBlocked(target, drag.item)) target.classList.add('is-blocked');
      }
    }

    function slotAt(event) {
      const slot = document.elementFromPoint(event.clientX, event.clientY)?.closest('.play-inventory__slot');
      return slots.includes(slot) ? slot : null;
    }

    function startDrag(item, input = {}) {
      drag = { item, ...input };
      contents.dataset.dragging = input.pointerId === undefined ? 'keyboard' : 'pointer';
      status.textContent = '';
      send('ui_drag_start');
    }

    function finishDrag(slot, restoreFocus = false, notify = true) {
      const { item, pointerId } = drag;
      const origin = item.parentElement;
      drag = null;
      delete contents.dataset.dragging;
      markSlot(null);
      item.classList.remove('is-held');
      item.style.removeProperty('translate');
      if (pointerId !== undefined && item.hasPointerCapture(pointerId)) item.releasePointerCapture(pointerId);
      if (!slot || slot === origin) {
        status.textContent = notify ? 'Move canceled.' : '';
      } else if (isBlocked(slot, item)) {
        status.textContent = `${slot.dataset.slotLabel} is ${isLocked(slot) ? 'locked' : 'occupied'}.`;
        send('ui_drop_invalid');
      } else {
        slot.append(item);
        updateSlot(origin);
        updateSlot(slot);
        status.textContent = `${item.dataset.name} moved to ${slot.dataset.slotLabel.toLowerCase()}.`;
        send('ui_drop_valid');
      }
      if (restoreFocus) item.focus({ preventScroll: true });
    }

    function cancel(restoreFocus = false) {
      if (!drag) return false;
      finishDrag(null, restoreFocus, restoreFocus);
      return true;
    }

    for (const [item] of homes) {
      capturePointer(item, () => !drag && canInteract(), event => {
        startDrag(item, { pointerId: event.pointerId, x: event.clientX, y: event.clientY });
        item.classList.add('is-held');
      }, event => {
        if (event.pointerId === drag?.pointerId) finishDrag(event.type === 'pointerup' ? slotAt(event) : null);
      });
      item.addEventListener('pointermove', event => {
        if (event.pointerId !== drag?.pointerId) return;
        item.style.translate = `${event.clientX - drag.x}px ${event.clientY - drag.y}px`;
        markSlot(slotAt(event));
      });
    }

    dialog.addEventListener('keydown', event => {
      if (!canInteract() || event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === 'Escape') {
        if (event.repeat || cancel(true)) event.preventDefault();
        return;
      }
      if (!contents.contains(event.target) || drag?.pointerId !== undefined) return;
      if (event.key === 'Enter') {
        event.preventDefault();
        if (event.repeat) return;
        if (drag) finishDrag(target, true);
        else if (event.target.matches('.play-item')) {
          startDrag(event.target);
          markSlot(event.target.parentElement);
          target.focus();
        }
      } else if (drag) {
        const index = slots.indexOf(target);
        const column = index % inventoryColumns;
        const step = {
          ArrowUp: -inventoryColumns, ArrowDown: inventoryColumns,
          ArrowLeft: column > 0 ? -1 : 0, ArrowRight: column < inventoryColumns - 1 ? 1 : 0
        }[event.key];
        if (step === undefined) return;
        event.preventDefault();
        const next = slots[index + step];
        if (next && next !== target) {
          markSlot(next);
          next.focus();
        }
      }
    });
    contents.addEventListener('focusout', event => {
      if (drag && drag.pointerId === undefined && event.relatedTarget !== target) cancel();
    });
    slots.forEach(updateSlot);
    return {
      cancel,
      reset() {
        for (const [item, slot] of homes) slot.append(item);
        slots.forEach(updateSlot);
        status.textContent = '';
      }
    };
  }

  function create(host, { onEvent, onStopEvent = () => {}, onVolume = () => {} }) {
    const id = `sfx-play-${++instance}`;
    const abort = new AbortController();
    const { signal } = abort;
    const revealedCards = new Set();
    const settings = {
      volume: 100, sensitivity: 65, subtitles: true, hints: true, quality: 'High',
      music: 70, ambience: 80, dialogue: 90, footsteps: true, spatialAudio: true,
      objectiveMarkers: true, compass: true, interactionPrompts: true, itemLabels: true,
      navigationTrail: false, autosaveIndicator: true, cameraShake: true,
      shadows: true, reflections: true, foliage: true, fog: true, filmGrain: false, motionBlur: false
    };
    let active = false;
    let started = false;
    let screen = 'start';
    let loadingFrame = null;
    let settingsReturn = 'menu';
    let settingsTab = 'sound';
    let selectOpen = false;
    let sliderPointer = null;
    let lastSliderSound = -Infinity;
    let scanner = null;
    let rewardState = 'scan';
    let rewardReveal = null;
    let rewardAttentionTimer = null;
    let notificationTimer;
    const scrollStates = new WeakMap();
    const button = (action, label, { hover = 'ui_button_hover', attributes = '', primary = false } = {}) =>
      `<button type="button" class="play-button${primary ? ' play-button--primary' : ''}" data-play-action="${action}" data-play-hover="${hover}" ${attributes}>${label}</button>`;
    host.innerHTML = `<div class="play-scene" style="--play-log-limit: ${eventLogLimit}; --play-attention-period: ${rewardAttentionInterval}ms">
      <div class="play-content"></div>
      <div class="play-content play-content--outgoing" inert aria-hidden="true"></div>
      <p class="play-message" role="status" aria-atomic="true"></p>
      <div class="play-log-slot">
        <details class="play-log" ${matchMedia('(width > 640px)').matches ? 'open' : ''}>
          <summary>Event log</summary>
          <button type="button" class="play-log__clear" disabled>Clear</button>
          <ol aria-label="Recent game events"></ol>
          <p>No events yet</p>
        </details>
      </div>
      <dialog class="play-dialog" id="${id}-credits" aria-labelledby="${id}-credits-title" aria-describedby="${id}-credits-description" closedby="any">
        <h2 class="play-title" id="${id}-credits-title">Credits</h2>
        <ul class="play-credits__list" id="${id}-credits-description">
          <li>Captain Click — buttons</li>
          <li>Bleep McBoop — sound effects</li>
          <li>Professor Whoops — unintended features</li>
        </ul>
        <form method="dialog" class="play-dialog-actions"><button class="play-button" data-play-hover="ui_button_hover" data-play-sound="ui_close_click" autofocus>Close</button></form>
      </dialog>
      <dialog class="play-dialog" id="${id}-confirm-menu" aria-labelledby="${id}-confirm-menu-title" aria-describedby="${id}-confirm-menu-description" closedby="any">
        <h2 class="play-title" id="${id}-confirm-menu-title">Return to main menu?</h2>
        <p id="${id}-confirm-menu-description">You can resume this game with Continue.</p>
        <form method="dialog" class="play-dialog-actions">
          <button class="play-button" value="cancel" data-play-hover="ui_button_hover" data-play-sound="ui_close_click" autofocus>Cancel</button>
          <button class="play-button play-button--primary" value="return" data-play-hover="ui_button_hover" data-play-sound="ui_button_click">Return to menu</button>
        </form>
      </dialog>
      <dialog class="play-dialog play-inventory" id="${id}-inventory" aria-labelledby="${id}-inventory-title"
        aria-describedby="${id}-inventory-hint" closedby="any" style="--inventory-columns:${inventoryColumns}">
        <header class="play-inventory__header">
          <h2 class="play-title" id="${id}-inventory-title">Inventory</h2>
          <form method="dialog" class="play-dialog-actions">
            <button class="play-button play-inventory__close" aria-label="Close" data-play-hover="ui_button_hover" data-play-sound="ui_close_click" autofocus>${SFXIcons.markup('close')}</button>
          </form>
        </header>
        <p id="${id}-inventory-hint" hidden>Use Enter to grab or drop, arrow keys to select a slot, and Escape to cancel.</p>
        <div class="play-inventory__contents">
          ${inventoryGrid(id, 'Backpack', 'pack', inventoryColumns * 3)}
          ${inventoryGrid(id, 'Quick access', 'belt', inventoryColumns)}
        </div>
        <p class="play-inventory__status" aria-live="polite"></p>
      </dialog>
    </div>`;
    const root = host.querySelector('.play-scene');
    const content = root.querySelector('.play-content');
    const fade = root.querySelector('.play-content--outgoing');
    const message = root.querySelector('.play-message');
    const log = root.querySelector('.play-log');
    const eventLog = log.querySelector('ol');
    const clearLogButton = log.querySelector('.play-log__clear');
    const credits = root.querySelector(`#${id}-credits`);
    const confirmMenu = root.querySelector(`#${id}-confirm-menu`);
    const inventoryDialog = root.querySelector(`#${id}-inventory`);
    const dialogs = [credits, confirmMenu, inventoryDialog];
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    const listen = (target, type, handler, options = {}) => target.addEventListener(type, handler, { ...options, signal });
    listen(clearLogButton, 'click', () => {
      eventLog.replaceChildren();
      if (document.activeElement === clearLogButton) log.querySelector('summary').focus({ preventScroll: true });
      clearLogButton.disabled = true;
    });
    function send(eventId) {
      if (!active) return;
      const playback = onEvent(eventId);
      if (playback === undefined) return;
      const row = document.createElement('li');
      const event = document.createElement('code');
      const file = document.createElement('span');
      event.textContent = eventId;
      file.textContent = '—';
      row.append(event, file);
      eventLog.prepend(row);
      clearLogButton.disabled = false;
      const expiredRow = eventLog.children[eventLogLimit];
      if (log.open && !reducedMotion.matches) {
        const slide = row.animate([{ offset: 0, blockSize: '0px', opacity: 0 }], {
          duration: 180, easing: 'ease-out'
        });
        if (expiredRow) {
          // Keep the outgoing row visible until the new row pushes it past the clip edge.
          expiredRow.inert = true;
          slide.onfinish = () => expiredRow.remove();
        }
      } else {
        expiredRow?.remove();
      }
      if (typeof playback?.then === 'function') {
        file.textContent = '…';
        void playback.then(filename => {
          file.textContent = filename || '—';
          if (filename) file.title = filename;
        });
      }
    }
    const inventory = mountInventory(inventoryDialog, { send, canInteract: () => active && inventoryDialog.open });
    function moveFocus(target, key, options) {
      if (!target || target === document.activeElement) return;
      target.focus(options);
      if (key?.startsWith('Arrow') && target === document.activeElement) send('ui_focus_move');
    }
    function settingControls() {
      const panel = content.querySelector('.play-settings-panel:not([inert])');
      return [...panel.querySelectorAll(settingControlSelector)];
    }
    function panelScrollPosition(panel) {
      const top = panel.scrollTop;
      const bottom = panel.scrollHeight - panel.clientHeight;
      const boundary = top <= 1 ? 'top' : top >= bottom - 1 ? 'bottom' : null;
      return { top, bottom, boundary };
    }
    function focusSetting(control, key) {
      if (!control) return;
      const panel = control.closest('.play-settings-panel');
      const previousTop = panel.scrollTop;
      moveFocus(control, key, { preventScroll: true });
      control.closest('.play-setting').scrollIntoView({ block: 'nearest', inline: 'nearest' });
      const { top, boundary } = panelScrollPosition(panel);
      if (top !== previousTop) {
        // Revealing the focused row accompanies the focus event, not a scroll input.
        const lastSound = scrollStates.get(panel)?.lastSound ?? -Infinity;
        scrollStates.set(panel, { top, boundary, lastSound });
      }
    }
    const title = text => `<h2 class="play-title" tabindex="-1">${text}</h2>`;
    const check = (key, label, role = '') => `<label class="play-setting" for="${id}-${key}"><span>${label}</span><input id="${id}-${key}" type="checkbox" data-play-setting="${key}" ${role ? `role="${role}"` : ''} ${settings[key] ? 'checked' : ''}></label>`;
    const range = (key, label) => `<div class="play-setting play-setting--range"><div><label for="${id}-${key}">${label}</label><output for="${id}-${key}">${settings[key]}%</output></div><input id="${id}-${key}" type="range" min="0" max="100" value="${settings[key]}" style="--progress:${settings[key]}%" data-play-setting="${key}"></div>`;

    function setCardRevealed(card, kind, revealed) {
      if (revealed) {
        revealedCards.add(kind);
        card.dataset.revealed ??= '';
      } else {
        revealedCards.delete(kind);
        delete card.dataset.revealed;
      }
    }

    const revealedAttribute = kind => revealedCards.has(kind) ? ' data-revealed="restored"' : '';

    function stopRewardAttention() {
      if (rewardAttentionTimer === null) return;
      clearInterval(rewardAttentionTimer);
      rewardAttentionTimer = null;
      content.querySelector('[data-attention]')?.removeAttribute('data-attention');
      onStopEvent(rewardAttentionEvent);
    }

    function updateRewardAttention() {
      const available = rewardState === 'available';
      if ((!available && rewardState !== 'ready') || !active || document.hidden || screen !== 'playing' ||
          inventoryDialog.open || fade.firstElementChild) {
        stopRewardAttention();
        return;
      }
      if (rewardAttentionTimer !== null || (!available && scanner.isHolding())) return;
      const claim = content.querySelector('[data-play-action="claim-reward"]');
      if (!available) {
        const scan = content.querySelector('.play-scan');
        const restoreFocus = document.activeElement === scan;
        rewardState = 'available';
        scan.hidden = true;
        claim.hidden = false;
        content.querySelector('.play-world__objective-text').textContent = 'Claim the reward';
        if (restoreFocus) claim.focus({ preventScroll: true });
      }
      claim.dataset.attention = '';
      rewardAttentionTimer = setInterval(() => send(rewardAttentionEvent), rewardAttentionInterval);
      send(rewardAttentionEvent);
    }

    function revealReward(card) {
      rewardState = 'revealing';
      const animation = card.querySelector('.play-cards__card').getAnimations()
        .find(effect => effect.animationName === 'play-reward-reveal');
      rewardReveal = animation;
      function finish() {
        if (rewardState !== 'revealing' || rewardReveal !== animation) return;
        rewardReveal = null;
        rewardState = 'ready';
        updateRewardAttention();
      }
      if (animation) void animation.finished.then(finish, finish);
      else finish();
    }

    function claimReward(claim) {
      if (screen !== 'playing' || rewardState !== 'available' || inventoryDialog.open) return;
      const scan = content.querySelector('.play-scan');
      const restoreFocus = document.activeElement === claim;
      rewardState = 'scan';
      stopRewardAttention();
      claim.hidden = true;
      scan.hidden = false;
      content.querySelector('.play-world__objective-text').textContent = 'Reward claimed';
      if (restoreFocus) scan.focus({ preventScroll: true });
      send('ui_button_click');
      showNotification('success', 'Reward claimed: one certified space potato.');
    }

    function render() {
      const previousScreen = root.dataset.screen;
      selectOpen = false;
      hideNotification();
      if (screen !== 'playing' && screen !== 'pause') {
        scanner = null;
        if (message.parentElement !== root) fade.after(message);
      }
      root.dataset.screen = screen;
      if (screen === 'start') {
        content.innerHTML = `<section class="play-start">${title('SuperGame')}<button type="button" class="play-start__prompt" data-play-action="start" data-play-hover="ui_start_hover">Press to play</button></section>`;
      } else if (screen === 'loading') {
        content.innerHTML = `<section class="play-loading">
          <h2 class="play-title play-loading__title" id="${id}-loading-label" tabindex="-1">Loading game</h2>
          <progress class="play-loading__progress" aria-labelledby="${id}-loading-label" max="100" value="0"></progress>
        </section>`;
      } else if (screen === 'menu') {
        const sessionButton = started
          ? button('continue', 'Continue', { hover: 'ui_menu_hover' })
          : button('save', 'Save game', { attributes: 'aria-disabled="true"' });
        content.innerHTML = `<section class="play-main">${title('SuperGame')}<div class="play-main__actions">
          <div class="play-menu">${button('new', 'New game', { hover: 'ui_menu_hover', primary: true })}${sessionButton}${button('settings', 'Settings', { hover: 'ui_menu_hover' })}${button('exit', 'Exit', { hover: 'ui_menu_hover' })}</div>
          <div class="play-main__credits">${button('credits', 'Credits', { attributes: 'aria-haspopup="dialog"' })}</div>
        </div></section>`;
      } else if (screen === 'playing' || screen === 'pause') {
        const paused = screen === 'pause';
        if (previousScreen !== 'playing' && previousScreen !== 'pause') {
          // A rebuilt world shows previously revealed cards without replaying their animation.
          if (rewardState === 'revealing') {
            rewardReveal = null;
            rewardState = 'ready';
          }
          const canClaim = rewardState === 'available';
          const objective = canClaim ? 'Claim the reward'
            : rewardState === 'scan' && revealedCards.has('success') ? 'Reward claimed' : 'Reveal the reward card';
          content.innerHTML = `<section class="play-world">
            <div class="play-world__view">
              <header>
                <div class="play-world__objective" role="group" aria-labelledby="${id}-objective" tabindex="-1"><p class="play-world__objective-label" id="${id}-objective">Objective</p><p class="play-world__objective-text">${objective}</p></div>
              </header>
              <div class="play-world__cards">
                <section class="play-cards" aria-label="Loot cards">
                  <div class="play-cards__item" role="group" aria-label="Supply card"${revealedAttribute('info')}>
                    ${cardArt('info')}
                    ${button('reveal-supply', 'Open')}
                  </div>
                  <div class="play-cards__item play-cards__item--scanner" role="group" aria-label="Reward card"${revealedAttribute('success')}>
                    ${cardArt('success')}
                    <button type="button" class="play-button play-scan" ${canClaim ? 'hidden' : ''}>Hold to scan</button>
                    ${button('claim-reward', 'Claim reward', { attributes: canClaim ? '' : 'hidden' })}
                    <p class="play-scan-status" aria-live="polite"></p>
                  </div>
                  <div class="play-cards__item" role="group" aria-label="Quarantine card"${revealedAttribute('warning')}>
                    ${cardArt('warning')}
                    ${button('reveal-quarantine', 'Open')}
                  </div>
                </section>
                <div class="play-world__notice"></div>
              </div>
              <footer class="play-world__toolbar">
                ${button('pause', 'Pause <kbd class="play-button__key" aria-hidden="true">Esc</kbd>', { attributes: 'aria-keyshortcuts="Escape"' })}
                ${button('inventory', 'Inventory <kbd class="play-button__key" aria-hidden="true">I</kbd>', { attributes: `aria-keyshortcuts="I" aria-haspopup="dialog" aria-controls="${id}-inventory"` })}
              </footer>
            </div>
            <aside class="play-pause" aria-labelledby="${id}-pause-label">
              <header>${title('SuperGame')}<p class="play-pause__label" id="${id}-pause-label">Pause</p></header>
              <div class="play-menu">${button('resume', 'Resume game', { hover: 'ui_menu_hover', primary: true })}${button('pause-settings', 'Settings', { hover: 'ui_menu_hover' })}${button('main-menu', 'Main menu', { hover: 'ui_menu_hover', attributes: `aria-haspopup="dialog" aria-controls="${id}-confirm-menu"` })}</div>
            </aside>
          </section>`;
          content.querySelector('.play-world__notice').append(message);
          const rewardCard = content.querySelector('.play-cards__item--scanner');
          scanner = mountScanner(rewardCard, {
            send, canInteract: () => active && screen === 'playing' && rewardState === 'scan' && !inventoryDialog.open,
            setRevealed: revealed => {
              setCardRevealed(rewardCard, 'success', revealed);
              if (!revealed) content.querySelector('.play-world__objective-text').textContent = 'Reveal the reward card';
            },
            onComplete: () => revealReward(rewardCard),
            onRelease: updateRewardAttention
          });
        }
        content.querySelector('.play-world__view').inert = paused;
        content.querySelector('.play-pause').inert = !paused;
      } else if (screen === 'settings') {
        const tabs = [['sound', 'Audio'], ['interface', 'Interface'], ['video', 'Graphics']];
        content.innerHTML = `<section class="play-settings-screen"><div class="play-settings">${title('Settings')}<div class="play-tabs" role="tablist" aria-label="Game settings" aria-keyshortcuts="Q E">${tabs.map(([key, label]) => `<button type="button" role="tab" id="${id}-tab-${key}" aria-controls="${id}-panel-${key}" aria-selected="${settingsTab === key}" tabindex="${settingsTab === key ? 0 : -1}" data-play-tab="${key}" data-play-hover="ui_tab_hover">${label}</button>`).join('')}</div>
          <div class="play-settings-panels">
          <div class="play-settings-panel" role="tabpanel" id="${id}-panel-sound" aria-labelledby="${id}-tab-sound" aria-hidden="${settingsTab !== 'sound'}" ${settingsTab === 'sound' ? '' : 'inert'}>${range('volume', 'UI volume')}${range('music', 'Music volume')}${range('ambience', 'Ambient volume')}${range('dialogue', 'Dialogue volume')}${check('footsteps', 'Footstep sounds')}${check('spatialAudio', 'Spatial audio', 'switch')}</div>
          <div class="play-settings-panel" role="tabpanel" id="${id}-panel-interface" aria-labelledby="${id}-tab-interface" aria-hidden="${settingsTab !== 'interface'}" ${settingsTab === 'interface' ? '' : 'inert'}>${check('subtitles', 'Subtitles')}${check('hints', 'Hints', 'switch')}${range('sensitivity', 'Cursor sensitivity')}${check('objectiveMarkers', 'Objective markers')}${check('compass', 'Compass')}${check('interactionPrompts', 'Interaction prompts')}${check('itemLabels', 'Item labels')}${check('navigationTrail', 'Navigation trail')}${check('autosaveIndicator', 'Autosave indicator')}${check('cameraShake', 'Camera shake', 'switch')}</div>
          <div class="play-settings-panel" role="tabpanel" id="${id}-panel-video" aria-labelledby="${id}-tab-video" aria-hidden="${settingsTab !== 'video'}" ${settingsTab === 'video' ? '' : 'inert'}><div class="play-setting"><span id="${id}-quality-label">Graphics quality</span><div class="play-select"><button type="button" class="play-button" data-play-action="select" aria-labelledby="${id}-quality-label ${id}-quality-value" aria-expanded="false" aria-controls="${id}-quality-options" aria-haspopup="listbox"><span id="${id}-quality-value">${settings.quality}</span><svg class="play-select-chevron" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="m4 6 4 4 4-4"/></svg></button><div id="${id}-quality-options" class="play-options" role="listbox" aria-labelledby="${id}-quality-label" hidden>${qualityLevels.map(value => `<button type="button" role="option" aria-selected="${value === settings.quality}" tabindex="-1" data-play-quality="${value}">${value}</button>`).join('')}</div></div></div>${check('shadows', 'Dynamic shadows')}${check('reflections', 'Water reflections')}${check('foliage', 'Dense foliage')}${check('fog', 'Distance fog')}${check('filmGrain', 'Film grain')}${check('motionBlur', 'Motion blur')}</div>
          </div>
          <footer class="play-settings-footer">${button('settings-back', 'Back')}${button('apply', 'Apply', { primary: true })}</footer></div></section>`;
      }
    }

    function clearFade() {
      fade.getAnimations({ subtree: true }).forEach(animation => animation.cancel());
      fade.replaceChildren();
    }

    function goTo(nextScreen) {
      const previousScreen = screen;
      const outgoing = content.firstElementChild;
      screen = nextScreen;
      stopRewardAttention();
      if (previousScreen === 'playing') scanner.cancel();
      clearFade();
      render();

      const focusTarget = screen === 'start' ? '[data-play-action="start"]'
        : screen === 'menu' ? '[data-play-action="new"]'
        : screen === 'pause' ? '[data-play-action="resume"]'
        : previousScreen === 'pause' && screen === 'playing' ? '[data-play-action="pause"]'
        : screen === 'playing' ? '.play-world__objective'
        : '.play-title';
      if (screen === 'settings') focusSetting(settingControls()[0]);
      else content.querySelector(focusTarget)?.focus({ preventScroll: true });
      if (previousScreen === 'pause') send('ui_modal_close');
      if (screen === 'pause') send('ui_modal_open');

      if (reducedMotion.matches || outgoing === content.firstElementChild) {
        updateRewardAttention();
        return;
      }
      // Keep the previous screen visible during the fade, outside the focus order.
      for (const node of outgoing.querySelectorAll('[id]')) node.removeAttribute('id');
      fade.append(outgoing);
      const throughDark = (screen === 'menu' && (previousScreen === 'start' || previousScreen === 'pause')) ||
        (previousScreen === 'menu' && screen === 'playing') ||
        screen === 'loading' || previousScreen === 'loading';
      fade.classList.toggle('play-content--blackout', throughDark);
      const timing = { duration: throughDark ? 500 : 220, easing: 'ease-in-out' };
      const fadeOut = throughDark
        ? [{ opacity: 1 }, { opacity: 1, offset: 0.55 }, { opacity: 0 }]
        : [{ opacity: 1 }, { opacity: 0 }];
      if (throughDark) {
        // Keep the layer opaque while the previous screen dims to black.
        outgoing.animate([{ opacity: 1 }, { opacity: 0, offset: 0.45 }, { opacity: 0 }], timing);
      }
      const animation = fade.animate(fadeOut, timing);
      animation.finished.then(() => { outgoing.remove(); updateRewardAttention(); }, () => outgoing.remove());
    }

    function stopLoading() {
      if (loadingFrame !== null) cancelAnimationFrame(loadingFrame);
      loadingFrame = null;
    }

    function loadNewGame() {
      revealedCards.clear();
      rewardState = 'scan';
      rewardReveal = null;
      inventory.reset();
      goTo('loading');
      const progress = content.querySelector('.play-loading__progress');
      const beganAt = performance.now();
      const update = now => {
        const elapsed = Math.min((now - beganAt) / 1700, 1);
        progress.value = Math.round(100 * (1 - (1 - elapsed) ** 1.5));
        if (elapsed < 1) {
          loadingFrame = requestAnimationFrame(update);
          return;
        }
        loadingFrame = null;
        started = true;
        goTo('playing');
      };
      loadingFrame = requestAnimationFrame(update);
    }

    function openDialog(dialog) {
      dialog.showModal();
      send('ui_modal_open');
    }

    function dialogDismissed(event) {
      if (event.currentTarget === inventoryDialog) inventory.cancel();
      send('ui_modal_close');
    }
    for (const dialog of dialogs) listen(dialog, 'cancel', dialogDismissed);
    listen(credits, 'submit', dialogDismissed);
    listen(inventoryDialog, 'submit', dialogDismissed);
    listen(inventoryDialog, 'close', updateRewardAttention);
    listen(confirmMenu, 'submit', event => {
      if (event.submitter?.value !== 'return') {
        send('ui_modal_close');
        return;
      }
      event.preventDefault();
      confirmMenu.close();
      goTo('menu');
    });

    function hideNotification() {
      clearTimeout(notificationTimer);
      message.textContent = '';
      delete message.dataset.kind;
    }

    function showNotification(kind, text) {
      clearTimeout(notificationTimer);
      message.dataset.kind = kind;
      message.textContent = text;
      notificationTimer = setTimeout(hideNotification, notificationDuration);
      send(`ui_notification_${kind}`);
    }

    function closeSelect(focus = false, accepted = false) {
      if (!selectOpen) return;
      selectOpen = false;
      const trigger = content.querySelector('[data-play-action="select"]');
      content.querySelector('.play-options').hidden = true;
      trigger.setAttribute('aria-expanded', 'false');
      if (!accepted) send('ui_select_close');
      if (focus) trigger.focus();
    }
    function selectTab(key) {
      if (key === settingsTab) return;
      closeSelect();
      settingsTab = key;
      for (const tab of content.querySelectorAll('[data-play-tab]')) {
        const selected = tab.dataset.playTab === key;
        tab.setAttribute('aria-selected', String(selected));
        tab.tabIndex = selected ? 0 : -1;
        const panel = content.querySelector(`#${tab.getAttribute('aria-controls')}`);
        panel.inert = !selected;
        panel.setAttribute('aria-hidden', String(!selected));
      }
      send('ui_tab_select');
    }
    function selectQuality(value) {
      if (settings.quality === value) return;
      settings.quality = value;
      content.querySelector(`#${id}-quality-value`).textContent = value;
      for (const option of content.querySelectorAll('[data-play-quality]')) {
        option.setAttribute('aria-selected', String(value === option.dataset.playQuality));
      }
      send('ui_select_change');
    }

    listen(root, 'pointerover', event => {
      const target = event.target.closest('[data-play-hover]');
      // The outgoing screen can receive a pointer event after moving into the inert fade layer.
      if (target && !target.closest('[inert]') && !target.contains(event.relatedTarget)) send(target.dataset.playHover);
    });
    listen(root, 'click', event => {
      if (!active) return;
      const sound = event.target.closest('[data-play-sound]');
      if (sound) send(sound.dataset.playSound);
      const tab = event.target.closest('[data-play-tab]');
      if (tab) { selectTab(tab.dataset.playTab); return; }
      const quality = event.target.closest('[data-play-quality]');
      if (quality) {
        selectQuality(quality.dataset.playQuality);
        closeSelect(true, true);
        return;
      }
      const target = event.target.closest('[data-play-action]');
      if (!target) return;
      const action = target.dataset.playAction;
      if (action === 'start') {
        send('ui_start_click');
        goTo('menu');
        send('ui_start_transition');
        return;
      }
      if (action === 'select') {
        if (selectOpen) closeSelect();
        else {
          selectOpen = true;
          content.querySelector('.play-options').hidden = false;
          target.setAttribute('aria-expanded', 'true');
          content.querySelector('[data-play-quality][aria-selected="true"]').focus();
          send('ui_select_open');
        }
        return;
      }
      if (target.getAttribute('aria-disabled') === 'true') { send('ui_button_disabled_click'); return; }
      if (action === 'reveal-supply' || action === 'reveal-quarantine') {
        const supply = action === 'reveal-supply';
        const kind = supply ? 'info' : 'warning';
        setCardRevealed(target.closest('.play-cards__item'), kind, true);
        showNotification(kind, supply
          ? 'Cargo manifest: one rock. Space sold separately.'
          : 'Quarantine alert: the cargo is asking for Wi-Fi.');
        return;
      }
      if (action === 'claim-reward') { claimReward(target); return; }
      if (['new', 'continue', 'settings', 'exit', 'resume', 'pause-settings', 'main-menu'].includes(action)) send('ui_menu_click');
      else send(action === 'settings-back' ? 'ui_back_click' : 'ui_button_click');
      if (action === 'new') loadNewGame();
      else if (action === 'continue') goTo('playing');
      else if (action === 'settings' || action === 'pause-settings') {
        settingsReturn = action === 'pause-settings' ? 'pause' : 'menu';
        goTo('settings');
      } else if (action === 'settings-back') backFromSettings();
      else if (action === 'pause') goTo('pause');
      else if (action === 'inventory') {
        stopRewardAttention();
        openDialog(inventoryDialog);
        scanner.cancel();
      }
      else if (action === 'resume') goTo('playing');
      else if (action === 'main-menu') openDialog(confirmMenu);
      else if (action === 'exit') goTo('start');
      else if (action === 'credits') openDialog(credits);
      else if (action === 'apply') showNotification('success', 'Settings applied');
    });

    function backFromSettings() {
      closeSelect();
      goTo(settingsReturn);
    }
    listen(root, 'change', event => {
      const input = event.target.closest('input[type="checkbox"][data-play-setting]');
      if (!active || !input) return;
      settings[input.dataset.playSetting] = input.checked;
      send(`ui_${input.getAttribute('role') === 'switch' ? 'toggle' : 'checkbox'}_${input.checked ? 'on' : 'off'}`);
    });
    listen(root, 'scroll', event => {
      const panel = event.target;
      if (!panel.matches?.('.play-settings-panel')) return;
      const state = scrollStates.get(panel) || { top: 0, boundary: 'top', lastSound: -Infinity };
      const { top, bottom, boundary } = panelScrollPosition(panel);
      const delta = top - state.top;
      const reachedBoundary = boundary && boundary !== state.boundary;
      state.top = top;
      state.boundary = boundary;
      scrollStates.set(panel, state);
      if (!active || panel.inert || !delta || bottom <= 0) return;
      const now = performance.now();
      if (now - state.lastSound >= 80) { send('ui_scroll_step'); state.lastSound = now; }
      if (reachedBoundary && ((delta < 0 && boundary === 'top') || (delta > 0 && boundary === 'bottom'))) send('ui_scroll_boundary');
    }, { capture: true, passive: true });
    listen(root, 'pointerdown', event => {
      const input = event.target.closest('input[type="range"]');
      if (!active || !input || event.button !== 0 || sliderPointer) return;
      sliderPointer = { id: event.pointerId, input };
      lastSliderSound = -Infinity;
      send('ui_slider_drag_start');
    });
    listen(root, 'input', event => {
      const input = event.target.closest('input[type="range"][data-play-setting]');
      if (!active || !input) return;
      const key = input.dataset.playSetting;
      settings[key] = Number(input.value);
      input.style.setProperty('--progress', `${input.value}%`);
      input.parentElement.querySelector('output').value = `${input.value}%`;
      if (key === 'volume') onVolume(settings.volume / 100);
      const now = performance.now();
      if (!sliderPointer || now - lastSliderSound >= 80) { send('ui_slider_change'); lastSliderSound = now; }
    });
    const endSlider = event => {
      if (!sliderPointer || sliderPointer.id !== event.pointerId) return;
      sliderPointer = null;
      send('ui_slider_drag_end');
    };
    listen(window, 'pointerup', endSlider);
    listen(window, 'pointercancel', endSlider);
    listen(document, 'pointerdown', event => {
      if (active && selectOpen && !event.target.closest('.play-select')) closeSelect();
    });
    listen(document, 'focusin', event => {
      if (active && selectOpen && !event.target.closest('.play-select')) closeSelect();
    });
    listen(root, 'keydown', event => {
      if (!active || event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
      const tab = event.target.closest('[data-play-tab]');
      if (tab) {
        const tabs = [...content.querySelectorAll('[data-play-tab]')];
        const index = tabs.indexOf(tab);
        const next = event.key === 'ArrowRight' ? (index + 1) % tabs.length : event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : -1;
        if (next >= 0) { event.preventDefault(); selectTab(tabs[next].dataset.playTab); moveFocus(tabs[next], event.key); return; }
        if (event.key === 'ArrowDown') { event.preventDefault(); focusSetting(settingControls()[0], event.key); return; }
      }
      if (selectOpen) {
        const options = [...content.querySelectorAll('[data-play-quality]')];
        const index = options.indexOf(event.target);
        const next = event.key === 'ArrowDown' ? (index + 1) % options.length : event.key === 'ArrowUp' ? (index + options.length - 1) % options.length : event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1 : -1;
        if (next >= 0) { event.preventDefault(); moveFocus(options[next], event.key); }
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeSelect(true); }
        if (event.key === 'Tab') closeSelect();
        return;
      }
      const control = screen === 'settings' && event.target.closest(settingControlSelector);
      if (control && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
        event.preventDefault();
        const controls = settingControls();
        const step = event.key === 'ArrowUp' ? -1 : 1;
        focusSetting(controls[controls.indexOf(control) + step], event.key);
        return;
      }
      if (control && control.type !== 'range' && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
        event.preventDefault();
        const increase = event.key === 'ArrowRight';
        if (control.type === 'checkbox') {
          if (control.checked !== increase) control.click();
        } else {
          const value = qualityLevels[qualityLevels.indexOf(settings.quality) + (increase ? 1 : -1)];
          if (value) selectQuality(value);
        }
        return;
      }
      const menu = event.target.closest('.play-menu');
      if (menu && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) {
        event.preventDefault();
        const buttons = [...menu.querySelectorAll('button')];
        const step = event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 1;
        moveFocus(buttons[buttons.indexOf(event.target) + step], event.key);
      }
    });
    listen(document, 'keydown', event => {
      if (!active || event.repeat || event.defaultPrevented || document.querySelector('dialog[open]')) return;
      const unmodified = !event.isComposing && !event.altKey && !event.ctrlKey && !event.metaKey;
      if (screen === 'settings' && unmodified && (event.code === 'KeyQ' || event.code === 'KeyE')) {
        event.preventDefault();
        const tabs = [...content.querySelectorAll('[data-play-tab]')];
        const index = tabs.findIndex(tab => tab.dataset.playTab === settingsTab);
        const step = event.code === 'KeyQ' ? -1 : 1;
        selectTab(tabs[(index + step + tabs.length) % tabs.length].dataset.playTab);
        focusSetting(settingControls()[0]);
        return;
      }
      if (screen === 'playing' && event.code === 'KeyI' && unmodified) {
        event.preventDefault();
        content.querySelector('[data-play-action="inventory"]').click();
        return;
      }
      if (event.key !== 'Escape') return;
      if (screen === 'settings') { event.preventDefault(); send('ui_back_click'); backFromSettings(); }
      else if (screen === 'playing') {
        event.preventDefault();
        if (!scanner.cancel(true)) goTo('pause');
      }
      else if (screen === 'pause') { event.preventDefault(); goTo('playing'); }
    });
    listen(window, 'blur', () => {
      scanner?.cancel(true);
      inventory.cancel();
    });
    listen(document, 'visibilitychange', updateRewardAttention);
    render();
    return {
      setActive(value) {
        active = Boolean(value);
        if (!active) {
          stopRewardAttention();
          hideNotification();
          scanner?.cancel();
          inventory.cancel();
          closeSelect();
          sliderPointer = null;
          for (const dialog of dialogs) if (dialog.open) dialog.close();
          clearFade();
          if (screen === 'pause' || screen === 'loading') {
            stopLoading();
            screen = screen === 'pause' ? 'playing' : 'menu';
            render();
          }
        } else if (screen === 'start' || screen === 'menu') {
          content.querySelector(screen === 'start' ? '[data-play-action="start"]' : '[data-play-action="new"]')?.focus({ preventScroll: true });
        }
        if (active) updateRewardAttention();
      },
      destroy() {
        active = false;
        stopRewardAttention();
        hideNotification();
        scanner?.cancel();
        inventory.cancel();
        for (const dialog of dialogs) if (dialog.open) dialog.close();
        clearFade();
        stopLoading();
        abort.abort();
        host.replaceChildren();
      }
    };
  }
  globalThis.SFXGame = { create };
})();
