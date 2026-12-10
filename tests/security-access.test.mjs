import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as crypto from 'node:crypto';
import ts from 'typescript';

function load(file, dependencies) {
  const module = { exports: {} };
  const source = readFileSync(new URL('../' + file, import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: false } });
  new Function('require', 'module', 'exports', outputText)(name => {
    assert.ok(Object.hasOwn(dependencies, name), 'Missing test dependency ' + name);
    return dependencies[name];
  }, module, module.exports);
  return module.exports;
}

const response = () => ({
  setHeader() {}, status(code) { this.code = code; return this; },
  json(body) { this.body = body; return this; }
});

test('admin authorization requires an active signed session and the right role', async () => {
  process.env.ADMIN_SESSION_SECRET = 'access-check-fixture';
  const session = load('api/_utils/analyticsSession.ts', { 'node:crypto': crypto, './sessionCookie.js': load('api/_utils/sessionCookie.ts', {}) });
  const id = '0123456789abcdef01234567';
  const account = { status: 'active', role: 'moderator', username: 'fixture', permissions: { canViewLearnerData: true }, passwordHash: 'fixture-hash' };
  let connectionCount = 0;
  const { requireAdmin } = load('api/_utils/adminAccess.ts', {
    './analyticsSession.js': session,
    './db.js': { default: async () => { connectionCount++; } },
    '../_models/Admin.js': { default: { findById: () => ({ select: () => ({ lean: async () => account }) }) } }
  });

  const denied = response();
  await requireAdmin({ headers: {} }, denied, 'canViewLearnerData');
  assert.equal(denied.code, 401);
  assert.equal(connectionCount, 0);
  const learnerSession = load('api/_utils/learnerSession.ts', { 'node:crypto': crypto, './sessionCookie.js': load('api/_utils/sessionCookie.ts', {}) });
  let learnerCookie;
  learnerSession.setLearnerSession({ setHeader(_name, value) { learnerCookie = value.split(';')[0]; } }, id, account.passwordHash);
  const rejectedLearner = response();
  await requireAdmin({ headers: { cookie: learnerCookie } }, rejectedLearner, 'canViewLearnerData');
  assert.equal(rejectedLearner.code, 401);
  assert.equal(connectionCount, 0);

  let cookie;
  session.setAnalyticsSession({ setHeader(_name, value) { cookie = value.split(';')[0]; } }, id, account.passwordHash);
  const req = { headers: { cookie } };
  assert.equal((await requireAdmin(req, response(), 'canViewLearnerData')).username, 'fixture');
  const forbidden = response();
  await requireAdmin(req, forbidden, 'super-admin');
  assert.equal(forbidden.code, 403);
  const crossSite = response();
  await requireAdmin({ headers: { cookie, 'sec-fetch-site': 'cross-site' } }, crossSite);
  assert.equal(crossSite.code, 403);
  account.status = 'suspended';
  const suspended = response();
  await requireAdmin(req, suspended);
  assert.equal(suspended.code, 401);
});

test('public settings exclude provider credentials even if returned by the database', async () => {
  const config = { siteName: 'Quiz Lab', geminiApiKey: 'fixture', emailConfig: { resendApiKey: 'fixture' }, internalField: 'fixture' };
  const handler = load('api/config.ts', {
    './_utils/errors.js': { publicError: (_res, error) => { throw error; } },
    './_utils/adminAccess.js': {},
    './_utils/db.js': { default: async () => {} },
    './_models/SiteConfig.js': { default: { findOne: () => ({ select: () => ({ lean: async () => config }) }) } }
  }).default;
  const res = response();
  await handler({ method: 'GET' }, res);
  assert.equal(res.code, 200);
  assert.deepEqual(res.body.config, { siteName: 'Quiz Lab' });
});

test('one sign-in verifies shared-email accounts separately and enforces independent session lifetimes', async () => {
  process.env.ADMIN_SESSION_SECRET = 'unified-login-fixture';
  const dependencies = { 'node:crypto': crypto, './sessionCookie.js': load('api/_utils/sessionCookie.ts', {}) };
  const learnerCookies = load('api/_utils/learnerSession.ts', dependencies);
  const adminCookies = load('api/_utils/analyticsSession.ts', dependencies);
  const email = 'shared@example.test';
  const learner = { _id: '0123456789abcdef01234567', email, username: 'student', verified: true, passwordHash: 'a'.repeat(64) };
  const admin = { _id: '1123456789abcdef01234567', email, username: 'admin', status: 'active', role: 'sub-admin', passwordHash: 'b'.repeat(64) };
  const model = user => ({ default: {
    findOne: async filter => (filter.username === user.username ||
      filter.$or?.some(part => part.email === user.email || part.username === user.username)) ? user : null,
    findById: () => ({ select() { return this; }, lean: async () => user })
  } });
  const models = {
    '../_models/Admin.js': model(admin), '../_models/Learner.js': model(learner),
    '../_utils/db.js': { default: async () => {} },
    '../_utils/errors.js': { publicError(_res, error) { throw error; } },
    '../_utils/analyticsSession.js': adminCookies, '../_utils/learnerSession.js': learnerCookies
  };
  let blockedFor = 0;
  let verificationCalls = 0;
  const passwords = load('api/_utils/passwords.ts', {});
  const login = load('api/auth/_login.ts', {
    ...models,
    '../_utils/signInCooldown.js': { signInRetryAfter: async () => blockedFor },
    '../_utils/passwords.js': { acceptsPassword(...args) { verificationCalls++; return passwords.acceptsPassword(...args); } }
  }).default;
  const session = load('api/auth/_session.ts', models).default;
  const send = async (handler, req) => {
    const headers = {};
    const res = { ...response(), getHeader: name => headers[name], setHeader: (name, value) => { headers[name] = value; }, end() {} };
    await handler({ headers: {}, ...req }, res);
    return { ...res, headers, cookies: headers['Set-Cookie'] };
  };
  const signIn = (passwordHash, emailOrUsername = email) => send(login, { method: 'POST', body: { emailOrUsername, passwordHash } });
  const cookieHeader = cookies => cookies.map(cookie => cookie.split(';')[0]).join('; ');
  const sessionFor = cookies => send(session, { method: 'GET', headers: { cookie: cookieHeader(cookies) } });
  const realNow = Date.now;
  const start = Math.floor(realNow() / 1000) * 1000;
  Date.now = () => start;
  try {
    const learnerLogin = await signIn(learner.passwordHash);
    assert.equal(learnerLogin.code, 200);
    assert.equal(learnerLogin.body.user.passwordHash, undefined);
    assert.equal((await sessionFor(learnerLogin.cookies)).body.admin, undefined);
    assert.match(learnerLogin.cookies.find(cookie => cookie.startsWith('quizlab_learner_session=')), /Max-Age=86400/);
    const adminLogin = await signIn(admin.passwordHash, 'admin@mongodbquizlab.com');
    assert.equal(adminLogin.code, 200);
    assert.equal(adminLogin.body.user, null);
    const adminCookie = adminLogin.cookies.find(cookie => cookie.startsWith('quizlab_admin_session='));
    assert.doesNotMatch(adminCookie, /Max-Age|Expires/i);
    const adminProfile = (await sessionFor(adminLogin.cookies)).body.admin;
    assert.equal(adminProfile.role, 'sub-admin');
    assert.equal(adminProfile.passwordHash, undefined);
    assert.equal((await signIn('f'.repeat(64))).code, 401);

    admin.passwordHash = learner.passwordHash;
    const both = await signIn(learner.passwordHash);
    assert.equal(both.cookies.length, 2);
    let profiles = (await sessionFor(both.cookies)).body;
    assert.equal(profiles.adminExpiresAt, start + 3600000);
    assert.equal(profiles.learnerExpiresAt, start + 86400000);
    Date.now = () => start + 3600000;
    profiles = (await sessionFor(both.cookies)).body;
    assert.equal(profiles.admin, undefined);
    assert.equal(profiles.learner.id, learner._id);
    Date.now = () => start + 86400000;
    assert.deepEqual((await sessionFor(both.cookies)).body, { success: true });
    const logout = await send(login, { method: 'DELETE' });
    assert.equal(logout.code, 204);
    assert.equal(logout.cookies.filter(cookie => cookie.includes('Max-Age=0')).length, 2);
    const verifiedBefore = verificationCalls;
    blockedFor = 42;
    const limited = await signIn(learner.passwordHash);
    assert.equal(limited.code, 429);
    assert.equal(limited.headers['Retry-After'], '42');
    assert.equal(verificationCalls, verifiedBefore);
    assert.equal(limited.cookies, undefined);
  } finally {
    Date.now = realNow;
  }
});

test('sign-in cooldown limits concurrent attempts, identifier rotation and source rotation', async () => {
  process.env.ADMIN_SESSION_SECRET = 'cooldown-test-fixture';
  const counters = new Map();
  const { signInRetryAfter } = load('api/_utils/signInCooldown.ts', {
    'node:crypto': crypto,
    'node:net': { isIP: () => false },
    '../_models/SignInAttempt.js': { default: {
      async updateOne(filter, update, options) {
        const row = counters.get(filter._id);
        if (row && row.count < filter.count.$lt) {
          row.count++;
          return { matchedCount: 1 };
        }
        if (!options?.upsert) return { matchedCount: 0 };
        if (row) throw Object.assign(new Error('duplicate'), { code: 11000 });
        counters.set(filter._id, { count: 1, expiresAt: update.$setOnInsert.expiresAt });
        return { upsertedCount: 1 };
      }
    } }
  });
  const req = remoteAddress => ({ headers: {}, socket: { remoteAddress } });
  const start = 300000;
  const firstSource = req('192.0.2.1');
  const parallel = await Promise.all(Array.from({ length: 12 }, () => signInRetryAfter(firstSource, 'learner', start)));
  assert.equal(parallel.filter(value => value === 0).length, 5);
  assert.ok(parallel.every(value => value === 0 || value === 300));
  assert.equal(await signInRetryAfter(firstSource, 'learner', start + 299000), 1);
  for (let i = 0; i < 12; i++) assert.equal(await signInRetryAfter(firstSource, 'learner-' + i, start), 0);
  assert.equal(await signInRetryAfter(firstSource, 'another-learner', start), 300);
  assert.equal(await signInRetryAfter(firstSource, 'learner', start + 300000), 0);

  const separateIdentity = 'shared-identifier';
  for (let i = 1; i <= 25; i++) assert.equal(await signInRetryAfter(req('198.51.100.' + i), separateIdentity, start), 0);
  assert.equal(await signInRetryAfter(req('198.51.100.26'), separateIdentity, start), 300);
  assert.equal(await signInRetryAfter(req('198.51.100.26'), 'different-identifier', start), 0);
  assert.ok([...counters.keys()].every(key => /^[a-f0-9]{64}$/.test(key)));
});

test('signup codes are delivered out of band, expire, have an attempt limit, and are single-use', async () => {
  process.env.ADMIN_SESSION_SECRET = 'registration-check-fixture';
  let current;
  let code;
  const { requestRegistrationCode, consumeRegistrationCode } = load('api/_utils/registrationOtp.ts', {
    'node:crypto': crypto,
    '../send-email.js': { deliverEmail: async (body, res) => {
      code = body.text.match(/\b\d{6}\b/)[0];
      res.json({ success: true });
    } },
    '../_models/PasswordReset.js': { default: {
      async findOneAndUpdate(filter, update) {
        if (update.$set) {
          if (current && current.requestedAt > filter.requestedAt.$lte) throw Object.assign(new Error('cooldown'), { code: 11000 });
          current = { ...update.$set, _id: filter._id };
          return current;
        }
        if (!current || filter._id !== current._id || current.expiresAt <= filter.expiresAt.$gt || current.attempts >= filter.attempts.$lt) return null;
        current.attempts++;
        return { ...current };
      },
      async findOneAndDelete(filter) {
        if (!current || current._id !== filter._id || current.codeHash !== filter.codeHash || current.expiresAt <= filter.expiresAt.$gt) return null;
        const row = current;
        current = null;
        return row;
      }
    } }
  });
  const email = 'registration@example.test';
  const res = response();
  await requestRegistrationCode(email, res);
  assert.deepEqual(Object.keys(res.body), ['success', 'message']);
  assert.notEqual(current.codeHash, code);
  const cooldown = response();
  await requestRegistrationCode(email, cooldown);
  assert.equal(cooldown.code, 429);
  assert.equal(await consumeRegistrationCode('other@example.test', code), false);
  assert.deepEqual((await Promise.all([consumeRegistrationCode(email, code), consumeRegistrationCode(email, code)])).sort(), [false, true]);
  await requestRegistrationCode(email, response());
  const mismatch = code === '123456' ? '123457' : '123456';
  for (let attempt = 0; attempt < 5; attempt++) assert.equal(await consumeRegistrationCode(email, mismatch), false);
  assert.equal(await consumeRegistrationCode(email, code), false);
  current.requestedAt = new Date(0);
  await requestRegistrationCode(email, response());
  current.expiresAt = new Date(0);
  assert.equal(await consumeRegistrationCode(email, code), false);
});
