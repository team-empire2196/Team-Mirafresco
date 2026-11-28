/*
 * updater.js - "Update Data" panel (admins only).
 * 1. Choose the Excel file, type the Excel password.
 * 2. The browser decrypts + reads it (nothing is uploaded except the final JSON).
 * 3. Preview: month, agents found, warnings.  4. Confirm -> publish data/dashboard.json to GitHub.
 * The GitHub token is asked once and stored on THIS device only, encrypted with AES-GCM using a
 * key derived (PBKDF2, 250k rounds) from the Excel password. Inputs are cleared after use.
 */
(function () {
  'use strict';
  var C = window.APP_CONFIG || {};
  var TOKEN_KEY = 'te_gh_token_v1', REPO_KEY = 'te_repo_v1';
  var loaded = null;

  function loadScript(src) {
    return new Promise(function (res, rej) {
      if (document.querySelector('script[data-src="' + src + '"]')) return res();
      var s = document.createElement('script'); s.src = src; s.async = true; s.setAttribute('data-src', src);
      s.onload = res; s.onerror = function () { rej(new Error('Could not load ' + src + ' (check your internet connection).')); };
      document.head.appendChild(s);
    });
  }
  function ensureLibs() {
    if (!loaded) loaded = loadScript('assets/vendor/xlsx.full.min.js').then(function () { return loadScript('assets/vendor/fflate.min.js'); }).then(function () { return loadScript('assets/js/parser.js'); });
    return loaded;
  }

  // ---------- token encryption (AES-GCM + PBKDF2) ----------
  function b64e(u8) { var s = ''; for (var i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); }
  function b64d(s) { var b = atob(s), u = new Uint8Array(b.length); for (var i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; }
  async function deriveKey(pass, salt) {
    var base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: salt, iterations: 250000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  async function saveToken(token, pass) {
    var salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
    var key = await deriveKey(pass, salt);
    var ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, key, new TextEncoder().encode(token)));
    try { localStorage.setItem(TOKEN_KEY, JSON.stringify({ s: b64e(salt), i: b64e(iv), c: b64e(ct) })); } catch (e) {}
  }
  async function loadToken(pass) {
    var raw; try { raw = localStorage.getItem(TOKEN_KEY); } catch (e) { return null; }
    if (!raw) return null;
    try {
      var o = JSON.parse(raw), key = await deriveKey(pass, b64d(o.s));
      var pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64d(o.i) }, key, b64d(o.c));
      return new TextDecoder().decode(pt);
    } catch (e) { return null; }
  }
  function hasToken() { try { return !!localStorage.getItem(TOKEN_KEY); } catch (e) { return false; } }
  function forgetToken() { try { localStorage.removeItem(TOKEN_KEY); } catch (e) {} }
  function repoSettings() {
    var g = Object.assign({}, C.github || {});
    try { var o = JSON.parse(localStorage.getItem(REPO_KEY) || 'null'); if (o) Object.assign(g, o); } catch (e) {}
    return g;
  }

  // ---------- GitHub contents API ----------
  async function gh(url, token, opts) {
    opts = opts || {};
    var r = await fetch(url, { method: opts.method || 'GET', headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': 'application/json' }, body: opts.body ? JSON.stringify(opts.body) : undefined, cache: 'no-store' });
    var j = null; try { j = await r.json(); } catch (e) {}
    return { status: r.status, json: j };
  }
  async function publish(json, token, repo, log) {
    var base = 'https://api.github.com/repos/' + encodeURIComponent(repo.owner) + '/' + encodeURIComponent(repo.repo) + '/contents/' + repo.path.split('/').map(encodeURIComponent).join('/');
    log('Connecting to GitHub (' + repo.owner + '/' + repo.repo + ', branch ' + repo.branch + ')...');
    var cur = await gh(base + '?ref=' + encodeURIComponent(repo.branch), token);
    if (cur.status === 401) throw new Error('GitHub token is not valid (401). Create a new token and try again.');
    if (cur.status === 403) throw new Error('GitHub refused access (403). The token needs "Contents: Read and write" for this repository.');
    if (cur.status !== 200 && cur.status !== 404) throw new Error('GitHub error ' + cur.status + ': ' + ((cur.json && cur.json.message) || ''));
    var sha = cur.status === 200 && cur.json ? cur.json.sha : undefined;
    var content = b64e(new TextEncoder().encode(JSON.stringify(json)));
    var msg = 'Update dashboard data: ' + (json.meta.monthLabel || '') + ' up to ' + (json.meta.dataUpTo || '');
    log('Uploading data (' + Math.round(content.length * 0.75 / 1024) + ' KB)...');
    var put = await gh(base, token, { method: 'PUT', body: { message: msg, content: content, branch: repo.branch, sha: sha } });
    if (put.status === 409) { // someone else updated in between: retry once with the new sha
      cur = await gh(base + '?ref=' + encodeURIComponent(repo.branch), token);
      put = await gh(base, token, { method: 'PUT', body: { message: msg, content: content, branch: repo.branch, sha: cur.json && cur.json.sha } });
    }
    if (put.status === 404) throw new Error('Repository or branch not found (404). Check owner / repo / branch, and that the token can access this repository.');
    if (put.status === 401 || put.status === 403) throw new Error('GitHub refused the upload (' + put.status + '). The token needs "Contents: Read and write" permission for this repository.');
    if (put.status !== 200 && put.status !== 201) throw new Error('GitHub error ' + put.status + ': ' + ((put.json && put.json.message) || ''));
    return put.json && put.json.commit ? put.json.commit.html_url : null;
  }

  // ---------- panel ----------
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  function open() {
    var repo = repoSettings();
    var root = document.getElementById('modalRoot');
    var wrap = document.createElement('div');
    wrap.className = 'modal'; wrap.setAttribute('role', 'dialog'); wrap.setAttribute('aria-modal', 'true');
    wrap.innerHTML =
      '<div class="sheet" style="max-width:640px">' +
      '<div class="sheet-head"><h2>⬆ Update Data</h2><button class="icon-btn" data-close aria-label="Close">✕</button></div>' +
      '<p class="small muted" style="margin-top:0">Choose this month\'s KPI Excel (same layout), type its password and press <b>Read file</b>. You will see a preview before anything is published.</p>' +
      '<label class="field"><span>1. Excel file (.xlsx)</span><input type="file" id="upFile" accept=".xlsx,.xlsm,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"></label>' +
      '<label class="field"><span>2. Excel password</span><input type="password" id="upPass" autocomplete="off" placeholder="Leave empty if the file has no password"></label>' +
      '<button class="btn btn-primary btn-block" id="upRead">Read file</button>' +
      '<div class="log" id="upLog" hidden></div>' +
      '<div id="upPreview"></div>' +
      '<details id="ghSettings" class="small" style="margin-top:12px"><summary class="muted" style="cursor:pointer">GitHub settings (where the data is published)</summary>' +
      '<div class="grid" style="grid-template-columns:1fr 1fr;margin-top:10px">' +
      '<label class="field"><span>Owner (GitHub user)</span><input id="ghOwner" value="' + esc(repo.owner) + '" placeholder="your-github-name"></label>' +
      '<label class="field"><span>Repository</span><input id="ghRepo" value="' + esc(repo.repo) + '" placeholder="team-dashboard"></label>' +
      '<label class="field"><span>Branch</span><input id="ghBranch" value="' + esc(repo.branch || 'main') + '"></label>' +
      '<label class="field"><span>Data file path</span><input id="ghPath" value="' + esc(repo.path || 'data/dashboard.json') + '"></label></div>' +
      '<p class="tiny muted">Token saved on this device: <b id="tokState">' + (hasToken() ? 'yes (encrypted)' : 'no') + '</b> <button class="btn btn-ghost btn-sm" id="tokForget" type="button">Forget token</button></p></details>' +
      '</div>';
    root.appendChild(wrap);
    var $ = function (id) { return wrap.querySelector('#' + id); };
    var parsed = null;
    var logEl = $('upLog');
    function log(m, cls) { logEl.hidden = false; var d = document.createElement('div'); if (cls) d.className = cls; d.textContent = m; logEl.appendChild(d); logEl.scrollTop = logEl.scrollHeight; }
    function close() { $('upPass').value = ''; var t = wrap.querySelector('#upToken'); if (t) t.value = ''; wrap.remove(); document.removeEventListener('keydown', onKey); }
    function onKey(e) { if (e.key === 'Escape') close(); }
    document.addEventListener('keydown', onKey);
    wrap.addEventListener('click', function (e) { if (e.target === wrap || e.target.closest('[data-close]')) close(); });
    $('tokForget').onclick = function () { forgetToken(); $('tokState').textContent = 'no'; };
    function saveRepo() {
      var o = { owner: $('ghOwner').value.trim(), repo: $('ghRepo').value.trim(), branch: $('ghBranch').value.trim() || 'main', path: $('ghPath').value.trim() || 'data/dashboard.json' };
      try { localStorage.setItem(REPO_KEY, JSON.stringify(o)); } catch (e) {}
      return o;
    }

    $('upRead').onclick = async function () {
      var f = $('upFile').files[0];
      if (!f) { log('Please choose the Excel file first.', 'err'); return; }
      var btn = this; btn.disabled = true; logEl.innerHTML = ''; $('upPreview').innerHTML = ''; parsed = null;
      try {
        log('Loading reader...'); await ensureLibs();
        log('Reading "' + f.name + '" (' + (f.size / 1048576).toFixed(1) + ' MB)...');
        var buf = new Uint8Array(await f.arrayBuffer());
        var plain = await window.TEDecrypt.decryptWorkbook(buf, $('upPass').value, function (m) { log(m); });
        log('Opened. Reading sheets...');
        await new Promise(function (r) { setTimeout(r, 30); });
        parsed = window.TEParser.parseWorkbookBytes(plain, { fileName: f.name, log: function (m) { log(m); } });
        log('Done: ' + parsed.agents.length + ' agents, ' + (parsed.meta.monthLabel || '?') + ', data up to ' + (parsed.meta.dataUpTo || '?'), 'ok');
        renderPreview(parsed);
      } catch (e) {
        var msg = e && e.message ? e.message : String(e);
        if (e && e.code === 'LAYOUT') msg = 'Unrecognized layout: ' + msg;
        log('✖ ' + msg, 'err');
      } finally { btn.disabled = false; }
    };

    function renderPreview(d) {
      var m = d.meta, reg = d.agents.filter(function (a) { return a.type === 'regular'; }).length, ojt = d.agents.length - reg;
      var withData = d.agents.filter(function (a) { return a.hasData; }).length;
      var cur = window.App && window.App.data && window.App.data();
      var tokenNeeded = !hasToken();
      $('upPreview').innerHTML =
        '<div class="preview"><b>Preview</b>' +
        '<div class="detail-grid" style="margin:10px 0 6px">' +
        '<div class="stat"><b>' + esc(m.monthLabel || '?') + '</b><span>Month</span></div>' +
        '<div class="stat"><b>' + esc(m.dataUpTo || '?') + '</b><span>Data up to</span></div>' +
        '<div class="stat"><b>' + d.agents.length + '</b><span>Agents (' + reg + ' regular, ' + ojt + ' OJT)</span></div>' +
        '<div class="stat"><b>' + withData + '</b><span>With KPI scores</span></div></div>' +
        (cur && cur.meta ? '<p class="tiny muted">Currently published: ' + esc(cur.meta.monthLabel) + ', up to ' + esc(cur.meta.dataUpTo) + ' (' + cur.agents.length + ' agents)</p>' : '') +
        (m.warnings.length ? '<details class="notes" open><summary>' + m.warnings.length + ' warning(s) — please read</summary><ul>' + m.warnings.map(function (w) { return '<li>' + esc(w) + '</li>'; }).join('') + '</ul></details>' : '<p class="small" style="color:var(--good)">✔ No warnings.</p>') +
        (tokenNeeded ? '<label class="field"><span>GitHub token (first time only — saved encrypted on this device)</span><input type="password" id="upToken" autocomplete="off" placeholder="github_pat_..."></label>' : '') +
        '<div class="grid" style="grid-template-columns:1fr 1fr;gap:8px">' +
        '<button class="btn btn-ghost" id="upLocal">View on this device only</button>' +
        '<button class="btn btn-primary" id="upPublish">Confirm &amp; publish for everyone</button></div></div>';
      $('upLocal').onclick = function () { window.App.setData(parsed, { local: true }); log('Showing the new data on this device only (not published). Refreshing the page goes back to the published data.', 'warn'); close(); };
      $('upPublish').onclick = async function () {
        var btn = this; btn.disabled = true;
        try {
          var repo = saveRepo();
          if (!repo.owner || !repo.repo) { log('Open "GitHub settings" below and fill in Owner and Repository first.', 'err'); $('ghSettings').open = true; btn.disabled = false; return; }
          var pass = $('upPass').value;
          var token = null;
          var tIn = wrap.querySelector('#upToken');
          if (tIn && tIn.value.trim()) { token = tIn.value.trim(); }
          else {
            if (!pass) { log('Type the Excel password again (it unlocks the saved GitHub token).', 'err'); btn.disabled = false; return; }
            token = await loadToken(pass);
            if (!token) {
              log('Saved token could not be unlocked with this password (password changed?). Please paste the GitHub token again.', 'warn');
              forgetToken(); renderPreview(parsed); return;
            }
          }
          var url = await publish(parsed, token, repo, function (m) { log(m); });
          if (tIn && tIn.value.trim() && pass) { await saveToken(token, pass); log('GitHub token saved on this device (encrypted with your Excel password).', 'ok'); }
          else if (tIn && tIn.value.trim() && !pass) log('Token not saved (no Excel password to encrypt it with).', 'warn');
          token = null;
          log('✔ Published! Everyone will see the new data in about 1–2 minutes (GitHub Pages refresh).', 'ok');
          if (url) log('Commit: ' + url);
          window.App.setData(parsed, { local: false });
          $('upPass').value = ''; if (tIn) tIn.value = '';
          btn.textContent = 'Published ✔';
        } catch (e) { log('✖ ' + (e.message || e), 'err'); btn.disabled = false; }
      };
    }
  }

  window.Updater = { open: open, publish: publish, saveToken: saveToken, loadToken: loadToken };
})();
