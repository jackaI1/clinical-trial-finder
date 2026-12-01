import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

// scripts/check_personas.mjs runs made-up patients (scripts/personas.mjs) through the
// matching and fails on any match the registry's own age or sex limits rule out, any
// match needing a diagnosis the patient said they don't have, and the named trials
// each patient must not see.
test('made-up patients only see trials that make sense for them', () => {
  let out = '';
  try {
    out = execFileSync('node', [new URL('../../scripts/check_personas.mjs', import.meta.url).pathname], { encoding: 'utf8' });
  } catch (error) {
    assert.fail(error.stdout || String(error));
  }
  assert.match(out, / 0 problems/);
});
