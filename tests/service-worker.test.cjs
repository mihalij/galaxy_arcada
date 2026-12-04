const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

const source = fs.readFileSync(path.join(__dirname, '../dist/sw.js'), 'utf8');
const home = 'https://example.test/galaxy_arcada/';

function worker() {
  const handlers = new Map(), stores = new Map();
  let offline = false, writeFailure = false, networkCalls = 0;
  const response = text => ({ ok: true, redirected: false, text, clone: () => response(text) });
  const absolute = key => typeof key === 'string' ? key : key.url;
  async function open(key) {
    if (!stores.has(key)) stores.set(key, new Map());
    const entries = stores.get(key);
    return {
      async addAll(urls) { for (const url of urls) entries.set(url, response(url)); },
      async put(url, payload) {
        if (writeFailure) throw Error('Cache quota exceeded');
        entries.set(url, payload);
      },
      async match(url) { return entries.get(absolute(url)); }
    };
  }
  vm.runInNewContext(source, {
    URL,
    self: {
      registration: { scope: home },
      clients: { claim() {} },
      skipWaiting() {},
      addEventListener(name, callback) { handlers.set(name, callback); }
    },
    caches: {
      open,
      async keys() { return Array.from(stores.keys()); },
      async delete(key) { return stores.delete(key); }
    },
    async fetch(input) {
      networkCalls++;
      if (offline) throw Error('Offline');
      return response(absolute(input));
    }
  });
  const lifecycle = name => new Promise(resolve => handlers.get(name)({ waitUntil: resolve }));
  function fetch(url, { method = 'GET', mode = 'navigate' } = {}) {
    let result;
    handlers.get('fetch')({
      request: { url, mode, method },
      respondWith(value) { result = value; }
    });
    return result;
  }
  return {
    stores, open, lifecycle, fetch,
    goOffline() { offline = true; },
    failWrites() { writeFailure = true; },
    networkCalls: () => networkCalls
  };
}

test('opens both project entry URLs offline after the first visit', async () => {
  const app = worker();
  await app.lifecycle('install');
  app.goOffline();
  for (const url of [home, home + 'index.html', home + 'index.html?offline=1']) {
    assert.equal((await app.fetch(url)).text, home);
  }
  assert.equal((await app.fetch(home + 'icon-192.png', { mode: 'no-cors' })).text, home + 'icon-192.png');
  assert.equal(app.networkCalls(), 4);
  assert.equal(app.fetch('https://example.test/another-game/'), undefined);
});

test('updates only its own caches and stays playable when cache writes fail', async () => {
  const app = worker();
  await app.open('asteroid-patrol:/galaxy_arcada/:older-build');
  await app.open('asteroid-patrol:/another-game/:older-build');
  await app.lifecycle('install');
  await app.lifecycle('activate');
  assert.equal(app.stores.has('asteroid-patrol:/galaxy_arcada/:older-build'), false);
  assert.equal(app.stores.has('asteroid-patrol:/another-game/:older-build'), true);
  app.failWrites();
  const url = home + 'index.html?online=1';
  assert.equal((await app.fetch(url)).text, url);
});
