(() => {
  'use strict';
  let instance = 0;

  function create(host, { onEvent, onVolume = () => {} }) {
    const id = `sfx-play-${++instance}`;
    const abort = new AbortController();
    const { signal } = abort;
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
    const scrollStates = new WeakMap();
    const button = (action, label, { hover = 'ui_button_hover', attributes = '', primary = false } = {}) =>
      `<button type="button" class="play-button${primary ? ' play-button--primary' : ''}" data-play-action="${action}" data-play-hover="${hover}" ${attributes}>${label}</button>`;
    host.innerHTML = `<div class="play-scene">
      <div class="play-content"></div>
      <div class="play-content play-content--outgoing" inert aria-hidden="true"></div>
      <p class="play-message" role="status" aria-atomic="true"></p>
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
    </div>`;
    const root = host.querySelector('.play-scene');
    const content = root.querySelector('.play-content');
    const fade = root.querySelector('.play-content--outgoing');
    const message = root.querySelector('.play-message');
    const credits = root.querySelector(`#${id}-credits`);
    const confirmMenu = root.querySelector(`#${id}-confirm-menu`);
    const dialogs = [credits, confirmMenu];
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    const listen = (target, type, handler, options = {}) => target.addEventListener(type, handler, { ...options, signal });
    const send = eventId => { if (active) onEvent(eventId); };
    const title = text => `<h2 class="play-title" tabindex="-1">${text}</h2>`;
    const check = (key, label, role = '') => `<label class="play-setting" for="${id}-${key}"><span>${label}</span><input id="${id}-${key}" type="checkbox" data-play-setting="${key}" ${role ? `role="${role}"` : ''} ${settings[key] ? 'checked' : ''}></label>`;
    const range = (key, label) => `<div class="play-setting play-setting--range"><div><label for="${id}-${key}">${label}</label><output for="${id}-${key}">${settings[key]}%</output></div><input id="${id}-${key}" type="range" min="0" max="100" value="${settings[key]}" style="--progress:${settings[key]}%" data-play-setting="${key}"></div>`;

    function render() {
      const previousScreen = root.dataset.screen;
      selectOpen = false;
      message.textContent = '';
      delete message.dataset.kind;
      root.dataset.screen = screen;
      if (screen === 'start') {
        content.innerHTML = `<section class="play-start">${title('SuperGame')}${button('start', '<span class="play-start__play-icon" aria-hidden="true"></span>Play', { hover: 'ui_start_hover' })}</section>`;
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
          content.innerHTML = `<section class="play-world">
            <div class="play-world__view">
              <header class="play-world__hud">
                ${title("World's Edge")}
                <div class="play-world__objective"><p class="play-world__objective-label">Objective</p><p>Find the princess</p></div>
                <div class="play-world__actions" role="group" aria-label="Gate actions">
                  ${button('read-marker', 'Read marker')}${button('open-gate', 'Open gate')}
                </div>
              </header>
              ${button('pause', 'Pause <kbd class="play-button__key" aria-hidden="true">Esc</kbd>', { attributes: 'aria-keyshortcuts="Escape"' })}
            </div>
            <aside class="play-pause" aria-labelledby="${id}-pause-label">
              <header>${title('SuperGame')}<p class="play-pause__label" id="${id}-pause-label">Pause</p></header>
              <div class="play-menu">${button('resume', 'Resume game', { hover: 'ui_menu_hover', primary: true })}${button('pause-settings', 'Settings', { hover: 'ui_menu_hover' })}${button('main-menu', 'Main menu', { hover: 'ui_menu_hover', attributes: `aria-haspopup="dialog" aria-controls="${id}-confirm-menu"` })}</div>
            </aside>
          </section>`;
        }
        content.querySelector('.play-world__view').inert = paused;
        content.querySelector('.play-pause').inert = !paused;
      } else if (screen === 'settings') {
        const tabs = [['sound', 'Audio'], ['interface', 'Interface'], ['video', 'Graphics']];
        content.innerHTML = `<section class="play-settings-screen"><div class="play-settings">${title('Settings')}<div class="play-tabs" role="tablist" aria-label="Game settings">${tabs.map(([key, label]) => `<button type="button" role="tab" id="${id}-tab-${key}" aria-controls="${id}-panel-${key}" aria-selected="${settingsTab === key}" tabindex="${settingsTab === key ? 0 : -1}" data-play-tab="${key}" data-play-hover="ui_tab_hover">${label}</button>`).join('')}</div>
          <div class="play-settings-panels">
          <div class="play-settings-panel" role="tabpanel" id="${id}-panel-sound" aria-labelledby="${id}-tab-sound" aria-hidden="${settingsTab !== 'sound'}" ${settingsTab === 'sound' ? '' : 'inert'}>${range('volume', 'UI volume')}${range('music', 'Music volume')}${range('ambience', 'Ambient volume')}${range('dialogue', 'Dialogue volume')}${check('footsteps', 'Footstep sounds')}${check('spatialAudio', 'Spatial audio', 'switch')}</div>
          <div class="play-settings-panel" role="tabpanel" id="${id}-panel-interface" aria-labelledby="${id}-tab-interface" aria-hidden="${settingsTab !== 'interface'}" ${settingsTab === 'interface' ? '' : 'inert'}>${check('subtitles', 'Subtitles')}${check('hints', 'Hints', 'switch')}${range('sensitivity', 'Cursor sensitivity')}${check('objectiveMarkers', 'Objective markers')}${check('compass', 'Compass')}${check('interactionPrompts', 'Interaction prompts')}${check('itemLabels', 'Item labels')}${check('navigationTrail', 'Navigation trail')}${check('autosaveIndicator', 'Autosave indicator')}${check('cameraShake', 'Camera shake', 'switch')}</div>
          <div class="play-settings-panel" role="tabpanel" id="${id}-panel-video" aria-labelledby="${id}-tab-video" aria-hidden="${settingsTab !== 'video'}" ${settingsTab === 'video' ? '' : 'inert'}><div class="play-setting"><span id="${id}-quality-label">Graphics quality</span><div class="play-select"><button type="button" class="play-button" data-play-action="select" aria-labelledby="${id}-quality-label ${id}-quality-value" aria-expanded="false" aria-controls="${id}-quality-options" aria-haspopup="listbox"><span id="${id}-quality-value">${settings.quality}</span><svg class="play-select-chevron" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="m4 6 4 4 4-4"/></svg></button><div id="${id}-quality-options" class="play-options" role="listbox" aria-labelledby="${id}-quality-label" hidden>${['Low', 'Medium', 'High', 'Ultra'].map(value => `<button type="button" role="option" aria-selected="${value === settings.quality}" tabindex="-1" data-play-quality="${value}">${value}</button>`).join('')}</div></div></div>${check('shadows', 'Dynamic shadows')}${check('reflections', 'Water reflections')}${check('foliage', 'Dense foliage')}${check('fog', 'Distance fog')}${check('filmGrain', 'Film grain')}${check('motionBlur', 'Motion blur')}</div>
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
      clearFade();
      screen = nextScreen;
      render();

      const focusTarget = screen === 'start' ? '[data-play-action="start"]'
        : screen === 'pause' ? '[data-play-action="resume"]'
        : previousScreen === 'pause' && screen === 'playing' ? '[data-play-action="pause"]'
        : '.play-title';
      content.querySelector(focusTarget)?.focus({ preventScroll: true });
      if (previousScreen === 'pause') send('ui_modal_close');
      if (screen === 'pause') send('ui_modal_open');

      if (reducedMotion.matches || outgoing === content.firstElementChild) return;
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
      animation.finished.then(() => outgoing.remove(), () => outgoing.remove());
    }

    function stopLoading() {
      if (loadingFrame !== null) cancelAnimationFrame(loadingFrame);
      loadingFrame = null;
    }

    function loadNewGame() {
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

    for (const dialog of dialogs) listen(dialog, 'cancel', () => send('ui_modal_close'));
    listen(credits, 'submit', () => send('ui_modal_close'));
    listen(confirmMenu, 'submit', event => {
      if (event.submitter?.value !== 'return') {
        send('ui_modal_close');
        return;
      }
      event.preventDefault();
      confirmMenu.close();
      goTo('menu');
    });

    function showNotification(kind, text) {
      message.dataset.kind = kind;
      message.textContent = text;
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
        if (settings.quality !== quality.dataset.playQuality) {
          settings.quality = quality.dataset.playQuality;
          content.querySelector(`#${id}-quality-value`).textContent = settings.quality;
          for (const option of content.querySelectorAll('[data-play-quality]')) option.setAttribute('aria-selected', String(option === quality));
          send('ui_select_change');
        }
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
      if (action === 'read-marker') {
        showNotification('info', 'The princess was last seen beyond the gate.');
        return;
      }
      if (action === 'open-gate') {
        showNotification('warning', 'Gate locked. A key is required.');
        return;
      }
      if (['new', 'continue', 'settings', 'exit', 'resume', 'pause-settings', 'main-menu'].includes(action)) send('ui_menu_click');
      else send(action === 'settings-back' ? 'ui_back_click' : 'ui_button_click');
      if (action === 'new') loadNewGame();
      else if (action === 'continue') goTo('playing');
      else if (action === 'settings' || action === 'pause-settings') {
        settingsReturn = action === 'pause-settings' ? 'pause' : 'menu';
        goTo('settings');
      } else if (action === 'settings-back') backFromSettings();
      else if (action === 'pause') goTo('pause');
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
      const top = panel.scrollTop;
      const delta = top - state.top;
      const bottom = panel.scrollHeight - panel.clientHeight;
      const boundary = top <= 1 ? 'top' : top >= bottom - 1 ? 'bottom' : null;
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
      if (!active) return;
      const tab = event.target.closest('[data-play-tab]');
      if (tab) {
        const tabs = [...content.querySelectorAll('[data-play-tab]')];
        const index = tabs.indexOf(tab);
        const next = event.key === 'ArrowRight' ? (index + 1) % tabs.length : event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : -1;
        if (next >= 0) { event.preventDefault(); selectTab(tabs[next].dataset.playTab); tabs[next].focus(); return; }
      }
      if (selectOpen) {
        const options = [...content.querySelectorAll('[data-play-quality]')];
        const index = options.indexOf(event.target);
        const next = event.key === 'ArrowDown' ? (index + 1) % options.length : event.key === 'ArrowUp' ? (index + options.length - 1) % options.length : event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1 : -1;
        if (next >= 0) { event.preventDefault(); options[next].focus(); }
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeSelect(true); }
        if (event.key === 'Tab') closeSelect();
        return;
      }
    });
    listen(document, 'keydown', event => {
      if (!active || event.key !== 'Escape' || event.repeat || event.defaultPrevented || document.querySelector('dialog[open]')) return;
      if (screen === 'settings') { event.preventDefault(); send('ui_back_click'); backFromSettings(); }
      else if (screen === 'playing') { event.preventDefault(); goTo('pause'); }
      else if (screen === 'pause') { event.preventDefault(); goTo('playing'); }
    });
    render();
    return {
      setActive(value) {
        active = Boolean(value);
        if (!active) {
          closeSelect();
          sliderPointer = null;
          for (const dialog of dialogs) if (dialog.open) dialog.close();
          clearFade();
          if (screen === 'pause' || screen === 'loading') {
            stopLoading();
            screen = screen === 'pause' ? 'playing' : 'menu';
            render();
          }
        } else if (screen === 'start') content.querySelector('[data-play-action="start"]')?.focus({ preventScroll: true });
      },
      destroy() {
        active = false;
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
