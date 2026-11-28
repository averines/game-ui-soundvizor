const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../src/media.js'), 'utf8');
const sound = new Blob(['audio fixture']);
const replacement = new Blob(['replacement audio fixture']);

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

// Browser integration covers real decoding; this double controls decode completion
// order to reproduce races without timers, a sound device, or codec dependencies.
function fixture() {
  const contexts = [];
  const pendingDecodes = [];
  const buffer = {
    duration: 0.2,
    length: 144,
    numberOfChannels: 2,
    getChannelData(channel) {
      return Float32Array.from({ length: 144 }, () => channel ? -0.7 : 0.2);
    }
  };
  class AudioContext {
    constructor() {
      this.state = 'suspended';
      this.sources = [];
      this.resumeCount = 0;
      contexts.push(this);
    }
    resume() {
      this.resumeCount += 1;
      this.state = 'running';
      return Promise.resolve();
    }
    decodeAudioData() {
      const next = pendingDecodes.shift();
      if (!next) return Promise.resolve(buffer);
      next.entered.resolve();
      return next.result.promise;
    }
    createBufferSource() {
      const node = {
        started: false, stopCount: 0, disconnectCount: 0,
        start() { this.started = true; },
        stop() { this.stopCount += 1; },
        connect(destination) { this.destination = destination; },
        disconnect() { this.disconnectCount += 1; },
        end() { this.onended?.(); }
      };
      this.sources.push(node);
      return node;
    }
    createGain() {
      this.gain = {
        gain: { value: 1, setTargetAtTime(value) { this.value = value; } },
        connect(destination) { this.destination = destination; }
      };
      return this.gain;
    }
  }
  const sandbox = vm.createContext({ Blob, AudioContext, structuredClone });
  vm.runInContext(source, sandbox);
  return {
    player: sandbox.SFXMedia.createPlayer(), contexts, buffer,
    get context() { return contexts[0]; },
    deferDecode() {
      const gate = { entered: deferred(), result: deferred() };
      pendingDecodes.push(gate);
      return gate;
    }
  };
}

test('creating player and analysing waveform never resumes or plays audio', async () => {
  const f = fixture();
  assert.equal(f.contexts.length, 0, 'AudioContext is created lazily');
  const audio = await f.player.decode(sound);
  assert.equal(audio.duration, 0.2);
  assert.equal(audio.peaks.length, 72);
  assert.ok(audio.peaks.every(peak => Math.abs(peak - 0.7) < 0.000001), 'waveform includes the louder stereo channel');
  assert.equal(f.context.resumeCount, 0);
  assert.equal(f.context.sources.length, 0);
});

test('different events overlap, repeated event restarts, and ended sources disconnect', async () => {
  const f = fixture();
  const playing = f.player.play('hover', sound);
  assert.equal(f.context.resumeCount, 1, 'resume happens synchronously during the user action');
  await playing;
  await f.player.play('click', sound);
  const [hover, click] = f.context.sources;
  assert.equal(hover.stopCount, 0);
  assert.equal(click.stopCount, 0);
  await f.player.play('hover', sound);
  const restarted = f.context.sources[2];
  assert.equal(hover.stopCount, 1);
  assert.equal(hover.disconnectCount, 1);
  assert.equal(click.stopCount, 0, 'restarting hover preserves click');
  assert.equal(restarted.started, true);
  click.end();
  assert.equal(click.disconnectCount, 1);
  f.player.stopAll();
  assert.equal(click.stopCount, 0, 'an already ended source is removed from active playback');
  assert.equal(restarted.stopCount, 1);
});

test('a stale decode cannot play after a newer sound replaces the same event', async () => {
  const f = fixture();
  const gate = f.deferDecode();
  const old = f.player.play('click', sound);
  await gate.entered.promise;
  await f.player.play('click', replacement);
  assert.equal(f.context.sources.length, 1);
  gate.result.resolve(f.buffer);
  await old;
  assert.equal(f.context.sources.length, 1, 'only the newest assignment can start');
  assert.equal(f.context.sources[0].stopCount, 0);
});

test('preview replacement stops previous preview and preserves event playback', async () => {
  const f = fixture();
  await f.player.play('click', sound);
  await f.player.play('first', sound, { preview: true });
  await f.player.play('second', replacement, { preview: true });
  const [event, first, second] = f.context.sources;
  assert.equal(event.stopCount, 0);
  assert.equal(first.stopCount, 1);
  assert.equal(second.stopCount, 0);
});

test('a new preview cancels a previous preview that is still decoding', async () => {
  const f = fixture();
  const gate = f.deferDecode();
  const old = f.player.play('first', sound, { preview: true });
  await gate.entered.promise;
  await f.player.play('second', replacement, { preview: true });
  gate.result.resolve(f.buffer);
  await old;
  assert.equal(f.context.sources.length, 1);
  assert.equal(f.context.sources[0].stopCount, 0);
});

for (const operation of ['stop', 'stopAll', 'mute']) {
  test(`${operation} cancels pending decode even if audio becomes enabled again`, async () => {
    const f = fixture();
    const gate = f.deferDecode();
    const pending = f.player.play('pending', sound);
    await gate.entered.promise;
    if (operation === 'stop') f.player.stop('pending');
    if (operation === 'stopAll') f.player.stopAll();
    if (operation === 'mute') {
      f.player.setMuted(true);
      f.player.setMuted(false);
    }
    gate.result.resolve(f.buffer);
    await pending;
    assert.equal(f.context.sources.length, 0, 'cancelled request must never start later');
    await f.player.play('pending', sound);
    assert.equal(f.context.sources.length, 1, 'an explicit later action can play again');
  });
}

test('mute stops active audio and suppresses subsequent play attempts', async () => {
  const f = fixture();
  await f.player.play('click', sound);
  f.player.setMuted(true);
  assert.equal(f.context.sources[0].stopCount, 1);
  await f.player.play('other', replacement);
  assert.equal(f.context.sources.length, 1);
});

test('decode errors are surfaced and a corrected retry can play the same event', async () => {
  const f = fixture();
  const gate = f.deferDecode();
  const invalid = f.player.play('click', sound);
  const rejected = assert.rejects(invalid, /Unsupported codec/);
  await gate.entered.promise;
  gate.result.reject(new Error('Unsupported codec'));
  await rejected;
  assert.equal(f.context.sources.length, 0);
  await f.player.play('click', sound);
  assert.equal(f.context.sources.length, 1);
});

test('master volume is lazy and applies to event and preview playback', async () => {
  const f = fixture();
  f.player.setVolume(0.4);
  assert.equal(f.contexts.length, 0);
  await f.player.play('click', sound);
  await f.player.play('preview', sound, { preview: true });
  assert.equal(f.context.gain.gain.value, 0.4);
  assert.ok(f.context.sources.every(source => source.destination === f.context.gain));
  f.player.setVolume(0);
  assert.equal(f.context.gain.gain.value, 0);
  for (const invalid of [-1, 2, NaN, '0.5']) assert.throws(() => f.player.setVolume(invalid), /Volume/);
});

test('reset cancels pending playback and discards decoded project cache', async () => {
  const f = fixture();
  await f.player.play('click', sound);
  const gate = f.deferDecode();
  const pending = f.player.play('pending', replacement);
  await gate.entered.promise;
  f.player.reset();
  gate.result.resolve(f.buffer);
  await pending;
  assert.equal(f.context.sources.length, 1);
  assert.equal(f.context.sources[0].stopCount, 1);
  const fresh = f.deferDecode();
  const replay = f.player.play('click', sound);
  await fresh.entered.promise;
  fresh.result.resolve(f.buffer);
  await replay;
  assert.equal(f.context.sources.length, 2);
});
