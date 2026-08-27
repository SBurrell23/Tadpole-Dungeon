import { TICK_MS, COLORS, HOST_ID, START_LEN, DEATH_ANIM_MS } from './config.js';
import { Game, inflate } from './game.js';
import { generateDungeon, PORTAL_COLORS, T_PORTAL } from './map.js';
import { Net } from './net.js';
import { drawRoom, drawMinimap } from './render.js';
import { randomSeed } from './rng.js';
import { AudioKit } from './audio.js';
import { slideSnakes } from './interp.js';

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
const audio = new AudioKit($('#music'));
const audioDialog = $('#audio-dialog');

// ------------------------------------------------------------------ audio --
function bindSlider(input, valueEl, storeKey, fallback, apply) {
  const raw = localStorage.getItem(storeKey);
  const saved = raw === null || raw === '' ? NaN : Number(raw);
  const start = Number.isFinite(saved) && saved >= 0 && saved <= 100 ? saved : fallback;
  input.value = start;
  const sync = () => {
    const pct = Number(input.value);
    valueEl.textContent = pct + '%';
    input.style.setProperty('--fill', pct + '%');
    apply(pct / 100);
    localStorage.setItem(storeKey, String(pct));
  };
  input.addEventListener('input', sync);
  sync();
}
bindSlider($('#music-vol'), $('#music-val'), 'td-music', 45, (v) => audio.setMusicVolume(v));
bindSlider($('#fx-vol'), $('#fx-val'), 'td-fx', 60, (v) => audio.setFxVolume(v));

// Let go of the effects slider and you hear what you just chose; without it
// you would be setting a level you cannot hear until something happens.
$('#fx-vol').addEventListener('change', () => audio.play('eat'));

function openAudio() {
  // A click is a user gesture, which is the only moment a browser will let
  // audio start — so opening the panel is what makes the sliders audible.
  audio.unlock();
  const inGame = lobby.classList.contains('hidden');
  $('#audio-live-note').hidden = !inGame;
  audioDialog.showModal();
}

function closeAudio() {
  audioDialog.close();
}

$('#lobby-audio-btn').addEventListener('click', openAudio);
$('#audio-btn').addEventListener('click', openAudio);
$('#audio-close').addEventListener('click', closeAudio);
$('#audio-done').addEventListener('click', closeAudio);
// clicking the backdrop lands on the dialog element itself
audioDialog.addEventListener('click', (e) => { if (e.target === audioDialog) closeAudio(); });

/*
 * Whenever the dialog opens or closes, forget which keys are held: a key
 * pressed beforehand may have had its keyup swallowed, and a stale entry would
 * steer you somewhere you never asked to go.
 *
 * This watches the `open` attribute rather than listening for the close event,
 * which does not fire reliably, and rather than polling in the render loop,
 * which stops running whenever the page is not being drawn. Escape closes a
 * modal natively without passing through our own close path, and this catches
 * that too.
 */
let audioWasOpen = false;
new MutationObserver(() => {
  if (audioDialog.open === audioWasOpen) return;
  audioWasOpen = audioDialog.open;
  held.length = 0;
}).observe(audioDialog, { attributes: true, attributeFilter: ['open'] });

// ----------------------------------------------------------------- legend --
function svgSwirl(cx, cy, radius, turns) {
  const end = Math.PI * 2 * turns;
  let d = '';
  for (let a = 0; a <= end; a += 0.2) {
    const rr = (a / end) * radius;
    d += (a === 0 ? 'M' : 'L') + (cx + Math.cos(a) * rr).toFixed(2) + ' ' + (cy + Math.sin(a) * rr).toFixed(2) + ' ';
  }
  return d.trim();
}
['#lg-portal-a', '#lg-portal-b'].forEach((sel, i) => {
  const el = $(sel);
  el.setAttribute('d', svgSwirl(10, 10, 8, 1.5));
  el.setAttribute('stroke', PORTAL_COLORS[i]);
});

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
  audio.unlock(); // browsers only allow audio to start inside a gesture
  resize();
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
let toastUntil = 0;
let deathFx = [];  // short-lived pop animations, drawn over the room
let prevSnakes = [];       // the tick before last, to slide out of
let stateAt = 0;           // when the newest tick landed
let tickGap = TICK_MS;     // measured spacing between ticks, for the slide
// last frame of our own tadpole, for working out which sound to play
let prevSelf = { alive: false, fliesEaten: 0, kills: 0, head: null };

/**
 * Somebody just died. The host has already wiped their segments, so the
 * animation keeps its own copy of where the body was a moment ago.
 */
function addDeathFx(gone) {
  if (!gone.segs.length) return;
  const parts = [];
  const count = 18;
  for (let i = 0; i < count; i++) {
    parts.push({
      angle: (Math.PI * 2 * i) / count + Math.random() * 0.5,
      speed: 1.5 + Math.random() * 2.6,
      life: 0.55 + Math.random() * 0.45,
      pale: Math.random() < 0.35
    });
  }
  deathFx.push({
    room: gone.segs[0].r,
    head: gone.segs[0],
    segs: gone.segs.slice(0, 30),
    color: gone.color,
    mine: gone.id === myId,
    start: performance.now(),
    parts
  });
}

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
    game.addPlayer(HOST_ID, profile.name, profile.color);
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
      const isNew = !game.snakes.has(peerId); // joins double as heartbeats
      game.addPlayer(peerId, name, color);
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
  const before = new Map(snakes.map((s) => [s.id, s]));
  // Time the gap between ticks rather than trusting TICK_MS: a guest sees the
  // host's ticks through the network, and they do not arrive evenly.
  const arrived = performance.now();
  if (stateAt) {
    const measured = arrived - stateAt;
    if (measured > 20 && measured < 400) tickGap = tickGap * 0.75 + measured * 0.25;
  }
  stateAt = arrived;
  prevSnakes = [...before.values()];
  snakes = inflate(state);
  for (const s of snakes) {
    const was = before.get(s.id);
    if (was && was.alive && !s.alive) addDeathFx(was);
  }
  net.updateRoster(snakes.map((s) => s.id), state.tick);

  const me = snakes.find((s) => s.id === myId);
  if (me && me.alive && me.segs.length) viewRoom = me.segs[0].r;
  if (viewRoom == null && dungeon.roomList.length) viewRoom = dungeon.roomList[0].index;

  if (me) reactTo(me);
  renderBoard();
}

/** How far through the current tick we are, for the render-side slide. */
function slideAlpha(now) {
  return Math.max(0, Math.min(1, (now - stateAt) / tickGap));
}

/** Turn the change in our own tadpole into toasts and sound effects. */
function reactTo(me) {
  const head = me.segs[0] || null;
  if (me.alive) {
    if (!prevSelf.alive) {
      audio.play('spawn');
    } else {
      // driven by flies rather than length: a tail kill also makes you longer
      if (me.fliesEaten > prevSelf.fliesEaten) audio.play('eat');
      if (me.kills > prevSelf.kills) {
        audio.play('kill');
        showToast('Tail kill! +300 and +5 length', 1800);
      }
      if (head && prevSelf.head && dungeon) {
        const onPortal = dungeon.tile(head.r, head.x, head.y) === T_PORTAL;
        const wasOnPortal = dungeon.tile(prevSelf.head.r, prevSelf.head.x, prevSelf.head.y) === T_PORTAL;
        if (onPortal && !wasOnPortal) audio.play('portal');
        else if (head.r !== prevSelf.head.r) audio.play('door');
      }
    }
  } else if (prevSelf.alive) {
    audio.play('death');
    showToast('You died! Score reset.', 2200);
  }
  prevSelf = {
    alive: me.alive,
    fliesEaten: me.fliesEaten,
    kills: me.kills,
    head: head ? { r: head.r, x: head.x, y: head.y } : null
  };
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
// looked up lower-cased, so Shift+W and ArrowUp both land here
const KEYS = {
  arrowup: 'n', arrowdown: 's', arrowleft: 'w', arrowright: 'e',
  w: 'n', s: 's', a: 'w', d: 'e'
};
const dirForKey = (e) => KEYS[e.key.toLowerCase()];

/**
 * Direction keys currently held, oldest first. You steer with the most recent
 * one, so holding Up and then pressing Left turns you left; letting go of Left
 * while Up is still down hands you straight back to Up.
 */
const held = [];

function steer(dir) {
  if (!dir) return;
  if (net.isHost && game) game.setDir(myId, dir);
  else net.sendToHost({ t: 'dir', d: dir });
}

window.addEventListener('keydown', (e) => {
  if (!lobby.classList.contains('hidden')) return;
  if (audioDialog.open) return; // arrow keys belong to the sliders in there
  const dir = dirForKey(e);
  if (!dir) return;
  e.preventDefault();
  if (e.repeat) return; // auto-repeat must not reshuffle the stack
  const at = held.indexOf(dir);
  if (at >= 0) held.splice(at, 1);
  held.push(dir);
  steer(dir);
});

window.addEventListener('keyup', (e) => {
  const dir = dirForKey(e);
  if (!dir) return;
  const at = held.indexOf(dir);
  if (at < 0) return;
  const wasSteering = at === held.length - 1;
  held.splice(at, 1);
  // letting go of the key you were steering with falls back to whatever else
  // is still down
  if (wasSteering && held.length) steer(held[held.length - 1]);
});

// keys can never be released while the tab is in the background, so drop them
window.addEventListener('blur', () => { held.length = 0; });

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

  // The map fills the width of its card, bounded by the height the rail has
  // left over, so it stays square and never pushes the legend off the panel.
  const panel = mini.parentElement;
  const pstyle = getComputedStyle(panel);
  const inner = panel.clientWidth - parseFloat(pstyle.paddingLeft) - parseFloat(pstyle.paddingRight);
  const railH = $('#right-rail').getBoundingClientRect().height;
  const msize = Math.max(120, Math.min(inner, railH - 96));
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
  if (deathFx.length) {
    deathFx = deathFx.filter((fx) => now - fx.start < DEATH_ANIM_MS);
  }
  if (dungeon && viewRoom != null && latest) {
    const flies = latest.flies.map((f) => ({ r: f[0], x: f[1], y: f[2] }));
    const drawn = slideSnakes(prevSnakes, snakes, dungeon, slideAlpha(now));
    drawRoom(ctx, canvas, dungeon, viewRoom, drawn, flies, myId, now, deathFx);
    drawMinimap(mctx, mini, dungeon, viewRoom, drawn, flies, myId);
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
  audio,
  get game() { return game; },
  get snakes() { return snakes; },
  get deathFx() { return deathFx; },
  slideAlpha,
  get prevSnakes() { return prevSnakes; },
  get dungeon() { return dungeon; },
  get me() { return snakes.find((s) => s.id === myId); }
};
