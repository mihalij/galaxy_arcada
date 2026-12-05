const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const prepareAndroidAssets = require('../scripts/prepare-android-assets.cjs');

test('Android assets use the live game source with local styling and document export', () => {
  using output = fs.mkdtempDisposableSync(path.join(os.tmpdir(), 'patrol-android-'));
  prepareAndroidAssets(output.path);
  const html = fs.readFileSync(path.join(output.path, 'index.html'), 'utf8');
  assert.match(html, /<html lang="ru" data-platform="android">/);
  assert.match(html, /<style id="androidCompact">\s+html\[data-platform=android\]/);
  assert.match(html, /location\.href='\/save-progress#'\+encodeURIComponent\(json\)/);
  assert.doesNotMatch(html, /navigator\.serviceWorker\.register/);
  for (const [, script] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
    assert.doesNotThrow(() => new vm.Script(script));
  }
  for (const filename of ['app.webmanifest', 'icon-192.png', 'icon-512.png']) {
    assert.deepEqual(fs.readFileSync(path.join(output.path, filename)),
      fs.readFileSync(path.join(__dirname, '../dist', filename)));
  }
});
