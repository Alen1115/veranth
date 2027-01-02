// /veranth help — entry-point tests (written by Muse, v0.14.2).
// Claims under attack: help is registered in both modes, any
// member can run it (no admin gate), it works before setup and
// while disabled, EN/ZH content teaches setup + links + shadow-
// only, embed limits hold, and no mention can ping. Admin
// subcommands stay gated even though the command is now visible
// to everyone (no default_member_permissions hiding help).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  VERANTH_COMMAND, VERANTH_HELP_COMMAND, buildHelpEmbed,
  handleInteraction, handleSelfHostedInteraction,
  registerSlashCommands, createCommandRateLimiter
} from '../bot/official.js';

const GUILD = '223456789012345678';
const USER = '623456789012345678';

function captureFetch() {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url, options, body: JSON.parse(options.body ?? '{}') });
    return { ok: true, status: 200 };
  };
  return { calls, fetchImpl };
}

const helpInteraction = (permissions = '0', guildId = GUILD) => ({
  id: '723456789012345678',
  token: 'interaction-token-1234567890',
  type: 2,
  guild_id: guildId,
  member: { user: { id: USER }, permissions },
  data: { name: 'veranth', options: [{ name: 'help', type: 1 }] }
});

const storeWith = guild => ({
  getGuild: () => guild
});

test('help registered first; command visible to every member', () => {
  assert.equal(VERANTH_COMMAND.options[0].name, 'help');
  // No UI hiding: help must be visible before setup / to
  // non-admins; runtime checks gate the admin subcommands.
  assert.equal(VERANTH_COMMAND.default_member_permissions, undefined);
  assert.equal(VERANTH_COMMAND.dm_permission, false);
  // Self-hosted registers help only — no phantom admin controls.
  assert.deepEqual(
    VERANTH_HELP_COMMAND.options.map(o => o.name), ['help']);
  assert.equal(VERANTH_HELP_COMMAND.dm_permission, false);
});

test('registration sends full command official, help-only self-hosted',
  async () => {
    for (const [mode, names] of [
      ['official', VERANTH_COMMAND.options.map(o => o.name)],
      ['self-hosted', ['help']]
    ]) {
      const { calls, fetchImpl } = captureFetch();
      const ok = await registerSlashCommands({
        token: 'x'.repeat(60), applicationId: '823456789012345678',
        fetchImpl, log: () => {}, errorLog: () => {}, mode
      });
      assert.equal(ok, true, mode);
      assert.equal(calls.length, 1);
      assert.deepEqual(
        calls[0].body[0].options.map(o => o.name), names, mode);
    }
  });

test('any member gets help before setup, ephemeral embed, no ping',
  async () => {
    const { calls, fetchImpl } = captureFetch();
    const result = await handleInteraction(helpInteraction('0'), {
      guildStore: storeWith(null),
      rateLimiter: createCommandRateLimiter(),
      deps: { fetchImpl, log: () => {}, errorLog: () => {} }
    });
    assert.equal(result.reason, 'help');
    assert.equal(calls.length, 1);
    const data = calls[0].body.data;
    assert.equal(data.flags, 64, 'ephemeral');
    assert.deepEqual(data.allowed_mentions, { parse: [] });
    assert.equal(data.embeds.length, 1);
    const text = JSON.stringify(data.embeds[0]);
    assert.match(text, /Shadow only/);
    assert.match(text, /never reads messages/);
    assert.match(text, /\/veranth setup channel:#private-channel/);
    assert.match(text, /alen1115\.github\.io\/veranth\/home\.html/);
    assert.match(text, /discord\.gg\/54aWSUnhWD/);
    assert.match(text, /github\.com\/Alen1115\/veranth/);
    // No user/role mention markup can ride along.
    assert.doesNotMatch(text, /<@[!&]?\d+>/);
  });

test('help works while disabled and uses the guild locale', async () => {
  const { calls, fetchImpl } = captureFetch();
  const result = await handleInteraction(helpInteraction('1024'), {
    guildStore: storeWith({ enabled: false, locale: 'zh-TW' }),
    rateLimiter: createCommandRateLimiter(),
    deps: { fetchImpl, log: () => {}, errorLog: () => {} }
  });
  assert.equal(result.reason, 'help');
  const text = JSON.stringify(calls[0].body.data.embeds[0]);
  assert.match(text, /只建議不執行/);
  assert.match(text, /不看訊息內容/);
  assert.match(text, /\/veranth setup channel:#私人頻道/);
});

test('help survives a missing/broken store, defaults to English',
  async () => {
    for (const guildStore of [undefined, {
      getGuild: () => { throw new Error('corrupt'); }
    }]) {
      const { calls, fetchImpl } = captureFetch();
      const result = await handleInteraction(helpInteraction(), {
        guildStore,
        rateLimiter: createCommandRateLimiter(),
        deps: { fetchImpl, log: () => {}, errorLog: () => {} }
      });
      assert.equal(result.reason, 'help');
      assert.match(
        JSON.stringify(calls[0].body.data.embeds[0]), /VERANTH help/);
    }
  });

test('admin subcommands stay gated for non-admins', async () => {
  const { calls, fetchImpl } = captureFetch();
  const interaction = helpInteraction('0');
  interaction.data.options = [{ name: 'status', type: 1 }];
  const result = await handleInteraction(interaction, {
    guildStore: storeWith(null),
    rateLimiter: createCommandRateLimiter(),
    deps: { fetchImpl, log: () => {}, errorLog: () => {} }
  });
  assert.equal(result.reason, 'no-permission');
  assert.match(calls[0].body.data.content, /\/veranth help/);
});

test('self-hosted help: any member, operator language, env setup',
  async () => {
    const { calls, fetchImpl } = captureFetch();
    const result = await handleSelfHostedInteraction(
      helpInteraction('0'), {
        locale: 'zh-TW',
        rateLimiter: createCommandRateLimiter(),
        deps: { fetchImpl, log: () => {}, errorLog: () => {} }
      });
    assert.equal(result.reason, 'help');
    const data = calls[0].body.data;
    assert.equal(data.flags, 64);
    assert.deepEqual(data.allowed_mentions, { parse: [] });
    const text = JSON.stringify(data.embeds[0]);
    assert.match(text, /bot\/\.env/);
    assert.match(text, /只建議不執行/);
  });

test('self-hosted refuses stale admin subcommands, changes nothing',
  async () => {
    const { calls, fetchImpl } = captureFetch();
    const interaction = helpInteraction('8');
    interaction.data.options = [{ name: 'setup', type: 1, options: [] }];
    const result = await handleSelfHostedInteraction(interaction, {
      locale: 'en',
      rateLimiter: createCommandRateLimiter(),
      deps: { fetchImpl, log: () => {}, errorLog: () => {} }
    });
    assert.equal(result.reason, 'self-hosted-help-only');
    assert.match(calls[0].body.data.content, /only \/veranth help/);
  });

test('help embed lists exactly the registered subcommands', () => {
  const registered = VERANTH_COMMAND.options.map(o => o.name);
  for (const locale of ['en', 'zh-TW']) {
    const embed = buildHelpEmbed(locale, 'official');
    const commandsField = embed.fields[1].value;
    const listed = [...commandsField.matchAll(/`\/veranth ([a-z-]+)`/g)]
      .map(m => m[1]);
    assert.deepEqual(listed, registered, locale);
  }
});

test('help embed stays inside Discord embed limits', () => {
  for (const locale of ['en', 'zh-TW']) {
    for (const mode of ['official', 'self-hosted']) {
      const e = buildHelpEmbed(locale, mode);
      assert.ok(e.title.length <= 256, `${locale} title`);
      assert.ok(e.description.length <= 4096, `${locale} description`);
      assert.ok(e.fields.length <= 25, `${locale} field count`);
      let total = e.title.length + e.description.length
        + e.footer.text.length;
      for (const f of e.fields) {
        assert.ok(f.name.length <= 256, `${locale} field name`);
        assert.ok(f.value.length <= 1024,
          `${locale} ${mode} field value ${f.value.length}`);
        total += f.name.length + f.value.length;
      }
      assert.ok(total <= 6000, `${locale} ${mode} total ${total}`);
    }
  }
});

test('help is rate-limited like every other command', async () => {
  const { fetchImpl } = captureFetch();
  const rateLimiter = createCommandRateLimiter({ limit: 2 });
  const ctx = {
    guildStore: storeWith(null), rateLimiter,
    deps: { fetchImpl, log: () => {}, errorLog: () => {}, now: () => 1000 }
  };
  assert.equal(
    (await handleInteraction(helpInteraction(), ctx)).reason, 'help');
  assert.equal(
    (await handleInteraction(helpInteraction(), ctx)).reason, 'help');
  assert.equal(
    (await handleInteraction(helpInteraction(), ctx)).reason,
    'rate-limited');
});
