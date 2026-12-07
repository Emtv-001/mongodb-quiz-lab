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
async function open({ signedIn = false, savedTab = 'learner-hub', pending = 'REF-OLD', search = '' } = {}) {
  const page = await browser.newPage();
  await page.setRequestInterception(true);
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.origin !== base) return request.abort();
    if (!url.pathname.startsWith('/api/')) return request.continue();
    let data = { success: true };
    if (url.pathname === '/api/config') data.config = {};
    if (url.pathname === '/api/questions') data.questions = [];
    if (url.pathname === '/api/auth/login') data.user = account;
    if (url.pathname === '/api/auth/verify') data = { valid: true, user: account };
    if (url.pathname === '/api/learners/progress') data.progress = {};
    if (url.pathname === '/api/auth/referrals') Object.assign(data, { referrals: [], referralCode: 'REF-SAMPLE' });
    return request.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
  });
  await page.evaluateOnNewDocument(({ signedIn, savedTab, pending, account }) => {
    if (sessionStorage.getItem('__test_initialized')) return;
    localStorage.clear(); sessionStorage.clear();
    sessionStorage.setItem('__test_initialized', 'yes');
    localStorage.setItem('mongo_quiz_last_tab', savedTab);
    if (pending) localStorage.setItem('mongo_quiz_pending_referral_code', pending);
    if (signedIn) {
      localStorage.setItem('mongo_quiz_learner_accounts_directory_v2', JSON.stringify({ [account.id]: account }));
      sessionStorage.setItem('mongo_quiz_active_learner_session_v2', account.id);
    }
  }, { signedIn, savedTab, pending, account });
  await page.goto(base + '/' + search, { waitUntil: 'networkidle0' });
  await page.waitForSelector('main');
  return page;
}
const passwordFields = page => page.$$eval('main input[type=password]', nodes => nodes.length);
try {
  let page = await open({ savedTab: 'register', search: '?ref=REF-NEW&tab=register&utm_source=study#notes' });
  assert.ok(await passwordFields(page) > 0, 'Fresh guest referral should show registration.');
  assert.equal(new URL(page.url()).search, '?utm_source=study');
  await page.evaluate(() => [...document.querySelectorAll('button')].find(button => button.textContent.includes('Back to Dashboard')).click());
  assert.equal(await passwordFields(page), 0);
  await page.evaluate(() => [...document.querySelectorAll('button')].find(button => button.textContent.includes('Learner Profile')).click());
  assert.equal(await passwordFields(page), 0, 'A pending referral must not reopen the registration modal after cancellation.');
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
  console.log('PASS: referral/cancellation, signed-in refresh, stale registration, post-login remount, and standard password hashing.');
} finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
