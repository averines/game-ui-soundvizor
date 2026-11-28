const { test, expect } = require('@playwright/test');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { observeEvents } = require('./observe-events.cjs');

function fixtureWav() {
  const samples = 4410;
  const bytes = Buffer.alloc(44 + samples * 2);
  bytes.write('RIFF'); bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write('WAVEfmt ', 8); bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(22050, 24); bytes.writeUInt32LE(44100, 28);
  bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36); bytes.writeUInt32LE(samples * 2, 40);
  for (let index = 0; index < samples; index++) bytes.writeInt16LE(Math.round(Math.sin(index / 8) * 8000), 44 + index * 2);
  return bytes;
}

test('a fresh slider drag sounds immediately after keyboard input and throttles only its subsequent changes', async ({ page }) => {
  await page.addInitScript(observeEvents);
  await page.addInitScript(() => {
    window.__sliderAudioStarts = [];
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      window.__sliderAudioStarts.push(this.buffer?.duration);
      return start.apply(this, args);
    };
  });
  await page.goto(pathToFileURL(path.join(__dirname, '../index.html')).href);
  await expect(page.locator('#add-files')).toBeEnabled();
  await page.locator('#file-input').setInputFiles({ name: 'slider.wav', mimeType: 'audio/wav', buffer: fixtureWav() });
  await expect(page.locator('body')).toHaveAttribute('data-save-state', 'saved');
  await page.locator('.sound-card .port--output').press('Enter');
  await page.locator('#slot-list .port--input[data-event="ui_slider_change"]').press('Enter');
  await page.evaluate(() => {
    window.__sliderClock = 1000;
    Object.defineProperty(performance, 'now', { configurable: true, value: () => window.__sliderClock });
  });

  async function inputAt(time, value) {
    await page.evaluate(({ time, value }) => {
      window.__sliderClock = time;
      const slider = document.querySelector('.game-range');
      slider.value = String(value);
      slider.dispatchEvent(new Event('input', { bubbles: true }));
    }, { time, value });
  }
  async function pointerAt(time, type) {
    await page.evaluate(({ time, type }) => {
      window.__sliderClock = time;
      document.querySelector('.game-range').dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1 }));
    }, { time, type });
  }
  async function audioCount(count) {
    await expect.poll(() => page.evaluate(() => window.__sliderAudioStarts.length), { timeout: 2000 }).toBe(count);
  }

  await inputAt(1000, 66); // No pointer is down: this follows the keyboard input path.
  await expect.poll(() => page.evaluate(() => window.__sfxEvents.includes('ui_slider_change'))).toBe(true);
  await audioCount(1);
  await pointerAt(1010, 'pointerdown');
  await expect.poll(() => page.evaluate(() => window.__sfxEvents.includes('ui_slider_drag_start'))).toBe(true);
  await inputAt(1020, 75);
  await audioCount(2); // A previous keyboard change must not suppress a fresh gesture's first sound.
  await expect.poll(() => page.evaluate(() => window.__sfxEvents.includes('ui_slider_change'))).toBe(true);
  await inputAt(1030, 90);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(await page.evaluate(() => window.__sliderAudioStarts.length)).toBe(2);
  await expect(page.getByRole('slider', { name: 'Slider' })).toHaveValue('90');
  await inputAt(1110, 91);
  await audioCount(3);
  await pointerAt(1111, 'pointerup');
  await expect.poll(() => page.evaluate(() => window.__sfxEvents.includes('ui_slider_drag_end'))).toBe(true);
  expect(await page.evaluate(() => window.__sliderAudioStarts.length)).toBe(3);

  // Keyboard actions remain independent of both the completed drag and each other.
  await inputAt(1112, 92);
  await audioCount(4);
  await expect.poll(() => page.evaluate(() => window.__sfxEvents.includes('ui_slider_change'))).toBe(true);
  await inputAt(1113, 93);
  await audioCount(5);
  await expect.poll(() => page.evaluate(() => window.__sfxEvents.includes('ui_slider_change'))).toBe(true);
  expect(await page.evaluate(() => window.__sliderAudioStarts.every(duration => Math.abs(duration - 0.2) < 0.001))).toBe(true);
});
