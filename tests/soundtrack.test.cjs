const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { inflateRawSync } = require('node:zlib');
const test = require('node:test');
const { soundtrackEntries } = require('../compose-soundtrack.cjs');

const read = file => fs.readFileSync(path.join(__dirname, '..', file));
const html = read('dist/index.html').toString('utf8');
const generated = soundtrackEntries();

function readArchive(zip) {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert(end >= 0, 'ZIP central directory is present');
  const files = new Map(), count = zip.readUInt16LE(end + 10);
  let cursor = zip.readUInt32LE(end + 16);
  for (let i = 0; i < count; i++) {
    assert.equal(zip.readUInt32LE(cursor), 0x02014b50);
    const method = zip.readUInt16LE(cursor + 10), length = zip.readUInt32LE(cursor + 20);
    const nameSize = zip.readUInt16LE(cursor + 28);
    const name = zip.toString('utf8', cursor + 46, cursor + 46 + nameSize);
    const local = zip.readUInt32LE(cursor + 42);
    assert.equal(zip.readUInt32LE(local), 0x04034b50);
    const dataStart = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const bytes = zip.subarray(dataStart, dataStart + length);
    assert(method === 8 || method === 0, 'Expected deflated or stored MIDI data');
    assert(!files.has(name), 'Duplicate MIDI filename');
    files.set(name, method === 8 ? inflateRawSync(bytes) : bytes);
    cursor += 46 + nameSize + zip.readUInt16LE(cursor + 30) + zip.readUInt16LE(cursor + 32);
  }
  return files;
}

test('the game embeds exactly the generated flight and boss soundtracks', () => {
  const start = html.indexOf('const midiChannelDefaults='), end = html.indexOf('const midiPatches=', start);
  assert(start >= 0 && end > start);
  const parse = vm.runInNewContext(html.slice(start, end) + '\nparseMidi');
  assert.equal(generated.length, 2);
  const seen = new Set();
  for (const [id, expected] of generated) {
    const marker = '<script id="' + id + '" type="application/json">';
    const offset = html.indexOf(marker);
    assert(offset >= 0);
    assert.deepEqual(JSON.parse(html.slice(offset + marker.length, html.indexOf('</script>', offset))), expected);
    assert.equal(expected.length, 16);
    for (const entry of expected) {
      assert(!seen.has(entry.data), 'Each cue must have different MIDI data');
      seen.add(entry.data);
      const bytes = Uint8Array.from(Buffer.from(entry.data, 'base64'));
      const song = parse(bytes.buffer);
      assert(song.duration > 20);
      assert(new Set(song.notes.filter(note => !note.drum).map(note => note.program)).size >= 4);
    }
  }
});

test('the downloadable archive contains the same 32 MIDI files', () => {
  const files = readArchive(read('downloads/AsteroidPatrol-MIDI.zip'));
  const entries = generated.flatMap(([, items]) => items);
  assert.equal(files.size, entries.length);
  for (const { filename, data } of entries)assert.deepEqual(files.get(filename), Buffer.from(data, 'base64'), filename);
});
