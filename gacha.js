import leagues from './database.js';
import { $, h, crest, reelCell, createReel, openDialog, confirmDialog, toast, load, save, vt } from './ui.js';

const KEY = 'tourmode.gacha.v1';
const ui = {
  entry: $('#entry'), input: $('#playerName'), drawBtn: $('#drawBtn'), clubBtn: $('#clubBtn'),
  cards: $('#cards'), empty: $('#empty'), count: $('#count'), clearAll: $('#clearAll'),
  steps: $('#steps'), now: $('#nowPlaying'), announce: $('#announce'),
};
const reel = createReel($('#reel'));
const leaguePool = leagues.map((l) => ({ name: l.leagueName, logo: l.leagueLogo, sub: `${l.teams.length} klub` }));
const clubTotal = leagues.reduce((n, l) => n + l.teams.length, 0);
const keyOf = (league, club) => `${league}|${club}`;

/** @type {{id:string, player:string, league:{name,logo}|null, club:{name,logo}|null}[]} */
let items = load(KEY, []).filter((i) => i?.id && i.player);
let active = null; // { item, stage } while the reel spins

const persist = () => save(KEY, items);
const pending = () => items.find((i) => !i.club);

// Clubs already drawn are derived from the results themselves, so deleting or
// redrawing a player can never leave a stale "history" behind.
function clubPool(item) {
  const league = leagues.find((l) => l.leagueName === item.league.name);
  const taken = new Set(items.filter((i) => i !== item && i.club).map((i) => keyOf(i.league.name, i.club.name)));
  const free = league.teams.filter((t) => !taken.has(keyOf(league.leagueName, t.name)));
  if (!free.length) toast(`Semua klub ${league.leagueName} sudah keluar, pool diulang.`);
  return (free.length ? free : league.teams).map((t) => ({ name: t.name, logo: t.logo, sub: league.leagueName }));
}

async function run(item, stage) {
  if (stage === 'club' && !leagues.some((l) => l.leagueName === item.league?.name)) stage = 'league';
  active = { item, stage };
  sync();
  const pool = stage === 'league' ? leaguePool : clubPool(item);
  const got = await reel.spin(pool, { auto: 1100 }).result;
  item[stage] = { name: got.name, logo: got.logo };
  if (stage === 'league') item.club = null;
  persist();
  active = null;
  ui.announce.textContent = `${item.player} mendapat ${stage === 'league' ? 'liga' : 'klub'} ${got.name}`;
  renderCards();
  sync();
  if (stage === 'league') ui.clubBtn.focus();
  else if (matchMedia('(pointer: fine)').matches) ui.input.focus();
}

function sync() {
  const p = active?.item ?? pending();
  const stage = active?.stage ?? (p && (p.league ? 'club' : 'league'));
  for (const li of ui.steps.children) {
    li.classList.toggle('active', li.dataset.step === stage);
    li.classList.toggle('done', li.dataset.step === 'league' && stage === 'club');
  }
  ui.now.replaceChildren(...(p ? ['Giliran ', h('span', {}, p.player)] : []));
  ui.entry.hidden = Boolean(p);
  ui.clubBtn.hidden = !p;
  ui.clubBtn.disabled = Boolean(active);
  ui.clubBtn.textContent = active ? 'Memutar…' : stage === 'club' ? 'Putar Klub' : 'Putar Liga';
  ui.cards.inert = Boolean(active);
  ui.clearAll.hidden = !items.length || Boolean(active);
}

function cardEl(item) {
  const blocker = pending();
  return h('li', {
    class: `card panel${item.club ? '' : ' pending'}`,
    style: `view-transition-name:card-${item.id};view-transition-class:card`,
  },
  crest(item.club?.logo ?? item.league?.logo, '', 'card-crest'),
  h('p', { class: 'card-player' }, item.player),
  h('p', { class: 'card-club' }, item.club?.name ?? (item.league ? 'Menunggu gacha klub' : 'Menunggu gacha liga')),
  h('p', { class: 'card-league' }, item.league && [crest(item.league.logo), item.league.name]),
  h('div', { class: 'card-actions' },
    h('button', { class: 'btn ghost sm', type: 'button', dataset: { act: 'redo', id: item.id }, disabled: !item.league || (blocker && blocker !== item) }, 'Ulang'),
    h('button', { class: 'btn danger sm', type: 'button', dataset: { act: 'del', id: item.id } }, 'Hapus')));
}

function renderCards(animate = true) {
  const paint = () => {
    ui.cards.replaceChildren(...items.map(cardEl));
    ui.empty.hidden = items.length > 0;
    ui.count.textContent = items.length ? `(${items.length})` : '';
  };
  animate ? vt(paint, ['list']) : paint();
}

const idleCell = () => {
  const cell = reelCell({ name: 'Siap gacha', logo: null, sub: `${leagues.length} liga · ${clubTotal} klub` });
  cell.classList.add('idle');
  return cell;
};

// ---------- events ----------
ui.entry.addEventListener('submit', (e) => {
  e.preventDefault();
  const player = ui.input.value.trim();
  if (!player) return;
  const item = { id: crypto.randomUUID(), player, league: null, club: null };
  items.push(item);
  persist();
  ui.input.value = '';
  renderCards();
  run(item, 'league');
});

ui.clubBtn.addEventListener('click', () => {
  const p = pending();
  if (p && !active) run(p, p.league ? 'club' : 'league');
});

ui.cards.addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-act]');
  const item = btn && items.find((i) => i.id === btn.dataset.id);
  if (!item || active) return;

  if (btn.dataset.act === 'del') {
    if (!(await confirmDialog(`Hapus ${item.player}?`, 'Klubnya kembali ke pool gacha.'))) return;
    items = items.filter((i) => i !== item);
    persist();
    renderCards();
    sync();
    if (!items.length) reel.show(idleCell());
    return;
  }

  const { value } = await openDialog({
    eyebrow: item.player,
    title: 'Gacha ulang?',
    content: h('p', { class: 'muted' }, `Ulang dari liga, atau tetap di ${item.league.name} dan putar klubnya saja.`),
    actions: [
      { label: 'Batal', value: 'cancel' },
      { label: 'Klub saja', value: 'club' },
      { label: 'Liga + Klub', value: 'league', variant: 'primary', autofocus: true },
    ],
  }).done;
  if (value !== 'club' && value !== 'league') return; // Esc / backdrop / Batal = no change
  if (value === 'league') item.league = null;
  item.club = null;
  persist();
  renderCards();
  run(item, value);
});

ui.clearAll.addEventListener('click', async () => {
  if (!(await confirmDialog('Hapus semua hasil?', 'Semua player dan klub hasil gacha akan dihapus.', 'Hapus semua'))) return;
  items = [];
  persist();
  renderCards();
  sync();
  reel.show(idleCell());
});

// ---------- boot ----------
const last = items.findLast((i) => i.club);
reel.show(last ? reelCell({ ...last.club, sub: last.league.name }) : idleCell());
renderCards(false);
sync();
