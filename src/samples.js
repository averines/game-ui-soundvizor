/* Three original, locally generated PCM WAV sounds for the first-run sample. */
(() => {
  'use strict';
  const sampleRate = 22050;

  function tone(time, start, duration, frequency, amplitude, sweep = 0) {
    const t = time - start;
    if (t < 0 || t >= duration) return 0;
    const envelope = Math.min(1, t / .005) * Math.min(1, (duration - t) / .02) * Math.exp(-3 * t / duration);
    const phase = 2 * Math.PI * (frequency * t + sweep * t * t / 2);
    return amplitude * envelope * (Math.sin(phase) + .15 * Math.sin(2 * phase));
  }

  function wave(duration, signal) {
    const count = Math.round(sampleRate * duration);
    const buffer = new ArrayBuffer(44 + count * 2);
    const view = new DataView(buffer);
    const text = (offset, value) => {
      for (let index = 0; index < value.length; index++) view.setUint8(offset + index, value.charCodeAt(index));
    };
    text(0, 'RIFF'); view.setUint32(4, buffer.byteLength - 8, true); text(8, 'WAVE');
    text(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true);
    view.setUint16(22, 1, true); view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
    text(36, 'data'); view.setUint32(40, count * 2, true);
    for (let index = 0; index < count; index++) {
      const value = Math.max(-1, Math.min(1, signal(index / sampleRate)));
      view.setInt16(44 + index * 2, Math.round(value * 32767), true);
    }
    return buffer;
  }

  function createFiles() {
    const sounds = [
      ['Sample hover.wav', .1, time => tone(time, 0, .1, 700, .14, 1800)],
      ['Sample click.wav', .08, time => tone(time, 0, .08, 1600, .25, -11000)],
      ['Sample success.wav', .5, time => tone(time, 0, .3, 523.25, .18)
        + tone(time, .09, .31, 659.25, .18) + tone(time, .18, .32, 783.99, .18)]
    ];
    return sounds.map(([name, duration, signal]) => new File([wave(duration, signal)], name, { type: 'audio/wav', lastModified: 0 }));
  }

  const assignments = Object.freeze({
    'Sample hover.wav': Object.freeze(['ui_start_hover', 'ui_button_hover', 'ui_menu_hover']),
    'Sample click.wav': Object.freeze(['ui_start_click', 'ui_button_click', 'ui_menu_click']),
    'Sample success.wav': Object.freeze(['ui_notification_success'])
  });
  globalThis.SFXSamples = Object.freeze({ createFiles, assignments });
})();
