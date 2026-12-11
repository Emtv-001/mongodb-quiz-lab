// Local UI regression checks. All API calls are intercepted; no live accounts or passwords are changed.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import ts from 'typescript';
const require = createRequire(import.meta.url);
const puppeteer = require(process.env.TEST_PUPPETEER_PACKAGE || 'puppeteer');
const account = { _id: '0123456789abcdef01234567', id: '0123456789abcdef01234567', username: 'samplelearner', displayName: 'Sample Learner', email: 'sample@example.test', verified: true, coins: 100, xp: 250, referralCount: 0, referrals: [] };
const server = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname;
  const asset = path.startsWith('/assets/') ? path.slice(1) : 'index.html';
  try {
    if (path === '/__test/passwordHash.js' || path === '/__test/security.js') {
      const name = path.endsWith('passwordHash.js') ? 'passwordHash' : 'security';
      const source = (await readFile(new URL('../src/services/' + name + '.ts', import.meta.url), 'utf8')).replace("from './security'", "from './security.js'");
      res.setHeader('Content-Type', 'application/javascript');
      res.end(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText);
      return;
    }
    const data = await readFile(new URL('../dist/' + asset, import.meta.url));
    res.setHeader('Content-Type', asset.endsWith('.js') ? 'application/javascript' : asset.endsWith('.css') ? 'text/css' : 'text/html');
    res.end(data);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = 'http://127.0.0.1:' + server.address().port;
const browser = await puppeteer.launch({ headless: true, args: ['--no-proxy-server'], executablePath: process.env.TEST_BROWSER_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
const controls = new WeakMap();
const instructor = { id: '2123456789abcdef01234567', username: 'sampleinstructor', displayName: 'Sample Instructor', email: 'instructor@example.test', role: 'examiner', status: 'active', permissions: { canManageQuestions: true } };
async function open({ signedIn = false, savedTab = 'learner-hub', pending = 'REF-OLD', search = '', progressFailure = 0, path = '/', cachedAdmin = false, adminRole = 'examiner' } = {}) {
  const page = await browser.newPage();
  const control = { progressFailure, progressReads: 0, progressWrites: 0, cookieClears: 0, loginRequests: 0, admin: false, learner: signedIn };
  const managed = [];
  controls.set(page, control);
  await page.setRequestInterception(true);
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.origin !== base) return request.abort();
    if (!url.pathname.startsWith('/api/')) return request.continue();
    let data = { success: true };
    if (url.pathname === '/api/auth/login') {
      if (request.method() === 'DELETE') {
        control.admin = false;
        control.learner = false;
        return request.respond({ status: 204 });
      }
      control.loginRequests++;
      if (control.holdLogin) {
        return control.holdLogin(request);
      }
      const { emailOrUsername } = JSON.parse(request.postData() || '{}');
      control.admin = emailOrUsername === instructor.email;
      control.learner = !control.admin;
      control.progressFailure = 0;
      data.user = control.learner ? account : null;
    }
    if (url.pathname === '/api/auth/session') {
      if (control.admin) Object.assign(data, { admin: { ...instructor, role: adminRole }, adminExpiresAt: Date.now() + 3600000 });
      if (control.learner) Object.assign(data, { learner: account, learnerExpiresAt: Date.now() + 86400000 });
    }
    if (url.pathname === '/api/admin/admins') {
      if (request.method() === 'POST') {
        const body = JSON.parse(request.postData());
        assert.equal(body.learnerId, account.id);
        managed.push({ ...account, status: 'active', role: body.role });
        data.admin = managed.at(-1);
      } else if (request.method() === 'PUT') {
        const body = JSON.parse(request.postData());
        const target = managed.find(row => row.id === body.id);
        Object.assign(target, body);
        data.admin = target;
      } else if (request.method() === 'DELETE') {
        managed.splice(managed.findIndex(row => row.id === url.searchParams.get('id')), 1);
      } else if (url.searchParams.has('learnerSearch')) {
        const term = url.searchParams.get('learnerSearch').toLowerCase();
        data.learners = [account.email, account.username].some(value => value.startsWith(term)) ? [account] : [];
      } else data.admins = managed;
    }
    if (url.pathname === '/api/config') data.config = {};
    if (url.pathname === '/api/feedback') data.feedback = [
      { id: 'new', type: 'suggestion', message: 'New suggestion fixture', createdAt: '2026-02-01', senderFingerprint: 'fixture' },
      { id: 'old', type: 'complaint', message: 'Old complaint fixture', createdAt: '2026-01-01', senderFingerprint: 'fixture' }
    ];
    if (url.pathname === '/api/questions') data.questions = [];
    if (url.pathname === '/api/auth/verify') data = { valid: true, user: account };
    if (url.pathname === '/api/learners/progress') {
      if (request.method() === 'DELETE') control.cookieClears++;
      if (request.method() === 'POST') control.progressWrites++;
      if (request.method() === 'GET') {
        control.progressReads++;
        if (control.progressFailure) return request.respond({ status: control.progressFailure, contentType: 'text/plain', body: 'An upstream server error' });
      }
      data.progress = { questionsAttempted: 27 };
    }
    if (url.pathname === '/api/auth/referrals') Object.assign(data, { referrals: [], referralCode: 'REF-SAMPLE' });
    return request.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
  });
  await page.evaluateOnNewDocument(({ signedIn, savedTab, pending, account, cachedAdmin, instructor }) => {
    if (sessionStorage.getItem('__test_initialized')) return;
    localStorage.clear(); sessionStorage.clear();
    sessionStorage.setItem('__test_initialized', 'yes');
    localStorage.setItem('mongo_quiz_last_tab', savedTab);
    if (pending) localStorage.setItem('mongo_quiz_pending_referral_code', pending);
    if (cachedAdmin) sessionStorage.setItem('mongo_quiz_logged_admin_user', JSON.stringify(instructor));
    if (signedIn) {
      localStorage.setItem('mongo_quiz_learner_accounts_directory_v2', JSON.stringify({ [account.id]: account }));
      sessionStorage.setItem('mongo_quiz_active_learner_session_v2', account.id);
    }
  }, { signedIn, savedTab, pending, account, cachedAdmin, instructor });
  await page.goto(base + path + search, { waitUntil: 'networkidle0' });
  await page.waitForSelector('main');
  return page;
}
const passwordFields = page => page.$$eval('main input[type=password]', nodes => nodes.length);
try {
  let page;
  const passwordInput = 'main input[type=password]';
  if (!process.argv.includes('--admin-governance-only')) {
    page = await open({ savedTab: 'register', search: '?ref=REF-NEW&tab=register&utm_source=study#notes' });
    assert.ok(await passwordFields(page) > 0, 'Fresh guest referral should show registration.');
    assert.equal(new URL(page.url()).search, '?utm_source=study');
    await page.evaluate(() => [...document.querySelectorAll('button')].find(button => button.textContent.includes('Back to Dashboard')).click());
    assert.equal(await passwordFields(page), 0);
    await page.evaluate(() => [...document.querySelectorAll('button')].find(button => button.textContent.includes('Learner Profile')).click());
    assert.equal(await passwordFields(page), 0, 'A pending referral must not reopen the registration modal after cancellation.');
    await page.close();

    page = await open({ path: '/admin' });
    const login = controls.get(page);
    const heldRequest = new Promise(resolve => { login.holdLogin = resolve; });
    const emailInput = '#site-sign-in-name';
    const loginPassword = '#site-sign-in-password';
    const submitButton = 'main form button[type=submit]';
    await page.type(emailInput, account.email);
    await page.type(loginPassword, 'synthetic-test-password');
    await page.click('button[aria-label="Show password"]');
    assert.equal(await page.$eval(loginPassword, node => node.type), 'text');
    await page.click('button[aria-label="Hide password"]');
    assert.equal(await page.$eval(loginPassword, node => node.type), 'password');
    await page.$eval(loginPassword, node => { node.form.requestSubmit(); node.form.requestSubmit(); });
    await page.waitForFunction(selector => document.querySelector(selector)?.getAttribute('aria-busy') === 'true' && document.querySelector(selector)?.disabled, {}, submitButton);
    const request = await heldRequest;
    assert.equal(login.loginRequests, 1);
    await request.respond({ status: 429, headers: { 'Retry-After': '3' }, contentType: 'application/json', body: '{"success":false}' });
    await page.waitForFunction(selector => document.querySelector(selector)?.disabled && document.querySelector(selector)?.textContent.includes('Try again in'), {}, submitButton);
    await page.$eval(loginPassword, node => node.form.requestSubmit());
    assert.equal(login.loginRequests, 1);
    await page.waitForFunction(selector => document.querySelector(selector)?.disabled === false, {}, submitButton);
    await page.close();

    page = await open({ signedIn: true, savedTab: 'register', search: '?ref=REF-NEW&tab=register' });
    assert.equal(await passwordFields(page), 0, 'An existing learner must not see registration.');
    assert.ok(!(await page.$eval('main', node => node.textContent)).includes('Create Your Learner Profile'));
    await page.close();

    page = await open({ signedIn: false, savedTab: 'register' });
    assert.equal(await passwordFields(page), 0, 'A stale saved registration tab must not restore registration.');
    await page.close();

    page = await open({ signedIn: false, savedTab: 'learner-hub', search: '?utm_source=recovery' });
    assert.equal(await passwordFields(page), 0, 'Saved referrals must not open registration in the learner hub.');
    controls.get(page).learner = true;
    await page.evaluate(account => {
      // Reproduce the post-authentication account event and the resulting database-load remount.
      localStorage.setItem('mongo_quiz_learner_accounts_directory_v2', JSON.stringify({ [account.id]: account }));
      sessionStorage.setItem('mongo_quiz_active_learner_session_v2', account.id);
      window.dispatchEvent(new CustomEvent('learner_account_updated', { detail: account }));
    }, account);
    await page.waitForFunction(() => document.querySelector('main')?.textContent.includes('Sample Learner'));
    assert.equal(await passwordFields(page), 0, 'The login/progress-load remount must not open registration.');
    assert.equal(new URL(page.url()).search, '?utm_source=recovery');
    await page.evaluate(() => localStorage.setItem('mongo_quiz_last_tab', 'register'));
    await page.reload({ waitUntil: 'networkidle0' });
    await page.waitForFunction(() => document.querySelector('main')?.textContent.includes('Sample Learner'));
    assert.equal(await passwordFields(page), 0, 'Refreshing a signed-in account must not restore registration.');
    await page.reload({ waitUntil: 'networkidle0' });
    assert.equal(await passwordFields(page), 0, 'Subsequent refreshes must remain free of registration.');
    const vectors = ['test-password', 'password-é-🔐', 'long-password-'.repeat(12)];
    const actual = await page.evaluate(async vectors => {
      const { hashPassword } = await import('/__test/passwordHash.js');
      return Promise.all(vectors.map(hashPassword));
    }, vectors);
    assert.deepEqual(actual, vectors.map(value => createHash('sha256').update(value).digest('hex')), 'Browser password hashing must match standard UTF-8 hashes.');
    await page.close();

    page = await open({ signedIn: true, savedTab: 'mock-exam-selector', progressFailure: 401 });
    await page.waitForFunction(() => document.querySelector('main')?.textContent.includes('Please sign in again'));
    assert.ok(!(await page.$eval('main', node => node.textContent)).includes('Loading your saved progress'));
    assert.equal(controls.get(page).progressWrites, 0, 'A failed load must never write empty progress.');
    await page.evaluate(() => [...document.querySelectorAll('main button')].find(button => button.textContent === 'Sign in again').click());
    await page.waitForSelector('input[placeholder="Enter email or username..."]');
    assert.equal(controls.get(page).cookieClears, 0, 'Reauthentication must not clear a different tab\'s cookie.');
    await page.type('input[placeholder="Enter email or username..."]', account.email);
    await page.type('input[placeholder="Enter password..."]', 'synthetic-test-password');
    await page.$eval('input[placeholder="Enter password..."]', node => node.form.requestSubmit());
    await page.waitForFunction(() => document.querySelector('main')?.textContent.includes('Sample Learner') && !document.querySelector('main input[type=password]'));
    assert.equal(await passwordFields(page), 0, 'Reauthentication must not open registration.');
    assert.ok(controls.get(page).progressReads >= 2, 'Signing in must reload database progress.');
    await page.reload({ waitUntil: 'networkidle0' });
    assert.equal(await passwordFields(page), 0);
    await page.close();

    page = await open({ signedIn: true, progressFailure: 503 });
    await page.waitForFunction(() => document.querySelector('main')?.textContent.includes('Your saved progress could not load'));
    assert.ok(!(await page.$eval('main', node => node.textContent)).includes('upstream server error'));
    assert.equal(controls.get(page).progressWrites, 0);
    controls.get(page).progressFailure = 0;
    await page.evaluate(() => [...document.querySelectorAll('main button')].find(button => button.textContent === 'Try again').click());
    await page.waitForFunction(() => document.querySelector('main')?.textContent.includes('Sample Learner'));
    assert.equal(await passwordFields(page), 0, 'A temporary failure must preserve the signed-in account.');
    await page.close();

    const showPortal = page => page.$$eval('button', nodes => nodes.some(button => button.textContent.includes('Instructor Portal')));
    page = await open({ savedTab: 'admin', cachedAdmin: true });
    assert.equal(await showPortal(page), false, 'A cached admin must not reveal the tab.');
    assert.equal(await passwordFields(page), 0, 'A stale admin tab must not replace the guest dashboard.');
    assert.equal(await page.evaluate(() => sessionStorage.getItem('mongo_quiz_logged_admin_user')), null);
    await page.close();

    page = await open({ signedIn: true, progressFailure: 401, path: '/admin' });
    assert.equal(await showPortal(page), false, 'Learner sign-in must not reveal the admin tab.');
    await page.waitForSelector(passwordInput);
    assert.ok(!(await page.$eval('main', node => node.textContent)).includes('Instructor & Admin Portal'));
    await page.$eval(passwordInput, node => node.form.querySelector('input[type=text]').focus());
    await page.keyboard.type(instructor.email);
    await page.type(passwordInput, 'synthetic-admin-test-password');
    await page.$eval(passwordInput, node => node.form.requestSubmit());
    await page.waitForFunction(() => document.querySelector('main')?.textContent.includes('Sample Instructor'));
    assert.equal(await showPortal(page), true, 'The examiner role must see the admin tab after server confirmation.');
    assert.equal(await page.evaluate(() => [...Object.values(localStorage), ...Object.values(sessionStorage)].some(value => value.includes('Sample Instructor'))), false);
    await page.reload({ waitUntil: 'networkidle0' });
    await page.waitForFunction(() => document.querySelector('main')?.textContent.includes('Sample Instructor'));
    await page.evaluate(() => [...document.querySelectorAll('main button')].find(button => button.textContent.includes('Lock & Logout')).click());
    await page.waitForSelector(passwordInput);
    assert.equal(await showPortal(page), false, 'Signing out must hide the admin tab.');
    await page.reload({ waitUntil: 'networkidle0' });
    assert.equal(await passwordFields(page), 1, 'The direct URL must show sign-in after logout.');
    await page.close();

    page = await open({ path: '/admin' });
    await page.type('input[placeholder="Enter email or username..."]', account.email);
    await page.type(passwordInput, 'synthetic-learner-test-password');
    await page.$eval(passwordInput, node => node.form.requestSubmit());
    await page.waitForFunction(() => window.location.pathname === '/' && document.querySelector('main')?.textContent.includes('Sample Learner'));
    assert.equal(await showPortal(page), false, 'The ordinary sign-in form never elevates a learner.');
    await page.evaluate(() => sessionStorage.removeItem('mongo_quiz_active_learner_session_v2'));
    await page.reload({ waitUntil: 'networkidle0' });
    await page.waitForFunction(() => document.querySelector('main')?.textContent.includes('Sample Learner'));
    assert.equal(await showPortal(page), false, 'Learner sessions can restore from the server cookie without admin access.');
    await page.close();

  }
  page = await open({ path: '/admin', adminRole: 'super-admin' });
  await page.type('#site-sign-in-name', instructor.email);
  await page.type('#site-sign-in-password', 'synthetic-admin-test-password');
  await page.$eval('#site-sign-in-password', node => node.form.requestSubmit());
  await page.waitForFunction(() => [...document.querySelectorAll('main button')].some(button => button.textContent.includes('Admin Governance')));
  await page.evaluate(() => [...document.querySelectorAll('main button')].find(button => button.textContent.includes('Admin Governance')).click());
  await page.waitForFunction(() => document.querySelector('main')?.textContent.includes('Promote a learner'));
  assert.ok(!(await page.$eval('main', node => node.textContent)).includes('Invitation'));
  assert.equal(await page.$eval('main form button', node => node.disabled), true);
  await page.type('main form input', 'nobody');
  await page.waitForFunction(() => document.querySelector('main').textContent.includes('No eligible learners'));
  await page.$eval('main form input', node => node.select());
  await page.keyboard.type(account.email.toUpperCase());
  const resultButton = '[aria-label="Matching learners"] button';
  await page.waitForSelector(resultButton);
  assert.match(await page.$eval(resultButton, node => node.textContent), /sample@example.test/);
  await page.click(resultButton);
  await page.select('main form select', 'examiner');
  await page.$eval('main form', form => form.requestSubmit());
  const rolePicker = 'select[aria-label="Role for samplelearner"]';
  await page.waitForSelector(rolePicker);
  assert.equal(await page.$eval(rolePicker, node => node.value), 'examiner');
  await page.select(rolePicker, 'moderator');
  await page.waitForFunction(selector => !document.querySelector(selector)?.disabled && document.querySelector(selector)?.value === 'moderator', {}, rolePicker);
  assert.ok((await page.$eval('main', node => node.textContent)).includes('Instructor access updated.'));
  page.once('dialog', dialog => void dialog.accept());
  await page.evaluate(() => [...document.querySelectorAll('main button')].find(button => button.textContent === 'Remove access').click());
  await page.waitForFunction(() => document.querySelector('main').textContent.includes('Instructor access removed.'));
  await page.evaluate(() => [...document.querySelectorAll('main button')].find(button => button.textContent.includes('Learner Feedback')).click());
  await page.waitForFunction(() => document.querySelector('main').textContent.includes('Old complaint fixture'));
  const textOrder = () => page.$eval('main', node => node.textContent.indexOf('New suggestion fixture') < node.textContent.indexOf('Old complaint fixture'));
  assert.equal(await textOrder(), true);
  await page.select('main select', 'complaints');
  assert.equal(await textOrder(), false);
  await page.select('main select', 'oldest');
  assert.equal(await textOrder(), false);
  await page.select('main select', 'suggestions');
  assert.equal(await textOrder(), true);
  await page.close();

  console.log('PASS: learner search, promotion, role changes, access removal and feedback sorting.');
} finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
