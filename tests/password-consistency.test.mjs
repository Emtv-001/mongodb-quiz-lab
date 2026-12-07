import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import ts from 'typescript';
function load(path, imports = {}) {
  const module = { exports: {} };
  new Function('require', 'module', 'exports', ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: false }
  }).outputText)(name => imports[name], module, module.exports);
  return module.exports;
}
const security = load('../src/services/security.ts');
const client = load('../src/services/passwordHash.ts', { './security': security });
const server = load('../api/_utils/passwords.ts');
test('password hashing matches standard UTF-8 SHA-256 for ASCII, Unicode, and long inputs', async () => {
  for (const value of ['abc', 'test-password', 'password-é-🔐', 'x'.repeat(130), ' trimmed-password ']) {
    assert.equal(await client.hashPassword(value), createHash('sha256').update(value.trim(), 'utf8').digest('hex'));
  }
  const proof = await client.passwordLoginPayload('test-password');
  assert.equal(proof.passwordVersion, 'sha256-v2');
  assert.equal(proof.legacyPasswordHash, security.sha256Sync('test-password'));
});
test('an existing password migrates once, works on a fresh device, and rejects stale or wrong credentials', async () => {
  const proof = await client.passwordLoginPayload('existing-password');
  const user = { _id: 'account', passwordHash: proof.legacyPasswordHash };
  let stored = { ...user };
  let updates = 0;
  const model = {
    async updateOne(filter, update) {
      assert.equal(filter.passwordHash, stored.passwordHash);
      Object.assign(stored, update.$set); updates++; return { matchedCount: 1 };
    }, async findById() { return stored; }
  };
  assert.equal(await server.acceptsPassword(model, user, proof), true);
  assert.equal(stored.passwordVersion, 'sha256-v2');
  const freshDeviceProof = await client.passwordLoginPayload('existing-password');
  assert.equal(await server.acceptsPassword(model, { ...stored }, freshDeviceProof), true);
  assert.equal(updates, 1);
  assert.equal(await server.acceptsPassword(model, stored, { passwordHash: proof.legacyPasswordHash }), false);
  assert.equal(await server.acceptsPassword(model, stored, await client.passwordLoginPayload('wrong-password')), false);
});
test('new reset credentials never fall back to a legacy hash', async () => {
  const proof = await client.passwordLoginPayload('new-reset-password');
  const account = { _id: 'reset', passwordHash: proof.passwordHash, passwordVersion: 'sha256-v2' };
  assert.equal(await server.acceptsPassword({}, account, proof), true);
  const wrong = await client.passwordLoginPayload('wrong-password');
  wrong.legacyPasswordHash = proof.passwordHash;
  assert.equal(await server.acceptsPassword({}, account, wrong), false);
});
