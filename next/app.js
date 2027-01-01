// Quill — Stage 1: open and view. Files are read in this tab and never uploaded or changed.
import * as pdfjs from './vendor/pdf.min.mjs';

pdfjs.GlobalWorkerOptions.workerSrc = '/next/vendor/pdf.worker.min.mjs';

const $ = s => document.querySelector(s);
const stage = $('#stage'), holder = $('#page'), pop = $('#pop'), input = $('#file');
const MIN = 1, MAX = 5, MAX_PIXELS = 16e6; // canvas limit that phones can handle

let task = null, doc = null, file = null;
let num = 1, zoom = 1, seq = 0, rendering = null, opening = 0;

/* ---------- theme ---------- */
const store = {
  get: k => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
};
const dark = matchMedia('(prefers-color-scheme: dark)');
const applyTheme = () => {
  document.documentElement.dataset.theme = store.get('quill-theme') || (dark.matches ? 'dark' : 'light');
};
applyTheme();
dark.addEventListener('change', applyTheme);
$('#theme').addEventListener('click', () => {
  store.set('quill-theme', document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
  applyTheme();
});

/* ---------- small UI helpers ---------- */
let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 3200);
  navigator.vibrate?.(30);
}

function show(name) {
  for (const s of document.querySelectorAll('.screen')) {
    const on = s.dataset.screen === name;
    s.hidden = !on;
    s.classList.toggle('on', on);
  }
}

// One small form in a pop-up. Resolves with the typed text, or null if dismissed.
function ask({ title, type, note, bad, action }) {
  pop.innerHTML = `<form method="dialog">
    <div class="pop-head"><h2 class="pop-title" id="pop-title"></h2>
      <button type="button" class="iconbtn" data-x aria-label="Close"><svg class="ic"><use href="#i-x"/></svg></button></div>
    <div class="pop-body"><input class="popinput" autocomplete="off" required>
      <p class="popnote"></p><button class="pill pill-accent wide"></button></div></form>`;
  pop.querySelector('.pop-title').textContent = title;
  const field = pop.querySelector('input');
  field.type = type;
  if (type === 'number') field.inputMode = 'numeric';
  field.setAttribute('aria-label', title);
  const p = pop.querySelector('.popnote');
  p.textContent = note || '';
  p.classList.toggle('bad', !!bad);
  pop.querySelector('.pill').textContent = action;
  pop.querySelector('[data-x]').onclick = () => pop.close();
  return new Promise(resolve => {
    let value = null;
    pop.querySelector('form').onsubmit = () => { value = field.value; };
    pop.addEventListener('close', () => resolve(value), { once: true });
    pop.returnValue = '';
    pop.showModal();
    field.focus();
  });
}

/* ---------- open ---------- */
async function openFile(f) {
  if (!f) return;
  const id = ++opening;
  if (pop.open) pop.close();
  $('#app').classList.add('busy');
  let next = null;
  try {
    const data = new Uint8Array(await f.arrayBuffer());
    next = pdfjs.getDocument({
      data,
      cMapUrl: '/next/vendor/cmaps/', cMapPacked: true,
      standardFontDataUrl: '/next/vendor/standard_fonts/',
      wasmUrl: '/next/vendor/wasm/',
    });
    let cancelled = false;
    next.onPassword = async (submit, reason) => {
      const wrong = reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD;
      const pw = await ask({ title: 'Password', type: 'password', action: 'Unlock',
        note: wrong ? 'That password did not work.' : 'This PDF is locked.', bad: wrong });
      if (pw === null) { cancelled = true; next.destroy(); } else submit(pw);
    };
    let pdf;
    try { pdf = await next.promise; }
    catch (err) { if (cancelled) return; throw err; }
    if (id !== opening) { next.destroy(); return; } // a newer file was chosen

    task?.destroy();
    task = next; doc = pdf; file = f; num = 1; zoom = 1;
    $('#v-name').textContent = f.name;
    document.title = `${f.name} — Quill`;
    if (!history.state?.viewer) history.pushState({ viewer: true }, '');
    show('viewer');
    await render();
  } catch (err) {
    console.warn(err);
    next?.destroy();
    if (id === opening) toast(f.size ? 'Could not open this file. It may be damaged or not a PDF.' : 'This file is empty.');
  } finally {
    if (id === opening) $('#app').classList.remove('busy');
  }
}

function close() {
  ++opening; ++seq;
  rendering?.cancel();
  task?.destroy();
  task = doc = file = null;
  holder.replaceChildren();
  document.title = 'Quill';
  if (pop.open) pop.close();
  show('start');
}

/* ---------- render ---------- */
async function render() {
  if (!doc) return;
  const mine = ++seq, current = doc;
  rendering?.cancel();
  $('#num').textContent = `${num} / ${current.numPages}`;
  $('#prev').disabled = num <= 1;
  $('#next').disabled = num >= current.numPages;
  $('#zout').disabled = zoom <= MIN;
  $('#zin').disabled = zoom >= MAX;
  stage.classList.toggle('zoomed', zoom > 1);
  try {
    const page = await current.getPage(num);
    if (mine !== seq) return;
    const base = page.getViewport({ scale: 1 });
    const fit = Math.min((stage.clientWidth - 8) / base.width, (stage.clientHeight - 28) / base.height);
    const view = page.getViewport({ scale: Math.max(fit, .05) * zoom });
    const dpr = Math.min(devicePixelRatio || 1, Math.sqrt(MAX_PIXELS / (view.width * view.height)));
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(view.width * dpr);
    canvas.height = Math.floor(view.height * dpr);
    rendering = page.render({ canvas, viewport: view, transform: [dpr, 0, 0, dpr, 0, 0] });
    await rendering.promise;
    if (mine !== seq) return;
    holder.style.width = `${Math.floor(view.width)}px`;
    holder.style.height = `${Math.floor(view.height)}px`;
    holder.style.transform = '';
    holder.setAttribute('aria-label', `Page ${num} of ${current.numPages}`);
    holder.dataset.page = num;
    holder.replaceChildren(canvas);
  } catch (err) {
    if (mine !== seq || err?.name === 'RenderingCancelledException') return;
    console.warn(err);
    holder.replaceChildren();
    toast(`Page ${num} could not be shown.`);
  }
}

function go(n) {
  if (!doc) return;
  const to = Math.min(Math.max(n, 1), doc.numPages);
  if (to === num) return;
  num = to;
  stage.scrollTo(0, 0);
  render();
}

async function setZoom(z) {
  const to = Math.min(Math.max(z, MIN), MAX);
  if (!doc) return;
  if (to === zoom) { holder.style.transform = ''; return; }
  // keep the middle of the view in the middle
  const cx = (stage.scrollLeft + stage.clientWidth / 2) / stage.scrollWidth;
  const cy = (stage.scrollTop + stage.clientHeight / 2) / stage.scrollHeight;
  zoom = to;
  await render();
  stage.scrollTo(cx * stage.scrollWidth - stage.clientWidth / 2, cy * stage.scrollHeight - stage.clientHeight / 2);
}

/* ---------- controls ---------- */
$('#open').addEventListener('click', () => input.click());
input.addEventListener('change', () => { openFile(input.files[0]); input.value = ''; });
$('#back').addEventListener('click', () => history.back());
addEventListener('popstate', close); // also the Android back button
$('#prev').addEventListener('click', () => go(num - 1));
$('#next').addEventListener('click', () => go(num + 1));
$('#zin').addEventListener('click', () => setZoom(zoom * 1.4));
$('#zout').addEventListener('click', () => setZoom(zoom / 1.4));
$('#num').addEventListener('click', async () => {
  const v = await ask({ title: 'Go to page', type: 'number', action: 'Go', note: `1 to ${doc.numPages}` });
  if (v !== null && Number.isFinite(+v)) go(Math.round(+v));
});
$('#share').addEventListener('click', async () => {
  if (!file) return;
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; }
    catch (err) { if (err.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
});

addEventListener('keydown', e => {
  const mod = e.metaKey || e.ctrlKey;
  if (mod && e.key.toLowerCase() === 'o') { e.preventDefault(); input.click(); return; }
  if (!doc || pop.open) return;
  if (mod && (e.key === '=' || e.key === '+')) { e.preventDefault(); setZoom(zoom * 1.4); }
  else if (mod && e.key === '-') { e.preventDefault(); setZoom(zoom / 1.4); }
  else if (mod && e.key === '0') { e.preventDefault(); setZoom(1); }
  else if (mod) return;
  else if (e.key === 'PageDown' || (e.key === 'ArrowRight' && zoom === 1)) { e.preventDefault(); go(num + 1); }
  else if (e.key === 'PageUp' || (e.key === 'ArrowLeft' && zoom === 1)) { e.preventDefault(); go(num - 1); }
  else if (e.key === 'Home') go(1);
  else if (e.key === 'End') go(doc.numPages);
});

/* ---------- drag and drop ---------- */
const hasFiles = e => e.dataTransfer?.types.includes('Files');
addEventListener('dragover', e => { if (hasFiles(e)) { e.preventDefault(); document.body.classList.add('drag'); } });
addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('drag'); });
addEventListener('drop', e => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  document.body.classList.remove('drag');
  openFile(e.dataTransfer.files[0]);
});

/* ---------- gestures: swipe to turn, pinch to zoom ---------- */
let swipe = null, pinch = null;
const dist = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);

stage.addEventListener('touchstart', e => {
  if (e.touches.length === 2) { swipe = null; pinch = { d: dist(e.touches), k: 1 }; }
  else if (e.touches.length === 1 && zoom === 1) swipe = { x: e.touches[0].clientX, y: e.touches[0].clientY };
}, { passive: true });
stage.addEventListener('touchmove', e => {
  if (!pinch || e.touches.length !== 2) return;
  e.preventDefault();
  pinch.k = Math.min(Math.max(dist(e.touches) / pinch.d, MIN / zoom), MAX / zoom);
  holder.style.transform = `scale(${pinch.k})`;
}, { passive: false });
stage.addEventListener('touchend', e => {
  if (pinch) { if (e.touches.length < 2) { setZoom(zoom * pinch.k); pinch = null; } return; }
  if (!swipe) return;
  const dx = e.changedTouches[0].clientX - swipe.x, dy = e.changedTouches[0].clientY - swipe.y;
  swipe = null;
  if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.6) go(num + (dx < 0 ? 1 : -1));
});
stage.addEventListener('touchcancel', () => { swipe = pinch = null; holder.style.transform = ''; });

// Mac trackpad pinch: Chrome sends ctrl+wheel, Safari sends gesture events
let wheelK = 1, wheelTimer;
stage.addEventListener('wheel', e => {
  if (!e.ctrlKey) return;
  e.preventDefault();
  wheelK = Math.min(Math.max(wheelK * Math.exp(-e.deltaY / 100), MIN / zoom), MAX / zoom);
  holder.style.transform = `scale(${wheelK})`;
  clearTimeout(wheelTimer);
  wheelTimer = setTimeout(() => { const k = wheelK; wheelK = 1; setZoom(zoom * k); }, 160);
}, { passive: false });
if (!('ontouchstart' in window)) {
  let k = 1;
  stage.addEventListener('gesturestart', e => { e.preventDefault(); k = 1; });
  stage.addEventListener('gesturechange', e => { e.preventDefault(); k = e.scale; holder.style.transform = `scale(${k})`; });
  stage.addEventListener('gestureend', e => { e.preventDefault(); setZoom(zoom * k); });
}

let resizeTimer;
new ResizeObserver(() => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(render, 120);
}).observe(stage);
