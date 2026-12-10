import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';
const module = { exports: {} };
const { outputText } = ts.transpileModule(readFileSync(new URL('../src/services/navigation.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: false }
});
new Function('module', 'exports', outputText)(module, module.exports);
const nav = module.exports;

test('fresh guest registration links work, but never redirect a signed-in learner to registration', () => {
  for (const search of ['?ref=REF-NEW', '?referral=REF-NEW', '?tab=register']) {
    assert.equal(nav.initialTab(search, 'dashboard', false), 'register');
    assert.equal(nav.initialTab(search, 'dashboard', true), 'learner-hub');
  }
});
test('registration is not restored as a persistent destination after refresh or sign-in', () => {
  assert.equal(nav.initialTab('', 'register', false), 'dashboard');
  assert.equal(nav.initialTab('', 'register', true), 'learner-hub');
  assert.equal(nav.savedNavigationTab('register'), 'dashboard');
  assert.equal(nav.accountTab('register', true), 'learner-hub');
  assert.equal(nav.accountTab('register', false), 'register');
  for (const tab of ['dashboard', 'learner-hub', 'study-notes']) {
    assert.equal(nav.accountTab(tab, true), tab);
    assert.equal(nav.initialTab('', tab, true), tab);
  }
  assert.equal(nav.initialTab('', 'invalid-tab', false), 'dashboard');
});
test('the admin URL opens the portal regardless of learner state, and stale tabs do not restore it', () => {
  assert.equal(nav.initialTab('', 'admin', true), 'dashboard');
  assert.equal(nav.savedNavigationTab('admin'), 'dashboard');
  for (const signedIn of [true, false]) {
    assert.equal(nav.initialTab('', 'practice', signedIn, '/admin'), 'admin');
    assert.equal(nav.initialTab('?ref=REF-NEW', 'dashboard', signedIn, '/admin/'), 'admin');
    assert.equal(nav.initialTab('?tab=admin', null, signedIn), 'admin');
  }
});
test('consuming registration intent preserves unrelated query parameters and anchors', () => {
  let replaced;
  globalThis.window = {
    location: { href: 'https://example.test/?ref=REF-NEW&referral=REF-OLD&tab=register&utm_source=study#notes' },
    history: { state: { keep: true }, replaceState(state, _title, value) { replaced = { state, value }; } }
  };
  nav.consumeRegistrationLink();
  assert.deepEqual(replaced, { state: { keep: true }, value: '/?utm_source=study#notes' });
  window.location.href = 'https://example.test/?ref=REF-NEW&tab=admin#notes';
  nav.consumeRegistrationLink();
  assert.equal(replaced.value, '/?tab=admin#notes');
});
