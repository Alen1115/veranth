// Sync the SDK engine (src/engine.js) into the single-file dashboard
// (index.html) so the dashboard and the SDK give the same disposition for
// the same account (IMPROVEMENTS #1/#26, audit M8).
//
// Usage:
//   node src/sync-dashboard-engine.js           rewrite index.html in place
//   node src/sync-dashboard-engine.js --check   exit 1 if index.html is stale
//
// The engine is a pure, dependency-free module, so syncing is a textual
// transform: drop the trailing `export { ... }` block and wrap the rest
// between BEGIN/END markers. The dashboard stays one offline file with no
// imports. Synthetic-data generation, evaluation, state/import and UI in
// index.html are NOT touched; only the marked engine region is replaced.
// First run (no markers yet) replaces the old hand-copied sections 2-4
// (Scoring / Graph / Policy) in place.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const SYNC_BEGIN =
  '/* ===== BEGIN SYNCED ENGINE — generated from src/engine.js by ' +
  '`npm run sync:dashboard`; do not edit by hand ===== */';
export const SYNC_END = '/* ===== END SYNCED ENGINE ===== */';

/** Transform src/engine.js source into the dashboard-embeddable form. */
export function engineForDashboard(engineSource) {
  const exportStart = engineSource.lastIndexOf('\nexport {');
  if (exportStart === -1) {
    throw new Error('src/engine.js: trailing export block not found');
  }
  const body = engineSource.slice(0, exportStart).trimEnd();
  if (/^\s*(import|export)\s/m.test(body)) {
    throw new Error('src/engine.js must stay dependency-free (no import/export in body)');
  }
  return `${SYNC_BEGIN}\n${body}\n${SYNC_END}`;
}

/** Return index.html content with the synced engine region up to date. */
export function syncDashboardHtml(html, engineSource) {
  const block = engineForDashboard(engineSource);
  const begin = html.indexOf(SYNC_BEGIN);
  const end = html.indexOf(SYNC_END);
  if (begin !== -1 && end !== -1 && end > begin) {
    return html.slice(0, begin) + block + html.slice(end + SYNC_END.length);
  }
  // First sync: replace the legacy hand-copied engine sections (2. Scoring
  // through 4. Policy) up to the Evaluation section header.
  const legacyStart = html.indexOf('   2. Scoring Engine —');
  const evalStart = html.indexOf('   5. Evaluation —');
  if (legacyStart === -1 || evalStart === -1 || evalStart < legacyStart) {
    throw new Error('index.html: neither sync markers nor legacy engine sections found');
  }
  const sectionStart = html.lastIndexOf('/* ===', legacyStart);
  const sectionEnd = html.lastIndexOf('/* ===', evalStart);
  return html.slice(0, sectionStart) + block + '\n\n' + html.slice(sectionEnd);
}

function main() {
  const check = process.argv.includes('--check');
  const engineUrl = new URL('./engine.js', import.meta.url);
  const htmlUrl = new URL('../index.html', import.meta.url);
  const engineSource = readFileSync(engineUrl, 'utf8');
  const html = readFileSync(htmlUrl, 'utf8');
  const synced = syncDashboardHtml(html, engineSource);
  if (check) {
    if (synced !== html) {
      console.error('index.html engine is STALE vs src/engine.js — run: npm run sync:dashboard');
      process.exit(1);
    }
    console.log('index.html engine is in sync with src/engine.js');
    return;
  }
  if (synced === html) {
    console.log('index.html already in sync; nothing to do');
    return;
  }
  writeFileSync(htmlUrl, synced);
  console.log('index.html engine synced from src/engine.js (single-file, offline preserved)');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
