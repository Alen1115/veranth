import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(root, rel), 'utf8');

// Directories owned by other workstreams / historical snapshots are excluded:
// bot/ (bot workstream), versions/ (frozen old releases).
const SKIP_DIRS = new Set(['node_modules', '.git', 'versions', 'bot', 'internal']);

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(md|html)$/.test(name)) out.push(full);
  }
  return out;
}

test('internal markdown/html links point at existing files', () => {
  const broken = [];
  for (const file of walk(root)) {
    const text = readFileSync(file, 'utf8');
    const links = [
      ...text.matchAll(/\]\(([^)]+)\)/g),
      ...text.matchAll(/href="([^"]+)"/g),
    ].map((m) => m[1].trim().split(/\s+/)[0].replace(/^<|>$/g, ''));
    for (const link of links) {
      if (/^(https?:|mailto:|#|data:)/.test(link)) continue;
      const target = decodeURIComponent(link.split('#')[0]);
      if (!target) continue;
      if (!existsSync(normalize(join(dirname(file), target)))) {
        broken.push(`${file.slice(root.length + 1)} -> ${link}`);
      }
    }
  }
  assert.deepEqual(broken, []);
});

test('home and simulation pages are offline and mobile-ready', () => {
  for (const page of ['home.html', 'simulation/index.html']) {
    const html = read(page);
    assert.match(html, /<meta name="viewport" content="width=device-width/, page);
    const external = [...html.matchAll(/(?:src|href)="(https?:[^"]+)"/g)].map((m) => m[1]);
    assert.deepEqual(external, [], `${page} must not load external resources`);
    // No fixed pixel widths that would overflow a phone (max-width is fine).
    const fixed = [...html.matchAll(/(?<!max-)(?<!min-)width:\s*(\d+)px/g)]
      .map((m) => Number(m[1])).filter((w) => w > 480);
    assert.deepEqual(fixed, [], `${page} has fixed widths >480px: ${fixed}`);
  }
});

test('headline numbers stay consistent and stale numbers do not resurface', () => {
  const readme = read('README.md');
  assert.match(readme, /Precision 98\.3%/);
  assert.match(readme, /34\.7%/);
  assert.match(read('home.html'), /34\.7%/);
  // pilot-viewer is an internal fragment but must not present superseded
  // benchmark numbers as current.
  const viewerPath = join(root, 'internal/pilot-viewer.html');
  if (existsSync(viewerPath)) {
    const viewer = readFileSync(viewerPath, 'utf8');
    assert.doesNotMatch(viewer, /94\.5%|95\.6%/);
    assert.match(viewer, /98\.3%/);
  }
});

test('README test count matches the actual number of tests', () => {
  let count = 0;
  for (const name of readdirSync(join(root, 'tests'))) {
    if (!name.endsWith('.test.js')) continue;
    count += (read(join('tests', name)).match(/^\s*test\(/gm) || []).length;
  }
  const readme = read('README.zh-TW.md');
  assert.ok(
    readme.includes(`${count} 個測試`) && readme.includes(`${count}/${count}`),
    `README must state the current test count (${count}); update it when adding tests`,
  );
});

test('open source decided: Apache-2.0 LICENSE, NOTICE attribution, package not on npm', () => {
  const license = read('LICENSE');
  assert.match(license, /Apache License/);
  assert.match(license, /Version 2\.0, January 2004/);
  assert.doesNotMatch(license, /DRAFT -- NOT IN EFFECT/);
  const notice = read('NOTICE');
  assert.match(notice, /Written by Muse \(Built with Muse\)/);
  assert.match(notice, /Apache License, Version 2\.0/);
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.license, 'Apache-2.0');
  assert.equal(pkg.version, '0.5.0');
  assert.equal(pkg.private, true, 'private:true prevents accidental npm publish');
});

test('public docs carry the decided license and no private-process wording', () => {
  for (const doc of ['README.md', 'README.zh-TW.md', 'SECURITY.md', 'CONTRIBUTING.md',
    'CODE_OF_CONDUCT.md', 'docs/FAQ.md', 'docs/MAINTENANCE.md']) {
    const text = read(doc);
    assert.doesNotMatch(text, /LICENSE-DRAFT|待拍板|大人|國中/, `${doc}: undecided/private wording`);
  }
  assert.match(read('README.md'), /Apache-2\.0/);
});

test('user-facing docs explain jargon and do not claim the bot does not exist', () => {
  const readme = read('README.zh-TW.md');
  assert.match(readme, /Shadow mode \| 只給建議/);
  assert.match(readme, /改判（override）/);
  assert.match(read('bot/README.md'), /shadow only|suggestions only/i);
  assert.match(read('bot/README.zh-TW.md'), /只建議/);
  assert.doesNotMatch(read('home.html'), /覆寫|fail-open/);
  // bot/ exists as a private self-hosted prototype; docs must not deny it.
  assert.doesNotMatch(read('README.zh-TW.md'), /無真實 Discord bot|還沒有真正接入 Discord/);
});
