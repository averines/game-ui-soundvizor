const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const context = vm.createContext({ File });
for (const name of ['core', 'samples']) vm.runInContext(fs.readFileSync(path.join(__dirname, `../src/${name}.js`), 'utf8'), context);

test('sample files contain distinct, deterministic, quiet PCM audio with smooth ends', async () => {
  const files = context.SFXSamples.createFiles();
  const again = context.SFXSamples.createFiles();
  assert.equal(files.length, 3);
  assert.equal(new Set(files.map(file => file.name)).size, 3);
  for (let index = 0; index < files.length; index++) {
    const file = files[index];
    assert.equal(file.type, 'audio/wav');
    const bytes = Buffer.from(await file.arrayBuffer());
    assert.deepEqual(bytes, Buffer.from(await again[index].arrayBuffer()));
    assert.equal(bytes.toString('ascii', 0, 4), 'RIFF');
    assert.equal(bytes.toString('ascii', 8, 16), 'WAVEfmt ');
    assert.equal(bytes.readUInt32LE(4), bytes.length - 8);
    assert.equal(bytes.readUInt32LE(16), 16);
    assert.equal(bytes.readUInt16LE(20), 1);
    assert.equal(bytes.readUInt16LE(22), 1);
    assert.equal(bytes.readUInt16LE(34), 16);
    assert.equal(bytes.toString('ascii', 36, 40), 'data');
    assert.equal(bytes.readUInt32LE(40), bytes.length - 44);
    const rate = bytes.readUInt32LE(24);
    assert.equal(bytes.readUInt32LE(28), rate * 2);
    const duration = (bytes.length - 44) / 2 / rate;
    assert.ok(duration >= .08 && duration <= .5);
    let peak = 0, energy = 0;
    for (let offset = 44; offset < bytes.length; offset += 2) {
      const value = bytes.readInt16LE(offset) / 32768;
      peak = Math.max(peak, Math.abs(value)); energy += value * value;
    }
    assert.ok(peak > .05 && peak < .5, `${file.name}: peak ${peak}`);
    assert.ok(Math.sqrt(energy / ((bytes.length - 44) / 2)) > .01);
    assert.equal(bytes.readInt16LE(44), 0);
    assert.ok(Math.abs(bytes.readInt16LE(bytes.length - 2)) < 16);
  }
});

test('every sample assignment references an existing event and one of the generated files', () => {
  const names = new Set(context.SFXSamples.createFiles().map(file => file.name));
  const eventIds = new Set(context.SFXCore.EVENTS.map(event => event.id));
  const used = new Set();
  for (const [name, ids] of Object.entries(context.SFXSamples.assignments)) {
    assert.ok(names.has(name));
    assert.ok(ids.length > 0);
    for (const id of ids) {
      assert.ok(eventIds.has(id));
      assert.ok(!used.has(id)); used.add(id);
    }
  }
  assert.equal(Object.keys(context.SFXSamples.assignments).length, names.size);
});
