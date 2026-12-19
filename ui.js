// Shared helpers for both pages: DOM builder, dialogs, gacha reel, storage, motion.
// Text always goes in via text nodes, so player names can never inject HTML.

export const $ = (sel, root = document) => root.querySelector(sel);
export const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');

export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(Infinity).filter((k) => k != null && k !== false));
  return el;
}

/** Fair random pick (crypto RNG instead of Math.random). */
export const pick = (arr) => arr[crypto.getRandomValues(new Uint32Array(1))[0] % arr.length];

export function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export const load = (key, fallback) => {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
};
export const save = (key, value) => {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { toast('Penyimpanan browser penuh / diblokir'); }
};

// ---------- Crest image with offline fallback ----------
const FALLBACK = 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 72"><path d="M32 3 59 12v21c0 18-11 30-27 36C16 63 5 51 5 33V12Z" fill="#17233b" stroke="#c6f432" stroke-width="3"/><circle cx="32" cy="34" r="11" fill="none" stroke="#c6f432" stroke-width="3"/><path d="m32 27 6 4-2 7h-8l-2-7Z" fill="#c6f432"/></svg>');

export function crest(src, alt = '', cls = 'crest', eager = false) {
  const img = h('img', { class: cls, src: src || FALLBACK, alt, decoding: 'async', loading: eager ? 'eager' : 'lazy', referrerpolicy: 'no-referrer' });
  img.addEventListener('error', () => { img.src = FALLBACK; }, { once: true });
  return img;
}

// ---------- View transitions (same-document) ----------
export function vt(update, types = []) {
  if (!document.startViewTransition || reduceMotion.matches) { update(); return null; }
  try { return document.startViewTransition({ update, types }); }
  catch { return document.startViewTransition(update); } // Chrome < 125: no types
}

// ---------- Native <dialog> ----------
/**
 * Opens a modal dialog. Buttons submit the inner <form method="dialog">,
 * so `done` resolves with { value, data } (value = clicked button, null on Esc/backdrop).
 */
export function openDialog({ eyebrow, title, content, actions = [], dismissable = true, className = '' }) {
  const form = h('form', { method: 'dialog', class: 'dlg-panel' },
    h('header', { class: 'dlg-head' }, eyebrow && h('p', { class: 'eyebrow' }, eyebrow), h('h2', {}, title)),
    h('div', { class: 'dlg-body' }, content),
    actions.length > 0 && h('footer', { class: 'dlg-actions' }, actions.map((a) =>
      h('button', { class: `btn ${a.variant ?? 'ghost'}`, value: a.value, formnovalidate: a.novalidate, autofocus: a.autofocus }, a.label))));
  const dlg = h('dialog', { class: `dlg ${className}`, closedby: dismissable ? 'any' : 'none' }, form);
  if (dismissable) dlg.addEventListener('click', (e) => e.target === dlg && dlg.close()); // closedby fallback
  else dlg.addEventListener('cancel', (e) => e.preventDefault());
  document.body.append(dlg);
  dlg.showModal();
  const done = new Promise((resolve) => dlg.addEventListener('close', () => {
    resolve({ value: dlg.returnValue || null, data: new FormData(form) });
    setTimeout(() => dlg.remove(), 400); // let the exit transition play
  }, { once: true }));
  return { dlg, form, done };
}

export async function confirmDialog(title, text, ok = 'Ya, hapus') {
  const { done } = openDialog({
    title, content: h('p', { class: 'muted' }, text),
    actions: [{ label: 'Batal', value: 'cancel', novalidate: true }, { label: ok, value: 'ok', variant: 'danger', autofocus: true }],
  });
  return (await done).value === 'ok';
}

// ---------- Top-layer popovers: toast + confetti (sit above open dialogs) ----------
export function toast(message) {
  const el = h('div', { class: 'toast', popover: 'manual', role: 'status' }, message);
  document.body.append(el);
  el.showPopover();
  setTimeout(() => { el.hidePopover(); setTimeout(() => el.remove(), 400); }, 2600);
}

export function confetti(count = 48) {
  if (reduceMotion.matches) return;
  const rnd = (a, b) => a + Math.random() * (b - a);
  const box = h('div', { class: 'confetti', popover: 'manual', 'aria-hidden': 'true' },
    Array.from({ length: count }, () => h('i', {
      style: `--x:${rnd(0, 100)}vw;--dx:${rnd(-18, 18)}vw;--d:${rnd(1.8, 3.4)}s;--delay:${rnd(0, .5)}s;--spin:${rnd(360, 1080)}deg`,
    })));
  document.body.append(box);
  box.showPopover();
  setTimeout(() => box.remove(), 4200);
}

// ---------- Slot-machine reel ----------
export const reelCell = ({ name, logo, sub }) =>
  h('div', { class: 'reel-cell' }, crest(logo, '', 'crest', true),
    h('div', { class: 'reel-text' }, h('strong', {}, name), sub && h('small', {}, sub)));

/**
 * Vertical reel. spin() loops seamlessly until stop() (or `auto` ms), then
 * decelerates onto a crypto-random pick. One implementation for leagues,
 * clubs and the tournament draw (it used to be copy-pasted three times).
 */
export function createReel(root) {
  const strip = $('.reel-strip', root);
  const LOOP = 8;
  const TAIL = 6;
  const reset = () => strip.getAnimations().forEach((a) => a.cancel());
  const blank = () => h('div', { class: 'reel-cell blank' });

  return {
    show(node) {
      reset();
      root.dataset.state = 'idle';
      strip.replaceChildren(blank(), node, blank());
    },
    spin(pool, { auto = 0 } = {}) {
      reset();
      const loop = Array.from({ length: LOOP }, () => pick(pool));
      const tail = Array.from({ length: TAIL }, () => pick(pool));
      strip.replaceChildren(...[...loop, ...loop, ...tail].map(reelCell));
      const H = strip.firstElementChild.offsetHeight;
      const lap = LOOP * (reduceMotion.matches ? 260 : 70);
      const spinning = strip.animate(
        [{ transform: 'translateY(0)' }, { transform: `translateY(${-LOOP * H}px)` }],
        { duration: lap, iterations: Infinity });
      root.dataset.state = 'spinning';

      const { promise, resolve } = Promise.withResolvers();
      let stopping = false;
      const stop = async () => {
        if (stopping) return promise;
        stopping = true;
        const final = pick(pool);
        const at = strip.children.length - 2; // tail cell, still off-screen
        const cell = reelCell(final);
        cell.classList.add('final');
        strip.children[at].replaceWith(cell);
        const from = -(((spinning.currentTime ?? 0) % lap) / lap) * LOOP * H;
        spinning.cancel();
        await strip.animate(
          [{ transform: `translateY(${from}px)` }, { transform: `translateY(${-(at - 1) * H}px)` }],
          { duration: reduceMotion.matches ? 250 : 1700, easing: 'cubic-bezier(.12,.75,.25,1)', fill: 'forwards' }).finished;
        root.dataset.state = 'done';
        resolve(final);
        return promise;
      };
      if (auto) setTimeout(stop, auto);
      return { stop, result: promise };
    },
  };
}
