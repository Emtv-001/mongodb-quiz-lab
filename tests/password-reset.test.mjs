import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import ts from 'typescript';
const require = createRequire(import.meta.url);
function load(path, imports = {}) {
  const module = { exports: {} };
  const source = readFileSync(new URL(path, import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: false } });
  new Function('require', 'module', 'exports', outputText)(name => Object.hasOwn(imports, name) ? imports[name] : require(name), module, module.exports);
  return module.exports;
}
const errorHelper = load('../api/_utils/errors.ts');
const response = () => ({ code: 200, setHeader() {}, status(code) { this.code = code; return this; }, json(data) { this.data = data; return this; } });
process.env.ADMIN_SESSION_SECRET = 'test-only-reset-key';
function fixture(sharedEmail = false) {
  let account = { _id: '0123456789abcdef01234567', username: 'admin', email: sharedEmail ? 'uzooejims@gmail.com' : 'changed@example.test', passwordHash: 'old', recoveryPhrase: 'REC-ALPHA-BETA', coins: 100 };
  let learner = { _id: '1123456789abcdef01234567', username: 'learner', email: 'uzooejims@gmail.com', passwordHash: 'learner-old', recoveryPhrase: 'REC-LEARNER', coins: 100 };
  let challenge;
  let sentCode;
  let mailWorks = true;
  let saveFails = false;
  let lookups = 0;
  const model = {
    async findOne(filter) {
      lookups++;
      return filter.$or.some(part => part.username === account.username || part.email === account.email) ? account : null;
    },
    async updateOne(filter, update) {
      if (saveFails) throw Object.assign(new Error('E11000 duplicate key collection: private.admins'), { code: 11000 });
      if (filter.passwordHash !== account.passwordHash) return { matchedCount: 0 };
      Object.assign(account, update.$set); return { matchedCount: 1 };
    },
    async create() { throw new Error('A reset must never create an admin'); }
  };
  const resetModel = {
    async findOneAndUpdate(filter, update) {
      if (filter.$or) {
        if (challenge && challenge.requestedAt > filter.$or[0].requestedAt.$lte) throw Object.assign(new Error('cooldown'), { code: 11000 });
        challenge = { _id: filter._id, ...update.$set }; return structuredClone(challenge);
      }
      if (!challenge || challenge._id !== filter._id || challenge.expiresAt <= filter.expiresAt.$gt || challenge.attempts >= filter.attempts.$lt) return null;
      challenge.attempts++; return structuredClone(challenge);
    },
    async deleteOne() { challenge = undefined; },
    async findOneAndDelete(filter) {
      if (!challenge || challenge._id !== filter._id || challenge.codeHash !== filter.codeHash || challenge.expiresAt <= filter.expiresAt.$gt) return null;
      const copy = challenge; challenge = undefined; return copy;
    }
  };
  const handler = load('../api/auth/_reset-password.ts', {
    '../_utils/db.js': { default: async () => {} },
    '../_utils/errors.js': errorHelper,
    '../_models/Admin.js': { default: model },
    '../_models/Learner.js': { default: {
      findOne: async filter => sharedEmail && filter.$or.some(part => part.email === learner.email || part.username === learner.username) ? learner : null,
      updateOne: async (filter, update) => {
        assert.equal(filter._id, learner._id);
        assert.equal(filter.passwordHash, learner.passwordHash);
        Object.assign(learner, update.$set); return { matchedCount: 1 };
      }
    } },
    '../_models/PasswordReset.js': { default: resetModel },
    '../send-email.js': { deliverEmail: async (body, res) => {
      sentCode = body.text.match(/\b\d{6}\b/)[0];
      res.status(200).json({ success: mailWorks });
    } },
    mongoose: { default: { startSession: async () => ({
      async withTransaction(fn) {
        const before = structuredClone({ account, learner, challenge });
        try { await fn(); } catch (error) { account = before.account; learner = before.learner; challenge = before.challenge; throw error; }
      }, async endSession() {}
    }) } }
  }).default;
  return {
    async send(body) { const res = response(); await handler({ headers: {}, method: 'POST', body: { role: 'admin', passwordVersion: 'sha256-v2', emailOrUsername: 'uzooejims@gmail.com', ...body } }, res); return res; },
    get account() { return account; }, get learner() { return learner; }, get code() { return sentCode; }, get lookups() { return lookups; },
    expire() { challenge.expiresAt = new Date(0); }, failMail() { mailWorks = false; }, failSave(value) { saveFails = value; }
  };
}
const newPasswordHash = 'a'.repeat(64);
test('shared email: learner phrase reset never looks up or changes the admin account', async () => {
  const f = fixture(true);
  const result = await f.send({ role: 'learner', recoveryPhrase: 'REC-LEARNER', newPasswordHash });
  assert.equal(result.data.success, true);
  assert.equal(f.learner.passwordHash, newPasswordHash);
  assert.equal(f.learner.passwordVersion, 'sha256-v2');
  assert.equal(f.account.passwordHash, 'old');
  assert.equal(f.lookups, 0);
});
test('shared email: admin phrase resets only admin; phrases cannot cross account types', async () => {
  const f = fixture(true);
  assert.equal((await f.send({ role: 'learner', recoveryPhrase: 'REC-ALPHA-BETA', newPasswordHash })).code, 400);
  assert.equal((await f.send({ role: 'admin', recoveryPhrase: 'REC-LEARNER', newPasswordHash })).code, 400);
  assert.equal((await f.send({ role: 'admin', recoveryPhrase: 'REC-ALPHA-BETA', newPasswordHash })).data.success, true);
  assert.equal(f.account.passwordHash, newPasswordHash);
  assert.equal(f.learner.passwordHash, 'learner-old');
});
for (const role of ['learner', 'admin']) test('shared email: ' + role + ' OTP cannot reset the other account type', async () => {
  const f = fixture(true);
  assert.equal((await f.send({ role, action: 'request' })).code, 200);
  const other = role === 'learner' ? 'admin' : 'learner';
  assert.equal((await f.send({ role: other, otpCode: f.code, newPasswordHash })).code, 400);
  assert.equal((await f.send({ role, otpCode: f.code, newPasswordHash })).data.success, true);
  assert.equal(f.learner.passwordHash, role === 'learner' ? newPasswordHash : 'learner-old');
  assert.equal(f.account.passwordHash, role === 'admin' ? newPasswordHash : 'old');
});
test('missing learner and missing/automatic roles cannot fall through to admin', async () => {
  const f = fixture();
  for (const role of ['learner', undefined, 'auto']) {
    const result = await f.send({ role, recoveryPhrase: 'REC-ALPHA-BETA', newPasswordHash });
    assert.equal(result.code, 400);
    assert.equal(f.lookups, 0);
    assert.equal(f.account.passwordHash, 'old');
  }
});
test('shared email: browser reset sessions stay separate by account type', async () => {
  const data = new Map();
  globalThis.sessionStorage = { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key) };
  const calls = [];
  globalThis.fetch = async (_url, options) => {
    calls.push(JSON.parse(options.body));
    return { ok: true, json: async () => ({ success: true, message: 'Done.' }) };
  };
  const client = load('../src/services/passwordRecovery.ts', { './passwordHash': { hashPassword: async () => newPasswordHash, passwordVersion: 'sha256-v2' } });
  await client.requestRecovery('shared@example.test', 'learner');
  await client.requestRecovery('shared@example.test', 'admin');
  client.enterRecoveryCode('shared@example.test', '123456', 'learner');
  client.enterRecoveryCode('shared@example.test', '654321', 'admin');
  await client.finishRecovery('new-password', 'learner', 'shared@example.test');
  assert.equal(calls.at(-1).role, 'learner');
  assert.equal(calls.at(-1).otpCode, '123456');
  assert.ok(data.has('quizlab_reset_admin'));
  assert.equal(data.has('quizlab_reset_learner'), false);
  await client.finishRecovery('new-password', 'admin', 'shared@example.test');
  assert.equal(calls.at(-1).role, 'admin');
  assert.equal(calls.at(-1).otpCode, '654321');
});
test('admin aliases accept the current password and do not accept an old cached password', async () => {
  let issuedSession = false;
  const handler = load('../api/admin/auth/login.ts', {
    '../../_utils/db.js': { default: async () => {} },
    '../../_utils/passwords.js': load('../api/_utils/passwords.ts'),
    '../../_utils/errors.js': errorHelper,
    '../../_utils/analyticsSession.js': { clearAnalyticsSession() {}, setAnalyticsSession() { issuedSession = true; } },
    '../../_models/Admin.js': { default: {
      countDocuments: async () => 1,
      findOne: async filter => filter.$or.some(part => part.username === 'admin')
        ? { _id: 'existing-admin', passwordHash: newPasswordHash, status: 'active' } : null,
      create: async () => { throw new Error('Must not create another admin'); }
    } }
  }).default;
  const failed = response();
  await handler({ method: 'POST', body: { username: 'uzooejims@gmail.com', passwordHash: 'old-password' } }, failed);
  assert.equal(failed.code, 401);
  assert.equal(issuedSession, false);
  const accepted = response();
  await handler({ method: 'POST', body: { username: 'uzooejims@gmail.com', passwordHash: newPasswordHash } }, accepted);
  assert.equal(accepted.code, 200);
  assert.equal(issuedSession, true);
});
test('heartbeat responses exclude password hashes and recovery phrases', async () => {
  const account = { _id: 'id', passwordHash: 'private-hash', recoveryPhrase: 'private-phrase', verified: true, status: 'active' };
  const model = { findById: async () => account };
  const session = () => ({ id: 'id', authenticates: value => value === account.passwordHash });
  const handler = load('../api/auth/_verify.ts', {
    '../_utils/db.js': { default: async () => {} }, '../_utils/errors.js': errorHelper,
    '../_models/Admin.js': { default: model }, '../_models/Learner.js': { default: model },
    '../_utils/analyticsSession.js': { readAnalyticsSession: session },
    '../_utils/learnerSession.js': { readLearnerSession: session }
  }).default;
  for (const role of ['admin', 'learner']) {
    const res = response();
    await handler({ method: 'GET', query: { id: 'id', role } }, res);
    assert.equal(res.data.valid, true);
    assert.equal(res.data.user.passwordHash, undefined);
    assert.equal(res.data.user.recoveryPhrase, undefined);
  }
});
test('master alias resolves the existing admin; no account creation or missing-proof bypass', async () => {
  const f = fixture();
  assert.equal((await f.send({ newPasswordHash })).code, 400);
  assert.equal((await f.send({ newPasswordHash, recoveryPhrase: 'wrong' })).code, 400);
  const result = await f.send({ newPasswordHash, recoveryPhrase: 'rec alpha beta' });
  assert.equal(result.data.success, true);
  assert.equal(f.account.passwordHash, newPasswordHash);
});
test('server OTP enforces cooldown, expiry and single use', async () => {
  const f = fixture();
  assert.equal((await f.send({ action: 'request' })).code, 200);
  assert.equal((await f.send({ action: 'request' })).code, 429);
  const code = f.code;
  assert.equal((await f.send({ newPasswordHash, otpCode: code })).data.success, true);
  assert.equal((await f.send({ newPasswordHash, otpCode: code })).code, 400);
  const expired = fixture();
  await expired.send({ action: 'request' }); expired.expire();
  assert.equal((await expired.send({ newPasswordHash, otpCode: expired.code })).code, 400);
});
test('five incorrect OTP attempts block further guesses, even a later correct code', async () => {
  const f = fixture(); await f.send({ action: 'request' });
  const wrong = f.code === '111111' ? '222222' : '111111';
  for (let i = 0; i < 5; i++) assert.equal((await f.send({ newPasswordHash, otpCode: wrong })).code, 400);
  assert.equal((await f.send({ newPasswordHash, otpCode: f.code })).code, 400);
  assert.equal(f.account.passwordHash, 'old');
});
test('failed delivery does not claim success or charge coins; a retry is possible', async () => {
  const f = fixture(); f.failMail();
  assert.equal((await f.send({ action: 'request' })).code, 503);
  assert.equal(f.account.coins, 100);
  assert.equal((await f.send({ newPasswordHash, otpCode: f.code })).code, 400);
});
test('failed database save keeps the reset usable and never leaks database error text', async () => {
  const f = fixture(); await f.send({ action: 'request' });
  f.failSave(true);
  const failed = await f.send({ newPasswordHash, otpCode: f.code });
  assert.equal(failed.code, 409);
  assert.doesNotMatch(JSON.stringify(failed.data), /E11000|private\.admins|duplicate key/);
  assert.equal(f.account.passwordHash, 'old');
  f.failSave(false);
  assert.equal((await f.send({ newPasswordHash, otpCode: f.code })).data.success, true);
});
test('frontend handles non-JSON and technical responses without leaking details', async () => {
  const data = new Map();
  globalThis.sessionStorage = { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key) };
  const client = load('../src/services/passwordRecovery.ts', { './passwordHash': { hashPassword: async () => newPasswordHash, passwordVersion: 'sha256-v2' } });
  globalThis.fetch = async () => ({ ok: false, json: async () => { throw new SyntaxError('Unexpected token'); } });
  assert.doesNotMatch((await client.requestRecovery('admin', 'admin')).message, /Unexpected token/);
  assert.equal(data.size, 0);
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ success: true, message: 'Code sent.' }) });
  await client.requestRecovery('admin', 'admin');
  client.enterRecoveryCode('admin', '123456', 'admin');
  globalThis.fetch = async () => ({ ok: false, json: async () => ({ success: false, message: 'E11000 duplicate key collection: private.admins' }) });
  const failed = await client.finishRecovery('new-password', 'admin', 'admin');
  assert.equal(failed.success, false);
  assert.doesNotMatch(failed.message, /E11000|private\.admins/);
  assert.equal(data.size, 1);
});
