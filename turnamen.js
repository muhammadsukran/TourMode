import leagues from './database.js';
import { $, h, crest, createReel, openDialog, confirmDialog, confetti, load, save, shuffle, vt } from './ui.js';

const KEY = 'tourmode.tournament.v2';
const SIZES = [2, 4, 8, 16, 32];
const ui = { bracket: $('#bracket'), empty: $('#empty'), newBtn: $('#newBtn'), resetBtn: $('#resetBtn') };
const allClubs = leagues.flatMap((l) => l.teams.map((t) => ({ name: t.name, logo: t.logo, sub: l.leagueName })));

/**
 * players: id -> { name, club:{name,logo,league} }
 * rounds:  [[{ a:id|null, b:id|null, w:id|null }]]
 * Ids (not object references) survive JSON, so winners still match after a reload.
 */
let state = load(KEY, null) ?? migrateV1();
if (!state?.rounds?.length || !state.players) state = null;

// Old saves stored whole player objects; after JSON.parse `win === p` was always false.
function migrateV1() {
  const old = load('tournamentData', null);
  if (!old?.rounds?.length) return null;
  const players = {};
  const idOf = (p) => {
    if (!p?.club) return null;
    const id = `${p.name}|${p.club.league}|${p.club.name}`;
    players[id] ??= { name: p.name, club: { name: p.club.name, logo: p.club.logo, league: p.club.league } };
    return id;
  };
  const migrated = { players, rounds: old.rounds.map((r) => r.map(([a, b, w]) => ({ a: idOf(a), b: idOf(b), w: idOf(w) }))) };
  save(KEY, migrated);
  localStorage.removeItem('tournamentData');
  return migrated;
}

const roundName = (matches) =>
  ({ 1: 'Final', 2: 'Semifinal', 4: 'Perempat Final' })[matches] ?? `${matches * 2} Besar`;
const pairs = (arr) => Array.from({ length: Math.ceil(arr.length / 2) }, (_, i) => arr.slice(i * 2, i * 2 + 2));

// ---------- render ----------
function slotEl(m, side, r, i, playable) {
  const p = state.players[m[side]];
  if (!p) return h('button', { class: 'slot tbd', type: 'button', disabled: true }, h('span', { class: 'slot-name' }, 'Menunggu'));
  const result = m.w ? (m.w === m[side] ? ' win' : ' lose') : '';
  return h('button', { class: `slot${result}`, type: 'button', disabled: !playable, dataset: { r, i, side } },
    crest(p.club.logo), h('span', { class: 'slot-name' }, p.name), h('small', { class: 'slot-club' }, p.club.name));
}

function matchEl(m, r, i) {
  const playable = Boolean(m.a && m.b && !m.w);
  return h('div', { class: 'cell' },
    h('article', { class: 'match', style: `--i:${i}` }, slotEl(m, 'a', r, i, playable), slotEl(m, 'b', r, i, playable)));
}

function champCard(id) {
  const p = state.players[id];
  return h('div', { class: 'champ-card' },
    p ? [crest(p.club.logo), h('strong', {}, p.name), h('small', {}, p.club.name)] : h('small', {}, 'Menunggu final'));
}

function render(intro = false) {
  ui.empty.hidden = Boolean(state);
  ui.resetBtn.hidden = !state;
  ui.newBtn.textContent = state ? 'Turnamen Baru' : 'Buat Turnamen';
  if (!state) return ui.bracket.replaceChildren();

  const champ = state.rounds.at(-1)[0].w;
  ui.bracket.classList.toggle('intro', intro);
  ui.bracket.classList.toggle('crowned', Boolean(champ));
  ui.bracket.replaceChildren(
    ...state.rounds.map((round, r) =>
      h('div', { class: `round${round.length === 1 ? ' final' : ''}`, style: `--r:${r}` },
        h('h3', { class: 'round-name' }, roundName(round.length)),
        h('div', { class: 'round-body' }, pairs(round).map((pair, p) =>
          h('div', { class: `pair${pair.length === 1 ? ' solo' : ''}` }, pair.map((m, k) => matchEl(m, r, p * 2 + k))))))),
    h('div', { class: 'round champ', style: `--r:${state.rounds.length}` },
      h('h3', { class: 'round-name' }, 'Juara'),
      h('div', { class: 'round-body' },
        h('div', { class: 'cell' }, $('#trophyTpl').content.cloneNode(true), champCard(champ)))));
  if (intro) setTimeout(() => ui.bracket.classList.remove('intro'), 1200 + state.rounds.length * 140);
}

// ---------- match result ----------
async function pickWinner(m, r, side) {
  const choice = (s) => {
    const p = state.players[m[s]];
    return h('button', { class: 'pick', value: m[s], autofocus: s === side },
      crest(p.club.logo, '', 'crest', true), h('strong', {}, p.name), h('small', {}, p.club.name), h('em', {}, 'Menang'));
  };
  const { value } = await openDialog({
    eyebrow: roundName(state.rounds[r].length),
    title: 'Siapa yang menang?',
    content: h('div', { class: 'versus' }, choice('a'), h('span', { class: 'vs' }, 'VS'), choice('b')),
    actions: [{ label: 'Batal', value: 'cancel' }],
  }).done;
  return value === m.a || value === m.b ? value : null;
}

function advance(r, i, winner) {
  const m = state.rounds[r][i];
  const src = ui.bracket.querySelector(`.slot[data-r="${r}"][data-i="${i}"][data-side="${m.a === winner ? 'a' : 'b'}"]`);
  const next = state.rounds[r + 1]?.[i >> 1];
  const nextSide = i % 2 ? 'b' : 'a';
  m.w = winner;
  if (next) next[nextSide] = winner;
  save(KEY, state);

  // The winner's chip flies from its slot into the next round (or the champion card).
  const targetSel = next ? `.slot[data-r="${r + 1}"][data-i="${i >> 1}"][data-side="${nextSide}"]` : '.champ-card';
  let target;
  src.style.viewTransitionName = 'advance';
  const t = vt(() => {
    render();
    target = ui.bracket.querySelector(targetSel);
    target.style.viewTransitionName = 'advance';
  }, ['advance']);
  const after = () => {
    target.style.viewTransitionName = '';
    target.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
    if (!next) crown(winner);
  };
  t ? t.finished.finally(after) : after();
}

function crown(id) {
  const p = state.players[id];
  openDialog({
    className: 'crown',
    eyebrow: 'Turnamen selesai',
    title: 'Juara!',
    content: h('div', { class: 'crown-body' },
      crest(p.club.logo, '', 'crest', true), h('strong', {}, p.name), h('span', { class: 'muted' }, `${p.club.name} · ${p.club.league}`)),
    actions: [{ label: 'Mantap', value: 'ok', variant: 'primary', autofocus: true }],
  });
  confetti(); // popover opened after the dialog, so it renders above it
}

// ---------- setup ----------
async function askPlayers() {
  const grid = h('div', { class: 'name-grid' });
  const fill = (n) => {
    const kept = [...grid.querySelectorAll('input')].map((i) => i.value);
    grid.replaceChildren(...Array.from({ length: n }, (_, k) => h('label', { style: `--n:${k}` }, `Player ${k + 1}`,
      h('input', { class: 'field', name: 'name', required: true, maxlength: 24, autocomplete: 'off', value: kept[k] ?? '' }))));
  };
  const sizes = h('fieldset', { class: 'size-picker', onchange: (e) => fill(+e.target.value) },
    h('legend', {}, 'Jumlah player'),
    SIZES.map((n) => h('label', {}, h('input', { type: 'radio', name: 'size', value: n, checked: n === 8 }), n)));
  fill(8);

  const { value, data } = await openDialog({
    className: 'wide',
    eyebrow: 'Langkah 1 dari 2',
    title: 'Daftar Player',
    content: [sizes, grid],
    actions: [{ label: 'Batal', value: 'cancel', novalidate: true }, { label: 'Lanjut gacha klub', value: 'go', variant: 'primary' }],
  }).done;
  return value === 'go' ? data.getAll('name').map((s, k) => s.trim() || `Player ${k + 1}`) : null;
}

async function drawClubs(names) {
  const box = h('div', { class: 'reel' }, h('div', { class: 'reel-strip' }));
  const who = h('strong');
  const of = h('span');
  const bar = h('i');
  const btn = (label, cls) => h('button', { class: `btn ${cls}`, type: 'button', hidden: true }, label);
  const stopBtn = btn('Stop', 'primary lg');
  const retryBtn = btn('Gacha Ulang', 'ghost');
  const lockBtn = btn('Kunci Klub', 'primary');
  const { dlg, done } = openDialog({
    dismissable: false,
    eyebrow: 'Langkah 2 dari 2',
    title: 'Gacha Klub',
    content: [
      h('div', { class: 'draw-progress' }, who, of),
      h('div', { class: 'bar' }, bar),
      box,
      h('div', { class: 'dlg-actions' }, h('button', { class: 'btn ghost', value: 'cancel', formnovalidate: true }, 'Batal'), retryBtn, lockBtn, stopBtn),
    ],
  });
  const closed = done.then(() => null);
  const reel = createReel(box);
  const players = {};
  const taken = new Set();

  for (const [k, name] of names.entries()) {
    who.textContent = name;
    of.textContent = `Player ${k + 1} / ${names.length}`;
    bar.style.setProperty('--p', `${(k / names.length) * 100}%`);
    let club = null;
    while (!club) {
      const free = allClubs.filter((c) => !taken.has(`${c.sub}|${c.name}`));
      const spin = reel.spin(free.length ? free : allClubs);
      Object.assign(stopBtn, { hidden: false, disabled: false, onclick: () => { stopBtn.disabled = true; spin.stop(); } });
      lockBtn.hidden = retryBtn.hidden = true;
      stopBtn.focus();
      const got = await Promise.race([spin.result, closed]);
      if (!got) return null;
      stopBtn.hidden = true;
      lockBtn.hidden = retryBtn.hidden = false;
      lockBtn.focus();
      const choice = await Promise.race([closed, new Promise((res) => {
        lockBtn.onclick = () => res('lock');
        retryBtn.onclick = () => res('retry');
      })]);
      if (!choice) return null;
      if (choice === 'lock') club = got;
    }
    taken.add(`${club.sub}|${club.name}`);
    players[crypto.randomUUID()] = { name, club: { name: club.name, logo: club.logo, league: club.sub } };
  }
  bar.style.setProperty('--p', '100%');
  dlg.close('done');
  return players;
}

function build(players) {
  const ids = shuffle(Object.keys(players));
  const rounds = [];
  for (let n = ids.length / 2; n >= 1; n /= 2) rounds.push(Array.from({ length: n }, () => ({ a: null, b: null, w: null })));
  rounds[0].forEach((m, i) => { m.a = ids[2 * i]; m.b = ids[2 * i + 1]; });
  return { players, rounds };
}

// ---------- events ----------
ui.newBtn.addEventListener('click', async () => {
  if (state && !(await confirmDialog('Mulai turnamen baru?', 'Bracket yang sekarang akan diganti.', 'Ganti bracket'))) return;
  const names = await askPlayers();
  const players = names && (await drawClubs(names));
  if (!players) return;
  state = build(players);
  save(KEY, state);
  render(true);
});

ui.resetBtn.addEventListener('click', async () => {
  if (!(await confirmDialog('Hapus bracket?', 'Semua hasil pertandingan akan hilang.'))) return;
  state = null;
  localStorage.removeItem(KEY);
  vt(() => render());
});

ui.bracket.addEventListener('click', async (e) => {
  const slot = e.target.closest('.slot:enabled');
  if (!slot) return;
  const r = +slot.dataset.r;
  const i = +slot.dataset.i;
  const winner = await pickWinner(state.rounds[r][i], r, slot.dataset.side);
  if (winner && !state.rounds[r][i].w) advance(r, i, winner);
});

render(true);
