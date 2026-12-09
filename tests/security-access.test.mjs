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
  const session = load('api/_utils/analyticsSession.ts', { 'node:crypto': crypto });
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
  const learnerSession = load('api/_utils/learnerSession.ts', { 'node:crypto': crypto });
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
