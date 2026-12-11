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
  json(body) { this.body = body; return this; }, end() { return this; }
});

const serverErrors = { publicError(_res, error) { throw error; } };

test('registration rejects reserved addresses and Gmail families before requesting an email code', async () => {
  const handle = load('api/_utils/registrationEmail.ts', {
    '../_models/Admin.js': { default: { exists: async ({ email }) => email.test('Lead@Example.test') } },
    '../_models/Learner.js': { default: { exists: async ({ $or }) => $or[1].email.test('UsoO234@gmail.com') } }
  });
  let sent = 0;
  const signup = load('api/auth/_register.ts', {
    '../_utils/errors.js': serverErrors, '../_utils/db.js': { default: async () => {} },
    '../_models/Learner.js': { default: { init: async () => {} } }, '../_utils/learnerSession.js': {},
    '../_utils/registrationEmail.js': handle,
    '../_utils/registrationOtp.js': { requestRegistrationCode: async (_email, res) => { sent++; return res.status(200).json({ success: true }); } }
  }).default;
  for (const email of ['ADMIN@EMTVTECH.COM', 'lead@example.test', 'UsOo435@gmail.com', 'u.soo234+extra@googlemail.com']) {
    const res = response();
    await signup({ method: 'POST', body: { action: 'request', email } }, res);
    assert.equal(res.code, 409, email);
  }
  assert.equal(handle.registrationEmailIdentity('usoo234@gmail.com').key, handle.registrationEmailIdentity('usoo435@gmail.com').key);
  assert.equal(sent, 0);
  const res = response();
  await signup({ method: 'POST', body: { action: 'request', email: 'different435@gmail.com' } }, res);
  assert.equal(res.code, 200);
  assert.equal(sent, 1);
});

test('only the super admin can promote a learner and persisted changes replace role permissions', async () => {
  const _id = '0123456789abcdef01234567';
  const learner = { _id: '1123456789abcdef01234567', email: 'learner@example.test', username: 'learner', displayName: 'Learner', verified: true };
  let allowed = false;
  let instructor;
  const chain = value => ({ collation: async () => value });
  const roles = load('api/_utils/adminRoles.ts', {});
  const handler = load('api/admin/_admins.ts', {
    '../_utils/errors.js': serverErrors,
    '../_utils/adminRoles.js': roles,
    '../_utils/adminAccess.js': {
      isSuperAdmin: role => role === 'super-admin',
      async requireAdmin(_req, res, permission) {
        assert.equal(permission, 'super-admin');
        if (!allowed) { res.status(403); return null; }
        return { username: 'owner', role: 'super-admin' };
      }
    },
    '../_models/Learner.js': { default: { findById: async id => id === learner._id ? learner : null } },
    '../_models/Admin.js': { default: {
      findOne: () => chain(instructor),
      findById: async () => instructor,
      create: async data => (instructor = { ...data, _id }),
      findOneAndUpdate: async (filter, update) => {
        assert.equal(filter._id, _id);
        Object.assign(instructor, update.$set);
        return instructor;
      }
    } }
  }).default;
  const send = async (method, body) => {
    const res = response();
    await handler({ method, body }, res);
    return res;
  };
  const request = { learnerId: learner._id, role: 'sub-admin' };
  assert.equal((await send('POST', request)).code, 403);
  allowed = true;
  const promoted = await send('POST', request);
  assert.equal(promoted.code, 201);
  assert.equal(instructor.learnerId, learner._id);
  assert.equal(instructor.passwordHash, undefined);
  assert.equal(promoted.body.admin.permissions.canManageDatabases, true);
  const updated = await send('PUT', { id: _id, role: 'moderator', permissions: { canManageSubAdmins: true } });
  assert.equal(updated.code, 200);
  assert.equal(updated.body.admin.role, 'moderator');
  assert.equal(instructor.permissions.canManageDatabases, false);
  assert.equal(instructor.permissions.canManageSubAdmins, false);
  assert.equal((await send('PUT', { id: _id, role: 'super-admin' })).code, 400);
  instructor.role = 'super-admin';
  assert.equal((await send('PUT', { id: _id, role: 'examiner' })).code, 403);
});

test('admin popup dismissals persist on the account and skip legacy alerts across browsers', async () => {
  const account = { _id: '0123456789abcdef01234567' };
  const notices = [{ _id: 'a'.repeat(24), createdAt: new Date(0) }];
  const handler = load('api/notifications.ts', {
    './_utils/errors.js': serverErrors, './_utils/db.js': { default: async () => {} },
    './_utils/adminAccess.js': { requireAdmin: async () => account },
    './_models/Feedback.js': {}, './_models/Statement.js': {},
    './_models/Admin.js': { default: {
      async updateOne(_filter, { $set, $addToSet }) {
        if ($set && !account.notificationsStartedAt) Object.assign(account, $set);
        if ($addToSet) account.dismissedNotificationIds = [...new Set([...(account.dismissedNotificationIds ?? []), $addToSet.dismissedNotificationIds])];
      },
      findById: () => ({ select: () => ({ lean: async () => ({ ...account }) }) })
    } },
    './_models/Notification.js': { default: {
      find: filter => ({ sort: () => ({ limit: async () => notices.filter(notice => notice.createdAt >= filter.createdAt.$gte && !filter._id.$nin.includes(notice._id)) }) }),
      exists: async filter => notices.find(notice => notice._id === filter._id)
    } }
  }).default;
  const get = async () => {
    const res = response();
    await handler({ method: 'GET', query: { audience: 'admins' } }, res);
    return res.body.notifications;
  };
  assert.deepEqual(await get(), []);
  const fresh = { _id: 'b'.repeat(24), createdAt: new Date(Date.now() + 1000) };
  notices.push(fresh);
  assert.deepEqual(await get(), [fresh]);
  const res = response();
  await handler({ method: 'PATCH', query: {}, body: { id: fresh._id } }, res);
  assert.equal(res.code, 204);
  assert.deepEqual(await get(), []);
});

test('production cleanup touches only the retired invitation collection and runs once', async () => {
  const { retireAdminInvitations } = load('api/_utils/retireAdminInvitations.ts', {});
  const original = process.env.VERCEL_ENV;
  const drops = [];
  let completed = false;
  const db = {
    collection(name) {
      assert.equal(name, 'schema_migrations');
      return { findOne: async () => completed ? {} : null, updateOne: async () => { completed = true; } };
    },
    async dropCollection(name) { drops.push(name); }
  };
  try {
    process.env.VERCEL_ENV = 'preview';
    await retireAdminInvitations({ name: 'MongoDB_QuizLab', db });
    process.env.VERCEL_ENV = 'production';
    await retireAdminInvitations({ name: 'untargeted', db });
    assert.deepEqual(drops, []);
    await retireAdminInvitations({ name: 'MongoDB_QuizLab', db });
    await retireAdminInvitations({ name: 'MongoDB_QuizLab', db });
    assert.deepEqual(drops, ['admininvites']);
  } finally {
    if (original === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = original;
  }
});

test('admin authorization requires an active signed session and the right role', async () => {
  process.env.ADMIN_SESSION_SECRET = 'access-check-fixture';
  const session = load('api/_utils/analyticsSession.ts', { 'node:crypto': crypto, './sessionCookie.js': load('api/_utils/sessionCookie.ts', {}) });
  const id = '0123456789abcdef01234567';
  const account = { status: 'active', role: 'sub-admin', username: 'fixture', permissions: { canViewLearnerData: true, canEditBranding: true }, passwordHash: 'fixture-hash' };
  let connectionCount = 0;
  const { requireAdmin } = load('api/_utils/adminAccess.ts', {
    './analyticsSession.js': session,
    './adminRoles.js': load('api/_utils/adminRoles.ts', {}),
    './db.js': { default: async () => { connectionCount++; } },
    '../_models/Learner.js': { default: {} },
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
  for (const [role, permission] of [['sub-admin', 'canEditBranding'], ['examiner', 'canEditBranding'], ['moderator', 'canManageQuestions']]) {
    account.role = role;
    const staleGrant = response();
    await requireAdmin(req, staleGrant, permission);
    assert.equal(staleGrant.code, 403);
  }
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
  const adminAccess = load('api/_utils/adminAccess.ts', { ...models, './analyticsSession.js': adminCookies, './db.js': models['../_utils/db.js'], './adminRoles.js': load('api/_utils/adminRoles.ts', {}) });
  const session = load('api/auth/_session.ts', { ...models, '../_utils/adminAccess.js': adminAccess }).default;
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

    admin.learnerId = learner._id;
    assert.equal((await signIn(admin.passwordHash)).code, 401);
    const both = await signIn(learner.passwordHash);
    assert.equal(both.cookies.length, 2);
    let profiles = (await sessionFor(both.cookies)).body;
    assert.equal(profiles.adminExpiresAt, start + 3600000);
    assert.equal(profiles.learnerExpiresAt, start + 86400000);
    admin.role = 'moderator';
    assert.equal((await sessionFor(both.cookies)).body.admin.role, 'moderator');
    const oldLearnerPassword = learner.passwordHash;
    learner.passwordHash = 'c'.repeat(64);
    assert.deepEqual((await sessionFor(both.cookies)).body, { success: true });
    learner.passwordHash = oldLearnerPassword;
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
      res.status(200).json({ success: true });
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

test('promotion search is owner-only and excludes existing instructors', async () => {
  const existing = { _id: '1'.repeat(24), username: 'samplea', email: 'a@example.test', displayName: 'Already instructor' };
  const eligible = { _id: '2'.repeat(24), username: 'sample', email: 'sample@example.test', displayName: 'Eligible learner', passwordHash: 'private' };
  let canSearch = false;
  let reads = 0;
  const rows = value => ({
    select() { return this; }, sort() { return this; }, limit() { return this; },
    collation() { return this; }, lean: async () => value
  });
  const handler = load('api/admin/_admins.ts', {
    '../_utils/errors.js': serverErrors,
    '../_utils/adminRoles.js': load('api/_utils/adminRoles.ts', {}),
    '../_utils/adminAccess.js': { async requireAdmin(_req, res, permission) {
      assert.equal(permission, 'super-admin');
      if (!canSearch) { res.status(403); return null; }
      return { username: 'fixture' };
    } },
    '../_models/Learner.js': { default: { find({ $or, verified }) {
      reads++;
      assert.deepEqual(verified, { $ne: false });
      const needle = $or[0].email;
      if (needle === 'sample') return rows([eligible]);
      if (String(needle) === '/^sample/') return rows([existing, eligible]);
      assert.equal(String(needle), needle instanceof RegExp ? '/^sample\\./' : 'sample.');
      return rows([]);
    } } },
    '../_models/Admin.js': { default: { find: () => rows([{ learnerId: existing._id }]) } }
  }).default;
  const search = async learnerSearch => {
    const res = response();
    await handler({ method: 'GET', query: { learnerSearch } }, res);
    return res;
  };
  assert.equal((await search('sample')).code, 403);
  assert.equal(reads, 0);
  canSearch = true;
  assert.equal((await search('s')).code, 400);
  assert.deepEqual((await search(' SAMPLE ')).body.learners, [{
    id: eligible._id, username: eligible.username, displayName: eligible.displayName, email: eligible.email
  }]);
  assert.deepEqual((await search('sample.')).body.learners, []);
});

test('signup checks storage readiness before sending or consuming a verification code', async () => {
  let codesSent = 0;
  let codesConsumed = 0;
  let failureContext;
  const signup = load('api/auth/_register.ts', {
    '../_utils/errors.js': { publicError(res, _error, context) { failureContext = context; return res.status(500); } },
    '../_utils/db.js': { default: async () => {} },
    '../_models/Learner.js': { default: {
      findOne: async () => null,
      init: async () => { throw Object.assign(new Error('storage initialization failed'), { code: 85 }); }
    } },
    '../_utils/learnerSession.js': {},
    '../_utils/registrationEmail.js': { registrationEmailExists: async () => false },
    '../_utils/registrationOtp.js': {
      requestRegistrationCode: async () => { codesSent++; },
      consumeRegistrationCode: async () => { codesConsumed++; }
    }
  }).default;
  for (const action of ['request', 'verify']) {
    const res = response();
    await signup({ method: 'POST', body: { action, email: 'test@example.test', username: 'newtest',
      passwordHash: 'a'.repeat(64), passwordVersion: 'sha256-v2', otpCode: '123456' } }, res);
    assert.equal(res.code, 500);
    assert.deepEqual(failureContext, { operation: 'register-learner', phase: 'prepare-learner-storage' });
  }
  assert.equal(codesSent, 0);
  assert.equal(codesConsumed, 0);
});
