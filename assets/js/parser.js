/*
 * parser.js - Turns the team KPI workbook into dashboard.json.
 * Runs in the browser (Update Data) and in Node (scripts/build-data.js) - same code, same output.
 *
 * Rules:
 *  - Sheets and columns are found by HEADER TEXT, not by position or sheet name,
 *    so small layout / sheet-name changes between months keep working.
 *  - Numbers come from the values Excel already calculated (KPI sheet = source of truth).
 *    Nothing is re-scored here; only day/week roll-ups are summed from the raw rows.
 *  - Agents are matched by Employee ID where a sheet has one, otherwise by normalized
 *    name (exactly how the KPI sheet's own VLOOKUPs work).
 */
(function (root) {
  'use strict';
  var XLSX = root.XLSX, fflate = root.fflate;
  if (typeof module !== 'undefined' && module.exports && typeof require === 'function') {
    try { XLSX = XLSX || require('xlsx'); } catch (e) {}
    try { fflate = fflate || require('fflate'); } catch (e) {}
  }

  var PARSER_VERSION = '1.0.0';
  var MAX_SHEET_BYTES = 60 * 1024 * 1024; // sheets bigger than this (raw dumps) are skipped

  // ---------- small helpers ----------
  function norm(s) { return String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9%]+/g, ' ').trim(); }
  function key(s) { return norm(s).replace(/[^a-z0-9]/g, ''); }
  function nameKey(s) { return String(s == null ? '' : s).toLowerCase().replace(/[^a-z]+/g, ' ').trim(); }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function num(v) {
    if (isNum(v)) return v;
    if (typeof v === 'string' && /^\s*-?\d+(\.\d+)?\s*%?\s*$/.test(v)) { var n = parseFloat(v); return /%/.test(v) ? n / 100 : n; }
    return null;
  }
  function txt(v) { return v == null ? null : String(v).trim(); }
  function r4(v) { return isNum(v) ? Math.round(v * 1e6) / 1e6 : v; }
  function secs(daysFrac) { return isNum(daysFrac) ? Math.round(daysFrac * 86400) : null; }
  var date1904 = false;
  function serialToISO(v) {
    if (!isNum(v)) return null;
    var ms = Math.round((v + (date1904 ? 1462 : 0) - 25569) * 86400000);
    var d = new Date(ms); return d.toISOString().slice(0, 10);
  }
  function serialToTime(v) {
    if (!isNum(v)) return null;
    var s = Math.round((v - Math.floor(v)) * 86400) % 86400;
    var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
    return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m + ':' + (x < 10 ? '0' : '') + x;
  }
  function isDateSerial(v) { return isNum(v) && v > 30000 && v < 80000; }
  var MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

  // ---------- workbook loading (skip huge raw sheets before parsing) ----------
  function readXml(files, path) { return files[path] ? new TextDecoder('utf-8').decode(files[path]) : null; }

  function loadWorkbook(zipBytes, log) {
    log = log || function () {};
    var u8 = zipBytes instanceof Uint8Array ? zipBytes : new Uint8Array(zipBytes);
    var meta = fflate.unzipSync(u8, { filter: function (f) { return /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels)$/.test(f.name); } });
    var wbXml = readXml(meta, 'xl/workbook.xml'), relXml = readXml(meta, 'xl/_rels/workbook.xml.rels');
    if (!wbXml || !relXml) throw Object.assign(new Error('This file does not look like an Excel workbook (.xlsx).'), { code: 'NOT_EXCEL' });
    var rels = {};
    relXml.replace(/<Relationship\b[^>]*>/g, function (tag) {
      var id = /Id="([^"]+)"/.exec(tag), t = /Target="([^"]+)"/.exec(tag);
      if (id && t) rels[id[1]] = t[1].replace(/^\/?xl\//, '').replace(/^\//, '');
      return tag;
    });
    var sheets = [];
    wbXml.replace(/<sheet\b[^>]*>/g, function (tag) {
      var n = /name="([^"]+)"/.exec(tag), rid = /r:id="([^"]+)"/.exec(tag);
      if (n && rid) sheets.push({ name: n[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'"), path: 'xl/' + rels[rid[1]] });
      return tag;
    });
    var sizes = {};
    fflate.unzipSync(u8, { filter: function (f) { sizes[f.name] = f.originalSize; return false; } });
    var skipped = [];
    var skipPaths = {};
    sheets.forEach(function (s) {
      var k = key(s.name);
      var rawCfs = k === 'cfs' || (/cfs/.test(k) && /raw/.test(k));
      if (rawCfs || (sizes[s.path] || 0) > MAX_SHEET_BYTES) { skipPaths[s.path] = true; skipped.push(s.name); }
    });
    log('Sheets found: ' + sheets.map(function (s) { return s.name; }).join(', '));
    if (skipped.length) log('Skipping large raw sheet(s): ' + skipped.join(', '));
    var keepRe = /^(\[Content_Types\]\.xml|_rels\/|docProps\/|xl\/(workbook\.xml|_rels\/workbook|styles\.xml|sharedStrings\.xml|theme\/|worksheets\/sheet\d+\.xml))/;
    var files = fflate.unzipSync(u8, { filter: function (f) { return keepRe.test(f.name) && !skipPaths[f.name]; } });
    var empty = new TextEncoder().encode('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData/></worksheet>');
    Object.keys(skipPaths).forEach(function (p) { files[p] = empty; });
    // drop references to parts we removed so SheetJS does not look for them
    var ct = readXml(files, '[Content_Types].xml');
    if (ct) files['[Content_Types].xml'] = new TextEncoder().encode(ct.replace(/<Override\b[^>]*PartName="\/(?!xl\/(workbook|styles|sharedStrings|theme|worksheets)|docProps|_rels)[^"]*"[^>]*\/>/g, ''));
    var small = fflate.zipSync(files, { level: 0 });
    var wanted = sheets.filter(function (s) { return !skipPaths[s.path]; }).map(function (s) { return s.name; });
    var wb = XLSX.read(small, { type: 'array', cellFormula: true, cellDates: false, cellStyles: false, cellNF: false, sheets: wanted });
    date1904 = !!(wb.Workbook && wb.Workbook.WBProps && wb.Workbook.WBProps.date1904);
    return { wb: wb, sheetNames: sheets.map(function (s) { return s.name; }), skipped: skipped };
  }

  // grid[r][c] = value (0-based). Errors become strings like '#N/A'.
  function toGrid(ws) {
    if (!ws || !ws['!ref']) return { grid: [], f: {} };
    var rg = XLSX.utils.decode_range(ws['!ref']), grid = [], f = {};
    for (var R = 0; R <= rg.e.r; R++) {
      var row = new Array(rg.e.c + 1);
      for (var C = 0; C <= rg.e.c; C++) {
        var cell = ws[XLSX.utils.encode_cell({ r: R, c: C })];
        if (!cell) { row[C] = null; continue; }
        if (cell.f) f[R + ',' + C] = cell.f;
        row[C] = cell.t === 'e' ? (cell.w || '#ERR') : (cell.v === undefined ? null : cell.v);
      }
      grid.push(row);
    }
    // merged ranges: Excel only shows the top-left cell; hidden leftovers underneath are ignored
    (ws['!merges'] || []).forEach(function (m) {
      for (var r = m.s.r; r <= m.e.r && r < grid.length; r++) for (var c = m.s.c; c <= m.e.c; c++) {
        if (r === m.s.r && c === m.s.c) continue;
        grid[r][c] = null;
      }
    });
    return { grid: grid, f: f };
  }

  // find a header row: every matcher must match some cell in the row.
  function findHeader(grid, matchers, opts) {
    opts = opts || {};
    var out = [], maxR = Math.min(grid.length, opts.maxRow || 40);
    for (var r = 0; r < maxR; r++) {
      var row = grid[r] || [], hit = {};
      var ok = matchers.every(function (m, i) {
        for (var c = (opts.fromCol || 0); c < row.length; c++) {
          if (row[c] != null && typeof row[c] === 'string' && m.test(norm(row[c]))) { if (hit[i] === undefined) hit[i] = c; return true; }
        }
        return false;
      });
      if (ok) out.push({ row: r, cols: hit });
    }
    return out;
  }
  // columns of a block: from startCol to the right until a blank header cell
  function blockCols(grid, r, startCol) {
    var row = grid[r], cols = {}, list = [];
    for (var c = startCol; c < row.length; c++) {
      if (row[c] == null || String(row[c]).trim() === '') break;
      list.push({ c: c, h: norm(row[c]) });
    }
    list.forEach(function (x) { if (cols[x.h] === undefined) cols[x.h] = x.c; });
    return { cols: cols, list: list };
  }
  function pick(block, re) { for (var i = 0; i < block.list.length; i++) if (re.test(block.list[i].h)) return block.list[i].c; return -1; }
  function titleAbove(grid, r, c) {
    for (var rr = r - 1; rr >= Math.max(0, r - 3); rr--) {
      var row = grid[rr] || [];
      for (var cc = c; cc <= c + 2 && cc < row.length; cc++) if (typeof row[cc] === 'string' && row[cc].trim().length > 6) return row[cc].trim();
    }
    return null;
  }
  function monthInText(s) {
    var t = String(s || '').toLowerCase();
    for (var i = 0; i < 12; i++) { if (t.indexOf(MONTHS[i]) >= 0 || new RegExp('\\b' + MONTHS[i].slice(0, 3) + '\\b').test(t)) return i; }
    return -1;
  }

  // ---------- KPI parameter catalogue (labels / formats; values always from the sheet) ----------
  var PARAMS = [
    { key: 'ce', label: 'Critical Error', short: 'CE', re: /critical/, fmt: 'pct', lowerBetter: true },
    { key: 'empathy', label: 'Empathy', short: 'Empathy', re: /empathy|emapthy/, fmt: 'pct' },
    { key: 'fcr', label: 'First Call Resolution', short: 'FCR', re: /fcr|first call/, fmt: 'pct' },
    { key: 'escalation', label: 'Complaint Escalation Accuracy', short: 'Escalation', re: /escalation/, fmt: 'pct' },
    { key: 'sd', label: 'Service Delivery', short: 'Service Delivery', re: /service delivery/, fmt: 'int', lowerBetter: true },
    { key: 'adherence', label: 'Schedule Adherence', short: 'Adherence', re: /schedule adherence|^adherence/, fmt: 'pct' },
    { key: 'lhc', label: 'Login Hour Compliance', short: 'Login Hour', re: /login hour|login compliance/, fmt: 'pct' },
    { key: 'aht', label: 'AHT', short: 'AHT', re: /^aht$/, fmt: 'sec', lowerBetter: true },
    { key: 'csat', label: 'CSAT / CFS', short: 'CSAT', re: /^csat$|^cfs$|csat|cfs/, fmt: 'pct' },
    { key: 'break', label: 'Break Time', short: 'Break', re: /break/, fmt: 'pct', lowerBetter: true },
    { key: 'dkb', label: 'DKB Attendance', short: 'DKB', re: /dkb/, fmt: 'pct' },
    { key: 'quiz', label: 'Quiz Score', short: 'Quiz', re: /quiz/, fmt: 'pct' }
  ];
  // Targets that have no "Target" column in the KPI sheet; taken from the KPI sheet's own formulas:
  //   Break: =IF(AK<=100%,0.2,0)   DKB: =IF(AN>=95%,+5%,...)   Quiz: =IF(AP>=95%,+5%,...)
  var FORMULA_TARGETS = { 'break': { value: 1, text: '≤ 100%' }, dkb: { value: 0.95, text: '≥ 95%' }, quiz: { value: 0.95, text: '≥ 95%' } };

  function colLetter(c) { return XLSX.utils.encode_col(c); }
  function refsIn(formula) {
    var out = {}; String(formula || '').replace(/\$?([A-Z]{1,3})\$?(\d+)/g, function (m, col) { out[col] = true; return m; }); return out;
  }

  // ---- read the scoring rule straight from the KPI score formula (IF chains) ----
  function splitArgs(s) { // s = text inside IF( ... ) up to matching ')'
    var out = [], depth = 0, q = false, cur = '';
    for (var i = 0; i < s.length; i++) {
      var ch = s[i];
      if (ch === '"') q = !q;
      if (!q && ch === '(') depth++;
      if (!q && ch === ')') { if (depth === 0) { out.push(cur); return { args: out, end: i }; } depth--; }
      if (!q && ch === ',' && depth === 0) { out.push(cur); cur = ''; continue; }
      cur += ch;
    }
    out.push(cur); return { args: out, end: s.length };
  }
  function resolveOperand(t, grid) {
    t = String(t).trim();
    if (/^".*"$/.test(t)) { var inner = t.slice(1, -1); var n = num(inner); return n !== null ? n : inner; }
    if (/^-?\d+(\.\d+)?%$/.test(t)) return parseFloat(t) / 100;
    if (/^-?\d+(\.\d+)?$/.test(t)) return parseFloat(t);
    var m = /^\$?([A-Z]{1,3})\$?(\d+)$/.exec(t);
    if (m) { var c = XLSX.utils.decode_col(m[1]), r = parseInt(m[2], 10) - 1; var v = grid[r] ? grid[r][c] : null; var n2 = num(v); return n2 !== null ? n2 : v; }
    return null;
  }
  function parseRule(formula, grid) {
    if (!formula || /#REF/i.test(formula)) return null;
    var body = String(formula).replace(/^=/, '').replace(/^IFERROR\(/i, '');
    var rules = [], elseScore = null, guard = 0, rest = body;
    while (guard++ < 12) {
      var i = rest.search(/IF\(/i); if (i < 0) break;
      var sp = splitArgs(rest.slice(i + 3)); var a = sp.args;
      if (a.length < 2) break;
      var cond = a[0].trim(), tv = resolveOperand(a[1], grid);
      var cm = /^\$?[A-Z]{1,3}\$?\d+\s*(>=|<=|<>|=|>|<)\s*(.+)$/.exec(cond);
      if (cm) {
        var operand = resolveOperand(cm[2], grid);
        if (typeof operand === 'string') rules.push({ when: operand, score: isNum(tv) ? tv : null });
        else rules.push({ op: cm[1], value: operand, score: isNum(tv) ? tv : null });
      }
      var third = a[2] != null ? a[2].trim() : null;
      if (third && /^IF\(/i.test(third)) { rest = third; continue; }
      if (third != null) { var ev = resolveOperand(third, grid); elseScore = isNum(ev) ? ev : null; }
      break;
    }
    if (!rules.length) return null;
    var max = null;
    rules.concat([{ score: elseScore }]).forEach(function (r) { if (isNum(r.score) && (max === null || r.score > max)) max = r.score; });
    return { rules: rules, elseScore: elseScore, max: max };
  }

  function parseKPI(grid, f, warnings) {
    var heads = [];
    for (var r = 0; r < grid.length; r++) {
      var row = grid[r] || [];
      var ci = -1, cn = -1;
      for (var c = 0; c < Math.min(row.length, 6); c++) { var h = norm(row[c]); if (h === 'id' && ci < 0) ci = c; if (h === 'name' && cn < 0) cn = c; }
      if (ci >= 0 && cn === ci + 1) heads.push({ row: r, idCol: ci });
    }
    if (!heads.length) throw Object.assign(new Error('KPI sheet: header row with "ID" and "Name" not found.'), { code: 'LAYOUT' });
    var agents = [], blocks = [];
    heads.forEach(function (hd, bi) {
      var r = hd.row, H = grid[r], G = grid[r - 1] || [];
      var titleRow = G;
      var title = '';
      for (var c0 = 0; c0 < 3; c0++) if (typeof titleRow[c0] === 'string' && titleRow[c0].trim()) { title = titleRow[c0].trim(); break; }
      var type = /ojt/i.test(title) ? 'ojt' : (/regular/i.test(title) ? 'regular' : (bi === 0 ? 'regular' : 'ojt'));
      var hc = {};
      for (var c = 0; c < H.length; c++) { var h = norm(H[c]); if (h && hc[h] === undefined) hc[h] = c; }
      // group (parameter) spans from the row above
      var groups = [];
      for (c = 0; c < G.length; c++) { if (typeof G[c] === 'string' && G[c].trim()) groups.push({ c: c, label: G[c].trim() }); }
      var spans = [];
      groups.forEach(function (g, i) { var end = i + 1 < groups.length ? groups[i + 1].c - 1 : H.length - 1; spans.push({ start: g.c, end: end, label: g.label }); });
      var paramCols = {};
      var summaryCols = {};
      spans.forEach(function (s) {
        var lab = norm(s.label);
        if (/scoreable|scorable/.test(lab)) { summaryCols.scorable = s.start; return; }
        if (/^total( score)?$/.test(lab)) { summaryCols.total = s.start; return; }
        if (/final|^age$/.test(lab)) { summaryCols.final = s.start; return; }
        if (/category|grade|bucket/.test(lab)) { summaryCols.grade = s.start; return; }
        var p = null;
        for (var i = 0; i < PARAMS.length; i++) if (PARAMS[i].re.test(lab)) { p = PARAMS[i]; break; }
        if (!p || paramCols[p.key]) return;
        var sub = [];
        for (var cc = s.start; cc <= s.end; cc++) if (H[cc] != null && String(H[cc]).trim()) sub.push({ c: cc, h: norm(H[cc]) });
        if (!sub.length) return;
        var scoreCol = -1, targetCol = -1, actualCol = -1, extra = {};
        for (i = sub.length - 1; i >= 0; i--) if (/score/.test(sub[i].h) && !(p.key === 'quiz' && sub[i].h === 'quiz scores')) { scoreCol = sub[i].c; break; }
        sub.forEach(function (x) { if (/^target/.test(x.h) && targetCol < 0) targetCol = x.c; });
        if (p.key === 'lhc') {
          sub.forEach(function (x) { if (/compliance/.test(x.h)) actualCol = x.c; if (/target hour/.test(x.h)) extra.targetHour = x.c; if (/ready hour/.test(x.h)) extra.readyHour = x.c; if (/^lag/.test(x.h)) extra.lag = x.c; });
          targetCol = -1;
        } else {
          for (i = 0; i < sub.length; i++) if (sub[i].c !== scoreCol && sub[i].c !== targetCol) { actualCol = sub[i].c; break; }
          if (p.key === 'break') sub.forEach(function (x) { if (/extra/.test(x.h)) extra.extraBreak = x.c; });
        }
        paramCols[p.key] = { score: scoreCol, target: targetCol, actual: actualCol, extra: extra, start: s.start, end: s.end, label: s.label };
      });
      var idC = hd.idCol, nameC = idC + 1;
      var tlC = hc.tl !== undefined ? hc.tl : -1, eligC = hc.eligibility !== undefined ? hc.eligibility : -1;
      var rosterC = hc['roster count'], presentC = hc['present count'], absentC = hc['absent count'];
      // which score columns feed "Total" and which act as multipliers in "Final" (read from the formulas)
      var firstDataRow = r + 1;
      var totalF = summaryCols.total !== undefined ? f[firstDataRow + ',' + summaryCols.total] : null;
      var finalF = summaryCols.final !== undefined ? f[firstDataRow + ',' + summaryCols.final] : null;
      var inTotal = refsIn(totalF), inFinal = refsIn(finalF);
      var params = {};
      PARAMS.forEach(function (p) {
        var pc = paramCols[p.key]; if (!pc) { params[p.key] = null; return; }
        var L = pc.score >= 0 ? colLetter(pc.score) : null;
        var role = L && inTotal[L] ? 'base' : (L && inFinal[L] && !inTotal[L] ? 'multiplier' : 'none');
        var rule = pc.score >= 0 ? parseRule(f[firstDataRow + ',' + pc.score], grid) : null;
        var slab = [];
        if (rule) rule.rules.forEach(function (x) {
          var item = x.when !== undefined ? { when: x.when, score: r4(x.score) } : { op: x.op, value: r4(x.value), score: r4(x.score) };
          var dup = slab.some(function (y) { return JSON.stringify(y) === JSON.stringify(item); });
          if (!dup) slab.push(item);
        });
        if (rule && rule.elseScore !== null) slab.push({ otherwise: true, score: r4(rule.elseScore) });
        var max = rule ? rule.max : null;
        params[p.key] = { role: role, max: max, slab: slab, cols: pc };
      });
      blocks.push({ type: type, title: title, headerRow: r, params: params, totalFormula: totalF, finalFormula: finalF });
      // agent rows
      for (var ar = r + 1; ar < grid.length; ar++) {
        var A = grid[ar] || [];
        var eid = num(A[idC]);
        if (!eid) break;
        var nm = txt(A[nameC]);
        var hasData = false;
        Object.keys(paramCols).forEach(function (k) { var pc = paramCols[k]; if (pc.score >= 0 && A[pc.score] != null) hasData = true; });
        var ag = {
          eid: String(eid), name: nm, tl: tlC >= 0 ? txt(A[tlC]) : null, type: type, hasData: hasData,
          eligibility: eligC >= 0 ? txt(A[eligC]) : null,
          roster: rosterC !== undefined ? A[rosterC] : null, present: presentC !== undefined ? A[presentC] : null, absent: absentC !== undefined ? A[absentC] : null,
          scorable: summaryCols.scorable !== undefined ? num(A[summaryCols.scorable]) : null,
          total: summaryCols.total !== undefined ? r4(num(A[summaryCols.total])) : null,
          final: summaryCols.final !== undefined ? r4(num(A[summaryCols.final])) : null,
          grade: summaryCols.grade !== undefined ? txt(A[summaryCols.grade]) : null,
          kpi: {}
        };
        PARAMS.forEach(function (p) {
          var bp = params[p.key]; if (!bp) return;
          var pc = bp.cols;
          var rawActual = pc.actual >= 0 ? A[pc.actual] : null;
          var actual = num(rawActual);
          var target = pc.target >= 0 ? num(A[pc.target]) : (FORMULA_TARGETS[p.key] ? FORMULA_TARGETS[p.key].value : null);
          var score = pc.score >= 0 ? num(A[pc.score]) : null;
          var k = { actual: r4(actual), actualText: actual === null && rawActual != null ? String(rawActual) : null, target: r4(target), score: r4(score), max: bp.max, role: bp.role };
          if (p.key === 'lhc') { k.targetSec = secs(num(A[pc.extra.targetHour])); k.readySec = secs(num(A[pc.extra.readyHour])); var lg = A[pc.extra.lag]; k.lagSec = isNum(lg) ? secs(lg) : null; k.lagText = isNum(lg) ? null : txt(lg); }
          if (p.key === 'break' && pc.extra.extraBreak !== undefined) { var eb = A[pc.extra.extraBreak]; k.extraBreakSec = isNum(eb) ? secs(eb) : null; k.extraBreakText = isNum(eb) ? null : txt(eb); }
          k.status = statusOf(p, k);
          ag.kpi[p.key] = k;
        });
        agents.push(ag);
      }
    });
    return { agents: agents, blocks: blocks };
  }

  function statusOf(p, k) {
    if (k.score === null && k.actual === null) return 'nodata';
    if (k.role === 'multiplier') { if (k.score === null) return 'nodata'; return k.score > 0 ? 'good' : (k.score === 0 ? 'warn' : 'bad'); }
    if (k.role === 'base' && k.score !== null && k.max) {
      if (k.actual === null && k.actualText) return k.score >= k.max ? 'good' : 'nodata';
      return k.score >= k.max - 1e-9 ? 'good' : (k.score > 0 ? 'warn' : 'bad');
    }
    // not counted in total: compare with target if we can
    if (k.actual !== null && k.target !== null) {
      var ok = p.lowerBetter ? k.actual <= k.target : k.actual >= k.target;
      return ok ? 'good' : 'bad';
    }
    if (k.score !== null && k.max) return k.score >= k.max ? 'good' : (k.score > 0 ? 'warn' : 'bad');
    return 'nodata';
  }

  // ---------- day-wise trackers ----------
  function dateRowAbove(grid, hr, fromCol) {
    for (var r = hr - 1; r >= Math.max(0, hr - 3); r--) {
      var row = grid[r] || [], n = 0;
      for (var c = fromCol; c < row.length; c++) if (isDateSerial(row[c])) n++;
      if (n >= 3) return r;
    }
    return -1;
  }
  function parseDayTracker(grid, kind) {
    var sig = kind === 'cfs' ? [/^id$/, /^csat$/, /^dsat$/, /^score$/] : [/^id$/, /staff time/, /^aux$/, /^aht$/];
    var hs = findHeader(grid, sig, { maxRow: 15 });
    if (!hs.length) return null;
    var hr = hs[0].row, H = grid[hr], idC = hs[0].cols[0];
    var genexC = -1, nameC = -1, tlC = -1;
    for (var c = 0; c < H.length; c++) {
      var h = norm(H[c]);
      if (genexC < 0 && /vdi|genex|crm|login id/.test(h)) genexC = c;
      if (nameC < 0 && /name/.test(h) && !/tl/.test(h)) nameC = c;
      if (tlC < 0 && (/^tl/.test(h) || /tl name/.test(h))) tlC = c;
    }
    var dr = dateRowAbove(grid, hr, idC + 1);
    var D = dr >= 0 ? grid[dr] : [];
    var firstDateCol = Infinity, days = [];
    for (c = 0; c < D.length; c++) if (isDateSerial(D[c])) { days.push({ c: c, d: serialToISO(D[c]) }); firstDateCol = Math.min(firstDateCol, c); }
    // monthly block = the CSAT/DSAT/Score (or Staff/AUX/AHT) columns before the first date column
    var sub = kind === 'cfs' ? [/^csat$/, /^dsat$/, /^score$/] : [/staff time/, /^aux$/, /^aht$/];
    var mon = sub.map(function (re) { for (var cc = idC + 1; cc < Math.min(firstDateCol, H.length); cc++) if (re.test(norm(H[cc]))) return cc; return -1; });
    var rows = [];
    for (var r = hr + 1; r < grid.length; r++) {
      var A = grid[r] || [], eid = num(A[idC]);
      if (!eid) { if (rows.length) break; else continue; }
      var o = { eid: String(eid), name: nameC >= 0 ? txt(A[nameC]) : null, genex: genexC >= 0 ? txt(A[genexC]) : null, daily: [] };
      if (kind === 'cfs') {
        o.csat = num(A[mon[0]]); o.dsat = num(A[mon[1]]); o.score = r4(num(A[mon[2]]));
        days.forEach(function (d) {
          var cs = num(A[d.c]), ds = num(A[d.c + 1]), sc = num(A[d.c + 2]);
          o.daily.push({ d: d.d, csat: cs === null ? 0 : cs, dsat: ds === null ? 0 : ds, score: r4(sc) });
        });
      } else {
        o.staffSec = secs(num(A[mon[0]])); o.auxSec = secs(num(A[mon[1]])); o.aht = r4(num(A[mon[2]]));
        o.ahtText = o.aht === null ? txt(A[mon[2]]) : null;
        days.forEach(function (d) {
          o.daily.push({ d: d.d, staffSec: secs(num(A[d.c])) || 0, auxSec: secs(num(A[d.c + 1])) || 0, aht: r4(num(A[d.c + 2])) });
        });
      }
      rows.push(o);
    }
    var upTo = null;
    rows.forEach(function (o) { o.daily.forEach(function (x) { var has = kind === 'cfs' ? (x.csat + x.dsat > 0) : (x.staffSec > 0 || x.aht !== null); if (has && (!upTo || x.d > upTo)) upTo = x.d; }); });
    return { rows: rows, dates: days.map(function (d) { return d.d; }), upTo: upTo };
  }

  // ---------- attendance raw ----------
  function parseAttendance(grid, teamIds) {
    var hs = findHeader(grid, [/^date$/, /^id$/, /loginlogout status|login logout status/], { maxRow: 10 });
    if (!hs.length) return null;
    var hr = hs[0].row, B = blockCols(grid, hr, 0);
    function col(re) { return pick(B, re); }
    var C = {
      date: col(/^date$/), id: col(/^id$/), skill: col(/^skill$/), roster: col(/^roster$/), targetBreak: col(/target break/), systemReady: col(/system ready/),
      targetReady: col(/target ready/), calls: col(/acd calls|calls handled|^calls$/), handle: col(/handling time|handle time/), csat: col(/csat count/), cfs: col(/cfs count/),
      login: col(/^login time$/), logout: col(/^logout time$/), status: col(/loginlogout status|login logout status/), readyTime: col(/^ready time$/), payrollReady: col(/payroll ready/),
      breakTime: col(/^break time$/), rosterCount: col(/^roster count$/), present: col(/^present count$/), absent: col(/^absent count$/)
    };
    var by = {}, upTo = null, from = null;
    for (var r = hr + 1; r < grid.length; r++) {
      var A = grid[r]; if (!A) continue;
      var eid = num(A[C.id]); if (!eid || !teamIds[String(eid)]) continue;
      var d = serialToISO(num(A[C.date])); if (!d) continue;
      function g(k) { return C[k] >= 0 ? A[C[k]] : null; }
      var rec = {
        d: d, shift: txt(g('roster')), skill: txt(g('skill')),
        status: num(g('status')), login: serialToTime(num(g('login'))), logout: serialToTime(num(g('logout'))),
        targetReadySec: secs(num(g('targetReady'))) || 0, payrollReadySec: secs(num(g('payrollReady'))) || 0,
        systemReadySec: secs(num(g('systemReady'))), readySec: secs(num(g('readyTime'))),
        targetBreakSec: secs(num(g('targetBreak'))) || 0, breakSec: secs(num(g('breakTime'))),
        calls: num(g('calls')) || 0, handleSec: num(g('handle')) || 0, csat: num(g('csat')) || 0, cfs: num(g('cfs')) || 0,
        roster: num(g('rosterCount')) || 0, present: num(g('present')) || 0, absent: num(g('absent')) || 0
      };
      if (rec.login && num(g('login')) < 1) rec.login = null; // pure time without date is unlikely; keep as-is otherwise
      (by[String(eid)] = by[String(eid)] || []).push(rec);
      if (!upTo || d > upTo) upTo = d; if (!from || d < from) from = d;
    }
    Object.keys(by).forEach(function (k) { by[k].sort(function (a, b) { return a.d < b.d ? -1 : 1; }); });
    return { by: by, upTo: upTo, from: from };
  }

  // ---------- name / id keyed side reports ----------
  // side-by-side blocks: anchor cell (e.g. "Agent Name") + its own columns must contain every signature
  function findBlock(grid, anchorRe, sigs, maxRow) {
    var maxR = Math.min(grid.length, maxRow || 15);
    for (var r = 0; r < maxR; r++) {
      var row = grid[r] || [];
      for (var c = 0; c < row.length; c++) {
        if (typeof row[c] !== 'string' || !anchorRe.test(norm(row[c]))) continue;
        var start = c;
        // allow 1 column to the left of an ID anchor (e.g. "Site | ID | Name")
        var bc = blockCols(grid, r, start);
        var ok = sigs.every(function (re) { return bc.list.some(function (x) { return re.test(x.h); }); });
        if (ok) return { row: r, cols: { 0: c } };
      }
    }
    return null;
  }
  function scanBlocks(grids) {
    var found = {};
    Object.keys(grids).forEach(function (sn) {
      var grid = grids[sn].grid, b;
      if (!found.quality && (b = findBlock(grid, /agent name/, [/total audit/, /^fail$/]))) found.quality = { sheet: sn, h: b };
      if (!found.dkb && (b = findBlock(grid, /agent name/, [/^absent$/, /^present$/]))) found.dkb = { sheet: sn, h: b };
      if (!found.quiz && (b = findBlock(grid, /agent name/, [/quiz/, /phase/]))) found.quiz = { sheet: sn, h: b };
      if (!found.fcr && (b = findBlock(grid, /^id$/, [/calls count/, /fcr count/]))) found.fcr = { sheet: sn, h: b };
      if (!found.escalation && (b = findBlock(grid, /agent name/, [/^invalid$/, /^valid$/]))) found.escalation = { sheet: sn, h: b };
      if (!found.ort && (b = findBlock(grid, /^id$/, [/adherence/, /break achievement/], 6))) found.ort = { sheet: sn, h: b };
    });
    return found;
  }
  function blockRows(grid, hr, startCol, keyCol) {
    var rows = [];
    for (var r = hr + 1; r < grid.length; r++) {
      var A = grid[r] || [], k = A[keyCol];
      if (k == null || String(k).trim() === '') { if (rows.length) break; else continue; }
      if (/^grand total$/i.test(String(k).trim())) break;
      rows.push(A);
    }
    return rows;
  }

  // ---------- main ----------
  function parseWorkbookBytes(zipBytes, opts) {
    opts = opts || {};
    var log = opts.log || function () {};
    var loaded = loadWorkbook(zipBytes, log);
    var wb = loaded.wb, warnings = [];
    var grids = {};
    wb.SheetNames.forEach(function (n) { if (loaded.skipped.indexOf(n) < 0) grids[n] = toGrid(wb.Sheets[n]); });

    // KPI sheet: the sheet whose rows contain the KPI header ("ID, Name, TL, Eligibility")
    var kpiName = null;
    Object.keys(grids).forEach(function (n) {
      if (kpiName) return;
      var h = findHeader(grids[n].grid, [/^id$/, /^name$/, /^tl$/, /eligibility/], { maxRow: 30 });
      if (h.length) kpiName = n;
    });
    if (!kpiName) throw Object.assign(new Error('Missing sheet: could not find the KPI sheet (a sheet with columns ID, Name, TL, Eligibility).'), { code: 'MISSING_SHEET' });
    log('KPI sheet: "' + kpiName + '"');
    var kpi = parseKPI(grids[kpiName].grid, grids[kpiName].f, warnings);
    var agents = kpi.agents;
    if (!agents.length) throw Object.assign(new Error('KPI sheet has no agent rows under the ID/Name header.'), { code: 'LAYOUT' });
    var teamIds = {}; agents.forEach(function (a) { teamIds[a.eid] = a; });
    var byName = {}; agents.forEach(function (a) { byName[nameKey(a.name)] = a; });
    function findByName(n) {
      var k = nameKey(n); if (!k) return null;
      if (byName[k]) return byName[k];
      return null;
    }

    // day trackers
    var cfs = null, aht = null, cfsSheet = null, ahtSheet = null, att = null, attSheet = null;
    Object.keys(grids).forEach(function (n) {
      var g = grids[n].grid;
      if (!cfs) { var x = parseDayTracker(g, 'cfs'); if (x && x.rows.length) { cfs = x; cfsSheet = n; } }
      if (!aht) { var y = parseDayTracker(g, 'aht'); if (y && y.rows.length) { aht = y; ahtSheet = n; } }
      if (!att) { var z = parseAttendance(g, teamIds); if (z) { att = z; attSheet = n; } }
    });
    if (!cfs) warnings.push('Missing sheet: Day Wise CFS Tracker (CSAT/DSAT/Score by date) was not found.');
    if (!aht) warnings.push('Missing sheet: Day Wise AHT Tracker (Staff Time/AUX/AHT by date) was not found.');
    if (!att) warnings.push('Missing sheet: Attendance raw sheet (Date, ID, LoginLogout Status) was not found.');
    log('Day Wise CFS: ' + (cfsSheet || '-') + ' | Day Wise AHT: ' + (ahtSheet || '-') + ' | Attendance: ' + (attSheet || '-'));

    var blocks = scanBlocks(grids);
    var sections = {};
    ['quality', 'dkb', 'quiz', 'fcr', 'escalation', 'ort'].forEach(function (k) {
      if (!blocks[k]) warnings.push('Missing block: ' + ({ quality: 'Audit / CE report (Agent Name, Total Audit, Pass, Fail)', dkb: 'DKB attendance (Agent Name, Absent, Present)', quiz: 'Quiz (Agent Name, Phase ...)', fcr: 'FCR (ID, Calls Count, FCR Count)', escalation: 'Escalation accuracy (Agent Name, Invalid, Valid)', ort: 'ORT summary (ID, Adherence%, Break Achievement%)' })[k] + ' was not found.');
    });
    var main = att && att.upTo ? att.upTo.slice(0, 7) : (cfs && cfs.upTo ? cfs.upTo.slice(0, 7) : null);
    var mainMonth = main ? parseInt(main.slice(5, 7), 10) - 1 : -1;

    function sideTitle(k) {
      var b = blocks[k]; if (!b) return null;
      var t = titleAbove(grids[b.sheet].grid, b.h.row, b.h.cols[0]);
      return t;
    }
    // quality
    var unmatched = {};
    function note(section, label) { (unmatched[section] = unmatched[section] || []).push(label); }
    if (blocks.quality) {
      var g = grids[blocks.quality.sheet].grid, h = blocks.quality.h, bc = blockCols(g, h.row, h.cols[0]);
      var cN = h.cols[0], cT = pick(bc, /total audit/), cP = pick(bc, /^pass$/), cF = pick(bc, /^fail$/), cC = pick(bc, /^ce/), cE = pick(bc, /emp|emapthy/);
      blockRows(g, h.row, cN, cN).forEach(function (A) {
        var a = findByName(A[cN]); if (!a) return;
        a.quality = { audits: num(A[cT]), pass: num(A[cP]), fail: num(A[cF]), ce: r4(num(A[cC])), empathy: r4(num(A[cE])) };
      });
      sections.quality = { sheet: blocks.quality.sheet, title: sideTitle('quality') };
    }
    if (blocks.dkb) {
      g = grids[blocks.dkb.sheet].grid; h = blocks.dkb.h; bc = blockCols(g, h.row, h.cols[0]);
      var dN = h.cols[0], dA = pick(bc, /^absent$/), dP = pick(bc, /^present$/), dT = pick(bc, /total/), dPct = pick(bc, /dkb|%/);
      blockRows(g, h.row, dN, dN).forEach(function (A) {
        var a = findByName(A[dN]); if (!a) { note('DKB', A[dN]); return; }
        a.dkb = { absent: num(A[dA]) || 0, present: num(A[dP]) || 0, total: num(A[dT]), pct: r4(num(A[dPct])) };
      });
      sections.dkb = { sheet: blocks.dkb.sheet, title: sideTitle('dkb') };
    }
    if (blocks.quiz) {
      g = grids[blocks.quiz.sheet].grid; h = blocks.quiz.h; bc = blockCols(g, h.row, h.cols[0]);
      var qN = h.cols[0], qAvg = pick(bc, /avg quiz|quiz score/), qAv2 = pick(bc, /^average$/);
      var phases = bc.list.filter(function (x) { return /phase/.test(x.h); });
      blockRows(g, h.row, qN, qN).forEach(function (A) {
        var a = findByName(A[qN]); if (!a) return;
        a.quiz = { avgPct: r4(num(A[qAvg])), avg: r4(num(A[qAv2])), phases: phases.map(function (p) { return { name: grids[blocks.quiz.sheet].grid[h.row][p.c], score: num(A[p.c]) }; }) };
      });
      sections.quiz = { sheet: blocks.quiz.sheet, title: sideTitle('quiz') };
    }
    if (blocks.fcr) {
      g = grids[blocks.fcr.sheet].grid; h = blocks.fcr.h; bc = blockCols(g, h.row, Math.max(0, h.cols[0] - 1));
      var fId = h.cols[0], fCalls = pick(bc, /calls count/), fCnt = pick(bc, /fcr count/), fPct = pick(bc, /fcr%|fcr %|^fcr$/);
      blockRows(g, h.row, fId, fId).forEach(function (A) {
        var a = teamIds[String(num(A[fId]))]; if (!a) return;
        a.fcr = { calls: num(A[fCalls]), fcrCount: num(A[fCnt]), pct: r4(num(A[fPct])) };
      });
      sections.fcr = { sheet: blocks.fcr.sheet, title: null };
    }
    if (blocks.escalation) {
      g = grids[blocks.escalation.sheet].grid; h = blocks.escalation.h; bc = blockCols(g, h.row, h.cols[0]);
      var eN = h.cols[0], eI = pick(bc, /^invalid$/), eV = pick(bc, /^valid$/), eT = pick(bc, /total/), eA = pick(bc, /accuracy/);
      blockRows(g, h.row, eN, eN).forEach(function (A) {
        var a = findByName(A[eN]); if (!a) { note('Escalation', A[eN]); return; }
        a.escalation = { invalid: num(A[eI]) || 0, valid: num(A[eV]) || 0, total: num(A[eT]), acc: r4(num(A[eA])) };
      });
      sections.escalation = { sheet: blocks.escalation.sheet, title: sideTitle('escalation') };
    }
    if (blocks.ort) {
      g = grids[blocks.ort.sheet].grid; h = blocks.ort.h; bc = blockCols(g, h.row, 0);
      var oc = function (re) { return pick(bc, re); };
      var O = { id: h.cols[0], aht: oc(/^aht$/), targetReady: oc(/target ready/), ready: oc(/^ready time$/), lag: oc(/lag/), lhc: oc(/login compliance/), targetBreak: oc(/target break/), brk: oc(/^break time$/), extra: oc(/extra break/), brkPct: oc(/break achievement/), adh: oc(/adherence/), cfs: oc(/^cfs/), ce: oc(/^ce%|^ce %|^ce$/), nce: oc(/non ce/), fcr: oc(/^fcr/) };
      blockRows(g, h.row, O.id, O.id).forEach(function (A) {
        var a = teamIds[String(num(A[O.id]))]; if (!a) return;
        function v(c) { return c >= 0 ? A[c] : null; }
        a.ort = {
          aht: r4(num(v(O.aht))), targetReadySec: secs(num(v(O.targetReady))), readySec: secs(num(v(O.ready))),
          lagSec: isNum(v(O.lag)) ? secs(v(O.lag)) : null, lagText: isNum(v(O.lag)) ? null : txt(v(O.lag)),
          lhc: r4(num(v(O.lhc))), targetBreakSec: secs(num(v(O.targetBreak))), breakSec: secs(num(v(O.brk))),
          extraBreakSec: isNum(v(O.extra)) ? secs(v(O.extra)) : null, extraBreakText: isNum(v(O.extra)) ? null : txt(v(O.extra)),
          breakPct: r4(num(v(O.brkPct))), adherence: r4(num(v(O.adh))), cfs: r4(num(v(O.cfs))), ce: r4(num(v(O.ce))), nce: r4(num(v(O.nce))), fcr: r4(num(v(O.fcr)))
        };
      });
      sections.ort = { sheet: blocks.ort.sheet, title: null };
    }

    // month mismatch warnings for side reports whose own title names another month
    ['quality', 'dkb', 'escalation'].forEach(function (k) {
      var s = sections[k]; if (!s || !s.title) return;
      var m = monthInText(s.title);
      s.month = m >= 0 ? MONTHS[m].charAt(0).toUpperCase() + MONTHS[m].slice(1) : null;
      if (m >= 0 && mainMonth >= 0 && m !== mainMonth) {
        s.monthMismatch = true;
        warnings.push('"' + s.title + '" (sheet ' + s.sheet + ') names ' + s.month + ', but KPI/attendance data is ' + MONTHS[mainMonth].charAt(0).toUpperCase() + MONTHS[mainMonth].slice(1) + '. Shown as-is with this label; please check the sheet.');
      }
    });

    // attach day-wise data
    var cfsBy = {}, ahtBy = {};
    if (cfs) cfs.rows.forEach(function (o) { cfsBy[o.eid] = o; });
    if (aht) aht.rows.forEach(function (o) { ahtBy[o.eid] = o; });
    var weeksMeta = [];
    function weekOf(iso) { var d = parseInt(iso.slice(8, 10), 10); return Math.min(5, Math.floor((d - 1) / 7) + 1); }
    agents.forEach(function (a) {
      var c = cfsBy[a.eid], h2 = ahtBy[a.eid];
      if (c) { a.genex = c.genex || null; a.cfs = { csat: c.csat, dsat: c.dsat, score: c.score, daily: c.daily }; }
      else a.genex = null;
      if (h2) a.aht = { staffSec: h2.staffSec, auxSec: h2.auxSec, aht: h2.aht, ahtText: h2.ahtText, daily: h2.daily };
      a.att = att && att.by[a.eid] ? att.by[a.eid] : [];
      // roll-ups from attendance (used for detail pages + weekly view)
      var sumStatus = 0, rosterDays = 0, tReady = 0, pReady = 0, rReady = 0, calls = 0, handle = 0, tBreak = 0, brk = 0;
      a.att.forEach(function (x) {
        if (x.roster > 0) { rosterDays++; sumStatus += x.status || 0; }
        tReady += x.targetReadySec; pReady += x.payrollReadySec; rReady += x.readySec || 0; calls += x.calls; handle += x.handleSec; tBreak += x.targetBreakSec; brk += x.breakSec || 0;
      });
      a.attSummary = { rosterDays: rosterDays, sumStatus: r4(sumStatus), adherence: rosterDays ? r4(sumStatus / rosterDays) : null, targetReadySec: tReady, readySec: rReady, payrollReadySec: pReady, lagSec: tReady - rReady, calls: calls, handleSec: handle, aht: calls ? r4(handle / calls) : null, targetBreakSec: tBreak, breakSec: brk };
      // weekly (W1 = days 1-7, W2 = 8-14, W3 = 15-21, W4 = 22-28, W5 = 29-31)
      var wk = {};
      function W(n) { return wk[n] = wk[n] || { week: n, csat: 0, dsat: 0, calls: 0, handleSec: 0, staffSec: 0, days: 0 }; }
      if (a.cfs) a.cfs.daily.forEach(function (x) { var w = W(weekOf(x.d)); w.csat += x.csat; w.dsat += x.dsat; });
      a.att.forEach(function (x) { var w = W(weekOf(x.d)); w.calls += x.calls; w.handleSec += x.handleSec; w.staffSec += x.payrollReadySec; if (x.calls > 0) w.days++; });
      a.weekly = Object.keys(wk).map(function (k) { var w = wk[k]; w.cfs = (w.csat + w.dsat) ? r4(w.csat / (w.csat + w.dsat)) : null; w.aht = w.calls ? r4(w.handleSec / w.calls) : null; return w; }).sort(function (x, y) { return x.week - y.week; });
      if (!a.hasData) warnings.push(a.name + ' (' + a.eid + ') is listed in the KPI sheet but has no KPI scores this month.');
    });
    // week labels from the month
    if (main) {
      var y = +main.slice(0, 4), mo = +main.slice(5, 7), last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
      for (var w = 1; w <= 5; w++) { var s = (w - 1) * 7 + 1; if (s > last) break; weeksMeta.push({ week: w, from: main + '-' + (s < 10 ? '0' : '') + s, to: main + '-' + (Math.min(s + 6, last) < 10 ? '0' : '') + Math.min(s + 6, last) }); }
    }
    Object.keys(unmatched).forEach(function (k) { warnings.push(k + ': ' + unmatched[k].length + ' name(s) not found in the KPI sheet: ' + unmatched[k].join(', ')); });
    var noGenex = agents.filter(function (a) { return !a.genex; });
    if (noGenex.length) warnings.push(noGenex.length + ' agent(s) have no Genex ID in the workbook (they can log in with their Employee ID): ' + noGenex.map(function (a) { return a.name; }).join(', '));

    var params = PARAMS.map(function (p) {
      var o = { key: p.key, label: p.label, short: p.short, fmt: p.fmt, lowerBetter: !!p.lowerBetter, targetText: FORMULA_TARGETS[p.key] ? FORMULA_TARGETS[p.key].text : null, blocks: {} };
      kpi.blocks.forEach(function (b) { var bp = b.params[p.key]; o.blocks[b.type] = bp ? { role: bp.role, max: bp.max, slab: bp.slab } : null; });
      return o;
    });
    var dates = att && att.from ? (function () { var out = [], d = new Date(att.from + 'T00:00:00Z'), e = new Date(att.upTo + 'T00:00:00Z'); while (d <= e) { out.push(d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() + 1); } return out; })() : (cfs ? cfs.dates : []);

    var out = {
      meta: {
        parserVersion: PARSER_VERSION,
        month: main, monthLabel: main ? MONTHS[mainMonth].charAt(0).toUpperCase() + MONTHS[mainMonth].slice(1) + ' ' + main.slice(0, 4) : null,
        dataUpTo: att ? att.upTo : (cfs ? cfs.upTo : null), dataFrom: att ? att.from : null,
        generatedAt: opts.now || new Date().toISOString(), sourceFile: opts.fileName || null,
        tl: agents[0] ? agents[0].tl : null,
        sheets: loaded.sheetNames, skippedSheets: loaded.skipped,
        kpiSheet: kpiName,
        blocks: kpi.blocks.map(function (b) { return { type: b.type, title: b.title, totalFormula: b.totalFormula, finalFormula: b.finalFormula }; }),
        sections: {
          kpi: { sheet: kpiName, upTo: att ? att.upTo : null },
          cfs: cfs ? { sheet: cfsSheet, upTo: cfs.upTo } : null,
          aht: aht ? { sheet: ahtSheet, upTo: aht.rows.length ? (function () { var u = null; aht.rows.forEach(function (o) { o.daily.forEach(function (x) { if (x.staffSec > 0 && (!u || x.d > u)) u = x.d; }); }); return u; })() : null } : null,
          attendance: att ? { sheet: attSheet, from: att.from, upTo: att.upTo } : null,
          quality: sections.quality || null, dkb: sections.dkb || null, quiz: sections.quiz || null, fcr: sections.fcr || null, escalation: sections.escalation || null, ort: sections.ort || null,
          auditedCalls: null
        },
        weeks: weeksMeta,
        warnings: warnings
      },
      params: params,
      dates: dates,
      agents: agents
    };
    return out;
  }

  var api = { parseWorkbookBytes: parseWorkbookBytes, PARAMS: PARAMS, version: PARSER_VERSION };
  root.TEParser = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
