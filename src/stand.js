(() => {
  'use strict';
  let instance = 0;

  function mount(container, { emit, stop = () => {}, isEditing = () => false, onLayout = () => {} }) {
    const uid = `game-${++instance}`;
    const abort = new AbortController();
    const signal = abort.signal;
    const timers = new Set();
    const port = (id, label) => `<span class="game-event"><button type="button" class="port port--input" data-event="${id}" aria-label="Assign: ${label}" title="${id}"></button><span>${label}</span></span>`;
    const ports = (entries) => `<div class="game-events">${entries.map(([id, label]) => port(id, label)).join('')}</div>`;
    const heading = (title, entries = []) => `<div class="game-section-heading"><h3 class="game-heading">${title}</h3>${entries.length ? ports(entries) : ''}</div>`;
    const menu = [ ['play', 'Menu item 1'], ['settings', 'Menu item 2'], ['exit', 'Menu item 3'] ];
    const tabs = [['general', 'Tab 1'], ['audio', 'Tab 2'], ['controls', 'Tab 3']];
    container.innerHTML = `<div class="game-stand">
      <section class="game-section game-start">
        ${heading('Boot screen', [['ui_start_hover', 'Hover'], ['ui_start_click', 'Click'], ['ui_start_transition', 'Go to main menu']])}
        <button type="button" class="game-menu-button game-start-button" data-action="start" data-hover="ui_start_hover">Boot screen action</button>
      </section>
      <section class="game-section">
        ${heading('Buttons', [['ui_button_hover', 'Hover'], ['ui_button_click', 'Click'], ['ui_button_disabled_click', 'Disabled click'], ['ui_back_click', 'Back']])}
        <div class="game-action-grid">
          <button type="button" class="game-button game-button--neutral" data-action="button-click" data-hover="ui_button_hover">Just btn</button>
          <button type="button" class="game-button game-unavailable" aria-disabled="true" data-action="button-disabled" data-hover="ui_button_hover" title="Click to test the disabled action sound">Disabled btn</button>
          <button type="button" class="game-button" data-action="back" data-hover="ui_button_hover">Back btn</button>
        </div>
        <div class="game-attention-row">
          <button type="button" class="game-button game-attention" data-action="button-click" aria-describedby="${uid}-attention-hint">Attention button</button>
          ${ports([['ui_button_attention', 'Attention']])}
          <p class="game-hint" id="${uid}-attention-hint">Hover to preview the repeating sound. In a game, it plays once when a button starts flashing to draw attention.</p>
        </div>
      </section>
      <section class="game-section">
        ${heading('Hold', [['ui_hold_start', 'Start'], ['ui_hold_progress', 'Progress'], ['ui_hold_complete', 'Complete'], ['ui_hold_cancel', 'Cancel']])}
        <div class="game-control-row game-hold-row">
          <button type="button" class="game-button game-hold" aria-describedby="${uid}-hold-hint"><span class="game-hold-label--full">Hold to confirm</span><span class="game-hold-label--short">Hold button</span></button>
          <p class="game-hint" id="${uid}-hold-hint">Hold the button, Enter, or Space until the button fills</p>
        </div>
      </section>
      <section class="game-section">
        ${heading('Main menu', [['ui_menu_hover', 'Hover'], ['ui_menu_click', 'Click'], ['ui_focus_move', 'Focus Move']])}
        <div class="game-menu">${menu.map(([key, label]) => `<button type="button" class="game-menu-button" data-action="menu-${key}" data-hover="ui_menu_hover">${label}</button>`).join('')}</div>
        <p class="game-hint">Use the arrow keys to move focus. Other controls share the Focus Move sound.</p>
      </section>
      <section class="game-section game-section-modal">
        ${heading('Dialog', [['ui_modal_open', 'Open'], ['ui_modal_close', 'Close'], ['ui_close_click', 'Close button']])}
        <div class="game-control-row"><button type="button" class="game-button" data-action="modal-open">${SFXIcons.markup('window')} Open dialog</button><span class="game-hint">Close with the button, Esc, or a click outside</span></div>
        <dialog class="game-dialog" aria-labelledby="${uid}-dialog-title" aria-describedby="${uid}-dialog-description" closedby="any">
          <h2 id="${uid}-dialog-title">Dialog</h2>
          <p id="${uid}-dialog-description">Side quest unlocked. Close this dialog to claim your reward of one fewer dialog.</p>
          <form method="dialog"><button class="game-button game-primary" type="submit" data-action="close-button" data-hover="ui_button_hover" autofocus>Close dialog</button></form>
        </dialog>
      </section>
      <section class="game-section">
        ${heading('Tabs', [['ui_tab_hover', 'Hover'], ['ui_tab_select', 'Switch']])}
        <div class="game-tabs" role="tablist" aria-label="Demo tabs">${tabs.map(([key, label], index) => `<button type="button" class="game-tab" role="tab" id="${uid}-tab-${key}" aria-controls="${uid}-tab-panel" aria-selected="${index === 0}" tabindex="${index === 0 ? 0 : -1}" data-tab="${key}">${label}</button>`).join('')}</div>
        <div class="game-tab-panel" id="${uid}-tab-panel" role="tabpanel" aria-labelledby="${uid}-tab-general"></div>
      </section>
      <section class="game-section">
        ${heading('Toggles')}
        <div class="game-setting"><label class="game-check"><input type="checkbox" data-control="checkbox"><span>Checkbox</span></label>${ports([['ui_checkbox_on', 'On'], ['ui_checkbox_off', 'Off']])}</div>
        <div class="game-setting"><label class="game-check"><input type="checkbox" role="switch" data-control="toggle" checked><span>Switch</span></label>${ports([['ui_toggle_on', 'On'], ['ui_toggle_off', 'Off']])}</div>
        <div class="game-setting game-setting-select"><span id="${uid}-quality-label" class="game-select-label">Dropdown</span><button type="button" class="game-button game-select-trigger" aria-labelledby="${uid}-quality-label ${uid}-quality-value" aria-haspopup="listbox" aria-expanded="false" aria-controls="${uid}-quality-options"><span id="${uid}-quality-value">Option 3</span><svg class="game-select-chevron" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="m4 6 4 4 4-4"/></svg></button>
          <ul class="game-select-options" id="${uid}-quality-options" role="listbox" aria-labelledby="${uid}-quality-label" popover>${['Option 1', 'Option 2', 'Option 3', 'Option 4'].map((text, index) => `<li role="presentation"><button type="button" role="option" class="game-option" aria-selected="${index === 2}" data-option="${index}" tabindex="-1">${text}</button></li>`).join('')}</ul>
          ${ports([['ui_select_open', 'Open'], ['ui_select_change', 'Select'], ['ui_select_close', 'Close']])}
        </div>
        <div class="game-setting game-setting-stack"><div class="game-control-row game-slider-heading"><label for="${uid}-slider">Slider</label>${ports([['ui_slider_drag_start', 'Drag start'], ['ui_slider_change', 'Change'], ['ui_slider_drag_end', 'Drag end']])}</div>
          <div class="game-control-row game-slider-control"><input id="${uid}-slider" type="range" min="0" max="100" value="65" aria-label="Slider" class="game-range" style="--progress:65%"><output for="${uid}-slider" class="game-range-value">65%</output></div>
        </div>
      </section>
      <section class="game-section">
        ${heading('Scrolling', [['ui_scroll_step', 'Scrolling'], ['ui_scroll_boundary', 'Scroll boundary']])}
        <div class="game-scroll" tabindex="0" role="region" aria-label="Scrolling sample text">
          <p>This is sample text for testing scrolling. Use the mouse wheel, swipe on a touch screen, or use the arrow keys while the text area has focus. You can scroll slowly or quickly and pause anywhere along the way.</p>
          <p>If sounds are assigned, you can hear one while the text moves and another when it reaches the top or bottom. Try moving a little at a time, then scroll farther in one go. You can stop and change direction at any point.</p>
          <p>These extra lines give you room to try a few different scrolling speeds. Once you reach the bottom, return to the beginning and repeat the same motions to compare the sounds.</p>
        </div>
      </section>
      <section class="game-section">
        ${heading('Drag &amp; Drop', [['ui_drag_start', 'Drag Start'], ['ui_drop_valid', 'Drop Valid'], ['ui_drop_invalid', 'Drop Invalid']])}
        <div class="game-drag">
          <div class="game-drop-slot" data-drop="start"><button type="button" class="game-drop-target" tabindex="-1">Slot 1</button><button type="button" class="game-button game-drag-item" aria-label="Item" aria-describedby="${uid}-drag-hint">${SFXIcons.markup('sword')}</button></div>
          <div class="game-drop-slot" data-drop="valid"><button type="button" class="game-drop-target" tabindex="-1">Slot 2</button></div>
          <div class="game-drop-slot" data-drop="invalid"><button type="button" class="game-drop-target" tabindex="-1">Wrong slot</button></div>
        </div>
        <p class="game-hint" id="${uid}-drag-hint">Drag the item, or press Enter to pick it up and drop it. Arrows select a slot. Esc cancels.</p>
        <p class="game-drop-status game-hint" role="status"></p>
      </section>
      <section class="game-section game-section-notifications">
        ${heading('Notifications', [['ui_notification_info', 'Info'], ['ui_notification_success', 'Success'], ['ui_notification_warning', 'Warning']])}
        <div class="game-action-grid">${[['info', 'Info'], ['success', 'Success'], ['warning', 'Warning']].map(([key, label]) => `<div><button type="button" class="game-button" data-action="notify-${key}"><span aria-hidden="true">${SFXIcons.notifications[key]}</span> ${label}</button></div>`).join('')}</div>
        <div class="game-toast" role="status" aria-live="polite"></div>
      </section>
    </div>`;

    const root = container.querySelector('.game-stand');
    const $ = (selector) => root.querySelector(selector);
    const $$ = (selector) => Array.from(root.querySelectorAll(selector));
    const listen = (element, event, handler, options = {}) => element.addEventListener(event, handler, { ...options, signal });
    const send = (eventId) => {
      if (isEditing()) return;
      emit(eventId);
    };
    function moveFocus(target, key) {
      if (!target || target === document.activeElement) return;
      target.focus();
      if (key.startsWith('Arrow') && target === document.activeElement) send('ui_focus_move');
    }
    const flash = (element) => {
      element.classList.add('game-feedback');
      const timer = setTimeout(() => { element.classList.remove('game-feedback'); timers.delete(timer); }, 220);
      timers.add(timer);
    };

    // Ports are deliberately siblings of interactive controls. They never emit.
    for (const button of $$('[data-hover]')) {
      listen(button, 'pointerenter', () => send(button.dataset.hover));
    }
    const attention = $('.game-attention');
    const attentionEvent = 'ui_button_attention';
    const attentionInterval = 1500;
    let attentionPointer = null;
    let attentionTimer;
    attention.style.setProperty('--attention-period', `${attentionInterval}ms`);

    function stopAttention() {
      if (attentionPointer === null) return;
      attentionPointer = null;
      clearInterval(attentionTimer);
      attention.classList.remove('is-previewing');
      stop(attentionEvent);
    }
    listen(attention, 'pointerenter', (event) => {
      if (event.pointerType === 'touch' || event.buttons !== 0 || attentionPointer !== null || isEditing()) return;
      attentionPointer = event.pointerId;
      attention.classList.add('is-previewing');
      send(attentionEvent);
      attentionTimer = setInterval(() => send(attentionEvent), attentionInterval);
    });
    for (const type of ['pointerleave', 'pointercancel']) {
      listen(attention, type, (event) => {
        if (event.pointerId === attentionPointer) stopAttention();
      });
    }
    listen(document, 'visibilitychange', () => { if (document.hidden) stopAttention(); });

    const dialog = $('.game-dialog');
    listen(dialog, 'close', () => {
      dialog.returnValue = '';
      send('ui_modal_close');
      onLayout();
    });
    listen(root, 'click', (event) => {
      const button = event.target.closest('[data-action]');
      if (!button || isEditing()) return;
      const action = button.dataset.action;
      if (action === 'start') { send('ui_start_click'); send('ui_start_transition'); }
      else if (action.startsWith('menu-')) {
        send('ui_menu_click');
      } else if (action === 'modal-open') {
        if (!dialog.open) { dialog.showModal(); send('ui_modal_open'); onLayout(); }
      } else if (action === 'button-click') {
        send('ui_button_click');
      } else if (action === 'button-disabled') {
        send('ui_button_disabled_click');
      } else if (action === 'back') {
        send('ui_back_click');
      } else if (action === 'close-button') {
        send('ui_close_click');
      } else if (action.startsWith('notify-')) {
        const key = action.slice(7);
        const toast = $('.game-toast');
        toast.dataset.kind = key;
        toast.textContent = { info: 'New message received from the station.', success: 'All systems are ready for launch.', warning: 'Warning: fuel is low.' }[key];
        send(`ui_notification_${key}`);
        flash(toast);
      }
      flash(button);
    });
    const menuButtons = $$('.game-menu button');
    for (const [index, button] of menuButtons.entries()) {
      listen(button, 'keydown', (event) => {
        if (isEditing() || !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;
        event.preventDefault();
        const step = event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 1;
        moveFocus(menuButtons[index + step], event.key);
      });
    }

    const tabButtons = $$('[data-tab]');
    function selectTab(button) {
      if (isEditing() || button.getAttribute('aria-selected') === 'true') return;
      for (const tab of tabButtons) {
        const selected = tab === button;
        tab.setAttribute('aria-selected', String(selected));
        tab.tabIndex = selected ? 0 : -1;
      }
      const panel = $('.game-tab-panel');
      panel.setAttribute('aria-labelledby', button.id);
      send('ui_tab_select');
      onLayout();
    }
    for (const button of tabButtons) {
      listen(button, 'pointerenter', () => send('ui_tab_hover'));
      listen(button, 'click', () => selectTab(button));
      listen(button, 'keydown', (event) => {
        if (isEditing()) return;
        const current = tabButtons.indexOf(button);
        const next = event.key === 'ArrowRight' ? (current + 1) % 3 : event.key === 'ArrowLeft' ? (current + 2) % 3 : event.key === 'Home' ? 0 : event.key === 'End' ? 2 : -1;
        if (next < 0) return;
        event.preventDefault();
        selectTab(tabButtons[next]);
        moveFocus(tabButtons[next], event.key);
      });
    }
    for (const input of $$('[data-control]')) {
      listen(input, 'change', () => send(`ui_${input.dataset.control}_${input.checked ? 'on' : 'off'}`));
    }

    const selectButton = $('.game-select-trigger');
    const optionList = $('.game-select-options');
    const optionButtons = $$('.game-option');
    const nativePopover = 'popover' in HTMLElement.prototype;
    let selectOpen = false;
    let suppressSelectClose = false;
    let selectedOption = 2;
    if (nativePopover) selectButton.setAttribute('popovertarget', optionList.id);
    else { optionList.removeAttribute('popover'); optionList.hidden = true; }
    function positionSelect() {
      const rect = selectButton.getBoundingClientRect();
      optionList.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - rect.width - 8))}px`;
      const listHeight = optionList.offsetHeight || optionButtons.length * 36 + 12;
      const below = rect.bottom + 6;
      optionList.style.top = `${below + listHeight <= window.innerHeight - 8 ? below : Math.max(8, rect.top - listHeight - 6)}px`;
      optionList.style.width = `${rect.width}px`;
    }
    function updateSelect(open) {
      if (selectOpen === open) return;
      selectOpen = open;
      selectButton.setAttribute('aria-expanded', String(open));
      if (open || !suppressSelectClose) send(`ui_select_${open ? 'open' : 'close'}`);
      suppressSelectClose = false;
      onLayout();
    }
    function openSelect(focusOption = false) {
      if (isEditing()) return;
      positionSelect();
      if (nativePopover) optionList.showPopover();
      else { optionList.hidden = false; updateSelect(true); }
      if (focusOption) optionButtons[selectedOption].focus();
    }
    function closeSelect(returnFocus = false, acceptedChoice = false) {
      if (!selectOpen) return;
      suppressSelectClose = acceptedChoice;
      if (nativePopover) optionList.hidePopover();
      else { optionList.hidden = true; updateSelect(false); }
      if (returnFocus) selectButton.focus();
    }
    if (nativePopover) listen(optionList, 'beforetoggle', (event) => updateSelect(event.newState === 'open'));
    listen(selectButton, 'click', (event) => {
      // Keep the native invoker relationship for light dismissal; toggle in one place.
      event.preventDefault();
      if (isEditing()) return;
      if (selectOpen) closeSelect(); else openSelect(true);
    });
    listen(selectButton, 'keydown', (event) => {
      if (!isEditing() && ['ArrowDown', 'ArrowUp'].includes(event.key)) { event.preventDefault(); openSelect(true); }
    });
    for (const button of optionButtons) {
      listen(button, 'click', () => {
        if (isEditing()) return;
        const next = Number(button.dataset.option);
        if (next !== selectedOption) {
          selectedOption = next;
          for (const option of optionButtons) option.setAttribute('aria-selected', String(option === button));
          $(`#${uid}-quality-value`).textContent = button.textContent;
          send('ui_select_change');
        }
        closeSelect(true, true);
      });
      listen(button, 'keydown', (event) => {
        if (isEditing()) return;
        const current = optionButtons.indexOf(button);
        const next = event.key === 'ArrowDown' ? (current + 1) % optionButtons.length : event.key === 'ArrowUp' ? (current + optionButtons.length - 1) % optionButtons.length : event.key === 'Home' ? 0 : event.key === 'End' ? optionButtons.length - 1 : -1;
        if (next >= 0) { event.preventDefault(); moveFocus(optionButtons[next], event.key); }
        if (event.key === 'Escape') { event.preventDefault(); closeSelect(true); }
        if (event.key === 'Tab') closeSelect();
      });
    }
    listen(document, 'pointerdown', (event) => {
      if (selectOpen && !optionList.contains(event.target) && !selectButton.contains(event.target)) closeSelect();
    });
    listen(document, 'focusin', (event) => {
      if (selectOpen && !optionList.contains(event.target) && event.target !== selectButton) closeSelect();
    });
    listen(window, 'resize', () => { if (selectOpen) positionSelect(); });
    listen(document, 'scroll', () => { if (selectOpen) positionSelect(); }, { capture: true, passive: true });

    const slider = $('.game-range');
    let sliderPointer = null;
    let lastSliderSound = -Infinity;
    listen(slider, 'pointerdown', (event) => {
      if (isEditing() || event.button !== 0 || sliderPointer !== null) return;
      sliderPointer = event.pointerId;
      lastSliderSound = -Infinity;
      send('ui_slider_drag_start');
    });
    function endSlider(event) {
      if (sliderPointer !== event.pointerId) return;
      sliderPointer = null;
      send('ui_slider_drag_end');
    }
    listen(window, 'pointerup', endSlider);
    listen(window, 'pointercancel', endSlider);
    listen(slider, 'input', () => {
      $('.game-range-value').value = `${slider.value}%`;
      slider.style.setProperty('--progress', `${slider.value}%`);
      const now = performance.now();
      if (sliderPointer === null || now - lastSliderSound >= 80) { send('ui_slider_change'); lastSliderSound = now; }
    });

    const scroll = $('.game-scroll');
    let lastTop = scroll.scrollTop;
    let lastScrollSound = -Infinity;
    let lastBoundary = 'top';
    listen(scroll, 'scroll', () => {
      const top = scroll.scrollTop;
      const delta = top - lastTop;
      lastTop = top;
      const bottom = scroll.scrollHeight - scroll.clientHeight;
      const boundary = top <= 1 ? 'top' : top >= bottom - 1 ? 'bottom' : null;
      const reachedBoundary = boundary && boundary !== lastBoundary;
      lastBoundary = boundary;
      if (!delta || isEditing()) return;
      const now = performance.now();
      if (now - lastScrollSound >= 80) { send('ui_scroll_step'); lastScrollSound = now; }
      if (reachedBoundary && ((delta < 0 && boundary === 'top') || (delta > 0 && boundary === 'bottom'))) send('ui_scroll_boundary');
    }, { passive: true });

    const holdButton = $('.game-hold');
    const holdDuration = 1000;
    const holdThreshold = .5;
    let hold = null;
    let holdFrame = 0;
    function updateHold(now) {
      const progress = Math.min(1, (now - hold.start) / holdDuration);
      holdButton.style.setProperty('--hold-progress', `${progress * 100}%`);
      if (progress >= holdThreshold && !hold.passedThreshold) {
        hold.passedThreshold = true;
        send('ui_hold_progress');
      }
      if (progress === 1 && !hold.complete) {
        hold.complete = true;
        send('ui_hold_complete');
      }
    }
    function drawHold() {
      updateHold(performance.now());
      if (!hold.complete) holdFrame = requestAnimationFrame(drawHold);
    }
    function startHold(input) {
      hold = { ...input, start: performance.now(), passedThreshold: false, complete: false };
      holdButton.style.removeProperty('--hold-progress');
      send('ui_hold_start');
      holdFrame = requestAnimationFrame(drawHold);
    }
    function finishHold(released = false) {
      if (!hold) return;
      cancelAnimationFrame(holdFrame);
      if (released && !hold.complete) updateHold(performance.now());
      const { complete, pointerId } = hold;
      hold = null;
      if (pointerId !== undefined && holdButton.hasPointerCapture(pointerId)) holdButton.releasePointerCapture(pointerId);
      if (!complete) {
        holdButton.style.removeProperty('--hold-progress');
        send('ui_hold_cancel');
      }
    }
    listen(holdButton, 'pointerdown', (event) => {
      if (event.button !== 0 || !event.isPrimary || hold || isEditing()) return;
      event.preventDefault();
      holdButton.focus({ preventScroll: true });
      holdButton.setPointerCapture(event.pointerId);
      startHold({ pointerId: event.pointerId });
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      listen(holdButton, type, (event) => {
        if (event.pointerId === hold?.pointerId) finishHold(type === 'pointerup');
      });
    }
    listen(holdButton, 'keydown', (event) => {
      if (event.key === 'Escape' && hold && !isEditing()) {
        event.preventDefault();
        finishHold();
      }
      if (!['Enter', ' '].includes(event.key) || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
      event.preventDefault();
      if (!event.repeat && !hold && !isEditing()) startHold({ key: event.key });
    });
    listen(holdButton, 'keyup', (event) => {
      if (event.key === hold?.key) { event.preventDefault(); finishHold(true); }
    });
    listen(holdButton, 'blur', () => finishHold());

    const dragArea = $('.game-drag');
    const item = $('.game-drag-item');
    const slots = $$('.game-drop-target');
    const dropStatus = $('.game-drop-status');
    let drag = null;
    function startDrag(input) {
      drag = input;
      dragArea.dataset.dragging = input.pointerId === undefined ? 'keyboard' : 'pointer';
      dropStatus.textContent = '';
      send('ui_drag_start');
    }
    function finishDrag(slot, restoreFocus = false) {
      if (!drag) return;
      const { pointerId } = drag;
      drag = null;
      delete dragArea.dataset.dragging;
      item.style.removeProperty('translate');
      if (pointerId !== undefined && item.hasPointerCapture(pointerId)) item.releasePointerCapture(pointerId);
      if (!slot || slot === item.parentElement) {
        dropStatus.textContent = 'Drag canceled.';
      } else if (slot.dataset.drop === 'invalid') {
        dropStatus.textContent = 'This slot does not accept the item.';
        send('ui_drop_invalid');
      } else {
        slot.append(item);
        dropStatus.textContent = slot.dataset.drop === 'start' ? 'Item returned to Slot 1.' : 'Item placed.';
        send('ui_drop_valid');
      }
      if (restoreFocus) item.focus({ preventScroll: true });
    }
    listen(item, 'pointerdown', (event) => {
      if (event.button !== 0 || !event.isPrimary || drag || isEditing()) return;
      event.preventDefault();
      item.focus({ preventScroll: true });
      item.setPointerCapture(event.pointerId);
      startDrag({ pointerId: event.pointerId, x: event.clientX, y: event.clientY });
    });
    listen(item, 'pointermove', (event) => {
      if (event.pointerId !== drag?.pointerId) return;
      item.style.translate = `${event.clientX - drag.x}px ${event.clientY - drag.y}px`;
    });
    listen(item, 'pointerup', (event) => {
      if (event.pointerId !== drag?.pointerId) return;
      const slot = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-drop]');
      finishDrag(dragArea.contains(slot) ? slot : null);
    });
    for (const type of ['pointercancel', 'lostpointercapture']) {
      listen(item, type, (event) => { if (event.pointerId === drag?.pointerId) finishDrag(); });
    }
    listen(dragArea, 'keydown', (event) => {
      if (isEditing() || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
      if (drag && event.key === 'Escape') {
        event.preventDefault();
        finishDrag(null, true);
      } else if (event.key === 'Enter' && (event.target === item || slots.includes(event.target))) {
        event.preventDefault();
        if (event.repeat || drag?.pointerId !== undefined) return;
        if (drag) finishDrag(event.target.closest('[data-drop]'), true);
        else if (event.target === item) {
          startDrag({});
          slots.find(target => target.parentElement !== item.parentElement).focus();
        }
      } else if (drag && drag.pointerId === undefined) {
        if (event.key === 'Tab') finishDrag();
        const index = slots.indexOf(event.target);
        if (index >= 0 && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) {
          event.preventDefault();
          const step = event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 1;
          moveFocus(slots[index + step], event.key);
        }
      }
    });
    listen(dragArea, 'focusout', (event) => {
      if (!dragArea.contains(event.relatedTarget)) finishDrag();
    });
    listen(window, 'blur', () => { stopAttention(); finishHold(); finishDrag(); });

    function destroy() {
      stopAttention();
      abort.abort();
      cancelAnimationFrame(holdFrame);
      if (dialog.open) dialog.close();
      if (nativePopover && selectOpen) optionList.hidePopover();
      for (const timer of timers) clearTimeout(timer);
      container.replaceChildren();
    }
    onLayout();
    return { stopAttention, destroy };
  }

  globalThis.SFXStand = { mount };
})();
