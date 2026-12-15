#!/usr/bin/env node
/*
  Автотесты «Пиксельной студии 3011».
  Запуск:  cd tools/pixel-studio/tests && npm install && node run.cjs
  Нужен Playwright с Chromium (require('playwright')). Для проверки видео — пакеты из package.json.
  Результат: чек-лист в консоли, out/report.json и out/REPORT.md.
  Флаги: --only=область,область  --quick (без долгих проверок скорости и стресс-теста)
*/
'use strict';
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const PAGE = 'file://' + path.resolve(__dirname, '..', 'pixel-studio-3011.html');
const OUT = path.join(__dirname, 'out');
const FIX = path.join(OUT, 'fixtures');
fs.mkdirSync(FIX, { recursive: true });
const args = process.argv.slice(2);
const ONLY = (args.find(a => a.startsWith('--only=')) || '').slice(7).split(',').filter(Boolean);
const QUICK = args.includes('--quick');

const LIBS = {};
for (const [url, mod, file] of [
  ['https://cdn.jsdelivr.net/npm/mp4-muxer@5.2.2/build/mp4-muxer.js', 'mp4-muxer', 'build/mp4-muxer.js'],
  ['https://cdn.jsdelivr.net/npm/webm-muxer@5.1.4/build/webm-muxer.js', 'webm-muxer', 'build/webm-muxer.js']]) {
  try { LIBS[url] = fs.readFileSync(path.join(__dirname, 'node_modules', mod, file), 'utf8'); } catch (e) { /* видео пропустим */ }
}
const HAVE_LIBS = Object.keys(LIBS).length === 2;
let FFPROBE = null; try { execFileSync('ffprobe', ['-version'], { stdio: 'ignore' }); FFPROBE = 'ffprobe'; } catch (e) { /* нет */ }

/* ---------- чек-лист ---------- */
const results = [];
let area = '';
const C = { pass: '\x1b[32m✔\x1b[0m', fail: '\x1b[31m✘\x1b[0m', skip: '\x1b[33m–\x1b[0m' };
class Skip extends Error {}
function ok(cond, msg) { if (!cond) throw new Error(msg || 'условие не выполнено'); }
function eq(a, b, msg) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${msg || 'ожидалось'}: ${JSON.stringify(b)}, получено ${JSON.stringify(a)}`); }
async function check(title, fn) {
  const t0 = Date.now();
  let status = 'pass', detail = '';
  try { const r = await fn(); if (typeof r === 'string') detail = r; }
  catch (e) { if (e instanceof Skip) { status = 'skip'; detail = e.message; } else { status = 'fail'; detail = String(e && e.message || e).split('\n')[0]; } }
  results.push({ area, title, status, detail, ms: Date.now() - t0 });
  console.log(`  ${C[status]} ${title}${detail ? '  — ' + detail : ''}`);
}
const section = (name) => { area = name; console.log('\n■ ' + name); };
const want = name => !ONLY.length || ONLY.some(o => name.toLowerCase().includes(o.toLowerCase()));

/* ---------- страница ---------- */
async function open(browser, opt = {}) {
  const ctx = await browser.newContext(opt.device ? { ...require('playwright').devices[opt.device] } : { viewport: opt.viewport || { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  p.errors = [];
  // Как на iOS: холст больше 16,7 Мп не создаётся — getContext возвращает null
  // Как на iOS: ролик не отдаёт кадры (loadeddata/canplay), пока его не перемотают или не запустят — события «первый кадр готов» не приходят вовсе
  if (opt.iosVideo) await p.addInitScript(() => { for (const ev of ['loadeddata', 'canplay', 'canplaythrough']) window.addEventListener(ev, e => e.stopImmediatePropagation(), true); });
  if (opt.iosCanvas) await p.addInitScript(() => { window.__bigCanvas = []; const g = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (...a) { if (this.width * this.height > 16777216) { window.__bigCanvas.push(this.width + '×' + this.height + (this.id ? ' #' + this.id : '')); return null; } return g.apply(this, a); }; });
  p.on('pageerror', e => p.errors.push('pageerror: ' + e.message));
  p.on('console', m => { if (m.type() === 'error' && !/ERR_TUNNEL|Failed to load resource/.test(m.text())) p.errors.push('console: ' + m.text()); });
  for (const url in LIBS) await p.route(url, r => r.fulfill({ contentType: 'text/javascript', body: LIBS[url] }));
  await p.addInitScript(o => {
    window.__saved = []; window.__q = []; window.__prompts = []; window.__dl = o.dl || 'ok';
    if (o.noRuntime) return;
    const sample = (input, opts) => new Promise((res, rej) => {
      window.__prompts.push(input);
      const it = window.__q.shift();
      if (!it) return rej({ code: 'upstream_error' });
      if (it.wait) { opts.signal.addEventListener('abort', () => rej({ code: 'cancelled' })); return; }
      if (it.error) return rej({ code: it.error });
      setTimeout(() => { if (opts.onText) opts.onText({ text: it.text, delta: it.text }); res({ text: it.text }); }, it.delay || 20);
    });
    const downloads = { save: async r => {
      if (window.__dl === 'declined') throw { code: 'declined' };
      const buf = new Uint8Array(await r.data.arrayBuffer()); let s = '';
      for (let i = 0; i < buf.length; i += 8192) s += String.fromCharCode.apply(null, buf.subarray(i, i + 8192));
      window.__saved.push([r.filename, btoa(s)]); return { status: 'saved' };
    } };
    window.claude = { use: async n => n === 'sample' ? (o.noSample ? null : sample) : n === 'downloads' ? (o.noDownloads ? null : downloads) : null };
  }, opt);
  // телефон: страница с <meta viewport>, как её отдаёт claude.ai (в самом файле этой строки нет — её добавляет обёртка артефакта)
  if (opt.device) {
    const ph = path.join(__dirname, 'out', 'phone-page.html'); fs.mkdirSync(path.dirname(ph), { recursive: true });
    fs.writeFileSync(ph, '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">' + fs.readFileSync(PAGE.slice(7), 'utf8'));
    await p.goto('file://' + ph);
  } else await p.goto(PAGE);
  await p.waitForFunction(() => typeof G !== 'undefined' && G.rgb && G.W > 0, null, { timeout: 20000 });
  await settle(p);
  return p;
}
async function settle(p, extra = 40) {
  await p.waitForFunction(() => !raf && dirty === null, null, { timeout: 30000 });
  await p.waitForTimeout(extra);
}
const hash = p => p.evaluate(() => {
  const h = cv => { const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data; let a = 2166136261; for (let i = 0; i < d.length; i += 3) a = Math.imul(a ^ d[i], 16777619); return cv.width + 'x' + cv.height + ':' + (a >>> 0); };
  return { g: h(gridCv), a: h(document.querySelector('#after')) };
});
const setS = (p, fn, stage = 'A') => p.evaluate(([f, st]) => { (0, eval)('(' + f + ')')(S); syncUI(); invalidate(st); }, [fn.toString(), stage]).then(() => settle(p));
// Глубокое слияние объекта в S (без замыканий — можно передавать переменные теста)
const setP = (p, patch, stage = 'A') => p.evaluate(([pt, st]) => { const m = (t, s) => { for (const k in s) { if (s[k] && typeof s[k] === 'object' && !Array.isArray(s[k]) && t[k] && typeof t[k] === 'object') m(t[k], s[k]); else t[k] = s[k]; } }; m(S, pt); syncUI(); invalidate(st); }, [patch, stage]).then(() => settle(p));
const tab = async (p, t) => { await p.click(`.ptabs button[data-tab="${t}"]`); await p.waitForTimeout(40); };
async function slide(p, id, v) { await p.fill('#' + id, String(v)); await p.dispatchEvent('#' + id, 'input'); await settle(p); }
async function changes(p, fn, which = 'g') { const a = await hash(p); await fn(); await settle(p); const b = await hash(p); return a[which] !== b[which]; }
const gridColors = p => p.evaluate(() => { const d = gridCv.getContext('2d').getImageData(0, 0, gridCv.width, gridCv.height).data, s = new Set(); for (let i = 0; i < d.length; i += 4) s.add((d[i] << 16) | (d[i + 1] << 8) | d[i + 2]); return [...s]; });
const palKeys = p => p.evaluate(() => G.pal.map(c => (Math.round(c[0]) << 16) | (Math.round(c[1]) << 8) | Math.round(c[2])));
const waitSaved = (p, n = 1) => p.waitForFunction(n => window.__saved.length >= n, n, { timeout: 15000 });
const saved = async p => (await p.evaluate(() => window.__saved.splice(0))).map(([n, d]) => ({ name: n, buf: Buffer.from(d, 'base64') }));
const noErrors = async p => { ok(!p.errors.length, p.errors.slice(0, 3).join(' | ')); };

/* ---------- разбор файлов ---------- */
function pngSize(b) { ok(b.slice(1, 4).toString() === 'PNG', 'не PNG'); return [b.readUInt32BE(16), b.readUInt32BE(20)]; }
function gifInfo(b) {
  ok(b.slice(0, 6).toString() === 'GIF89a', 'не GIF89a');
  const w = b.readUInt16LE(6), h = b.readUInt16LE(8);
  let i = 13; if (b[10] & 0x80) i += 3 * (2 << (b[10] & 7));
  let frames = 0, loop = false, delays = [];
  const skipSub = () => { while (b[i]) i += b[i] + 1; i++; };
  while (i < b.length) {
    const t = b[i++];
    if (t === 0x3B) break;
    if (t === 0x21) { const lab = b[i++]; if (lab === 0xF9) { delays.push(b.readUInt16LE(i + 2)); } if (lab === 0xFF && b.slice(i + 1, i + 12).toString() === 'NETSCAPE2.0') loop = true; skipSub(); }
    else if (t === 0x2C) { frames++; const pk = b[i + 8]; i += 9; if (pk & 0x80) i += 3 * (2 << (pk & 7)); i++; skipSub(); }
    else throw new Error('битый блок GIF');
  }
  return { w, h, frames, loop, delay: delays[0] };
}
function probe(file) {
  if (!FFPROBE) return null;
  const out = execFileSync(FFPROBE, ['-v', 'error', '-count_frames', '-show_entries', 'stream=codec_name,width,height,nb_read_frames', '-show_entries', 'format=duration', '-of', 'json', file]).toString();
  const j = JSON.parse(out), s = j.streams[0];
  return { codec: s.codec_name, w: s.width, h: s.height, frames: +s.nb_read_frames, dur: +j.format.duration };
}

const HAVE = { ffmpeg: false, gifs: false };
/* ---------- заготовки картинок ---------- */
async function makeFixtures(browser) {
  const p = await (await browser.newContext()).newPage();
  await p.goto('about:blank');
  const files = await p.evaluate(async () => {
    const mk = async (w, h, draw, type, q) => { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); const b = await new Promise(r => c.toBlob(r, type, q)); const u = new Uint8Array(await b.arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode.apply(null, u.subarray(i, i + 8192)); return btoa(s); };
    const scene = (x, w, h) => { const g = x.createLinearGradient(0, 0, 0, h * 0.5); g.addColorStop(0, '#5d7fb0'); g.addColorStop(1, '#b9c8d8'); x.fillStyle = g; x.fillRect(0, 0, w, h); x.fillStyle = '#5a6e34'; x.fillRect(0, h * 0.5, w, h / 2); x.strokeStyle = '#3f4f22'; x.lineWidth = 3; for (let k = -w; k < 2 * w; k += w / 20) { x.beginPath(); x.moveTo(w / 2, h / 2); x.lineTo(k, h); x.stroke(); } x.fillStyle = '#b07a58'; x.fillRect(w * 0.38, h * 0.3, w * 0.24, h * 0.2); x.fillStyle = '#7a3a30'; x.beginPath(); x.moveTo(w * 0.36, h * 0.3); x.lineTo(w / 2, h * 0.18); x.lineTo(w * 0.64, h * 0.3); x.fill(); };
    return {
      'scene.jpg': await mk(1200, 900, scene, 'image/jpeg', 0.9),
      'big.jpg': await mk(4000, 3000, scene, 'image/jpeg', 0.85),
      'tall.png': await mk(300, 1400, scene, 'image/png'),
      'tiny.png': await mk(40, 30, (x, w, h) => { x.fillStyle = '#c33'; x.fillRect(0, 0, w, h); }, 'image/png'),
      'photo.webp': await mk(800, 800, scene, 'image/webp', 0.9),
      'flat.png': await mk(600, 600, (x, w, h) => { x.fillStyle = '#4a6'; x.fillRect(0, 0, w, h); for (let i = 0; i < 400; i++) { x.fillStyle = i % 2 ? '#fff' : '#000'; x.fillRect((i * 37) % w, (i * 91) % h, 1, 1); } }, 'image/png'),
      'swatch.png': await mk(40, 8, x => { ['#101820', '#3a5f4a', '#8fb35a', '#e8d27a', '#fff6e0'].forEach((c, i) => { x.fillStyle = c; x.fillRect(i * 8, 0, 8, 8); }); }, 'image/png')
    };
  });
  for (const [n, d] of Object.entries(files)) fs.writeFileSync(path.join(FIX, n), Buffer.from(d, 'base64'));
  fs.writeFileSync(path.join(FIX, 'note.txt'), 'не картинка');
  fs.writeFileSync(path.join(FIX, 'test.gpl'), 'GIMP Palette\nName: Тест GPL\nColumns: 4\n#\n  0   0   0\tчёрный\n255 255 255\tбелый\n200  40  40 red\n 40 200  40 green\n 40  40 200 blue\n');
  fs.writeFileSync(path.join(FIX, 'test.pal'), 'JASC-PAL\r\n0100\r\n4\r\n16 16 16\r\n80 90 100\r\n180 170 120\r\n250 240 220\r\n');
  fs.writeFileSync(path.join(FIX, 'paintnet.txt'), '; paint.net Palette File\n; Colors: 3\nFF112233\nFF445566\nFFAABBCC\n');
  fs.writeFileSync(path.join(FIX, 'lines.hex'), '0d2b45\n203c56\n544e68\n8d697a\nd08159\nffaa5e\n');
  fs.writeFileSync(path.join(FIX, 'lospec.json'), JSON.stringify({ name: 'Болотный свет', author: 'тест', colors: ['0b1a12', '1f3b2a', '4f7a3c', 'a3b85c', 'e9e4b0'] }));
  fs.writeFileSync(path.join(FIX, 'broken.json'), '{"colors": [');
  fs.writeFileSync(path.join(FIX, 'rgb.json'), JSON.stringify([[0, 0, 0], [255, 0, 0], { r: 0, g: 0, b: 255 }]));
  fs.writeFileSync(path.join(FIX, 'rgba.hex'), 'ff004480\n00ff00ff\n#0000ffff\n');
  fs.writeFileSync(path.join(FIX, 'semi.hex'), '#112233;#445566\n');
  fs.writeFileSync(path.join(FIX, 'broken.mp4'), 'не видео');
  // ролики: 3 с — красная, зелёная, синяя секунда, по кадру едет белый квадрат
  try {
    const ff = a => execFileSync('ffmpeg', ['-v', 'error', '-y', ...a], { cwd: FIX });
    ff(['-f', 'lavfi', '-i', 'color=c=red:s=320x240:d=1:r=30', '-f', 'lavfi', '-i', 'color=c=lime:s=320x240:d=1:r=30', '-f', 'lavfi', '-i', 'color=c=blue:s=320x240:d=1:r=30', '-f', 'lavfi', '-i', 'color=c=white:s=40x40:d=3:r=30',
      '-filter_complex', "[0][1][2]concat=n=3:v=1[bg];[bg][3]overlay=x='t*90':y=100,format=yuv420p[v]", '-map', '[v]', '-c:v', 'libx264', '-g', '30', 'clip.mp4']);
    ff(['-i', 'clip.mp4', '-c:v', 'libvpx-vp9', '-b:v', '300k', 'clip.webm']);
    ff(['-i', 'clip.mp4', '-c:v', 'copy', 'clip.mov']);
    ff(['-f', 'lavfi', '-i', 'testsrc=s=64x48:d=25:r=10', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', 'long.mp4']);
    try { ff(['-i', 'clip.mp4', '-c:v', 'libx265', '-tag:v', 'hvc1', '-x265-params', 'log-level=error', 'hevc.mov']); } catch (e) { /* нет libx265 */ }
    ff(['-f', 'lavfi', '-i', 'testsrc2=s=5712x4284', '-frames:v', '1', '-q:v', '5', 'photo24mp.jpg']);   // как фото iPhone 15 (24 Мп)
    HAVE.ffmpeg = true;
  } catch (e) { /* нет ffmpeg — проверки видео пропустим */ }
  try { execFileSync('python3', ['-I', path.join(__dirname, 'make-gifs.py'), FIX], { stdio: 'ignore' }); HAVE.gifs = true; } catch (e) { /* нет Pillow */ }
  fs.writeFileSync(path.join(FIX, 'many.hex'), Array.from({ length: 100 }, (_, i) => ((i * 2654435761) >>> 8 & 0xffffff).toString(16).padStart(6, '0')).join('\n'));
  await p.close();
}

/* ======================================================================== */
(async () => {
  const browser = await chromium.launch();
  await makeFixtures(browser);
  const t0 = Date.now();
  let p = await open(browser);
  const FIXP = n => path.join(FIX, n);
  const plan = await p.evaluate(() => JSON.stringify(DEMO_PLAN));

  if (want('старт')) {
    section('1. Старт');
    await check('страница открывается без ошибок в консоли', () => noErrors(p));
    await check('пример сцены уже нарисован: сетка 108×192, есть палитра', async () => { const r = await p.evaluate(() => [G.W, G.H, G.pal.length, S.mode]); eq(r, [108, 192, 22, 'image']); });
    await check('пример взят с запасом за рамкой (масштаб кадра 2,2)', async () => { eq(await p.evaluate(() => S.crop.zoom), 2.2); });
    await check('история отмены начата, кнопки в верном состоянии', async () => { eq(await p.evaluate(() => [HIST.stack.length >= 1, $('#undoBtn').disabled, $('#redoBtn').disabled]), [true, true, true]); });
    await check('у каждого ползунка есть число справа', async () => { eq(await p.$$eval('.row', rows => rows.filter(r => !r.querySelector('output') || !r.querySelector('output').textContent).length), 0); });
    await check('у анимируемых ползунков есть кнопка ◆ и место под редактор', async () => { const r = await p.evaluate(() => [Object.keys(RANGES).length, document.querySelectorAll('.kbtn').length, document.querySelectorAll('.kedit').length]); ok(r[0] > 40 && r[0] === r[1] && r[1] === r[2], JSON.stringify(r)); return `${r[0]} ползунков`; });
    await check('все id в разметке уникальны', async () => { const d = await p.evaluate(() => { const m = {}; document.querySelectorAll('[id]').forEach(e => { m[e.id] = (m[e.id] || 0) + 1; }); return Object.entries(m).filter(([, c]) => c > 1).map(([k]) => k); }); eq(d, [], 'повторы id'); });
    await check('у полей ввода есть подпись или aria-label', async () => { const d = await p.evaluate(() => [...document.querySelectorAll('input,select,textarea')].filter(e => e.type !== 'hidden' && e.type !== 'file' && !e.getAttribute('aria-label') && !(e.id && document.querySelector(`label[for="${e.id}"]`)) && !e.closest('label')).map(e => e.id || e.dataset.bind || e.dataset.kf)); eq(d, [], 'без подписи'); });
  }

  if (want('источник')) {
    section('2. Источник: загрузка и кадр');
    for (const f of ['scene.jpg', 'photo.webp', 'tall.png']) {
      await check(`загрузка ${f} через «Открыть…»`, async () => { await p.setInputFiles('#fileIn', FIXP(f)); await p.waitForFunction(n => $('#srcName').textContent.startsWith(n), f); await settle(p, 200); eq(await p.evaluate(() => [S.mode, S.crop.zoom]), ['image', 1]); });
    }
    await check('большое фото 4000×3000 уменьшается до 2048 по длинной стороне', async () => { await p.setInputFiles('#fileIn', FIXP('big.jpg')); await p.waitForFunction(() => $('#srcName').textContent.startsWith('big')); await settle(p, 200); eq(await p.evaluate(() => [src.width, src.height]), [2048, 1536]); });
    await check('крошечная картинка 40×30 обрабатывается', async () => { await p.setInputFiles('#fileIn', FIXP('tiny.png')); await p.waitForFunction(() => $('#srcName').textContent.startsWith('tiny')); await settle(p, 200); eq(await p.evaluate(() => [G.W, G.H]), [108, 192]); });
    await check('не-картинка отклоняется с понятным сообщением', async () => { await p.setInputFiles('#fileIn', FIXP('note.txt')); await p.waitForTimeout(150); ok(/Нужен файл изображения/.test(await p.textContent('#toast'))); });
    await check('перетаскивание файла: подсказка появляется и скрывается, файл загружается', async () => {
      const b64 = fs.readFileSync(FIXP('scene.jpg')).toString('base64');
      const r = await p.evaluate(async b64 => { const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); const dt = new DataTransfer(); dt.items.add(new File([u], 'drop.jpg', { type: 'image/jpeg' })); window.dispatchEvent(new DragEvent('dragenter', { dataTransfer: dt, bubbles: true, cancelable: true })); const shown = !$('#dropHint').hidden; window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })); await new Promise(r => setTimeout(r, 500)); return [shown, $('#dropHint').hidden, $('#srcName').textContent.startsWith('drop')]; }, b64);
      eq(r, [true, true, true]); await settle(p);
    });
    await check('вставка картинки из буфера (Ctrl+V)', async () => {
      const b64 = fs.readFileSync(FIXP('photo.webp')).toString('base64');
      ok(await p.evaluate(async b64 => { const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); const dt = new DataTransfer(); dt.items.add(new File([u], 'paste.webp', { type: 'image/webp' })); window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true })); await new Promise(r => setTimeout(r, 500)); return $('#srcName').textContent.startsWith('paste'); }, b64));
      await settle(p);
    });
    await p.setInputFiles('#fileIn', FIXP('scene.jpg')); await p.waitForFunction(() => $('#srcName').textContent.startsWith('scene')); await settle(p, 200);
    await tab(p, 'src');
    await check('рамка кадра тянется мышью и меняет картинку', async () => {
      const b = await p.locator('#cropCv').boundingBox(), before = await p.evaluate(() => S.crop.cx), h0 = await hash(p);
      await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await p.mouse.down(); await p.mouse.move(b.x + b.width / 2 + 40, b.y + b.height / 2, { steps: 4 }); await p.mouse.up(); await settle(p);
      ok(before !== await p.evaluate(() => S.crop.cx), 'cx не изменился'); ok(h0.g !== (await hash(p)).g, 'картинка не изменилась');
    });
    await check('колесо над рамкой меняет масштаб кадра', async () => { const b = await p.locator('#cropCv').boundingBox(); const z0 = await p.evaluate(() => S.crop.zoom); await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await p.mouse.wheel(0, -200); await settle(p); ok(await p.evaluate(() => S.crop.zoom) > z0); });
    await check('рамка не выходит за картинку при любом сдвиге', async () => { await setS(p, s => { s.crop.cx = 5; s.crop.cy = -3; s.crop.zoom = 2; }); const r = await p.evaluate(() => { const c = cropRect(); return c.x >= 0 && c.y >= 0 && c.x + c.w <= src.width + 0.01 && c.y + c.h <= src.height + 0.01; }); ok(r); });
    await check('«Кадр по X/Y» выключены, когда кадр во всю картинку, и включаются при масштабе > 1', async () => {
      await setS(p, s => { s.crop = { cx: 0.5, cy: 0.5, zoom: 1 }; });
      const a = await p.evaluate(() => [$('#r-crop-cx').disabled || $('#r-crop-cy').disabled, /увеличьте/.test($('#cropHint').textContent) || !$('#r-crop-cx').disabled]);
      await setS(p, s => { s.crop.zoom = 2; });
      const b2 = await p.evaluate(() => [$('#r-crop-cx').disabled, $('#r-crop-cy').disabled]);
      ok(a[0] && a[1], 'при zoom=1 одна из осей должна быть заблокирована'); eq(b2, [false, false]);
    });
    await check('ползунки «Кадр по X/Y» двигают кадр', async () => { ok(await changes(p, () => slide(p, 'r-crop-cx', 0.3))); ok(await changes(p, () => slide(p, 'r-crop-cy', 0.7))); });
    for (const asp of ['1:1', '9:16']) {
      await check(`формат ${asp}: правильная высота сетки и пропорция кадра`, async () => {
        await p.click(`#aspectSeg button[data-aspect="${asp}"]`); await settle(p);
        const r = await p.evaluate(() => { const c = cropRect(); return [G.W, G.H, +(c.w / c.h).toFixed(3)]; });
        eq(r, asp === '1:1' ? [108, 108, 1] : [108, 192, +(108 / 192).toFixed(3)]);
      });
    }
  }

  if (want('ролик') || want('видео') || want('источник')) {
    section('2а. Ролик: видео и GIF как источник');
    const loadClip = async (f, re) => { await p.setInputFiles('#fileIn', FIXP(f)); await p.waitForFunction(([f, r]) => $('#srcName').textContent.startsWith(f) || new RegExp(r).test($('#toast').textContent), [f, (re || /^$/).source], { timeout: 30000 }); await settle(p, 150); };
    const needGif = () => { if (!HAVE.gifs) throw new Skip('нет python3 с Pillow'); };
    const needVid = () => { if (!HAVE.ffmpeg) throw new Skip('нет ffmpeg'); };
    const cmpRef = (name, n) => p.evaluate(async ([refs, n]) => {
      let worst = 0;
      for (let k = 0; k < n; k++) {
        const img = new Image(); img.src = 'data:image/png;base64,' + refs[k]; await img.decode();
        const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const x = c.getContext('2d'); x.drawImage(img, 0, 0);
        const a = x.getImageData(0, 0, c.width, c.height).data, b = CLIP.frames[k].cv.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        for (let i = 0; i < a.length; i += 4) { if (a[i + 3] < 128 && b[i + 3] < 128) continue; for (let j = 0; j < 4; j++) worst = Math.max(worst, Math.abs(a[i + j] - b[i + j])); }
      }
      return worst;
    }, [Array.from({ length: n }, (_, k) => fs.readFileSync(FIXP(`${name}_ref${k}.png`)).toString('base64')), n]);
    await check('анимированный GIF (частичные кадры): 6 кадров, 0,6 с, 10 к/с, кадры совпадают с эталоном Pillow', async () => {
      needGif(); await loadClip('anim.gif');
      eq(await p.evaluate(() => [CLIP.kind, CLIP.frames.length, +CLIP.dur.toFixed(2), S.anim.fps, nFrames()]), ['gif', 6, 0.6, 10, 6]);
      eq(await cmpRef('anim', 6), 0, 'расхождение');
    });
    await check('GIF с прозрачностью, очисткой кадра, чересстрочный и с разными задержками — кадры точные, время кадров верное', async () => {
      needGif(); await loadClip('trans.gif');
      eq(await p.evaluate(() => [CLIP.frames.length, +CLIP.dur.toFixed(2), [0.02, 0.06, 0.2, 0.45].map(t => CLIP.frames.indexOf(gifFrameAt(CLIP, t)))]), [4, 0.5, [0, 1, 2, 3]]);
      eq(await cmpRef('trans', 4), 0, 'расхождение');
    });
    await check('GIF из одного кадра открывается обычной картинкой', async () => { needGif(); await loadClip('still.gif'); eq(await p.evaluate(() => [!!CLIP, $('#clipBox').hidden]), [false, true]); });
    for (const f of ['clip.mp4', 'clip.webm', 'clip.mov']) {
      await check(`видео ${f}: 3 с, 36 кадров при 12 к/с, кадр по времени точный (красный → зелёный → синий)`, async () => {
        needVid(); await loadClip(f);
        const r = await p.evaluate(async () => { const out = []; for (const i of [0, 11, 12, 23, 24, 35]) { await clipDraw(CLIP, i); const d = CLIP.ctx.getImageData(10, 10, 1, 1).data; out.push(d[0] > 200 ? 'r' : d[1] > 200 ? 'g' : d[2] > 200 ? 'b' : '?'); } return [CLIP.kind, +CLIP.dur.toFixed(1), nFrames(), out.join('')]; });
        eq(r, ['video', 3, 36, 'rrggbb']);
      });
    }
    await check('блок ролика: сведения, «кадров» на таймлайне = длине ролика и не правится, линейка видна без дорожек', async () => {
      needVid(); await tab(p, 'src');
      eq(await p.evaluate(() => [$('#clipBox').hidden, /Видео · 320×240/.test($('#clipInfo').textContent), $('#tlFrames').disabled, +$('#tlFrames').value, $('#tlGrid').hidden, !!$('#tlRuler'), S.anim.loops]), [false, true, true, 36, false, true, 1]);
    });
    await check('к/с меняют число кадров: 6 → 18, 24 → 72', async () => {
      needVid();
      await p.fill('#tlFps', '6'); await p.dispatchEvent('#tlFps', 'change'); await settle(p); eq(await p.evaluate(() => nFrames()), 18);
      await p.fill('#tlFps', '24'); await p.dispatchEvent('#tlFps', 'change'); await settle(p); eq(await p.evaluate(() => nFrames()), 72);
      await p.fill('#tlFps', '12'); await p.dispatchEvent('#tlFps', 'change'); await settle(p);
    });
    await check('«Начало» и «Конец» режут отрезок: с 1 с — 24 кадра и первый зелёный; до 2 с — 12 кадров', async () => {
      needVid(); await slide(p, 'clipStart', 1);
      const r = await p.evaluate(async () => { await clipDraw(CLIP, 0); const d = CLIP.ctx.getImageData(10, 10, 1, 1).data; return [nFrames(), d[1] > 200, $('#clipStartOut').textContent]; });
      eq(r, [24, true, '1,0 с']);
      await slide(p, 'clipEnd', 2); eq(await p.evaluate(() => [nFrames(), +CLIP.start.toFixed(2), +CLIP.end.toFixed(2)]), [12, 1, 2]);
      await slide(p, 'clipEnd', 0.5); ok(await p.evaluate(() => CLIP.end - CLIP.start >= 2 / S.anim.fps - 1e-9 && CLIP.start >= 0), 'отрезок короче двух кадров');
      await slide(p, 'clipStart', 0); await slide(p, 'clipEnd', 3); eq(await p.evaluate(() => nFrames()), 36);
    });
    await check('бегунок таймлайна показывает нужный кадр ролика (кадр 30 — синий, клавиша «,» — шаг назад)', async () => {
      needVid(); await p.evaluate(() => setPlayhead(30)); await p.waitForFunction(() => CLIP.curKey === clipKey(30)); await settle(p);
      ok(await p.evaluate(() => { const d = src.getContext('2d').getImageData(10, 10, 1, 1).data; return d[2] > 200 && src === CLIP.cv; }), 'не синий');
      await p.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: ',', bubbles: true }))); await p.waitForFunction(() => CLIP.curKey === clipKey(29)); eq(await p.evaluate(() => TL.frame), 29);
    });
    await check('палитра на весь ролик собирается по нескольким кадрам: в ней есть и красный, и зелёный, и синий', async () => {
      needVid(); await setP(p, { palette: { method: 'median', colors: 8 }, tint: 0, vignette: 0, pre: { brightness: 0, contrast: 0, saturation: 100, gamma: 1 }, gmap: { on: false } }, 'A');
      const pal = await p.evaluate(async () => { const r = await clipPalette(); restoreAfterFrames(); return r; }); await settle(p);
      const has = f => pal.some(c => f(c[0], c[1], c[2]));
      ok(has((r, g, b) => r > 150 && g < 100 && b < 100) && has((r, g, b) => g > 150 && r < 100) && has((r, g, b) => b > 150 && r < 100), JSON.stringify(pal));
    });
    await check('проигрывание идёт по кадрам ролика с одной палитрой, «Стоп» возвращает кадр бегунка', async () => {
      needVid(); await p.evaluate(() => setPlayhead(0));
      const r = await p.evaluate(async () => { startPreview(); const seen = new Set(), pals = new Set(); for (let k = 0; k < 30; k++) { await new Promise(r => setTimeout(r, 60)); seen.add(TL.frame); if (anim.pal) pals.add(JSON.stringify(anim.pal)); } stopPreview(); return [seen.size, pals.size]; });
      ok(r[0] >= 5, 'кадров ' + r[0]); eq(r[1], 1, 'палитра менялась'); await settle(p, 200);
    });
    await check('GIF из ролика: 36 кадров, кадры разные (красный и синий), в одной палитре', async () => {
      needVid(); const was = await p.evaluate(() => [S.pix.look, S.shore.notesOn]); await setS(p, s => { s.anim.size = 'small'; s.shore.on = false; s.shore.notesOn = false; s.pix.look = 'none'; }, 'N');
      await p.click('#tbGif'); await waitSaved(p); const [f] = await saved(p); const g = gifInfo(f.buf); eq(g.frames, 36);
      const r = await p.evaluate(b64 => { const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); const d = decodeGif(u); const px = k => Array.from(d.frames[k].cv.getContext('2d').getImageData(d.w >> 1, 4, 1, 1).data.slice(0, 3)); const cols = new Set(); for (const fr of d.frames) { const a = fr.cv.getContext('2d').getImageData(0, 0, d.w, d.h).data; for (let i = 0; i < a.length; i += 4) cols.add(a[i] << 16 | a[i + 1] << 8 | a[i + 2]); } return [px(2), px(32), cols.size]; }, f.buf.toString('base64'));
      ok(r[0].join() !== r[1].join(), 'кадры одинаковые'); ok(r[2] <= 8, `цветов во всём GIF ${r[2]}`); await p.evaluate(w => { S.shore.on = true; [S.pix.look, S.shore.notesOn] = w; syncUI(); invalidate('N'); }, was); await settle(p);
      return `цветов во всём GIF: ${r[2]}`;
    });
    await check('свой GIF, загруженный обратно, раскодирован точно: первый кадр совпадает с браузерным', async () => {
      needVid(); await setS(p, s => { s.anim.size = 'small'; }, 'N'); await p.click('#tbGif'); await waitSaved(p); const [f] = await saved(p);
      const r = await p.evaluate(async b64 => { const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); const d = decodeGif(u); const img = new Image(); img.src = URL.createObjectURL(new Blob([u], { type: 'image/gif' })); await img.decode(); const c = document.createElement('canvas'); c.width = d.w; c.height = d.h; const x = c.getContext('2d'); x.drawImage(img, 0, 0); const a = x.getImageData(0, 0, d.w, d.h).data, b = d.frames[0].cv.getContext('2d').getImageData(0, 0, d.w, d.h).data; let m = 0; for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i])); return [d.frames.length, m]; }, f.buf.toString('base64'));
      eq(r, [36, 0]); await settle(p);
    });
    await check('MP4 из ролика: 36 кадров, 3,0 с (ffprobe)', async () => {
      needVid(); if (!HAVE_LIBS) throw new Skip('нет пакетов'); await setS(p, s => { s.anim.vsize = 'small'; s.anim.vformat = 'auto'; }, 'N');
      await p.click('#tbMp4'); await waitSaved(p); const [f] = await saved(p); const file = path.join(OUT, 'clip-test.' + f.name.split('.').pop()); fs.writeFileSync(file, f.buf);
      const pr = probe(file); if (!pr) return 'ffprobe нет'; eq([pr.frames, +pr.dur.toFixed(1)], [36, 3]); await settle(p);
    });
    await check('ключи ползунков растягиваются на весь ролик, фишай и эффекты работают покадрово без ошибок', async () => {
      needVid();
      const r = await p.evaluate(async () => { S.keys['tint'] = { mode: 'keys', ease: 'linear', smooth: false, keys: [{ t: 0, v: 0 }, { t: 1, v: 0.8 }] }; S.fisheye = 0.6; S.fx.ca = 2; renderKeyUI(); renderTimeline(); const v = [0, 35].map(i => evalTrack('tint', i, nFrames())); const pal = await lockedPalA(); const hs = new Set(); for (const i of [0, 18, 35]) { await clipPrep(i); computeAnimFrame(i, nFrames(), pal, () => {}); const d = G.out; let h = 0; for (let k = 0; k < d.length; k += 7) h = (h * 31 + d[k]) | 0; hs.add(h); } delete S.keys['tint']; S.fisheye = 0; S.fx.ca = 0; renderKeyUI(); renderTimeline(); restoreAfterFrames(); return [v, hs.size]; });
      eq(r, [[0, 0.8], 3]); await settle(p);
    });
    await check('режим «Из текста» с роликом — обычный таймлайн; назад — снова ролик', async () => {
      needVid(); await p.click('#tabText'); await settle(p); eq(await p.evaluate(() => [nFrames(), $('#tlFrames').disabled]), [16, false]);
      await p.click('#tabImage'); await settle(p); eq(await p.evaluate(() => [nFrames(), $('#tlFrames').disabled, $('#clipBox').hidden]), [36, true, false]);
    });
    await check('длинный ролик (25 с при 30 к/с): берутся первые 600 кадров = 20 с, об этом сказано', async () => {
      needVid(); await p.evaluate(() => { S.anim.fps = 30; }); await p.setInputFiles('#fileIn', FIXP('long.mp4')); await p.waitForFunction(() => $('#srcName').textContent.startsWith('long')); await settle(p, 150);
      await p.fill('#tlFps', '30'); await p.dispatchEvent('#tlFps', 'change'); await settle(p);
      eq(await p.evaluate(() => [nFrames(), +clipLen().toFixed(1)]), [600, 20]);
      await p.fill('#tlFps', '12'); await p.dispatchEvent('#tlFps', 'change'); await settle(p);
    });
    await check('битое видео — понятное сообщение, прежний источник остаётся', async () => {
      needVid(); const was = await p.textContent('#srcName'); await p.setInputFiles('#fileIn', FIXP('broken.mp4'));
      await p.waitForFunction(() => /Видео не открылось/.test($('#toast').textContent), null, { timeout: 30000 }); eq(await p.textContent('#srcName'), was); ok(await p.evaluate(() => !!CLIP));
    });
    await check('кодек ролика определяется по байтам файла (H.264 в .mov и .mp4, VP9 в .webm, HEVC)', async () => {
      needVid(); const r = {};
      for (const f of ['clip.mov', 'clip.mp4', 'clip.webm', 'hevc.mov']) { if (!fs.existsSync(FIXP(f))) continue; r[f] = await p.evaluate(async b64 => sniffCodec(new Blob([Uint8Array.from(atob(b64), ch => ch.charCodeAt(0))])), fs.readFileSync(FIXP(f)).toString('base64')); }
      eq([r['clip.mov'], r['clip.mp4'], r['clip.webm']], ['H.264', 'H.264', 'VP9']); if (r['hevc.mov']) eq(r['hevc.mov'], 'HEVC');
      return JSON.stringify(r);
    });
    await check('ролик HEVC (как с iPhone): открывается, а если браузер не умеет — сообщение с кодеком и подсказкой', async () => {
      needVid(); if (!fs.existsSync(FIXP('hevc.mov'))) throw new Skip('ffmpeg без libx265');
      await p.evaluate(() => { $('#toast').textContent = ''; });
      await p.setInputFiles('#fileIn', { name: 'IMG_0420.MOV', mimeType: 'video/quicktime', buffer: fs.readFileSync(FIXP('hevc.mov')) });
      await p.waitForFunction(() => $('#srcName').textContent.startsWith('IMG_0420') || /Видео не открылось/.test($('#toast').textContent), null, { timeout: 40000 });
      const t = await p.textContent('#toast');
      if (/Видео не открылось/.test(t)) { ok(/кодек HEVC/.test(t) && /Telegram/.test(t), t); return 'этот браузер HEVC не читает — сообщение понятное'; }
      return 'открылся';
    });
    await check('iPhone: кадры ролика грузятся, только когда его перематывают — .MOV из медиатеки всё равно открывается, кадры верные', async () => {
      needVid();
      const r = await open(browser, { device: 'iPhone 13', iosVideo: true, iosCanvas: true });
      const t0 = Date.now();
      await r.setInputFiles('#fileIn', { name: 'IMG_0421.MOV', mimeType: 'video/quicktime', buffer: fs.readFileSync(FIXP('clip.mov')) });
      await r.waitForFunction(() => $('#srcName').textContent.startsWith('IMG_0421') || /Видео не открылось/.test($('#toast').textContent), null, { timeout: 40000 });
      ok(!/не открылось/.test(await r.textContent('#toast')), await r.textContent('#toast'));
      const col = await r.evaluate(async () => { const out = []; for (const i of [0, 12, 24]) { await clipDraw(CLIP, i); const d = CLIP.ctx.getImageData(10, 10, 1, 1).data; out.push(d[0] > 200 ? 'r' : d[1] > 200 ? 'g' : d[2] > 200 ? 'b' : '?'); } return out.join(''); });
      eq(col, 'rgb'); ok(Date.now() - t0 < 15000, 'открывался ' + (Date.now() - t0) + ' мс');
      eq(await r.evaluate(() => window.__bigCanvas), []); await noErrors(r); await r.context().close();
      return (Date.now() - t0) + ' мс';
    });
    await check('видео, брошенное в окно во время сборки GIF, открывается после сборки', async () => {
      needVid(); const b64 = fs.readFileSync(FIXP('clip.webm')).toString('base64');
      const r = await p.evaluate(async b64 => {
        S.anim.size = 'small'; syncUI(); $('#gifBtn').click(); await new Promise(r => setTimeout(r, 30));
        const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
        const dt = new DataTransfer(); dt.items.add(new File([u], 'drop.webm', { type: 'video/webm' })); window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
        await new Promise(r => setTimeout(r, 200)); const during = !$('#srcName').textContent.startsWith('drop');
        await new Promise(res => { const w = () => gifJob ? setTimeout(w, 50) : res(); w(); }); await new Promise(r => setTimeout(r, 1500));
        return [during, $('#srcName').textContent.startsWith('drop'), CLIP && CLIP.kind];
      }, b64);
      eq(r, [true, true, 'video']); await saved(p); await settle(p);
    });
    await check('«Оставить один кадр»: ролик убран, кадр остался картинкой, таймлайн снова обычный', async () => {
      needVid(); await p.evaluate(() => setPlayhead(30)); await p.waitForFunction(() => CLIP.curKey === clipKey(30)); await tab(p, 'src'); await p.click('#clipStill'); await settle(p);
      const r = await p.evaluate(() => { const d = src.getContext('2d').getImageData(10, 10, 1, 1).data; return [!!CLIP, nFrames(), $('#tlFrames').disabled, $('#clipBox').hidden, d[2] > 200, / · кадр 2,5 с/.test($('#srcName').textContent)]; });
      eq(r, [false, 16, false, true, true, true]);
    });
    await check('двойной щелчок по «Начало»/«Конец» не ломает страницу; без ошибок в консоли', async () => {
      needVid(); await loadClip('clip.mp4'); await tab(p, 'src'); await p.dblclick('label[for="clipStart"]'); await noErrors(p);
    });
    await p.setInputFiles('#fileIn', FIXP('scene.jpg')); await p.waitForFunction(() => $('#srcName').textContent.startsWith('scene')); await settle(p, 200);
    await setS(p, s => { s.palette.method = 'gnet'; s.palette.colors = 22; s.tint = 0.25; s.vignette = 0.4; s.pre = { brightness: 0, contrast: 8, saturation: 92, gamma: 1 }; s.anim.size = 'half'; s.anim.vsize = 'full'; s.anim.fps = 10; s.anim.loops = 3; }, 'A');
  }

  if (want('предобработка')) {
    section('3. Предобработка и фишай');
    await tab(p, 'src');
    await setS(p, s => { s.palette.method = 'original'; s.pix.sharpen = 0; s.tint = 0; s.vignette = 0; });
    for (const [id, v, test] of [['r-pre-brightness', 60, 'светлее'], ['r-pre-contrast', 80, 'контрастнее'], ['r-pre-saturation', 0, 'серое'], ['r-pre-gamma', 2, 'гамма']]) {
      await check(`${id.replace('r-pre-', '')}: ${test}`, async () => {
        const m0 = await p.evaluate(() => { const d = gridCv.getContext('2d').getImageData(0, 0, G.W, G.H).data; let l = 0, sat = 0; for (let i = 0; i < d.length; i += 4) { l += d[i] + d[i + 1] + d[i + 2]; sat += Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]); } return [l, sat]; });
        await slide(p, id, v);
        const m1 = await p.evaluate(() => { const d = gridCv.getContext('2d').getImageData(0, 0, G.W, G.H).data; let l = 0, sat = 0; for (let i = 0; i < d.length; i += 4) { l += d[i] + d[i + 1] + d[i + 2]; sat += Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]); } return [l, sat]; });
        if (test === 'светлее') ok(m1[0] > m0[0] * 1.1, 'не посветлело');
        if (test === 'серое') ok(m1[1] < m0[1] * 0.05, 'не обесцветилось');
        if (test === 'контрастнее' || test === 'гамма') ok(m1[0] !== m0[0], 'не изменилось');
        await p.dblclick(`label[for="${id}"]`); await settle(p);
        eq(+await p.inputValue('#' + id), await p.evaluate(path => getPath(DEFAULTS, path), id.replace('r-', '').replace(/-/g, '.')), 'двойной щелчок не сбросил');
      });
    }
    await check('фишай: вид фишая выключен при силе 0 и включается при силе > 0', async () => { await setS(p, s => { s.fisheye = 0; }); ok(await p.$eval('#fishSel', e => e.disabled)); await slide(p, 'r-fisheye', 0.6); ok(!await p.$eval('#fishSel', e => e.disabled)); });
    await check('настоящий фишай расширяет угол: рабочий холст больше кадра', async () => { await setS(p, s => { s.fisheye = 1; s.fishMode = 'wide'; }); const r = await p.evaluate(() => [G.Ww / (G.W * G.f), G.fish]); ok(r[0] > 2 && r[1], JSON.stringify(r)); });
    await check('настоящий фишай: центр кадра почти не меняется', async () => {
      const mid = () => p.evaluate(() => { const d = gridCv.getContext('2d').getImageData(G.W / 2 - 3 | 0, G.H / 2 - 3 | 0, 6, 6).data; let s = 0; for (let i = 0; i < d.length; i++) s += d[i]; return s / d.length; });
      await setS(p, s => { s.fisheye = 0; }); const a = await mid(); await setS(p, s => { s.fisheye = 0.6; }); const b2 = await mid();
      ok(Math.abs(a - b2) < 12, `${a.toFixed(1)} → ${b2.toFixed(1)}`);
    });
    await check('бочка: холст не расширяется, картинка меняется', async () => { await setS(p, s => { s.fisheye = 0; s.fishMode = 'barrel'; }); const h0 = await hash(p); await setS(p, s => { s.fisheye = 0.8; }); eq(await p.evaluate(() => G.Ww === G.W * G.f), true); ok(h0.g !== (await hash(p)).g); });
    await check('дорисовка за краем фото без чёрных пятен (самый тёмный угол не чёрный)', async () => {
      await setS(p, s => { s.fishMode = 'wide'; s.fisheye = 1; s.crop = { cx: 0.5, cy: 0.5, zoom: 1 }; });
      const r = await p.evaluate(() => { const d = G.work.data, W = G.Ww, H = G.Wh, pts = [[2, 2], [W - 3, 2], [2, H - 3], [W - 3, H - 3]]; return Math.min(...pts.map(([x, y]) => { const o = (y * W + x) * 4; return d[o] + d[o + 1] + d[o + 2]; })); });
      ok(r > 60, 'угол почти чёрный: ' + r);
    });
    await check('шторка «до» совпадает с фишаем (fishCv того же размера, что кадр)', async () => { await setS(p, s => s); eq(await p.evaluate(() => [fishCv.width, fishCv.height]), await p.evaluate(() => [G.W * G.f, G.H * G.f])); });
    await check('режим текста + фишай: сцена продолжается за рамку (стена и пол вне кадра не чёрные)', async () => {
      await p.click('#tabText'); await settle(p, 200);
      await setS(p, s => { s.fisheye = 1; s.fishMode = 'wide'; });
      const r = await p.evaluate(() => { const d = G.work.data, W = G.Ww; const at = (x, y) => { const o = (y * W + x) * 4; return d[o] + d[o + 1] + d[o + 2]; }; return [at(4, 4), at(W - 5, G.Wh - 5), at(4, G.Wh / 2 | 0)]; });
      ok(r.every(v => v > 40), JSON.stringify(r));
      await p.click('#tabImage'); await settle(p, 200);
    });
    await setS(p, s => { s.fisheye = 0; s.fishMode = 'wide'; s.pre = { brightness: 0, contrast: 8, saturation: 92, gamma: 1 }; s.palette.method = 'gnet'; s.pix.sharpen = 0.3; s.tint = 0.25; s.vignette = 0.4; });
  }

  if (want('сетка')) {
    section('4. Сетка и уменьшение');
    await tab(p, 'pix');
    for (const asp of ['1:1', '9:16']) {
      await check(`привязка к 1080 (${asp}): ширина прыгает только по делителям, PNG без полей`, async () => {
        await setP(p, { aspect: asp, grid: { snap: true } });
        const L = await p.evaluate(a => SNAP[a], asp);
        for (const v of [64, 100, 150, 250, 512]) { await slide(p, 'r-grid-width', v); const w = await p.evaluate(() => S.grid.width); ok(L.includes(w), `${v} → ${w}`); const ex = await p.evaluate(() => exportScale()); eq([ex.padX, ex.padY], [0, 0], `поля при ${w}`); }
      });
    }
    await check('без привязки: любая ширина 64…512, высота = ширина × 16/9', async () => { await setS(p, s => { s.aspect = '9:16'; s.grid.snap = false; }); await slide(p, 'r-grid-width', 97); eq(await p.evaluate(() => [G.W, G.H]), [97, Math.round(97 * 16 / 9)]); });
    await check('клавиши [ и ] меняют ширину', async () => { await setS(p, s => { s.grid.snap = true; s.grid.width = 108; }); await p.locator('#info').click(); await p.keyboard.press(']'); await settle(p); eq(await p.evaluate(() => S.grid.width), 135); await p.keyboard.press('['); await p.keyboard.press('['); await settle(p); eq(await p.evaluate(() => S.grid.width), 90); await setS(p, s => { s.grid.width = 108; }); });
    await check('готовые размеры: кнопка ставит ширину и отмечается, итог показывает пиксель в PNG', async () => { await setP(p, { aspect: '9:16', grid: { snap: true, width: 108 } }); await p.click('#gridChips button[data-w="216"]'); await settle(p); eq(await p.evaluate(() => S.grid.width), 216); eq(await p.getAttribute('#gridChips button[data-w="216"]', 'aria-pressed'), 'true'); ok(/216×384 · в PNG 1080 пиксель = 5×5/.test(await p.textContent('#gridDims')), await p.textContent('#gridDims')); });
    await check('кнопки −/+: с привязкой — соседние размеры, без — шаг 1, с Shift — 8', async () => {
      await p.click('#gridDec'); await settle(p); eq(await p.evaluate(() => S.grid.width), 180);
      await p.click('#gridInc'); await settle(p); eq(await p.evaluate(() => S.grid.width), 216);
      await setP(p, { grid: { snap: false, width: 100 } });
      await p.click('#gridInc'); await settle(p); eq(await p.evaluate(() => S.grid.width), 101);
      await p.click('#gridDec', { modifiers: ['Shift'] }); await settle(p); eq(await p.evaluate(() => S.grid.width), 93);
    });
    await check('поле ширины: любое число без привязки, с привязкой — ближайшее и объяснение', async () => {
      await p.fill('#gridNum', '150'); await p.dispatchEvent('#gridNum', 'change'); await settle(p); eq(await p.evaluate(() => S.grid.width), 150);
      await p.fill('#gridNum', '999'); await p.dispatchEvent('#gridNum', 'change'); await settle(p); eq(await p.evaluate(() => S.grid.width), 512);
      await p.check('#snapCb'); await settle(p); eq(await p.evaluate(() => S.grid.width), 360); ok(/512 → 360/.test(await p.textContent('#toast')));
      await p.fill('#gridNum', '100'); await p.dispatchEvent('#gridNum', 'change'); await settle(p); eq(await p.evaluate(() => S.grid.width), 108); ok(/100 → 108/.test(await p.textContent('#toast')));
    });
    await check('«по окну»: картинка и интерфейс Shore на экране одного размера при любой ширине сетки', async () => {
      const sizes = new Set();
      const hud = new Set();
      for (const w of [72, 108, 135, 216, 360]) { await setP(p, { grid: { width: w } }); const b = await p.locator('#after').boundingBox(); sizes.add(Math.round(b.height / 2)); hud.add(await p.evaluate(() => { const h = shoreHits.find(x => x.key === 'time'), r = afterCv.getBoundingClientRect(); return Math.round(h.w * r.width / afterCv.width / 3); })); }
      eq(sizes.size, 1, 'разных высот'); eq(hud.size, 1, 'разных размеров интерфейса Shore'); ok(/по окну/.test(await p.textContent('#zoomFit')));
    });
    await check('«целые»: строго целое увеличение, кнопка отмечается, повторное нажатие возвращает «по окну»', async () => {
      await p.click('#exactBtn'); await settle(p);
      const r = await p.evaluate(() => [afterCv.width / G.W, afterCv.getBoundingClientRect().width / G.W, $('#exactBtn').getAttribute('aria-pressed')]);
      ok(Number.isInteger(r[0]) && Math.abs(r[1] - Math.round(r[1])) < 0.01 && r[2] === 'true', JSON.stringify(r));
      await p.click('#exactBtn'); await settle(p); ok(/по окну/.test(await p.textContent('#zoomFit')));
      await setP(p, { grid: { width: 108, snap: true } });
    });
    for (const m of ['avg', 'dominant', 'detail', 'center']) {
      await check(`способ «${m}» даёт свою картинку и подсказку`, async () => { await p.selectOption('#methodSel', m); await settle(p); ok((await p.textContent('#methodHint')).length > 20); return (await hash(p)).g.split(':')[1]; });
    }
    await check('четыре способа уменьшения дают разные результаты', async () => { const hs = new Set(); for (const m of ['avg', 'dominant', 'detail', 'center']) { await p.selectOption('#methodSel', m); await settle(p); hs.add((await hash(p)).g); } await p.selectOption('#methodSel', 'avg'); await settle(p); eq(hs.size, 4); });
    await check('резкость меняет картинку', async () => { ok(await changes(p, () => slide(p, 'r-pix-sharpen', 1.5))); await slide(p, 'r-pix-sharpen', 0.3); });
  }

  if (want('палитр')) {
    section('5. Палитры');
    await tab(p, 'pix');
    for (const m of ['median', 'kmeans']) for (const n of [8, 24, 64]) {
      await check(`${m}, ${n} цветов: в картинке не больше ${n} цветов и все из палитры`, async () => {
        await setP(p, { palette: { method: m, colors: n }, fx: { ca: 0, shift: 0, bands: 0, blocks: 0, sort: 0, vhs: 0, dead: 0 } }, 'C');
        const cols = await gridColors(p), pal = await palKeys(p);
        ok(pal.length <= n, `палитра ${pal.length}`); ok(cols.every(c => pal.includes(c)), 'есть цвета вне палитры');
      });
    }
    for (const m of ['gnet', 'fog', 'night']) {
      await check(`готовая палитра «${m}»: все цвета из неё`, async () => {
        await setP(p, { palette: { method: m, colors: 64 } }, 'C');
        const pre = await p.evaluate(m => PALETTES[m].map(h => parseInt(h.slice(1), 16)), m);
        const cols = await gridColors(p); ok(cols.every(c => pre.includes(c)), 'цвет не из палитры');
      });
    }
    await check('«3011 — гнёт» при 8 цветах берёт 8 самых нужных и пишет об этом', async () => { await setS(p, s => { s.palette.method = 'gnet'; s.palette.colors = 8; }, 'C'); eq((await palKeys(p)).length, 8); ok(/самых нужных/.test(await p.textContent('#palHint'))); });
    await check('ручная палитра: понимает HEX через пробел, запятую и перенос, #rgb', async () => { await setS(p, s => { s.palette.method = 'custom'; s.palette.colors = 64; s.palette.custom = '#000000, #fff\n#ff0000 00ff00'; }, 'C'); eq((await palKeys(p)).sort((a, b) => a - b), [0, 0x00ff00, 0xff0000, 0xffffff]); });
    await check('ручная палитра меньше двух цветов: подставляется «гнёт» и есть пояснение', async () => { await setS(p, s => { s.palette.custom = 'мусор #12'; }, 'C'); ok(/меньше двух/.test(await p.textContent('#palHint'))); ok((await palKeys(p)).length >= 8); });
    await check('поле ручной палитры видно только для «Ручная»', async () => { ok(await p.isVisible('#customHex')); await p.selectOption('#palSel', 'kmeans'); await settle(p); ok(!await p.isVisible('#customHex')); });
    await check('подбор OKLab и RGB дают разные результаты', async () => { await setS(p, s => { s.palette.method = 'gnet'; s.palette.colors = 22; s.pix.space = 'oklab'; }, 'C'); const a = await hash(p); await setS(p, s => { s.pix.space = 'rgb'; }, 'C'); ok(a.g !== (await hash(p)).g); await setS(p, s => { s.pix.space = 'oklab'; }, 'C'); });
    await check('«Цвета оригинала»: расхождение с исходником меньше 1/255 после «Выключить цветокоррекцию»', async () => {
      await setS(p, s => { s.palette.method = 'original'; s.pix.sharpen = 0; s.fisheye = 0; }, 'A');
      ok(await p.isVisible('#origFixBtn'), 'нет кнопки'); await p.click('#origFixBtn'); await settle(p);
      const e = await p.evaluate(() => { const W = G.W, H = G.H, f = G.f, d = G.work.data, ww = G.Ww, g = gridCv.getContext('2d').getImageData(0, 0, W, H).data; let s = 0; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let r = 0, gg = 0, bb = 0; for (let j = 0; j < f; j++) for (let i = 0; i < f; i++) { const o = ((y * f + j + G.oy) * ww + x * f + i + G.ox) * 4; r += d[o]; gg += d[o + 1]; bb += d[o + 2]; } const n = f * f, o = (y * W + x) * 4; s += (Math.abs(r / n - g[o]) + Math.abs(gg / n - g[o + 1]) + Math.abs(bb / n - g[o + 2])) / 3; } return s / (W * H); });
      ok(e < 1, e.toFixed(2)); return `расхождение ${e.toFixed(2)}/255`;
    });
    await check('«Цвета оригинала»: дизеринг, чистка, число цветов и «вернуть в палитру» заблокированы', async () => { eq(await p.evaluate(() => ['#ditherSel', '#cleanSel', '#r-palette-colors', '#spaceSel', '#toPal'].map(s => $(s).disabled)), [true, true, true, true, true]); ok(/оригинала/.test(await p.textContent('#info'))); });
    await check('«Цвета оригинала»: обводка работает по яркости', async () => { await setS(p, s => { s.outline.on = false; }, 'C'); const a = await hash(p); await setS(p, s => { s.outline.on = true; s.outline.threshold = 30; }, 'C'); ok(a.g !== (await hash(p)).g); await setS(p, s => { s.outline.on = false; }, 'C'); });
    await setS(p, s => { s.palette.method = 'gnet'; s.palette.colors = 22; s.pre = { brightness: 0, contrast: 8, saturation: 92, gamma: 1 }; s.tint = 0.25; s.vignette = 0.4; s.pix.sharpen = 0.3; }, 'B');
  }

  if (want('палитр') || want('карт')) {
    section('5а. Градиентная карта, библиотека и импорт палитр, палитра словами');
    await tab(p, 'pix');
    const clean = { palette: { method: 'kmeans', colors: 16 }, dither: { type: 'none', strength: 0 }, tint: 0, vignette: 0, tone: { shadowsAmt: 0, highlightsAmt: 0 }, light: { on: false }, fog: { amount: 0 }, glow: { bloom: 0 }, fx: { ca: 0, shift: 0, bands: 0, blocks: 0, sort: 0, vhs: 0, dead: 0, grain: 0 } };
    await setP(p, clean, 'C');
    // --- градиентная карта ---
    await check('карта выключена: цвета, «−», «+», сила недоступны; шесть готовых наборов', async () => {
      eq(await p.evaluate(() => [S.gmap.on, document.querySelectorAll('#gmapPresets button').length, [...document.querySelectorAll('#gmapStops input, #gmapStops button')].every(e => e.disabled), $('#r-gmap-amount').disabled]), [false, 6, true, true]);
    });
    await check('«Ночное видение» включает карту: картинка меняется, все цвета зелёные', async () => {
      const ch = await changes(p, async () => { await p.click('#gmapPresets button[data-gm="nv"]'); });
      ok(ch, 'картинка не изменилась');
      eq(await p.evaluate(() => [S.gmap.on, S.gmap.preset, $('#gmapCb').checked]), [true, 'nv', true]);
      const cols = await gridColors(p);
      ok(cols.every(c => { const r = c >> 16, g = c >> 8 & 255, b = c & 255; return g >= r && g >= b; }), 'есть не-зелёный цвет');
      return `${cols.length} цветов, все зелёные`;
    });
    await check('шесть наборов дают шесть разных картинок, нажатый набор отмечен', async () => {
      const hs = new Set();
      for (const id of ['nv', 'thermal', 'sepia', 'duo3011', 'neon', 'bw']) { await p.click(`#gmapPresets button[data-gm="${id}"]`); await settle(p); hs.add((await hash(p)).g); eq(await p.getAttribute(`#gmapPresets button[data-gm="${id}"]`, 'aria-pressed'), 'true'); }
      eq(hs.size, 6);
    });
    await check('сила 0 — как без карты; сила ползунком меняет кадр', async () => {
      await setP(p, { gmap: { on: false } }, 'C'); const off = (await hash(p)).g;
      await setP(p, { gmap: { on: true, amount: 0 } }, 'C'); eq((await hash(p)).g, off, 'сила 0 не равна выключенной');
      ok(await changes(p, () => slide(p, 'r-gmap-amount', 0.6)), 'ползунок ничего не меняет');
      await setP(p, { gmap: { amount: 1 } }, 'C');
    });
    await check('чёрное → первый цвет, белое → последний (с палитрой «Цвета оригинала»)', async () => {
      const r = await p.evaluate(() => { const lut = gmapLUT(['#102030', '#808080', '#f0e0d0']); return [0, 1, 2, 255 * 3, 255 * 3 + 1, 255 * 3 + 2, 128 * 3].map(i => Math.round(lut[i])); });
      eq(r.slice(0, 6), [16, 32, 48, 240, 224, 208]); ok(Math.abs(r[6] - 128) < 3, 'середина не серая');
    });
    await check('«+» добавляет цвет до 6, «−» убирает до 2, кнопки блокируются на краях', async () => {
      await p.click('#gmapPresets button[data-gm="sepia"]'); await settle(p);
      for (let i = 0; i < 6; i++) { const b = await p.$('#gmapStops button[data-ga="add"]'); if (!await b.isDisabled()) await b.click(); }
      eq(await p.evaluate(() => [S.gmap.stops.length, $('#gmapStops button[data-ga="add"]').disabled, S.gmap.preset]), [6, true, '']);
      for (let i = 0; i < 5; i++) { const b = await p.$('#gmapStops button[data-ga="del"]'); if (!await b.isDisabled()) await b.click(); }
      eq(await p.evaluate(() => [S.gmap.stops.length, $('#gmapStops button[data-ga="del"]').disabled, document.querySelectorAll('#gmapStops input').length]), [2, true, 2]);
      await settle(p);
    });
    await check('⇄ переворачивает карту и меняет кадр', async () => {
      const before = await p.evaluate(() => S.gmap.stops.slice());
      ok(await changes(p, () => p.click('#gmapStops button[data-ga="rev"]')));
      eq(await p.evaluate(() => S.gmap.stops), before.slice().reverse());
    });
    await check('правка цвета: кадр меняется, поле не пересоздаётся (окно выбора цвета не закрывается)', async () => {
      const r = await p.evaluate(async () => {
        const el = $('#gmapStops input[data-gi="0"]'); el.value = '#ff0000'; el.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise(r => setTimeout(r, 50));
        return [el.isConnected, S.gmap.stops[0], getComputedStyle($('#gmapStops .gbar')).backgroundImage.includes('255, 0, 0')];
      });
      eq(r, [true, '#ff0000', true]); await settle(p);
    });
    await check('карта с «Своей из картинки»: палитра собирается из цветов карты', async () => {
      await p.click('#gmapPresets button[data-gm="neon"]'); await setP(p, { palette: { method: 'median', colors: 8 } }, 'C');
      const pal = await p.evaluate(() => G.pal.map(c => c.map(Math.round)));
      const lut = await p.evaluate(() => { const l = gmapLUT(S.gmap.stops); return Array.from({ length: 256 }, (_, i) => [l[i * 3], l[i * 3 + 1], l[i * 3 + 2]]); });
      const near = c => Math.min(...lut.map(q => Math.abs(q[0] - c[0]) + Math.abs(q[1] - c[1]) + Math.abs(q[2] - c[2])));
      ok(pal.every(c => near(c) < 30), 'цвет палитры далеко от карты');
    });
    await check('карта с готовой палитрой: пояснение и кнопка «Палитра из карты»', async () => {
      await setP(p, { palette: { method: 'gnet', colors: 22 } }, 'C');
      ok(await p.isVisible('#gmapOwnPal'), 'нет кнопки'); ok(/«3011 — гнёт»/.test(await p.textContent('#gmapPalText')));
      await p.click('#gmapOwnPal'); await settle(p);
      eq(await p.evaluate(() => [S.palette.method, S.palette.colors >= 12, $('#gmapPalNote').hidden]), ['median', true, true]);
    });
    await check('«Цвета оригинала» + карта: предупреждение и кнопка выключают и карту', async () => {
      await setP(p, { palette: { method: 'original' } }, 'C');
      ok(/градиентная карта/.test(await p.textContent('#palHint'))); await p.click('#origFixBtn'); await settle(p);
      eq(await p.evaluate(() => S.gmap.on), false);
      await setP(p, Object.assign({}, clean), 'B');
    });
    await check('отмена: включение карты — один шаг, Ctrl+Z выключает', async () => {
      await p.click('#gmapPresets button[data-gm="thermal"]'); await settle(p, 450);
      await p.click('#undoBtn'); await settle(p);
      eq(await p.evaluate(() => S.gmap.on), false);
      await p.click('#redoBtn'); await settle(p); eq(await p.evaluate(() => [S.gmap.on, S.gmap.preset]), [true, 'thermal']);
    });
    await check('пресет хранит свои цвета карты; стиль выключает карту', async () => {
      await setP(p, { gmap: { on: true, preset: '', stops: ['#000011', '#334455', '#ffeedd'], amount: 0.7 } }, 'C');
      const txt = await p.evaluate(() => presetText());
      await setP(p, { gmap: { on: false, stops: ['#000000', '#ffffff'] } }, 'C');
      await p.evaluate(t => { $('#presetText').value = t; $('#presetLoad').click(); }, txt); await settle(p);
      eq(await p.evaluate(() => [S.gmap.on, S.gmap.stops, S.gmap.amount]), [true, ['#000011', '#334455', '#ffeedd'], 0.7]);
      await p.click('#styles button[data-style="vhs"]'); await settle(p);
      eq(await p.evaluate(() => S.gmap.on), false);
      await setP(p, clean, 'C');
    });
    await check('силу карты можно анимировать ключами (◆ у ползунка)', async () => {
      ok(await p.evaluate(() => !!RANGES['gmap.amount'] && !!document.querySelector('.kbtn[data-kpath="gmap.amount"]')));
    });
    // --- библиотека ---
    await check('библиотека: 16 известных палитр, у всех правильные HEX, в списке и в меню', async () => {
      const r = await p.evaluate(() => [PAL_LIB.length, PAL_LIB.every(x => PALETTES[x.id].length >= 4 && PALETTES[x.id].every(h => /^#[0-9a-f]{6}$/.test(h)) && new Set(PALETTES[x.id]).size === PALETTES[x.id].length), document.querySelectorAll('#palLib button').length, document.querySelectorAll('#palSel optgroup').length, PAL_LIB.every(x => !!$(`#palSel option[value="${x.id}"]`))]);
      eq(r, [16, true, 19, 4, true]);
    });
    await check('щелчок по PICO-8: все цвета кадра из PICO-8, имя в подсказке, кнопка отмечена', async () => {
      await p.click('#palLibBox summary'); await p.click('#palLib button[data-pal="pico8"]'); await settle(p);
      const pre = await p.evaluate(() => PALETTES.pico8.map(h => parseInt(h.slice(1), 16)));
      ok((await gridColors(p)).every(c => pre.includes(c)), 'цвет не из PICO-8');
      ok(/PICO-8/.test(await p.textContent('#palHint')));
      eq(await p.evaluate(() => [S.palette.method, S.palette.colors, $('#palSel').value, $('#palLib button[data-pal="pico8"]').getAttribute('aria-pressed')]), ['pico8', 16, 'pico8', 'true']);
    });
    await check('каждая палитра библиотеки: все цвета кадра из неё', async () => {
      const ids = await p.evaluate(() => PAL_LIB.map(x => x.id)); const bad = [];
      for (const id of ids) {
        await setP(p, { palette: { method: id, colors: 64 } }, 'C');
        const pre = await p.evaluate(id => PALETTES[id].map(h => parseInt(h.slice(1), 16)), id);
        if (!(await gridColors(p)).every(c => pre.includes(c))) bad.push(id);
      }
      eq(bad, []);
    });
    await check('Game Boy: 4 цвета, «используются все»; Endesga 32 на 8 цветов — 8 самых нужных', async () => {
      await setP(p, { palette: { method: 'gameboy', colors: 8 } }, 'C'); eq((await palKeys(p)).length, 4); ok(/Game Boy.*используются все/.test(await p.textContent('#palHint')));
      await p.selectOption('#palSel', 'endesga32'); await setP(p, { palette: { colors: 8 } }, 'C'); eq((await palKeys(p)).length, 8); ok(/самых нужных/.test(await p.textContent('#palHint')));
    });
    // --- импорт ---
    const imp = async (f, re) => { await p.setInputFiles('#palFile', FIXP(f)); await p.waitForFunction(r => new RegExp(r).test($('#toast').textContent), re.source, { timeout: 5000 }); await settle(p); };
    const pk = hs => hs.map(h => parseInt(h.slice(1), 16)).sort((a, b) => a - b);
    for (const [f, name, cols] of [
      ['test.gpl', 'Тест GPL', ['#000000', '#ffffff', '#c82828', '#28c828', '#2828c8']],
      ['test.pal', 'test', ['#101010', '#505a64', '#b4aa78', '#faf0dc']],
      ['paintnet.txt', 'paintnet', ['#112233', '#445566', '#aabbcc']],
      ['lines.hex', 'lines', ['#0d2b45', '#203c56', '#544e68', '#8d697a', '#d08159', '#ffaa5e']],
      ['lospec.json', 'Болотный свет', ['#0b1a12', '#1f3b2a', '#4f7a3c', '#a3b85c', '#e9e4b0']],
      ['swatch.png', 'swatch', ['#101820', '#3a5f4a', '#8fb35a', '#e8d27a', '#fff6e0']]]) {
      await check(`импорт ${f}: имя «${name}», ${cols.length} цв., кадр в этих цветах`, async () => {
        await imp(f, /Палитра «/);
        eq(await p.evaluate(() => [S.palette.method, S.palette.customName]), ['custom', name]);
        eq(await p.evaluate(() => S.palette.custom.split(' ')), cols);
        const pal = pk(cols); ok((await gridColors(p)).every(c => pal.includes(c)), 'цвет не из палитры');
        ok((await p.textContent('#palSel option[value="custom"]')).includes(name), 'имя не в меню');
      });
    }
    await check('100 цветов в файле: в кадр идут 64 самых нужных, об этом сказано', async () => { await imp('many.hex', /64 самых нужных/); eq(await p.evaluate(() => [S.palette.custom.split(' ').length, S.palette.colors, G.pal.length]), [100, 64, 64]); });
    await check('битый JSON, не-палитра и фото отклоняются, палитра не меняется', async () => {
      const keep = await p.evaluate(() => S.palette.custom);
      await imp('broken.json', /не загружена.*JSON/); await imp('note.txt', /не загружена.*меньше двух/); await imp('scene.jpg', /не загружена.*фото/);
      eq(await p.evaluate(() => S.palette.custom), keep);
    });
    await check('перетаскивание файла на раздел палитры: импорт, а не новая картинка', async () => {
      const src = await p.textContent('#srcName'), txt = fs.readFileSync(FIXP('test.gpl'), 'utf8');
      const r = await p.evaluate(async t => { const dt = new DataTransfer(); dt.items.add(new File([t], 'drop.gpl', { type: '' })); const sec = $('#secPal'); window.dispatchEvent(new DragEvent('dragenter', { dataTransfer: dt, bubbles: true, cancelable: true })); sec.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true })); const hl = sec.classList.contains('dropping'); sec.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })); await new Promise(r => setTimeout(r, 300)); return [hl, sec.classList.contains('dropping'), $('#dropHint').hidden, S.palette.customName]; }, txt);
      eq(r, [true, false, true, 'Тест GPL']); eq(await p.textContent('#srcName'), src, 'картинка сменилась'); await settle(p);
    });
    await check('ручная правка списка снимает имя; стиль сохраняет ручную палитру с именем', async () => {
      await p.click('#styles button[data-style="lens"]'); await settle(p);
      eq(await p.evaluate(() => [S.palette.customName, S.palette.custom.split(' ').length]), ['Тест GPL', 5]);
      await setP(p, { palette: { method: 'custom' } }, 'C');
      await p.fill('#customHex', '#000000 #ffffff #ff0000'); await settle(p);
      eq(await p.evaluate(() => [S.palette.customName, $('#palSel option[value="custom"]').textContent]), ['', 'Ручная (список HEX)']);
      await setP(p, clean, 'B');
    });
    // --- палитра словами ---
    const palJson = (name, n) => JSON.stringify({ name, colors: Array.from({ length: n }, (_, i) => '#' + [i * 15, 40 + i * 12, 90 + i * 9].map(v => Math.min(255, v).toString(16).padStart(2, '0')).join('')) });
    await check('пустое описание — подсказка, запроса нет', async () => { const n = await p.evaluate(() => window.__prompts.length); await p.fill('#aiPalText', ''); await p.click('#aiPalBtn'); ok(/Опишите настроение/.test(await p.textContent('#aiPalStatus'))); eq(await p.evaluate(() => window.__prompts.length), n); });
    await check('ответ Claude → ручная палитра с именем и нужным числом цветов; промпт с описанием и правилами', async () => {
      await p.evaluate(t => window.__q.push({ text: t }), palJson('Ржавый закат', 12));
      await p.fill('#aiPalText', 'ржавый закат над болотом'); await p.selectOption('#aiPalN', '12'); await p.click('#aiPalBtn');
      await p.waitForFunction(() => /Палитра «Ржавый закат»: 12/.test($('#aiPalStatus').textContent)); await settle(p);
      eq(await p.evaluate(() => [S.palette.method, S.palette.customName, S.palette.custom.split(' ').length, S.palette.colors, $('#aiPalBtn').textContent]), ['custom', 'Ржавый закат', 12, 12, 'Создать']);
      const pr = await p.evaluate(() => window.__prompts.at(-1));
      ok(typeof pr === 'string' && pr.includes('ржавый закат над болотом') && pr.includes('ровно из 12') && pr.includes('#rrggbb') && pr.includes('от самого тёмного'), 'промпт неполный');
    });
    await check('ответ в ```json с пояснением и цветами без # тоже принимается (Enter в поле)', async () => {
      await p.evaluate(() => window.__q.push({ text: 'Вот:\n```json\n{"name":"«Больница»","colors":["0a0f12","1c2a30","3c5660","6f8f8f","a7c4bc","e6f2ea","f0e0a0","c05050"]}\n```' }));
      await p.fill('#aiPalText', 'больничный коридор ночью'); await p.selectOption('#aiPalN', '8'); await p.press('#aiPalText', 'Enter');
      await p.waitForFunction(() => /Палитра «Больница»: 8/.test($('#aiPalStatus').textContent)); await settle(p);
    });
    await check('плохой ответ → автоповтор с текстом ошибки → успех', async () => {
      await p.evaluate(t => window.__q.push({ text: '{"colors":["#12","red"]}' }, { text: t }), palJson('Туман', 16));
      const n = await p.evaluate(() => window.__prompts.length); await p.selectOption('#aiPalN', '16'); await p.click('#aiPalBtn');
      await p.waitForFunction(() => /Палитра «Туман»/.test($('#aiPalStatus').textContent));
      eq(await p.evaluate(() => window.__prompts.length), n + 2); const pr = await p.evaluate(() => window.__prompts.at(-1));
      ok(Array.isArray(pr) && /правильных #rrggbb пришло 0/.test(pr[2].content)); await settle(p);
    });
    await check('две ошибки подряд → понятное сообщение, палитра не меняется', async () => {
      const keep = await p.evaluate(() => S.palette.custom);
      await p.evaluate(() => window.__q.push({ text: 'не знаю' }, { text: '{"name":"x"}' })); await p.click('#aiPalBtn');
      await p.waitForFunction(() => /дважды/.test($('#aiPalStatus').textContent)); eq(await p.evaluate(() => S.palette.custom), keep);
    });
    for (const [code, re] of [['rate_limited', /Слишком много/], ['not_granted', /не разрешено.*HEX/], ['refused', /не стал составлять палитру/]]) {
      await check(`ошибка ${code} — понятное сообщение`, async () => { await p.evaluate(c => window.__q.push({ error: c }), code); await p.click('#aiPalBtn'); await p.waitForFunction(r => new RegExp(r).test($('#aiPalStatus').textContent), re.source); eq(await p.textContent('#aiPalBtn'), 'Создать'); });
    }
    await check('«Стоп» прерывает запрос', async () => {
      await p.evaluate(() => window.__q.push({ wait: true })); await p.click('#aiPalBtn'); await p.waitForTimeout(80);
      eq(await p.textContent('#aiPalBtn'), 'Стоп'); await p.click('#aiPalBtn');
      await p.waitForFunction(() => /Остановлено/.test($('#aiPalStatus').textContent)); eq(await p.textContent('#aiPalBtn'), 'Создать');
    });

    // --- найдено при отладке ---
    for (const [f, cols] of [['rgb.json', ['#000000', '#ff0000', '#0000ff']], ['rgba.hex', ['#ff0044', '#00ff00', '#0000ff']], ['semi.hex', ['#112233', '#445566']]]) {
      await check(`импорт ${f}: ${cols.join(' ')}`, async () => { await imp(f, /Палитра «/); eq(await p.evaluate(() => S.palette.custom.split(' ')), cols); });
    }
    await check('файл палитры, брошенный не на раздел палитры, тоже импортируется', async () => {
      const txt = fs.readFileSync(FIXP('lines.hex'), 'utf8');
      const r = await p.evaluate(async t => { const dt = new DataTransfer(); dt.items.add(new File([t], 'окно.hex', { type: '' })); window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })); await new Promise(r => setTimeout(r, 300)); return [S.palette.customName, $('#toast').textContent]; }, txt);
      eq(r[0], 'окно'); await settle(p);
    });
    await check('палитра из меню берёт все свои цвета (Endesga 32 → 32, потом PICO-8 → 16)', async () => {
      await setP(p, { palette: { method: 'gnet', colors: 22 } }, 'C');
      await p.selectOption('#palSel', 'endesga32'); await settle(p); eq(await p.evaluate(() => [S.palette.colors, G.pal.length]), [32, 32]);
      await p.selectOption('#palSel', 'pico8'); await settle(p); eq(await p.evaluate(() => S.palette.colors), 16);
    });
    await check('«Цветов» с ключами: щелчок по палитре библиотеки пишет число в ключ, таймлайн его не откатывает', async () => {
      await p.evaluate(() => { S.palette.colors = 12; addTrack('palette.colors'); });
      await p.click('#palLib button[data-pal="endesga32"]'); await settle(p);
      await p.evaluate(() => { applyTimeline(TL.frame); syncUI(); invalidate('C'); }); await settle(p);
      eq(await p.evaluate(() => S.palette.colors), 32);
      await p.evaluate(() => { removeTrack('palette.colors'); }); await setP(p, clean, 'C');
    });
    await check('ответ Claude с палитрой во время сборки GIF применяется после сборки, GIF в одной палитре', async () => {
      await p.evaluate(t => window.__q.push({ text: t, delay: 300 }), palJson('Поздняя', 8));
      await p.fill('#aiPalText', 'поздний ответ'); await p.selectOption('#aiPalN', '8'); await p.click('#aiPalBtn');
      const r = await p.evaluate(async () => {
        S.anim.frames = 24; syncUI(); const seen = new Set();
        $('#gifBtn').click(); const iv = setInterval(() => { if (gifJob) seen.add(S.palette.method + ':' + G.pal.length); }, 10);
        await new Promise(res => { const w = () => gifJob ? setTimeout(w, 50) : res(); setTimeout(w, 50); });
        clearInterval(iv); await new Promise(r => setTimeout(r, 200));
        return [[...seen], S.palette.method, S.palette.customName];
      });
      eq(r[0].length, 1, 'палитра менялась во время сборки: ' + r[0].join(' ')); eq(r.slice(1), ['custom', 'Поздняя']);
      await p.evaluate(() => { S.anim.frames = 16; syncUI(); }); await saved(p); await settle(p);
    });
    await check('во время сборки GIF Tab не уводит фокус за окно сборки, после — фокус возвращается', async () => {
      await p.focus('#cmpBtn');
      const r = await p.evaluate(async () => { S.anim.frames = 24; syncUI(); $('#gifBtn').click(); await new Promise(r => setTimeout(r, 50)); return [$('.app').inert, $('#busy').contains(document.activeElement)]; });
      for (let i = 0; i < 5; i++) await p.keyboard.press('Tab');
      const inside = await p.evaluate(() => !$('.app').contains(document.activeElement));
      await p.waitForFunction(() => !gifJob, null, { timeout: 60000 }); await p.waitForTimeout(150);
      eq([...r, inside, await p.evaluate(() => [$('.app').inert, document.activeElement.id, cmp.on])], [true, true, true, [false, 'cmpBtn', false]]);
      await p.evaluate(() => { S.anim.frames = 16; syncUI(); }); await saved(p);
    });
    await check('«Варианты» иногда берут палитры библиотеки и градиентную карту', async () => {
      const r = await p.evaluate(() => { const base = styleSnapshot(), rr = rng(42); let lib = 0, gm = 0, cap = 0; for (let i = 0; i < 300; i++) { const v = makeVariant(base, rr, true); if (PAL_LIB.some(x => x.id === v.palette.method)) lib++; if (v.gmap.on) gm++; if (/карта «/.test(variantCaption(v))) cap++; } return [lib, gm, cap]; });
      ok(r[0] > 20 && r[1] > 20 && r[2] === r[1], JSON.stringify(r)); return `из 300: библиотека ${r[0]}, карта ${r[1]}`;
    });
    await check('без вызова Claude — честное сообщение про палитру', async () => {
      const q = await open(browser, { noRuntime: true });
      await tab(q, 'pix'); await q.fill('#aiPalText', 'зима'); await q.click('#aiPalBtn');
      await q.waitForFunction(() => /нет вызова Claude.*HEX/.test($('#aiPalStatus').textContent)); await noErrors(q); await q.context().close();
    });
    await check('«Стоп» срабатывает сразу и с запасным window.claude.complete, поздний ответ не применяется', async () => {
      const q = await open(browser, { noRuntime: true });
      await q.evaluate(() => { window.claude = { complete: () => new Promise(r => setTimeout(() => r('{"name":"Поздно","colors":["#000000","#444444","#888888","#cccccc","#ffffff","#ff0000","#00ff00","#0000ff"]}'), 700)) }; });
      await tab(q, 'pix'); await q.fill('#aiPalText', 'зима'); await q.selectOption('#aiPalN', '8'); await q.click('#aiPalBtn'); await q.waitForTimeout(100);
      await q.click('#aiPalBtn'); await q.waitForTimeout(50);
      eq(await q.evaluate(() => [$('#aiPalStatus').textContent, $('#aiPalBtn').textContent]), ['Остановлено.', 'Создать']);
      await q.waitForTimeout(900); eq(await q.evaluate(() => S.palette.method), 'gnet'); await noErrors(q); await q.context().close();
    });
    await check('«Стоп» у плана сцены тоже срабатывает сразу с window.claude.complete', async () => {
      const q = await open(browser, { noRuntime: true });
      await q.evaluate(() => { window.claude = { complete: () => new Promise(r => setTimeout(() => r('{}'), 700)) }; });
      await q.click('#tabText'); await q.click('#drawBtn'); await q.waitForTimeout(100); await q.click('#stopBtn'); await q.waitForTimeout(50);
      ok(/Остановлено/.test(await q.textContent('#aiStatus'))); ok(!await q.$eval('#drawBtn', e => e.disabled)); await q.waitForTimeout(800); await noErrors(q); await q.context().close();
    });
    await check('картинка, вставленная во время сборки GIF, загружается после сборки', async () => {
      const b64 = fs.readFileSync(FIXP('tiny.png')).toString('base64');
      const r = await p.evaluate(async b64 => {
        S.anim.frames = 24; syncUI(); const was = $('#srcName').textContent; $('#gifBtn').click(); await new Promise(r => setTimeout(r, 30));
        const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
        const dt = new DataTransfer(); dt.items.add(new File([u], 'mid.png', { type: 'image/png' })); window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
        await new Promise(r => setTimeout(r, 300)); const during = $('#srcName').textContent === was && !!gifJob;
        await new Promise(res => { const w = () => gifJob ? setTimeout(w, 50) : res(); w(); }); await new Promise(r => setTimeout(r, 400));
        return [during, $('#srcName').textContent.startsWith('mid')];
      }, b64);
      eq(r, [true, true]); await p.evaluate(() => { S.anim.frames = 16; syncUI(); }); await saved(p);
      await p.setInputFiles('#fileIn', FIXP('scene.jpg')); await p.waitForFunction(() => $('#srcName').textContent.startsWith('scene')); await settle(p, 200);
    });
    await setS(p, s => { s.gmap.on = false; s.palette.method = 'gnet'; s.palette.colors = 22; s.dither.type = 'bayer4'; s.dither.strength = 0.3; s.tint = 0.25; s.vignette = 0.4; }, 'B');
    await check('без ошибок в консоли', () => noErrors(p));
  }

  if (want('дизеринг')) {
    section('6. Дизеринг, чистка, обводка');
    await tab(p, 'pix');
    const types = ['none', 'bayer2', 'bayer4', 'bayer8', 'blue', 'checker', 'halftone', 'lines', 'fs', 'atkinson'];
    await check('десять видов дизеринга дают разные картинки', async () => { const hs = new Set(); for (const t of types) { await setS(p, s => { s.dither.type = 'X'.replace('X', ''); }, 'C'); await p.selectOption('#ditherSel', t); await settle(p); hs.add((await hash(p)).g); } eq(hs.size, 10); });
    await check('сила 0 у Байера = без дизеринга', async () => { await setS(p, s => { s.dither = { type: 'none', strength: 0.5 }; }, 'C'); const a = await hash(p); await setS(p, s => { s.dither = { type: 'bayer4', strength: 0 }; }, 'C'); eq((await hash(p)).g, a.g); });
    await check('ползунок силы заблокирован при «Нет»', async () => { await p.selectOption('#ditherSel', 'none'); await settle(p); ok(await p.$eval('#r-dither-strength', e => e.disabled)); await p.selectOption('#ditherSel', 'bayer4'); await settle(p); });
    const lonely = () => p.evaluate(() => { const W = G.W, H = G.H, idx = G.idx; let n = 0; for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) { const c = idx[y * W + x]; let same = 0; for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) if ((i || j) && idx[(y + j) * W + x + i] === c) same++; if (!same) n++; } return n; });
    await check('чистка «убрать одиночные» без дизеринга: не остаётся пикселей без единого соседа своего цвета', async () => {
      await p.setInputFiles('#fileIn', FIXP('flat.png')); await p.waitForFunction(() => $('#srcName').textContent.startsWith('flat')); await settle(p, 200);
      await setS(p, s => { s.palette.method = 'kmeans'; s.palette.colors = 8; s.dither.type = 'none'; s.clean = 'off'; s.pix.method = 'center'; }, 'B');
      const before = await lonely(); await setS(p, s => { s.clean = 'soft'; }, 'C'); const after = await lonely();
      ok(after === 0 && before > 0, `${before} → ${after}`); return `${before} → ${after}`;
    });
    await check('чистка идёт до дизеринга: случайные точки картинки убраны, а узор Флойда–Стейнберга остаётся', async () => {
      await setS(p, s => { s.dither = { type: 'fs', strength: 1 }; s.clean = 'off'; }, 'C'); const a = await lonely();
      await setS(p, s => { s.clean = 'soft'; }, 'C'); const b2 = await lonely();
      ok(b2 > 0, 'узор стёрт'); ok(b2 <= a, `${a} → ${b2}`); await setS(p, s => { s.pix.method = 'avg'; s.dither = { type: 'bayer4', strength: 0.3 }; }, 'B'); return `одиночных точек дизеринга: ${a} → ${b2}`;
    });
    // ровная заливка одним цветом и палитра под рукой — для точных проверок дизеринга
    const flatFill = (css, pal, dither, clean = 'off') => p.evaluate(async ([css, pal, dither, clean]) => {
      const c = document.createElement('canvas'); c.width = 1080; c.height = 1920; const x = c.getContext('2d'); x.fillStyle = css; x.fillRect(0, 0, 1080, 1920);
      setSource(c, 'fill'); Object.assign(S, { tint: 0, vignette: 0, fisheye: 0, clean }); S.pre = { brightness: 0, contrast: 0, saturation: 100, gamma: 1 }; S.pix.sharpen = 0; S.pix.method = 'avg';
      S.light.on = false; S.glow.bloom = 0; S.fog.amount = 0; S.tone.shadowsAmt = 0; S.tone.highlightsAmt = 0; S.gmap.on = false;
      S.palette.method = 'custom'; S.palette.custom = pal; S.dither = dither; syncUI(); invalidate('A');
      await new Promise(r => setTimeout(r, 350));
      const cnt = {}; for (let i = 0; i < G.W * G.H; i++) { const k = G.pal[G.idx[i]].map(Math.round).join(','); cnt[k] = (cnt[k] || 0) + 1; }
      return { cnt, N: G.W * G.H, W: G.W, idx: Array.from(G.idx.slice(0, G.W * 8)) };
    }, [css, pal, dither, clean]);
    const share = (r, rgb) => (r.cnt[rgb] || 0) / r.N;
    const BW = '#000000 #ffffff';
    await check('Байер 4 на силе 1 смешивает в точной доле: 1/16, 1/4, 1/2, 3/4 белого', async () => {
      const out = [];
      for (const k of [1, 4, 8, 12]) { const v = Math.round(k / 16 * 255); const r = await flatFill(`rgb(${v},${v},${v})`, BW, { type: 'bayer4', strength: 1 }); const sh = share(r, '255,255,255'); out.push(sh.toFixed(3)); ok(Math.abs(sh - k / 16) < 0.02, `${k}/16 → ${sh}`); }
      return out.join(' · ');
    });
    await check('Байер 2 на 50% — правильная шахматка; Байер 8 различает 1/64', async () => {
      const r = await flatFill('rgb(128,128,128)', BW, { type: 'bayer2', strength: 1 });
      ok(r.idx.slice(r.W, 2 * r.W - 1).every((v, i) => v !== r.idx[r.W + i + 1] && v !== r.idx[i]), 'не шахматка');
      const a = await flatFill('rgb(20,20,20)', BW, { type: 'bayer8', strength: 1 }), b2 = await flatFill('rgb(24,24,24)', BW, { type: 'bayer8', strength: 1 });
      ok(share(b2, '255,255,255') > share(a, '255,255,255'), 'ступени 1/64 не различаются'); ok(Math.abs(share(a, '255,255,255') - 5 / 64) < 0.02, String(share(a, '255,255,255')));
    });
    await check('цвет, который есть в палитре, остаётся ровным при любом дизеринге', async () => {
      for (const t of ['bayer2', 'bayer4', 'bayer8', 'blue', 'checker', 'halftone', 'lines', 'fs', 'atkinson']) { const r = await flatFill('#808080', '#000000 #808080 #ffffff', { type: t, strength: 1 }); eq(Object.keys(r.cnt), ['128,128,128'], t); }
    });
    await check('Байер смешивает только два соседних цвета: серое из PICO-8 — серыми, без красных и голубых точек', async () => {
      const P8 = '#000000 #1D2B53 #7E2553 #008751 #AB5236 #5F574F #C2C3C7 #FFF1E8 #FF004D #FFA300 #FFEC27 #00E436 #29ADFF #83769C #FF77A8 #FFCCAA';
      for (const v of [60, 140, 210]) {
        const r = await flatFill(`rgb(${v},${v},${v})`, P8, { type: 'bayer4', strength: 1 }); const cols = Object.keys(r.cnt);
        ok(cols.length <= 2, `${v}: ${cols.join(' / ')}`);
        ok(cols.every(c => { const [a, b, d] = c.split(',').map(Number); return Math.max(a, b, d) - Math.min(a, b, d) < 90; }), `${v}: цветные точки ${cols.join(' / ')}`);
      }
    });
    await check('малая сила — узор только там, где доли почти равны: 50% остаётся шахматкой, 1/4 — ровной заливкой', async () => {
      const a = await flatFill('rgb(128,128,128)', BW, { type: 'bayer4', strength: 0.3 }), b2 = await flatFill('rgb(64,64,64)', BW, { type: 'bayer4', strength: 0.3 });
      ok(Math.abs(share(a, '255,255,255') - 0.5) < 0.02, String(share(a, '255,255,255'))); eq(Object.keys(b2.cnt).length, 1);
    });
    await check('Флойд–Стейнберг держит яркость: 1/4 серого — 1/4 белых точек', async () => {
      const r = await flatFill('rgb(64,64,64)', BW, { type: 'fs', strength: 1 }); const sh = share(r, '255,255,255'); ok(Math.abs(sh - 64 / 255) < 0.015, String(sh)); return sh.toFixed(3);
    });
    // соседство белых пикселей: доля белых, у которых есть белый сосед по стороне
    const whiteNb = r => { let on = 0, nb = 0; const W = r.W, rows = r.idx.length / W, w = r.white; for (let y = 1; y < rows - 1; y++) for (let x = 1; x < W - 1; x++) { const i = y * W + x; if (r.idx[i] !== w) continue; on++; if (r.idx[i - 1] === w || r.idx[i + 1] === w || r.idx[i - W] === w || r.idx[i + W] === w) nb++; } return nb / on; };
    const flatFill2 = async (v, d) => { const r = await flatFill(`rgb(${v},${v},${v})`, BW, d); r.white = await p.evaluate(() => G.pal.findIndex(c => c[0] > 200)); return r; };
    await check('синий шум: точная доля (1/8, 1/4) и точки не слипаются, в отличие от полутона', async () => {
      const a = await flatFill2(32, { type: 'blue', strength: 1 }), b2 = await flatFill2(64, { type: 'blue', strength: 1 });
      ok(Math.abs(share(a, '255,255,255') - 0.125) < 0.02 && Math.abs(share(b2, '255,255,255') - 0.25) < 0.02, `${share(a, '255,255,255')} / ${share(b2, '255,255,255')}`);
      const nb = whiteNb(a); ok(nb < 0.05, 'слипшихся ' + nb); return `слипшихся точек при 1/8: ${(nb * 100).toFixed(1)}%`;
    });
    await check('полутон: точная доля и точки растут гроздьями (растр), а не россыпью', async () => {
      const r = await flatFill2(64, { type: 'halftone', strength: 1 }); ok(Math.abs(share(r, '255,255,255') - 0.25) < 0.02, String(share(r, '255,255,255')));
      const nb = whiteNb(r); ok(nb > 0.9, 'в гроздьях ' + nb); return `в гроздьях: ${(nb * 100).toFixed(0)}%`;
    });
    await check('шахматка: 50% — шахматка, 1/4 на силе 1 — шахматка, на силе 0,3 — ровная заливка; других узоров нет', async () => {
      const isChecker = r => r.idx.slice(r.W, 2 * r.W - 1).every((v, i) => v !== r.idx[r.W + i + 1] && v !== r.idx[i]);
      ok(isChecker(await flatFill('rgb(128,128,128)', BW, { type: 'checker', strength: 0.3 })), '50% не шахматка');
      const c1 = await flatFill('rgb(96,96,96)', BW, { type: 'checker', strength: 1 }); ok(isChecker(c1), '3/8 на силе 1 не шахматка');
      const c3 = await flatFill('rgb(96,96,96)', BW, { type: 'checker', strength: 0.3 }); eq(Object.keys(c3.cnt), ['0,0,0']);
      eq(Object.keys((await flatFill('rgb(24,24,24)', BW, { type: 'checker', strength: 1 })).cnt), ['0,0,0'], 'редкие точки');
    });
    await check('строки: на 50% чередуются целые строки, доля точная', async () => {
      const r = await flatFill('rgb(128,128,128)', BW, { type: 'lines', strength: 1 }); const W = r.W;
      const rows = [0, 1, 2, 3].map(y => new Set(r.idx.slice(y * W, (y + 1) * W)));
      ok(rows.every(s => s.size === 1), 'строка не одноцветная'); ok([...rows[0]][0] !== [...rows[1]][0] || [...rows[1]][0] !== [...rows[2]][0], 'нет полос'); ok(Math.abs(share(r, '255,255,255') - 0.5) < 0.02, String(share(r, '255,255,255')));
    });
    await check('синий шум, шахматка, полутон, строки спокойны в анимации: +1% яркости меняет мало пикселей, Флойд–Стейнберг — много', async () => {
      const flick = t => p.evaluate(async t => {
        const c = document.createElement('canvas'); c.width = 1080; c.height = 1920; const x = c.getContext('2d'), g = x.createLinearGradient(0, 0, 1080, 1920);
        g.addColorStop(0, '#0b1030'); g.addColorStop(0.5, '#7a4a6a'); g.addColorStop(1, '#ffc070'); x.fillStyle = g; x.fillRect(0, 0, 1080, 1920); setSource(c, 'grad');
        S.palette.method = 'custom'; S.palette.custom = '#000000 #1D2B53 #7E2553 #008751 #AB5236 #5F574F #C2C3C7 #FFF1E8 #FF004D #FFA300 #FFEC27 #00E436 #29ADFF #83769C #FF77A8 #FFCCAA';
        S.dither = { type: t, strength: 1 }; S.pre.brightness = 0; invalidate('A'); await new Promise(r => setTimeout(r, 300)); const a = G.idx.slice();
        S.pre.brightness = 1; invalidate('A'); await new Promise(r => setTimeout(r, 300)); const b = G.idx; let n = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++;
        S.pre.brightness = 0; return n / a.length; }, t);
      const out = {}; for (const t of ['none', 'bayer4', 'blue', 'checker', 'halftone', 'lines', 'fs']) out[t] = await flick(t);
      for (const t of ['blue', 'checker', 'halftone', 'lines']) ok(out[t] < 0.1 && out[t] < out.fs / 3, `${t}: ${out[t]} (FS ${out.fs})`);
      await p.setInputFiles('#fileIn', FIXP('scene.jpg')); await p.waitForFunction(() => $('#srcName').textContent.startsWith('scene')); await settle(p, 200);
      await setS(p, s => { s.dither = { type: 'bayer4', strength: 0.3 }; s.palette.method = 'gnet'; s.palette.colors = 22; }, 'A');
      return Object.entries(out).map(([k, v]) => `${k} ${(v * 100).toFixed(1)}%`).join(' · ');
    });
    // «Цвета оригинала ступенями»
    const lvFill = (css, levels, dither) => p.evaluate(async ([css, levels, dither]) => {
      const c = document.createElement('canvas'); c.width = 1080; c.height = 1920; const x = c.getContext('2d'); x.fillStyle = css; x.fillRect(0, 0, 1080, 1920);
      setSource(c, 'fill'); Object.assign(S, { tint: 0, vignette: 0, fisheye: 0, clean: 'off' }); S.pre = { brightness: 0, contrast: 0, saturation: 100, gamma: 1 }; S.pix.sharpen = 0; S.pix.method = 'avg';
      S.light.on = false; S.glow.bloom = 0; S.fog.amount = 0; S.tone.shadowsAmt = 0; S.tone.highlightsAmt = 0; S.gmap.on = false;
      S.palette.method = 'levels'; S.palette.levels = levels; S.dither = dither; syncUI(); invalidate('A'); await new Promise(r => setTimeout(r, 350));
      const N = G.W * G.H, m = [0, 0, 0], cols = new Set(); for (let i = 0; i < N; i++) { const c = G.pal[G.idx[i]]; for (let k = 0; k < 3; k++) m[k] += c[k]; cols.add(c.join(',')); }
      return { mean: m.map(v => v / N), cols: [...cols], pal: G.pal.length };
    }, [css, levels, dither]);
    await check('«Цвета оригинала ступенями»: 2…6 ступеней и 3-3-2 дают 8, 27, 64, 125, 216 и 256 цветов; «Цветов» скрыт, «Ступеней» виден, дизеринг доступен', async () => {
      const n = []; for (const lv of ['2', '3', '4', '5', '6', '332']) n.push((await lvFill('#808080', lv, { type: 'none', strength: 0 })).pal);
      eq(n, [8, 27, 64, 125, 216, 256]);
      eq(await p.evaluate(() => [$('#levelsRow').hidden, $('#r-palette-colors').closest('.row').hidden, $('#ditherSel').disabled, /Цвета оригинала/.test($('#palHint').textContent)]), [false, true, false, true]);
    });
    await check('ступени + дизеринг: средний цвет ровной заливки совпадает с оригиналом (Байер, синий шум, Флойд–Стейнберг), без дизеринга — нет', async () => {
      const src = [100, 180, 40], err = r => Math.max(...r.mean.map((v, k) => Math.abs(v - src[k])));
      const out = {};
      for (const t of ['none', 'bayer4', 'bayer8', 'blue', 'fs']) out[t] = err(await lvFill(`rgb(${src})`, '3', { type: t, strength: t === 'none' ? 0 : 1 }));
      for (const t of ['bayer4', 'bayer8', 'blue', 'fs']) ok(out[t] < 6, `${t}: ${out[t]}`);
      ok(out.none > 20, 'без дизеринга ' + out.none);
      return Object.entries(out).map(([k, v]) => `${k} ±${v.toFixed(1)}`).join(' · ');
    });
    await check('ступени: серое остаётся серым (один порог на все каналы), цвет из сетки — ровной заливкой', async () => {
      const g = await lvFill('rgb(64,64,64)', '2', { type: 'bayer4', strength: 1 }); eq(g.cols.sort(), ['0,0,0', '255,255,255']);
      const f = await lvFill('rgb(128,255,0)', '3', { type: 'bayer4', strength: 1 }); eq(f.cols, ['128,255,0']);
      const c = await lvFill('rgb(64,64,64)', '3', { type: 'checker', strength: 1 }); eq(c.cols.sort(), ['0,0,0', '128,128,128']);
    });
    await check('ступени: 3-3-2 на фото — полоска образцов показывает только использованные цвета; пресет помнит ступени, старый пресет берёт 4', async () => {
      await p.setInputFiles('#fileIn', FIXP('scene.jpg')); await p.waitForFunction(() => $('#srcName').textContent.startsWith('scene')); await settle(p, 200);
      await setS(p, s => { s.palette.method = 'levels'; s.palette.levels = '332'; s.dither = { type: 'blue', strength: 0.8 }; }, 'C');
      const r = await p.evaluate(() => [document.querySelectorAll('#swatches i').length, new Set(G.idx).size, G.pal.length]); eq(r[0], r[1]); ok(r[2] === 256);
      const txt = await p.evaluate(() => presetText()); ok(JSON.parse(txt).settings.palette.levels === '332');
      await p.evaluate(t => { const o = JSON.parse(t); delete o.settings.palette.levels; $('#presetText').value = JSON.stringify(o); $('#presetLoad').click(); }, txt); await settle(p);
      eq(await p.evaluate(() => [S.palette.method, S.palette.levels, G.pal.length]), ['levels', '4', 64]);
      await setS(p, s => { s.palette.method = 'gnet'; s.palette.colors = 22; s.dither = { type: 'bayer4', strength: 0.3 }; }, 'C');
    });
    await check('чистка не стирает редкие точки Байера (1/16)', async () => {
      const a = await flatFill('rgb(16,16,16)', BW, { type: 'bayer4', strength: 1 }, 'off'), b2 = await flatFill('rgb(16,16,16)', BW, { type: 'bayer4', strength: 1 }, 'strong');
      ok(share(b2, '255,255,255') > 0.05, String(share(b2, '255,255,255'))); eq(share(b2, '255,255,255'), share(a, '255,255,255'));
    });
    await check('подсказка под дизерингом меняется с видом', async () => {
      await tab(p, 'pix');
      const t = []; for (const v of types) { await p.selectOption('#ditherSel', v); await settle(p); t.push(await p.textContent('#ditherHint')); }
      ok(new Set(t).size === types.length && t.every(Boolean), JSON.stringify(t));
    });
    await check('обводка: тёмных пикселей становится больше, порог 140 почти выключает', async () => {
      await p.setInputFiles('#fileIn', FIXP('scene.jpg')); await p.waitForFunction(() => $('#srcName').textContent.startsWith('scene')); await settle(p, 200);
      await setS(p, s => { s.palette.method = 'gnet'; s.palette.colors = 22; s.dither.type = 'none'; s.clean = 'soft'; s.pix.method = 'avg'; s.outline.on = false; }, 'B');
      const dark = () => p.evaluate(() => G.idx.reduce((a, v) => a + (v === G.darkest), 0));
      const a = await dark(); await setS(p, s => { s.outline = { on: true, threshold: 20 }; }, 'C'); const b2 = await dark(); await setS(p, s => { s.outline = { on: true, threshold: 140 }; }, 'C'); const c = await dark();
      ok(b2 > a && c < b2, `${a} / ${b2} / ${c}`); await setS(p, s => { s.outline = { on: false, threshold: 56 }; s.dither = { type: 'bayer4', strength: 0.3 }; }, 'C');
    });
  }

  if (want('подача')) {
    section('7. Подача пикселя');
    await tab(p, 'pix');
    await check('сила подачи заблокирована при «чистый»', async () => { await p.click('#lookSeg button[data-look="none"]'); await settle(p); ok(await p.$eval('#r-pix-lookStrength', e => e.disabled)); });
    for (const l of ['grid', 'scan', 'led']) {
      await check(`подача «${l}» меняет экран, но не сетку`, async () => { const a = await hash(p); await p.click(`#lookSeg button[data-look="${l}"]`); await settle(p); const b2 = await hash(p); ok(a.a !== b2.a, 'экран не изменился'); eq(b2.g, a.g, 'сетка изменилась'); });
    }
    await check('подача попадает в PNG 1080', async () => { await p.click('#lookSeg button[data-look="grid"]'); await settle(p); await p.click('#tbPng'); await waitSaved(p); const f = (await saved(p))[0]; ok(f && f.name.endsWith('.png')); await p.click('#lookSeg button[data-look="none"]'); await settle(p); });
  }

  if (want('свет')) {
    section('8. Свет и атмосфера');
    await tab(p, 'light');
    await check('ползунки лампы заблокированы, пока лампа выключена', async () => { await setS(p, s => { s.light.on = false; }, 'C'); eq(await p.evaluate(() => ['#r-light-power', '#r-light-radius', '#r-light-x', '#lightColor'].map(s => $(s).disabled)), [true, true, true, true]); });
    await check('включение лампы меняет картинку, лампа видна на кадре', async () => { ok(await changes(p, () => p.check('#lightCb'))); ok(await p.isVisible('#lamp')); });
    for (const [id, v] of [['r-light-power', 2.8], ['r-light-radius', 0.2], ['r-light-z', 0.9], ['r-light-ambient', 0.1], ['r-light-shadowTint', 1], ['r-light-relief', 1.4], ['r-light-x', 0.9], ['r-light-y', 0.9], ['r-light-rays', 1.2], ['r-glow-bloom', 1.2], ['r-fog-amount', 0.7], ['r-tint', 0.9], ['r-tone-shadowsAmt', 0.8], ['r-tone-highlightsAmt', 0.8], ['r-vignette', 1]]) {
      await check(`${id.replace('r-', '')} меняет картинку`, async () => { ok(await changes(p, () => slide(p, id, v))); });
    }
    await check('пыль работает только вместе с лучами', async () => { await slide(p, 'r-light-rays', 0); ok(await p.$eval('#r-light-dust', e => e.disabled)); await slide(p, 'r-light-rays', 0.8); ok(!await p.$eval('#r-light-dust', e => e.disabled)); ok(await changes(p, () => slide(p, 'r-light-dust', 1))); });
    await check('цвет лампы, теней, дымки и тонов меняют картинку', async () => { for (const id of ['lightColor', 'shadowColor', 'fogColor', 'toneS', 'toneH']) { const c = await changes(p, async () => { await p.fill('#' + id, '#ff0000'); await p.dispatchEvent('#' + id, 'input'); }); ok(c, id); } });
    await check('лампа тянется мышью и двигается стрелками', async () => {
      const b = await p.locator('#lamp').boundingBox(); const x0 = await p.evaluate(() => S.light.x);
      await p.mouse.move(b.x + 13, b.y + 13); await p.mouse.down(); await p.mouse.move(b.x - 60, b.y + 40, { steps: 4 }); await p.mouse.up(); await settle(p);
      const x1 = await p.evaluate(() => S.light.x); ok(x1 < x0, `${x0} → ${x1}`);
      await p.focus('#lamp'); await p.keyboard.press('ArrowRight'); await settle(p); ok(await p.evaluate(() => S.light.x) > x1);
    });
    await check('лампа скрыта на других вкладках', async () => { await tab(p, 'fx'); ok(!await p.isVisible('#lamp')); await tab(p, 'light'); ok(await p.isVisible('#lamp')); });
    await check('пересвет не выжигает кадр в один цвет (мягкое плечо)', async () => { await setS(p, s => { s.light = { ...s.light, on: true, power: 3, radius: 2.5, ambient: 1.2, rays: 1.5 }; s.glow.bloom = 1.5; }, 'C'); const n = (await gridColors(p)).length; ok(n >= 6, n + ' цветов'); });
    await setS(p, s => { s.light = JSON.parse(JSON.stringify(DEFAULTS.light)); s.glow = { ...DEFAULTS.glow }; s.fog = { ...DEFAULTS.fog }; s.tone = { ...DEFAULTS.tone }; s.tint = 0.25; s.vignette = 0.4; }, 'C');
  }

  if (want('эффекты')) {
    section('9. Эффекты: аберрация и глитч');
    await tab(p, 'fx');
    await check('направление аберрации недоступно при сдвиге 0', async () => { await setS(p, s => { s.fx.ca = 0; }, 'E'); ok(await p.$eval('#caSeg button', e => e.disabled)); });
    for (const m of ['radial', 'horizontal', 'diagonal']) {
      await check(`аберрация «${m}» сдвигает каналы`, async () => { await slide(p, 'r-fx-ca', 3); await p.click(`#caSeg button[data-ca="${m}"]`); await settle(p); const a = await hash(p); await slide(p, 'r-fx-ca', 0); ok(a.g !== (await hash(p)).g); });
    }
    for (const [id, v] of [['r-fx-shift', 0.8], ['r-fx-bands', 0.8], ['r-fx-blocks', 0.8], ['r-fx-sort', 0.8], ['r-fx-vhs', 0.8], ['r-fx-dead', 0.8], ['r-fx-grain', 0.6]]) {
      await check(`${id.replace('r-fx-', '')} меняет картинку`, async () => { ok(await changes(p, () => slide(p, id, v))); });
    }
    await check('направление сортировки, порог, место полосы VHS и цветное зерно работают', async () => { ok(await changes(p, async () => { await p.selectOption('#sortDir', 'v'); })); ok(await changes(p, () => slide(p, 'r-fx-sortThr', 0.2))); ok(await changes(p, () => slide(p, 'r-fx-vhsPos', 0.2))); ok(await changes(p, () => p.check('#grainCol'))); });
    await check('«Перемешать глитч» меняет вариант', async () => { const s0 = await p.textContent('#seedInfo'); ok(await changes(p, () => p.click('#reseedBtn'))); ok(s0 !== await p.textContent('#seedInfo')); });
    await check('«Вернуть эффекты в палитру»: все цвета снова из палитры', async () => { await slide(p, 'r-fx-ca', 3); await p.check('#toPal'); await settle(p); const cols = await gridColors(p), pal = await palKeys(p); ok(cols.every(c => pal.includes(c)), 'есть цвета вне палитры'); await p.uncheck('#toPal'); await settle(p); ok((await gridColors(p)).some(c => !pal.includes(c)), 'без галочки цвета должны выходить из палитры'); });
    await check('эффекты не трогают исходные пиксели вне глитча (аберрация 0, глитч 0 → как до)', async () => { await setS(p, s => { Object.assign(s.fx, { ca: 0, shift: 0, bands: 0, blocks: 0, sort: 0, vhs: 0, dead: 0, grain: 0, grainColor: false, toPalette: false }); }, 'C'); const a = await p.evaluate(() => { const d = gridCv.getContext('2d').getImageData(0, 0, G.W, G.H).data; for (let i = 0; i < d.length; i++) if (d[i] !== G.rgb[i]) return false; return true; }); ok(a); });
  }

  if (want('shore')) {
    section('10. Интерфейс очков Shore');
    await tab(p, 'shore');
    await check('включение и выключение меняет экран, но не сетку', async () => { const a = await hash(p); await p.uncheck('#shoreCb'); await settle(p); const b2 = await hash(p); ok(a.a !== b2.a); eq(a.g, b2.g); await p.check('#shoreCb'); await settle(p); });
    await p.click('#shTimeMode [data-tm="custom"]');
    for (const [sel, v] of [['#shTime', '23:59'], ['#shNotif', '0'], ['#shNotif', '42']]) {
      await check(`поле ${sel} = ${v} меняет интерфейс`, async () => { ok(await changes(p, async () => { await p.fill(sel, v); await p.dispatchEvent(sel, 'input'); }, 'a')); });
    }
    await check('числовые поля держат пределы, пустое поле откатывается', async () => { for (const [v, e] of [['-5', 0], ['1000', 99], ['', 99]]) { await p.fill('#shNotif', v); await p.dispatchEvent('#shNotif', 'input'); await p.dispatchEvent('#shNotif', 'change'); eq(await p.evaluate(() => S.shore.notif), e, 'notif=' + v); } eq(await p.inputValue('#shNotif'), '99'); await p.fill('#shNotif', '3'); await p.dispatchEvent('#shNotif', 'change'); });
    await check('REC, батарея (в т. ч. красная при < 20%), прозрачность', async () => { ok(await changes(p, () => p.uncheck('#shRec'), 'a')); await p.check('#shRec'); ok(await changes(p, () => slide(p, 'r-shore-battery', 10), 'a')); ok(await changes(p, () => slide(p, 'r-shore-opacity', 0.35), 'a')); });
    await check('уголки, время, батарея и Blik выключаются по отдельности', async () => { for (const id of ['#shCorners', '#shShowTime', '#shBattery', '#shBlik']) { ok(await changes(p, () => p.uncheck(id), 'a'), id); await p.check(id); } await settle(p); });
    await check('каждый элемент Shore тянется мышью, «Вернуть на места» возвращает', async () => {
      const moved = [];
      for (const key of ['time', 'rec', 'battery', 'notif', 'blik']) {
        const pt = await p.evaluate(k => { const h = shoreHits.find(x => x.type === 'el' && x.key === k); if (!h) return null; const r = afterCv.getBoundingClientRect(); return { x: r.left + (h.x + h.w / 2) * r.width / afterCv.width, y: r.top + (h.y + h.h / 2) * r.height / afterCv.height }; }, key);
        ok(pt, 'нет элемента ' + key);
        await p.mouse.move(pt.x, pt.y); await p.mouse.down(); await p.mouse.move(pt.x - 40, pt.y + 60, { steps: 4 }); await p.mouse.up(); await settle(p);
        if (await p.evaluate(k => !!S.shore.pos[k], key)) moved.push(key);
      }
      eq(moved, ['time', 'rec', 'battery', 'notif', 'blik']);
      const a = await hash(p); await p.click('#shoreReset'); await settle(p); ok(a.a !== (await hash(p)).a); eq(await p.evaluate(() => Object.values(S.shore.pos).every(v => v === null)), true);
    });
    await check('аннотация: кнопка добавляет, поле текста в фокусе, текст меняет экран', async () => { const n0 = await p.evaluate(() => S.shore.notes.length); await p.click('#noteAdd'); await settle(p); eq(await p.evaluate(() => S.shore.notes.length), n0 + 1); await p.waitForTimeout(60); ok(await p.evaluate(() => document.activeElement.id === 'neText' && !noteEd.hidden), 'редактор на кадре не открылся'); ok(await changes(p, async () => { await p.keyboard.type('ПРИВЕТ, МИР'); }, 'a')); eq(await p.evaluate(() => S.shore.notes.at(-1).text), 'ПРИВЕТ, МИР'); });
    await check('четыре вида аннотаций и размер 2× выглядят по-разному', async () => { const last = await p.evaluate(() => S.shore.notes.length - 1); const hs = new Set(); for (const k of ['label', 'box', 'plate', 'pointer']) { await p.selectOption(`.noterow[data-i="${last}"] .n-kind`, k); await settle(p); hs.add((await hash(p)).a); } await p.selectOption(`.noterow[data-i="${last}"] .n-size`, '2'); await settle(p); hs.add((await hash(p)).a); eq(hs.size, 5); });
    await p.click('#shTimeMode [data-tm="now"]');
    await check('у выноски тянется и текст, и точка на конце', async () => {
      const last = await p.evaluate(() => S.shore.notes.length - 1);
      const get = part => p.evaluate(([i, part]) => { const h = shoreHits.find(x => x.type === 'note' && x.i === i && x.part === part); const r = afterCv.getBoundingClientRect(); return { x: r.left + (h.x + h.w / 2) * r.width / afterCv.width, y: r.top + (h.y + h.h / 2) * r.height / afterCv.height }; }, [last, part]);
      const n0 = await p.evaluate(i => ({ ...S.shore.notes[i] }), last);
      let pt = await get('target'); await p.mouse.move(pt.x, pt.y); await p.mouse.down(); await p.mouse.move(pt.x + 50, pt.y + 50, { steps: 4 }); await p.mouse.up(); await settle(p);
      pt = await get('text'); await p.mouse.move(pt.x, pt.y); await p.mouse.down(); await p.mouse.move(pt.x - 30, pt.y - 30, { steps: 4 }); await p.mouse.up(); await settle(p);
      const n1 = await p.evaluate(i => ({ ...S.shore.notes[i] }), last);
      ok(n1.tx > n0.tx && n1.ty > n0.ty && n1.x < n0.x && n1.y < n0.y, JSON.stringify([n0, n1]));
    });
    await check('двойной щелчок по пустому месту кадра добавляет аннотацию в эту точку', async () => { const n0 = await p.evaluate(() => S.shore.notes.length); const a = await p.locator('#after').boundingBox(); await p.mouse.dblclick(a.x + a.width * 0.6, a.y + a.height * 0.85); await settle(p); const n = await p.evaluate(() => S.shore.notes.at(-1)); eq(await p.evaluate(() => S.shore.notes.length), n0 + 1); ok(Math.abs(n.x - 0.6) < 0.03 && Math.abs(n.y - 0.85) < 0.03, JSON.stringify(n)); });
    await check('двойной щелчок по аннотации открывает её редактор прямо на кадре', async () => { await tab(p, 'pix'); await p.evaluate(() => closeNoteEd(true)); const pt = await p.evaluate(() => { const h = shoreHits.find(x => x.type === 'note' && x.i === 0 && x.part === 'text'); const r = afterCv.getBoundingClientRect(); return { x: r.left + (h.x + h.w / 2) * r.width / afterCv.width, y: r.top + (h.y + h.h / 2) * r.height / afterCv.height }; }); await p.mouse.dblclick(pt.x, pt.y); await p.waitForTimeout(100); eq(await p.evaluate(() => [noteSelI, noteEd.hidden, document.activeElement.id]), [0, false, 'neText']); await p.keyboard.press('Escape'); await tab(p, 'shore'); });
    await check('удаление, выключение и предел в 12 аннотаций', async () => { while (await p.evaluate(() => S.shore.notes.length) < 12) { await p.click('#noteAdd'); } ok(await p.$eval('#noteAdd', e => e.disabled)); await p.evaluate(() => addNote(0.5, 0.5)); eq(await p.evaluate(() => S.shore.notes.length), 12); ok(/максимум/.test(await p.textContent('#toast'))); ok(await changes(p, () => p.uncheck('.noterow[data-i="0"] .n-on'), 'a')); while (await p.evaluate(() => S.shore.notes.length) > 2) { await p.click('.noterow:last-child .n-del'); } await settle(p); ok(!await p.$eval('#noteAdd', e => e.disabled)); });
    await check('аннотации видны и без интерфейса очков, и выключаются своей галочкой', async () => { await p.check('.noterow[data-i="0"] .n-on'); await p.uncheck('#shoreCb'); await settle(p); ok(await p.evaluate(() => shoreHits.some(h => h.type === 'note') && !shoreHits.some(h => h.type === 'el'))); ok(await changes(p, () => p.uncheck('#notesCb'), 'a')); await p.check('#notesCb'); await p.check('#shoreCb'); await settle(p); });
    await check('перемещение элемента и правка аннотации отменяются', async () => { await p.waitForTimeout(500); await p.evaluate(() => { S.shore.pos.time = { x: 0.5, y: 0.5 }; invalidate('D'); }); await settle(p); await p.waitForTimeout(500); await p.click('#undoBtn'); await settle(p); eq(await p.evaluate(() => S.shore.pos.time), null); });
    await check('пиксельный шрифт знает всю кириллицу, латиницу, цифры и знаки', async () => { const miss = await p.evaluate(() => [...'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 .,:;!-+/%()"\'#_=°·*<>«»—–•№'].filter(c => glyph(c) === GLYPHS['?'])); eq(miss, []); });
    await check('старый пресет с тремя подписями превращается в аннотации', async () => { await tab(p, 'file'); await p.fill('#presetText', JSON.stringify({ settings: { shore: { labels: [{ text: 'А', x: 0.1, y: 0.1, on: true }, { text: 'Б', x: 0.2, y: 0.2, on: false }, { text: 'В', x: 0.3, y: 0.3, on: true }] } } })); await p.click('#presetLoad'); await settle(p); eq(await p.evaluate(() => S.shore.notes.map(n => [n.text, n.kind, n.on])), [['А', 'label', true], ['Б', 'label', false], ['В', 'label', true]]); eq(await p.$$eval('.noterow', r => r.length), 3); await tab(p, 'shore'); });
    const shorePx = () => p.evaluate(() => { const c = document.createElement('canvas'); c.width = 540; c.height = 960; drawShore(c.getContext('2d'), 540, 960, null); const d = c.getContext('2d').getImageData(0, 0, 540, 960).data; let n = 0; for (let k = 3; k < d.length; k += 4) if (d[k]) n++; return n; });
    const noteAt = (i, part = 'text') => p.evaluate(([i, part]) => { const h = shoreHits.find(x => x.type === 'note' && x.i === i && x.part === part); const r = afterCv.getBoundingClientRect(); return { x: r.left + (h.x + h.w / 2) * r.width / afterCv.width, y: r.top + (h.y + h.h / 2) * r.height / afterCv.height }; }, [i, part]);
    await check('одна кнопка прячет весь Shore (панель и аннотации), кнопка в панели инструментов и H возвращают', async () => {
      ok(await shorePx() > 500, 'интерфейс не нарисован'); const g0 = (await hash(p)).g;
      await p.click('#shoreMaster'); await settle(p);
      eq(await shorePx(), 0, 'пикселей интерфейса'); eq(await p.evaluate(() => [S.shore.enabled, shoreHits.length, $('#shoreBtn').getAttribute('aria-pressed'), $('#shoreOpts').classList.contains('off')]), [false, 0, 'false', true]); eq((await hash(p)).g, g0, 'сетка');
      await p.click('#shoreBtn'); await settle(p); ok(await shorePx() > 500); eq(await p.evaluate(() => S.shore.enabled), true);
      await p.locator('#info').click(); await p.keyboard.press('h'); await settle(p); eq(await p.evaluate(() => S.shore.enabled), false); await p.keyboard.press('h'); await settle(p); eq(await p.evaluate(() => [S.shore.enabled, S.shore.on, S.shore.notesOn]), [true, true, true]);
    });
    await check('время «Сейчас» берётся с часов устройства, «Своё» — из поля', async () => {
      eq(await p.evaluate(() => [S.shore.timeMode, shoreTime() === nowHM(), $('#shTime').disabled, $('#shTime').value === nowHM()]), ['now', true, true, true]);
      eq(await p.evaluate(() => { const d = new Date(); return nowHM() === String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); }), true);
      await p.click('#shTimeMode [data-tm="custom"]'); ok(!await p.$eval('#shTime', e => e.disabled)); ok(await changes(p, async () => { await p.fill('#shTime', '12:34'); await p.dispatchEvent('#shTime', 'input'); }, 'a')); eq(await p.evaluate(() => shoreTime()), '12:34');
      await p.click('#shTimeMode [data-tm="now"]'); await settle(p); eq(await p.evaluate(() => shoreTime() === nowHM()), true);
    });
    await check('уведомления: «Случайно» даёт число из диапазона, новая картинка — новое число, руками тоже можно', async () => {
      await setS(p, s => { s.shore.notifMin = 4; s.shore.notifMax = 7; s.shore.notifRand = true; }, 'D');
      const seen = new Set(); for (let k = 0; k < 14; k++) { await p.click('#shDice'); const v = await p.evaluate(() => S.shore.notif); ok(v >= 4 && v <= 7, 'вне диапазона: ' + v); seen.add(v); }
      ok(seen.size >= 3, 'мало разных: ' + [...seen]); eq(+await p.inputValue('#shNotif'), await p.evaluate(() => S.shore.notif));
      const a = await p.evaluate(() => S.shore.notif); await p.evaluate(() => shoreNewSource()); ok(await p.evaluate(a => S.shore.notif !== a, a), 'новая картинка не сменила число');
      await p.uncheck('#shNRand'); const b = await p.evaluate(() => S.shore.notif); await p.evaluate(() => shoreNewSource()); eq(await p.evaluate(() => S.shore.notif), b, 'без галочки число не меняется');
      await p.fill('#shNotif', '42'); await p.dispatchEvent('#shNotif', 'change'); eq(await p.evaluate(() => S.shore.notif), 42);
      await setS(p, s => { s.shore.notifMin = 1; s.shore.notifMax = 9; s.shore.notifRand = true; }, 'D');
    });
    await check('варианты вида: 7 цветов, 3 размера, 4 набора панели — все выглядят по-разному', async () => {
      const hs = new Set(); for (const th of await p.$$eval('#shTheme button', b => b.map(x => x.dataset.th))) { await p.click(`#shTheme [data-th="${th}"]`); await settle(p); hs.add((await hash(p)).a); }
      eq(hs.size, 7, 'цветов'); await p.click('#shTheme [data-th="mint"]');
      const hz = new Set(); for (const sc of ['1', '1.5', '2']) { await p.click(`#shScale [data-sc="${sc}"]`); await settle(p); hz.add((await hash(p)).a); } eq(hz.size, 3, 'размеров'); await p.click('#shScale [data-sc="1"]');
      const hl = new Set(); for (const l of ['full', 'rec', 'min', 'clean']) { await p.click(`#shLayout [data-lay="${l}"]`); await settle(p); hl.add((await hash(p)).a); eq(await p.$eval(`#shLayout [data-lay="${l}"]`, b => b.getAttribute('aria-pressed')), 'true'); } eq(hl.size, 4, 'наборов');
      await p.click('#shLayout [data-lay="full"]'); ok(await changes(p, () => p.uncheck('#shShadow'), 'a')); await p.check('#shShadow'); await settle(p);
    });
    await check('щелчок по аннотации открывает редактор на кадре: текст, вид, 2×, копия, Esc, стрелки, Delete', async () => {
      await tab(p, 'pix'); const n0 = await p.evaluate(() => S.shore.notes.length); const pt = await noteAt(0); await p.mouse.click(pt.x, pt.y); await p.waitForTimeout(80);
      eq(await p.evaluate(() => [noteSelI, noteEd.hidden, noteSelEl.hidden, activeTab]), [0, false, false, 'pix']);
      const eb = await p.locator('#noteEd').boundingBox(), sb = await p.locator('#stage').boundingBox(); ok(eb.x >= sb.x && eb.x + eb.width <= sb.x + sb.width + 1 && eb.y >= sb.y && eb.y + eb.height <= sb.y + sb.height + 1, 'редактор вылез за экран');
      await p.fill('#neText', 'ДВЕРЬ'); eq(await p.evaluate(() => S.shore.notes[0].text), 'ДВЕРЬ');
      ok(await changes(p, () => p.click('#neKind [data-k="box"]'), 'a')); eq(await p.evaluate(() => S.shore.notes[0].kind), 'box');
      await p.click('#neSize'); eq(await p.evaluate(() => S.shore.notes[0].size), 2); await p.click('#neSize');
      await p.click('#neDup'); eq(await p.evaluate(() => [S.shore.notes.length, noteSelI, S.shore.notes.at(-1).text]), [n0 + 1, n0, 'ДВЕРЬ']);
      await p.keyboard.press('Escape'); eq(await p.evaluate(() => [noteEd.hidden, noteSelI]), [true, -1]);
      const q = await noteAt(n0); await p.mouse.click(q.x, q.y); await p.waitForTimeout(60); eq(await p.evaluate(() => noteSelI), n0, 'щелчок по копии'); await p.evaluate(() => document.activeElement.blur());
      const x0 = await p.evaluate(() => S.shore.notes.at(-1).x); await p.keyboard.press('ArrowRight'); await p.keyboard.press('Shift+ArrowRight'); eq(await p.evaluate(x0 => +(S.shore.notes.at(-1).x - x0).toFixed(4), x0), 0.024);
      await p.keyboard.press('Delete'); eq(await p.evaluate(() => [S.shore.notes.length, noteEd.hidden]), [n0, true]);
      await p.evaluate(() => openNoteEd(0, false)); const e0 = await p.evaluate(() => { const r = afterCv.getBoundingClientRect(); for (let y = 0.3; y < 0.9; y += 0.05) for (let x = 0.2; x < 0.8; x += 0.05) { const X = x * afterCv.width, Y = y * afterCv.height; if (!shoreHits.some(h => X >= h.x - 4 && X <= h.x + h.w + 4 && Y >= h.y - 4 && Y <= h.y + h.h + 4)) { const ed = noteEd.getBoundingClientRect(), cx = r.left + x * r.width, cy = r.top + y * r.height; if (cx < ed.left || cx > ed.right || cy < ed.top || cy > ed.bottom) return { x: cx, y: cy }; } } return null; });
      await p.mouse.click(e0.x, e0.y); eq(await p.evaluate(() => [noteSelI, noteEd.hidden]), [-1, true], 'щелчок мимо не снимает выбор'); await tab(p, 'shore');
    });
    await check('шумы и сбои на интерфейс не накладываются: в живой анимации Shore без глитча', async () => {
      eq(await p.evaluate(() => [S.shore.live.glitch, !!document.getElementById('r-shore-live-glitch')]), [0, false]);
      await p.evaluate(() => { S.shore.live.glitch = 1; sanitizeShore(S.shore); }); eq(await p.evaluate(() => S.shore.live.glitch), 0, 'старый пресет со сбоями');
      const g = await p.evaluate(() => { const one = i => { const c = document.createElement('canvas'); c.width = 540; c.height = 960; ANIM_CTX = { i, n: 16, fps: 10 }; try { drawShore(c.getContext('2d'), 540, 960, null); } finally { ANIM_CTX = null; } return c.toDataURL(); }; return [one(15) === one(15), one(15).length > 2000]; }); eq(g, [true, true]);
    });
    await p.evaluate(() => closeNoteEd(true));
    await setS(p, s => { s.shore = JSON.parse(JSON.stringify(DEFAULTS.shore)); }, 'D'); await p.evaluate(() => renderNotes());
  }

  if (want('холст')) {
    section('11. Холст: шторка, масштаб, пипетка');
    await check('шторка «до/после»: кнопка, ручка, клавиши', async () => { await p.click('#cmpBtn'); await settle(p); ok(await p.isVisible('#handle') && await p.isVisible('#before')); await p.focus('#handle'); await p.keyboard.press('ArrowLeft'); eq(await p.evaluate(() => +cmp.p.toFixed(2)), 0.45); await p.click('#cmpBtn'); await settle(p); ok(!await p.isVisible('#handle')); });
    await check('пробел (держать) показывает исходник и возвращает обратно', async () => { await p.locator('#info').click(); await p.keyboard.down(' '); await p.waitForTimeout(80); const held = await p.evaluate(() => [cmp.on, cmp.p]); await p.keyboard.up(' '); await p.waitForTimeout(80); eq(held, [true, 1]); eq(await p.evaluate(() => cmp.on), false); });
    await check('масштаб: + до предела, − до «вписано», 0 вписывает', async () => { for (let i = 0; i < 25; i++) await p.click('#zoomIn'); await settle(p); const big = await p.evaluate(() => [afterCv.width * afterCv.height, view.fit]); ok(big[0] <= 32e6 && !big[1]); for (let i = 0; i < 25; i++) await p.click('#zoomOut'); await settle(p); ok(await p.evaluate(() => view.fit)); await p.click('#zoomIn'); await p.locator('#info').click(); await p.keyboard.press('0'); await settle(p); ok(await p.evaluate(() => view.fit)); });
    await check('колесо мыши приближает к точке под курсором, кадр тянется', async () => { const st = await p.locator('#stage').boundingBox(); await p.mouse.move(st.x + st.width / 2, st.y + st.height / 2); await p.mouse.wheel(0, -300); await settle(p); ok(!await p.evaluate(() => view.fit)); const px0 = await p.evaluate(() => view.px); await p.mouse.down(); await p.mouse.move(st.x + st.width / 2 + 80, st.y + st.height / 2, { steps: 3 }); await p.mouse.up(); ok(await p.evaluate(() => view.px) !== px0); await p.click('#zoomFit'); await settle(p); });
    await check('пипетка показывает координаты и HEX', async () => { const a = await p.locator('#after').boundingBox(); await p.mouse.move(a.x + 20, a.y + 30); ok(/x \d+ · y \d+ · #[0-9a-f]{6}/.test(await p.textContent('#pick'))); });
    await check('холст не дёргается при наведении на края (размер и место неизменны)', async () => {
      const a = await p.locator('#after').boundingBox(); const seen = new Set();
      for (let t = 0; t <= 1; t += 0.1) for (const [x, y] of [[a.x + t * a.width, a.y - 2], [a.x + t * a.width, a.y + a.height + 1], [a.x - 2, a.y + t * a.height], [a.x + a.width + 1, a.y + t * a.height], [a.x + t * a.width, a.y + 1]]) { await p.mouse.move(x, y); await p.waitForTimeout(5); const b = await p.locator('#after').boundingBox(); seen.add([b.x, b.y, b.width, b.height].map(Math.round).join()); }
      eq(seen.size, 1, 'вариантов положения');
    });
    await check('длинное сообщение не сдвигает холст', async () => { const a = await p.locator('#after').boundingBox(); await p.evaluate(() => toast('Очень длинное сообщение '.repeat(8))); await p.waitForTimeout(100); const b = await p.locator('#after').boundingBox(); eq([b.y, b.height], [a.y, a.height]); });
  }

  if (want('клавиш')) {
    section('11а. Горячие клавиши');
    await check('цифры 1–6 переключают вкладки', async () => { await p.locator('#info').click(); const got = []; for (const k of '123456') { await p.keyboard.press(k); got.push(await p.evaluate(() => activeTab)); } eq(got, ['src', 'pix', 'light', 'fx', 'shore', 'file']); });
    await check('русская раскладка: С, К, Д, Р, Б, Ю работают как C, R, L, H, «,», «.»', async () => {
      await p.locator('#info').click();
      const press = k => p.evaluate(k => { window.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })); }, k);
      p.keyboard.press = new Proxy(p.keyboard.press, { apply: (f, th, a) => /^[а-яё]$/.test(a[0]) ? press(a[0]) : f.apply(th, a) });
      const r = [];
      await p.keyboard.press('с'); r.push(await p.evaluate(() => cmp.on)); await p.keyboard.press('с');
      const seed = await p.evaluate(() => S.fx.seed); await p.keyboard.press('к'); r.push(seed !== await p.evaluate(() => S.fx.seed));
      await p.keyboard.press('д'); r.push(await p.evaluate(() => S.light.on)); await p.keyboard.press('д');
      await p.keyboard.press('р'); r.push(!await p.evaluate(() => S.shore.enabled)); await p.keyboard.press('р');
      await p.keyboard.press('Home'); await p.keyboard.press('ю'); await p.keyboard.press('ю'); await p.keyboard.press('б'); r.push(await p.evaluate(() => TL.frame === 1));
      await settle(p); eq(r, [true, true, true, true, true]);
    });
    await check('Ctrl+S — PNG, Ctrl+Shift+S — GIF, Ctrl+Alt+S — видео', async () => {
      await saved(p); await setS(p, s => { s.anim.frames = 4; s.anim.loops = 1; s.anim.size = 'small'; s.anim.vsize = 'small'; }, 'N');
      await p.locator('#info').click();
      await p.keyboard.press('Control+s'); await waitSaved(p);
      await p.keyboard.press('Control+Shift+s'); await p.waitForFunction(() => $('#busy').hidden && $('#tbGif').textContent === 'GIF', null, { timeout: 60000 }); await p.waitForTimeout(200);
      if (HAVE_LIBS) { await p.keyboard.press('Control+Alt+s'); await p.waitForFunction(() => $('#busy').hidden && $('#tbMp4').textContent === 'MP4', null, { timeout: 60000 }); await p.waitForTimeout(200); }
      const names = (await saved(p)).map(f => f.name.split('.').pop()); eq(names, HAVE_LIBS ? ['png', 'gif', 'mp4'] : ['png', 'gif']);
      await setS(p, s => { s.anim.frames = 16; s.anim.loops = 3; s.anim.size = 'half'; s.anim.vsize = 'full'; }, 'N');
    });
    await check('Ctrl+O открывает выбор файла', async () => { await p.locator('#info').click(); const [fc] = await Promise.all([p.waitForEvent('filechooser', { timeout: 3000 }), p.keyboard.press('Control+o')]); ok(fc); });
    await check('клавиши не срабатывают, пока печатаешь в поле', async () => { await tab(p, 'shore'); await p.click('#shTimeMode [data-tm="custom"]'); await p.focus('#shTime'); const t0 = await p.evaluate(() => activeTab); await p.keyboard.type('12'); eq(await p.evaluate(() => activeTab), t0); await p.fill('#shTime', '03:11'); await p.dispatchEvent('#shTime', 'input'); await p.click('#shTimeMode [data-tm="now"]'); });
  }

  if (want('история')) {
    section('12. Отмена и повтор');
    await tab(p, 'pix');
    await check('два разных быстрых действия — два шага отмены', async () => {
      await p.waitForTimeout(500); const s0 = await p.evaluate(() => snapState());
      await slide(p, 'r-dither-strength', 0.9); await p.waitForTimeout(100); await p.selectOption('#palSel', 'night'); await settle(p); await p.waitForTimeout(500);
      await p.click('#undoBtn'); await settle(p); eq(await p.evaluate(() => S.palette.method), 'gnet'); eq(await p.evaluate(() => S.dither.strength), 0.9);
      await p.click('#undoBtn'); await settle(p); eq(await p.evaluate(() => snapState()), s0, 'состояние после двух отмен');
    });
    await check('повтор возвращает изменения, Ctrl+Z / Ctrl+Shift+Z работают', async () => { await p.click('#redoBtn'); await settle(p); eq(await p.evaluate(() => S.dither.strength), 0.9); await p.locator('#info').click(); await p.keyboard.press('Control+Shift+z'); await settle(p); eq(await p.evaluate(() => S.palette.method), 'night'); await p.keyboard.press('Control+z'); await settle(p); eq(await p.evaluate(() => S.palette.method), 'gnet'); });
    await check('протяжка ползунка — один шаг отмены', async () => { await p.waitForTimeout(500); const n0 = await p.evaluate(() => HIST.i); for (const v of [0.1, 0.2, 0.3, 0.4, 0.5]) { await p.fill('#r-dither-strength', String(v)); await p.dispatchEvent('#r-dither-strength', 'input'); await p.waitForTimeout(50); } await p.waitForTimeout(600); eq(await p.evaluate(() => HIST.i), n0 + 1); });
    await check('Ctrl+Z в текстовом поле не трогает историю студии', async () => { await tab(p, 'shore'); await p.click('#shTimeMode [data-tm="custom"]'); await p.waitForTimeout(400); const i0 = await p.evaluate(() => HIST.i); await p.focus('#shTime'); await p.keyboard.press('Control+z'); eq(await p.evaluate(() => HIST.i), i0); await p.locator('#info').click(); await p.click('#shTimeMode [data-tm="now"]'); });
  }

  if (want('пресет')) {
    section('13. Пресеты');
    await tab(p, 'file');
    await check('сохранение и загрузка возвращают все настройки, ключи и план', async () => {
      await setS(p, s => { s.fx.ca = 2.5; s.light.on = true; s.light.x = 0.2; s.anim.frames = 24; s.palette.method = 'fog'; s.shore.notes[1].text = 'ПРОВЕРКА'; s.shore.pos.rec = { x: 0.3, y: 0.6 }; }, 'A');
      await p.evaluate(() => { addTrack('fx.shift'); });
      await p.click('#presetMake'); const txt = await p.inputValue('#presetText'); const before = await p.evaluate(() => snapState());
      await p.click('#styles button[data-style="lens"]'); await p.evaluate(() => { removeTrack('fx.shift'); }); await settle(p);
      await p.click('#presetLoad'); await settle(p);
      eq(await p.evaluate(() => snapState()), before); ok(JSON.parse(txt).plan, 'нет плана');
    });
    await check('копирование: в буфер или выделение текста', async () => { await p.click('#presetCopy'); await p.waitForTimeout(200); ok(/Скопировано|выделен/.test(await p.textContent('#presetStatus'))); });
    await check('битый JSON и чужой JSON дают понятные ошибки', async () => { await p.fill('#presetText', '{плохо'); await p.click('#presetLoad'); ok(/не JSON/.test(await p.textContent('#presetStatus'))); await p.fill('#presetText', '{"a":1}'); await p.click('#presetLoad'); ok(/нет поля settings/.test(await p.textContent('#presetStatus'))); });
    await check('старый пресет v1 (без новых разделов) загружается со значениями по умолчанию', async () => { await p.fill('#presetText', JSON.stringify({ app: 'pixel-studio-3011', version: 1, settings: { aspect: '1:1', grid: { width: 120, snap: true }, palette: { method: 'night', colors: 13 }, tint: 0.1 } })); await p.click('#presetLoad'); await settle(p); eq(await p.evaluate(() => [S.aspect, S.grid.width, S.palette.method, S.fx.ca, S.light.on, Object.keys(S.keys).length]), ['1:1', 120, 'night', 0, false, 0]); });
    await check('пресет с мусором в ключах не ломает студию', async () => { await p.fill('#presetText', JSON.stringify({ settings: { keys: { 'fx.ca': { mode: 'keys', keys: [{ t: 'x' }] }, 'нет.такого': { mode: 'keys' }, 'grid.width': { mode: 'rand' } } } })); await p.click('#presetLoad'); await settle(p); eq(await p.evaluate(() => Object.keys(S.keys)), ['fx.ca']); eq(await p.evaluate(() => S.keys['fx.ca'].keys.length), 2); await p.evaluate(() => { S.keys = {}; keysChanged(); }); await settle(p); });
    await setS(p, s => { Object.assign(s, JSON.parse(JSON.stringify({ aspect: '9:16', grid: { width: 108, snap: true } }))); }, 'A');
  }

  if (want('стил')) {
    section('14. Готовые стили');
    const ids = await p.$$eval('#styles button', b => b.map(x => x.dataset.style));
    for (const id of ids) {
      await check(`стиль «${id}» применяется, отмечается и не трогает кадр, сетку и Shore`, async () => {
        await setS(p, s => { s.crop.zoom = 1.5; s.grid.width = 135; s.shore.time = '12:34'; }, 'A');
        await p.click(`#styles button[data-style="${id}"]`); await settle(p);
        eq(await p.getAttribute(`#styles button[data-style="${id}"]`, 'aria-pressed'), 'true');
        eq(await p.evaluate(() => [S.crop.zoom, S.grid.width, S.shore.time]), [1.5, 135, '12:34']);
      });
    }
    await check('изменение ползунка снимает отметку стиля', async () => { await tab(p, 'pix'); await slide(p, 'r-pix-sharpen', 0.75); eq(await p.$$eval('#styles button[aria-pressed="true"]', b => b.length), 0); });
    await p.click('#styles button[data-style="gnet"]'); await setS(p, s => { s.crop.zoom = 1; s.grid.width = 108; s.shore.time = '03:11'; }, 'A');
    section('14а. Студийный вид: миниатюры стилей, карточки, гистограмма');
    await check('у каждого стиля — миниатюра на текущей картинке; сборка миниатюр не меняет ни настройки, ни кадр', async () => {
      await p.evaluate(() => { THUMB.key = ''; }); const s0 = await p.evaluate(() => snapState()); const h0 = await hash(p);
      await p.evaluate(() => renderThumbs()); await settle(p);
      const info = await p.$$eval('#styles button canvas', cs => cs.map(c => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; const set = new Set(); for (let i = 0; i < d.length; i += 16) set.add(d[i] << 16 | d[i + 1] << 8 | d[i + 2]); return [c.width, set.size]; }));
      ok(info.length >= 7 && info.every(([w, n]) => w > 50 && n > 3), JSON.stringify(info));
      const sig = await p.$$eval('#styles button canvas', cs => cs.map(c => c.toDataURL().length)); eq(new Set(sig).size, sig.length, 'миниатюры одинаковые');
      eq(await p.evaluate(() => snapState()), s0, 'настройки'); eq(await hash(p), h0, 'кадр');
    });
    await check('новая картинка пересобирает миниатюры', async () => {
      const k0 = await p.evaluate(() => THUMB.key);
      await setS(p, s => { s.crop.zoom = 1.3; }, 'A'); await p.waitForFunction(k => THUMB.key !== k && !THUMB.t, k0, { timeout: 8000 }); await settle(p);
      await setS(p, s => { s.crop.zoom = 1; }, 'A');
    });
    await check('на широком экране слева: стили, гистограмма и палитра; в заголовках карточек — значения', async () => {
      eq(await p.evaluate(() => $('#styles').parentElement.id), 'sideStyles');
      ok(await p.isVisible('#histCv')); const px = await p.evaluate(() => { const c = $('#histCv'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i]) n++; return n / (c.width * c.height); }); ok(px > 0.1, 'гистограмма пустая: ' + px);
      eq(await p.evaluate(() => $('#sidePal').children.length), await p.evaluate(() => $('#swatches').children.length));
      ok(await changes(p, () => p.click('#histTabs [data-ch="r"]'), 'g') === false); await p.click('#histTabs [data-ch="rgb"]');
      const hv = () => p.evaluate(() => [...document.querySelectorAll('.sec>h2')].filter(h => /^(Лампа|Палитра)$|Сетка/.test(h.dataset.t)).map(h => h.dataset.t + '=' + h.querySelector('.hval').textContent));
      const a = await hv(); ok(a.some(x => /Сетка.*=108×192/.test(x)) && a.some(x => /Палитра=\d+ цв\./.test(x)) && a.some(x => /Лампа=выкл/.test(x)), JSON.stringify(a));
      await setS(p, s => { s.light.on = true; }, 'C'); ok((await hv()).some(x => /Лампа=точка/.test(x))); await setS(p, s => { s.light.on = false; }, 'C');
    });
    await check('двусторонний ползунок заливается от нуля, обычный — от начала', async () => {
      await tab(p, 'src'); await slide(p, 'r-pre-contrast', -50);
      eq(await p.evaluate(() => { const st = $('#r-pre-contrast').style; return [st.getPropertyValue('--a'), st.getPropertyValue('--b'), st.getPropertyValue('--z')]; }), ['25.00%', '50.00%', '50.00%']);
      eq(await p.evaluate(() => { const st = $('#r-pre-saturation').style; return [st.getPropertyValue('--a'), st.getPropertyValue('--z')]; }), ['0.00%', '-10px']);
      await slide(p, 'r-pre-contrast', 0);
    });
    await check('подсказка после стиля: кнопка «Отменить» возвращает прежний вид', async () => {
      await p.waitForTimeout(500); const s0 = await p.evaluate(() => snapState());
      await p.click('#styles button[data-style="lamp"]'); await settle(p); ok(await p.isVisible('#toast .tact'), 'нет кнопки'); ok(!/Ctrl\+Z/.test(await p.textContent('#toast .tt')));
      await p.waitForTimeout(500); await p.click('#toast .tact'); await settle(p); eq(await p.evaluate(() => snapState()), s0);
    });
  }

  if (want('текст')) {
    section('15. Режим «Из текста» и Claude');
    await p.click('#tabText'); await settle(p, 200);
    await check('режим текста открывает вкладку «Источник» с описанием', async () => { ok(await p.isVisible('#sceneText') && await p.isVisible('#drawBtn')); });
    await check('пустое описание и пустая правка — подсказки без запроса', async () => { const n = await p.evaluate(() => window.__prompts.length); await p.fill('#sceneText', ' '); await p.click('#drawBtn'); ok(/хотя бы одним/.test(await p.textContent('#aiStatus'))); await p.fill('#refineText', ''); await p.click('#refineBtn'); ok(/Напишите правку/.test(await p.textContent('#aiStatus'))); eq(await p.evaluate(() => window.__prompts.length), n); await p.fill('#sceneText', 'Кухня, вечер, окно слева.'); });
    await check('промпт содержит сетку, формат, схему и просьбу растянуть фон', async () => { await p.evaluate(pl => window.__q.push({ text: pl }), plan); await p.click('#drawBtn'); await p.waitForFunction(() => /Готово/.test($('#aiStatus').textContent)); const pr = await p.evaluate(() => window.__prompts.at(-1)); const s = typeof pr === 'string' ? pr : pr[0].content; ok(s.includes('108×192') && s.includes('9:16') && s.includes('window-light') && s.includes('от края до края')); });
    await check('ответ в ```json и с пояснением вокруг тоже принимается', async () => { await p.evaluate(pl => window.__q.push({ text: 'Вот план:\n```json\n' + pl + '\n```\nУдачи!' }), plan); await p.click('#drawBtn'); await p.waitForFunction(() => /Готово/.test($('#aiStatus').textContent)); });
    await check('плохой ответ → один автоповтор с текстом ошибки → успех', async () => { await p.evaluate(pl => window.__q.push({ text: '{"layers":[{"elements":[{"type":"blob"}]}]}' }, { text: pl }), plan); const n = await p.evaluate(() => window.__prompts.length); await p.click('#drawBtn'); await p.waitForFunction(() => /Готово/.test($('#aiStatus').textContent)); const pr = await p.evaluate(() => window.__prompts.at(-1)); eq(await p.evaluate(() => window.__prompts.length), n + 2); ok(Array.isArray(pr) && /blob/.test(pr[2].content)); });
    await check('две ошибки подряд → понятное сообщение, JSON открыт для ручной правки', async () => { await p.evaluate(() => window.__q.push({ text: 'нет' }, { text: 'опять нет' })); await p.click('#drawBtn'); await p.waitForFunction(() => /дважды/.test($('#aiStatus').textContent)); ok(await p.evaluate(() => $('#jsonBox').open)); });
    for (const [code, re] of [['rate_limited', /Слишком много/], ['not_granted', /не разрешено/], ['refused', /не стал/], ['session_expired', /Сессия/], ['empty_completion', /пустой/], ['prompt_too_large', /слишком большие/], ['upstream_error', /Не удалось получить ответ/]]) {
      await check(`ошибка ${code} — человеческое сообщение`, async () => { await p.evaluate(c => window.__q.push({ error: c }), code); await p.click('#drawBtn'); await p.waitForFunction(r => new RegExp(r).test($('#aiStatus').textContent), re.source); ok(!await p.$eval('#drawBtn', e => e.disabled)); });
    }
    await check('«Стоп» прерывает запрос и возвращает кнопки', async () => { await p.evaluate(() => window.__q.push({ wait: true })); await p.click('#drawBtn'); await p.waitForTimeout(100); ok(await p.isVisible('#stopBtn')); await p.click('#stopBtn'); await p.waitForFunction(() => /Остановлено/.test($('#aiStatus').textContent)); ok(!await p.isVisible('#stopBtn') && !await p.$eval('#drawBtn', e => e.disabled)); });
    await check('«Доработать» отправляет текущий план и правку, поле очищается', async () => { await p.evaluate(pl => window.__q.push({ text: pl }), plan); await p.fill('#refineText', 'добавь гитару справа'); await p.keyboard.press('Enter'); await p.waitForFunction(() => /Правка применена/.test($('#aiStatus').textContent)); const pr = await p.evaluate(() => window.__prompts.at(-1)); ok(pr.includes('добавь гитару справа') && pr.includes('"layers"')); eq(await p.inputValue('#refineText'), ''); });
    await check('ручная правка JSON: ошибка с указанием места и успешная перерисовка', async () => { await p.evaluate(() => { $('#jsonBox').open = true; }); await p.fill('#planJson', '{"layers":[{"elements":[{"type":"rect","x":0,"y":0,"w":10,"h":10}]}]}'); await p.click('#redrawBtn'); ok(/elements\[0\]: нет color/.test(await p.textContent('#jsonStatus'))); await p.fill('#planJson', plan); await p.click('#redrawBtn'); ok(/Перерисовано/.test(await p.textContent('#jsonStatus'))); });
    await check('проверка плана ловит неизвестный тип, плохой цвет, мало точек, нет слоёв', async () => { const r = await p.evaluate(() => [parsePlan('{"layers":[{"elements":[{"type":"star"}]}]}').error, parsePlan('{"layers":[{"elements":[{"type":"rect","x":0,"y":0,"w":1,"h":1,"color":"red"}]}]}').error, parsePlan('{"layers":[{"elements":[{"type":"polygon","points":[[0,0]],"color":"#fff"}]}]}').error, parsePlan('{"a":1}').error]); ok(/star/.test(r[0]) && /HEX/.test(r[1]) && /3\+/.test(r[2]) && /layers/.test(r[3]), JSON.stringify(r)); });
    await check('план с координатами за рамкой рисуется без ошибок', async () => { const pl = JSON.parse(plan); pl.layers[0].elements.push({ type: 'rect', x: -40, y: -40, w: 30, h: 30, color: '#ff00ff' }); await p.fill('#planJson', JSON.stringify(pl)); await p.click('#redrawBtn'); await settle(p); ok(/Перерисовано/.test(await p.textContent('#jsonStatus'))); });
    await check('смена формата кадра при плане 9:16 объясняет растяжение', async () => { await p.click('#aspectSeg button[data-aspect="1:1"]'); await settle(p); ok(/растянут/.test(await p.textContent('#aiStatus'))); await p.click('#aspectSeg button[data-aspect="9:16"]'); await settle(p); });
    await p.evaluate(pl => { applyPlan(JSON.parse(pl), false); }, plan); await settle(p);
    await p.click('#tabImage'); await settle(p, 200);
  }

  if (want('ключ')) {
    section('16. Ключи ползунков и таймлайн');
    await tab(p, 'fx');
    await check('◆ создаёт два ключа, открывает редактор и дорожку', async () => { await p.click('.kbtn[data-kpath="fx.ca"]'); await settle(p); const tr = await p.evaluate(() => S.keys['fx.ca']); eq(tr.keys.length, 2); ok(await p.isVisible('.kedit[data-kfor="fx.ca"]')); eq(await p.$$eval('#tlGrid .lane[data-p]', l => l.length), 1); });
    await check('бегунок + ползунок ставит ключ на этом кадре', async () => { await p.evaluate(() => setPlayhead(7)); await slide(p, 'r-fx-ca', 6); const k = await p.evaluate(() => S.keys['fx.ca'].keys.map(k => [Math.round(k.t * 15), k.v])); ok(k.some(([f, v]) => f === 7 && v === 6), JSON.stringify(k)); });
    await check('значения между ключами плавные, на ключах точные', async () => { const v = await p.evaluate(() => Array.from({ length: 16 }, (_, i) => evalTrack('fx.ca', i, 16))); eq(v[7], 6); ok(v[0] <= v[3] && v[3] <= v[7], v.join(' ')); });
    await check('ключ тянется по дорожке', async () => { const kd = p.locator('#tlGrid .kd').nth(1), b = await kd.boundingBox(), lane = await p.locator('#tlGrid .lane[data-p="fx.ca"]').boundingBox(); await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await p.mouse.down(); await p.mouse.move(lane.x + lane.width * 0.2, b.y + b.height / 2, { steps: 5 }); await p.mouse.up(); await settle(p); ok(await p.evaluate(() => S.keys['fx.ca'].keys.some(k => Math.round(k.t * 15) === 3))); });
    await check('двойной щелчок по дорожке добавляет ключи, но не больше 5', async () => { const lane = await p.locator('#tlGrid .lane[data-p="fx.ca"]').boundingBox(); for (const f of [0.55, 0.7, 0.85, 0.93]) { await p.mouse.dblclick(lane.x + lane.width * f, lane.y + lane.height / 2); await p.waitForTimeout(80); } eq(await p.evaluate(() => S.keys['fx.ca'].keys.length), 5); ok(/максимум/.test(await p.textContent('#toast'))); });
    await check('редактор: кадр, значение, удаление (не меньше 2), переход', async () => {
      const ed = '.kedit[data-kfor="fx.ca"]';
      await p.fill(`${ed} input[data-kf="v"][data-ki="0"]`, '1.5'); await p.dispatchEvent(`${ed} input[data-kf="v"][data-ki="0"]`, 'change'); await settle(p);
      eq(await p.evaluate(() => S.keys['fx.ca'].keys[0].v), 1.5);
      for (let i = 0; i < 4; i++) { const btn = p.locator(`${ed} button[data-kact="del"]`).last(); if (await btn.isDisabled()) break; await btn.click(); await settle(p); }
      eq(await p.evaluate(() => S.keys['fx.ca'].keys.length), 2); ok(await p.locator(`${ed} button[data-kact="del"]`).first().isDisabled());
      for (const e of ['linear', 'step', 'smooth']) { await p.selectOption(`${ed} select[data-kf="ease"]`, e); await settle(p); eq(await p.evaluate(() => S.keys['fx.ca'].ease), e); }
    });
    await check('случайный режим: значения в диапазоне, цикл замкнут, ползунок заблокирован', async () => {
      await tab(p, 'light'); await p.check('#lightCb'); await settle(p);
      await p.click('.kbtn[data-kpath="light.x"]'); await settle(p);
      const ed = '.kedit[data-kfor="light.x"]';
      await p.click(`${ed} button[data-v="rand"]`); await settle(p);
      for (const [k, v] of [['min', 20], ['max', 80], ['every', 3]]) { await p.fill(`${ed} input[data-kf="${k}"]`, String(v)); await p.dispatchEvent(`${ed} input[data-kf="${k}"]`, 'change'); await settle(p); }
      await p.check(`${ed} input[data-kf="smooth"]`); await settle(p);
      const v = await p.evaluate(() => Array.from({ length: 17 }, (_, i) => evalTrack('light.x', i % 16, 16)));
      ok(v.every(x => x >= 0.2 - 1e-9 && x <= 0.8 + 1e-9), v.join(' ')); ok(new Set(v).size > 3, 'значения не меняются');
      ok(await p.$eval('#r-light-x', e => e.disabled), 'ползунок не заблокирован');
      const seed0 = await p.evaluate(() => S.keys['light.x'].seed); await p.click(`${ed} button[data-kact="reseed"]`); ok(seed0 !== await p.evaluate(() => S.keys['light.x'].seed));
    });
    await check('кадров и к/с на таймлайне ограничены 2…96 и 2…30', async () => { for (const [id, v, e] of [['tlFrames', 500, 96], ['tlFrames', 1, 2], ['tlFps', 99, 30], ['tlFrames', 16, 16], ['tlFps', 10, 10]]) { await p.fill('#' + id, String(v)); await p.dispatchEvent('#' + id, 'change'); await settle(p); eq(await p.evaluate(i => i === 'tlFrames' ? S.anim.frames : S.anim.fps, id), e, id); } });
    await check('клавиши , . Home End двигают бегунок', async () => { await p.locator('#info').click(); await p.keyboard.press('Home'); await p.keyboard.press('.'); await p.keyboard.press('.'); eq(await p.evaluate(() => TL.frame), 2); await p.keyboard.press(','); eq(await p.evaluate(() => TL.frame), 1); await p.keyboard.press('End'); eq(await p.evaluate(() => TL.frame), 15); await settle(p); });
    await check('щелчок по названию дорожки открывает нужную вкладку и ползунок', async () => { await tab(p, 'src'); await p.click('#tlGrid .tlname[data-p="fx.ca"]'); await p.waitForTimeout(300); eq(await p.evaluate(() => activeTab), 'fx'); ok(await p.isVisible('.kedit[data-kfor="fx.ca"]')); });
    await check('отмена убирает и возвращает дорожку', async () => { await p.waitForTimeout(500); await p.click('#tlGrid .tlx[data-p="light.x"]'); await settle(p); await p.waitForTimeout(500); ok(!await p.evaluate(() => !!S.keys['light.x'])); await p.click('#undoBtn'); await settle(p); ok(await p.evaluate(() => !!S.keys['light.x'])); });
    await check('загрузка пресета во время проигрывания сбрасывает закреплённую палитру', async () => { await p.click('#tlPlay'); await p.waitForTimeout(300); await p.evaluate(() => { anim.pal = [[1, 2, 3], [4, 5, 6]]; S.palette.method = 'night'; syncUI(); invalidate('C'); }); await p.waitForTimeout(300); const pal = await p.evaluate(() => anim.pal && anim.pal.length); await p.keyboard.press('Escape'); await settle(p); ok(pal !== 2, 'палитра не обновилась: ' + pal); await setS(p, s => { s.palette.method = 'gnet'; }, 'C'); });
    await check('проигрывание идёт по кадрам и останавливается, настройки не портятся', async () => { const fx0 = await p.evaluate(() => JSON.stringify(S.fx)); await p.click('#tlPlay'); await p.waitForTimeout(900); ok(await p.evaluate(() => anim.on)); await p.keyboard.press('Escape'); await settle(p); ok(!await p.evaluate(() => anim.on)); const fx1 = await p.evaluate(() => { const f = { ...S.fx }; return JSON.stringify(f); }); eq(JSON.parse(fx1).seed, JSON.parse(fx0).seed); });
    await check('палитра по первому кадру одна на все кадры', async () => { await setS(p, s => { s.palette.method = 'kmeans'; s.palette.colors = 16; s.anim.lockPal = true; }, 'C'); await p.evaluate(() => addTrack('pre.brightness')); const same = await p.evaluate(() => { const pal = lockedPal(); const ks = []; for (const i of [0, 7, 15]) computeAnimFrame(i, 16, pal, () => ks.push(JSON.stringify(G.pal))); restoreAfterFrames(); return new Set(ks).size; }); eq(same, 1); await p.evaluate(() => removeTrack('pre.brightness')); await settle(p); });
    await check('движение глитча: «нет» — кадры одинаковые, остальные три — меняются', async () => { await p.evaluate(() => { S.keys = {}; keysChanged(); }); await setS(p, s => { s.fx.shift = 0.5; s.fx.vhs = 0.4; s.fx.grain = 0; s.light.on = false; }, 'C'); const r = await p.evaluate(() => { const out = {}; for (const m of ['still', 'jitter', 'bursts', 'roll']) { S.anim.mode = m; const hs = new Set(); for (let i = 0; i < 6; i++) computeAnimFrame(i, 16, null, () => hs.add(gridCv.toDataURL().length + ':' + gridCv.getContext('2d').getImageData(0, 0, G.W, G.H).data.reduce((a, v, j) => j % 97 ? a : a + v, 0))); out[m] = hs.size; } S.anim.mode = 'bursts'; restoreAfterFrames(); return out; }); ok(r.still === 1 && r.jitter > 1 && r.roll > 1 && r.bursts > 1, JSON.stringify(r)); return JSON.stringify(r); });
    await p.evaluate(() => { S.keys = {}; keysChanged(); }); await setS(p, s => { s.fx.shift = 0; s.fx.vhs = 0; s.fx.ca = 0; s.light.on = false; s.palette.method = 'gnet'; s.palette.colors = 22; }, 'C');
  }

  if (want('живое') || want('частиц') || want('вариант')) {
    section('16а. Частицы, бегущие цвета, живой Shore, варианты');
    const frameHash = (i, n = 16) => p.evaluate(([i, n]) => { ANIM_CTX = { i, n, fps: 10 }; try { applyEffects(); } finally { ANIM_CTX = null; } let a = 2166136261; for (let k = 0; k < G.out.length; k += 3) a = Math.imul(a ^ G.out[k], 16777619); return a >>> 0; }, [i, n]);
    await tab(p, 'fx');
    await check('частицы: пять видов рисуются, кадры меняются, цикл замкнут', async () => {
      const res = [];
      for (const t of ['rain', 'snow', 'dust', 'steam', 'sparks']) {
        await p.click(`#partsSeg button[data-pt="${t}"]`); await settle(p);
        const off = await p.evaluate(() => { S.parts.on = false; applyEffects(); const h = G.out.slice(); S.parts.on = true; return Array.from(h.slice(0, 0)); });
        const a0 = await frameHash(0), a5 = await frameHash(5), aN = await frameHash(16);
        ok(a0 !== a5, t + ': кадры не меняются'); eq(aN, a0, t + ': кадр 16 не совпал с кадром 0'); res.push(t); void off;
      }
      return res.join(', ');
    });
    await check('частицы «в цветах палитры» не выходят из палитры', async () => { await setP(p, { parts: { on: true, type: 'snow', toPal: true, amount: 1 }, fx: { ca: 0, shift: 0, bands: 0, blocks: 0, sort: 0, vhs: 0, dead: 0, toPalette: false } }, 'E'); const pal = await palKeys(p); const cols = await gridColors(p); ok(cols.every(c => pal.includes(c)), 'есть цвета вне палитры'); });
    await check('источник частиц виден только для пара и искр и тянется мышью', async () => {
      await p.click('#partsSeg button[data-pt="snow"]'); await settle(p); ok(!await p.isVisible('#emitter'), 'виден для снега');
      await p.click('#partsSeg button[data-pt="steam"]'); await settle(p); ok(await p.isVisible('#emitter'), 'не виден для пара');
      const b = await p.locator('#emitter').boundingBox(), x0 = await p.evaluate(() => S.parts.ex);
      await p.mouse.move(b.x + 13, b.y + 13); await p.mouse.down(); await p.mouse.move(b.x - 60, b.y - 40, { steps: 4 }); await p.mouse.up(); await settle(p);
      ok(await p.evaluate(() => S.parts.ex) < x0); await tab(p, 'pix'); ok(!await p.isVisible('#emitter'), 'виден на другой вкладке'); await tab(p, 'fx');
    });
    await check('частицы выключены — их ползунки заблокированы', async () => { await p.uncheck('#partsCb'); await settle(p); eq(await p.evaluate(() => ['#r-parts-amount', '#partsColor', '#partsSeed'].map(s => $(s).disabled)), [true, true, true]); });
    await check('бегущие цвета: считаются цвета, кадры меняются, цикл замкнут, цвета из палитры', async () => {
      await p.check('#cycleCb'); await settle(p);
      ok(/в цикле \d+ цв/.test(await p.textContent('#cycleInfo')), await p.textContent('#cycleInfo'));
      const a0 = await frameHash(0), a3 = await frameHash(3), aN = await frameHash(16);
      ok(a0 !== a3, 'кадры не меняются'); eq(aN, a0, 'цикл не замкнут');
      const pal = await palKeys(p); ok((await gridColors(p)).every(c => pal.includes(c)), 'цвета вне палитры');
    });
    await check('бегущие цвета: режим «похожие на цвет», туда-обратно, несколько оборотов', async () => {
      await p.click('#cycleSeg button[data-cm="hue"]'); await settle(p); ok(!await p.$eval('#cycleColor', e => e.disabled)); ok(await p.$eval('#r-cycle-lo', e => e.disabled));
      await p.check('#cyclePP'); await slide(p, 'r-cycle-cycles', 3); eq(await frameHash(16), await frameHash(0), 'цикл не замкнут с туда-обратно');
      await p.click('#cycleSeg button[data-cm="band"]'); await p.uncheck('#cyclePP'); await slide(p, 'r-cycle-cycles', 1);
    });
    await check('бегущие цвета не работают с «Цвета оригинала» и честно об этом пишут', async () => { await setP(p, { palette: { method: 'original' } }, 'C'); ok(/оригинала/.test(await p.textContent('#cycleInfo'))); await setP(p, { palette: { method: 'gnet' }, cycle: { on: false } }, 'C'); });
    await tab(p, 'shore');
    await check('живой Shore: на неподвижной картинке интерфейс целиком, в анимации — печатается', async () => {
      const draw = (i) => p.evaluate(i => { const c = document.createElement('canvas'); c.width = 540; c.height = 960; const x = c.getContext('2d'); if (i != null) ANIM_CTX = { i, n: 16, fps: 10 }; try { drawShore(x, 540, 960, null); } finally { ANIM_CTX = null; } const d = x.getImageData(0, 0, 540, 960).data; let n = 0; for (let k = 3; k < d.length; k += 4) if (d[k]) n++; return n; }, i);
      const still = await draw(null), f0 = await draw(0), f15 = await draw(15);
      ok(f0 < still, `кадр 0 не пустее неподвижного (${f0} / ${still})`); ok(f15 >= still * 0.9, `к концу текст не допечатан (${f15} / ${still})`);
    });
    await check('бегущие секунды и всплывающее уведомление', async () => { eq(await p.evaluate(() => { const live = { on: true, ac: { i: 25, n: 40, fps: 10 }, L: S.shore.live }; return liveTime('03:11', live); }), '03:11:02'); await p.uncheck('#liveSecs'); eq(await p.evaluate(() => liveTime('03:11', { on: true, ac: { i: 25, n: 40, fps: 10 }, L: S.shore.live })), '03:11'); await p.check('#liveSecs'); });
    await check('аннотация «прицел»: рисуется, второй угол тянется', async () => {
      await p.evaluate(() => { S.shore.notes = [{ text: 'ОБЪЕКТ', kind: 'scan', x: 0.3, y: 0.4, tx: 0.6, ty: 0.6, size: 1, on: true }]; renderNotes(); invalidate('D'); }); await settle(p);
      const pt = await p.evaluate(() => { const h = shoreHits.find(x => x.type === 'note' && x.part === 'target'); const r = afterCv.getBoundingClientRect(); return { x: r.left + (h.x + h.w / 2) * r.width / afterCv.width, y: r.top + (h.y + h.h / 2) * r.height / afterCv.height }; });
      await p.mouse.move(pt.x, pt.y); await p.mouse.down(); await p.mouse.move(pt.x + 40, pt.y + 40, { steps: 4 }); await p.mouse.up(); await settle(p);
      const n = await p.evaluate(() => S.shore.notes[0]); ok(n.tx > 0.6 && n.ty > 0.6, JSON.stringify(n)); eq(await p.$eval('.noterow .n-kind', e => e.value), 'scan');
      await setS(p, s => { s.shore = JSON.parse(JSON.stringify(DEFAULTS.shore)); }, 'D'); await p.evaluate(() => renderNotes());
    });
    await check('«Варианты»: 10 плиток, первая — текущий лук, состояние после закрытия не меняется', async () => {
      const s0 = await p.evaluate(() => snapState());
      await p.locator('#info').click(); await p.keyboard.press('v'); await p.waitForFunction(() => !$('#varModal').hidden && !VAR.busy, null, { timeout: 30000 });
      eq(await p.$$eval('.vpick', x => x.length), 10); ok(/исходный/.test(await p.textContent('.vpick[data-v="0"] span')));
      await p.keyboard.press('Escape'); await settle(p); ok(await p.evaluate(() => $('#varModal').hidden)); eq(await p.evaluate(() => snapState()), s0, 'состояние изменилось без выбора');
    });
    await check('«Варианты»: щелчок применяет, Ctrl+Z возвращает, кадр, сетка и Shore не трогаются', async () => {
      await setS(p, s => { s.grid.width = 135; s.crop.zoom = 1.7; s.shore.time = '09:09'; }, 'A'); await p.waitForTimeout(500);
      const s0 = await p.evaluate(() => snapState());
      await p.click('#varBtn'); await p.waitForFunction(() => !VAR.busy, null, { timeout: 30000 });
      await p.click('.vpick[data-v="5"]'); await settle(p);
      const s1 = await p.evaluate(() => snapState()); ok(s1 !== s0, 'ничего не применилось');
      eq(await p.evaluate(() => [S.grid.width, S.crop.zoom, S.shore.time]), [135, 1.7, '09:09']);
      await p.waitForTimeout(500); await p.click('#undoBtn'); await settle(p); eq(await p.evaluate(() => snapState()), s0, 'отмена не вернула');
    });
    await check('«Варианты»: «Похожие» и «Ещё 9», мягкий режим', async () => {
      await p.click('#varBtn'); await p.waitForFunction(() => !VAR.busy, null, { timeout: 30000 });
      await p.click('.vnear[data-v="3"]'); await p.waitForFunction(() => !VAR.busy, null, { timeout: 30000 }); ok(/Похожие на вариант 4/.test(await p.textContent('#varTitle')));
      await p.click('#varMode button[data-vm="soft"]'); await p.click('#varMore'); await p.waitForFunction(() => !VAR.busy, null, { timeout: 30000 });
      eq(await p.$$eval('.vpick', x => x.length), 10); await p.click('#varClose'); await settle(p);
      await setS(p, s => { s.grid.width = 108; s.crop.zoom = 2.2; s.shore.time = '03:11'; }, 'A');
    });
    await check('GIF с частицами, бегущими цветами и живым Shore собирается, кадры разные', async () => {
      await setP(p, { parts: { on: true, type: 'rain' }, cycle: { on: true }, anim: { frames: 6, size: 'small' } }, 'E'); await saved(p);
      await p.click('#tbGif'); await p.waitForFunction(() => $('#busy').hidden && $('#tbGif').textContent === 'GIF', null, { timeout: 60000 }); await waitSaved(p);
      const f = (await saved(p))[0]; const gi = gifInfo(f.buf); eq(gi.frames, 6);
      await setP(p, { parts: { on: false }, cycle: { on: false }, anim: { frames: 16, size: 'half' } }, 'E');
      return `${gi.w}×${gi.h}, ${gi.frames} кадров`;
    });
  }

  if (want('элемент')) {
    section('16б. Анимированные элементы');
    const fh = (i, n = 16) => p.evaluate(([i, n]) => { ANIM_CTX = { i, n, fps: 10 }; try { applyEffects(); } finally { ANIM_CTX = null; } let a = 2166136261; for (let k = 0; k < G.out.length; k += 3) a = Math.imul(a ^ G.out[k], 16777619); return a >>> 0; }, [i, n]);
    const quiet = { fx: { ca: 0, shift: 0, bands: 0, blocks: 0, sort: 0, vhs: 0, dead: 0, grain: 0, toPalette: false }, parts: { on: false }, cycle: { on: false }, anim: { mode: 'still', frames: 16 } };
    await setP(p, quiet, 'C');
    await tab(p, 'fx');
    await check('галерея: 18 живых плиток в четырёх группах, крутятся только на вкладке «Эффекты»', async () => {
      eq(await p.$$eval('#elsGallery .elpick', x => x.length), 18); eq(await p.$$eval('#elsGallery .elcat', x => x.length), 4);
      const shot = () => p.evaluate(() => [...document.querySelectorAll('#elsGallery canvas')].map(c => c.toDataURL().length + ':' + c.toDataURL().slice(-40)).join('|'));
      const a = await shot(); await p.waitForTimeout(350); ok(a !== await shot(), 'плитки стоят');
      const blank = await p.evaluate(() => [...document.querySelectorAll('#elsGallery .elpick')].filter(b => { const d = b.querySelector('canvas').getContext('2d').getImageData(0, 0, 32, 32).data; for (let i = 0; i < d.length; i += 4) if (d[i] !== 11 || d[i + 1] !== 15 || d[i + 2] !== 17) return false; return true; }).map(b => b.dataset.el));
      // молния мигает — плитка может попасть в просвет; пустой считаем плитку, пустую на трёх снимках подряд
      let still = blank; for (let k = 0; k < 2 && still.length; k++) { await p.waitForTimeout(130); const now = await p.evaluate(() => [...document.querySelectorAll('#elsGallery .elpick')].filter(b => { const d = b.querySelector('canvas').getContext('2d').getImageData(0, 0, 32, 32).data; for (let i = 0; i < d.length; i += 4) if (d[i] !== 11 || d[i + 1] !== 15 || d[i + 2] !== 17) return false; return true; }).map(b => b.dataset.el)); still = still.filter(t => now.includes(t)); }
      eq(still, [], 'пустые плитки');
      await tab(p, 'pix'); ok(await p.evaluate(() => !elPrev.timer), 'превью крутятся на другой вкладке'); await tab(p, 'fx'); ok(await p.evaluate(() => !!elPrev.timer));
    });
    await check('каждый из 18 видов рисуется, движется и замыкает цикл (темп ×1 и ×3, отражение)', async () => {
      const bad = await p.evaluate(() => {
        const out = [], W = 108, H = 192, base = new Uint8ClampedArray(W * H * 4).fill(30);
        const run = (el, i, n) => { const px = base.slice(); drawElement(px, W, H, el, { i, n }); let a = 2166136261; for (let k = 0; k < px.length; k++) a = Math.imul(a ^ px[k], 16777619); return a >>> 0; };
        const empty = run({ type: 'twinkle', x: 5, y: 5, size: 2 }, 0, 16);
        for (const t of Object.keys(EL_TYPES)) {
          for (const sp of [1, 3]) {
            const el = { type: t, x: 0.5, y: 0.5, size: EL_TYPES[t].size, color: EL_TYPES[t].color, speed: sp, phase: 0.1, on: true, seed: 5 };
            const hs = Array.from({ length: 16 }, (_, i) => run(el, i, 16));
            if (hs.every(h => h === empty)) out.push(t + ': не рисуется');
            if (new Set(hs).size < 4) out.push(t + ' ×' + sp + ': мало разных кадров ' + new Set(hs).size);
            if (run(el, 16, 16) !== hs[0]) out.push(t + ' ×' + sp + ': цикл не замкнут');
          }
          const el = { type: t, x: 0.5, y: 0.5, size: EL_TYPES[t].size, color: EL_TYPES[t].color, speed: 1, phase: EL_TYPES[t].pose, seed: 5 };
          if (!['twinkle', 'flare', 'glow', 'ripple', 'circle', 'portal'].includes(t) && run(el, 0, 16) === run({ ...el, flip: true }, 0, 16)) out.push(t + ': отражение ничего не меняет');
        }
        return out;
      });
      eq(bad, []);
    });
    await check('элемент у края и огромный элемент не ломают кадр', async () => {
      const r = await p.evaluate(() => { const px = new Uint8ClampedArray(64 * 64 * 4); for (const t of Object.keys(EL_TYPES)) for (const [x, y] of [[0, 0], [1, 1], [0.99, 0.02]]) drawElement(px, 64, 64, { type: t, x, y, size: EL_TYPES[t].max, color: '#ffffff', speed: 2, phase: 0.5, flip: true }, { i: 3, n: 16 }); return px.length; });
      eq(r, 64 * 64 * 4);
    });
    await check('плитка добавляет элемент: строка в списке, рамка выбора на картинке, точка на вкладке', async () => {
      await setS(p, s => { s.els.list = []; }, 'E'); await p.evaluate(() => renderEls());
      const h0 = await hash(p);
      await p.click('.elpick[data-el="circle"]'); await settle(p);
      eq(await p.evaluate(() => [S.els.list.length, S.els.list[0].type, elSelI]), [1, 'circle', 0]);
      eq(await p.$$eval('#elsList .elrow', x => x.length), 1); ok(await p.isVisible('#elSel'), 'нет рамки выбора');
      ok((await hash(p)).g !== h0.g, 'кадр не изменился'); ok(await p.$('.ptabs button[data-tab="fx"] .dot'), 'нет точки на вкладке');
      ok(/«Магический круг»/.test(await p.textContent('#toast')));
      await tab(p, 'light'); ok(!await p.isVisible('#elSel'), 'рамка видна на другой вкладке'); await tab(p, 'fx');
    });
    await check('новый элемент на текущем кадре в «хорошей позе» (молния видна сразу)', async () => {
      await p.evaluate(() => setPlayhead(7)); await settle(p);
      const h0 = await hash(p); await p.click('.elpick[data-el="lightning"]'); await settle(p);
      ok((await hash(p)).g !== h0.g, 'молния не видна на текущем кадре');
      await p.evaluate(() => setPlayhead(0)); await settle(p);
    });
    await check('перетаскивание мышью двигает элемент, аннотации Shore не трогаются, двойной щелчок не создаёт аннотацию', async () => {
      const notes0 = await p.evaluate(() => JSON.stringify(S.shore.notes));
      const st = await p.evaluate(() => { const e = S.els.list[elSelI], r = afterCv.getBoundingClientRect(); return { x: r.left + e.x * r.width, y: r.top + e.y * r.height, ex: e.x, ey: e.y }; });
      await p.mouse.move(st.x, st.y); await p.mouse.down(); await p.mouse.move(st.x - 50, st.y + 70, { steps: 5 }); await p.mouse.up(); await settle(p);
      const e = await p.evaluate(() => S.els.list[elSelI]); ok(e.x < st.ex && e.y > st.ey, JSON.stringify([st.ex, st.ey, e.x, e.y]));
      const b = await p.locator('#elSel').boundingBox(); await p.mouse.dblclick(b.x + b.width / 2, b.y + b.height / 2); await settle(p);
      eq(await p.evaluate(() => JSON.stringify(S.shore.notes)), notes0); eq(await p.evaluate(() => activeTab), 'fx');
    });
    await check('стрелки двигают на 1 пиксель (Shift — на 5), Delete удаляет, Ctrl+Z возвращает', async () => {
      await p.focus('#elSel'); const g = () => p.evaluate(() => { const e = S.els.list[elSelI]; return [Math.round(e.x * G.W), Math.round(e.y * G.H)]; });
      const [x0, y0] = await g(); await p.keyboard.press('ArrowRight'); await p.keyboard.press('Shift+ArrowUp'); await settle(p);
      eq(await g(), [x0 + 1, y0 - 5]);
      await p.waitForTimeout(500); const n0 = await p.evaluate(() => S.els.list.length);
      await p.keyboard.press('Delete'); await settle(p); eq(await p.evaluate(() => S.els.list.length), n0 - 1);
      await p.waitForTimeout(500); await p.keyboard.press('Control+z'); await settle(p); eq(await p.evaluate(() => S.els.list.length), n0);
      eq(await p.$$eval('#elsList .elrow', x => x.length), n0, 'список не обновился после отмены');
    });
    await check('строка элемента: размер, сдвиг, темп, цвет, отражение, вид, копия, удаление, выключение', async () => {
      await setS(p, s => { s.els.list = [{ type: 'twinkle', x: 0.5, y: 0.4, size: 5, color: '#fff1a8', speed: 1, phase: 0.5, flip: false, on: true, seed: 3 }]; }, 'E'); await p.evaluate(() => { elSelI = 0; renderEls(); });
      const row = '#elsList .elrow[data-i="0"]';
      for (const [sel, v] of [['.e-size', '9'], ['.e-phase', '0.25']]) { const h0 = await hash(p); await p.fill(`${row} ${sel}`, v); await p.dispatchEvent(`${row} ${sel}`, 'input'); await settle(p); ok((await hash(p)).g !== h0.g, sel + ' не меняет кадр'); }
      await p.selectOption(`${row} .e-speed`, '3'); await settle(p);
      await p.$eval(`${row} .e-color`, e => { e.value = '#ff0000'; e.dispatchEvent(new Event('input', { bubbles: true })); }); await settle(p);
      eq(await p.evaluate(() => { const e = S.els.list[0]; return [e.size, e.phase, e.speed, e.color]; }), [9, 0.25, 3, '#ff0000']);
      ok((await gridColors(p)).some(c => (c >> 16) - ((c >> 8) & 255) > 120 && (c >> 16) - (c & 255) > 120), 'красного цвета нет в кадре');
      await p.click(`${row} .e-flip`); eq(await p.evaluate(() => S.els.list[0].flip), true); eq(await p.getAttribute(`${row} .e-flip`, 'aria-pressed'), 'true');
      await p.selectOption(`${row} .e-type`, 'flame'); await settle(p); eq(await p.evaluate(() => [S.els.list[0].type, S.els.list[0].color]), ['flame', '#ff0000']);
      eq(await p.$eval(`${row} .e-size`, e => [e.min, e.max]), ['2', '16']);
      await p.click(`${row} .e-dup`); await settle(p); eq(await p.evaluate(() => S.els.list.map(e => e.type)), ['flame', 'flame']); eq(await p.evaluate(() => elSelI), 1);
      const h1 = await hash(p); await p.uncheck('#elsList .elrow[data-i="1"] .e-on'); await settle(p); ok((await hash(p)).g !== h1.g, 'выключение не убрало элемент');
      await p.click('#elsList .elrow[data-i="1"] .e-del'); await settle(p); eq(await p.evaluate(() => S.els.list.length), 1);
    });
    await check('«Показывать элементы» выключает все, «Убрать все» очищает, не больше 24', async () => {
      const h0 = await hash(p); await p.uncheck('#elsCb'); await settle(p); ok((await hash(p)).g !== h0.g); ok(!await p.isVisible('#elSel')); await p.check('#elsCb'); await settle(p);
      await p.evaluate(() => { for (let i = 0; i < 30; i++) addEl('twinkle'); }); await settle(p);
      eq(await p.evaluate(() => S.els.list.length), 24); ok(/24/.test(await p.textContent('#toast')));
      await p.click('#elsClear'); await settle(p); eq(await p.evaluate(() => S.els.list.length), 0); ok(await p.$eval('#elsClear', e => e.disabled));
      ok(!await p.$('.ptabs button[data-tab="fx"] .dot'), 'точка на вкладке осталась');
    });
    await check('«в цветах палитры»: все пиксели из палитры, свечения тоже; без галочки — свои цвета', async () => {
      await setS(p, s => { s.els.list = ['circle', 'glow', 'flame', 'portal', 'lightning'].map((t, i) => ({ type: t, x: 0.2 + i * 0.15, y: 0.3 + i * 0.08, size: EL_TYPES[t].size, color: '#ff3df0', speed: 1, phase: EL_TYPES[t].pose, flip: false, on: true, seed: 2 })); s.els.toPal = true; }, 'E');
      const pal = await palKeys(p); const cols = await gridColors(p); ok(cols.every(c => pal.includes(c)), `вне палитры ${cols.filter(c => !pal.includes(c)).length} цв.`);
      await setS(p, s => { s.els.toPal = false; }, 'E'); ok((await gridColors(p)).some(c => !pal.includes(c)), 'без галочки цвета всё равно из палитры');
    });
    await check('на картинке с «Цвета оригинала» и в режиме ступеней элементы тоже рисуются', async () => {
      for (const m of ['original', 'levels']) { await setP(p, { palette: { method: m } }, 'C'); const a = await fh(0), b = await fh(4); ok(a !== b, m + ': кадры одинаковые'); }
      await setP(p, { palette: { method: 'gnet' } }, 'C');
    });
    await check('пресет хранит элементы; мусор в списке отсекается; старый пресет — без элементов', async () => {
      await tab(p, 'file'); await p.click('#presetMake'); const txt = await p.inputValue('#presetText'); const before = await p.evaluate(() => snapState());
      await setS(p, s => { s.els.list = []; }, 'E'); await p.click('#presetLoad'); await settle(p);
      eq(await p.evaluate(() => snapState()), before); eq(await p.evaluate(() => S.els.list.length), 5);
      const o = JSON.parse(txt); o.settings.els.list.push({ type: 'нет-такого' }, null, 5, { type: 'twinkle', x: 'a', size: 999, color: 'red', speed: -3 });
      await p.fill('#presetText', JSON.stringify(o)); await p.click('#presetLoad'); await settle(p);
      eq(await p.evaluate(() => { const e = S.els.list[5]; return [S.els.list.length, e.x, e.size, e.color, e.speed]; }), [6, 0.5, 16, '#fff1a8', 1]);
      await p.fill('#presetText', JSON.stringify({ settings: { tint: 0.2 } })); await p.click('#presetLoad'); await settle(p); eq(await p.evaluate(() => [S.els.on, S.els.list.length]), [true, 0]);
      await p.fill('#presetText', txt); await p.click('#presetLoad'); await settle(p); await tab(p, 'fx');
    });
    await check('анимация: кадры с одними элементами разные, цикл замкнут; GIF собирается', async () => {
      await setP(p, Object.assign({}, quiet, { shore: { on: false, notesOn: false } }), 'C');
      const a0 = await fh(0), a5 = await fh(5), aN = await fh(16); ok(a0 !== a5, 'кадры не меняются'); eq(aN, a0, 'цикл не замкнут');
      ok(!/ни элементы не включены/.test(await p.textContent('#animHint')), 'подсказка анимации не видит элементы');
      await setP(p, { anim: { frames: 6, size: 'small' } }, 'E'); await saved(p);
      await p.click('#tbGif'); await p.waitForFunction(() => $('#busy').hidden && $('#tbGif').textContent === 'GIF', null, { timeout: 60000 }); await waitSaved(p);
      const f = (await saved(p))[0]; const gi = gifInfo(f.buf); eq(gi.frames, 6);
      await setP(p, { anim: { frames: 16, size: 'half', mode: 'bursts' }, shore: { on: true, notesOn: true } }, 'E');
      return `${gi.w}×${gi.h}, ${gi.frames} кадров`;
    });
    await check('24 больших элемента на сетке 512 — кадр быстрее 250 мс', async () => {
      await setP(p, { grid: { width: 512, snap: false } }, 'A');
      const ms = await p.evaluate(() => { const t = Object.keys(EL_TYPES); S.els.list = Array.from({ length: 24 }, (_, i) => ({ type: t[i % t.length], x: (i % 6 + 0.5) / 6, y: (Math.floor(i / 6) + 0.5) / 4, size: EL_TYPES[t[i % t.length]].max, color: '#88ccff', speed: 2, phase: 0, on: true, seed: i + 1 })); const t0 = performance.now(); for (let i = 0; i < 4; i++) { ANIM_CTX = { i, n: 16, fps: 10 }; applyEffects(); } ANIM_CTX = null; return (performance.now() - t0) / 4; });
      await setS(p, s => { s.els.list = []; s.grid.width = 108; s.grid.snap = true; }, 'A'); await p.evaluate(() => renderEls());
      ok(ms < 250, ms.toFixed(0) + ' мс'); return ms.toFixed(0) + ' мс на кадр';
    });
    await check('на телефоне раздел элементов без горизонтальной прокрутки', async () => {
      await p.evaluate(() => { addEl('portal'); addEl('hearts'); }); await settle(p);
      await p.setViewportSize({ width: 390, height: 844 }); await p.waitForTimeout(300);
      const r = await p.evaluate(() => { const sec = document.querySelector('#secEls').getBoundingClientRect(); return { doc: document.documentElement.scrollWidth, wide: [...document.querySelectorAll('#secEls *')].filter(e => { const b = e.getBoundingClientRect(); return b.width && (b.right > sec.right + 1 || b.left < sec.left - 1); }).map(e => e.className || e.tagName).slice(0, 4) }; });
      await p.setViewportSize({ width: 1440, height: 900 }); await p.waitForTimeout(200);
      eq(r.doc, 390); eq(r.wide, []);
      await setS(p, s => { s.els.list = []; }, 'E'); await p.evaluate(() => renderEls());
    });
    await check('ошибок в консоли нет', async () => noErrors(p));
  }

  if (want('ярус')) {
    section('16в. Ярус S: кипение, ретро-железо, лампы, глитчи, CRT, пути, спрайты, «Поделиться»');
    const quiet = { fx: { ca: 0, shift: 0, bands: 0, blocks: 0, sort: 0, vhs: 0, dead: 0, grain: 0, toPalette: false, mirror: 'off', spiral: 0, png: 0, tear: 0, shake: 0 },
      parts: { on: false }, cycle: { on: false }, crt: { on: false }, retro: { mode: 'off' }, light: { on: false, flicker: 0, extra: [] },
      dither: { type: 'bayer4', strength: 0.6, boil: 0 }, palette: { method: 'gnet' }, anim: { mode: 'still', frames: 16 } };
    await setP(p, quiet, 'A');
    await p.evaluate(() => { S.els.list = []; renderEls(); renderLights(); });
    // хэш сетки кадра i из n: от палитры (стадия C) или только эффекты (E)
    const fr = (i, n = 16, from = 'C') => p.evaluate(([i, n, from]) => { ANIM_CTX = { i, n, fps: 10 }; try { if (from === 'C') quantize(); applyEffects(); } finally { ANIM_CTX = null; } let a = 2166136261; for (let k = 0; k < G.out.length; k += 3) a = Math.imul(a ^ G.out[k], 16777619); return a >>> 0; }, [i, n, from]);
    const frames = async (n, from, cnt = 4) => { const out = []; for (let i = 0; i < cnt; i++) out.push(await fr(i, n, from)); return out; };

    await check('кипение выключено — кадры дизеринга одинаковые', async () => { const h = await frames(16, 'C'); eq(new Set(h).size, 1); });
    for (const [mode, type] of [['shift', 'bayer4'], ['noise', 'bayer8'], ['wave', 'blue'], ['noise', 'fs'], ['shift', 'checker']]) {
      await check(`кипение «${mode}» на «${type}»: кадры разные, цикл замкнут`, async () => {
        await setP(p, { dither: { type, boil: 0.7, boilMode: mode, boilEvery: 1 } }, 'C');
        const h = await frames(16, 'C'); ok(new Set(h).size >= (type === 'checker' ? 2 : 3), 'разных кадров ' + new Set(h).size);
        eq(await fr(16, 16, 'C'), h[0], 'кадр 16 = кадр 0');
      });
    }
    await check('«кадров на смену» 2: кадры меняются парами', async () => {
      await setP(p, { dither: { type: 'bayer4', boil: 0.7, boilMode: 'shift', boilEvery: 2 } }, 'C');
      const h = await frames(16, 'C'); ok(h[0] === h[1] && h[2] === h[3] && h[1] !== h[2], h.join(' '));
    });
    await check('кипение: контролы и подсказка, видно «на картинке» при сдвиге бегунка', async () => {
      const r = await p.evaluate(() => [$('#boilSeg').querySelectorAll('button[aria-pressed="true"]').length, $('#r-dither-boilEvery').disabled, $('#boilHint').textContent.length > 20, needCPerFrame()]);
      eq(r, [1, false, true, true]);
      await setP(p, { dither: { type: 'none' } }, 'C'); ok(await p.evaluate(() => $('#r-dither-boil').disabled && !needCPerFrame()), 'без дизеринга кипение должно выключаться');
      await setP(p, { dither: { type: 'bayer4', strength: 0.6, boil: 0, boilEvery: 1 } }, 'C');
    });

    // ретро-железо: цвета из палитры машины и ограничения клетки
    const cells = (cw, ch, fat) => p.evaluate(([cw, ch, fat]) => {
      const W = G.W, H = G.H, d = gridCv.getContext('2d').getImageData(0, 0, W, H).data, key = (x, y) => { const o = (y * W + x) * 4; return (d[o] << 16) | (d[o + 1] << 8) | d[o + 2]; };
      let maxc = 0, fatBad = 0; const all = new Set();
      for (let cy = 0; cy < H; cy += ch) for (let cx = 0; cx < W; cx += cw) { const s = new Set(); for (let y = cy; y < Math.min(H, cy + ch); y++) for (let x = cx; x < Math.min(W, cx + cw); x++) { s.add(key(x, y)); all.add(key(x, y)); } maxc = Math.max(maxc, s.size); }
      if (fat) for (let y = 0; y < H; y++) for (let x = 0; x + 1 < W; x += 2) if (key(x, y) !== key(x + 1, y)) fatBad++;
      const pal = new Set(RETRO[S.retro.mode].pal.map(c => (c[0] << 16) | (c[1] << 8) | c[2]));
      return { maxc, fatBad, outside: [...all].filter(c => !pal.has(c)).length, colors: all.size };
    }, [cw, ch, fat]);
    for (const [mode, cw, ch, k, fat] of [['zx', 8, 8, 2], ['c64', 8, 8, 4, true], ['nes', 16, 16, 4], ['gb', 1e4, 1e4, 4], ['cga1', 1e4, 1e4, 4], ['cga0', 1e4, 1e4, 4]]) {
      await check(`ретро «${mode}»: только цвета машины, в клетке не больше ${k}${fat ? ', пиксели вдвое шире' : ''}`, async () => {
        await setP(p, { retro: { mode } }, 'C');
        const r = await cells(cw, ch, fat);
        eq(r.outside, 0, 'чужих цветов'); ok(r.maxc <= k, `в клетке ${r.maxc} цв.`); eq(r.fatBad, 0, 'широкие пиксели');
        return `${r.colors} цв. в кадре`;
      });
    }
    await check('ZX: цвета клетки одной яркости (чёрный общий)', async () => {
      await setP(p, { retro: { mode: 'zx' }, dither: { type: 'fs', strength: 0.8 } }, 'C');
      const bad = await p.evaluate(() => {
        const W = G.W, H = G.H, d = gridCv.getContext('2d').getImageData(0, 0, W, H).data, pal = RETRO.zx.pal.map(c => (c[0] << 16) | (c[1] << 8) | c[2]);
        let bad = 0;
        for (let cy = 0; cy < H; cy += 8) for (let cx = 0; cx < W; cx += 8) {
          const g = new Set();
          for (let y = cy; y < Math.min(H, cy + 8); y++) for (let x = cx; x < Math.min(W, cx + 8); x++) { const o = (y * W + x) * 4, i = pal.indexOf((d[o] << 16) | (d[o + 1] << 8) | d[o + 2]); if (i > 0) g.add(i >= 8 ? 'b' : 'n'); }
          if (g.size > 1) bad++;
        }
        return bad;
      });
      eq(bad, 0, 'клеток со смешанной яркостью');
    });
    await check('ретро: палитра выше заблокирована, подсказка и строка состояния говорят о машине', async () => {
      const r = await p.evaluate(() => [$('#palSel').disabled, $('#retroHint').textContent.includes('ZX'), $('#info').textContent.includes('ZX Spectrum')]);
      eq(r, [true, true, true]);
      await setP(p, { retro: { mode: 'off' }, dither: { type: 'bayer4', strength: 0.6 } }, 'C');
      ok(await p.evaluate(() => !$('#palSel').disabled), 'палитра снова доступна');
    });
    await check('ретро с «Цвета оригинала»: железо главнее, дизеринг доступен', async () => {
      await setP(p, { retro: { mode: 'gb' }, palette: { method: 'original' } }, 'C');
      const r = await p.evaluate(() => [G.trueColor, G.pal.length, $('#ditherSel').disabled]); eq(r, [false, 4, false]);
      await setP(p, { retro: { mode: 'off' }, palette: { method: 'gnet' } }, 'C');
    });

    // лампы
    await tab(p, 'light');
    await setP(p, { light: { on: true, type: 'point', power: 1.3, radius: 0.85, extra: [] } }, 'C');
    for (const t of ['cone', 'strip', 'window']) await check(`главная лампа «${t}» меняет свет`, async () => {
      ok(await changes(p, () => p.click(`#lightTypeSeg button[data-lt="${t}"]`)), 'картинка не изменилась');
      ok(await p.evaluate(() => !$('#r-light-angle').disabled), 'направление недоступно');
    });
    await check('у точки направление и ширина выключены', async () => { await p.click('#lightTypeSeg button[data-lt="point"]'); await settle(p); eq(await p.evaluate(() => [$('#r-light-angle').disabled, $('#r-light-spread').disabled]), [true, true]); });
    await check('«+ Лампа» добавляет лампу, кружок с номером на кадре, до трёх', async () => {
      ok(await changes(p, () => p.click('#lightAdd')), 'вторая лампа не светит');
      await p.click('#lightAdd'); await p.click('#lightAdd'); await settle(p);
      const r = await p.evaluate(() => [S.light.extra.length, $('#lightAdd').disabled, [...document.querySelectorAll('.lampx')].filter(e => !e.hidden).length, $('#lightsList').querySelectorAll('.elrow').length]);
      eq(r, [3, true, 3, 3]);
    });
    await check('кружок лампы тянется мышью', async () => {
      const b = await p.$eval('.lampx[data-i="0"]', e => { const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
      const x0 = await p.evaluate(() => S.light.extra[0].x);
      await p.mouse.move(b[0], b[1]); await p.mouse.down(); await p.mouse.move(b[0] - 60, b[1] + 30, { steps: 4 }); await p.mouse.up(); await settle(p);
      ok(await p.evaluate(x0 => S.light.extra[0].x < x0 - 0.05, x0), 'лампа не сдвинулась');
    });
    await check('ползунки и тип в строке лампы меняют свет; выключенная лампа не светит', async () => {
      ok(await changes(p, () => p.evaluate(() => { const r = $('#lightsList .l-power'); r.value = 2.6; r.dispatchEvent(new Event('input', { bubbles: true })); })), 'сила');
      ok(await changes(p, () => p.evaluate(() => { const s = $('#lightsList .l-type'); s.value = 'cone'; s.dispatchEvent(new Event('change', { bubbles: true })); })), 'тип');
      ok(await changes(p, () => p.evaluate(() => { const c = $('#lightsList .l-on'); c.checked = false; c.dispatchEvent(new Event('change', { bubbles: true })); })), 'выключение');
    });
    await check('мерцание: кадры разные, цикл замкнут', async () => {
      await setP(p, { light: { flicker: 0.9 } }, 'C');
      const h = await frames(16, 'C', 16); ok(new Set(h).size >= 2, 'кадры одинаковые'); eq(await fr(16, 16, 'C'), h[0]);
      await setP(p, { light: { flicker: 0 } }, 'C');
    });
    await check('лампы переживают пресет, отмену и смену стиля', async () => {
      const lx = () => p.evaluate(() => JSON.stringify(S.light.extra.map(l => Object.keys(l).sort().map(k => [k, l[k]]))));
      const before = await lx();
      await tab(p, 'file'); await p.click('#presetMake'); await p.evaluate(() => { S.light.extra = []; renderLights(); }); await p.click('#presetLoad'); await settle(p, 200); await tab(p, 'light');
      eq(await lx(), before, 'пресет');
      await p.click('#lightsList .l-del'); await settle(p, 500); eq(await p.evaluate(() => S.light.extra.length), 2);
      await p.click('#undoBtn'); await settle(p); eq(await p.evaluate(() => S.light.extra.length), 3, 'отмена');
      await p.click('#styles button[data-style]'); await settle(p); eq(await p.evaluate(() => S.light.extra.length), 3, 'стиль');
      await setP(p, quiet, 'A'); await p.evaluate(() => renderLights());
    });

    // глитчи
    await tab(p, 'fx');
    for (const [id, v] of [['r-fx-spiral', 0.6], ['r-fx-png', 0.7], ['r-fx-tear', 0.7], ['r-fx-shake', 0.8]]) await check(`«${id.slice(5)}» меняет картинку`, async () => {
      ok(await changes(p, () => slide(p, id, v)), 'без изменений'); await slide(p, id, 0);
    });
    for (const m of ['h', 'v', 'quad', 'kaleido']) await check(`зеркало «${m}»`, async () => {
      ok(await changes(p, () => p.click(`#mirrorSeg button[data-mir="${m}"]`)), 'без изменений');
      if (m === 'h') ok(await p.evaluate(() => { const W = G.W, d = G.out; for (let y = 0; y < G.H; y += 7) for (let x = 0; x < W / 2; x++) { const a = (y * W + x) * 4, b = (y * W + W - 1 - x) * 4; if (d[a] !== d[b] || d[a + 1] !== d[b + 1]) return false; } return true; }), 'не симметрично');
    });
    await check('дрожь кадра движется по кадрам и замыкает цикл, разрыв вспыхивает с глитчем', async () => {
      await p.click('#mirrorSeg button[data-mir="off"]'); await setP(p, { fx: { shake: 0.8 } }, 'E');
      const h = await frames(16, 'E', 8); ok(new Set(h).size >= 4, 'мало разных кадров'); eq(await fr(16, 16, 'E'), h[0]);
      eq(await p.evaluate(() => [fxActive(), $('#toPal').disabled]), [true, false]);
      await setP(p, { fx: { shake: 0 } }, 'E');
    });

    // CRT
    await tab(p, 'pix');
    await check('CRT меняет показ, но не сетку; маски разные', async () => {
      const a = await hash(p); await p.check('#crtCb'); await settle(p); const b = await hash(p);
      eq(b.g, a.g, 'сетка'); ok(a.a !== b.a, 'показ не изменился');
      const hs = [b.a]; for (const m of ['slot', 'shadow']) { await p.click(`#crtSeg button[data-crt="${m}"]`); await settle(p); hs.push((await hash(p)).a); }
      eq(new Set(hs).size, 3, 'маски одинаковые');
    });
    await check('CRT: полоса, мерцание и кабель меняются по кадрам GIF', async () => {
      await setP(p, { crt: { roll: 0.8, flicker: 0.8, cable: 0.6 } }, 'D');
      const r = await p.evaluate(() => { const cv = document.createElement('canvas'); cv.width = G.W * 3; cv.height = G.H * 3; const c = cv.getContext('2d'), out = [];
        for (const i of [0, 4, 8]) { ANIM_CTX = { i, n: 16, fps: 10 }; drawOut(c, { s: 3, ox: 0, oy: 0 }, cv.width, cv.height); ANIM_CTX = null; out.push(cv.toDataURL().slice(-60)); } return new Set(out).size; });
      ok(r === 3, 'кадров ' + r);
    });
    await check('PNG 1080 с CRT собирается', async () => {
      await tab(p, 'file'); await p.click('#exp1080'); await waitSaved(p); const f = (await saved(p))[0]; eq(pngSize(f.buf)[0], 1080); await tab(p, 'pix');
      await setP(p, { crt: { on: false, roll: 0, flicker: 0, cable: 0 } }, 'D');
    });

    // пути элементов
    await tab(p, 'fx');
    await check('путь: элемент летит по точкам, «туда-обратно» и «по кругу» замкнуты, «туда» возвращается', async () => {
      const r = await p.evaluate(() => {
        const out = [], W = 108, H = 192;
        for (const mode of ['pingpong', 'loop', 'once']) {
          const el = { type: 'glow', x: 0.2, y: 0.2, size: 6, color: '#ffcf6b', speed: 1, phase: 0, on: true, seed: 3, path: { pts: [{ x: 0.2, y: 0.2 }, { x: 0.8, y: 0.3 }, { x: 0.5, y: 0.8 }], mode, laps: 1 } };
          const pos = Array.from({ length: 17 }, (_, i) => elInstances(el, W, H, { i, n: 16 })[0]);
          const xs = new Set(pos.map(q => q.cx + ',' + q.cy)).size;
          out.push([mode, xs >= 8, pos[16].cx === pos[0].cx && pos[16].cy === pos[0].cy]);
        }
        return out;
      });
      eq(r, [['pingpong', true, true], ['loop', true, true], ['once', true, true]]);
    });
    await check('рой, окно видимости и размер в конце', async () => {
      const r = await p.evaluate(() => {
        const W = 108, H = 192, cnt = el => { const px = new Uint8ClampedArray(W * H * 4); drawElement(px, W, H, el, { i: 2, n: 16 }); let c = 0; for (let k = 0; k < px.length; k += 4) if (px[k]) c++; return c; };
        const base = { type: 'glow', x: 0.5, y: 0.5, size: 6, color: '#fff1a8', speed: 1, phase: 0.5, on: true, seed: 3, path: { pts: [{ x: 0.1, y: 0.5 }, { x: 0.9, y: 0.5 }], mode: 'loop', laps: 1 } };
        const one = cnt(base), five = cnt({ ...base, swarm: 5 }), hid = cnt({ ...base, vis: [0.5, 1] }), vis = cnt({ ...base, vis: [0, 0.5] });
        const R0 = elInstances({ ...base, size2: 14 }, W, H, { i: 0, n: 16 })[0].R, R8 = elInstances({ ...base, size2: 14 }, W, H, { i: 8, n: 16 })[0].R;
        return [five > one * 3 || [one, five], hid, vis > 0, R0, R8];
      });
      eq(r, [true, 0, true, 6, 14]);
    });
    await check('интерфейс пути: галочка, точки на кадре тянутся, «+ точка», перетаскивание элемента двигает путь', async () => {
      await p.evaluate(() => { S.els.list = []; renderEls(); }); await p.click('#elsGallery .elpick[data-el="glow"]'); await settle(p);
      await p.evaluate(() => { const d = $('#elsList .elx'); d.open = true; });
      await p.check('#elsList .e-path'); await settle(p);
      eq(await p.evaluate(() => [S.els.list[0].path.pts.length, [...document.querySelectorAll('.pathpt')].filter(e => !e.hidden).length, !$('#elPath').hidden]), [2, 2, true]);
      const b = await p.$eval('.pathpt:nth-of-type(2), .pathpt', () => { const e = [...document.querySelectorAll('.pathpt')][1], r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
      const q0 = await p.evaluate(() => ({ ...S.els.list[0].path.pts[1] }));
      await p.mouse.move(b[0], b[1]); await p.mouse.down(); await p.mouse.move(b[0] + 40, b[1] + 50, { steps: 4 }); await p.mouse.up(); await settle(p);
      ok(await p.evaluate(q0 => { const q = S.els.list[0].path.pts[1]; return q.y > q0.y + 0.02; }, q0), 'точка не сдвинулась');
      await p.click('#elsList .e-padd'); await settle(p); eq(await p.evaluate(() => S.els.list[0].path.pts.length), 3);
      const before = await p.evaluate(() => JSON.stringify(S.els.list[0].path.pts));
      await p.evaluate(() => { $('#elSel').focus(); }); await p.keyboard.press('ArrowRight'); await settle(p);
      ok(await p.evaluate(b => JSON.stringify(S.els.list[0].path.pts) !== b, before), 'стрелка не сдвинула путь');
      const h = await frames(16, 'E', 6); ok(new Set(h).size >= 5, 'элемент стоит');
    });
    await check('путь и окно сохраняются в пресете', async () => {
      await p.evaluate(() => { S.els.list[0].vis = [0.1, 0.8]; S.els.list[0].swarm = 3; S.els.list[0].size2 = 12; });
      const a = await p.evaluate(() => JSON.stringify(S.els.list));
      await tab(p, 'file'); await p.click('#presetMake'); await p.evaluate(() => { S.els.list = []; renderEls(); }); await p.click('#presetLoad'); await settle(p, 200); await tab(p, 'fx');
      eq(await p.evaluate(() => JSON.stringify(S.els.list)), a);
    });

    // свои спрайты
    await check('PNG-лист 4 кадра в ряд → спрайт-элемент, анимирован, пиксели 1:1, плитка в «Свои спрайты»', async () => {
      await p.evaluate(() => { S.els.list = []; renderEls(); });
      const r = await p.evaluate(async () => {
        const cv = document.createElement('canvas'); cv.width = 64; cv.height = 16; const c = cv.getContext('2d');
        ['#ff0000', '#00ff00', '#0000ff', '#ffff00'].forEach((col, i) => { c.fillStyle = col; c.fillRect(i * 16 + 4, 4, 8, 8); });
        const b = await new Promise(r => cv.toBlob(r)); await loadSpriteFile(new File([b], 'кубик.png', { type: 'image/png' }));
        const el = S.els.list[0], sp = SPRITES[el.sprite];
        const W = 108, H = 192, cols = [];
        for (let i = 0; i < 4; i++) { const px = new Uint8ClampedArray(W * H * 4); drawElement(px, W, H, el, { i: i * 4, n: 16 }); const cx = Math.round(el.x * W), cy = Math.round(el.y * H), o = (cy * W + cx) * 4; cols.push([px[o], px[o + 1], px[o + 2]].join()); let n = 0; for (let k = 0; k < px.length; k += 4) if (px[k] || px[k + 1] || px[k + 2]) n++; cols.push(n); }
        return { type: el.type, n: sp.n, fw: sp.fw, size: el.size, cols, tiles: document.querySelectorAll('#elsMine .elpick[data-sprite]').length };
      });
      eq([r.type, r.n, r.fw, r.size, r.tiles], ['sprite', 4, 16, 16, 1]);
      eq(r.cols, ['255,0,0', 64, '0,255,0', 64, '0,0,255', 64, '255,255,0', 64]);
    });
    await check('нарезка листа меняется в строке элемента', async () => {
      await p.evaluate(() => { const d = $('#elsList .elx'); d.open = true; });
      const opts = await p.$$eval('#elsList .e-slice option', o => o.map(x => x.value));
      ok(opts.includes('1x1') && opts.includes('4x1'), opts.join(' '));
      await p.selectOption('#elsList .e-slice', '1x1'); await settle(p);
      eq(await p.evaluate(() => { const sp = SPRITES[S.els.list[0].sprite]; return [sp.n, sp.fw, sp.fh]; }), [1, 64, 16]);
      await p.selectOption('#elsList .e-slice', '4x1'); await settle(p);
    });
    await check('GIF как спрайт: кадры GIF, прозрачность сохраняется', async () => {
      if (!HAVE.gifs) throw new Skip('нет тестовых GIF (Pillow)');
      await p.setInputFiles('#spriteFile', FIXP('trans.gif')); await p.waitForFunction(() => S.els.list.length >= 2); await settle(p);
      const r = await p.evaluate(() => { const el = S.els.list[S.els.list.length - 1], sp = SPRITES[el.sprite], f = spriteFrames(sp)[0]; let tr = 0; for (let k = 3; k < f.length; k += 4) if (f[k] < 128) tr++; return [sp.n, sp.fw, sp.fh, tr > 0]; });
      eq(r, [4, 80, 60, true]);
    });
    await check('спрайты переживают пресет (лист в data:URL), отмену и «в цветах палитры»', async () => {
      const a = await p.evaluate(() => JSON.stringify(S.els.list));
      await tab(p, 'file'); await p.click('#presetMake'); ok((await p.inputValue('#presetText')).includes('"sprites"'), 'в пресете нет спрайтов');
      await p.evaluate(() => { for (const k in SPRITES) delete SPRITES[k]; S.els.list = []; renderMine(); renderEls(); });
      await p.click('#presetLoad'); await p.waitForFunction(() => S.els.list.length >= 2); await settle(p, 200);
      eq(await p.evaluate(() => JSON.stringify(S.els.list)), a, 'список');
      eq(await p.evaluate(() => Object.keys(SPRITES).length), 2, 'спрайты');
      await tab(p, 'fx');
      ok(await changes(p, () => p.click('#elsPal')), 'в цветах палитры');
      await p.click('#elsPal'); await settle(p);
    });
    await check('ошибка в файле спрайта — понятное сообщение', async () => {
      await p.evaluate(async () => loadSpriteFile(new File([new Uint8Array([71, 73, 70, 56, 57, 97, 0, 0])], 'битый.gif', { type: 'image/gif' })));
      ok(/спрайт/.test(await p.textContent('#toast')), await p.textContent('#toast'));
      await p.evaluate(() => { S.els.list = []; renderEls(); }); await settle(p);
    });

    // «Поделиться»
    await tab(p, 'file');
    await check('«Поделиться»: окно после сборки, файл уходит в системное меню', async () => {
      await p.evaluate(() => { window.__forceShare = true; window.__shared = []; navigator.canShare = () => true; navigator.share = async d => { window.__shared.push(d.files[0].name + ':' + d.files[0].size); }; });
      await p.click('#exp1080'); await p.waitForFunction(() => !$('#shareModal').hidden);
      ok(/pixel3011_1080x/.test(await p.textContent('#shareTitle')), await p.textContent('#shareTitle'));
      await p.click('#shareGo'); await p.waitForFunction(() => window.__shared.length === 1);
      ok(await p.evaluate(() => $('#shareModal').hidden), 'окно не закрылось');
    });
    await check('«Поделиться» запрещено просмотрщиком — файл сохраняется обычным способом, дальше без окна', async () => {
      await p.evaluate(() => { navigator.share = async () => { throw new DOMException('policy', 'NotAllowedError'); }; });
      await p.click('#exp1080'); await p.waitForFunction(() => !$('#shareModal').hidden); await p.click('#shareGo'); await waitSaved(p);
      eq((await saved(p)).length, 1);
      await p.click('#exp1080'); await waitSaved(p); ok(await p.evaluate(() => $('#shareModal').hidden), 'окно снова открылось');
      await saved(p);
    });
    await check('«Сохранить» в окне и отмена меню', async () => {
      await p.evaluate(() => { shareBroken = false; navigator.share = async () => { throw new DOMException('x', 'AbortError'); }; });
      await p.click('#expGrid'); await p.waitForFunction(() => !$('#shareModal').hidden); await p.click('#shareGo'); await p.waitForTimeout(100);
      ok(await p.evaluate(() => !$('#shareModal').hidden), 'после отмены окно должно остаться');
      await p.click('#shareSave'); await waitSaved(p); eq((await saved(p)).length, 1);
      await p.evaluate(() => { window.__forceShare = false; });
    });
    await setP(p, quiet, 'A');
    await check('ошибок в консоли нет', async () => noErrors(p));
  }

  if (want('экспорт')) {
    section('17. Экспорт');
    for (const asp of ['9:16', '1:1']) {
      await check(`PNG 1080 и PNG сетки (${asp}): верные размеры`, async () => {
        await setP(p, { aspect: asp, grid: { width: 108, snap: true } }, 'A');
        await p.click('#tbPng'); await waitSaved(p); await tab(p, 'file'); await p.click('#expGrid'); await waitSaved(p, 2);
        const f = await saved(p); eq(f.map(x => pngSize(x.buf)), asp === '1:1' ? [[1080, 1080], [108, 108]] : [[1080, 1920], [108, 192]]);
      });
    }
    await check('без привязки: PNG 1080 с полями и честной подсказкой', async () => { await setS(p, s => { s.aspect = '1:1'; s.grid = { width: 100, snap: false }; }, 'A'); ok(/поля/.test(await p.textContent('#expHint'))); await p.click('#tbPng'); await waitSaved(p); eq(pngSize((await saved(p))[0].buf), [1080, 1080]); });
    await setS(p, s => { s.aspect = '9:16'; s.grid = { width: 108, snap: true }; s.fx.shift = 0.4; s.anim.frames = 8; }, 'A');
    await check('GIF: каждый размер, 8 кадров, зациклен, задержка по к/с', async () => {
      await tab(p, 'fx'); const sizes = await p.$$eval('#gifSize option', o => o.map(x => x.value));
      for (const sz of sizes) { await p.selectOption('#gifSize', sz); await p.click('#gifBtn'); await p.waitForFunction(() => $('#tbGif').textContent === 'GIF', null, { timeout: 60000 }); }
      const f = await saved(p); eq(f.length, sizes.length);
      const info = f.map(x => gifInfo(x.buf)); ok(info.every(i => i.frames === 8 && i.loop && i.delay === 10), JSON.stringify(info));
      return info.map(i => `${i.w}×${i.h}`).join(', ');
    });
    await check('GIF можно отменить', async () => { await setS(p, s => { s.anim.frames = 60; s.anim.size = 'full'; }, 'N'); await p.click('#gifBtn'); await p.waitForSelector('#busy:not([hidden])'); await p.click('#busyCancel'); await p.waitForFunction(() => $('#tbGif').textContent === 'GIF', null, { timeout: 60000 }); ok(/отменена/.test(await p.textContent('#toast'))); eq((await saved(p)).length, 0); });
    await setS(p, s => { s.anim.frames = 8; s.anim.loops = 2; }, 'N');
    for (const [fmt, codec, ext] of [['auto', 'h264', 'mp4'], ['webm', 'vp9', 'webm']]) {
      await check(`видео ${ext}: кодек, размер, кадры и длительность`, async () => {
        if (!HAVE_LIBS) throw new Skip('нет пакетов mp4-muxer / webm-muxer (npm install в папке tests)');
        await p.selectOption('#vidFmt', fmt); await p.selectOption('#vidSize', 'half'); await p.click('#vidBtn');
        await p.waitForFunction(() => $('#tbMp4').textContent === 'MP4', null, { timeout: 120000 });
        const f = (await saved(p))[0]; ok(f && f.name.endsWith('.' + ext), f ? f.name : 'файл не сохранён');
        const file = path.join(OUT, 'last.' + ext); fs.writeFileSync(file, f.buf);
        const pr = probe(file); if (!pr) return 'ffprobe нет — проверено только имя и размер';
        ok(pr.codec === codec && pr.frames === 16 && pr.w % 2 === 0 && pr.h % 2 === 0, JSON.stringify(pr));
        return `${pr.codec} ${pr.w}×${pr.h}, ${pr.frames} кадров, ${pr.dur.toFixed(1)} с`;
      });
    }
    await check('видео можно отменить', async () => { if (!HAVE_LIBS) throw new Skip('нет пакетов'); await setS(p, s => { s.anim.frames = 96; s.anim.loops = 20; s.anim.vsize = 'full'; s.anim.vformat = 'auto'; }, 'N'); await p.click('#vidBtn'); await p.waitForSelector('#busy:not([hidden])'); await p.keyboard.press('Escape'); await p.waitForFunction(() => $('#tbMp4').textContent === 'MP4', null, { timeout: 60000 }); ok(/отменена/.test(await p.textContent('#toast'))); eq((await saved(p)).length, 0); });
    await check('во время сборки настройки заблокированы окном с прогрессом', async () => { await setS(p, s => { s.anim.frames = 30; s.anim.size = 'full'; }, 'N'); await p.click('#tbGif'); await p.waitForSelector('#busy:not([hidden])'); const t = await p.textContent('#busyTitle'); const blocked = await p.evaluate(() => { const r = $('#tabText').getBoundingClientRect(); return document.elementFromPoint(r.left + 5, r.top + 5).closest('#busy') !== null; }); await p.keyboard.press('3'); const tabNow = await p.evaluate(() => activeTab); await p.click('#busyCancel'); await p.waitForFunction(() => $('#busy').hidden, null, { timeout: 60000 }); ok(/кадр/.test(t) && blocked, t); ok(tabNow !== 'light', 'клавиша сработала под окном'); await saved(p); await setS(p, s => { s.anim.frames = 8; }, 'N'); });
    await check('отказ в окне скачивания — сообщение, без ошибок', async () => { await p.evaluate(() => { window.__dl = 'declined'; toast(''); }); await p.click('#tbPng'); await p.waitForFunction(() => /отменено/.test($('#toast').textContent), null, { timeout: 5000 }); await p.evaluate(() => { window.__dl = 'ok'; }); });
    await setS(p, s => { s.anim.frames = 16; s.anim.loops = 3; s.fx.shift = 0; }, 'E');
    await check('открыто как обычный файл (без claude.ai): PNG, GIF и MP4 скачиваются обычным скачиванием', async () => {
      const r = await open(browser, { noRuntime: true }); const names = [];
      for (const [btn, re] of [['#tbPng', /\.png$/], ['#tbGif', /\.gif$/]].concat(HAVE_LIBS ? [['#tbMp4', /\.(mp4|webm)$/]] : [])) {
        const [d] = await Promise.all([r.waitForEvent('download', { timeout: 60000 }), r.click(btn)]);
        ok(re.test(d.suggestedFilename()), d.suggestedFilename()); names.push(d.suggestedFilename());
        await r.waitForFunction(() => !gifJob && !vidJob, null, { timeout: 60000 });
      }
      ok(await r.evaluate(() => $('#saveModal').hidden), 'открылось окно ручного сохранения'); await noErrors(r); await r.context().close();
      return names.join(', ');
    });
    const q = await open(browser, { noDownloads: true, noSample: true });
    await check('без скачивания в просмотрщике: картинка открывается в окне для ручного сохранения', async () => { await q.click('#tbPng'); await q.waitForSelector('#saveModal:not([hidden])'); ok(/^blob:/.test(await q.getAttribute('#saveImg', 'src'))); await q.keyboard.press('Escape'); ok(await q.evaluate(() => $('#saveModal').hidden)); });
    await check('без вызова Claude: понятное сообщение при «Нарисовать»', async () => { await q.click('#tabText'); await q.click('#drawBtn'); await q.waitForFunction(() => /нет вызова Claude|не разрешено|недоступен/.test($('#aiStatus').textContent)); });
    await check('страница без возможностей просмотрщика работает без ошибок', () => noErrors(q));
    await q.context().close();
  }

  if (want('раскладк')) {
    section('18. Раскладка на разных экранах');
    for (const [w, h] of [[1920, 1080], [1440, 900], [1366, 768], [1280, 720], [1024, 700], [800, 760], [720, 800], [640, 900], [400, 860]]) {
      await check(`${w}×${h}: картинка видна целиком при прокрутке настроек, нет сдвига вбок`, async () => {
        const r = await open(browser, { viewport: { width: w, height: h } });
        const out = [];
        for (const t of ['pix', 'light', 'fx']) {
          await tab(r, t);
          await r.evaluate(() => { $('#panel').scrollTop = 1e6; window.scrollTo(0, 1e6); }); await r.waitForTimeout(80);
          const v = await r.evaluate(() => { const a = $('#after').getBoundingClientRect(); return [Math.max(0, Math.min(a.bottom, innerHeight) - Math.max(a.top, 0)) / a.height, document.documentElement.scrollWidth - innerWidth, a.width]; });
          ok(v[0] > 0.99, `${t}: видно ${Math.round(v[0] * 100)}%`); ok(v[1] <= 0, 'горизонтальная прокрутка'); out.push(v[2]);
        }
        const k = await r.evaluate(() => $('#zoomFit').textContent);
        await noErrors(r); await r.context().close();
        return k;
      });
    }
    for (const dev of ['iPhone 13', 'Pixel 7']) {
      await check(`${dev} (плотный экран, предел холста как в iOS): студия рисует, фото 24 Мп из медиатеки открывается`, async () => {
        const r = await open(browser, { device: dev, iosCanvas: true });
        const info = await r.evaluate(() => [devicePixelRatio, afterCv.width * afterCv.height]);
        ok(info[1] <= 16777216, `холст показа ${info[1]} пикселей`);
        if (!HAVE.ffmpeg) throw new Skip('нет ffmpeg для фото 24 Мп');
        for (const [name, type] of [['IMG_0001.JPG', 'image/jpeg'], ['image', ''], ['IMG_0002.HEIC', 'image/heic']]) {
          await r.setInputFiles('#fileIn', { name, mimeType: type, buffer: fs.readFileSync(FIXP('photo24mp.jpg')) });
          await r.waitForFunction(n => $('#srcName').textContent.startsWith(n), name, { timeout: 15000 }); await settle(r);
          ok(/Картинка загружена/.test(await r.textContent('#toast')), name + ': ' + await r.textContent('#toast'));
        }
        ok(/5712×4284/.test(await r.textContent('#srcName')));
        await r.evaluate(() => { cmp.on = true; applyCmp(); zoomTo(48); renderDisplay(); }); await settle(r);
        eq(await r.evaluate(() => window.__bigCanvas), [], 'холсты сверх предела');
        await noErrors(r); await r.context().close();
        return `dpr ${info[0]}, холст ${(info[1] / 1e6).toFixed(1)} Мп`;
      });
    }
    for (const dev of ['iPhone SE', 'iPhone 14', 'Pixel 7']) {
      await check(`${dev}: приложение на весь экран — панели не наезжают, лист открывается вкладкой и ручкой, «Сохранить», чип кадров, два пальца`, async () => {
        const r = await open(browser, { device: dev });
        const geo = await r.evaluate(() => {
          const bx = s => { const b = document.querySelector(s).getBoundingClientRect(); return { s, l: b.left, r: b.right, t: b.top, b: b.bottom, w: b.width }; };
          const rows = [['#tgFile', '#tgView', '#tlChip', '#tgOut']].map(row => row.map(bx));
          const over = []; for (const row of rows) for (let i = 0; i + 1 < row.length; i++) if (row[i].r > row[i + 1].l + 0.5) over.push(row[i].s + '/' + row[i + 1].s);
          const nav = bx('.ptabs'), st = bx('#stage'), pn = bx('#panel');
          const icons = [...document.querySelectorAll('.app > .ptabs button')].map(b => { const i = b.querySelector('svg.ico'); return i ? Math.round(i.getBoundingClientRect().width) : 0; });
          return { icons, over, wide: document.documentElement.scrollWidth - innerWidth, navBottom: Math.round(innerHeight - nav.b), stageH: Math.round(st.b - st.t), sheet: document.body.dataset.sheet, inView: rows.flat().every(b => b.l >= 0 && b.r <= innerWidth), panelTop: Math.round(pn.t) };
        });
        eq(geo.icons, [22, 22, 22, 22, 22, 22], 'иконки вкладок'); eq(geo.over, [], 'наезжают'); ok(geo.wide <= 0, 'прокрутка вбок'); ok(geo.inView, 'кнопки за краем'); eq(geo.navBottom, 0, 'навигация не у низа'); eq(geo.sheet, 'peek');
        ok(geo.stageH > 250, 'холст ' + geo.stageH);
        const sheetH = () => r.evaluate(() => Math.round($('#panel').getBoundingClientRect().height));
        const h0 = await sheetH();
        await r.tap('.ptabs [data-tab="pix"]'); await r.waitForTimeout(500);
        eq(await r.evaluate(() => [document.body.dataset.sheet, activeTab]), ['half', 'pix']); const h1 = await sheetH(); ok(h1 > h0 + 100, `лист ${h0}→${h1}`);
        ok(await r.evaluate(() => { const a = $('#after').getBoundingClientRect(), s = $('#stage').getBoundingClientRect(); return a.top >= s.top - 1 && a.bottom <= s.bottom + 1 && a.height > 100; }), 'картинка не помещается над листом');
        const closed = await r.evaluate(() => [...document.querySelectorAll('.tabpane[data-tab="pix"] > .sec')].findIndex(x => !x.classList.contains('open') && x.offsetParent));
        ok(closed > 0, 'все разделы открыты — гармошки нет');
        await r.tap(`.tabpane[data-tab="pix"] > .sec:nth-of-type(${closed + 1}) > h2`); await r.waitForTimeout(200);
        ok(await r.evaluate(i => document.querySelectorAll('.tabpane[data-tab="pix"] > .sec')[i].classList.contains('open'), closed), 'раздел не раскрылся');
        eq(await r.evaluate(() => [$('#styles').parentElement.id, !!document.querySelector('.app > .ptabs')]), ['varStyles', true], 'стили в «Вариантах», вкладки внизу');
        await r.tap('.ptabs [data-tab="pix"]'); await r.waitForTimeout(450); eq(await r.evaluate(() => document.body.dataset.sheet), 'peek', 'повторное нажатие сворачивает');
        const g = await r.locator('#sheetGrab').boundingBox();
        await r.mouse.move(g.x + g.width / 2, g.y + 10); await r.mouse.down(); await r.mouse.move(g.x + g.width / 2, g.y - 600, { steps: 10 }); await r.mouse.up(); await r.waitForTimeout(450);
        eq(await r.evaluate(() => document.body.dataset.sheet), 'full', 'ручка');
        ok(await r.evaluate(() => $('#stage').getBoundingClientRect().height >= 170), 'в полном листе холст исчез');
        await r.evaluate(() => setSheet('peek')); await r.waitForTimeout(400);
        await r.tap('#tlChip'); await r.waitForTimeout(150); ok(await r.isVisible('#tlFrames'), 'таймлайн не раскрылся'); await r.tap('#tlChip');
        await r.tap('#tbSave'); await r.waitForTimeout(250); eq(await r.$$eval('#expModal [data-go]', b => b.map(x => x.dataset.go)), ['tbPng', 'tbGif', 'tbMp4', 'expGrid']);
        await r.tap('#expModal [data-go="tbPng"]'); await waitSaved(r); const f = (await saved(r))[0]; eq(pngSize(f.buf)[0], 1080); ok(await r.evaluate(() => $('#expModal').hidden));
        const k = await r.evaluate(async () => {
          const s = $('#stage').getBoundingClientRect(), cx = s.left + s.width / 2, cy = s.top + s.height / 2, ev = (t, id, x) => stageEl.dispatchEvent(new PointerEvent(t, { pointerId: id, pointerType: 'touch', isPrimary: id === 11, clientX: x, clientY: cy, bubbles: true, cancelable: true }));
          ev('pointerdown', 11, cx - 30); ev('pointerdown', 12, cx + 30);
          for (let d = 30; d <= 150; d += 20) { ev('pointermove', 11, cx - d); ev('pointermove', 12, cx + d); }
          ev('pointerup', 11, cx - 150); ev('pointerup', 12, cx + 150);
          await new Promise(res => setTimeout(res, 100)); return [view.fit, view.k];
        });
        eq(k[0], false, 'два пальца не увеличили'); ok(k[1] >= 4, 'масштаб ' + k[1]);
        await noErrors(r); await r.context().close();
        return `холст ${geo.stageH} px, лист ${h0}→${h1}`;
      });
    }
    await check('при открытой справке горячие клавиши не трогают студию', async () => { await p.locator('#info').click(); const before = await p.evaluate(() => [activeTab, S.light.on, S.shore.on]); await p.keyboard.press('?'); for (const k of ['3', 'l', 'h', 'p']) await p.keyboard.press(k); const after = await p.evaluate(() => [activeTab, S.light.on, S.shore.on, anim.on]); await p.keyboard.press('Escape'); eq(after, [...before, false]); });
    await check('справка по клавишам открывается «?» и закрывается Esc', async () => { await p.locator('#info').click(); await p.keyboard.press('?'); ok(await p.isVisible('#helpModal')); await p.keyboard.press('Escape'); ok(!await p.isVisible('#helpModal')); });
  }

  if (want('персонаж')) {
    section('18а. Персонаж для игры: вырезание, пиксели, анимации, монетка, файлы, перенос в студию');
    const r = await open(browser, { viewport: { width: 1366, height: 860 } });
    // синтетический «лист персонажа»: серый студийный фон с виньеткой и шумом, две фигуры и тени на полу
    const loadSheet = () => r.evaluate(() => {
      const c = document.createElement('canvas'); c.width = 900; c.height = 600; const x = c.getContext('2d');
      const g = x.createRadialGradient(450, 300, 50, 450, 300, 560); g.addColorStop(0, '#dcdcd8'); g.addColorStop(1, '#b4b4b0'); x.fillStyle = g; x.fillRect(0, 0, 900, 600);
      const fig = (cx, body) => {
        x.fillStyle = 'rgba(0,0,0,.18)'; x.beginPath(); x.ellipse(cx + 20, 548, 90, 14, 0, 0, 7); x.fill();
        x.fillStyle = '#2f8a2a'; x.beginPath(); x.arc(cx, 130, 48, 0, 7); x.fill();
        x.fillStyle = '#111'; x.fillRect(cx - 22, 118, 12, 12); x.fillRect(cx + 10, 118, 12, 12);
        x.fillStyle = body; x.fillRect(cx - 62, 178, 124, 170);
        x.fillStyle = '#e8c9a8'; x.fillRect(cx - 80, 200, 18, 120); x.fillRect(cx + 62, 200, 18, 120);
        x.fillStyle = '#16161a'; x.fillRect(cx - 52, 348, 44, 170); x.fillRect(cx + 8, 348, 44, 170);
        x.fillStyle = '#8f8a80'; x.fillRect(cx - 58, 518, 54, 26); x.fillRect(cx + 4, 518, 54, 26);
      };
      fig(260, '#1f8fa6'); fig(640, '#b0283c');
      const id = x.getImageData(0, 0, 900, 600); let s = 7; for (let i = 0; i < id.data.length; i += 4) { s = (s * 1103515245 + 12345) & 0x7fffffff; const n = (s / 0x7fffffff - 0.5) * 10; id.data[i] += n; id.data[i + 1] += n; id.data[i + 2] += n; } x.putImageData(id, 0, 0);
      chOpen(); chLoad(c, 'Тест-лист.png');
    }).then(() => r.waitForFunction(() => CH.set && !$('#charWs').classList.contains('busy'), null, { timeout: 20000 }));
    const hasCol = (sel, rgb, tol = 45) => r.evaluate(([sel, rgb, tol]) => { const fr = eval(sel); for (let i = 0; i < fr.d.length; i += 4) if (fr.d[i + 3] && Math.abs(fr.d[i] - rgb[0]) + Math.abs(fr.d[i + 1] - rgb[1]) + Math.abs(fr.d[i + 2] - rgb[2]) < tol) return true; return false; }, [sel, rgb, tol]);
    await check('вкладка «Персонаж» открывает отдельный экран; до картинки — приглашение загрузить', async () => {
      await r.click('#tabChar'); ok(await r.isVisible('#charWs'), 'экран не открылся'); ok(await r.isVisible('#cwsEmpty')); ok(!await r.isVisible('#cwsCv'));
      await r.keyboard.press('Escape'); ok(!await r.isVisible('#charWs'), 'Esc не закрыл');
    });
    await check('лист из двух фигур: обе найдены, фон и тень на полу убраны, высота 64', async () => {
      await loadSheet();
      const s = await r.evaluate(() => ({ n: CH.cut.figs.length, sizes: CH.spr.map(s => [s.w, s.h]), views: document.querySelectorAll('#cwsViews button').length, pal: CH.pal.length }));
      eq(s.n, 2, 'фигур'); eq(s.views, 2, 'плиток видов');
      ok(s.sizes.every(([w, h]) => h >= 62 && h <= 68 && w <= 32), 'размеры спрайтов ' + JSON.stringify(s.sizes));   // фон или тень раздули бы ширину
      ok(await hasCol('CH.spr[0]', [31, 143, 166], 80) && await hasCol('CH.spr[1]', [176, 40, 60], 80) && !await hasCol('CH.spr[0]', [176, 40, 60], 80), 'цвета туловищ перепутаны или потеряны');   // насыщенность ×1.25 сдвигает цвет
      ok(!await hasCol('CH.spr[0]', [200, 200, 196], 24), 'в спрайте остался фон');
      return JSON.stringify(s.sizes);
    });
    await check('высота 32 и 128, контур и цвета пересчитывают спрайт', async () => {
      for (const h of [32, 128]) { await r.click(`#cwsHeight [data-v="${h}"]`); await r.waitForFunction(h => CH.spr[0] && Math.abs(CH.spr[0].h - h) <= 4 && !$('#charWs').classList.contains('busy'), h, { timeout: 15000 }); }
      await r.click('#cwsHeight [data-v="64"]'); await r.waitForFunction(() => Math.abs(CH.spr[0].h - 65) <= 4 && !$('#charWs').classList.contains('busy'));
      const a = await r.evaluate(() => CH.spr[0].w);
      await r.click('#cwsOutline [data-v="none"]'); await r.waitForFunction(w => CH.spr[0].w === w - 2 && !$('#charWs').classList.contains('busy'), a, { timeout: 15000 });
      await r.click('#cwsOutline [data-v="shade"]'); await r.waitForFunction(w => CH.spr[0].w === w, a, { timeout: 15000 });
    });
    await check('скелет по силуэту: голова, две руки, две ноги; в шаге ступня отрывается от земли', async () => {
      const g = await r.evaluate(() => { const s = CH.spr[CH.fig], rig = chRig(s); return { head: !!rig.head, arms: [!!rig.armL, !!rig.armR], legs: rig.legs.length, neck: +(rig.neck / s.h).toFixed(2), hip: +(rig.hipY / s.h).toFixed(2) }; });
      eq([g.head, g.arms, g.legs], [true, [true, true], 2], 'части'); ok(g.neck > 0.15 && g.neck < 0.4 && g.hip > 0.5 && g.hip < 0.8, JSON.stringify(g));
      const st = await r.evaluate(() => { const s = chBuildSet('walk'), low = (f, right) => { for (let y = s.FH - 1; y >= 0; y--) for (let x = right ? s.FW >> 1 : 0; x < (right ? s.FW : s.FW >> 1); x++) if (f.d[(y * s.FW + x) * 4 + 3] > 200) return y; return -1; }; return [low(s.frames[2], 0), low(s.frames[2], 1), low(s.frames[0], 0)]; });
      ok(st[0] < st[1] - 2 && st[2] >= st[1] - 1, 'левая ступня не поднялась: ' + st);
      return `шея ${g.neck}, бёдра ${g.hip}`;
    });
    await check('12 анимаций героя: число кадров, один размер кадра, кадры не пустые', async () => {
      const a = await r.evaluate(() => CH_ANIMS.hero.map(([n]) => { const s = chBuildSet(n); return [n, s.frames.length, s.FW + 'x' + s.FH, s.frames.every(f => f.d.some((v, i) => i % 4 === 3 && v))]; }));
      eq(a.map(x => x[0]), ['idle', 'walk', 'jump', 'hit', 'death', 'levelup', 'attack', 'cast', 'heal', 'shield', 'freeze', 'stun']);
      eq(a.map(x => x[1]), [8, 8, 12, 7, 18, 16, 11, 14, 14, 12, 16, 12], 'кадров'); ok(new Set(a.map(x => x[2])).size === 1, 'разный размер кадра');
      ok(a.filter(x => x[0] !== 'death').every(x => x[3]), 'пустые кадры');
      eq(await r.evaluate(() => [document.querySelectorAll('#cwsAnims button').length, document.querySelectorAll('#cwsAnims .cws-sep').length]), [12, 1], 'кнопки анимаций');
      ok(await r.evaluate(() => { const s = chBuildSet('jump'), top = f => { for (let y = 0; y < s.FH; y++) for (let x = 0; x < s.FW; x++) if (f.d[(y * s.FW + x) * 4 + 3] > 200) return y; }; return top(s.frames[5]) < top(s.frames[0]) - 15; }), 'прыжок не поднимает');
      return a.map(x => x[0] + ' ' + x[1]).join(', ');
    });
    await check('эффекты: ореол левелапа, дуга атаки, шар заклинания, зелёное лечение, щит, лёд, звёзды, тело ложится и растворяется', async () => {
      const F = [255, 216, 74];
      ok(await hasCol("chBuildSet('levelup').frames[8]", F, 30), 'левелап без ореола');
      ok(await hasCol("chBuildSet('hit').frames[0]", [255, 255, 255], 3), 'урон без белой вспышки');
      ok(await r.evaluate(F => { const s = chBuildSet('attack'), f = s.frames[3]; let n = 0; for (let y = 0; y < s.FH; y++) for (let x = Math.round(s.FW * 0.62); x < s.FW; x++) { const i = (y * s.FW + x) * 4; if (f.d[i + 3] && Math.abs(f.d[i] - F[0]) + Math.abs(f.d[i + 1] - F[1]) + Math.abs(f.d[i + 2] - F[2]) < 40) n++; } return n > 6; }, F), 'нет дуги удара справа');
      ok(await hasCol("chBuildSet('cast').frames[7]", F, 30), 'нет шара');
      ok(await hasCol("chBuildSet('heal').frames[6]", [96, 226, 120], 40), 'лечение не зелёное');
      ok(await r.evaluate(F => { const s = chBuildSet('shield'), f = s.frames[6]; for (let y = 0; y < s.FH; y++) for (let x = 0; x < s.FW * 0.25; x++) { const i = (y * s.FW + x) * 4; if (f.d[i + 3] > 150 && Math.abs(f.d[i] - F[0]) + Math.abs(f.d[i + 1] - F[1]) + Math.abs(f.d[i + 2] - F[2]) < 40) return true; } return false; }, F), 'щит не охватывает тело');
      ok(await hasCol("chBuildSet('freeze').frames[9]", [170, 225, 255], 40), 'нет льда');
      ok(await hasCol("chBuildSet('stun').frames[0]", [255, 214, 64], 20), 'нет звёзд');
      const d = await r.evaluate(() => { const s = chBuildSet('death'), bb = f => { let x0 = 1e9, x1 = -1, y0 = 1e9, y1 = -1, n = 0; for (let y = 0; y < s.FH; y++) for (let x = 0; x < s.FW; x++) if (f.d[(y * s.FW + x) * 4 + 3] > 200) { n++; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } return { w: x1 - x0, h: y1 - y0, n }; }; return [bb(s.frames[0]), bb(s.frames[12]), bb(s.frames[17])]; });
      ok(d[1].w > d[1].h * 1.5, 'тело не легло ' + JSON.stringify(d[1])); ok(d[2].n < d[0].n * 0.05, 'не растворилось');
    });
    await check('монетка: вращение сжимает диск до ребра, левелап меняет металл, вид сзади', async () => {
      await r.click('#cwsKind [data-kind="coin"]'); await r.waitForFunction(() => CH.kind === 'coin' && CH.coinSpr && CH.set && !$('#charWs').classList.contains('busy'), null, { timeout: 15000 });
      const w = await r.evaluate(() => { const s = chBuildSet('spin'), wd = f => { let a = 1e9, b = -1; for (let y = 0; y < s.FH; y++) for (let x = 0; x < s.FW; x++) if (f.d[(y * s.FW + x) * 4 + 3] > 200) { a = Math.min(a, x); b = Math.max(b, x); } return b - a + 1; }; return { n: s.frames.length, w: s.frames.map(wd), D: CH.o.coin }; });
      eq(w.n, 8); ok(Math.abs(w.w[0] - w.D) <= 1, 'лицо ' + w.w[0]); ok(w.w[2] <= w.D / 6, 'ребро ' + w.w[2]); ok(w.w[1] < w.w[0] && w.w[1] > w.w[2], 'промежуточный кадр');
      eq(await r.evaluate(() => CH_ANIMS.coin.map(([n]) => chBuildSet(n).frames.length)), [12, 8, 12, 12, 18], 'кадров у анимаций монетки');
      ok(await hasCol("chBuildSet('levelup').frames[17]", [51, 184, 210], 20), 'золото не стало кристаллом');
      await r.selectOption('#cwsBackSel', '1'); await r.waitForFunction(() => CH.coinSpr && CH.coinSpr.back && !$('#charWs').classList.contains('busy'), null, { timeout: 15000 });
      await r.click('#cwsMetal [data-v="bronze"]'); await r.waitForTimeout(80);
      ok(await hasCol('CH.set.frames[0]', [168, 98, 47], 20), 'металл не сменился');
      return 'ширина по кадрам ' + w.w.join(' ');
    });
    await check('сохранение: спрайт-лист всех анимаций ×2 и JSON (frames + frameTags + pivot)', async () => {
      await r.click('#cwsWhat [data-v="all"]'); await r.click('#cwsScale [data-v="2"]');
      const g = await r.evaluate(() => ({ FW: CH.set.FW, FH: CH.set.FH }));
      await r.click('#cwsPng'); await waitSaved(r); await r.click('#cwsJson'); await waitSaved(r, 2);
      const f = await saved(r); eq(pngSize(f[0].buf), [18 * g.FW * 2, 5 * g.FH * 2], 'размер листа');
      const j = JSON.parse(f[1].buf.toString()); eq(j.meta.frameTags.map(t => t.name), ['appear', 'spin', 'shine', 'pickup', 'levelup']); eq(j.frames.length, 62);
      ok(j.meta.image === f[0].name && j.frames.every(x => x.duration > 0 && x.frame.w === g.FW * 2) && j.meta.pivot.x > 0, 'JSON неполный');
      return f.map(x => x.name).join(', ');
    });
    await check('GIF анимации — прозрачный, все кадры, зациклен', async () => {
      await r.click('#cwsAnims [data-anim="spin"]'); await r.click('#cwsGif'); await waitSaved(r);
      const b = (await saved(r))[0].buf, i = gifInfo(b);
      eq(i.frames, 8); ok(i.loop, 'не зациклен'); ok(b.indexOf(Buffer.from([0x21, 0xF9, 0x04, 0x09])) > 0, 'нет прозрачности');
      return `${i.w}×${i.h}`;
    });
    await check('«На фото или видео»: анимация стала элементом-спрайтом на вкладке «Эффекты» и рисуется на кадре', async () => {
      await r.click('#cwsKind [data-kind="hero"]'); await r.waitForFunction(() => CH.kind === 'hero' && CH.set);
      await r.click('#cwsAnims [data-anim="jump"]'); const before = await hash(r);
      await r.click('#cwsToStudio'); await settle(r, 200);
      const st = await r.evaluate(() => { const e = S.els.list[S.els.list.length - 1]; return { ws: $('#charWs').hidden, tab: activeTab, type: e.type, n: SPRITES[e.sprite].n, size: e.size, fh: SPRITES[e.sprite].fh, name: SPRITES[e.sprite].name }; });
      eq([st.ws, st.tab, st.type, st.n], [true, 'fx', 'sprite', 12]); eq(st.size, st.fh, 'спрайт не 1:1');
      ok((await hash(r)).g !== before.g, 'элемент не нарисовался');
      return st.name;
    });
    await check('пока экран открыт, клавиши студии не срабатывают; пробел — пауза превью', async () => {
      await r.click('#tabChar'); const t0 = await r.evaluate(() => activeTab);
      await r.keyboard.press('3'); await r.keyboard.press('l'); eq(await r.evaluate(() => [activeTab, S.light.on]), [t0, false]);
      await r.locator('#cwsTitle').click(); const p0 = await r.evaluate(() => CH.play); await r.keyboard.press(' '); eq(await r.evaluate(() => CH.play), !p0);
      await r.keyboard.press('Escape'); ok(await r.evaluate(() => $('#charWs').hidden));
    });
    await check('в консоли нет ошибок', () => noErrors(r));
    await r.context().close();
    await check('iPhone SE: экран «Персонаж» влезает, превью крупное, настройки прокручиваются под ним', async () => {
      const q = await open(browser, { device: 'iPhone SE' });
      await q.tap('.ptabs [data-tab="src"]'); await q.waitForTimeout(300);
      await q.tap('#tabChar'); await q.waitForTimeout(200);
      await q.evaluate(() => { const c = document.createElement('canvas'); c.width = 400; c.height = 600; const x = c.getContext('2d'); x.fillStyle = '#d0d0cc'; x.fillRect(0, 0, 400, 600); x.fillStyle = '#2f8a2a'; x.beginPath(); x.arc(200, 120, 50, 0, 7); x.fill(); x.fillStyle = '#1f8fa6'; x.fillRect(130, 170, 140, 200); x.fillStyle = '#16161a'; x.fillRect(140, 370, 50, 190); x.fillRect(210, 370, 50, 190); chLoad(c, 'p.png'); });
      await q.waitForFunction(() => CH.set && !$('#charWs').classList.contains('busy'), null, { timeout: 20000 });
      const g = await q.evaluate(() => { const b = s => $(s).getBoundingClientRect(); return { wide: document.documentElement.scrollWidth - innerWidth, cv: b('#cwsCv').height, st: [b('#cwsStage').top, b('#cwsStage').bottom], cvb: [b('#cwsCv').top, b('#cwsCv').bottom], head: b('.cws-head').right <= innerWidth + 0.5, chips: $('#cwsAnims').scrollWidth > $('#cwsAnims').clientWidth }; });
      ok(g.wide <= 0, 'прокрутка вбок'); ok(g.head, 'шапка шире экрана'); ok(g.cv >= 150, 'превью ' + g.cv); ok(g.cvb[0] >= g.st[0] && g.cvb[1] <= g.st[1], 'превью вылезает');
      await q.evaluate(() => $('.cws-main').scrollTo(0, 2000)); await q.waitForTimeout(150);
      ok(await q.evaluate(() => { const s = $('#cwsSaveSec').getBoundingClientRect(); return s.top < innerHeight && $('#cwsStage').getBoundingClientRect().height > 100; }), 'до «Сохранить» не долистать или превью уехало');
      await noErrors(q); await q.context().close();
      return `превью ${Math.round(g.cv)} px`;
    });
  }

  if (want('скорост') && !QUICK) {
    section('19. Скорость');
    for (const [w, heavy, limit] of [[108, false, 150], [108, true, 600], [270, true, 1500], [512, true, 4000]]) {
      await check(`сетка ${w}${heavy ? ', всё включено' : ''}: полный пересчёт быстрее ${limit} мс`, async () => {
        const ms = await p.evaluate(([w, heavy]) => {
          const keep = JSON.stringify(S); S.grid.snap = false; S.grid.width = w;
          if (heavy) Object.assign(S, { fisheye: 0.7, dither: { type: 'fs', strength: 0.6 }, clean: 'strong', outline: { on: true, threshold: 50 }, light: { ...S.light, on: true, rays: 0.8, dust: 0.4, relief: 1 }, glow: { bloom: 0.6, threshold: 0.7, radius: 3 }, fx: { ...S.fx, ca: 3, shift: 0.5, blocks: 0.5, sort: 0.5, vhs: 0.5, dead: 0.3, grain: 0.3 }, palette: { ...S.palette, method: 'kmeans', colors: 32 } });
          const t = performance.now(); buildWork(); buildBase(); quantize(); applyEffects(); const d = performance.now() - t;
          const k = JSON.parse(keep); for (const x in k) S[x] = k[x]; return d;
        }, [w, heavy]);
        await setS(p, s => s, 'A');
        ok(ms < limit, Math.round(ms) + ' мс'); return Math.round(ms) + ' мс';
      });
    }
  }

  if (want('стресс') && !QUICK) {
    section('20. Стресс-тест');
    await check('1000 случайных действий без ошибок, состояние целое', async () => {
      const r = await open(browser, { viewport: { width: 1366, height: 768 } });
      let seed = 777; const R = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
      const keys = ['1', '2', '3', '4', '5', '6', 'c', 'p', 'r', 'l', 'h', '[', ']', '=', '-', '0', 'Escape', 'Control+z', 'Control+Shift+z', ',', '.', 'Home'];
      for (let n = 0; n < 1000; n++) {
        const a = R();
        try {
          if (a < 0.5) {
            const h = await r.evaluateHandle(x => { const els = [...document.querySelectorAll('input,select,button,.kbtn')].filter(e => e.offsetParent && !e.disabled && !['fileIn', 'tbPng', 'tbGif', 'tbMp4', 'vidBtn', 'expVid', 'gifBtn', 'expGif', 'exp1080', 'expGrid', 'drawBtn', 'refineBtn', 'presetLoad', 'presetCopy', 'helpBtn'].includes(e.id)); return els[Math.floor(x * els.length)]; }, R());
            await h.evaluate((e, x) => {
              if (e.type === 'range') { e.value = +e.min + x * (+e.max - +e.min); e.dispatchEvent(new Event('input', { bubbles: true })); }
              else if (e.tagName === 'SELECT') { e.value = e.options[Math.floor(x * e.options.length)].value; e.dispatchEvent(new Event('change', { bubbles: true })); }
              else if (e.type === 'color') { e.value = '#' + Math.floor(x * 0xffffff).toString(16).padStart(6, '0'); e.dispatchEvent(new Event('input', { bubbles: true })); }
              else if (e.type === 'text' || e.type === 'number' || e.tagName === 'TEXTAREA') { e.value = e.type === 'number' ? String(Math.floor(x * 120) - 10) : 'Ё' + Math.floor(x * 999); e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }
              else e.click();
            }, R());
          } else if (a < 0.75) { await r.locator('#info').click({ force: true }); await r.keyboard.press(keys[Math.floor(R() * keys.length)]); }
          else if (a < 0.9) { const st = await r.locator('#stage').boundingBox(); const x = st.x + R() * st.width, y = st.y + R() * st.height; await r.mouse.move(x, y); await r.mouse.down(); await r.mouse.move(x + (R() - 0.5) * 200, y + (R() - 0.5) * 200, { steps: 2 }); await r.mouse.up(); }
          else await r.waitForTimeout(Math.floor(R() * 150));
        } catch (e) { r.errors.push('тест: ' + e.message.split('\n')[0]); }
        if (r.errors.length) break;
      }
      await r.keyboard.press('Escape'); await settle(r, 300);
      const s = await r.evaluate(() => ({ W: G.W, ok: !!G.out && G.out.length === G.W * G.H * 4, nan: JSON.stringify(S).includes('null') && Object.values(S.fx).some(v => typeof v === 'number' && !isFinite(v)) }));
      await noErrors(r); ok(s.ok && !s.nan, JSON.stringify(s)); await r.context().close();
    });
  }

  section('Итог по главной странице');
  await check('за весь прогон в консоли не было ошибок', () => noErrors(p));
  await browser.close();

  /* ---------- отчёт ---------- */
  const total = results.length, pass = results.filter(r => r.status === 'pass').length, fail = results.filter(r => r.status === 'fail').length, skip = total - pass - fail;
  const secs = ((Date.now() - t0) / 1000).toFixed(0);
  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify({ date: new Date().toISOString(), total, pass, fail, skip, secs, results }, null, 1));
  let md = `# Чек-лист автотестов «Пиксельной студии 3011»\n\nПрогон: ${new Date().toLocaleString('ru-RU')} · ${total} проверок · ✅ ${pass} · ❌ ${fail} · ⏭ ${skip} · ${secs} с\n`;
  for (const a of [...new Set(results.map(r => r.area))]) {
    md += `\n## ${a}\n\n`;
    for (const r of results.filter(x => x.area === a)) md += `- [${r.status === 'pass' ? 'x' : ' '}] ${r.status === 'skip' ? '⏭ ' : r.status === 'fail' ? '❌ ' : ''}${r.title}${r.detail ? ` — ${r.detail}` : ''}\n`;
  }
  fs.writeFileSync(path.join(OUT, 'REPORT.md'), md);
  console.log(`\n${fail ? '\x1b[31m' : '\x1b[32m'}Итого: ${pass}/${total} пройдено, ${fail} с ошибкой, ${skip} пропущено за ${secs} с\x1b[0m`);
  console.log('Отчёт: ' + path.join(OUT, 'REPORT.md'));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
