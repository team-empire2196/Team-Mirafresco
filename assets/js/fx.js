/*
 * fx.js - corporate animations
 *  - FX.pageChange(swapFn): team logo glows in the middle of the screen (~1 s, sci-fi HUD rings,
 *    light flare, scanlines) while 25 sparrows fly across in slow motion; the page swaps at the end.
 *  - count-up numbers, button ripple, typed text.
 * All of it is skipped when the user prefers reduced motion.
 */
(function () {
  'use strict';
  var cfg = (window.APP_CONFIG && window.APP_CONFIG.transition) || {};
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---------- sparrow drawing (procedural, side view, facing +x) ----------
  function drawSparrow(ctx, b, t) {
    var flap = Math.sin(t * b.flapSpeed + b.phase); // -1..1
    ctx.save();
    ctx.translate(b.x, b.y);
    ctx.rotate(b.tilt + Math.sin(t * 1.3 + b.phase) * 0.05);
    ctx.scale(b.s, b.s);
    ctx.globalAlpha = b.alpha;
    // far wing (behind body)
    wing(ctx, flap * 0.92 + 0.15, '#5b3a1f', '#3f2814', true);
    // tail
    ctx.fillStyle = '#6b4424';
    ctx.beginPath(); ctx.moveTo(-18, -2); ctx.lineTo(-38, -9); ctx.lineTo(-40, -3); ctx.lineTo(-36, 1); ctx.lineTo(-40, 5); ctx.lineTo(-18, 4); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(40,24,10,.6)'; ctx.lineWidth = .8;
    ctx.beginPath(); ctx.moveTo(-22, 0); ctx.lineTo(-37, -4); ctx.moveTo(-22, 2); ctx.lineTo(-37, 3); ctx.stroke();
    // body
    var g = ctx.createLinearGradient(0, -11, 0, 11);
    g.addColorStop(0, '#9a6537'); g.addColorStop(.5, '#b98552'); g.addColorStop(.62, '#e6d3b6'); g.addColorStop(1, '#f1e6d2');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.ellipse(0, 0, 22, 10.5, -0.08, 0, Math.PI * 2); ctx.fill();
    // back streaks
    ctx.strokeStyle = 'rgba(55,30,12,.55)'; ctx.lineWidth = 1.1;
    ctx.beginPath(); ctx.moveTo(-10, -6); ctx.quadraticCurveTo(0, -9, 8, -7); ctx.moveTo(-14, -3); ctx.quadraticCurveTo(-4, -6, 4, -5); ctx.stroke();
    // head
    ctx.fillStyle = '#8a5a30'; ctx.beginPath(); ctx.arc(19, -6, 9, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#6f3d1c'; ctx.beginPath(); ctx.arc(18, -9, 7.2, Math.PI * 1.05, Math.PI * 2.05); ctx.fill(); // chestnut crown
    ctx.fillStyle = '#ece2d0'; ctx.beginPath(); ctx.ellipse(20, -3.5, 5.5, 4, 0.2, 0, Math.PI * 2); ctx.fill(); // cheek
    ctx.fillStyle = '#2b1d14'; ctx.beginPath(); ctx.ellipse(24.5, 0, 3.2, 3.8, 0.3, 0, Math.PI * 2); ctx.fill(); // bib
    // beak
    ctx.fillStyle = '#3b2a1c'; ctx.beginPath(); ctx.moveTo(26.5, -7.5); ctx.lineTo(33.5, -5.2); ctx.lineTo(26.5, -3.4); ctx.closePath(); ctx.fill();
    // eye
    ctx.fillStyle = '#120a05'; ctx.beginPath(); ctx.arc(22.3, -8, 1.7, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(22.8, -8.6, .55, 0, Math.PI * 2); ctx.fill();
    // near wing (in front)
    wing(ctx, flap, '#a06a3a', '#5e3b1d', false);
    ctx.restore();
  }
  function wing(ctx, f, c1, c2, far) {
    // f = 1 wing up, -1 wing down. Side view: the wing swings about the body axis,
    // sweeping back at mid-stroke. Shoulder at (4,-6).
    var sx = 4, sy = -6, L = 36;
    var tipX = sx - 24 + Math.abs(f) * 14, tipY = sy - f * L;
    var bx = sx - 15, by = sy + 3;                    // trailing-edge root
    var g = ctx.createLinearGradient(sx, sy, tipX, tipY);
    g.addColorStop(0, c1); g.addColorStop(.65, c2); g.addColorStop(1, '#2e1d0e');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(sx + 8, sy + 1);
    ctx.bezierCurveTo(sx + 9, sy - f * L * 0.5, tipX + 12, tipY + f * 5, tipX, tipY);
    for (var i = 1; i <= 4; i++) {                    // primary feather tips along the trailing edge
      var t = i / 5, px = tipX + (bx - tipX) * t, py = tipY + (by - tipY) * t;
      ctx.lineTo(px - 5 + t * 2, py + (f >= 0 ? 1 : -1) * 1.5);
      ctx.lineTo(px, py);
    }
    ctx.quadraticCurveTo(sx - 6, sy + 5, sx + 8, sy + 1);
    ctx.closePath(); ctx.fill();
    if (!far) {
      ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(250,242,228,.85)'; ctx.lineWidth = 1.6;   // white wing bar
      ctx.beginPath(); ctx.moveTo(sx + 3, sy - f * 6); ctx.quadraticCurveTo(sx - 4, sy - f * 12, sx - 9 + Math.abs(f) * 4, sy - f * 14); ctx.stroke();
      ctx.strokeStyle = 'rgba(40,24,10,.55)'; ctx.lineWidth = .9;        // feather lines
      ctx.beginPath();
      ctx.moveTo(sx, sy - f * 10); ctx.lineTo(tipX + 4, tipY + f * 4);
      ctx.moveTo(sx - 5, sy - f * 6); ctx.lineTo(tipX - 2, tipY + f * 9);
      ctx.stroke();
    }
  }

  // ---------- flock ----------
  var canvas, ctx, birds = [], raf = 0, t0 = 0, last = 0, running = false, W = 0, H = 0, flockDur = 0;
  function sizeCanvas() {
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth; H = window.innerHeight;
    canvas.width = W * dpr; canvas.height = H * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  function makeFlock(n) {
    var out = [], slow = cfg.slowMotion !== false;
    for (var i = 0; i < n; i++) {
      var depth = Math.random();                       // 0 far .. 1 near
      var s = 0.5 + depth * 0.9;
      var lane = (i + Math.random()) / n;              // spread evenly over the screen height
      var startX = -W * 0.25 + Math.random() * W * 0.85;
      var startY = H * (0.08 + lane * 0.84);
      var speed = (slow ? 0.26 : 0.6) * (0.7 + depth * 0.6);   // px per ms (slow motion)
      var ang = -0.28 + Math.random() * 0.3;           // mostly left -> right, slightly upward
      out.push({
        x: startX, y: startY, s: s, vx: Math.cos(ang) * speed, vy: Math.sin(ang) * speed,
        tilt: ang * 0.6, flapSpeed: (slow ? 6.5 : 15) * (0.85 + Math.random() * 0.3) / 1000, phase: Math.random() * 6.28,
        alpha: 0.78 + depth * 0.22, wob: Math.random() * 6.28, depth: depth, delay: Math.random() * 220
      });
    }
    return out.sort(function (a, b) { return a.depth - b.depth; });
  }
  function frame(now) {
    if (!running) return;
    var t = now - t0, dt = Math.min(48, Math.max(0, now - last)); last = now;
    ctx.clearRect(0, 0, W, H);
    var fadeStart = flockDur * 0.72, fade = t > fadeStart ? Math.max(0, 1 - (t - fadeStart) / (flockDur - fadeStart)) : 1;
    ctx.save(); ctx.globalAlpha = fade;
    for (var i = 0; i < birds.length; i++) {
      var b = birds[i];
      b.x += b.vx * dt; b.y += b.vy * dt + Math.sin(t * 0.004 + b.wob) * 0.016 * dt * b.s;
      var fin = Math.min(1, Math.max(0, (t - b.delay) / 220));
      var ga = ctx.globalAlpha; ctx.globalAlpha = ga * b.alpha * fin;
      drawSparrow(ctx, { x: b.x, y: b.y, s: b.s, tilt: b.tilt, flapSpeed: b.flapSpeed, phase: b.phase, alpha: 1 }, t);
      ctx.globalAlpha = ga;
    }
    ctx.restore();
    if (t < flockDur) raf = requestAnimationFrame(frame); else stopFlock();
  }
  function stopFlock() { running = false; cancelAnimationFrame(raf); if (ctx) ctx.clearRect(0, 0, W, H); }

  // ---------- page change ----------
  var busy = false;
  function pageChange(swap) {
    var fx = document.getElementById('fx');
    if (reduce || !fx || document.hidden) { swap(); return Promise.resolve(); }
    if (busy) { swap(); return Promise.resolve(); }
    busy = true;
    canvas = canvas || document.getElementById('fxCanvas');
    ctx = ctx || canvas.getContext('2d');
    sizeCanvas();
    var ms = cfg.logoGlowMs || 1000;
    flockDur = ms + 1300;
    fx.style.setProperty('--fx-ms', ms + 'ms');
    fx.classList.remove('glowing'); void fx.offsetWidth;
    fx.classList.add('on', 'glowing');
    birds = makeFlock(cfg.sparrows || 25);
    running = true; t0 = last = performance.now(); cancelAnimationFrame(raf); raf = requestAnimationFrame(frame);
    return new Promise(function (resolve) {
      setTimeout(function () { try { swap(); } catch (e) { console.error(e); } }, Math.round(ms * 0.82));
      setTimeout(function () { fx.classList.remove('glowing'); busy = false; resolve(); }, ms);
      setTimeout(function () { if (!running) fx.classList.remove('on'); }, flockDur + 50);
      setTimeout(function () { stopFlock(); fx.classList.remove('on'); }, flockDur + 120);
    });
  }

  // ---------- count-up ----------
  function countUp(root) {
    (root || document).querySelectorAll('[data-count]').forEach(function (el) {
      var to = parseFloat(el.getAttribute('data-count')); if (!isFinite(to)) return;
      var dec = parseInt(el.getAttribute('data-dec') || '0', 10), pre = el.getAttribute('data-pre') || '', suf = el.getAttribute('data-suf') || '';
      if (reduce) { el.textContent = pre + to.toFixed(dec) + suf; return; }
      var start = performance.now(), dur = 900;
      (function step(now) {
        var p = Math.min(1, (now - start) / dur), e = 1 - Math.pow(1 - p, 3);
        el.textContent = pre + (to * e).toFixed(dec) + suf;
        if (p < 1) requestAnimationFrame(step);
      })(start);
    });
    // bars draw in
    requestAnimationFrame(function () {
      (root || document).querySelectorAll('[data-w]').forEach(function (el) { el.style.width = el.getAttribute('data-w'); });
    });
  }

  // ---------- ripple ----------
  document.addEventListener('pointerdown', function (e) {
    var b = e.target.closest && e.target.closest('.btn, .icon-btn, .navbtn, .tab');
    if (!b || reduce) return;
    var r = b.getBoundingClientRect(), d = Math.max(r.width, r.height);
    var ink = document.createElement('span'); ink.className = 'ripple-ink';
    ink.style.cssText = 'width:' + d + 'px;height:' + d + 'px;left:' + (e.clientX - r.left - d / 2) + 'px;top:' + (e.clientY - r.top - d / 2) + 'px';
    if (getComputedStyle(b).position === 'static') b.style.position = 'relative';
    b.style.overflow = 'hidden';
    b.appendChild(ink); setTimeout(function () { ink.remove(); }, 650);
  });

  // ---------- typed text ----------
  function typeText(el, text, speed) {
    if (reduce) { el.textContent = text; el.classList.remove('typed'); return Promise.resolve(); }
    el.textContent = ''; el.classList.add('typed');
    return new Promise(function (res) {
      var i = 0; (function tick() { el.textContent = text.slice(0, ++i); if (i < text.length) setTimeout(tick, speed || 45); else { setTimeout(function () { el.classList.remove('typed'); }, 900); res(); } })();
    });
  }

  window.addEventListener('resize', function () { if (running && canvas) sizeCanvas(); });
  window.FX = { pageChange: pageChange, countUp: countUp, typeText: typeText, reduce: reduce, drawSparrow: drawSparrow };
})();
