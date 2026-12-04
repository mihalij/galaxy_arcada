const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

const dist = path.join(__dirname, '../dist');
const read = file => fs.readFileSync(path.join(dist, file), 'utf8');

test('the game script compiles and each direct UI reference resolves to one element', () => {
  const html = read('index.html');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 1, 'Expected one executable game script');
  assert.doesNotThrow(() => new vm.Script(scripts[0][1], { filename: 'index.html' }));
  const markup = html.slice(0, scripts[0].index);
  const ids = [...markup.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
  const known = new Set(ids);
  assert.equal(known.size, ids.length, 'Duplicate markup ID');
  for (const [, id] of scripts[0][1].matchAll(/\bui\.([A-Za-z_$][\w$]*)/g)) {
    assert(known.has(id), 'Missing #' + id);
  }
});

test('install manifest stays relative and its icon files ship with the game', () => {
  const manifest = JSON.parse(read('app.webmanifest'));
  assert.equal(manifest.start_url, './');
  assert.equal(manifest.scope, './');
  for (const icon of manifest.icons) {
    assert(icon.src.startsWith('./'));
    assert(fs.statSync(path.join(dist, icon.src)).isFile());
  }
});
