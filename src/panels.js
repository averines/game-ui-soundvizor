(() => {
  'use strict';

  function mount({ onBeforeChange = () => {}, onLayout = () => {} } = {}) {
    const workbench = document.querySelector('.workbench');
    const soundStage = workbench?.querySelector('.sound-stage');
    if (!workbench || !soundStage) return () => {};

    const abort = new AbortController();
    const restoreTools = document.createElement('div');
    restoreTools.className = 'panel-restore-tools';
    restoreTools.hidden = true;
    soundStage.append(restoreTools);
    const records = [];
    let layoutFrame = 0;

    function scheduleLayout(afterLayout = () => {}) {
      cancelAnimationFrame(layoutFrame);
      layoutFrame = requestAnimationFrame(() => { layoutFrame = 0; onLayout(); afterLayout(); });
    }

    function closeFloatingContent(panel) {
      for (const dialog of panel.querySelectorAll('dialog[open]')) dialog.close();
      // The stand owns the open state, including its manual popover fallback.
      for (const trigger of panel.querySelectorAll('[aria-expanded="true"][aria-controls], [aria-expanded="true"][popovertarget]')) {
        if (trigger instanceof HTMLButtonElement) trigger.click();
      }
      if ('popover' in HTMLElement.prototype) {
        for (const popover of panel.querySelectorAll('[popover]')) {
          if (popover.matches(':popover-open')) popover.hidePopover();
        }
      }
    }

    function setHidden(record, hidden) {
      onBeforeChange();
      if (hidden) closeFloatingContent(record.panel);
      record.panel.hidden = hidden;
      workbench.classList.toggle(record.className, hidden);
      record.restore.hidden = !hidden;
      restoreTools.hidden = !records.some(item => item.panel.hidden);
      // Restore focus after the panel has finished changing the layout.
      scheduleLayout(() => { if (hidden) record.restore.focus(); else record.toggle.focus(); });
    }

    for (const config of [
      { kind: 'game', hideLabel: 'Hide playground', showLabel: 'Show playground', path: 'm13 5-7 7 7 7' },
      { kind: 'events', hideLabel: 'Hide events', showLabel: 'Show events', path: 'm9 5 7 7-7 7' }
    ]) {
      const panel = workbench.querySelector(`.panel--${config.kind}`);
      const heading = panel?.querySelector('.panel-heading');
      if (!heading) continue;
      const originalId = panel.id;
      panel.id ||= `${config.kind}-panel`;
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'panel-toggle';
      toggle.setAttribute('aria-label', config.hideLabel);
      toggle.setAttribute('aria-controls', panel.id);
      toggle.title = config.hideLabel;
      toggle.innerHTML = `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="${config.path}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
      const restore = document.createElement('button');
      restore.type = 'button';
      restore.className = `panel-toggle panel-restore panel-restore--${config.kind}`;
      restore.textContent = config.showLabel;
      restore.setAttribute('aria-controls', panel.id);
      restore.hidden = true;
      const record = { panel, toggle, restore, originalId, className: `is-${config.kind}-hidden` };
      records.push(record);
      heading.append(toggle);
      restoreTools.append(restore);
      toggle.addEventListener('click', () => setHidden(record, true), { signal: abort.signal });
      restore.addEventListener('click', () => setHidden(record, false), { signal: abort.signal });
    }

    return () => {
      abort.abort();
      cancelAnimationFrame(layoutFrame);
      for (const record of records) {
        record.panel.hidden = false;
        record.panel.id = record.originalId;
        workbench.classList.remove(record.className);
        record.toggle.remove();
      }
      restoreTools.remove();
      onLayout();
    };
  }

  globalThis.SFXPanels = { mount };
})();
