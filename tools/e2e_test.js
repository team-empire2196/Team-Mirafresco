/* End-to-end test in headless Chromium (Playwright).
   Usage: node tools/e2e_test.js <site-url> <encrypted.xlsx> <excel-password> <node-built-dashboard.json> <shots-dir> */
const { chromium, devices } = require('playwright');
const fs = require('fs');
const [URL, XLSX_FILE, PW, JSON_FILE, SHOTS] = process.argv.slice(2);
const results = []; let fails = 0;
function ok(name, cond, extra) { results.push((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : '')); if (!cond) fails++; }
function watch(p, errs) {
  p.on('pageerror', e => errs.push('pageerror: ' + e.message));
  p.on('console', m => { const t = m.text(); if (m.type() === 'error' && !/404|ERR_TUNNEL|fonts\.g/.test(t)) errs.push('console: ' + t); });
}
async function login(p, u, pw) {
  await p.goto(URL + '/index.html'); await p.waitForSelector('#login:not([hidden])', { timeout: 15000 });
  await p.fill('#loginUser', u); await p.fill('#loginPass', pw); await p.click('#loginForm button[type=submit]');
}
async function hash(p, h, wait) { await p.evaluate(x => location.hash = x, h); await p.waitForTimeout(wait || 1700); }
(async () => {
  const ref = JSON.parse(fs.readFileSync(JSON_FILE, 'utf8'));
  const b = await chromium.launch();
  const errs = [];

  // ---------- admin, desktop ----------
  const ctx = await b.newContext({ viewport: { width: 1366, height: 860 } });
  const p = await ctx.newPage(); watch(p, errs);
  await login(p, 'Team Mirafresco', 'wrong');
  ok('admin wrong password rejected', (await p.textContent('#loginError')).includes('Wrong'));
  for (const [u, pw] of [['Mirafresco', '0000'], ['Team Sparrow', 'Butterfly']]) {
    await p.fill('#loginUser', u); await p.fill('#loginPass', pw); await p.click('#loginForm button[type=submit]'); await p.waitForTimeout(150);
    ok('removed admin "' + u + '" can no longer log in', await p.isVisible('#login') && (await p.textContent('#loginError')).includes('Wrong'));
  }
  await p.fill('#loginUser', 'Team Mirafresco'); await p.fill('#loginPass', '0000'); await p.click('#loginForm button[type=submit]');
  await p.waitForSelector('#enterBtn'); await p.waitForTimeout(600);
  ok('admin welcome shows team leader photo', await p.$eval('#tlWelcome img', i => i.complete && i.naturalWidth > 0) && (await p.textContent('#welcome')).includes('Team Leader · Sanjida Islam Tinny'));
  await p.screenshot({ path: SHOTS + '/t-welcome-admin.png' });
  await p.click('#enterBtn'); await p.waitForSelector('[data-team]');
  ok('dashboard has 12 KPI cards', (await p.$$('.g-kpi [data-team]')).length === 12);
  ok('leaderboard top 5', (await p.$$('#lbList .lb-item')).length === 5);
  await p.waitForTimeout(400);
  ok('dashboard shows team leader chip with photo', await p.$eval('.tl-chip img', i => i.complete && i.naturalWidth > 0));
  ok('update button visible for admin', await p.isVisible('#updateBtn'));
  ok('every section shows Data up to + Last updated', (await p.textContent('.page-head')).includes('Data up to') && (await p.textContent('.page-head')).includes('Last updated'));
  // 12 team breakdowns
  let teamOk = 0;
  for (const prm of ref.params) {
    await hash(p, '#/dashboard/' + prm.key, 500);
    const rows = await p.$$eval('#teamTbl tbody tr', r => r.length);
    const expect = ref.agents.filter(a => a.kpi[prm.key]).length;
    if (rows === expect && await p.isVisible('#detailSheet')) teamOk++; else results.push('  team ' + prm.key + ' rows ' + rows + ' vs ' + expect);
  }
  ok('12 team breakdown views open with every agent row', teamOk === 12, teamOk + '/12');
  await hash(p, '#/dashboard', 400);
  // Android-style back: open detail, go back -> sheet closes, page stays
  await p.click('[data-team="adherence"]'); await p.waitForSelector('#detailSheet');
  await p.goBack(); await p.waitForTimeout(400);
  ok('back button closes detail view', !(await p.$('#detailSheet')) && (await p.evaluate(() => location.hash)) === '#/dashboard');
  // every agent page + every card detail
  let agentPages = 0, details = 0, expectDetails = 0;
  for (const a of ref.agents) {
    await hash(p, '#/agent/' + a.eid, 1500);
    const cards = await p.$$eval('#view [data-k]', c => c.map(x => x.getAttribute('data-k')));
    const expectCards = 1 + ref.params.filter(pr => a.kpi[pr.key]).length;
    if (cards.length === expectCards && (await p.textContent('.hero-info h2')).trim() === a.name) agentPages++;
    for (const k of cards) {
      expectDetails++;
      await hash(p, '#/agent/' + a.eid + '/' + k, 250);
      if (await p.$('#detailSheet .sheet-body')) details++; else results.push('  missing detail ' + a.eid + '/' + k);
    }
  }
  ok('every agent page renders with all KPI cards', agentPages === ref.agents.length, agentPages + '/' + ref.agents.length);
  ok('every KPI card opens its detail report', details === expectDetails, details + '/' + expectDetails);
  // adherence detail numbers equal KPI sheet
  const nus = ref.agents.find(a => a.eid === '20309568');
  await hash(p, '#/agent/20309568/adherence', 1500);
  const adhTxt = await p.textContent('#detailSheet');
  ok('adherence detail shows 19 ÷ 23 = 82.61% (KPI sheet 82.61%)', adhTxt.includes('19 ÷ 23 = 82.61%') && adhTxt.includes('KPI sheet: 82.61%'));
  ok('adherence table lists every attendance day', Math.max(...(await p.$$eval('#detailSheet table', ts => ts.map(t => t.querySelectorAll('tbody tr').length)))) === nus.att.length);
  await hash(p, '#/agent/20309568/lhc', 600);
  ok('login-hour detail lists 16 lag days', (await p.$$eval('#detailSheet .missed-list .pill', r => r.length)) === 16);
  // day-wise + weekly
  await hash(p, '#/daywise/cfs');
  ok('day-wise CFS matrix rows', (await p.$$eval('#mx tbody tr', r => r.length)) === ref.agents.filter(a => a.cfs).length);
  await p.click('#mode [data-m="score"]'); await p.waitForTimeout(200);
  ok('score-only mode works', (await p.$$eval('#mx thead tr:nth-child(2) th', r => r.length)) < 40);
  await hash(p, '#/daywise/aht');
  ok('day-wise AHT matrix rows', (await p.$$eval('#mx tbody tr', r => r.length)) === ref.agents.filter(a => a.aht).length);
  await hash(p, '#/weekly');
  ok('weekly page has 3 tables', (await p.$$('#view .tbl')).length === 3);
  // CSV export
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#tOverall .csv')]);
  const csv = fs.readFileSync(await dl.path(), 'utf8');
  ok('CSV export downloads', csv.split('\n').length === ref.agents.filter(a => a.cfs || a.aht || a.att.length).length + 1);
  // search + sort
  await p.fill('#tOverall input', 'Nusrat'); await p.waitForTimeout(100);
  ok('table search filters', (await p.$$eval('#tOverall tbody tr', r => r.length)) === 2);
  await p.screenshot({ path: SHOTS + '/t-weekly.png' });

  // ---------- in-browser updater: decrypt + parse the real file, compare with the Node build ----------
  await p.click('#updateBtn'); await p.waitForSelector('#upFile');
  await p.setInputFiles('#upFile', XLSX_FILE); await p.fill('#upPass', '1111'); await p.click('#upRead');
  await p.waitForFunction(() => /✖/.test(document.querySelector('#upLog').textContent), null, { timeout: 60000 });
  ok('wrong Excel password -> clear message', (await p.textContent('#upLog')).includes('Wrong Excel password'));
  await p.fill('#upPass', PW); const t0 = Date.now(); await p.click('#upRead');
  await p.waitForSelector('#upPublish', { timeout: 120000 });
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  await p.screenshot({ path: SHOTS + '/t-update-preview.png' });
  // mocked GitHub API (no real network): first GET 404, PUT 201; then GET 200 with sha
  const calls = []; let stored = null;
  await ctx.route('https://api.github.com/**', async route => {
    const req = route.request(); calls.push(req.method() + ' ' + req.url() + ' auth=' + (req.headers()['authorization'] || '').slice(0, 14));
    if (req.method() === 'GET') return route.fulfill({ status: stored ? 200 : 404, contentType: 'application/json', body: JSON.stringify(stored ? { sha: 'abc123' } : { message: 'Not Found' }) });
    const body = JSON.parse(req.postData()); stored = body;
    return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ commit: { html_url: 'https://github.com/x/y/commit/1' } }) });
  });
  await p.evaluate(() => document.getElementById('ghSettings').open = true);
  await p.fill('#ghOwner', 'demo-owner'); await p.fill('#ghRepo', 'demo-repo');
  await p.fill('#upToken', 'github_pat_TESTTOKEN123');
  await p.click('#upPublish');
  await p.waitForFunction(() => /Published!|✖/.test(document.querySelector('#upLog').textContent), null, { timeout: 30000 });
  const logTxt = await p.textContent('#upLog');
  ok('publish flow (mocked GitHub) succeeds', logTxt.includes('Published!'), logTxt.split('\n').slice(-1)[0]);
  const published = stored ? JSON.parse(Buffer.from(stored.content, 'base64').toString('utf8')) : null;
  const strip = j => { const c = JSON.parse(JSON.stringify(j)); delete c.meta.generatedAt; delete c.meta.sourceFile; return JSON.stringify(c); };
  ok('browser build == Node build (0 differences, every field)', published && strip(published) === strip(ref), 'in-browser read took ' + secs + ' s');
  const ls = await p.evaluate(() => localStorage.getItem('te_gh_token_v1'));
  ok('token stored encrypted (not plain text)', ls && !ls.includes('TESTTOKEN') && /"c":/.test(ls));
  ok('password + token inputs cleared', (await p.evaluate(() => { const a = document.querySelector('#upPass'); return !a || a.value === ''; })));
  // second update reuses saved token with the Excel password
  await p.click('#detailSheet [data-back], .modal [data-close]').catch(() => {});
  await p.evaluate(() => document.querySelectorAll('.modal').forEach(m => m.remove()));
  await p.click('#updateBtn'); await p.setInputFiles('#upFile', XLSX_FILE); await p.fill('#upPass', PW); await p.click('#upRead');
  await p.waitForSelector('#upPublish', { timeout: 120000 });
  ok('second time: token not asked again', !(await p.$('#upToken')));
  await p.click('#upPublish');
  await p.waitForFunction(() => /Published!|✖/.test(document.querySelector('#upLog').textContent), null, { timeout: 30000 });
  ok('second publish sends existing sha + saved token', stored && stored.sha === 'abc123' && calls.filter(c => c.includes('auth=Bearer github_')).length === calls.length, calls.length + ' API calls');
  await p.evaluate(() => document.querySelectorAll('.modal').forEach(m => m.remove()));
  // dark mode screenshot
  await p.click('#themeBtn'); await hash(p, '#/agent/20309861', 1700);
  await p.screenshot({ path: SHOTS + '/t-dark-agent.png' });
  ok('dark theme applied', (await p.getAttribute('html', 'data-theme')) === 'dark');
  await p.click('#themeBtn');
  await p.click('#logoutBtn'); await p.waitForTimeout(300);
  ok('logout returns to login', await p.isVisible('#login'));

  // ---------- agent login (Genex ID), phone ----------
  const mctx = await b.newContext({ ...devices['Pixel 5'] });
  const m = await mctx.newPage(); watch(m, errs);
  await login(m, 'genex.nusrat9', '1234');
  await m.waitForSelector('#enterBtn'); await m.waitForTimeout(1500);
  ok('agent welcome shows own name + photo ring', (await m.textContent('#welcome')).includes('Nusrat Alam') && await m.isVisible('.welcome-photo .ring'));
  ok('agent welcome shows the agent\'s real photo (photos/20309568.jpg)', await m.$eval('.welcome-photo img', i => i.complete && i.naturalWidth > 0 && /20309568\.jpg/.test(i.src)));
  await m.screenshot({ path: SHOTS + '/t-m-welcome-agent.png' });
  await m.click('#enterBtn'); await m.waitForTimeout(800);
  ok('agent lands on own My Performance', (await m.evaluate(() => location.hash)) === '#/agent/20309568');
  ok('agent menu has no Dashboard', !(await m.$('#bottomnav [data-p="dashboard"]')) && (await m.$$('#bottomnav .navbtn')).length === 3);
  ok('agent cannot see Update Data', !(await m.isVisible('#updateBtn')));
  await hash(m, '#/dashboard', 1800);
  ok('agent blocked from team dashboard', (await m.evaluate(() => location.hash)) === '#/agent/20309568');
  await hash(m, '#/agent/20309861', 1800);
  ok('agent blocked from other agents', (await m.evaluate(() => location.hash)).startsWith('#/agent/20309568'));
  await m.screenshot({ path: SHOTS + '/t-m-agent.png', fullPage: true });
  await hash(m, '#/daywise/cfs', 1800);
  ok('agent day-wise shows only own row', (await m.$$eval('#mx tbody tr', r => r.length)) === 1);
  // phone overflow checks on every page/detail
  const pages = ['#/agent/20309568', '#/agent/20309568/adherence', '#/agent/20309568/aht', '#/agent/20309568/csat', '#/daywise/cfs', '#/daywise/aht', '#/weekly'];
  let over = [];
  for (const h of pages) { await hash(m, h, 1800); const w = await m.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]); if (w[0] > w[1]) over.push(h + ' ' + w); }
  ok('no horizontal page overflow on phone (agent pages)', over.length === 0, over.join(', '));
  await m.goBack(); await m.waitForTimeout(1900);
  ok('phone back button navigates within the app', (await m.evaluate(() => location.hash)) === '#/daywise/aht');
  // agent without Genex ID logs in with Employee ID
  const noG = ref.agents.find(a => !a.genex && a.hasData);
  await m.click('#logoutBtn'); await m.fill('#loginUser', noG.eid); await m.fill('#loginPass', '1234'); await m.click('#loginForm button[type=submit]');
  await m.waitForSelector('#enterBtn'); await m.waitForTimeout(1600);
  ok('agent without Genex ID can log in with EID (' + noG.name + ')', (await m.textContent('#welcome')).includes(noG.name));
  await m.click('#enterBtn'); await m.waitForTimeout(600);
  await m.click('#logoutBtn');
  // agent with a personal password: common password must fail, own password must work (Genex ID and EID)
  await m.fill('#loginUser', 'genex.nahidaaa'); await m.fill('#loginPass', '1234'); await m.click('#loginForm button[type=submit]'); await m.waitForTimeout(150);
  ok('20309665 cannot log in with common password 1234', await m.isVisible('#login') && (await m.textContent('#loginError')).includes('Wrong'));
  await m.fill('#loginUser', '20309665'); await m.fill('#loginPass', '1234'); await m.click('#loginForm button[type=submit]'); await m.waitForTimeout(150);
  ok('20309665 cannot log in with 1234 via Employee ID either', await m.isVisible('#login'));
  for (const u of ['genex.nahidaaa', '20309665']) {
    await m.fill('#loginUser', u); await m.fill('#loginPass', 'N@hida'); await m.click('#loginForm button[type=submit]');
    await m.waitForSelector('#enterBtn'); await m.waitForTimeout(1600);
    ok('20309665 logs in with own password N@hida as ' + u, (await m.textContent('#welcome')).includes('Nahida Akter'));
    if (u === '20309665') await m.screenshot({ path: SHOTS + '/t-m-welcome-nahida.png' });
    await m.click('#enterBtn'); await m.waitForTimeout(600); await m.click('#logoutBtn');
  }
  await m.fill('#loginUser', 'genex.nusrat9'); await m.fill('#loginPass', 'N@hida'); await m.click('#loginForm button[type=submit]'); await m.waitForTimeout(150);
  ok('other agents cannot use N@hida', await m.isVisible('#login'));
  // a saved session from a removed admin account is logged out
  await m.evaluate(() => localStorage.setItem('te_session', JSON.stringify({ role: 'admin', user: 'Team Sparrow' })));
  await m.reload(); await m.waitForTimeout(1800);
  ok('old saved admin session (Team Sparrow) is logged out', await m.isVisible('#login'));

  // admin on phone: overflow on team pages
  await login(m, 'team mirafresco', '0000'); await m.waitForSelector('#enterBtn');
  ok('admin user name is not case-sensitive', true);
  await m.click('#enterBtn'); await m.waitForTimeout(800);
  over = [];
  for (const h of ['#/dashboard', '#/dashboard/ce', '#/dashboard/adherence', '#/agent/20309861', '#/agent/20309861/lhc', '#/agent/20309861/final', '#/weekly']) { await hash(m, h, 1800); const w = await m.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]); if (w[0] > w[1]) over.push(h + ' ' + w); }
  ok('no horizontal page overflow on phone (admin pages)', over.length === 0, over.join(', '));
  await hash(m, '#/dashboard', 1800); await m.screenshot({ path: SHOTS + '/t-m-dashboard.png', fullPage: true });
  await hash(m, '#/agent/20309861/adherence', 1800); await m.screenshot({ path: SHOTS + '/t-m-adherence.png' });
  // small phone 360px
  const sctx = await b.newContext({ viewport: { width: 360, height: 740 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  const sp = await sctx.newPage(); watch(sp, errs);
  await login(sp, 'Team Mirafresco', '0000'); await sp.waitForSelector('#enterBtn'); await sp.click('#enterBtn'); await sp.waitForTimeout(800);
  over = [];
  for (const h of ['#/dashboard', '#/agent/20309568', '#/daywise/cfs', '#/weekly']) { await hash(sp, h, 1800); const w = await sp.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]); if (w[0] > w[1]) over.push(h + ' ' + w); }
  ok('no horizontal overflow at 360px', over.length === 0, over.join(', '));
  // reduced motion: page change without animation
  const rctx = await b.newContext({ viewport: { width: 1200, height: 800 }, reducedMotion: 'reduce' });
  const rp = await rctx.newPage(); watch(rp, errs);
  await login(rp, 'Team Mirafresco', '0000'); await rp.waitForSelector('#enterBtn'); await rp.click('#enterBtn'); await rp.waitForTimeout(300);
  await rp.evaluate(() => location.hash = '#/weekly'); await rp.waitForTimeout(150);
  ok('reduced motion: page changes instantly, no overlay', (await rp.$$('#view .tbl')).length === 3 && !(await rp.evaluate(() => document.getElementById('fx').classList.contains('on'))));

  ok('zero JavaScript errors across all runs', errs.length === 0, errs.slice(0, 5).join(' | '));
  console.log(results.join('\n'));
  console.log('\n' + (results.length - fails) + ' passed, ' + fails + ' failed');
  await b.close();
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error('TEST CRASH', e); process.exit(2); });
