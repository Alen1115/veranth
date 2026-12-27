import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { handleSignup } from '../examples/web-signup/index.js';
import { onGuildMemberAdd } from '../examples/discord-join/index.js';
import { normalSignals, farmSignals } from './fixtures.js';

test('web signup handler maps shadow recommendation without enforcing', () => {
  const normal = handleSignup({ id: 'u1', signals: normalSignals });
  assert.equal(normal.status, 201);
  assert.equal(normal.next, 'create-account');
  const suspect = handleSignup({ id: 'f1', signals: farmSignals,
    hashGroup: 'h', contentGroup: 'c', syncGroup: 's', goalGroup: 'g', longWindowGroup: 'l' });
  assert.notEqual(suspect.assessment.recommendedAction, 'allow');
  assert.equal(suspect.assessment.effectiveAction, 'allow'); // shadow default
});

test('discord mock handler enforces nothing in shadow mode', () => {
  const log = [];
  const actions = {
    log,
    grantRole: (...a) => log.push(['grant', ...a]),
    holdForVerification: (...a) => log.push(['hold', ...a]),
    queueForMods: (...a) => log.push(['queue', ...a]),
    timeout: (...a) => log.push(['timeout', ...a])
  };
  const a = onGuildMemberAdd(
    { id: 'm1', username: 'raider', hashedNetworkId: 'h_x', templateId: 'promo-a',
      joinWindow: 'w1', campaignId: 'giveaway-x', signals: farmSignals },
    undefined, actions);
  assert.equal(a.shadow, true);
  assert.equal(a.effectiveAction, 'allow');
  assert.ok(log.every(entry => String(entry).includes('shadow')));
});

test('all examples run locally and print clear output', () => {
  for (const path of [
    'examples/web-signup/index.js',
    'examples/discord-join/index.js',
    'examples/agent-authorization/index.js',
    'examples/veranth-pass/index.js'
  ]) {
    const out = execFileSync(process.execPath, [path], {
      cwd: new URL('..', import.meta.url), encoding: 'utf8', timeout: 30000
    });
    assert.ok(out.includes('VERANTH'), path);
    assert.ok(out.length > 200, path);
  }
});
