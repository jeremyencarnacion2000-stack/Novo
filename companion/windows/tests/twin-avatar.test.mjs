import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { characterOf, createAvatarEngine, setEngineState, advanceEngine, renderCharacterFrame, engineFrame, stateNames } from '@bible-strong/avatar-core';
import { twinStates } from '../src/mochi/twin-avatar-states.ts';
import { BOT_STATES } from '../src/mochi/engine.ts';

test('Novo owns the character and maps every actual Companion state to the pinned Lab catalogue', () => {
  const character = characterOf(JSON.parse(readFileSync(new URL('../design/novo-twin.avatar.json', import.meta.url), 'utf8')));
  assert.equal(character.name, 'Novo Twin');
  assert.equal(character.body.nodes.length, 6);
  assert.deepEqual(Object.keys(twinStates).sort(), Object.keys(BOT_STATES).sort());
  for (const state of Object.values(twinStates)) {
    assert.ok(stateNames.includes(state), state);
    const engine = createAvatarEngine({seed: 215, compact: true});
    setEngineState(engine, state);
    for (let frame = 0; frame < 12; frame++) {
      advanceEngine(engine, 1/60);
      const output = JSON.stringify(renderCharacterFrame(character, engineFrame(engine)));
      assert.ok(output && !/NaN|Infinity/.test(output), state);
    }
  }
});
