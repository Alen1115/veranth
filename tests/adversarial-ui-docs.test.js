// Adversarial UI/docs regression tests: pages must stay offline, parseable,
// keyboard/screen-reader usable, mobile-safe, and numerically in sync with
// BENCHMARK.md (Precision 98.3%, 1% -> ~34.7%).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(root, rel), 'utf8');
// internal/ holds process docs excluded from the public repo; when absent
// (public CI) those assertions are skipped, locally they still run.
const readOpt = (rel) => (existsSync(join(root, rel)) ? read(rel) : null);
const matchIf = (text, re, msg) => { if (text !== null) assert.match(text, re, msg); };
const noMatchIf = (text, re, msg) => { if (text !== null) assert.doesNotMatch(text, re, msg); };
const PAGES = ['home.html', 'launch.html', 'simulation/index.html', 'internal/pilot-viewer.html', 'assets/logo-preview.html']
  .filter((p) => existsSync(join(root, p)));
const DOCS = ['README.md', 'README.zh-TW.md', 'QUICKSTART.en.md', 'bot/README.md', 'bot/SETUP.md',
  ...readdirSync(join(root, 'docs')).filter((f) => f.endsWith('.md')).map((f) => `docs/${f}`)];

function luminance(hex) {
  const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

test('all five pages are offline, titled, CSP-guarded and mobile-viewport ready', () => {
  for (const page of PAGES) {
    const html = read(page);
    assert.match(html, page === 'home.html' ? /<html lang="en">/ : /<html lang="zh-Hant">/, page);
    assert.match(html, /<meta name="viewport" content="width=device-width/, page);
    assert.match(html, /<title>[^<]+<\/title>/, page);
    assert.match(html, /Content-Security-Policy[^>]*default-src 'none'/, `${page} needs a CSP`);
    assert.match(html, /rel="icon"/, `${page} needs a favicon (no 404 / blank tab icon)`);
    // Loading external resources breaks offline use; plain navigation
    // links (<a href>) only load when clicked (v0.7.6 doc links).
    const external = [...html.matchAll(/<(?:script|img|iframe|link|source|video|audio|embed|object)\b[^>]*(?:src|href)="((?:https?:)?\/\/[^"]+)"/gi)].map((m) => m[1]);
    assert.deepEqual(external, [], `${page} must not load external resources`);
    assert.doesNotMatch(html, /@import|url\(\s*['"]?https?:/, `${page} must not fetch external CSS/fonts`);
  }
});

test('inline scripts parse and avoid eval/document.write', () => {
  for (const page of PAGES) {
    const html = read(page);
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    for (const code of scripts) {
      assert.doesNotThrow(() => new Function(code), `${page} inline script must parse`);
      assert.doesNotMatch(code, /\beval\s*\(|document\.write\s*\(|new Function\s*\(/, page);
    }
  }
});

test('relative links and in-page anchors on the five pages resolve', () => {
  const broken = [];
  for (const page of PAGES) {
    const html = read(page);
    const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
    for (const m of html.matchAll(/href="([^"]+)"/g)) {
      const link = m[1];
      if (/^(https?:|mailto:|data:)/.test(link)) continue;
      if (link.startsWith('#')) {
        if (!ids.has(link.slice(1))) broken.push(`${page} -> ${link} (missing anchor)`);
        continue;
      }
      const target = decodeURIComponent(link.split('#')[0]);
      if (target && !existsSync(normalize(join(root, dirname(page), target)))) {
        broken.push(`${page} -> ${link}`);
      }
    }
    // duplicate ids break aria-labelledby / getElementById
    const all = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(new Set(all).size, all.length, `${page} has duplicate ids`);
  }
  assert.deepEqual(broken, []);
});

test('keyboard and screen-reader contracts: tabs, copy feedback, decisions', () => {
  const home = read('home.html');
  assert.match(home, /tabindex="0"[^>]*data-case="human"|data-case="human"[^>]*tabindex="0"/, 'home: selected tab is the tab stop');
  assert.match(home, /tabindex="-1"/, 'home: roving tabindex on unselected tabs');
  assert.match(home, /Home/, 'home: Home key jumps to first tab');
  assert.match(home, /End/, 'home: End key jumps to last tab');

  const launch = read('launch.html');
  assert.match(launch, /aria-live="polite"/, 'launch: copy result must be announced');
  assert.match(launch, /execCommand\('copy'\)\s*\)\s*done|if\s*\([^)]*execCommand/, 'launch: fallback must check execCommand result before claiming success');

  const pilot = readOpt('internal/pilot-viewer.html');
  matchIf(pilot, /role="tablist"/, 'pilot: tablist role');
  matchIf(pilot, /role="tab"/, 'pilot: tab role');
  matchIf(pilot, /role="tabpanel"/, 'pilot: tabpanel role');
  matchIf(pilot, /aria-controls="panel-/, 'pilot: tabs control their panels');
  noMatchIf(pilot, /<button class="tab/, 'pilot: tab buttons need type="button"');

  const sim = read('simulation/index.html');
  assert.match(sim, /aria-label="管理員決定：'\+esc\(e\.name\)/, 'sim: decision group names its account');
  assert.match(sim, /你選了/, 'sim: revealed truth also states the moderator choice in text');
});

test('mobile overflow guards are in place', () => {
  assert.match(read('assets/logo-preview.html'), /minmax\(min\(280px,100%\),1fr\)/,
    'logo grid must not force 280px on narrower phones');
  const launch = read('launch.html');
  assert.match(launch, /overflow-wrap:anywhere|word-break:break-word/,
    'launch: long env-var names in the error table must wrap on phones');
  const pilot = readOpt('internal/pilot-viewer.html');
  noMatchIf(pilot, /\.wrap\{[^}]*max-width:100%/,
    'pilot: second .wrap rule must not override the 1080px reading width');
  assert.match(read('simulation/index.html'), /\.event\{[^}]*scroll-margin-top/,
    'sim: scrolled-to card must clear the sticky controls');
});

test('small muted text meets WCAG AA contrast on its background', () => {
  const launch = read('launch.html');
  const faint = launch.match(/--faint:(#[0-9a-f]{6})/i)[1];
  const bg = launch.match(/--bg:(#[0-9a-f]{6})/i)[1];
  assert.ok(contrast(faint, bg) >= 4.5, `launch --faint ${faint} on ${bg} is ${contrast(faint, bg).toFixed(2)}:1, need >= 4.5`);
});

test('headline numbers in docs match BENCHMARK.md and the real test count', () => {
  let count = 0;
  for (const name of readdirSync(join(root, 'tests'))) {
    if (name.endsWith('.test.js')) count += (read(join('tests', name)).match(/^\s*test\(/gm) || []).length;
  }
  for (const doc of ['README.md', 'README.zh-TW.md', 'docs/QUICKSTART.md', 'QUICKSTART.en.md']) {
    const text = read(doc);
    assert.ok(text.includes(String(count)), `${doc} must state the current test count (${count})`);
    assert.doesNotMatch(text, /\b80 (tests|個測試)|\b80\/80|tests 80/, `${doc} still states the stale 80-test count`);
  }
  const all = [...DOCS, ...PAGES].map((f) => [f, read(f)]);
  for (const [file, text] of all) {
    assert.doesNotMatch(text, /91\.9%|9\.6%|94\.5%|95\.6%/, `${file} resurrects a superseded benchmark number`);
  }
  assert.match(read('README.md'), /FPR \|[^|]*1\.9%/, 'README glossary FPR example must be the current 1.9%');
  assert.doesNotMatch(read('README.md'), /9\.5%/, 'README still quotes the old 9.5% FPR');
  const api = read('docs/API.md');
  assert.match(api, /conservative.*98\.8%.*98\.8%.*12\.2%/, 'API conservative preset numbers must match BENCHMARK.md');
  assert.match(api, /high-recall.*97\.7%.*100\.0%.*2\.5%/, 'API high-recall preset numbers must match BENCHMARK.md');
  const pilot = readOpt('internal/pilot-viewer.html');
  matchIf(pilot, /conservative Batch 12\.2%/, 'pilot-viewer conservative Batch must match BENCHMARK.md');
  matchIf(pilot, /high-recall Batch 13\.9%/, 'pilot-viewer high-recall Batch must match BENCHMARK.md');
  assert.match(read('docs/CHALLENGE_MENU.md'), /131 of 360 accounts land in/, 'challenge count must match the rerun benchmark (131)');
  assert.match(read('docs/CHALLENGE_MENU.zh-TW.md'), /131 個進 challenge/);
});

test('cloud and bot setup steps can actually be followed in order', () => {
  const cloud = read('docs/CLOUD_DEPLOY.md');
  const createAt = cloud.indexOf('fly apps create');
  const secretsAt = cloud.indexOf('fly secrets set');
  assert.ok(createAt !== -1 && secretsAt !== -1 && createAt < secretsAt,
    'Fly: the app must be created before secrets can be set on it');
  assert.match(cloud, /Blueprint/, 'Render: render.yaml is only applied via a Blueprint deploy, say so');
  assert.match(cloud, /shell history|指令歷史/, 'Fly: token on the command line lands in shell history, warn about it');
  assert.match(cloud, /install -m 600/, 'VPS: create the env file with 600 before typing the token into it');
  for (const doc of ['bot/SETUP.md', 'bot/README.md', 'docs/CLOUD_DEPLOY.md']) {
    assert.match(read(doc), /Embed Links/, `${doc}: bot posts embeds, so Embed Links permission is required`);
  }
  assert.match(read('bot/SETUP.md'), /\.env\.txt/, 'SETUP: warn about the Windows rename-to-.env.txt trap');
});

test('docs do not claim unmeasured things that have since been measured', () => {
  assert.doesNotMatch(read('docs/PRIVACY_SECURITY.md'), /知規則攻擊者，目前未測/);
  noMatchIf(readOpt('internal/OPEN_SOURCE_BOUNDARY.md'), /只測「不知道規則」/);
  assert.match(read('docs/DEVELOPER.md'), /five examples/i, 'DEVELOPER: there are five examples (incl. VERANTH Pass)');
  assert.doesNotMatch(read('README.zh-TW.md'), /pilot-viewer\.html` 是內部 widget 片段/,
    'README: pilot-viewer is a standalone page now, not a widget fragment');
  assert.doesNotMatch(read('README.md'), /internal widget fragment/);
});

test('innerHTML sinks escape interpolated account data', () => {
  const sim = read('simulation/index.html');
  assert.doesNotMatch(sim, /innerHTML[^;]*\+\s*e\.(name|note|kind|cluster)\b/,
    'sim: account fields must go through esc() before innerHTML');
  assert.match(sim, /esc\(e\.name\)/);
  const home = read('home.html');
  assert.match(home, /esc\(c\.name\)/);
  assert.doesNotMatch(home, /"<li>" \+ w \+/, 'home: why-lines must not be raw HTML strings');
});

test('simulation event count matches the home page claim', () => {
  const sim = read('simulation/index.html');
  const events = (sim.match(/\bev\('/g) || []).length;
  assert.equal(events, 32, 'simulation ships 32 events');
  assert.match(read('home.html'), /32 個事件/, 'home page states the same 32 events');
});

test('no document tells the reader to paste a secret somewhere unsafe', () => {
  for (const doc of DOCS) {
    const text = read(doc);
    assert.doesNotMatch(text, /把(鑰匙|token)[^。\n]{0,12}(貼到|傳給|寄給)(聊天|GitHub|issue)/i,
      `${doc} must never instruct pasting the token into chat/GitHub`);
  }
  assert.match(read('bot/SETUP.md'), /never share (it )?with anyone/i);
  assert.match(read('bot/SETUP.zh-TW.md'), /不要傳給任何人/);
  assert.match(read('docs/CLOUD_DEPLOY.md'), /never (goes )?in(to)? (the )?(code|repo|GitHub)/i);
});

test('no white flash on entry: dark color-scheme, theme-color and html background', () => {
  for (const page of PAGES) {
    const html = read(page);
    assert.match(html, /<meta name="color-scheme" content="dark">/, `${page}: declare dark color-scheme`);
    assert.match(html, /<meta name="theme-color" content="#[0-9a-f]{6}">/, `${page}: theme-color for browser chrome`);
    assert.match(html, /color-scheme:dark/, `${page}: CSS color-scheme keeps scrollbars/controls dark`);
    assert.match(html, /html\{[^}]*background:#0[0-9a-f]{5}/, `${page}: html paints dark before body CSS applies`);
  }
});

test('reduced-motion, visible focus and selection styling on every page', () => {
  for (const page of PAGES) {
    const html = read(page);
    assert.match(html, /prefers-reduced-motion:reduce/, `${page}: must respect reduced-motion`);
    assert.match(html, /:focus-visible\{outline:2px solid/, `${page}: keyboard focus must be visible`);
    assert.match(html, /::selection\{/, `${page}: selection styled to match the monochrome theme`);
    assert.match(html, /text-wrap:balance/, `${page}: headings balance instead of orphaning a word`);
  }
  // interactive pages give press feedback, not just hover
  for (const page of ['home.html', 'launch.html', 'simulation/index.html', 'internal/pilot-viewer.html'].filter((p) => existsSync(join(root, p)))) {
    assert.match(read(page), /:active\{[^}]*transform:scale\(\.9[89]\)/, `${page}: buttons/tabs need an :active press state`);
  }
});

test('touch targets stay at least 44px on interactive controls', () => {
  const home = read('home.html');
  assert.match(home, /\.btn\{[^}]*min-height:48px/, 'home: primary buttons 48px');
  assert.match(home, /\.demo-tab\{[^}]*min-height:44px/, 'home: demo tabs 44px');
  assert.match(home, /nav a\{[^}]*min-height:44px/, 'home: nav links 44px');
  assert.match(home, /\.brand\{[^}]*min-height:44px/, 'home: brand link 44px');
  assert.match(read('launch.html'), /button\.copy\{[^}]*min-height:52px/, 'launch: copy buttons are easy to tap');
  const sim = read('simulation/index.html');
  assert.match(sim, /\.btn,select,\.decision\{min-height:44px\}/, 'sim: controls/decisions 44px');
  assert.match(sim, /\.brand a\{[^}]*min-height:44px/, 'sim: back links 44px, not bare text');
  matchIf(readOpt('internal/pilot-viewer.html'), /\.tab\{min-height:44px\}/, 'pilot: tabs 44px');
});

test('palette discipline: no blue, no neon, muted text keeps AA contrast', () => {
  for (const page of PAGES) {
    const html = read(page);
    for (const m of html.matchAll(/#([0-9a-f]{6})\b/gi)) {
      const [r, g, b] = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
      assert.ok(!(b > r + 40 && b > g + 40), `${page}: #${m[1]} is a saturated blue, off-brief`);
    }
  }
  const launch = read('launch.html');
  assert.doesNotMatch(launch, /#4ade80|#facc15|#f87171/, 'launch: status colours must be muted, not neon');
  const varOf = (html, name) => html.match(new RegExp(`${name}:(#[0-9a-f]{6})`, 'i'))[1];
  const home = read('home.html');
  for (const fg of ['--muted', '--faint']) {
    for (const bg of ['--bg', '--panel', '--panel2']) {
      assert.ok(contrast(varOf(home, fg), varOf(home, bg)) >= 4.5, `home ${fg} on ${bg}`);
    }
  }
  const sim = read('simulation/index.html');
  for (const fg of ['--muted', '--faint']) {
    for (const bg of ['--bg', '--panel', '--panel2']) {
      assert.ok(contrast(varOf(sim, fg), varOf(sim, bg)) >= 4.5, `sim ${fg} on ${bg}`);
    }
  }
  const pilot = readOpt('internal/pilot-viewer.html');
  if (pilot !== null) assert.ok(contrast(varOf(pilot, '--hatch-widget-muted'), varOf(pilot, '--hatch-widget-surface')) >= 4.5,
    'pilot muted text on panel');
  assert.ok(contrast('#a8a8a8', '#101010') >= 4.5, 'logo sub-caption on card');
  assert.ok(contrast('#b0b0b0', '#0a0a0a') >= 4.5, 'logo lede on background');
});

test('layout does not jump and copy stays plain-language', () => {
  const home = read('home.html');
  // first demo case is pre-rendered in HTML: no JS-driven shift, readable with JS off
  const panelAt = home.indexOf('id="demo-panel"');
  const panelHtml = home.slice(panelAt, home.indexOf('class="demo-note"', panelAt));
  assert.match(panelHtml, /xiaoan42/, 'home: demo panel pre-rendered in English, not empty until JS runs');
  assert.match(panelHtml, /Recommend allow/, 'home: pre-rendered English verdict matches the JS render');
  assert.match(home, /<html lang="en">/, 'home: English-native source, Chinese is the toggle');
  assert.match(home, /discord\.gg\/54aWSUnhWD/, 'home: community link on the landing page');
  // Official bot is live: invite link with least-privilege permissions,
  // setup command taught, and no stale not-public wording (Built with Muse).
  const invite = /discord\.com\/oauth2\/authorize\?client_id=1586463576959221974&permissions=19456&scope=bot%20applications\.commands/;
  for (const doc of ['README.md', 'README.zh-TW.md', 'home.html',
    'docs/OFFICIAL_BOT.md', 'docs/OFFICIAL_BOT.zh-TW.md', 'docs/INDEX.md',
    'docs/INDEX.zh-TW.md', 'docs/FAQ.md', 'docs/FAQ.zh-TW.md']) {
    assert.match(read(doc), invite, `${doc}: official invite link`);
    assert.doesNotMatch(read(doc),
      /not public yet|not launched|no public invite|尚未公開|尚未上線|還沒公開|無邀請連結/i,
      `${doc}: stale official-bot status`);
  }
  for (const doc of ['docs/OFFICIAL_BOT.md', 'docs/OFFICIAL_BOT.zh-TW.md']) {
    assert.match(read(doc), /\/veranth setup channel:/, `${doc}: setup command taught`);
    assert.match(read(doc), /View Channels|看頻道/, `${doc}: permissions taught`);
    assert.match(read(doc), /Bot-Hosting\.net/, `${doc}: host named`);
  }
  assert.match(home, /bot\/SETUP\.md/, 'home: install entry for moderators');
  assert.match(home, /real-card-en\.svg/, 'home: real card on the first screen');
  assert.match(home, /v0\.11\.0/, 'home: current version stated');
  assert.match(home, /class="skip" href="#main"/, 'home: skip link for keyboard users');
  assert.match(home, /<main id="main">/, 'home: skip link target exists');
  assert.match(home, /render\("human", false\)/, 'home: first render must not replay the fade animation');
  const sim = read('simulation/index.html');
  assert.match(sim, /\.progress-text\{[^}]*min-height:/, 'sim: progress line reserves its height');
  assert.match(sim, /font-variant-numeric:tabular-nums/, 'sim: numbers do not wobble as they change');
  assert.doesNotMatch(sim, /沒有 token/, 'sim: gloss token in plain words');
  assert.doesNotMatch(sim, /'授權 Agent'|'Agent 越界'|'未授權 Agent'/, 'sim: account kinds use plain words');
  assert.match(sim, /event\.kind==='授權 AI 代理'/, 'sim: authorized-agent check matches the renamed kind');
  const launch = read('launch.html');
  assert.doesNotMatch(launch, /退避重連/, 'launch: no backoff jargon');
  assert.doesNotMatch(launch, /raid 半夜/, 'launch: gloss raid instead of assuming the term');
  const logo = read('assets/logo-preview.html');
  assert.match(logo, /A · 已選定/, 'logo: A is chosen, the tag must say so');
  assert.doesNotMatch(logo, /A · 推薦/, 'logo: stale recommendation tag');
  matchIf(readOpt('internal/pilot-viewer.html'), /\.wrap\{font-family:[^}]*PingFang TC/,
    'pilot: CJK font stack must include PingFang/JhengHei, not Segoe only');
  // one design system across the four user-facing pages: same tokens, same
  // logo A geometry, no stale internal-version headline, no duplicate controls
  for (const page of ['home.html', 'index.html', 'simulation/index.html', 'launch.html']) {
    const html = read(page);
    assert.match(html, /--bg:#0a0a0a/, `${page}: shared background token`);
    assert.match(html, /--text:#f4f4f4/, `${page}: shared text token`);
    assert.match(html, /--muted:#a8a8a8/, `${page}: shared muted token`);
    assert.match(html, /--radius:16px/, `${page}: shared radius token`);
    assert.match(html, /M10 12 L32 54 L54 12/, `${page}: logo A geometry, not a redrawn variant`);
    assert.match(html, /class="skip" href="#/, `${page}: skip link for keyboard users`);
    assert.doesNotMatch(html, /#070707|#f2f2f2|#f5f5f4/, `${page}: no off-system page tint`);
  }
  assert.doesNotMatch(read('index.html'), /<title>[^<]*v0\.3/, 'index: title must not headline an internal version');
  assert.doesNotMatch(read('simulation/index.html'), /id="step-btn"/, 'sim: one next control, not two');
});

test('dashboard drawer, graph nodes and account grid keep their a11y contracts', () => {
  const html = read('index.html');
  // prevalence warning must use the prevalence-adjusted 34.7%, not a stale ~10%
  assert.match(html, /只剩約 34\.7%/, 'ratio warning must state 34.7% at 1% prevalence');
  assert.doesNotMatch(html, /只剩約 10%/, 'stale ~10% prevalence claim must not resurface');
  // mobile drawer is modal only while open, with a Tab focus trap
  assert.match(html, /setAttribute\('aria-modal', 'true'\)/, 'drawer: aria-modal set on open');
  assert.match(html, /removeAttribute\('aria-modal'\)/, 'drawer: aria-modal removed on close');
  assert.match(html, /e\.key !== 'Tab'/, 'drawer: Tab focus trap present');
  // SVG graph nodes: focusable for older SVG engines, selection via aria-current
  assert.match(html, /focusable="true" role="button"/, 'graph node must be SVG-focusable');
  assert.doesNotMatch(html, /graph-node[^>]*aria-pressed/, 'graph node selection is not a toggle press');
  // account table is a grid: rows may carry aria-selected only with row/gridcell roles
  assert.match(html, /<table role="grid"/, 'account table uses grid semantics');
  assert.match(html, /'<tr role="row" data-account-id=/, 'account rows carry role=row');
  assert.match(html, /role="gridcell"/, 'account cells carry role=gridcell');
});

test('threshold sliders coalesce keyboard steps instead of flooding recompute/audit', () => {
  const html = read('index.html');
  assert.match(html, /thresholdAuditTimer/, 'slider audit writes are debounced');
  assert.doesNotMatch(html, /addEventListener\('change', \(\) => \{\s*const c = THRESHOLD_CONTROLS[^}]*flushThresholds\(\);\s*addAudit/,
    'change must not flush+audit on every keyboard step');
});

test('cloud deploy files: Render runtime key, required guild id, clean Procfile', () => {
  const render = read('render.yaml');
  assert.match(render, /^\s*runtime: node$/m, 'render.yaml uses runtime (env is deprecated)');
  assert.doesNotMatch(render, /^\s*env: node$/m, 'deprecated env key must not return');
  // Audit fix: VERANTH_GUILD_ID is required (single-guild binding), so the
  // Blueprint must prompt for it instead of silently monitoring every guild.
  assert.match(render, /VERANTH_GUILD_ID\s*\n\s*sync: false/,
    'required guild id must be a forced Blueprint prompt');
  const proc = read('Procfile').trim().split('\n').filter((l) => l.trim());
  assert.deepEqual(proc, ['worker: node bot/index.js'],
    'Procfile comment lines are not portable; keep only the worker process');
});

test('pilot data templates quote the current ablation numbers', () => {
  const tpl = readOpt('internal/pilot/DATA_TEMPLATES/README.md');
  if (tpl === null) return; // internal-only file, absent from public repo
  assert.match(tpl, /100\.0% 掉到 62\.8%/, 'ablation: cumulative group removal, current benchmark');
  assert.doesNotMatch(tpl, /99\.4% 掉到 62\.2%/, 'stale ablation numbers must not resurface');
});

test('trust and joy: plain words, appeal path, success feedback on every page', () => {
  for (const page of ['home.html', 'index.html', 'simulation/index.html', 'launch.html']) {
    const html = read(page);
    assert.match(html, /只建議模式/, `${page}: shadow-only stated in plain words`);
    assert.match(html, /申訴/, `${page}: appeal path is visible, not hidden in docs`);
    assert.doesNotMatch(html, /精確率|處置他|管理員一致率/, `${page}: scary jargon must not resurface`);
  }
  assert.match(read('home.html'), /被誤會了，怎麼辦/, 'home: what-if-I-am-wrong section');
  assert.match(read('home.html'), /已看/, 'home: demo progress is visible, not screen-reader only');
  assert.match(read('launch.html'), /先別慌/, 'launch: error table reassures before instructing');
  assert.match(read('simulation/index.html'), /選錯也沒關係/, 'sim: mistakes are safe, stated up front');
  assert.match(read('index.html'), /原本的資料還在/, 'dashboard: import errors reassure data is untouched');
  assert.match(read('bot/card.js'), /管理員下一步（含申訴提醒）/, 'bot card: next step + appeal reminder');
  assert.match(read('bot/card.js'), /越高越危險/, 'bot card: score direction labelled');
  assert.match(read('src/engine.js'), /先多驗證（不封鎖）/, 'engine: challenge label is plain and non-scary');
});

test('page switches do not teleport: cross-page fade, brand morph, stable scrollbar', () => {
  for (const page of ['home.html', 'index.html', 'simulation/index.html', 'launch.html']) {
    const html = read(page);
    assert.match(html, /@view-transition\{navigation:auto\}/, `${page}: cross-document view transition opted in`);
    assert.match(html, /::view-transition-old\(root\)\{animation:vt-out/, `${page}: old page fades out`);
    assert.match(html, /::view-transition-new\(root\)\{animation:vt-in/, `${page}: new page fades/rises in`);
    assert.match(html, /\.brand\{view-transition-name:site-brand\}/, `${page}: logo morphs instead of jumping between page widths`);
    assert.match(html, /body\{animation:page-in/, `${page}: fade-in fallback where view transitions are unsupported (e.g. file://)`);
    assert.match(html, /scrollbar-gutter:stable/, `${page}: scrollbar space reserved, content width must not jump`);
    assert.match(html, /prefers-reduced-motion:reduce\)\{[^}]*::view-transition-old\(root\)[^}]*animation:none/s,
      `${page}: reduced-motion disables the page transition`);
  }
});
