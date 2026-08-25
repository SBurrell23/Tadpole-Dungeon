import { TICK_MS, COLORS, HOST_ID, START_LEN } from './config.js';
import { Game, inflate } from './game.js';
import { generateDungeon } from './map.js';
import { Net } from './net.js';
import { drawRoom, drawMinimap } from './render.js';
import { randomSeed } from './rng.js';

const $ = (sel) => document.querySelector(sel);

const lobby = $('#lobby');
const nameInput = $('#name-input');
const swatches = $('#swatches');
const playBtn = $('#play-btn');
const lobbyError = $('#lobby-error');
const statusEl = $('#status');
const roleEl = $('#role');
const boardBody = $('#board-body');
const canvas = $('#stage');
const ctx = canvas.getContext('2d');
const mini = $('#minimap');
const mctx = mini.getContext('2d');
const toast = $('#toast');

const profile = { name: '', color: COLORS[0] };

// ---------------------------------------------------------------- lobby ----
COLORS.forEach((c, i) => {
  const b = document.createElement('button');
  b.className = 'swatch' + (i === 0 ? ' selected' : '');
  b.style.background = c;
  b.type = 'button';
  b.setAttribute('aria-label', 'colour ' + (i + 1));
  b.addEventListener('click', () => {
    profile.color = c;
    [...swatches.children].forEach((el) => el.classList.remove('selected'));
    b.classList.add('selected');
  });
  swatches.appendChild(b);
});

const savedName = localStorage.getItem('td-name');
const savedColor = localStorage.getItem('td-color');
if (savedName) nameInput.value = savedName;
if (savedColor && COLORS.includes(savedColor)) {
  profile.color = savedColor;
  [...swatches.children].forEach((el, i) => el.classList.toggle('selected', COLORS[i] === savedColor));
}

nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') playBtn.click(); });

playBtn.addEventListener('click', () => {
  const name = nameInput.value.trim().slice(0, 14);
  if (!name) {
    lobbyError.textContent = 'Your tadpole needs a name.';
    nameInput.focus();
    return;
  }
  profile.name = name;
  localStorage.setItem('td-name', name);
  localStorage.setItem('td-color', profile.color);
  lobby.classList.add('hidden');
  playBtn.disabled = true;
  net.start();
});

// -------------------------------------------------------------- game state -
let game = null;          // host only: the authoritative world
let dungeon = null;       // both roles: rebuilt from the seed for rendering
let latest = null;        // most recent wire state
let snakes = [];
let myId = null;
let hostId = HOST_ID;
let viewRoom = null;
let tickTimer = null;
let wasAlive = false;
let toastUntil = 0;

function showToast(text, ms = 1800) {
  toast.textContent = text;
  toast.classList.add('show');
  toastUntil = performance.now() + ms;
}

// ------------------------------------------------------------------ net ----
const net = new Net({
  profile: () => ({ name: profile.name, color: profile.color }),

  onStatus(msg) { statusEl.textContent = msg; },

  onRoleChange() {
    myId = net.myId;
    roleEl.textContent = net.isHost ? 'HOST' : 'guest';
    roleEl.className = net.isHost ? 'role host' : 'role';
  },

  // --- we are the host: own the world and drive the tick loop --------------
  onBecameHost() {
    myId = HOST_ID;
    hostId = HOST_ID;
    const seed = randomSeed();
    if (!game) game = new Game(seed);
    else game.reset(seed);
    game.addPlayer(HOST_ID, profile.name, profile.color, net.bank);
    dungeon = game.dungeon;
    viewRoom = null;
    statusEl.textContent = 'Hosting the pond';
    showToast('You are the host. Fresh dungeon dug!', 2600);
    if (tickTimer) clearInterval(tickTimer);
    tickTimer = setInterval(hostTick, TICK_MS);
    hostTick();
  },

  onHostData(peerId, msg) {
    if (!game || !msg) return;
    if (msg.t === 'join') {
      const name = String(msg.name || 'tadpole').slice(0, 14);
      const color = COLORS.includes(msg.color) ? msg.color : COLORS[0];
      const bank = Number.isFinite(msg.bank) ? Math.max(0, Math.floor(msg.bank)) : 0;
      const isNew = !game.snakes.has(peerId); // joins double as heartbeats
      game.addPlayer(peerId, name, color, bank);
      if (isNew) net.broadcast(game.serialize(Date.now(), HOST_ID));
    } else if (msg.t === 'dir') {
      game.setDir(peerId, msg.d);
    }
  },

  onPeerLeft(peerId) {
    if (game) game.removePlayer(peerId);
  },

  // --- we are a guest: just mirror what the host sends ---------------------
  onClientData(msg) {
    if (!msg || msg.t !== 'state') return;
    applyState(msg);
  },

  onHostLost(iWon) {
    if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }
    // Keep our score so the leaderboard survives the handover.
    const me = snakes.find((s) => s.id === myId);
    net.bank = me ? me.score : net.bank;
    if (!iWon) showToast('Host left. A new host is taking over...', 3000);
  }
});

function hostTick() {
  const now = Date.now();
  game.step(now);
  const state = game.serialize(now, HOST_ID);
  net.broadcast(state);
  applyState(state);
}

function applyState(state) {
  if (!dungeon || dungeon.seed !== state.seed) {
    const hadOne = !!dungeon; // first state on join is not a "reset"
    dungeon = generateDungeon(state.seed);
    viewRoom = null;
    if (hadOne && !net.isHost) showToast('New dungeon generated', 2200);
  }
  latest = state;
  hostId = state.host;
  snakes = inflate(state);
  net.updateRoster(snakes.map((s) => s.id), state.tick);

  const me = snakes.find((s) => s.id === myId);
  if (me && me.alive && me.segs.length) viewRoom = me.segs[0].r;
  if (viewRoom == null && dungeon.roomList.length) viewRoom = dungeon.roomList[0].index;

  if (me) {
    if (wasAlive && !me.alive) showToast('You died! Respawning...', 2200);
    wasAlive = me.alive;
  }
  renderBoard();
}

// ---------------------------------------------------------- leaderboard ----
function fmtTime(ms) {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function renderBoard() {
  const rows = snakes.slice().sort((a, b) => b.score - a.score);
  boardBody.innerHTML = '';
  for (const s of rows) {
    const tr = document.createElement('tr');
    if (s.id === myId) tr.className = 'me';
    const isHost = s.id === hostId;
    tr.innerHTML = `
      <td><span class="dot" style="background:${s.color}"></span>${escapeHtml(s.name)}${isHost ? ' <span class="crown" title="host">HOST</span>' : ''}${s.alive ? '' : ' <span class="ghost">dead</span>'}</td>
      <td class="num">${s.alive ? s.len : '-'}</td>
      <td class="num">${fmtTime(s.timeInPond)}</td>
      <td class="num strong">${s.score}</td>`;
    boardBody.appendChild(tr);
  }
  if (!rows.length) {
    boardBody.innerHTML = '<tr><td colspan="4" class="empty">no tadpoles yet</td></tr>';
  }
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

// ----------------------------------------------------------------- input ---
const KEYS = {
  ArrowUp: 'n', ArrowDown: 's', ArrowLeft: 'w', ArrowRight: 'e',
  w: 'n', s: 's', a: 'w', d: 'e', W: 'n', S: 's', A: 'w', D: 'e'
};

function steer(dir) {
  if (!dir) return;
  if (net.isHost && game) game.setDir(myId, dir);
  else net.sendToHost({ t: 'dir', d: dir });
}

window.addEventListener('keydown', (e) => {
  if (!lobby.classList.contains('hidden')) return;
  const dir = KEYS[e.key];
  if (!dir) return;
  e.preventDefault();
  steer(dir);
});

// swipe controls for touch
let touchStart = null;
canvas.addEventListener('touchstart', (e) => {
  const t = e.changedTouches[0];
  touchStart = { x: t.clientX, y: t.clientY };
}, { passive: true });
canvas.addEventListener('touchend', (e) => {
  if (!touchStart) return;
  const t = e.changedTouches[0];
  const dx = t.clientX - touchStart.x;
  const dy = t.clientY - touchStart.y;
  touchStart = null;
  if (Math.abs(dx) < 18 && Math.abs(dy) < 18) return;
  steer(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'e' : 'w') : (dy > 0 ? 's' : 'n'));
}, { passive: true });

for (const btn of document.querySelectorAll('.dpad button')) {
  btn.addEventListener('click', () => steer(btn.dataset.dir));
}

// ---------------------------------------------------------------- render ---
function resize() {
  const wrap = $('#stage-wrap');
  const rect = wrap.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const size = Math.max(240, Math.min(rect.width, rect.height));
  canvas.width = Math.floor(size * dpr);
  canvas.height = Math.floor(size * dpr);
  canvas.style.width = size + 'px';
  canvas.style.height = size + 'px';

  const mrect = mini.parentElement.getBoundingClientRect();
  const msize = Math.max(120, Math.min(mrect.width - 24, 190));
  mini.width = Math.floor(msize * dpr);
  mini.height = Math.floor(msize * dpr);
  mini.style.width = msize + 'px';
  mini.style.height = msize + 'px';
}
window.addEventListener('resize', resize);
resize();

function frame(now) {
  if (toastUntil && now > toastUntil) {
    toast.classList.remove('show');
    toastUntil = 0;
  }
  if (dungeon && viewRoom != null && latest) {
    const flies = latest.flies.map((f) => ({ r: f[0], x: f[1], y: f[2] }));
    drawRoom(ctx, canvas, dungeon, viewRoom, snakes, flies, myId, now);
    drawMinimap(mctx, mini, dungeon, viewRoom, snakes, flies, myId);
    const me = snakes.find((s) => s.id === myId);
    $('#len-readout').textContent = me && me.alive ? me.len : START_LEN;
    $('#score-readout').textContent = me ? me.score : 0;
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

window.addEventListener('beforeunload', () => net.destroy());

// Handy when poking at a live pond from the console.
window.__td = {
  net,
  steer,
  get game() { return game; },
  get snakes() { return snakes; },
  get dungeon() { return dungeon; },
  get me() { return snakes.find((s) => s.id === myId); }
};
