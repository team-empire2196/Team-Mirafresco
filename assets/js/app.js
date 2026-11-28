/*
 * app.js - Team Performance Dashboard (static site, GitHub Pages).
 * Reads data/dashboard.json (built from the Excel by the in-browser updater or scripts/build-data.js).
 * Hash routing (#/dashboard, #/agent/<eid>/<kpi>, #/daywise/cfs, #/weekly) so the Android back button works.
 */
(function () {
  'use strict';
  var C = window.APP_CONFIG || {};
  var S = { data: null, user: null, route: null, pageKey: null, local: false, photoMiss: {}, detailFromParent: false };
  var $ = function (sel, root) { return (root || document).querySelector(sel); };

  // ---------- helpers ----------
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function trimZ(s) { return s.replace(/\.00(?=%|s|$)/, '').replace(/(\.\d)0(?=%|s|$)/, '$1'); }
  function pct(v, d) { return isNum(v) ? trimZ((v * 100).toFixed(d == null ? 2 : d)) + '%' : '—'; }
  function sec(v, d) { return isNum(v) ? (v).toFixed(d == null ? 1 : d) + 's' : '—'; }
  function dur(s) {
    if (!isNum(s)) return '—';
    var neg = s < 0; s = Math.abs(Math.round(s));
    var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
    return (neg ? '−' : '') + h + ':' + (m < 10 ? '0' : '') + m + ':' + (x < 10 ? '0' : '') + x;
  }
  function fmtVal(fmt, v) { if (!isNum(v)) return '—'; if (fmt === 'pct') return pct(v); if (fmt === 'sec') return sec(v); if (fmt === 'int') return String(Math.round(v * 100) / 100); return String(v); }
  function score2(v) { return isNum(v) ? (Math.round(v * 100) / 100).toFixed(2) : '—'; }
  function signPct(v) { return isNum(v) ? (v > 0 ? '+' : (v < 0 ? '−' : '±')) + trimZ(Math.abs(v * 100).toFixed(2)) + '%' : '—'; }
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  function dParts(iso) { var d = new Date(iso + 'T00:00:00Z'); return { d: d.getUTCDate(), m: d.getUTCMonth(), y: d.getUTCFullYear(), w: d.getUTCDay() }; }
  function dLabel(iso, withYear) { if (!iso) return '—'; var p = dParts(iso); return (p.d < 10 ? '0' : '') + p.d + ' ' + MON[p.m] + (withYear ? ' ' + p.y : ''); }
  function dow(iso) { return DOW[dParts(iso).w]; }
  function stamp(iso) { if (!iso) return '—'; var d = new Date(iso); return d.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }); }
  function toast(msg) { var t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(function () { t.classList.remove('show'); }, 2600); }
  function store(k, v) { try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { return null; } }

  var ICON = { ce: '🎯', empathy: '💗', fcr: '✅', escalation: '📣', sd: '🛎️', adherence: '🕒', lhc: '⏱️', aht: '⚡', csat: '😊', 'break': '☕', dkb: '📚', quiz: '🧠', final: '🏆' };
  var STATUS_TXT = { good: 'On target', warn: 'Partial', bad: 'Missed', nodata: 'No data' };
  function statusText(k) {
    if (!k) return 'No data';
    if (k.role === 'multiplier') return k.status === 'good' ? 'Bonus ' + signPct(k.score) : (k.status === 'bad' ? 'Penalty ' + signPct(k.score) : (k.status === 'warn' ? 'No bonus' : 'No data'));
    if (k.role === 'base' && k.status === 'good') return 'Full marks';
    return STATUS_TXT[k.status] || 'No data';
  }
  function pill(status, text) { var c = status === 'nodata' ? '' : status; return '<span class="pill ' + c + '">' + esc(text || STATUS_TXT[status] || status) + '</span>'; }

  // ---------- data ----------
  function D() { return S.data; }
  function param(key) { return D().params.filter(function (p) { return p.key === key; })[0]; }
  function agent(eid) { return D().agents.filter(function (a) { return a.eid === String(eid); })[0]; }
  function agentsWithData() { return D().agents.filter(function (a) { return a.hasData; }); }
  function genexOf(a) { return a.genex || (C.extraGenexIds || {})[a.eid] || null; }
  function initials(name) {
    var w = String(name || '?').replace(/[^A-Za-z\s]/g, ' ').split(/\s+/).filter(function (x) { return x && !/^(md|mst|mohammad|mohammed|muhammad)$/i.test(x); });
    return ((w[0] || '?')[0] + ((w[1] || '')[0] || '')).toUpperCase();
  }
  function avatar(a, cls) {
    var ini = esc(initials(a.name));
    if (S.photoList && S.photoList[a.eid]) { var f = S.photoList[a.eid]; return '<div class="avatar ' + (cls || 'av-44') + '" data-ini="' + ini + '">' + (f ? '<img src="photos/' + esc(f) + '" alt="" loading="lazy" data-eid="' + esc(a.eid) + '" data-try="99" onerror="App.photoErr(this)">' : ini) + '</div>'; }
    if (S.photoMiss[a.eid]) return '<div class="avatar ' + (cls || 'av-44') + '">' + ini + '</div>';
    return '<div class="avatar ' + (cls || 'av-44') + '" data-ini="' + ini + '"><img src="photos/' + esc(a.eid) + '.jpg" alt="" loading="lazy" data-eid="' + esc(a.eid) + '" data-try="0" onerror="App.photoErr(this)"></div>';
  }
  function photoErr(img) {
    var exts = ['jpg', 'jpeg', 'png'];
    var i = +img.getAttribute('data-try') + 1, eid = img.getAttribute('data-eid');
    if (i < exts.length && !S.photoMiss[eid]) { img.setAttribute('data-try', i); img.src = 'photos/' + eid + '.' + exts[i]; return; }
    S.photoMiss[eid] = true;
    var p = img.parentNode; if (p) { p.textContent = p.getAttribute('data-ini') || '?'; }
  }
  function rankOf(a) {
    var peers = agentsWithData().filter(function (x) { return x.type === a.type && isNum(x.final); }).sort(function (x, y) { return y.final - x.final; });
    var i = peers.indexOf(a); return i < 0 ? null : { rank: i + 1, of: peers.length };
  }
  function finalText(a) { if (!isNum(a.final)) return '—'; return a.type === 'ojt' ? pct(a.final, 1) : score2(a.final); }
  function sectionMeta(keys) {
    var m = D().meta, out = [];
    (keys || ['kpi']).forEach(function (k) {
      var s = m.sections[k];
      if (k === 'kpi' || k === 'attendance') out.push('<span class="chip">📅 Data up to ' + esc(dLabel(m.dataUpTo, true)) + '</span>');
      else if ((k === 'cfs' || k === 'aht') && s) out.push('<span class="chip">📅 ' + k.toUpperCase() + ' data up to ' + esc(dLabel(s.upTo, true)) + '</span>');
      else if (s && s.title) out.push('<span class="chip' + (s.monthMismatch ? ' warn' : '') + '">' + (s.monthMismatch ? '⚠ ' : '📄 ') + esc(s.title) + '</span>');
    });
    out.push('<span class="chip">🔄 Last updated ' + esc(stamp(m.generatedAt)) + '</span>');
    if (S.local) out.push('<span class="chip warn">Preview on this device only — not published</span>');
    var seen = {}; out = out.filter(function (x) { if (seen[x]) return false; seen[x] = 1; return true; });
    return '<div class="meta-line">' + out.join('') + '</div>';
  }

  // ---------- table component (search, sort, CSV) ----------
  function csvCell(v) { v = v == null ? '' : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }
  function downloadCSV(name, rows) {
    var csv = '﻿' + rows.map(function (r) { return r.map(csvCell).join(','); }).join('\r\n');
    var url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    var a = document.createElement('a'); a.href = url; a.download = name.replace(/[^\w\-]+/g, '_') + '.csv'; document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 500);
  }
  function makeTable(host, o) {
    var state = { q: '', sort: o.sort || null, dir: o.dir || 1 };
    host.innerHTML = '<div class="tbl-tools">' + (o.search === false ? '' : '<input class="input" type="search" placeholder="Search…" aria-label="Search table">') +
      '<span class="tiny muted cnt"></span><button class="btn btn-ghost btn-sm csv" type="button">⬇ Export CSV</button></div><div class="tbl-wrap' + (o.tall ? ' tall' : '') + '"></div>';
    var wrap = $('.tbl-wrap', host), cnt = $('.cnt', host), inp = $('input', host);
    function txt(c, r) { return c.text ? c.text(r) : (r[c.key] == null ? '' : r[c.key]); }
    function sv(c, r) { var v = c.sort ? c.sort(r) : txt(c, r); return v; }
    function rows() {
      var q = state.q.toLowerCase().trim();
      var list = o.rows.filter(function (r) { return !q || o.columns.some(function (c) { return String(txt(c, r)).toLowerCase().indexOf(q) >= 0; }); });
      if (state.sort) {
        var c = o.columns.filter(function (x) { return x.key === state.sort; })[0];
        if (c) list = list.slice().sort(function (a, b) {
          var x = sv(c, a), y = sv(c, b);
          var nx = x === null || x === '' || x === undefined || (typeof x === 'number' && !isFinite(x)), ny = y === null || y === '' || y === undefined || (typeof y === 'number' && !isFinite(y));
          if (nx && ny) return 0; if (nx) return 1; if (ny) return -1;
          return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y))) * state.dir;
        });
      }
      return list;
    }
    function render() {
      var list = rows();
      var h = '<table class="tbl"><thead><tr>' + o.columns.map(function (c) {
        var s = state.sort === c.key;
        return '<th class="' + (c.num ? 'num ' : '') + (c.sticky ? 'sticky-col ' : '') + (c.nosort ? 'nosort ' : '') + (s ? 'sorted' : '') + '" data-k="' + esc(c.key) + '">' + esc(c.label) + (c.nosort ? '' : '<span class="arr">' + (s ? (state.dir > 0 ? '▲' : '▼') : '↕') + '</span>') + '</th>';
      }).join('') + '</tr></thead><tbody>';
      if (!list.length) h += '<tr><td colspan="' + o.columns.length + '" class="empty">No matching rows</td></tr>';
      list.forEach(function (r, i) {
        var cls = (o.rowClass ? o.rowClass(r) : '') + (o.onRow ? ' row-link' : '');
        h += '<tr class="' + cls + '" data-i="' + o.rows.indexOf(r) + '"' + (o.onRow ? ' tabindex="0"' : '') + '>' + o.columns.map(function (c) {
          return '<td class="' + (c.num ? 'num ' : '') + (c.sticky ? 'sticky-col ' : '') + (c.cls ? c.cls(r) : '') + '">' + (c.html ? c.html(r) : esc(txt(c, r))) + '</td>';
        }).join('') + '</tr>';
      });
      h += '</tbody>' + (o.footer ? '<tfoot><tr>' + o.footer.map(function (f, i) { return '<td class="' + (o.columns[i] && o.columns[i].num ? 'num ' : '') + (o.columns[i] && o.columns[i].sticky ? 'sticky-col' : '') + '">' + f + '</td>'; }).join('') + '</tr></tfoot>' : '') + '</table>';
      wrap.innerHTML = h;
      cnt.textContent = list.length + ' row' + (list.length === 1 ? '' : 's');
    }
    wrap.addEventListener('click', function (e) {
      var th = e.target.closest('th[data-k]');
      if (th && !th.classList.contains('nosort')) { var k = th.getAttribute('data-k'); if (state.sort === k) state.dir = -state.dir; else { state.sort = k; state.dir = 1; } render(); return; }
      var tr = e.target.closest('tr[data-i]'); if (tr && o.onRow) o.onRow(o.rows[+tr.getAttribute('data-i')]);
    });
    wrap.addEventListener('keydown', function (e) { if (e.key === 'Enter') { var tr = e.target.closest('tr[data-i]'); if (tr && o.onRow) o.onRow(o.rows[+tr.getAttribute('data-i')]); } });
    if (inp) inp.addEventListener('input', function () { state.q = inp.value; render(); });
    $('.csv', host).onclick = function () {
      var list = rows(); var out = [o.columns.map(function (c) { return c.label; })];
      list.forEach(function (r) { out.push(o.columns.map(function (c) { return c.csv ? c.csv(r) : txt(c, r); })); });
      downloadCSV(o.csvName || 'table', out);
    };
    render();
    return { render: render };
  }

  // ---------- boot ----------
  function applyBrand() {
    var c = C.colors || {}, r = document.documentElement.style;
    ['magenta', 'purple', 'violet', 'sky', 'gold'].forEach(function (k) { if (c[k]) r.setProperty('--' + k, c[k]); });
    document.querySelectorAll('[data-team-name]').forEach(function (el) { el.textContent = C.teamName || 'Team'; });
    document.title = (C.teamName || 'Team') + ' · Performance Dashboard';
    document.querySelectorAll('img.splash-logo, img.login-logo, img.fx-logo').forEach(function (i) { if (C.logo) i.src = C.logo; });
    var tl = $('.top-logo'); if (tl && C.logoSmall) tl.src = C.logoSmall;
  }
  function setTheme(t) { document.documentElement.setAttribute('data-theme', t); store('te_theme', t); var m = $('meta[name="theme-color"]'); if (m) m.content = t === 'dark' ? '#0c0920' : '#7c3aed'; }

  async function loadData() {
    var r = await fetch('data/dashboard.json?v=' + Date.now(), { cache: 'no-store' });
    if (!r.ok) throw new Error('Could not load data/dashboard.json (' + r.status + ')');
    return r.json();
  }
  function hideSplash() { var s = $('#splash'); s.classList.add('done'); setTimeout(function () { s.hidden = true; }, 600); }

  async function boot() {
    applyBrand();
    setTheme(store('te_theme') || 'light');
    var t0 = Date.now();
    try { var pl = await fetch('photos/list.json?v=' + Date.now(), { cache: 'no-store' }); if (pl.ok) { var arr = await pl.json(); S.photoList = {}; (arr || []).forEach(function (f) { S.photoList[String(f).replace(/\.[^.]+$/, '')] = f; }); } } catch (e) { S.photoList = null; }
    try { S.data = await loadData(); }
    catch (e) {
      hideSplash();
      document.body.insertAdjacentHTML('beforeend', '<div class="screen"><div class="login-card glass"><h2>Data not available</h2><p class="muted">' + esc(e.message) + '</p><p class="small">If you just uploaded the site, wait 1–2 minutes and press Ctrl+F5.</p></div></div>');
      return;
    }
    var wait = Math.max(0, (FX.reduce ? 200 : 1300) - (Date.now() - t0));
    setTimeout(function () {
      hideSplash();
      var sess = null; try { sess = JSON.parse(store('te_session') || sessionStorage.getItem('te_session') || 'null'); } catch (e) {}
      if (sess && validSession(sess)) { S.user = sess; startApp(false); }
      else showLogin();
    }, wait);
  }
  // A session stays valid only while its account and password are unchanged in config.js
  function fp(str) { var h = 5381; str = String(str); for (var i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0; return (h >>> 0).toString(36); }
  function agentPass(eid) { var own = (C.agentPasswords || {})[eid]; return String(own != null ? own : C.agentPassword); }
  function validSession(s) {
    if (s.role === 'admin') { var ad = (C.admins || []).filter(function (x) { return x.user === s.user; })[0]; return !!ad && s.k === fp(ad.pass); }
    return s.role === 'agent' && !!agent(s.eid) && s.k === fp(agentPass(s.eid));
  }

  // ---------- login ----------
  function showLogin() {
    $('#app').hidden = true; $('#welcome').hidden = true; $('#login').hidden = false;
    var f = $('#loginForm');
    $('#pwEye').onclick = function () { var p = $('#loginPass'); p.type = p.type === 'password' ? 'text' : 'password'; };
    f.onsubmit = function (e) {
      e.preventDefault();
      var u = $('#loginUser').value.trim(), p = $('#loginPass').value, err = $('#loginError');
      var who = authenticate(u, p);
      if (!who) { err.textContent = 'Wrong User ID or password. Agents: use your Genex ID and the team password.'; $('.login-card').animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-8px)' }, { transform: 'translateX(8px)' }, { transform: 'translateX(0)' }], { duration: 300 }); return; }
      err.textContent = '';
      S.user = who;
      var str = JSON.stringify(who);
      if ($('#rememberMe').checked) store('te_session', str); else { store('te_session', null); try { sessionStorage.setItem('te_session', str); } catch (x) {} }
      $('#loginPass').value = '';
      showWelcome();
    };
  }
  function authenticate(u, p) {
    var ul = u.toLowerCase();
    var adm = (C.admins || []).filter(function (a) { return a.user.toLowerCase() === ul && a.pass === p; })[0];
    if (adm) return { role: 'admin', user: adm.user, k: fp(adm.pass) };
    var bare = ul.replace(/^genex\./, '');
    var a = D().agents.filter(function (x) {
      var g = (genexOf(x) || '').toLowerCase();
      return (g && (g === ul || g.replace(/^genex\./, '') === bare)) || (C.allowEmployeeIdLogin !== false && x.eid === u);
    })[0];
    if (!a || p !== agentPass(a.eid)) return null;   // agents with their own password cannot use the common one
    return { role: 'agent', eid: a.eid, user: genexOf(a) || a.eid, k: fp(agentPass(a.eid)) };
  }

  // ---------- welcome ----------
  var QUOTES = [
    ['Excellence is not an act, it is a habit.', 'শ্রেষ্ঠত্ব একদিনের কাজ নয়, এটি প্রতিদিনের অভ্যাস।'],
    ['Small improvements every day lead to big results.', 'প্রতিদিনের ছোট উন্নতিই বড় সাফল্য আনে।'],
    ['Every call is a chance to make someone\'s day better.', 'প্রতিটি কল কারও দিন সুন্দর করার একটি সুযোগ।'],
    ['Together we excel.', 'একসাথে আমরা সেরা।']
  ];
  function greeting() {
    var h = new Date().getHours();
    if (h < 5) return ['Good night', 'শুভ রাত্রি']; if (h < 12) return ['Good morning', 'শুভ সকাল'];
    if (h < 17) return ['Good afternoon', 'শুভ অপরাহ্ন']; if (h < 21) return ['Good evening', 'শুভ সন্ধ্যা']; return ['Good night', 'শুভ রাত্রি'];
  }
  function tlPhoto() { return C.teamLeaderPhoto === undefined ? 'photos/team-leader.jpg' : C.teamLeaderPhoto; }
  function tlErr() {   // no team leader photo uploaded: show the team logo instead
    var w = document.getElementById('tlWelcome'); if (w) w.outerHTML = '<img class="welcome-logo" src="' + esc(C.logo) + '" alt="">';
    document.querySelectorAll('.tl-av').forEach(function (x) { x.textContent = initials(D().meta.tl || 'TL'); });
  }
  function showWelcome() {
    $('#login').hidden = true;
    var w = $('#welcome'), g = greeting(), q = QUOTES[Math.floor(Math.random() * QUOTES.length)];
    var html = '<div class="welcome-card glass">';
    var stats;
    if (S.user.role === 'agent') {
      var a = agent(S.user.eid), rk = rankOf(a);
      html += '<div class="welcome-photo"><div class="glow"></div><div class="ring"></div>' + avatar(a, '') + '</div>';
      html += '<p class="welcome-hello">' + esc(g[0]) + ',</p><p class="welcome-bn">' + esc(g[1]) + '</p>';
      html += '<h1 class="welcome-name"><span id="wName"></span></h1><p class="small muted" style="margin:2px 0 0">' + esc(genexOf(a) || '') + ' · EID ' + esc(a.eid) + ' · ' + esc(D().meta.monthLabel) + '</p>';
      stats = [[finalText(a), a.type === 'ojt' ? 'Final %' : 'Final score'], [a.grade || '—', 'Grade'], [rk ? '#' + rk.rank + ' / ' + rk.of : '—', 'Rank']];
    } else {
      var ad = agentsWithData();
      html += tlPhoto() ? '<div class="welcome-photo" id="tlWelcome"><div class="glow"></div><div class="ring"></div><div class="avatar"><img src="' + esc(tlPhoto()) + '" alt="" onerror="App.tlErr()"></div></div>' + (D().meta.tl ? '<p class="tl-cap"><span class="chip accent">Team Leader · ' + esc(D().meta.tl) + '</span></p>' : '')
        : '<img class="welcome-logo" src="' + esc(C.logo) + '" alt="">';
      html += '<p class="welcome-hello">' + esc(g[0]) + ', ' + esc(S.user.user) + '</p><p class="welcome-bn">' + esc(g[1]) + '</p>';
      html += '<h1 class="welcome-name"><span id="wName"></span></h1><p class="small muted" style="margin:2px 0 0">' + esc(D().meta.monthLabel) + ' · data up to ' + esc(dLabel(D().meta.dataUpTo, true)) + '</p>';
      stats = [[D().agents.length, 'Agents'], [ad.filter(function (x) { return /^qualified/i.test(x.eligibility || ''); }).length, 'Qualified'], [ad.filter(function (x) { return /^A/.test(x.grade || ''); }).length, 'Grade A/A+']];
    }
    html += '<div class="welcome-stats">' + stats.map(function (s) { return '<div class="wstat"><b>' + esc(s[0]) + '</b><span>' + esc(s[1]) + '</span></div>'; }).join('') + '</div>';
    html += '<p class="small" style="margin:0 0 2px"><i>“' + esc(q[0]) + '”</i></p><p class="welcome-bn" style="margin-bottom:16px">' + esc(q[1]) + '</p>';
    html += '<button class="btn btn-primary btn-block" id="enterBtn">Enter dashboard →</button></div>';
    w.innerHTML = html; w.hidden = false;
    var name = S.user.role === 'agent' ? 'Welcome, ' + agent(S.user.eid).name : 'Welcome to ' + (C.teamName || 'the team');
    FX.typeText($('#wName'), name, 40);
    $('#enterBtn').onclick = function () { startApp(true); };
  }

  // ---------- shell ----------
  function navItems() {
    var me = S.user.role === 'agent' ? S.user.eid : null;
    var items = [];
    if (!me) items.push({ h: '#/dashboard', p: 'dashboard', ico: '📊', t: 'Dashboard' });
    items.push({ h: me ? '#/agent/' + me : '#/agent', p: 'agent', ico: '👤', t: 'My Performance' });
    items.push({ h: '#/daywise/cfs', p: 'daywise', ico: '📅', t: 'Day Wise AHT & CFS' });
    items.push({ h: '#/weekly', p: 'weekly', ico: '📈', t: 'Overall & Weekly' });
    return items;
  }
  function renderNav() {
    var items = navItems();
    var mk = function (side) { return items.map(function (i) { return '<a class="navbtn" href="' + i.h + '" data-p="' + i.p + '"><span class="ico">' + i.ico + '</span><span>' + esc(side ? i.t : i.t.replace('Day Wise AHT & CFS', 'Day Wise').replace('Overall & Weekly', 'Weekly').replace('My Performance', 'My Perf.')) + '</span></a>'; }).join(''); };
    $('#sidenav').innerHTML = mk(true) + '<div class="side-foot">Signed in as <b>' + esc(S.user.user) + '</b><br>' + esc(S.user.role === 'admin' ? 'Admin' : 'Agent') + '</div>';
    $('#bottomnav').innerHTML = mk(false);
  }
  function startApp(fromWelcome) {
    $('#login').hidden = true; $('#welcome').hidden = true; $('#app').hidden = false;
    $('#topMonth').textContent = (D().meta.monthLabel || '') + ' · up to ' + dLabel(D().meta.dataUpTo);
    $('#updateBtn').hidden = S.user.role !== 'admin';
    renderNav();
    $('#logoutBtn').onclick = logout;
    $('#themeBtn').onclick = function () { setTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark'); };
    $('#updateBtn').onclick = function () { window.Updater.open(); };
    window.addEventListener('hashchange', onRoute);
    var h = location.hash;
    if (!h || h === '#' || h === '#/') location.replace(defaultHash());
    S.pageKey = null;
    onRoute(true);
  }
  function defaultHash() { return S.user.role === 'agent' ? '#/agent/' + S.user.eid : '#/dashboard'; }
  function logout() {
    store('te_session', null); try { sessionStorage.removeItem('te_session'); } catch (e) {}
    S.user = null; window.removeEventListener('hashchange', onRoute);
    $('#modalRoot').innerHTML = ''; $('#view').innerHTML = '';
    history.replaceState(null, '', location.pathname + location.search);
    showLogin();
  }

  // ---------- router ----------
  function parseHash() {
    var parts = (location.hash || '').replace(/^#\/?/, '').split('/').filter(Boolean);
    return { page: parts[0] || '', a: parts[1] || '', b: parts[2] || '' };
  }
  function guard(r) {
    if (S.user.role === 'agent') {
      if (r.page === 'dashboard' || r.page === '' ) return { page: 'agent', a: S.user.eid, b: '' };
      if (r.page === 'agent' && r.a !== S.user.eid) return { page: 'agent', a: S.user.eid, b: r.b };
    }
    if (['dashboard', 'agent', 'daywise', 'weekly'].indexOf(r.page) < 0) return S.user.role === 'agent' ? { page: 'agent', a: S.user.eid, b: '' } : { page: 'dashboard', a: '', b: '' };
    return r;
  }
  function onRoute(first) {
    if (!S.user) return;
    var r0 = parseHash(), r = guard(r0);
    if (r.page !== r0.page || r.a !== r0.a) { location.replace('#/' + [r.page, r.a, r.b].filter(Boolean).join('/')); return; }
    var key = r.page + '|' + (r.page === 'agent' || r.page === 'daywise' ? r.a : '');
    var prev = S.route; S.route = r;
    if (key !== S.pageKey) {
      var swap = function () { closeSheet(true); renderPage(r); S.pageKey = key; openDetailFor(r); setActiveNav(r.page); window.scrollTo(0, 0); $('#view').focus({ preventScroll: true }); };
      var tabOnly = prev && prev.page === r.page && r.page === 'daywise';
      if (first === true || tabOnly) swap(); else FX.pageChange(swap);
    } else openDetailFor(r);
  }
  function setActiveNav(p) { document.querySelectorAll('.navbtn').forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-p') === p); }); }
  function go(h) { if (location.hash === h) onRoute(); else location.hash = h; }
  function openChild(h) { S.detailFromParent = true; location.hash = h; }

  function renderPage(r) {
    var v = $('#view');
    if (r.page === 'dashboard') return renderDashboard(v);
    if (r.page === 'agent') return renderAgent(v, r.a);
    if (r.page === 'daywise') return renderDaywise(v, r.a || 'cfs');
    if (r.page === 'weekly') return renderWeekly(v);
  }
  function openDetailFor(r) {
    if (r.page === 'agent' && r.a && r.b) return openAgentDetail(agent(r.a), r.b);
    if (r.page === 'dashboard' && r.a) return openTeamDetail(r.a);
    closeSheet(true);
  }

  // ---------- sheet (detail view) ----------
  function openSheet(title, bodyHtml, parentHash) {
    closeSheet(true);
    var m = document.createElement('div');
    m.className = 'modal'; m.id = 'detailSheet'; m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true');
    m.innerHTML = '<div class="sheet"><div class="sheet-head"><button class="btn btn-ghost btn-sm back-btn" data-back>← Back</button><h2>' + title + '</h2><button class="icon-btn" data-back aria-label="Close">✕</button></div><div class="sheet-body">' + bodyHtml + '</div></div>';
    m.addEventListener('click', function (e) { if (e.target === m || e.target.closest('[data-back]')) back(parentHash); });
    m._esc = function (e) { if (e.key === 'Escape') back(parentHash); };
    document.addEventListener('keydown', m._esc);
    $('#modalRoot').appendChild(m);
    document.body.style.overflow = 'hidden';
    var b = $('[data-back]', m); if (b) b.focus({ preventScroll: true });
    return $('.sheet-body', m);
  }
  function back(parentHash) {
    if (S.detailFromParent) { S.detailFromParent = false; history.back(); }
    else location.replace(parentHash);
  }
  function closeSheet() {
    var m = $('#detailSheet'); if (m) { document.removeEventListener('keydown', m._esc); m.remove(); }
    document.body.style.overflow = '';
  }

  // ======================================================================
  // DASHBOARD (admin)
  // ======================================================================
  function teamParamStats(p) {
    var rows = D().agents.filter(function (a) { return a.hasData && a.kpi[p.key] && a.kpi[p.key].status !== 'nodata'; });
    var nums = rows.map(function (a) { return a.kpi[p.key].actual; }).filter(isNum);
    var avg = nums.length ? nums.reduce(function (s, x) { return s + x; }, 0) / nums.length : null;
    var met = rows.filter(function (a) { return a.kpi[p.key].status === 'good'; }).length;
    var targets = {};
    D().agents.forEach(function (a) { var k = a.kpi[p.key]; if (k && isNum(k.target)) (targets[a.type] = targets[a.type] || {})[k.target] = 1; });
    var tt = Object.keys(targets).map(function (t) { return { t: t, v: Object.keys(targets[t]).map(Number) }; });
    var tText;
    if (p.targetText) tText = p.targetText;
    else {
      var uniq = {}; tt.forEach(function (x) { x.v.forEach(function (v) { uniq[v] = 1; }); });
      var u = Object.keys(uniq).map(Number);
      var tf = function (v) { return p.fmt === 'sec' ? sec(v, 0) : fmtVal(p.fmt, v); };
      if (!u.length) tText = ruleTarget(p);
      else if (u.length === 1) tText = (p.lowerBetter ? '≤ ' : '≥ ') + tf(u[0]);
      else tText = tt.map(function (x) { return (x.t === 'ojt' ? 'OJT ' : 'Reg ') + x.v.map(tf).join('/'); }).join(' · ');
      if (p.key === 'sd' && u.length === 1) tText = u[0] + ' complaints';
    }
    var share = rows.length ? met / rows.length : 0;
    return { rows: rows, avg: avg, met: met, n: rows.length, share: share, targetText: tText, status: !rows.length ? 'nodata' : (share >= 0.8 ? 'good' : (share >= 0.5 ? 'warn' : 'bad')) };
  }

  // target = the condition that earns full points in the KPI sheet formula (used when there is no Target column)
  function ruleTarget(p, type) {
    var b = p.blocks[type || 'regular'] || p.blocks.regular || p.blocks.ojt;
    if (!b || !b.slab) return '—';
    var r = b.slab.filter(function (x) { return x.op && x.score === b.max; })[0];
    return r ? r.op.replace('>=', '≥ ').replace('<=', '≤ ').replace(/^([<>=])$/, '$1 ') + fmtVal(p.fmt, r.value) : '—';
  }
  function renderDashboard(v) {
    var d = D(), m = d.meta, all = d.agents, ad = agentsWithData();
    var reg = ad.filter(function (a) { return a.type === 'regular'; }), ojt = ad.filter(function (a) { return a.type === 'ojt'; });
    var mean = function (arr) { var n = arr.filter(isNum); return n.length ? n.reduce(function (s, x) { return s + x; }, 0) / n.length : null; };
    var qualified = ad.filter(function (a) { return /^qualified/i.test(a.eligibility || ''); }).length;
    var risk = ad.filter(function (a) { return a.grade === 'D' || /non/i.test(a.eligibility || ''); });
    var avgReg = mean(reg.map(function (a) { return a.final; })), avgOjt = mean(ojt.map(function (a) { return a.final; }));
    var regMax = reg[0] ? reg[0].scorable : null;
    var stats = d.params.map(function (p) { return { p: p, s: teamParamStats(p) }; });

    var h = '<div class="page-head"><div class="grow"><h1>Team Overview <span class="grad-text">· ' + esc(m.monthLabel) + '</span></h1>' + sectionMeta(['kpi']) + '</div>' +
      (m.tl ? '<div class="agent-switch tl-chip">' + (tlPhoto() ? '<span class="avatar av-36 tl-av"><img src="' + esc(tlPhoto()) + '" alt="" onerror="App.tlErr()"></span>' : '<span class="avatar av-36">' + esc(initials(m.tl)) + '</span>') + '<span class="lbl"><b>' + esc(m.tl) + '</b><span>Team Leader</span></span></div>' : '') +
      '<button class="agent-switch" id="dashPick"><span class="avatar av-36">👥</span><span class="lbl"><b>All Agents (Team)</b><span>Tap to open one agent</span></span><span class="muted">▾</span></button></div>';
    if (m.warnings.length) h += '<details class="notes"><summary>⚠ ' + m.warnings.length + ' data note(s) from this Excel — tap to read</summary><ul>' + m.warnings.map(function (w) { return '<li>' + esc(w) + '</li>'; }).join('') + '</ul></details>';

    h += '<div class="section"><div class="section-title"><h2>Team Performance Summary</h2></div><div class="grid g-tiles stagger">' +
      tile('Agents', all.length, 0, '', reg.length + ' regular · ' + ojt.length + ' OJT' + (all.length - ad.length ? ' · ' + (all.length - ad.length) + ' no data' : '')) +
      tile('Avg Final Score (Regular)', avgReg, 2, '', regMax ? 'out of ' + regMax + ' (+bonus)' : '') +
      tile('Avg Final % (OJT)', isNum(avgOjt) ? avgOjt * 100 : null, 1, '%', 'Total ÷ Scoreable') +
      tile('Qualified', qualified, 0, '', 'of ' + ad.length + ' with data') +
      tile('Grade A / A+', ad.filter(function (a) { return /^A/.test(a.grade || ''); }).length, 0, '', 'top grade agents') +
      tile('Agents at risk', risk.length, 0, '', 'Grade D or Non-Qualified') +
      '</div></div>';

    h += '<div class="section"><div class="section-title"><h2>12 KPI Parameters</h2><span class="tiny muted">Team average · target · agents on target. Tap a card for the whole-team breakdown.</span></div><div class="grid g-kpi stagger">' +
      stats.map(function (x) {
        var p = x.p, s = x.s;
        return '<div class="card glass kpi hover s-' + s.status + '" tabindex="0" role="button" data-team="' + p.key + '">' +
          '<div class="kpi-top"><div class="kpi-name">' + esc(p.label) + '</div><div class="kpi-ico">' + ICON[p.key] + '</div></div>' +
          '<div class="kpi-val">' + (isNum(s.avg) ? countSpan(p.fmt, s.avg) : '—') + '</div>' +
          '<div class="kpi-row"><span>Team avg</span><span>Target ' + esc(s.targetText) + '</span></div>' +
          '<div class="bar ' + s.status + '"><i data-w="' + Math.round(s.share * 100) + '%"></i></div>' +
          '<div class="kpi-foot"><span class="tiny"><b>' + s.met + '/' + s.n + '</b> on target (' + Math.round(s.share * 100) + '%)</span>' + pill(s.status, s.status === 'good' ? 'Strong' : s.status === 'warn' ? 'Watch' : s.status === 'bad' ? 'Weak' : 'No data') + '</div></div>';
      }).join('') + '</div></div>';

    // grade distribution + leaderboard
    var grades = ['A+', 'A', 'B', 'C', 'D'], gc = {};
    ad.forEach(function (a) { gc[a.grade] = (gc[a.grade] || 0) + 1; });
    var gmax = Math.max.apply(null, grades.map(function (g) { return gc[g] || 0; }).concat([1]));
    h += '<div class="section grid g-2">';
    h += '<div class="card glass"><div class="section-title"><h2>Grade Distribution</h2><span class="tiny muted">' + ad.length + ' agents with scores</span></div>' +
      grades.map(function (g) { var n = gc[g] || 0; return '<div class="hbar"><span><span class="grade g-' + g + '" style="min-width:30px;height:24px;font-size:12px">' + g + '</span></span><div class="track"><i data-w="' + Math.round(n / gmax * 100) + '%"></i></div><span class="v">' + n + '</span></div>'; }).join('') +
      '<p class="tiny muted" style="margin:8px 0 0">Regular: A+ ≥ 3.5, A ≥ 2.99, B ≥ 2.48, C ≥ 1.97, else D. OJT: A ≥ 90%, B ≥ 70%, C ≥ 50%, else D (from the KPI sheet).</p></div>';
    h += '<div class="card glass"><div class="section-title"><h2>Agent Leaderboard · Top 5</h2><div class="tabs" id="lbTabs"><button class="tab active" data-t="regular">Regular</button><button class="tab" data-t="ojt">OJT</button></div></div><div id="lbList"></div></div>';
    h += '</div>';

    // awards
    h += '<div class="section"><div class="section-title"><h2>🏅 Gamification &amp; Awards</h2><span class="tiny muted">Rules shown under each award</span></div><div class="grid g-tiles stagger" id="awards" style="grid-template-columns:repeat(auto-fit,minmax(220px,1fr))"></div></div>';

    // strengths / risk
    var ranked = stats.filter(function (x) { return x.s.n; }).slice().sort(function (a, b) { return b.s.share - a.s.share; });
    h += '<div class="section grid g-2">';
    h += '<div class="card glass"><div class="section-title"><h2>% of Agents Meeting Each KPI Target</h2></div>' +
      (ranked.length ? '<div class="grid" style="grid-template-columns:1fr 1fr;margin-bottom:10px"><div class="stat"><span>💪 Strongest KPI</span><b style="font-size:16px">' + esc(ranked[0].p.label) + '</b><span>' + Math.round(ranked[0].s.share * 100) + '% on target</span></div><div class="stat"><span>🔧 Weakest KPI</span><b style="font-size:16px">' + esc(ranked[ranked.length - 1].p.label) + '</b><span>' + Math.round(ranked[ranked.length - 1].s.share * 100) + '% on target</span></div></div>' : '') +
      ranked.map(function (x) { return '<div class="hbar" role="button" data-team="' + x.p.key + '" style="cursor:pointer"><span class="small">' + esc(x.p.short) + '</span><div class="track"><i data-w="' + Math.round(x.s.share * 100) + '%"></i></div><span class="v">' + Math.round(x.s.share * 100) + '%</span></div>'; }).join('') + '</div>';
    h += '<div class="card glass"><div class="section-title"><h2>⚠ Agents at Risk</h2><span class="tiny muted">Grade D or Non-Qualified</span></div>' +
      (risk.length ? risk.sort(function (a, b) { return (a.final || 0) - (b.final || 0); }).map(function (a) {
        var why = [];
        if (a.grade === 'D') why.push('Grade D'); if (/non/i.test(a.eligibility || '')) why.push('Non-Qualified (absent ' + a.absent + ')');
        var weak = d.params.filter(function (p) { var k = a.kpi[p.key]; return k && k.role === 'base' && k.status === 'bad'; }).map(function (p) { return p.short; });
        if (weak.length) why.push('Missed: ' + weak.join(', '));
        return '<div class="risk" data-eid="' + a.eid + '" role="button" tabindex="0">' + avatar(a, 'av-36') + '<div style="flex:1;min-width:0"><b class="small">' + esc(a.name) + '</b><div class="why">' + esc(why.join(' · ')) + '</div></div><span class="grade g-' + esc(a.grade) + '">' + esc(a.grade || '—') + '</span></div>';
      }).join('') : '<p class="empty">Nobody at risk 🎉</p>') + '</div>';
    h += '</div>';
    if (all.length - ad.length) h += '<p class="tiny muted">No KPI scores this month: ' + esc(all.filter(function (a) { return !a.hasData; }).map(function (a) { return a.name + ' (' + a.eid + ')'; }).join(', ')) + '</p>';
    v.innerHTML = h;

    // leaderboard
    function lb(type) {
      var list = ad.filter(function (a) { return a.type === type && isNum(a.final); }).sort(function (a, b) { return b.final - a.final || (b.total || 0) - (a.total || 0); }).slice(0, 5);
      $('#lbList').innerHTML = list.map(function (a, i) {
        return '<div class="lb-item" data-eid="' + a.eid + '" role="button" tabindex="0"><span class="lb-rank r' + (i + 1) + '">' + (i + 1) + '</span>' + avatar(a, 'av-44') + '<div class="lb-name"><b>' + esc(a.name) + '</b><span>' + esc(a.eid) + ' · ' + esc(a.eligibility || '') + '</span></div><div class="lb-score">' + finalText(a) + '<br><span class="grade g-' + esc(a.grade) + '" style="height:22px;min-width:28px;font-size:11px">' + esc(a.grade) + '</span></div></div>';
      }).join('') || '<p class="empty">No agents</p>';
    }
    lb('regular');
    $('#lbTabs').addEventListener('click', function (e) { var t = e.target.closest('.tab'); if (!t) return; document.querySelectorAll('#lbTabs .tab').forEach(function (x) { x.classList.toggle('active', x === t); }); lb(t.getAttribute('data-t')); });

    // awards
    var aw = [];
    function best(list, val, dir, tie) { list = list.filter(function (a) { return isNum(val(a)); }); list.sort(function (a, b) { return dir * (val(a) - val(b)) || (tie ? tie(a, b) : 0); }); return list[0]; }
    var k = function (key) { return function (a) { return a.kpi[key] ? a.kpi[key].actual : null; }; };
    var tp = best(reg, function (a) { return a.final; }, -1, function (a, b) { return (b.total || 0) - (a.total || 0); });
    if (tp) aw.push(['🏆', 'Top Performer', tp, 'Final ' + finalText(tp) + ' · Grade ' + tp.grade, 'Highest final score (regular)']);
    var qc = best(ad.filter(function (a) { return a.quality && a.quality.audits > 0; }), k('ce'), 1, function (a, b) { return (k('empathy')(b) || 0) - (k('empathy')(a) || 0); });
    if (qc) aw.push(['🛡️', 'Quality Champion', qc, 'CE ' + pct(k('ce')(qc)) + ' · Empathy ' + pct(k('empathy')(qc)), 'Lowest CE %, then highest empathy']);
    var ss = best(ad, k('aht'), 1);
    if (ss) aw.push(['⚡', 'Speed Star', ss, 'AHT ' + sec(k('aht')(ss)), 'Lowest AHT']);
    var ah = best(ad, k('adherence'), -1, function (a, b) { return (k('lhc')(b) || 0) - (k('lhc')(a) || 0); });
    if (ah) aw.push(['🗓️', 'Attendance Hero', ah, 'Adherence ' + pct(k('adherence')(ah)) + ' · Login hr ' + pct(k('lhc')(ah)), 'Highest schedule adherence']);
    var cs = best(ad, k('csat'), -1, function (a, b) { return ((b.cfs && b.cfs.csat) || 0) - ((a.cfs && a.cfs.csat) || 0); });
    if (cs) aw.push(['😊', 'CSAT Star', cs, 'CSAT ' + pct(k('csat')(cs)) + (cs.cfs ? ' · ' + cs.cfs.csat + ' CSAT' : ''), 'Highest CSAT / CFS']);
    $('#awards').innerHTML = aw.map(function (x) { return '<div class="award" data-eid="' + x[2].eid + '" role="button" tabindex="0"><div class="award-ico">' + x[0] + '</div>' + avatar(x[2], 'av-44') + '<div style="min-width:0"><div class="a-title">' + x[1] + '</div><div class="a-name">' + esc(x[2].name) + '</div><div class="a-val">' + esc(x[3]) + '</div><div class="tiny faint">' + esc(x[4]) + '</div></div></div>'; }).join('');

    v.onclick = function (e) {
      var t = e.target.closest('[data-team]'); if (t) { openChild('#/dashboard/' + t.getAttribute('data-team')); return; }
      var a = e.target.closest('[data-eid]'); if (a) { go('#/agent/' + a.getAttribute('data-eid')); return; }
      if (e.target.closest('#dashPick')) openPicker();
    };
    v.onkeydown = function (e) { if (e.key === 'Enter' && e.target.matches('[data-team],[data-eid]')) e.target.click(); };
    FX.countUp(v);
  }
  function tile(label, val, dec, suf, sub) {
    return '<div class="card glass tile"><div class="t-label">' + esc(label) + '</div><div class="t-value">' + (isNum(val) ? '<span data-count="' + val + '" data-dec="' + dec + '" data-suf="' + suf + '">0</span>' : '—') + '</div><div class="t-sub">' + esc(sub || '') + '</div></div>';
  }
  function countSpan(fmt, v) {
    if (fmt === 'pct') return '<span data-count="' + (v * 100) + '" data-dec="2" data-suf="%">0</span>';
    if (fmt === 'sec') return '<span data-count="' + v + '" data-dec="1" data-suf="s">0</span>';
    return '<span data-count="' + v + '" data-dec="2">0</span>';
  }

  // team breakdown for one KPI parameter
  function openTeamDetail(key) {
    var p = param(key); if (!p) return;
    var s = teamParamStats(p);
    var body = openSheet(ICON[key] + ' ' + esc(p.label) + ' — whole team', '', '#/dashboard');
    var h = sectionMeta(sectionsFor(key)) +
      '<div class="detail-grid" style="margin-top:12px"><div class="stat"><b>' + fmtVal(p.fmt, s.avg) + '</b><span>Team average</span></div><div class="stat"><b>' + esc(s.targetText) + '</b><span>Target</span></div><div class="stat"><b>' + s.met + ' / ' + s.n + '</b><span>On target</span></div><div class="stat"><b>' + Math.round(s.share * 100) + '%</b><span>Share on target</span></div></div>' +
      '<div id="teamTbl"></div><div id="teamExtra"></div>';
    body.innerHTML = h;
    var rows = D().agents.filter(function (a) { return a.kpi[key]; });
    var cols = [
      { key: 'name', label: 'Agent', sticky: true, html: function (a) { return '<b>' + esc(a.name) + '</b><br><span class="tiny muted">' + esc(a.eid) + '</span>'; }, text: function (a) { return a.name; } },
      { key: 'eid', label: 'EID', text: function (a) { return a.eid; } },
      { key: 'type', label: 'Type', text: function (a) { return a.type === 'ojt' ? 'OJT' : 'Regular'; } },
      { key: 'actual', label: p.short + ' (actual)', num: true, text: function (a) { var k = a.kpi[key]; return isNum(k.actual) ? fmtVal(p.fmt, k.actual) : (k.actualText || '—'); }, sort: function (a) { return a.kpi[key].actual; } },
      { key: 'target', label: 'Target', num: true, text: function (a) { var k = a.kpi[key]; return p.targetText || (isNum(k.target) ? (p.fmt === 'sec' ? sec(k.target, 0) : fmtVal(p.fmt, k.target)) : ruleTarget(p, a.type)); }, sort: function (a) { return a.kpi[key].target; } },
      { key: 'score', label: 'KPI points', num: true, text: function (a) { var k = a.kpi[key]; return k.role === 'multiplier' ? signPct(k.score) : score2(k.score); }, sort: function (a) { return a.kpi[key].score; } },
      { key: 'max', label: 'Max', num: true, text: function (a) { var k = a.kpi[key]; return k.role === 'multiplier' ? signPct(k.max) : (k.role === 'none' ? 'not counted' : score2(k.max)); }, sort: function (a) { return a.kpi[key].max; } },
      { key: 'status', label: 'Status', html: function (a) { return pill(a.kpi[key].status, statusText(a.kpi[key])); }, text: function (a) { return statusText(a.kpi[key]); }, sort: function (a) { return { good: 0, warn: 1, bad: 2, nodata: 3 }[a.kpi[key].status]; } }
    ];
    extraCols(key).forEach(function (c) { cols.splice(cols.length - 1, 0, c); });
    makeTable($('#teamTbl', body), { columns: cols, rows: rows, csvName: p.short + '_team_' + D().meta.month, sort: 'actual', dir: p.lowerBetter ? 1 : -1, onRow: function (a) { go('#/agent/' + a.eid + '/' + key); }, tall: true });
    // date-wise misses for attendance-type KPIs
    var ex = $('#teamExtra', body);
    if (key === 'adherence' || key === 'lhc' || key === 'break') {
      var list = [];
      D().agents.forEach(function (a) {
        a.att.forEach(function (x) {
          if (!x.roster) return;
          if (key === 'adherence' && x.status !== 1) list.push({ a: a, x: x, v: x.status });
          if (key === 'lhc' && x.targetReadySec - (x.readySec || 0) > 0) list.push({ a: a, x: x, v: x.targetReadySec - (x.readySec || 0) });
          if (key === 'break' && (x.breakSec || 0) - x.targetBreakSec > 0) list.push({ a: a, x: x, v: (x.breakSec || 0) - x.targetBreakSec });
        });
      });
      var title = { adherence: 'Who missed adherence on which date (LoginLogout Status ≠ 1)', lhc: 'Who had lag on which date (Target Ready − Ready Time)', 'break': 'Who took over-break on which date (Break Time − Target Break)' }[key];
      ex.innerHTML = '<div class="section-title" style="margin-top:20px"><h2 style="font-size:16px">' + title + '</h2></div><div id="dateTbl"></div>';
      var dc = [
        { key: 'd', label: 'Date', text: function (r) { return dLabel(r.x.d) + ' ' + dow(r.x.d); }, sort: function (r) { return r.x.d; } },
        { key: 'name', label: 'Agent', text: function (r) { return r.a.name; } },
        { key: 'shift', label: 'Shift', text: function (r) { return r.x.shift || ''; } }
      ];
      if (key === 'adherence') dc.push({ key: 'login', label: 'Login', text: function (r) { return r.x.login || '—'; } }, { key: 'logout', label: 'Logout', text: function (r) { return r.x.logout || '—'; } }, { key: 'v', label: 'Status', num: true, html: function (r) { return pill(r.v === 0.5 ? 'warn' : 'bad', String(r.v)); }, text: function (r) { return r.v; }, sort: function (r) { return r.v; } }, { key: 'why', label: 'Reason', text: function (r) { return adhReason(r.x); } });
      if (key === 'lhc') dc.push({ key: 't', label: 'Target ready', num: true, text: function (r) { return dur(r.x.targetReadySec); } }, { key: 'r', label: 'Ready time', num: true, text: function (r) { return dur(r.x.readySec); } }, { key: 'v', label: 'Lag', num: true, html: function (r) { return '<span class="cell-bad">' + dur(r.v) + '</span>'; }, text: function (r) { return dur(r.v); }, sort: function (r) { return r.v; } });
      if (key === 'break') dc.push({ key: 't', label: 'Target break', num: true, text: function (r) { return dur(r.x.targetBreakSec); } }, { key: 'b', label: 'Break time', num: true, text: function (r) { return dur(r.x.breakSec); } }, { key: 'v', label: 'Over by', num: true, html: function (r) { return '<span class="cell-bad">' + dur(r.v) + '</span>'; }, text: function (r) { return dur(r.v); }, sort: function (r) { return r.v; } });
      makeTable($('#dateTbl', ex), { columns: dc, rows: list, csvName: key + '_by_date_' + D().meta.month, sort: 'd', dir: 1, onRow: function (r) { go('#/agent/' + r.a.eid + '/' + key); }, tall: true });
    }
    ex.insertAdjacentHTML('beforeend', ruleHtml(p));
  }
  function extraCols(key) {
    var c = [];
    var n = function (k2, label, fn, f) { c.push({ key: k2, label: label, num: true, text: function (a) { var v = fn(a); return f ? f(v) : (v == null ? '—' : v); }, sort: fn }); };
    if (key === 'ce' || key === 'empathy') { n('aud', 'Audits', function (a) { return a.quality ? a.quality.audits : null; }); n('fail', 'CE fails', function (a) { return a.quality ? a.quality.fail : null; }); }
    if (key === 'fcr') { n('calls', 'Calls', function (a) { return a.fcr ? a.fcr.calls : null; }); n('fcrc', 'FCR count', function (a) { return a.fcr ? a.fcr.fcrCount : null; }); }
    if (key === 'escalation') { n('val', 'Valid', function (a) { return a.escalation ? a.escalation.valid : null; }); n('inv', 'Invalid', function (a) { return a.escalation ? a.escalation.invalid : null; }); }
    if (key === 'adherence') { n('rd', 'Roster days', function (a) { return a.attSummary.rosterDays; }); n('ss', 'Sum of status', function (a) { return a.attSummary.sumStatus; }); n('miss', 'Days not 1', function (a) { return a.att.filter(function (x) { return x.roster && x.status !== 1; }).length; }); }
    if (key === 'lhc') { n('th', 'Target hours', function (a) { return a.kpi.lhc.targetSec; }, dur); n('rh', 'Ready hours', function (a) { return a.kpi.lhc.readySec; }, dur); n('lag', 'Lag', function (a) { return a.kpi.lhc.lagSec; }, dur); n('lagd', 'Lag days', function (a) { return a.att.filter(function (x) { return x.roster && x.targetReadySec - (x.readySec || 0) > 0; }).length; }); }
    if (key === 'aht') { n('calls', 'Calls', function (a) { return a.attSummary.calls; }); }
    if (key === 'csat') { n('cs', 'CSAT', function (a) { return a.cfs ? a.cfs.csat : null; }); n('ds', 'DSAT', function (a) { return a.cfs ? a.cfs.dsat : null; }); }
    if (key === 'break') { n('eb', 'Extra break', function (a) { return a.kpi['break'].extraBreakSec; }, function (v) { return v == null ? 'none' : dur(v); }); }
    if (key === 'dkb') { n('pr', 'Present', function (a) { return a.dkb ? a.dkb.present : null; }); n('ab', 'Absent', function (a) { return a.dkb ? a.dkb.absent : null; }); }
    if (key === 'quiz') { n('qa', 'Average (of 10)', function (a) { return a.quiz ? a.quiz.avg : null; }); }
    return c;
  }
  function sectionsFor(key) {
    return { ce: ['quality'], empathy: ['quality'], fcr: ['kpi'], escalation: ['escalation'], dkb: ['dkb'], quiz: ['quiz'], csat: ['cfs'], aht: ['aht'] }[key] || ['kpi'];
  }
  function ruleHtml(p, type) {
    var blocks = type ? [type] : Object.keys(p.blocks).filter(function (t) { return p.blocks[t]; });
    var h = '<div class="section-title" style="margin-top:20px"><h2 style="font-size:16px">How this KPI is scored (read from the KPI sheet formula)</h2></div><div class="grid g-2">';
    blocks.forEach(function (t) {
      var b = p.blocks[t]; if (!b) return;
      var roleTxt = b.role === 'base' ? 'Points added to Total score' : (b.role === 'multiplier' ? 'Bonus / penalty % applied to Total score' : 'Not counted in the final score');
      h += '<div class="card" style="box-shadow:none;border:1px solid var(--border);background:var(--surface-2)"><b>' + (t === 'ojt' ? 'OJT agents' : 'Regular agents') + '</b><div class="tiny muted" style="margin-bottom:6px">' + roleTxt + '</div>';
      if (b.slab && b.slab.length) {
        h += '<table class="tbl rule-tbl"><tbody>' + b.slab.map(function (r) {
          var cond = r.otherwise ? 'Otherwise' : (r.when !== undefined ? 'If "' + esc(r.when) + '"' : esc(r.op.replace('>=', '≥').replace('<=', '≤')) + ' ' + esc(fmtVal(p.fmt, r.value)));
          return '<tr><td>' + cond + '</td><td class="num"><b>' + (b.role === 'multiplier' ? signPct(r.score) : score2(r.score)) + '</b></td></tr>';
        }).join('') + '</tbody></table>';
      } else h += '<p class="tiny muted">No scoring formula found in the sheet for this group.</p>';
      h += '</div>';
    });
    return h + '</div>';
  }

  // ---------- agent picker ----------
  function openPicker() {
    var m = document.createElement('div'); m.className = 'modal'; m.id = 'pickerModal';
    m.innerHTML = '<div class="sheet" style="max-width:560px"><div class="sheet-head"><h2>Choose an agent</h2><button class="icon-btn" data-x aria-label="Close">✕</button></div><input class="input" type="search" id="pickQ" placeholder="Search name, EID or Genex ID" autocomplete="off"><div class="picker-list" id="pickList"></div></div>';
    $('#modalRoot').appendChild(m);
    var list = D().agents.slice().sort(function (a, b) { return a.name.localeCompare(b.name); });
    function draw(q) {
      q = (q || '').toLowerCase();
      var f = list.filter(function (a) { return !q || (a.name + ' ' + a.eid + ' ' + (genexOf(a) || '')).toLowerCase().indexOf(q) >= 0; });
      $('#pickList', m).innerHTML = (S.route.page === 'dashboard' ? '' : '<button class="pick-item" data-all="1"><span class="avatar av-44">👥</span><span><b>All Agents (Team)</b><br><span class="tiny muted">Team dashboard</span></span></button>') +
        f.map(function (a) { return '<button class="pick-item" data-eid="' + a.eid + '">' + avatar(a, 'av-44') + '<span style="min-width:0"><b>' + esc(a.name) + '</b><br><span class="tiny muted">EID ' + esc(a.eid) + (genexOf(a) ? ' · ' + esc(genexOf(a)) : '') + ' · ' + (a.type === 'ojt' ? 'OJT' : 'Regular') + (a.hasData ? '' : ' · no data') + '</span></span></button>'; }).join('') || '<p class="empty">No agent found</p>';
    }
    draw('');
    var close = function () { m.remove(); };
    m.addEventListener('click', function (e) {
      if (e.target === m || e.target.closest('[data-x]')) return close();
      var b = e.target.closest('.pick-item'); if (!b) return;
      close(); if (b.getAttribute('data-all')) go('#/dashboard'); else go('#/agent/' + b.getAttribute('data-eid'));
    });
    $('#pickQ', m).addEventListener('input', function () { draw(this.value); });
    $('#pickQ', m).value = '';
  }

  // ======================================================================
  // MY PERFORMANCE (agent)
  // ======================================================================
  function renderAgent(v, eid) {
    if (!eid) {
      if (S.user.role === 'admin') {
        v.innerHTML = '<div class="page-head"><div class="grow"><h1>My Performance</h1><p class="muted" style="margin:4px 0 0">Choose an agent to see their full KPI scorecard.</p></div></div><button class="agent-switch" id="pickBtn" style="width:100%"><span class="avatar av-44">🔎</span><span class="lbl"><b>Choose an agent</b><span>Search by name, EID or Genex ID</span></span></button>';
        $('#pickBtn').onclick = openPicker;
        return;
      }
      eid = S.user.eid;
    }
    var a = agent(eid);
    if (!a) { v.innerHTML = '<p class="empty">Agent ' + esc(eid) + ' is not in this month\'s KPI sheet.</p>'; return; }
    var rk = rankOf(a), d = D();
    var h = '<div class="page-head"><div class="grow"><h1>My Performance</h1>' + sectionMeta(['kpi']) + '</div>' +
      (S.user.role === 'admin' ? '<button class="agent-switch" id="pickBtn">' + avatar(a, 'av-36') + '<span class="lbl"><b>' + esc(a.name) + '</b><span>Change agent ▾</span></span></button>' : '') + '</div>';
    h += '<div class="card hero">' +
      '<div class="hero-photo"><div class="ring"></div>' + avatar(a, '') + '</div>' +
      '<div class="hero-info"><h2>' + esc(a.name) + '</h2><div class="hero-ids"><span class="chip accent">EID ' + esc(a.eid) + '</span>' + (genexOf(a) ? '<span class="chip accent">' + esc(genexOf(a)) + '</span>' : '') + '<span class="chip">TL: ' + esc(a.tl || '—') + '</span><span class="chip">' + (a.type === 'ojt' ? 'OJT' : 'Regular') + '</span><span class="chip">' + esc(d.meta.monthLabel) + '</span></div>' +
      '<div class="small muted">Roster ' + esc(a.roster) + ' · Present ' + esc(a.present) + ' · Absent ' + esc(a.absent) + (rk ? ' · Rank #' + rk.rank + ' of ' + rk.of + ' (' + (a.type === 'ojt' ? 'OJT' : 'regular') + ')' : '') + '</div></div>' +
      '<div class="hero-score"><div class="big-num"><b>' + (isNum(a.final) ? (a.type === 'ojt' ? '<span data-count="' + (a.final * 100) + '" data-dec="1" data-suf="%">0</span>' : '<span data-count="' + a.final + '" data-dec="2">0</span>') : '—') + '</b><span>' + (a.type === 'ojt' ? 'Final % (Total ÷ Scoreable)' : 'Final score') + '</span></div>' +
      '<div class="big-num"><b><span class="grade g-' + esc(a.grade) + '">' + esc(a.grade || '—') + '</span></b><span>' + (a.eligibility ? pill(/non/i.test(a.eligibility) ? 'bad' : 'good', a.eligibility) : 'Grade') + '</span></div></div></div>';
    if (!a.hasData) h += '<div class="notes" style="margin-top:14px">This agent is listed in the KPI sheet but has no KPI scores this month.</div>';
    h += '<div class="section"><div class="section-title"><h2>KPI Scorecard</h2><span class="tiny muted">Tap any card for the detailed report</span></div><div class="grid g-kpi stagger">';
    h += '<div class="card glass kpi hover s-' + (a.grade === 'D' ? 'bad' : (/^A/.test(a.grade || '') ? 'good' : 'warn')) + '" data-k="final" role="button" tabindex="0"><div class="kpi-top"><div class="kpi-name">Final Score</div><div class="kpi-ico">' + ICON.final + '</div></div><div class="kpi-val">' + finalText(a) + '</div><div class="kpi-row"><span>Total ' + score2(a.total) + ' / ' + esc(a.scorable) + '</span><span>Grade ' + esc(a.grade || '—') + '</span></div><div class="kpi-foot"><span class="role">How it is calculated</span>' + pill(a.grade === 'D' ? 'bad' : (/^A/.test(a.grade || '') ? 'good' : 'warn'), 'Grade ' + (a.grade || '—')) + '</div></div>';
    d.params.forEach(function (p) {
      var k = a.kpi[p.key]; if (!k) return;
      var val = isNum(k.actual) ? fmtVal(p.fmt, k.actual) : (k.actualText || '—');
      var tgt = p.targetText || (isNum(k.target) ? (p.lowerBetter ? '≤ ' : '≥ ') + fmtVal(p.fmt, k.target) : '—');
      if (p.key === 'sd' && isNum(k.target)) tgt = k.target + ' complaints';
      if (p.key === 'lhc') tgt = ruleTarget(p, a.type);
      if (p.fmt === 'sec' && isNum(k.target)) tgt = '≤ ' + sec(k.target, 0);
      var pts = k.role === 'multiplier' ? signPct(k.score) + ' <span class="faint">/ ' + signPct(k.max) + '</span>' : (k.role === 'none' ? '<span class="faint">not counted</span>' : score2(k.score) + ' <span class="faint">/ ' + score2(k.max) + ' pts</span>');
      var w = k.role === 'base' && k.max ? Math.max(0, Math.min(1, (k.score || 0) / k.max)) : (k.role === 'multiplier' && k.max ? ((k.score || 0) + k.max) / (2 * k.max) : (k.status === 'good' ? 1 : 0.2));
      var sub = '';
      if (p.key === 'lhc') sub = '<div class="kpi-row"><span>Lag</span><span>' + (k.lagText ? esc(k.lagText) : dur(k.lagSec)) + '</span></div>';
      if (p.key === 'adherence') sub = '<div class="kpi-row"><span>Days not 1</span><span>' + a.att.filter(function (x) { return x.roster && x.status !== 1; }).length + '</span></div>';
      if (p.key === 'csat' && a.cfs) sub = '<div class="kpi-row"><span>CSAT / DSAT</span><span>' + a.cfs.csat + ' / ' + a.cfs.dsat + '</span></div>';
      if (p.key === 'ce' && a.quality) sub = '<div class="kpi-row"><span>Audits / fails</span><span>' + a.quality.audits + ' / ' + a.quality.fail + '</span></div>';
      if (p.key === 'break') sub = '<div class="kpi-row"><span>Extra break</span><span>' + (isNum(k.extraBreakSec) ? dur(k.extraBreakSec) : esc(k.extraBreakText || '—')) + '</span></div>';
      if (p.key === 'dkb' && a.dkb) sub = '<div class="kpi-row"><span>Present / Absent</span><span>' + a.dkb.present + ' / ' + a.dkb.absent + '</span></div>';
      h += '<div class="card glass kpi hover s-' + k.status + '" data-k="' + p.key + '" role="button" tabindex="0">' +
        '<div class="kpi-top"><div class="kpi-name">' + esc(p.label) + '</div><div class="kpi-ico">' + ICON[p.key] + '</div></div>' +
        '<div class="kpi-val">' + esc(val) + '</div>' +
        '<div class="kpi-row"><span>Target</span><span>' + esc(tgt) + '</span></div>' + sub +
        '<div class="kpi-row"><span>KPI score</span><span>' + pts + '</span></div>' +
        '<div class="bar ' + k.status + '"><i data-w="' + Math.round(w * 100) + '%"></i></div>' +
        '<div class="kpi-foot"><span class="role">' + (k.role === 'base' ? 'Base points' : k.role === 'multiplier' ? 'Bonus multiplier' : 'Info only') + '</span>' + pill(k.status, statusText(k)) + '</div></div>';
    });
    h += '</div></div>';
    v.innerHTML = h;
    var pb = $('#pickBtn'); if (pb) pb.onclick = openPicker;
    v.onclick = function (e) { var c = e.target.closest('[data-k]'); if (c) openChild('#/agent/' + a.eid + '/' + c.getAttribute('data-k')); };
    v.onkeydown = function (e) { if (e.key === 'Enter' && e.target.matches('[data-k]')) e.target.click(); };
    FX.countUp(v);
  }

  function adhReason(x) {
    if (!x.roster) return 'Day off';
    if (x.status === 1) return 'OK';
    if (x.status === 0.5) return 'Login / Logout miss';
    if (x.status === 0) return (!x.login && !x.logout) || x.absent ? 'Absent' : 'Status 0 — login & logout missed';
    return '—';
  }
  function byDate(list) { var o = {}; (list || []).forEach(function (x) { o[x.d] = x; }); return o; }

  function openAgentDetail(a, key) {
    if (!a) return;
    var parent = '#/agent/' + a.eid, p = param(key), k = p ? a.kpi[key] : null, d = D();
    if (key !== 'final' && (!p || !k)) { closeSheet(); return; }
    var title = (ICON[key] || '') + ' ' + esc(key === 'final' ? 'Final Score' : p.label) + ' <span class="tiny muted">· ' + esc(a.name) + '</span>';
    var body = openSheet(title, '', parent);
    var h = sectionMeta(key === 'final' ? ['kpi'] : sectionsFor(key));
    function stat(v, l) { return '<div class="stat"><b>' + v + '</b><span>' + esc(l) + '</span></div>'; }
    var top = '';
    if (k) {
      top = stat(esc(isNum(k.actual) ? fmtVal(p.fmt, k.actual) : (k.actualText || '—')), 'Actual') +
        stat(esc(p.targetText || (key === 'lhc' ? ruleTarget(p, a.type) : (isNum(k.target) ? (p.fmt === 'sec' ? '≤ ' + sec(k.target, 0) : fmtVal(p.fmt, k.target)) : '—'))), 'Target') +
        stat(k.role === 'multiplier' ? signPct(k.score) : (k.role === 'none' ? '—' : score2(k.score) + ' / ' + score2(k.max)), k.role === 'multiplier' ? 'Bonus on total' : 'KPI points') +
        stat(pill(k.status, statusText(k)), 'Status');
    }
    h += '<div class="detail-grid" style="margin-top:12px">' + top + '</div>';
    var extra = '';
    var tables = [];

    if (key === 'final') {
      var blk = d.meta.blocks.filter(function (b) { return b.type === a.type; })[0] || {};
      var base = d.params.filter(function (pp) { return a.kpi[pp.key] && a.kpi[pp.key].role === 'base'; });
      var mult = d.params.filter(function (pp) { return a.kpi[pp.key] && a.kpi[pp.key].role === 'multiplier'; });
      var sumB = base.reduce(function (s, pp) { return s + (a.kpi[pp.key].score || 0); }, 0), sumM = mult.reduce(function (s, pp) { return s + (a.kpi[pp.key].score || 0); }, 0);
      h = sectionMeta(['kpi']) + '<div class="detail-grid" style="margin-top:12px">' + stat(score2(a.total), 'Total score') + stat(esc(a.scorable), 'Total scoreable') + stat(finalText(a), a.type === 'ojt' ? 'Final %' : 'Final score') + stat('<span class="grade g-' + esc(a.grade) + '">' + esc(a.grade || '—') + '</span>', 'Grade') + '</div>';
      h += '<div class="tbl-wrap"><table class="tbl"><thead><tr><th class="nosort">Parameter</th><th class="nosort">Actual</th><th class="nosort num">Points</th><th class="nosort num">Max</th><th class="nosort">Status</th></tr></thead><tbody>' +
        base.map(function (pp) { var kk = a.kpi[pp.key]; return '<tr><td>' + ICON[pp.key] + ' ' + esc(pp.label) + '</td><td>' + esc(isNum(kk.actual) ? fmtVal(pp.fmt, kk.actual) : (kk.actualText || '—')) + '</td><td class="num">' + score2(kk.score) + '</td><td class="num">' + score2(kk.max) + '</td><td>' + pill(kk.status, statusText(kk)) + '</td></tr>'; }).join('') +
        '</tbody><tfoot><tr><td>Total (sum of points)</td><td></td><td class="num">' + score2(sumB) + '</td><td class="num">' + esc(a.scorable) + '</td><td></td></tr></tfoot></table></div>';
      if (mult.length) h += '<div class="tbl-wrap" style="margin-top:12px"><table class="tbl"><thead><tr><th class="nosort">Bonus / penalty</th><th class="nosort">Actual</th><th class="nosort num">Effect</th></tr></thead><tbody>' +
        mult.map(function (pp) { var kk = a.kpi[pp.key]; return '<tr><td>' + ICON[pp.key] + ' ' + esc(pp.label) + '</td><td>' + esc(isNum(kk.actual) ? fmtVal(pp.fmt, kk.actual) : (kk.actualText || '—')) + '</td><td class="num">' + signPct(kk.score) + '</td></tr>'; }).join('') +
        '</tbody><tfoot><tr><td>Total bonus</td><td></td><td class="num">' + signPct(sumM) + '</td></tr></tfoot></table></div>';
      var calc = a.type === 'ojt' ? score2(sumB) + ' ÷ ' + a.scorable + ' = ' + pct(a.scorable ? sumB / a.scorable : null, 1) : score2(sumB) + ' × (1 ' + (sumM < 0 ? '− ' : '+ ') + trimZ(Math.abs(sumM * 100).toFixed(2)) + '%) = ' + score2(sumB * (1 + sumM));
      h += '<div class="section-title" style="margin-top:16px"><h2 style="font-size:16px">Calculation</h2></div><p class="small">' + (a.type === 'ojt' ? 'Final % = Total ÷ Scoreable' : 'Final = Total × (1 + bonus %)') + ': <b>' + esc(calc) + '</b> (KPI sheet shows <b>' + finalText(a) + '</b>)</p>' +
        '<p class="tiny muted">Excel formulas: Total <code class="formula">=' + esc(blk.totalFormula || '') + '</code> · Final <code class="formula">=' + esc(blk.finalFormula || '') + '</code></p>';
      body.innerHTML = h; return;
    }

    if (key === 'ce' || key === 'empathy') {
      var q = a.quality;
      extra = q ? '<div class="detail-grid">' + stat(q.audits, 'Total audits') + stat(q.pass, 'Pass') + stat(q.fail, 'Fail (critical error)') + stat(pct(q.ce), 'CE % = fail ÷ audits') + stat(pct(q.empathy), 'Empathy accuracy') + stat(pct(q.audits ? q.pass / q.audits : null), 'Pass rate') + '</div>' : '<p class="empty">No audit data for this agent in the quality report.</p>';
      extra += '<p class="tiny muted">The workbook has audit totals per agent only (no call-by-call list), so individual audited calls cannot be shown.</p>';
    }
    if (key === 'fcr') extra = a.fcr ? '<div class="detail-grid">' + stat(a.fcr.calls, 'Calls count') + stat(a.fcr.fcrCount, 'FCR count') + stat(pct(a.fcr.pct), 'FCR % = FCR ÷ calls') + stat(a.fcr.calls - a.fcr.fcrCount, 'Repeat calls') + '</div>' : '<p class="empty">No FCR data.</p>';
    if (key === 'escalation') extra = a.escalation ? '<div class="detail-grid">' + stat(a.escalation.valid, 'Valid') + stat(a.escalation.invalid, 'Invalid') + stat(a.escalation.total, 'Total escalations') + stat(pct(a.escalation.acc), 'Accuracy = valid ÷ total') + '</div>' : '<p class="empty">No escalation data.</p>';
    if (key === 'sd') extra = '<p class="small">Service delivery complaints this month: <b>' + esc(isNum(k.actual) ? k.actual : (k.actualText || '—')) + '</b>. Target is 0 complaints. (The workbook gives the count only, not the complaint list.)</p>';
    if (key === 'dkb') extra = a.dkb ? '<div class="detail-grid">' + stat(a.dkb.present, 'Present') + stat(a.dkb.absent, 'Absent') + stat(a.dkb.total, 'Total sessions') + stat(pct(a.dkb.pct), 'DKB % = present ÷ total') + '</div><p class="tiny muted">The DKB block has totals only (no dates), so the exact absent dates are not in this workbook.</p>' : '<p class="empty">No DKB data.</p>';
    if (key === 'quiz') extra = a.quiz ? '<div class="tbl-wrap"><table class="tbl"><thead><tr><th class="nosort">Phase</th><th class="nosort num">Score (of 10)</th></tr></thead><tbody>' + a.quiz.phases.map(function (ph) { return '<tr><td>' + esc(ph.name) + '</td><td class="num">' + (isNum(ph.score) ? ph.score : '—') + '</td></tr>'; }).join('') + '</tbody><tfoot><tr><td>Average</td><td class="num">' + (isNum(a.quiz.avg) ? a.quiz.avg : '—') + ' (' + pct(a.quiz.avgPct) + ')</td></tr></tfoot></table></div>' : '<p class="empty">No quiz data.</p>';

    if (key === 'adherence') {
      var att = a.att, rosterD = att.filter(function (x) { return x.roster; });
      var full = rosterD.filter(function (x) { return x.status === 1; }).length, half = rosterD.filter(function (x) { return x.status === 0.5; }).length, zero = rosterD.filter(function (x) { return x.status === 0; }).length;
      extra = '<div class="detail-grid">' + stat(a.attSummary.rosterDays, 'Roster days') + stat(full, 'Status 1 (OK)') + stat(half, 'Status 0.5 (login/logout miss)') + stat(zero, 'Status 0 (absent / both missed)') + '</div>' +
        '<p class="small">Adherence = sum of LoginLogout Status ÷ roster days = <b>' + a.attSummary.sumStatus + ' ÷ ' + a.attSummary.rosterDays + ' = ' + pct(a.attSummary.adherence) + '</b> (KPI sheet: ' + pct(k.actual) + ')</p>' +
        '<b class="small">Days adherence was missed</b><div class="missed-list">' + (rosterD.filter(function (x) { return x.status !== 1; }).map(function (x) { return pill(x.status === 0.5 ? 'warn' : 'bad', dLabel(x.d) + ' · ' + x.status); }).join('') || '<span class="small muted">None 🎉</span>') + '</div>' +
        calendar(att, function (x) { return !x.roster ? 'off' : (x.status === 1 ? 'full' : x.status === 0.5 ? 'half' : 'zero'); }) +
        '<div class="legend"><span><i style="background:var(--good-bg);border:1px solid var(--good)"></i>1 = OK</span><span><i style="background:var(--warn-bg);border:1px solid var(--warn)"></i>0.5 = Login/Logout miss</span><span><i style="background:var(--bad-bg);border:1px solid var(--bad)"></i>0 = Absent / missed</span><span><i style="border:1px dashed var(--faint)"></i>Day off</span><span><i style="background:var(--na-bg)"></i>No data yet</span></div>';
      tables.push({ cols: [
        { key: 'd', label: 'Date', text: function (x) { return dLabel(x.d) + ' ' + dow(x.d); }, sort: function (x) { return x.d; } },
        { key: 'shift', label: 'Shift', text: function (x) { return x.shift || '—'; } },
        { key: 'login', label: 'Login', text: function (x) { return x.login || '—'; } },
        { key: 'logout', label: 'Logout', text: function (x) { return x.logout || '—'; } },
        { key: 'status', label: 'Status', num: true, html: function (x) { return x.roster ? pill(x.status === 1 ? 'good' : x.status === 0.5 ? 'warn' : 'bad', String(x.status)) : '<span class="faint">—</span>'; }, text: function (x) { return x.roster ? x.status : ''; }, sort: function (x) { return x.roster ? x.status : null; } },
        { key: 'why', label: 'Remark', text: adhReason }
      ], rows: att, rowClass: function (x) { return !x.roster ? '' : (x.status === 0.5 ? 'hl' : (x.status === 0 ? 'hl-bad' : '')); }, name: 'adherence' });
    }
    if (key === 'lhc') {
      var lagDays = a.att.filter(function (x) { return x.roster && x.targetReadySec - (x.readySec || 0) > 0; });
      extra = '<div class="detail-grid">' + stat(dur(k.targetSec), 'Target hours') + stat(dur(k.readySec), 'Ready hours') + stat(k.lagText ? esc(k.lagText) : dur(k.lagSec), 'Lag (target − ready)') + stat(lagDays.length, 'Days with lag') + '</div>' +
        '<p class="small">Compliance = ready hours ÷ target hours = <b>' + pct(k.actual) + '</b>. Ready hours = sum of daily "Ready Time"; target = sum of daily "Target Ready" (both from the Attendance sheet).</p>' +
        '<b class="small">Days with lag</b><div class="missed-list">' + (lagDays.map(function (x) { return pill('bad', dLabel(x.d) + ' · ' + dur(x.targetReadySec - (x.readySec || 0))); }).join('') || '<span class="small muted">None 🎉</span>') + '</div>';
      tables.push({ cols: [
        { key: 'd', label: 'Date', text: function (x) { return dLabel(x.d) + ' ' + dow(x.d); }, sort: function (x) { return x.d; } },
        { key: 'shift', label: 'Shift', text: function (x) { return x.shift || '—'; } },
        { key: 't', label: 'Target ready', num: true, text: function (x) { return dur(x.targetReadySec); }, sort: function (x) { return x.targetReadySec; } },
        { key: 'r', label: 'Ready time', num: true, text: function (x) { return dur(x.readySec); }, sort: function (x) { return x.readySec; } },
        { key: 'lag', label: 'Lag (+) / Extra (−)', num: true, html: function (x) { var l = x.targetReadySec - (x.readySec || 0); return x.roster ? '<span class="' + (l > 0 ? 'cell-bad' : 'cell-good') + '">' + dur(l) + '</span>' : '<span class="faint">—</span>'; }, text: function (x) { return x.roster ? dur(x.targetReadySec - (x.readySec || 0)) : ''; }, sort: function (x) { return x.roster ? x.targetReadySec - (x.readySec || 0) : null; } },
        { key: 'sys', label: 'System ready', num: true, text: function (x) { return dur(x.systemReadySec); }, sort: function (x) { return x.systemReadySec; } }
      ], rows: a.att, rowClass: function (x) { return x.roster && x.targetReadySec - (x.readySec || 0) > 0 ? 'hl-bad' : ''; }, name: 'login_hours',
      foot: ['Total', '', dur(k.targetSec), dur(a.attSummary.readySec), dur(a.attSummary.lagSec), ''] });
    }
    if (key === 'break') {
      var overs = a.att.filter(function (x) { return x.roster && (x.breakSec || 0) - x.targetBreakSec > 0; });
      extra = '<div class="detail-grid">' + stat(dur(a.attSummary.targetBreakSec), 'Target break') + stat(dur(a.attSummary.breakSec), 'Break taken') + stat(isNum(k.extraBreakSec) ? dur(k.extraBreakSec) : esc(k.extraBreakText || '—'), 'Extra break (KPI)') + stat(overs.length, 'Over-break days') + '</div>';
      tables.push({ cols: [
        { key: 'd', label: 'Date', text: function (x) { return dLabel(x.d) + ' ' + dow(x.d); }, sort: function (x) { return x.d; } },
        { key: 'shift', label: 'Shift', text: function (x) { return x.shift || '—'; } },
        { key: 't', label: 'Target break', num: true, text: function (x) { return dur(x.targetBreakSec); }, sort: function (x) { return x.targetBreakSec; } },
        { key: 'b', label: 'Break time', num: true, text: function (x) { return dur(x.breakSec); }, sort: function (x) { return x.breakSec; } },
        { key: 'o', label: 'Over (+) / Under (−)', num: true, html: function (x) { var o = (x.breakSec || 0) - x.targetBreakSec; return x.roster ? '<span class="' + (o > 0 ? 'cell-bad' : 'cell-good') + '">' + dur(o) + '</span>' : '<span class="faint">—</span>'; }, text: function (x) { return x.roster ? dur((x.breakSec || 0) - x.targetBreakSec) : ''; }, sort: function (x) { return x.roster ? (x.breakSec || 0) - x.targetBreakSec : null; } }
      ], rows: a.att, rowClass: function (x) { return x.roster && (x.breakSec || 0) - x.targetBreakSec > 0 ? 'hl-bad' : ''; }, name: 'break' });
    }
    if (key === 'aht') {
      var tgtA = k.target, ad2 = byDate(a.aht && a.aht.daily);
      var rowsA = a.att.map(function (x) { var t = ad2[x.d] || {}; return { d: x.d, shift: x.shift, calls: x.calls, handle: x.handleSec, aht: isNum(t.aht) ? t.aht : (x.calls ? x.handleSec / x.calls : null), staff: t.staffSec != null ? t.staffSec : x.payrollReadySec, aux: t.auxSec }; });
      extra = '<div class="detail-grid">' + stat(sec(k.actual), 'Monthly AHT') + stat(a.attSummary.calls, 'Calls handled') + stat(a.aht ? dur(a.aht.staffSec) : '—', 'Staff time') + stat(a.aht ? dur(a.aht.auxSec) : '—', 'AUX') + '</div><p class="tiny muted">Daily AHT from the "Day Wise AHT Tracker" (handling time ÷ calls). Target from the KPI sheet: ' + sec(tgtA, 0) + '.</p>';
      tables.push({ cols: [
        { key: 'd', label: 'Date', text: function (x) { return dLabel(x.d) + ' ' + dow(x.d); }, sort: function (x) { return x.d; } },
        { key: 'calls', label: 'Calls', num: true, text: function (x) { return x.calls || 0; }, sort: function (x) { return x.calls; } },
        { key: 'aht', label: 'AHT', num: true, html: function (x) { return isNum(x.aht) ? '<span class="' + (x.aht <= tgtA ? 'cell-good' : 'cell-bad') + '">' + sec(x.aht) + '</span>' : '<span class="faint">—</span>'; }, text: function (x) { return isNum(x.aht) ? x.aht.toFixed(1) : ''; }, sort: function (x) { return x.aht; } },
        { key: 'tg', label: 'Target', num: true, text: function () { return sec(tgtA, 0); }, nosort: true },
        { key: 'handle', label: 'Handling time', num: true, text: function (x) { return dur(x.handle); }, sort: function (x) { return x.handle; } },
        { key: 'staff', label: 'Staff time', num: true, text: function (x) { return dur(x.staff); }, sort: function (x) { return x.staff; } },
        { key: 'aux', label: 'AUX', num: true, text: function (x) { return dur(x.aux); }, sort: function (x) { return x.aux; } }
      ], rows: rowsA, name: 'aht_daily', foot: ['Month', String(a.attSummary.calls), sec(k.actual), sec(tgtA, 0), dur(a.attSummary.handleSec), a.aht ? dur(a.aht.staffSec) : '', a.aht ? dur(a.aht.auxSec) : ''] });
    }
    if (key === 'csat') {
      var tc = k.target;
      if (a.cfs) {
        var upTo = d.meta.sections.cfs && d.meta.sections.cfs.upTo;
        var rowsC = a.cfs.daily.filter(function (x) { return !upTo || x.d <= upTo; });
        extra = '<div class="detail-grid">' + stat(a.cfs.csat, 'CSAT (month)') + stat(a.cfs.dsat, 'DSAT (month)') + stat(pct(a.cfs.score), 'CFS score = CSAT ÷ (CSAT + DSAT)') + stat(rowsC.filter(function (x) { return x.dsat > 0; }).length, 'Days with DSAT') + '</div>';
        tables.push({ cols: [
          { key: 'd', label: 'Date', text: function (x) { return dLabel(x.d) + ' ' + dow(x.d); }, sort: function (x) { return x.d; } },
          { key: 'csat', label: 'CSAT', num: true, text: function (x) { return x.csat; }, sort: function (x) { return x.csat; } },
          { key: 'dsat', label: 'DSAT', num: true, html: function (x) { return x.dsat ? '<span class="cell-bad">' + x.dsat + '</span>' : '0'; }, text: function (x) { return x.dsat; }, sort: function (x) { return x.dsat; } },
          { key: 'score', label: 'Score', num: true, html: function (x) { return isNum(x.score) ? '<span class="' + (x.score >= tc ? 'cell-good' : 'cell-bad') + '">' + pct(x.score) + '</span>' : '<span class="faint">—</span>'; }, text: function (x) { return isNum(x.score) ? pct(x.score) : ''; }, sort: function (x) { return x.score; } }
        ], rows: rowsC, name: 'cfs_daily', foot: ['Month total', String(a.cfs.csat), String(a.cfs.dsat), pct(a.cfs.score)] });
      } else extra = '<p class="empty">No CFS data in the Day Wise CFS Tracker for this agent (KPI sheet shows "' + esc(k.actualText || '—') + '").</p>';
    }
    h += extra + tables.map(function (t, i) { return '<div class="dt" id="dt' + i + '" style="margin-top:12px"></div>'; }).join('') + ruleHtml(p, a.type);
    body.innerHTML = h;
    tables.forEach(function (t, i) { makeTable($('#dt' + i, body), { columns: t.cols, rows: t.rows, csvName: t.name + '_' + a.eid + '_' + d.meta.month, sort: 'd', dir: 1, rowClass: t.rowClass, footer: t.foot, tall: true }); });
  }

  function calendar(att, cls) {
    if (!att.length) return '';
    var by = byDate(att), first = D().meta.month + '-01', p = dParts(first);
    var days = new Date(Date.UTC(p.y, p.m + 1, 0)).getUTCDate();
    var h = '<div class="cal" style="max-width:420px;margin:6px 0">' + DOW.map(function (x) { return '<div class="dow">' + x[0] + x[1] + '</div>'; }).join('');
    for (var i = 0; i < p.w; i++) h += '<div class="day blank"></div>';
    for (var dd = 1; dd <= days; dd++) {
      var iso = D().meta.month + '-' + (dd < 10 ? '0' : '') + dd, x = by[iso];
      h += '<div class="day ' + (x ? cls(x) : '') + '" title="' + esc(iso + (x ? ' · ' + adhReason(x) + (x.shift ? ' · ' + x.shift : '') : ' · no data')) + '">' + dd + '</div>';
    }
    return h + '</div>';
  }

  // ======================================================================
  // DAY WISE AHT & CFS (Excel-like matrix)
  // ======================================================================
  function renderDaywise(v, tab) {
    tab = tab === 'aht' ? 'aht' : 'cfs';
    var d = D(), me = S.user.role === 'agent' ? S.user.eid : null;
    var sec2 = d.meta.sections[tab];
    var h = '<div class="page-head"><div class="grow"><h1>Day Wise AHT &amp; CFS</h1>' + sectionMeta([tab]) + '</div></div>' +
      '<div class="tbl-tools"><div class="tabs"><a class="tab' + (tab === 'cfs' ? ' active' : '') + '" href="#/daywise/cfs">Day Wise CFS</a><a class="tab' + (tab === 'aht' ? ' active' : '') + '" href="#/daywise/aht">Day Wise AHT</a></div>' +
      '<div class="tabs" id="mode"><button class="tab active" data-m="full">Full (like Excel)</button><button class="tab" data-m="score">' + (tab === 'cfs' ? 'Score only' : 'AHT only') + '</button></div></div>' +
      '<div class="tbl-tools"><input class="input" type="search" id="mxQ" placeholder="Search agent…"><span class="tiny muted" id="mxCnt"></span><button class="btn btn-ghost btn-sm" id="mxCsv">⬇ Export CSV</button></div>' +
      '<div class="tbl-wrap tall" id="mx"></div>' +
      '<p class="tiny muted" style="margin-top:8px">' + (tab === 'cfs' ? 'Score = CSAT ÷ (CSAT + DSAT). Green = at or above the agent\'s CSAT target, red = below. Dates shown up to the last day with data.' : 'AHT in seconds = handling time ÷ calls. Green = at or below the agent\'s AHT target from the KPI sheet, red = above. Staff = payroll ready time.') + '</p>';
    v.innerHTML = h;
    var list = d.agents.filter(function (a) { return (tab === 'cfs' ? a.cfs : a.aht) && (!me || a.eid === me); });
    var upTo = sec2 && sec2.upTo;
    var dates = list.length ? (tab === 'cfs' ? list[0].cfs.daily : list[0].aht.daily).map(function (x) { return x.d; }).filter(function (x) { return !upTo || x <= upTo; }) : [];
    var st = { q: '', sort: 'name', dir: 1, mode: 'full' };
    function agentT(a) { var k = a.kpi[tab === 'cfs' ? 'csat' : 'aht']; return k ? k.target : null; }
    function cls(a, v2) { if (!isNum(v2)) return 'cell-na'; var t = agentT(a); if (!isNum(t)) return ''; return tab === 'cfs' ? (v2 >= t ? 'cell-good' : 'cell-bad') : (v2 <= t ? 'cell-good' : 'cell-bad'); }
    function mon(a) { return tab === 'cfs' ? a.cfs.score : a.aht.aht; }
    function draw() {
      var q = st.q.toLowerCase();
      var rows = list.filter(function (a) { return !q || (a.name + ' ' + a.eid).toLowerCase().indexOf(q) >= 0; });
      rows.sort(function (x, y) {
        var a1, b1;
        if (st.sort === 'name') { a1 = x.name; b1 = y.name; return a1.localeCompare(b1) * st.dir; }
        a1 = st.sort === 'm1' ? (tab === 'cfs' ? x.cfs.csat : x.aht.staffSec) : st.sort === 'm2' ? (tab === 'cfs' ? x.cfs.dsat : x.aht.auxSec) : mon(x);
        b1 = st.sort === 'm1' ? (tab === 'cfs' ? y.cfs.csat : y.aht.staffSec) : st.sort === 'm2' ? (tab === 'cfs' ? y.cfs.dsat : y.aht.auxSec) : mon(y);
        if (!isNum(a1)) return 1; if (!isNum(b1)) return -1; return (a1 - b1) * st.dir;
      });
      var full = st.mode === 'full', sub = tab === 'cfs' ? ['CSAT', 'DSAT', 'Score'] : ['Staff', 'AUX', 'AHT'], span = full ? 3 : 1;
      var arr = function (k) { return '<span class="arr">' + (st.sort === k ? (st.dir > 0 ? '▲' : '▼') : '↕') + '</span>'; };
      var hh = '<table class="tbl matrix"><thead><tr class="grp"><th class="sticky-col nosort" rowspan="2" data-s="name" style="cursor:pointer">Agent' + arr('name') + '</th><th colspan="' + span + '" class="nosort">Monthly</th>' +
        dates.map(function (x) { return '<th colspan="' + span + '" class="nosort gl">' + dLabel(x) + '<br><span class="tiny faint">' + dow(x) + '</span></th>'; }).join('') + '</tr><tr>';
      hh += (full ? '<th class="num" data-s="m1">' + sub[0] + arr('m1') + '</th><th class="num" data-s="m2">' + sub[1] + arr('m2') + '</th>' : '') + '<th class="num" data-s="m3">' + sub[2] + arr('m3') + '</th>';
      dates.forEach(function () { hh += (full ? '<th class="num nosort gl">' + sub[0] + '</th><th class="num nosort">' + sub[1] + '</th>' : '') + '<th class="num nosort' + (full ? '' : ' gl') + '">' + sub[2] + '</th>'; });
      hh += '</tr></thead><tbody>';
      rows.forEach(function (a) {
        var byD = byDate(tab === 'cfs' ? a.cfs.daily : a.aht.daily);
        hh += '<tr class="row-link" data-eid="' + a.eid + '"><td class="sticky-col"><b>' + esc(a.name) + '</b><br><span class="tiny muted">' + esc(a.eid) + '</span></td>';
        if (tab === 'cfs') hh += (full ? '<td class="num">' + a.cfs.csat + '</td><td class="num">' + a.cfs.dsat + '</td>' : '') + '<td class="num ' + cls(a, a.cfs.score) + '">' + pct(a.cfs.score) + '</td>';
        else hh += (full ? '<td class="num">' + dur(a.aht.staffSec) + '</td><td class="num">' + dur(a.aht.auxSec) + '</td>' : '') + '<td class="num ' + cls(a, a.aht.aht) + '">' + (isNum(a.aht.aht) ? a.aht.aht.toFixed(1) : '—') + '</td>';
        dates.forEach(function (dt) {
          var x = byD[dt] || {};
          if (tab === 'cfs') hh += (full ? '<td class="num gl">' + (x.csat || '') + '</td><td class="num' + (x.dsat ? ' cell-bad' : '') + '">' + (x.dsat || '') + '</td>' : '') + '<td class="num ' + (full ? '' : 'gl ') + cls(a, x.score) + '">' + (isNum(x.score) ? pct(x.score, 1) : '-') + '</td>';
          else hh += (full ? '<td class="num gl">' + (x.staffSec ? dur(x.staffSec) : '') + '</td><td class="num">' + (x.auxSec ? dur(x.auxSec) : '') + '</td>' : '') + '<td class="num ' + (full ? '' : 'gl ') + cls(a, x.aht) + '">' + (isNum(x.aht) ? x.aht.toFixed(0) : '-') + '</td>';
        });
        hh += '</tr>';
      });
      if (!rows.length) hh += '<tr><td class="empty" colspan="' + (1 + span * (dates.length + 1)) + '">No rows</td></tr>';
      // team total
      if (rows.length > 1) {
        hh += '</tbody><tfoot><tr><td class="sticky-col">Team total</td>';
        if (tab === 'cfs') {
          var c = 0, ds = 0; rows.forEach(function (a) { c += a.cfs.csat || 0; ds += a.cfs.dsat || 0; });
          hh += (full ? '<td class="num">' + c + '</td><td class="num">' + ds + '</td>' : '') + '<td class="num">' + pct(c + ds ? c / (c + ds) : null) + '</td>';
          dates.forEach(function (dt) { var c2 = 0, d2 = 0; rows.forEach(function (a) { var x = byDate(a.cfs.daily)[dt]; if (x) { c2 += x.csat; d2 += x.dsat; } }); hh += (full ? '<td class="num gl">' + (c2 || '') + '</td><td class="num">' + (d2 || '') + '</td>' : '') + '<td class="num' + (full ? '' : ' gl') + '">' + (c2 + d2 ? pct(c2 / (c2 + d2), 1) : '-') + '</td>'; });
        } else {
          var sS = 0, sA = 0, tc2 = 0, th = 0; rows.forEach(function (a) { sS += a.aht.staffSec || 0; sA += a.aht.auxSec || 0; tc2 += a.attSummary.calls; th += a.attSummary.handleSec; });
          hh += (full ? '<td class="num">' + dur(sS) + '</td><td class="num">' + dur(sA) + '</td>' : '') + '<td class="num">' + (tc2 ? (th / tc2).toFixed(1) : '—') + '</td>';
          dates.forEach(function (dt) { var s2 = 0, a2 = 0, c3 = 0, h3 = 0; rows.forEach(function (a) { var x = byDate(a.aht.daily)[dt]; if (x) { s2 += x.staffSec; a2 += x.auxSec; } var y = byDate(a.att)[dt]; if (y) { c3 += y.calls; h3 += y.handleSec; } }); hh += (full ? '<td class="num gl">' + (s2 ? dur(s2) : '') + '</td><td class="num">' + (a2 ? dur(a2) : '') + '</td>' : '') + '<td class="num' + (full ? '' : ' gl') + '">' + (c3 ? (h3 / c3).toFixed(0) : '-') + '</td>'; });
        }
        hh += '</tr></tfoot>';
      } else hh += '</tbody>';
      hh += '</table>';
      $('#mx').innerHTML = hh;
      $('#mxCnt').textContent = rows.length + ' agent' + (rows.length === 1 ? '' : 's') + ' · ' + dates.length + ' days';
      st.rows = rows;
    }
    $('#mx').addEventListener('click', function (e) {
      var th = e.target.closest('[data-s]'); if (th) { var k = th.getAttribute('data-s'); if (st.sort === k) st.dir = -st.dir; else { st.sort = k; st.dir = k === 'name' ? 1 : -1; } draw(); return; }
      var tr = e.target.closest('tr[data-eid]'); if (tr) go('#/agent/' + tr.getAttribute('data-eid') + '/' + (tab === 'cfs' ? 'csat' : 'aht'));
    });
    $('#mxQ').addEventListener('input', function () { st.q = this.value; draw(); });
    $('#mode').addEventListener('click', function (e) { var b = e.target.closest('[data-m]'); if (!b) return; st.mode = b.getAttribute('data-m'); document.querySelectorAll('#mode .tab').forEach(function (x) { x.classList.toggle('active', x === b); }); draw(); });
    $('#mxCsv').onclick = function () {
      var sub = tab === 'cfs' ? ['CSAT', 'DSAT', 'Score'] : ['Staff', 'AUX', 'AHT'];
      var head = ['EID', 'Agent'].concat(sub.map(function (s) { return 'Monthly ' + s; }));
      dates.forEach(function (dt) { sub.forEach(function (s) { head.push(dt + ' ' + s); }); });
      var out = [head];
      (st.rows || []).forEach(function (a) {
        var r = [a.eid, a.name], by = byDate(tab === 'cfs' ? a.cfs.daily : a.aht.daily);
        if (tab === 'cfs') r.push(a.cfs.csat, a.cfs.dsat, isNum(a.cfs.score) ? (a.cfs.score * 100).toFixed(2) + '%' : '-');
        else r.push(dur(a.aht.staffSec), dur(a.aht.auxSec), isNum(a.aht.aht) ? a.aht.aht.toFixed(2) : '-');
        dates.forEach(function (dt) { var x = by[dt] || {}; if (tab === 'cfs') r.push(x.csat || 0, x.dsat || 0, isNum(x.score) ? (x.score * 100).toFixed(2) + '%' : '-'); else r.push(dur(x.staffSec || 0), dur(x.auxSec || 0), isNum(x.aht) ? x.aht.toFixed(2) : '-'); });
        out.push(r);
      });
      downloadCSV('day_wise_' + tab + '_' + d.meta.month, out);
    };
    draw();
  }

  // ======================================================================
  // OVERALL & WEEKLY CFS / AHT
  // ======================================================================
  function renderWeekly(v) {
    var d = D(), me = S.user.role === 'agent' ? S.user.eid : null, weeks = d.meta.weeks || [];
    var list = d.agents.filter(function (a) { return (!me || a.eid === me) && (a.cfs || a.aht || a.att.length); });
    var wk = function (a, n) { return (a.weekly || []).filter(function (w) { return w.week === n; })[0]; };
    var h = '<div class="page-head"><div class="grow"><h1>Overall &amp; Weekly CFS / AHT</h1>' + sectionMeta(['cfs', 'aht']) + '</div></div>';
    // team week cards
    h += '<div class="section"><div class="section-title"><h2>' + (me ? 'My weeks' : 'Team by week') + '</h2><span class="tiny muted">W1 = 1–7, W2 = 8–14, W3 = 15–21, W4 = 22–28, W5 = 29–end</span></div><div class="grid g-tiles stagger">';
    var tcs = d.agents.filter(function (a) { return !me || a.eid === me; });
    var cfsT = tcs.map(function (a) { return a.kpi.csat && a.kpi.csat.target; }).filter(isNum)[0] || 0.9;
    weeks.forEach(function (w) {
      var c = 0, ds = 0, calls = 0, hd = 0;
      tcs.forEach(function (a) { var x = wk(a, w.week); if (x) { c += x.csat; ds += x.dsat; calls += x.calls; hd += x.handleSec; } });
      var cf = c + ds ? c / (c + ds) : null, ah = calls ? hd / calls : null;
      h += '<div class="card glass tile"><div class="t-label">W' + w.week + ' · ' + dLabel(w.from) + ' – ' + dLabel(w.to) + '</div><div class="t-value" style="font-size:22px">' + (isNum(cf) ? '<span class="' + (cf >= cfsT ? 'cell-good' : 'cell-bad') + '">' + pct(cf, 1) + '</span>' : '—') + ' <span class="tiny muted">CFS</span></div><div class="t-sub">AHT <b>' + (isNum(ah) ? sec(ah) : '—') + '</b> · ' + calls + ' calls · ' + c + ' CSAT / ' + ds + ' DSAT</div><div class="bar ' + (isNum(cf) ? (cf >= cfsT ? 'good' : 'bad') : '') + '"><i data-w="' + (isNum(cf) ? Math.round(cf * 100) : 0) + '%"></i></div></div>';
    });
    h += '</div></div>';
    h += '<div class="section"><div class="section-title"><h2>Overall (month)</h2></div><div id="tOverall"></div></div>';
    h += '<div class="section"><div class="section-title"><h2>Week Wise CFS</h2><span class="tiny muted">CFS % = CSAT ÷ (CSAT + DSAT) per week</span></div><div id="tWcfs"></div></div>';
    h += '<div class="section"><div class="section-title"><h2>Week Wise AHT</h2><span class="tiny muted">AHT = handling time ÷ calls per week (Attendance sheet)</span></div><div id="tWaht"></div></div>';
    v.innerHTML = h;
    var nameCol = { key: 'name', label: 'Agent', sticky: true, html: function (a) { return '<b>' + esc(a.name) + '</b><br><span class="tiny muted">' + esc(a.eid) + '</span>'; }, text: function (a) { return a.name; } };
    var tC = function (a) { return a.kpi.csat ? a.kpi.csat.target : null; }, tA = function (a) { return a.kpi.aht ? a.kpi.aht.target : null; };
    makeTable($('#tOverall'), { rows: list, csvName: 'overall_cfs_aht_' + d.meta.month, sort: 'name', onRow: function (a) { go('#/agent/' + a.eid); }, columns: [nameCol,
      { key: 'type', label: 'Type', text: function (a) { return a.type === 'ojt' ? 'OJT' : 'Regular'; } },
      { key: 'csat', label: 'CSAT', num: true, text: function (a) { return a.cfs ? a.cfs.csat : '—'; }, sort: function (a) { return a.cfs ? a.cfs.csat : null; } },
      { key: 'dsat', label: 'DSAT', num: true, text: function (a) { return a.cfs ? a.cfs.dsat : '—'; }, sort: function (a) { return a.cfs ? a.cfs.dsat : null; } },
      { key: 'cfs', label: 'CFS %', num: true, html: function (a) { return a.cfs && isNum(a.cfs.score) ? '<span class="' + (!isNum(tC(a)) ? '' : a.cfs.score >= tC(a) ? 'cell-good' : 'cell-bad') + '">' + pct(a.cfs.score) + '</span>' : '—'; }, text: function (a) { return a.cfs ? pct(a.cfs.score) : ''; }, sort: function (a) { return a.cfs ? a.cfs.score : null; } },
      { key: 'cfst', label: 'CFS status', html: function (a) { var k = a.kpi.csat; return k ? pill(k.status, statusText(k)) : '—'; }, text: function (a) { return a.kpi.csat ? statusText(a.kpi.csat) : ''; } },
      { key: 'aht', label: 'AHT', num: true, html: function (a) { var v2 = a.kpi.aht && a.kpi.aht.actual; return isNum(v2) ? '<span class="' + (!isNum(tA(a)) ? '' : v2 <= tA(a) ? 'cell-good' : 'cell-bad') + '">' + sec(v2) + '</span>' : '—'; }, text: function (a) { return a.kpi.aht && isNum(a.kpi.aht.actual) ? a.kpi.aht.actual.toFixed(1) : ''; }, sort: function (a) { return a.kpi.aht ? a.kpi.aht.actual : null; } },
      { key: 'ahtt', label: 'AHT target', num: true, text: function (a) { return isNum(tA(a)) ? sec(tA(a), 0) : '—'; }, sort: tA },
      { key: 'ahts', label: 'AHT status', html: function (a) { var k = a.kpi.aht; return k ? pill(k.status, statusText(k)) : '—'; }, text: function (a) { return a.kpi.aht ? statusText(a.kpi.aht) : ''; } },
      { key: 'staff', label: 'Staff time', num: true, text: function (a) { return a.aht ? dur(a.aht.staffSec) : '—'; }, sort: function (a) { return a.aht ? a.aht.staffSec : null; } },
      { key: 'aux', label: 'AUX', num: true, text: function (a) { return a.aht ? dur(a.aht.auxSec) : '—'; }, sort: function (a) { return a.aht ? a.aht.auxSec : null; } },
      { key: 'calls', label: 'Calls', num: true, text: function (a) { return a.attSummary.calls; }, sort: function (a) { return a.attSummary.calls; } }
    ] });
    var wcols = function (kind) {
      var cols = [nameCol];
      weeks.forEach(function (w) {
        cols.push({ key: 'w' + w.week, label: 'W' + w.week + ' (' + dLabel(w.from).slice(0, 2) + '–' + dLabel(w.to).slice(0, 2) + ')', num: true,
          html: function (a) { var x = wk(a, w.week); if (!x) return '<span class="faint">—</span>'; if (kind === 'cfs') return isNum(x.cfs) ? '<span class="' + (!isNum(tC(a)) ? '' : x.cfs >= tC(a) ? 'cell-good' : 'cell-bad') + '" title="' + x.csat + ' CSAT / ' + x.dsat + ' DSAT">' + pct(x.cfs, 1) + '</span><br><span class="tiny faint">' + x.csat + '/' + x.dsat + '</span>' : '<span class="faint">—</span>'; return isNum(x.aht) ? '<span class="' + (!isNum(tA(a)) ? '' : x.aht <= tA(a) ? 'cell-good' : 'cell-bad') + '">' + sec(x.aht) + '</span><br><span class="tiny faint">' + x.calls + ' calls</span>' : '<span class="faint">—</span>'; },
          text: function (a) { var x = wk(a, w.week); return x ? (kind === 'cfs' ? (isNum(x.cfs) ? pct(x.cfs) : '') : (isNum(x.aht) ? x.aht.toFixed(1) : '')) : ''; },
          sort: function (a) { var x = wk(a, w.week); return x ? x[kind] : null; } });
      });
      cols.push(kind === 'cfs' ? { key: 'm', label: 'Month', num: true, html: function (a) { return a.cfs && isNum(a.cfs.score) ? '<b>' + pct(a.cfs.score) + '</b>' : '—'; }, text: function (a) { return a.cfs ? pct(a.cfs.score) : ''; }, sort: function (a) { return a.cfs ? a.cfs.score : null; } }
        : { key: 'm', label: 'Month', num: true, html: function (a) { return isNum(a.attSummary.aht) ? '<b>' + sec(a.attSummary.aht) + '</b>' : '—'; }, text: function (a) { return isNum(a.attSummary.aht) ? a.attSummary.aht.toFixed(1) : ''; }, sort: function (a) { return a.attSummary.aht; } });
      return cols;
    };
    makeTable($('#tWcfs'), { rows: list.filter(function (a) { return a.cfs; }), columns: wcols('cfs'), csvName: 'week_wise_cfs_' + d.meta.month, sort: 'name', onRow: function (a) { go('#/agent/' + a.eid + '/csat'); } });
    makeTable($('#tWaht'), { rows: list.filter(function (a) { return a.attSummary.calls > 0; }), columns: wcols('aht'), csvName: 'week_wise_aht_' + d.meta.month, sort: 'name', onRow: function (a) { go('#/agent/' + a.eid + '/aht'); } });
    FX.countUp(v);
  }

  // ---------- public ----------
  window.App = {
    photoErr: photoErr,
    tlErr: tlErr,
    data: function () { return S.data; },
    setData: function (json, opt) {
      S.data = json; S.local = !!(opt && opt.local);
      if (!S.user) return;
      $('#topMonth').textContent = (json.meta.monthLabel || '') + ' · up to ' + dLabel(json.meta.dataUpTo);
      S.pageKey = null; onRoute(true);
      toast(S.local ? 'New data shown on this device only' : 'Data published ✔');
    }
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
