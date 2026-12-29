// Optional join memory file (off by default): regression tests.
// Covers: default writes nothing, restart resumes cohort, expiry,
// guild binding, corrupt-file degradation, write failure, entry cap,
// and that raw names/token never reach disk.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  existsSync, mkdtempSync, readFileSync, statSync, writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createJoinTracker } from '../bot/index.js';
import { createMemoryStore, entryToStoredRecord } from '../bot/memory.js';
import { validateConfig, BOT_DIR } from '../bot/config.js';
import { memberToAccount } from '../bot/signals.js';

const GUILD = '123456789012345678';
const OTHER_GUILD = '987654321098765432';
const DAY = 86400000;
const BASE = Date.now();
let seq = 0;
function snowflake(daysAgo) {
  const ms = BigInt(Math.floor(BASE - daysAgo * DAY - 1420070400000));
  return String((ms << 22n) | BigInt(++seq));
}
const member = (username, daysAgo, opts = {}) => ({
  guild_id: opts.guildId ?? GUILD, roles: [], pending: opts.pending ?? false,
  joined_at: opts.joinedAt,
  user: {
    id: opts.id ?? snowflake(daysAgo), username,
    global_name: opts.global === undefined ? username : opts.global,
    avatar: opts.avatar === undefined ? 'abc' : opts.avatar,
    bot: Boolean(opts.bot), public_flags: opts.flags ?? 64, discriminator: '0'
  }
});
const tmpFile = () => join(mkdtempSync(join(tmpdir(), 'veranth-mem-')), 'memory.json');
const silent = { log: () => {}, errorLog: () => {} };
const store = (filePath, extra = {}) =>
  createMemoryStore({ locale: 'zh-TW', filePath, guildId: GUILD, ...silent, ...extra });

test('memory config: off by default, opt-in parses, bad values rejected', () => {
  const base = {
    DISCORD_BOT_TOKEN: 'x'.repeat(50),
    VERANTH_ADMIN_CHANNEL_ID: '123456789012345678',
    VERANTH_GUILD_ID: GUILD
  };
  const off = validateConfig(base);
  assert.equal(off.memoryFile, null);
  assert.equal(off.memoryDays, 7);
  const on = validateConfig({
    ...base, VERANTH_MEMORY_FILE: './veranth-memory.json',
    VERANTH_MEMORY_DAYS: '3', VERANTH_MEMORY_MAX_ENTRIES: '200'
  });
  // Relative memory path resolves from the bot/.env directory,
  // the same base as the Pass registry — never the launch folder.
  assert.equal(on.memoryFile, join(BOT_DIR, 'veranth-memory.json'));
  assert.equal(on.memoryDays, 3);
  assert.equal(on.memoryMaxEntries, 200);
  assert.throws(() => validateConfig({ ...base, VERANTH_MEMORY_DAYS: '99' }),
    /VERANTH_MEMORY_DAYS/);
  assert.throws(() => validateConfig({ ...base, VERANTH_MEMORY_FILE: 'paste-path-here' }),
    /VERANTH_MEMORY_FILE/);
});

test('default tracker writes nothing to disk', async () => {
  const file = tmpFile();
  const tracker = createJoinTracker({ locale: 'zh-TW', log: () => {} });
  assert.equal(tracker.memoryEnabled, false);
  await tracker.handle(member('friend', 900), async () => {}, BASE);
  tracker.flushMemory(BASE);
  assert.equal(existsSync(file), false);
});

test('enabled: restart resumes joins, slow drip cohort is scored, no raw names on disk', async () => {
  const file = tmpFile();
  const first = createJoinTracker({ locale: 'zh-TW', log: () => {}, memoryStore: store(file) });
  assert.equal(first.memoryEnabled, true);
  // 10 template-name joins dripped over ~2 days (invisible to 30-min RAM).
  for (let i = 0; i < 10; i++) {
    const at = BASE - 2 * DAY + i * 4 * 3600000;
    await first.handle(
      member(`freegift${2001 + i}`, 0.5, { avatar: null, global: null, pending: true, flags: 0 }),
      async () => {}, at);
  }
  first.flushMemory(BASE);
  const raw = readFileSync(file, 'utf8');
  assert.ok(!raw.includes('freegift'), 'raw username must not be stored');
  assert.ok(!/token/i.test(raw), 'token must never be stored');
  const parsed = JSON.parse(raw);
  assert.equal(parsed.guildId, GUILD);
  assert.equal(parsed.joins.length, 10);
  if (process.platform !== 'win32') {
    assert.equal(statSync(file).mode & 0o777, 0o600);
  }
  // "Restart": a fresh tracker over the same file resumes the cohort.
  const second = createJoinTracker({ locale: 'zh-TW', log: () => {}, memoryStore: store(file) });
  assert.equal(second.size(GUILD), 10);
  const newcomer = member('freegift2011', 0.5,
    { avatar: null, global: null, pending: true, flags: 0 });
  const account = memberToAccount(newcomer, second.joins(GUILD), BASE);
  assert.ok(account._meta.slowCohort.joins >= 10);
  assert.ok(account._meta.slowCohort.score > 0, 'slow cohort must score');
  assert.ok(account.signals.longWindowCoordination > 0);
  const assessment = await second.handle(newcomer, async () => {}, BASE);
  assert.notEqual(assessment.recommendedAction, 'allow');
  assert.notEqual(assessment.recommendedAction, 'block'); // join-only cap
});

test('expiry: entries older than retention are deleted on load and save', () => {
  const file = tmpFile();
  const old = entryToStoredRecord(
    { member: member('oldtimer', 900), joinedAtMs: BASE - 8 * DAY }, GUILD);
  const fresh = entryToStoredRecord(
    { member: member('newcomer', 900), joinedAtMs: BASE - DAY }, GUILD);
  const { _guildId, ...oldStored } = old;
  const { _guildId: _g2, ...freshStored } = fresh;
  writeFileSync(file, JSON.stringify({
    version: 1, guildId: GUILD, savedAtMs: BASE, joins: [oldStored, freshStored]
  }));
  const loaded = store(file).load(BASE);
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0].id, freshStored.id);
});

test('guild mismatch: refused and never overwritten', async () => {
  const file = tmpFile();
  const other = createMemoryStore({ locale: 'zh-TW', filePath: file, guildId: OTHER_GUILD, ...silent });
  const entry = { member: member('someone', 900, { guildId: OTHER_GUILD }), joinedAtMs: BASE };
  assert.equal(other.save([entry], BASE), true);
  const before = readFileSync(file, 'utf8');
  const warnings = [];
  const mine = createMemoryStore({ locale: 'zh-TW',
    filePath: file, guildId: GUILD, log: () => {},
    errorLog: m => warnings.push(m)
  });
  assert.deepEqual(mine.load(BASE), []);
  assert.ok(warnings.some(m => m.includes('另一個伺服器')));
  const tracker = createJoinTracker({ locale: 'zh-TW', log: () => {}, memoryStore: mine });
  await tracker.handle(member('friend', 900), async () => {}, BASE);
  tracker.flushMemory(BASE);
  assert.equal(readFileSync(file, 'utf8'), before, 'other guild file untouched');
});

test('corrupt file degrades to RAM and recovers on next save', async () => {
  const file = tmpFile();
  writeFileSync(file, 'not json {{{');
  const warnings = [];
  const s = createMemoryStore({ locale: 'zh-TW',
    filePath: file, guildId: GUILD, log: () => {},
    errorLog: m => warnings.push(m)
  });
  assert.deepEqual(s.load(BASE), []);
  assert.ok(warnings.some(m => m.includes('損壞')));
  const tracker = createJoinTracker({ locale: 'zh-TW', log: () => {}, memoryStore: s });
  const cards = [];
  await tracker.handle(member('friend', 900), async c => cards.push(c), BASE);
  assert.equal(cards.length, 1, 'bot keeps working');
  tracker.flushMemory(BASE);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).joins.length, 1);
});

test('write failure warns once and never breaks join handling', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'veranth-mem-'));
  const warnings = [];
  const s = createMemoryStore({ locale: 'zh-TW',
    filePath: dir, guildId: GUILD, log: () => {},
    errorLog: m => warnings.push(m)
  });
  assert.equal(s.save([{ member: member('friend', 900), joinedAtMs: BASE }], BASE), false);
  assert.ok(warnings.some(m => m.includes('寫不進去')));
  const tracker = createJoinTracker({ locale: 'zh-TW', log: () => {}, memoryStore: s });
  const cards = [];
  await tracker.handle(member('friend2', 900), async c => cards.push(c), BASE);
  assert.equal(cards.length, 1);
});

test('entry cap keeps only the newest records', () => {
  const file = tmpFile();
  const s = store(file, { maxEntries: 50 });
  const entries = Array.from({ length: 60 }, (_, i) => ({
    member: member(`user${i}`, 900), joinedAtMs: BASE - (60 - i) * 60000
  }));
  assert.equal(s.save(entries, BASE), true);
  const parsed = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(parsed.joins.length, 50);
  assert.equal(parsed.joins[0].joinedAtMs, BASE - 50 * 60000);
});
