const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const source = path.join(root, 'dist');

function replaceSection(html, pattern, replacement) {
  const matches = [...html.matchAll(pattern)];
  if (matches.length !== 1) throw Error('Expected exactly one Android asset marker: ' + pattern);
  return html.replace(pattern, () => replacement);
}

function prepareAndroidAssets(output) {
  const css = fs.readFileSync(path.join(root, 'native/android/compact.css'), 'utf8').replaceAll('\r\n', '\n');
  let html = fs.readFileSync(path.join(source, 'index.html'), 'utf8').replaceAll('\r\n', '\n');
  html = replaceSection(html, /<html lang="ru">/g, '<html lang="ru" data-platform="android">');
  html = replaceSection(html, /<style id="compactFlightHud">/g,
    '<style id="androidCompact">\n' + css + '</style>\n<style id="compactFlightHud">');
  html = replaceSection(html, /^if\(window\.isSecureContext.*?navigator\.serviceWorker\.register.*?$/gm, '');
  html = replaceSection(html, /^  ui\.backupExport\.onclick=\(\)=>\{[\s\S]*?^  \};$/gm, `  ui.backupExport.onclick=()=>{
    const json=JSON.stringify(createBackup());
    if(new Blob([json]).size>maxBackupSize){
      setText(ui.backupStatus,'Резервная копия слишком большая.');
      return;
    }
    location.href='/save-progress#'+encodeURIComponent(json);
  };`);

  fs.mkdirSync(output, { recursive: true });
  for (const filename of ['app.webmanifest', 'icon-192.png', 'icon-512.png']) {
    fs.copyFileSync(path.join(source, filename), path.join(output, filename));
  }
  fs.writeFileSync(path.join(output, 'index.html'), html);
}

if (require.main === module) {
  const [output, ...rest] = process.argv.slice(2);
  if (!output || rest.length) {
    console.error('Usage: node scripts/prepare-android-assets.cjs <assets-directory>');
    process.exitCode = 1;
  } else {
    prepareAndroidAssets(path.resolve(output));
  }
}
module.exports = prepareAndroidAssets;
