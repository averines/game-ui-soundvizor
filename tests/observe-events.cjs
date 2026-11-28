// Observe the existing event indicators without adding diagnostic UI to the app.
function observeEvents() {
  window.__sfxEvents = [];
  document.addEventListener('DOMContentLoaded', () => {
    new MutationObserver(records => {
      for (const record of records) {
        const node = record.target;
        if (node.matches('.event-slot[data-event]') && node.classList.contains('is-fired')) {
          window.__sfxEvents.push(node.dataset.event);
        }
      }
    }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class'] });
  });
}
module.exports = { observeEvents };
