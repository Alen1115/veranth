import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateConfig } from '../bot/config.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(root, rel), 'utf8');
const PKG_VERSION = JSON.parse(read('package.json')).version;
const versionRe = new RegExp(PKG_VERSION.replaceAll('.', '\\.'));

// Historical snapshots are excluded: versions/ (frozen old releases)
// and internal/ (process notes). bot/ IS covered (audit 2027-01-01,
// written by Muse): its setup guides are user-facing docs and their
// links/anchors rot exactly like the rest.
const SKIP_DIRS = new Set(['node_modules', '.git', 'versions', 'internal']);

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(md|html)$/.test(name)) out.push(full);
  }
  return out;
}

// GitHub-style heading slug + explicit id/name anchors, so a link
// to file.md#some-heading is checked against the heading that
// actually exists, not just the file (audit 2027-01-01, Muse).
const slugify = (s) => s.trim().toLowerCase()
  .replace(/<[^>]+>/g, '').replace(/[`*_~]/g, '')
  .replace(/[^\p{L}\p{N}\s\-_]/gu, '').trim().replace(/\s+/g, '-');
const anchorCache = new Map();
function anchorsOf(file) {
  if (anchorCache.has(file)) return anchorCache.get(file);
  const text = readFileSync(file, 'utf8')
    .replace(/```[\s\S]*?```/g, ''); // headings in code fences are not anchors
  const set = new Set();
  const seen = new Map();
  for (const m of text.matchAll(/^#{1,6}\s+(.+?)\s*#*\s*$/gm)) {
    let slug = slugify(m[1]);
    const dup = seen.get(slug) || 0;
    seen.set(slug, dup + 1);
    if (dup) slug = `${slug}-${dup}`;
    set.add(slug);
  }
  for (const m of text.matchAll(/\b(?:id|name)="([^"]+)"/g)) set.add(m[1]);
  anchorCache.set(file, set);
  return set;
}

test('internal markdown/html links point at existing files and anchors', () => {
  const broken = [];
  for (const file of walk(root)) {
    const text = readFileSync(file, 'utf8');
    const links = [
      ...text.matchAll(/\]\(([^)]+)\)/g),
      ...text.matchAll(/href="([^"]+)"/g),
    ].map((m) => m[1].trim().split(/\s+/)[0].replace(/^<|>$/g, ''));
    for (const link of links) {
      if (/^(https?:|mailto:|data:)/.test(link)) continue;
      const [pathPart, anchor] = link.split('#');
      let target = file;
      if (pathPart) {
        target = normalize(join(dirname(file), decodeURIComponent(pathPart)));
        if (!existsSync(target)) {
          broken.push(`${file.slice(root.length + 1)} -> ${link} (missing file)`);
          continue;
        }
      }
      if (anchor && /\.(md|html)$/.test(target) &&
          !anchorsOf(target).has(decodeURIComponent(anchor))) {
        broken.push(`${file.slice(root.length + 1)} -> ${link} (missing anchor)`);
      }
    }
  }
  assert.deepEqual(broken, []);
});

test('home and simulation pages are offline and mobile-ready', () => {
  for (const page of ['home.html', 'simulation/index.html']) {
    const html = read(page);
    assert.match(html, /<meta name="viewport" content="width=device-width/, page);
    // Loading external resources breaks offline use; plain navigation
    // links (<a href>) are fine — they only load when clicked
    // (v0.7.6: home.html doc links point at GitHub blob rendering).
    const external = [...html.matchAll(/<(?:script|img|iframe|link|source|video|audio|embed|object)\b[^>]*(?:src|href)="(https?:[^"]+)"/gi)].map((m) => m[1]);
    assert.deepEqual(external, [], `${page} must not load external resources`);
    // No fixed pixel widths that would overflow a phone (max-width is fine).
    const fixed = [...html.matchAll(/(?<!max-)(?<!min-)width:\s*(\d+)px/g)]
      .map((m) => Number(m[1])).filter((w) => w > 480);
    assert.deepEqual(fixed, [], `${page} has fixed widths >480px: ${fixed}`);
  }
});

test('headline numbers stay consistent and stale numbers do not resurface', () => {
  const readme = read('README.md');
  assert.match(readme, /Precision 96\.6%/);
  assert.match(readme, /21.0%/);
  assert.match(read('home.html'), /21.0%/);
  // pilot-viewer is an internal fragment but must not present superseded
  // benchmark numbers as current.
  const viewerPath = join(root, 'internal/pilot-viewer.html');
  if (existsSync(viewerPath)) {
    const viewer = readFileSync(viewerPath, 'utf8');
    assert.doesNotMatch(viewer, /94\.5%|95\.6%/);
    assert.match(viewer, /98\.3%/);
  }
});

// Actual test count, read dynamically (audit 2027-01-01, written by
// Muse): every surface that states a count is guarded against the
// real number, English first — not only the ZH README. When tests
// are added, update every doc named here in the same change.
function actualTestCount() {
  let count = 0;
  for (const name of readdirSync(join(root, 'tests'))) {
    if (!name.endsWith('.test.js')) continue;
    count += (read(join('tests', name)).match(/^\s*test\(/gm) || []).length;
  }
  return count;
}

test('stated test counts match the actual number of tests', () => {
  const count = actualTestCount();
  const guarded = [
    ['README.md', [`${count} tests`, `${count}/${count}`]],
    ['README.zh-TW.md', [`${count} 個測試`, `${count}/${count}`]],
    ['QUICKSTART.en.md', [`${count} tests`, `${count}/${count}`]],
    ['QUICKSTART.zh-TW.md', [`${count} 個測試`, `${count}/${count}`]],
    ['docs/QUICKSTART.md', [`tests ${count} / pass ${count}`]],
    ['docs/QUICKSTART.zh-TW.md', [`tests ${count} / pass ${count}`]],
    ['BENCHMARK.md', [`${count}/${count}`]],
    ['BENCHMARK.zh-TW.md', [`${count}/${count}`]],
    ['home.html', [`<b>${count}/${count}</b>`]],
    ['CONTRIBUTING.md', [`${count} tests`, `${count}/${count}`]],
    ['CONTRIBUTING.zh-TW.md', [`${count}/${count}`]],
  ];
  for (const [doc, needles] of guarded) {
    const text = read(doc);
    for (const needle of needles) {
      assert.ok(text.includes(needle),
        `${doc} must state the current test count (${count}); ` +
        `missing "${needle}" — update it when adding tests`);
    }
  }
});

test('open source decided: Apache-2.0 LICENSE, NOTICE attribution, package published on npm', () => {
  const license = read('LICENSE');
  assert.match(license, /Apache License/);
  assert.match(license, /Version 2\.0, January 2004/);
  assert.doesNotMatch(license, /DRAFT -- NOT IN EFFECT/);
  const notice = read('NOTICE');
  assert.match(notice, /Written by Muse \(Built with Muse\)/);
  assert.match(notice, /Apache License, Version 2\.0/);
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.license, 'Apache-2.0');
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
  assert.equal(pkg.name, 'veranth');
  assert.notEqual(pkg.private, true, 'package is published on npm, so private must not block publishing');
  assert.equal(pkg.publishConfig?.access, 'public');
  assert.match(read('README.md'), /npm install veranth/);
  assert.doesNotMatch(read('README.md'), /not on npm/);
  assert.doesNotMatch(read('README.zh-TW.md'), /未發布 npm/);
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

  // --- drift guards added after the fresh-install acceptance pass ---
  // (assertions live inside this existing test so the headline test
  // count does not change when guards are added)
  for (const doc of ['CONTRIBUTING.md', 'CONTRIBUTING.zh-TW.md']) {
    // Count itself is guarded dynamically above; stale counts stay out.
    assert.doesNotMatch(read(doc), /\b209\b|\b243\b/, `${doc}: stale test count`);
  }
  // The PR template must not hardcode a test count that goes stale
  // (written by Muse); contributors report their own run's count.
  assert.doesNotMatch(read('.github/PULL_REQUEST_TEMPLATE.md'),
    new RegExp(`\\b${actualTestCount()}\\b`),
    'PR template: hardcoded test count');
  for (const doc of ['SECURITY.md', 'SECURITY.zh-TW.md']) {
    assert.match(read(doc), /0.14.x/, `${doc}: supported version`);
    assert.doesNotMatch(read(doc), /0.5.x|0.6.x|0.7.x|0.8.x|0.11.x|0.12.x/, `${doc}: stale supported version`);
  }
  // Optional memory file: documented as off by default, both languages,
  // and commented out in .env.example so nobody enables it by accident.
  assert.match(read('bot/SETUP.md'), /VERANTH_MEMORY_FILE/);
  assert.match(read('bot/SETUP.md'), /off by default/i);
  assert.match(read('bot/SETUP.zh-TW.md'), /VERANTH_MEMORY_FILE/);
  assert.match(read('bot/SETUP.zh-TW.md'), /預設關閉/);
  assert.match(read('bot/.env.example'), /#VERANTH_MEMORY_FILE=/);
  assert.doesNotMatch(read('bot/.env.example'), /^VERANTH_MEMORY_FILE=/m);
  const dockerfile = read('Dockerfile');
  for (const key of ['DISCORD_BOT_TOKEN', 'VERANTH_ADMIN_CHANNEL_ID', 'VERANTH_GUILD_ID']) {
    assert.match(dockerfile, new RegExp(key), `Dockerfile names ${key}`);
  }
  assert.match(dockerfile, /all three are required/);
  assert.doesNotMatch(dockerfile, /optional/i);
  const fly = read('fly.toml');
  assert.match(fly, /fly apps create/);
  assert.match(fly, /VERANTH_GUILD_ID/);
  // Step 5 must add the bot itself to the private channel, both languages.
  assert.match(read('bot/SETUP.md'), /Add the bot itself to that channel/);
  assert.match(read('bot/SETUP.zh-TW.md'), /把 bot 本身也加進這個頻道/);
  // Join-only cap: no doc may promise block from joining alone.
  for (const doc of ['bot/README.md', 'bot/README.zh-TW.md', 'bot/SETUP.md',
    'bot/SETUP.zh-TW.md', 'bot/mock-test.js']) {
    assert.doesNotMatch(read(doc),
      /review\/block|review \/ block|審核／阻擋建議|can reach a block|建議可以到阻擋/,
      `${doc}: join-only block claim`);
  }
  assert.match(read('bot/README.md'), /cap at review/);
  assert.match(read('bot/README.zh-TW.md'), /最高到 review/);
  // Quickstart links, Route C output shape, Route D required variables.
  assert.match(read('QUICKSTART.en.md'), /docs\/QUICKSTART\.zh-TW\.md/);
  assert.doesNotMatch(read('QUICKSTART.en.md'), /\(Chinese\)|all Chinese/);
  for (const doc of ['docs/QUICKSTART.md', 'docs/QUICKSTART.zh-TW.md']) {
    assert.doesNotMatch(read(doc), /allow allow/, `${doc}: two lines, not one`);
  }
  for (const doc of ['QUICKSTART.en.md', 'docs/QUICKSTART.md', 'docs/QUICKSTART.zh-TW.md']) {
    for (const key of ['DISCORD_BOT_TOKEN', 'VERANTH_ADMIN_CHANNEL_ID', 'VERANTH_GUILD_ID']) {
      assert.match(read(doc), new RegExp(key), `${doc} Route D names ${key}`);
    }
  }
  assert.match(read('README.zh-TW.md'), /英文版：\[README\.md\]\(README\.md\)/);
  // Language policy: English canonical, Traditional Chinese alongside.
  for (const doc of ['docs/INDEX.zh-TW.md', 'docs/MAINTENANCE.zh-TW.md']) {
    assert.match(read(doc), /英文為準/, `${doc}: language policy`);
    assert.doesNotMatch(read(doc), /繁中為準|英文只維護|英文目前只有/, `${doc}: stale language policy`);
  }
  for (const doc of ['docs/MAINTENANCE.md', 'docs/MAINTENANCE.zh-TW.md']) {
    assert.doesNotMatch(read(doc), /2,700/, `${doc}: stale line count`);
  }
  assert.doesNotMatch(read('docs/FAQ.zh-TW.md'), /現在連公開都還沒/);
  assert.doesNotMatch(read('BENCHMARK.md'), /decision before publication/);
  assert.doesNotMatch(read('BENCHMARK.zh-TW.md'), /公開前仍需決定/);
  assert.match(read('launch.html'), /VERANTH_GUILD_ID/);
  assert.match(read('launch.html'), /建議卡已暫停/);
  // Historical / outdated framing must not resurface.
  assert.match(read('ARCHITECTURE.md'), /Historical document/);
  assert.match(read('ARCHITECTURE.md'), /not adopted/);
  assert.match(read('ARCHITECTURE.zh-TW.md'), /歷史文件/);
  for (const doc of ['docs/DEVELOPER.md', 'docs/DEVELOPER.zh-TW.md',
    'docs/PRIVACY_SECURITY.md', 'docs/PRIVACY_SECURITY.zh-TW.md']) {
    assert.doesNotMatch(read(doc), /internal prototype|內部原型|Internal-test prototype|內部測試原型/i,
      `${doc}: outdated prototype framing`);
  }
  assert.match(read('docs/API.md'), /pre-1\.0/);
  assert.match(read('docs/API.zh-TW.md'), /pre-1\.0/);
  for (const doc of ['README.md', 'README.zh-TW.md', 'QUICKSTART.en.md',
    'docs/QUICKSTART.md', 'docs/QUICKSTART.zh-TW.md',
    'docs/DEVELOPER.md', 'docs/DEVELOPER.zh-TW.md']) {
    assert.match(read(doc), /git clone https:\/\/github\.com\/Alen1115\/veranth/,
      `${doc}: clone instructions`);
  }
  assert.doesNotMatch(read('docs/DEVELOPER.md'), /unzipping|\.zip/);
  assert.doesNotMatch(read('bot/SETUP.md'), /Tell Muse/);
  assert.doesNotMatch(read('bot/SETUP.zh-TW.md'), /告訴 Muse/);
  assert.match(read('bot/SETUP.md'), /github\.com\/Alen1115\/veranth\/issues/);
  assert.doesNotMatch(read('README.md'), /Fully offline|Zero-cost|private test\)/);
  assert.match(read('README.md'), /Offline demo/);
  assert.match(read('README.md'), /cloud may cost/);
  assert.match(read('docs/FAQ.md'), /cloud platform, that\s+platform may charge/);
  assert.match(read('home.html'), /雲端平台 24 小時跑，超出該平台免費方案可能要付費/);
  for (const doc of ['assets/README.md', 'assets/README.zh-TW.md']) {
    assert.match(read(doc), /showcase\.zh-TW\.svg/, `${doc}: showcase list`);
    assert.match(read(doc), /NOTICE/, `${doc}: trademark note`);
    assert.doesNotMatch(read(doc), /wait for the licensing|要等授權與商標決定/, `${doc}: stale licensing`);
  }
  // English placeholders are "not filled in", and config errors are
  // bilingual and name cloud environment variables, not only bot/.env.
  const base = { VERANTH_ADMIN_CHANNEL_ID: '123456789012345678', VERANTH_GUILD_ID: '123456789012345679' };
  assert.throws(
    () => validateConfig({ ...base, DISCORD_BOT_TOKEN: 'paste-the-token-from-step-2' }),
    /還沒填鑰匙.*EN:.*cloud platform/s);
  assert.throws(
    () => validateConfig({ DISCORD_BOT_TOKEN: 'x'.repeat(50),
      VERANTH_ADMIN_CHANNEL_ID: 'paste-the-channel-ID-from-step-5',
      VERANTH_GUILD_ID: 'paste-the-server-ID-from-step-5-required' }),
    /還沒填管理員頻道 ID.*EN:/s);
  assert.match(read('bot/SETUP.md'), /Language note/);
  // --- v0.7.2 second-audit docs guards (inside existing test) ---
  assert.match(read('README.md'), new RegExp('v' + versionRe.source));
  assert.match(read('CHANGELOG.md'), /## v0\.7\.2/);
  assert.match(read('CHANGELOG.zh-TW.md'), /## v0\.7\.2/);
  for (const doc of ['bot/SETUP.md', 'bot/SETUP.zh-TW.md', 'launch.html']) {
    assert.doesNotMatch(read(doc), /three scenarios|三種情境：朋友|示範三種情境/,
      `${doc}: mock test is six scenarios`);
  }
  assert.match(read('bot/SETUP.md'), /six/);
  assert.match(read('bot/SETUP.md'), /pass-cli\.js attest/);
  assert.match(read('bot/SETUP.zh-TW.md'), /pass-cli\.js attest/);
  assert.match(read('docs/FAQ.md'), /freegift1234/);
  assert.match(read('docs/FAQ.md'), /burst summary/i);
  assert.doesNotMatch(read('assets/showcase.svg'), /Appeals are built in|Private test/);
  // Showcase numbers track the discord-join example run (cluster risk 76.9,
  // rerun examples/discord-join/index.js); the real-card rendering carries no
  // "private test" footer (Built with Muse).
  for (const img of ['assets/showcase.svg', 'assets/showcase.zh-TW.svg']) {
    assert.match(read(img), />76\.9</, `${img}: cluster risk matches example run`);
    assert.doesNotMatch(read(img), /79\.1/, `${img}: stale cluster risk`);
  }
  for (const card of ['assets/real-card-en.svg', 'assets/real-card-zh-TW.svg']) {
    assert.doesNotMatch(read(card), /private test|私人測試/i, `${card}: no private-test footer`);
    assert.doesNotMatch(read(card), /data:image/, `${card}: rendered text, not an embedded screenshot`);
    assert.match(read(card), /width="590" height="1058"/, `${card}: same layout size`);
  }
  assert.match(read('assets/real-card-en.svg'),
    /VERANTH · suggestion only, no action taken · public join signals only/);
  assert.match(read('assets/real-card-zh-TW.svg'),
    /VERANTH · 只建議不執行 · 資料只用公開加入訊號/);
  for (const doc of ['assets/README.md', 'assets/README.zh-TW.md']) {
    for (const f of ['og-image.png', 'real-card-en.svg', 'real-card-zh-TW.svg']) {
      assert.ok(read(doc).includes(f), `${doc}: file list includes ${f}`);
    }
  }
  // Share previews reject SVG and need an absolute URL: every public page
  // (home, dashboard, launch, simulation) points og:image / twitter:image at
  // the shipped 1200x630 PNG with its own absolute og:url, and carries the
  // same inline favicon as home (offline-safe data URI, current logo A).
  const ogPng = /property="og:image" content="https:\/\/alen1115\.github\.io\/veranth\/assets\/og-image\.png"/;
  const homeIcon = read('home.html').match(/<link rel="icon"[^>]*>/)[0];
  for (const page of ['home.html', 'index.html', 'launch.html', 'simulation/index.html']) {
    const html = read(page);
    assert.match(html, ogPng, `${page}: OG image is the absolute PNG URL`);
    assert.match(html, /name="twitter:image" content="https:\/\/alen1115\.github\.io\/veranth\/assets\/og-image\.png"/,
      `${page}: Twitter image is the absolute PNG URL`);
    assert.match(html, new RegExp(`property="og:url" content="https://alen1115\\.github\\.io/veranth/${page.replace('/', '\\/')}"`),
      `${page}: og:url is its own absolute URL`);
    assert.ok(html.includes(homeIcon), `${page}: favicon matches home.html`);
  }
  // README example excerpts track the real discord-join run (76.9 / 52.5),
  // same as examples/README and the showcase images above.
  for (const doc of ['README.md', 'README.zh-TW.md']) {
    assert.match(read(doc), /76\.9/, `${doc}: cluster risk matches example run`);
    assert.doesNotMatch(read(doc), /79\.1|51\.8/, `${doc}: stale example numbers`);
  }
  assert.match(read('.github/ISSUE_TEMPLATE/bug_report.yml'), versionRe);
  assert.match(read('.github/ISSUE_TEMPLATE/bug_report.yml'), /VERANTH Pass/);
  for (const pat of ['*passes*.json', '*.state.json', '*memory*.json']) {
    assert.ok(read('.gitignore').includes(pat), `.gitignore covers ${pat}`);
    assert.ok(read('.dockerignore').includes(pat), `.dockerignore covers ${pat}`);
  }
  assert.match(read('docs/API.md'), /VERANTH_ERROR_CODES/);
  assert.match(read('docs/API.md'), /agent-out-of-scope.*\*\*risk\*\*/s);
});
