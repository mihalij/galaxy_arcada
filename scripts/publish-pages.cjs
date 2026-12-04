const { spawnSync } = require('node:child_process');
const path = require('node:path');

const root = path.resolve(__dirname, '..');

function run(command, args, capture = false) {
  const result = spawnSync(command, args, {
    cwd: root,
    encoding: 'utf8',
    stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit',
    windowsHide: true
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error(command + ' ' + args[0] + ' failed (' + (result.signal ?? result.status) + ')');
  return result.stdout?.trim();
}
function git(...args) {
  return run('git', args, true);
}

function publish(args) {
  if (args.length > 1 || (args.length === 1 && args[0] !== '--push')) {
    throw Error('Usage: node scripts/publish-pages.cjs [--push]');
  }
  if (git('branch', '--show-current') !== 'main') throw Error('Check out main before publishing the game.');
  if (git('status', '--porcelain')) throw Error('Commit or set aside local changes before publishing the game.');

  const main = git('rev-parse', 'HEAD');
  run(process.execPath, ['--test']);
  run(process.execPath, ['scripts/check-browser.cjs']);
  if (git('rev-parse', 'HEAD') !== main || git('status', '--porcelain')) {
    throw Error('The checkout changed during tests. Run publication again.');
  }

  const pages = git('subtree', 'split', '--prefix=dist', main);
  if (!/^[a-f0-9]{40,64}$/.test(pages) || git('rev-parse', pages + '^{tree}') !== git('rev-parse', main + ':dist')) {
    throw Error('The Pages candidate does not match the tested dist directory.');
  }
  console.log('Verified source ' + main + ' and Pages candidate ' + pages);
  if (!args.length) {
    console.log('Dry run. To push both branches atomically, rerun with --push.');
    return;
  }
  run('git', ['push', '--atomic', 'origin', main + ':refs/heads/main', pages + ':refs/heads/gh-pages']);

  const branches = new Map(git('ls-remote', 'origin', 'refs/heads/main', 'refs/heads/gh-pages')
    .split('\n').map(line => line.split(/\s+/).reverse()));
  if (branches.get('refs/heads/main') !== main || branches.get('refs/heads/gh-pages') !== pages) {
    throw Error('GitHub branch heads do not match the tested commits.');
  }
  console.log('GitHub branch heads verified. GitHub Pages builds from gh-pages.');
}

try {
  publish(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
