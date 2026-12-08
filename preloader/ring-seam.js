/*
 * Ring seam: an endless loading spinner in the look of «Сварщик».
 * An arc runs round a chalked circular joint, lays a bead that glows white → yellow → orange → cherry and
 * crusts over dark, throws sparks; the crust falls away ahead of the arc so the next lap is laid again.
 * Drawn at 96×96 pixels and scaled up with hard pixels. No dependencies.
 *
 *   const s = RingSeam.mount(document.getElementById('loader'), { size: 128 });
 *   ...when loaded: s.destroy();
 *
 * Options: size (CSS px, best a multiple of 96), plate (draw the dark steel disc behind, for light pages;
 * default true), speed (laps per second multiplier, default 1), label (aria label, default 'Загрузка').
 */
(function (root) {
  'use strict';
  var S = 96, K = S / 64, C = S / 2 - 0.5, R = 20 * K, LAP = 1.9, N = 384;

  // Hot steel: dark → cherry → orange → yellow → white, h from 0 to ~2.4 (as in the game's bead shader).
  function ramp(h, out) {
    var r = 0, g = 0, b = 0;
    function mix(cr, cg, cb, t) { t = Math.max(0, Math.min(1, t)); t = t * t * (3 - 2 * t); r += (cr - r) * t; g += (cg - g) * t; b += (cb - b) * t; }
    mix(0.2, 0.01, 0, (h - 0.06) / 0.22);
    mix(0.85, 0.1, 0, (h - 0.28) / 0.37);
    mix(1, 0.45, 0.06, (h - 0.65) / 0.45);
    mix(1, 0.85, 0.45, (h - 1.1) / 0.5);
    mix(1, 0.98, 0.9, (h - 1.6) / 0.8);
    var k = 0.25 + 2.2 * h * h;
    out[0] = r * k; out[1] = g * k; out[2] = b * k;
  }

  function hash(i) { i = (i ^ 61) ^ (i >>> 16); i = (i + (i << 3)) | 0; i = i ^ (i >>> 4); i = Math.imul(i, 0x27d4eb2d); return ((i ^ (i >>> 15)) >>> 0) / 4294967296; }

  function mount(el, o) {
    o = o || {};
    var size = o.size || 128, plate = o.plate !== false, speed = o.speed || 1;
    var still = root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (still) speed *= 0.35;
    var cv = document.createElement('canvas');
    cv.width = cv.height = S;
    cv.style.cssText = 'width:' + size + 'px;height:' + size + 'px;image-rendering:pixelated;image-rendering:crisp-edges;display:block';
    cv.setAttribute('role', 'progressbar');
    cv.setAttribute('aria-label', o.label || 'Загрузка');
    cv.setAttribute('aria-busy', 'true');
    el.appendChild(cv);
    var ctx = cv.getContext('2d');
    var img = ctx.createImageData(S, S), px = img.data;
    var n = S * S;
    // Per pixel: the still picture (rgb 0..1 + alpha), where on the ring it is, and what it is.
    var base = new Float32Array(n * 4), bin = new Int16Array(n), band = new Float32Array(n), kind = new Uint8Array(n);
    var buf = new Float32Array(n * 3), alpha = new Float32Array(n);
    var i, x, y;
    for (y = 0; y < S; y++) for (x = 0; x < S; x++) {
      i = y * S + x;
      var dx = x - C, dy = y - C, r = Math.sqrt(dx * dx + dy * dy), a = Math.atan2(dy, dx);
      var ang = (a + Math.PI * 2.5) % (Math.PI * 2); // 0 at the top, clockwise
      bin[i] = Math.floor((ang / (Math.PI * 2)) * N) % N;
      band[i] = r - R;
      var c = [0, 0, 0], al = 0, nz = hash(i * 7 + 3) - 0.5;
      if (plate && r <= 30.5 * K) {
        // A steel flange seen face on: lit from the upper left, a bored hole in the middle.
        var lit = 0.5 + 0.5 * Math.cos(a + Math.PI * 0.75);
        var v = 0.075 + 0.025 * lit + nz * 0.018;
        c = [v, v * 1.03, v * 1.1];
        if (r > 30.5 * K - 1.2) { var e = 0.06 + 0.14 * lit; c = [e, e, e * 1.05]; }
        if (r < 10.5 * K) { c = [0.025, 0.025, 0.028]; if (r > 10.5 * K - 1) { var h2 = 0.04 + 0.1 * (1 - lit); c = [h2, h2, h2 * 1.05]; } }
        al = 1;
      }
      if (Math.abs(r - R) <= 1.2 * K) { kind[i] = 1; if (plate) { c = [0.03, 0.03, 0.033]; } }
      // Chalk: dashes either side of the joint, pale blue.
      var side = Math.abs(r - (R + 4.5 * K)) <= 0.6 || Math.abs(r - (R - 4.5 * K)) <= 0.6;
      if (side && ((ang * r) % (6 * K)) < 3.6 * K) {
        var ck = 0.55 + 0.2 * hash(i);
        c = [0.42 * ck, 0.6 * ck, 0.82 * ck];
        al = 1;
        kind[i] = 2;
      }
      base[i * 4] = c[0]; base[i * 4 + 1] = c[1]; base[i * 4 + 2] = c[2]; base[i * 4 + 3] = al;
    }

    var sparks = [], t0 = performance.now(), last = t0, raf = 0, col = [0, 0, 0];
    function add(i, r, g, b) { buf[i * 3] += r; buf[i * 3 + 1] += g; buf[i * 3 + 2] += b; alpha[i] = Math.max(alpha[i], Math.min(1, Math.max(r, g, b) * 1.4)); }

    function frame(now) {
      var dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      var t = (now - t0) / 1000;
      var lap = LAP / speed, w = (Math.PI * 2) / lap;
      var th = (t * w) % (Math.PI * 2);
      for (i = 0; i < n; i++) { buf[i * 3] = base[i * 4]; buf[i * 3 + 1] = base[i * 4 + 1]; buf[i * 3 + 2] = base[i * 4 + 2]; alpha[i] = base[i * 4 + 3]; }
      // The bead: each bin knows how long ago the arc passed it.
      for (i = 0; i < n; i++) {
        var bd = band[i];
        if (bd < -1.7 * K || bd > 1.7 * K) continue;
        var ba = ((bin[i] + 0.5) / N) * Math.PI * 2;
        var age = (((th - ba) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2) / w;
        if (age > t) continue;
        // The old crust falls away (chipped off) over the last part of the lap, a pixel at a time.
        var gone = (age / lap - 0.6) / 0.33;
        if (gone > hash(i * 13 + 5)) continue;
        var prof = 1 - Math.abs(bd) / (1.9 * K);
        var rip = 0.82 + 0.18 * Math.cos((ba * R * 1.6) / K);
        var crust = 0.2 * prof * rip;
        var hc = 2.4 * Math.exp(-age / 0.32);
        ramp(hc, col);
        buf[i * 3] = Math.max(crust * 1.05, col[0] * prof);
        buf[i * 3 + 1] = Math.max(crust, col[1] * prof);
        buf[i * 3 + 2] = Math.max(crust * 0.95, col[2] * prof);
        alpha[i] = 1;
      }
      // The arc: a white-yellow pool, a blue-white core, a flickering glow round it.
      var hx = C + Math.sin(th) * R, hy = C - Math.cos(th) * R;
      var fl = still ? 0.85 : 0.6 + 0.55 * Math.random();
      var gx0 = Math.max(0, Math.floor(hx - 12 * K)), gx1 = Math.min(S - 1, Math.ceil(hx + 12 * K));
      var gy0 = Math.max(0, Math.floor(hy - 12 * K)), gy1 = Math.min(S - 1, Math.ceil(hy + 12 * K));
      for (y = gy0; y <= gy1; y++) for (x = gx0; x <= gx1; x++) {
        i = y * S + x;
        var d2 = (x - hx) * (x - hx) + (y - hy) * (y - hy);
        var g = Math.exp(-d2 / (22 * K * K)) * 0.5 * fl;
        if (d2 < 3.2 * K * K) { buf[i * 3] = 1.6; buf[i * 3 + 1] = 1.45; buf[i * 3 + 2] = 1.0; alpha[i] = 1; }
        add(i, g, g * 0.92, g * 0.8);
      }
      // The rod, coming in from the upper right, its tip in the arc.
      for (var k = 1; k < 13 * K; k++) {
        var rx = Math.round(hx + 0.62 * k), ry = Math.round(hy - 0.78 * k);
        if (rx < 0 || ry < 0 || rx >= S || ry >= S) continue;
        i = ry * S + rx;
        var lk = Math.exp(-k / (5 * K)) * fl;
        var rod = k > 9 * K ? 0.05 : 0.3 + 0.9 * lk;
        buf[i * 3] = rod; buf[i * 3 + 1] = rod * 0.95; buf[i * 3 + 2] = rod * (k > 9 * K ? 1 : 0.85);
        alpha[i] = 1;
      }
      var core = Math.round(hy) * S + Math.round(hx);
      if (core >= 0 && core < n) { buf[core * 3] = 1.7; buf[core * 3 + 1] = 1.8; buf[core * 3 + 2] = 2.0; }
      // Sparks: thrown along the run and outward, falling, cooling from yellow to red.
      if (!still) {
        var spawn = Math.random() < 0.85 ? 2 + Math.floor(Math.random() * 3) : 0;
        for (k = 0; k < spawn; k++) {
          var tx = Math.cos(th), ty = Math.sin(th), ox = Math.sin(th), oy = -Math.cos(th);
          var sp = (25 + Math.random() * 55) * K, out = (Math.random() - 0.3) * 40 * K;
          sparks.push({ x: hx, y: hy, vx: tx * sp + ox * out + (Math.random() - 0.5) * 30 * K, vy: ty * sp + oy * out + ((Math.random() - 0.5) * 30 - 15) * K, l: 0, L: 0.25 + Math.random() * 0.45 });
        }
      }
      for (k = sparks.length - 1; k >= 0; k--) {
        var s = sparks[k];
        s.l += dt;
        if (s.l > s.L) { sparks.splice(k, 1); continue; }
        var px0 = s.x, py0 = s.y;
        s.vy += 140 * K * dt;
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        var f = s.l / s.L;
        ramp(2.1 * (1 - f) + 0.4, col);
        for (var q = 0; q <= 1; q += 0.5) {
          var sx = Math.round(px0 + (s.x - px0) * q), sy = Math.round(py0 + (s.y - py0) * q);
          if (sx < 0 || sy < 0 || sx >= S || sy >= S) continue;
          var m = q === 1 ? 0.55 : 0.3;
          add(sy * S + sx, col[0] * m, col[1] * m, col[2] * m);
        }
      }
      // Out: a soft roll-off so the brights stay coloured, hard pixels.
      for (i = 0; i < n; i++) {
        var R0 = buf[i * 3], G0 = buf[i * 3 + 1], B0 = buf[i * 3 + 2];
        px[i * 4] = 255 * (R0 / (1 + R0 * 0.35)) * 1.35;
        px[i * 4 + 1] = 255 * (G0 / (1 + G0 * 0.35)) * 1.35;
        px[i * 4 + 2] = 255 * (B0 / (1 + B0 * 0.35)) * 1.35;
        px[i * 4 + 3] = 255 * alpha[i];
      }
      ctx.putImageData(img, 0, 0);
      raf = requestAnimationFrame(frame);
    }
    raf = requestAnimationFrame(frame);
    return {
      canvas: cv,
      destroy: function () {
        cancelAnimationFrame(raf);
        if (cv.parentNode) cv.parentNode.removeChild(cv);
      },
    };
  }

  root.RingSeam = { mount: mount };
})(window);
