import {
  WHITE, BLACK, initialState, cloneState, legalSequences, applyMove,
  pipCount, gameResult, describeMove, allInHome,
} from './engine.js';
import { chooseMove } from './ai.js';
import {
  CONTRACT_ADDRESS, contractConfigured, connectWallet, getProvider,
  randomSeed, seedCommitment, diceFromSeed, recordHashOf,
  startMatchOnchain, finishMatchOnchain, fetchPlayerStats, fetchGlobalStats,
  explorerTx, explorerAddress, skinsConfigured, equipSkinOnchain, fetchEquippedSkin,
} from './chain.js';

const $ = (id) => document.getElementById(id);
const HUMAN = WHITE, AI = BLACK;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shortAddr = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : '');
const reducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const MOVE_MS = () => (reducedMotion() ? 0 : (game && game.auto ? 190 : 320)); // checker slide
const AI_PAUSE_MS = () => (reducedMotion() ? 80 : (game && game.auto ? 260 : 430)); // AI move pause
let animating = false;        // input lock while a checker is sliding
let suppressClickUntil = 0;   // swallow the click that follows a drag
let hoverSource = null;       // checker source currently hovered (mouse/pen)

let mode = 'practice';           // 'practice' | 'onchain'
let account = null;
let game = null;                 // current game object or null

// ---------- board skins ----------
// Classic Wood is free/default. Changing skin = one equipSkin tx on Soneium
// (gas only) once BackgammonSkins is deployed and configured in chain.js.
const SKINS = [
  { id: 0, name: 'Classic Wood' },
  { id: 1, name: 'Winter Frost' },
  { id: 2, name: 'Midnight Neon' },
  { id: 3, name: 'Royal Emerald' },
  { id: 4, name: 'Desert Sunset' },
];
let currentSkin = 0;
try {
  const saved = Number(localStorage.getItem('backgammon-arena-skin'));
  if (Number.isInteger(saved) && saved >= 0 && saved < SKINS.length) currentSkin = saved;
} catch {}
let onchainSkin = null; // { skinId, hasEquipped } once read from chain
let skinBusy = false;

function applySkin(id, persist = true) {
  currentSkin = id;
  document.body.dataset.skin = String(id);
  if (persist) { try { localStorage.setItem('backgammon-arena-skin', String(id)); } catch {} }
  document.querySelectorAll('#skinRow .skin-swatch').forEach((b) => {
    const active = Number(b.dataset.skin) === id;
    b.classList.toggle('active', active);
    b.setAttribute('aria-checked', active ? 'true' : 'false');
  });
  const el = $('skinStatus');
  if (el && !skinBusy) {
    el.textContent = skinsConfigured()
      ? `${SKINS[id].name} · change = 1 tx`
      : `${SKINS[id].name} · skins deploy pending`;
  }
}

function renderSkinPicker() {
  const row = $('skinRow');
  if (!row) return;
  row.innerHTML = '';
  for (const skin of SKINS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `skin-swatch skin-swatch-${skin.id}`;
    b.dataset.skin = String(skin.id);
    b.title = skin.id === 0 ? skin.name : `${skin.name} (1 tx to equip)`;
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-label', skin.name);
    b.addEventListener('click', () => selectSkin(skin.id));
    row.appendChild(b);
  }
  applySkin(currentSkin, false);
}

// deps are injectable for tests (mock wallet/tx); real flow uses chain.js.
async function selectSkin(id, deps = {}) {
  if (skinBusy || id === currentSkin) return false;
  const configured = deps.configured !== undefined ? deps.configured : skinsConfigured();
  const status = $('skinStatus');
  if (!configured) {
    if (status) status.textContent = 'Skins deploy pending — Classic stays on.';
    setStatus('Skin change needs the skins contract — deploy pending.');
    return false;
  }
  skinBusy = true;
  try {
    if (!account && !deps.account) await onConnect();
    const from = deps.account || account;
    if (!from) return false;
    const fetchSkin = deps.fetchEquippedSkin || fetchEquippedSkin;
    const chainState = await fetchSkin(from);
    onchainSkin = chainState;
    if (chainState.hasEquipped && chainState.skinId === id) {
      applySkin(id);
      setStatus(`${SKINS[id].name} equipped.`);
      return true;
    }
    if (id === 0 && !chainState.hasEquipped) { // nothing equipped: Classic is free
      applySkin(0);
      setStatus('Classic Wood equipped.');
      return true;
    }
    if (status) status.textContent = `Confirm in wallet — equip ${SKINS[id].name}…`;
    setStatus(`Confirm in wallet — equip ${SKINS[id].name} (1 tx, gas only).`);
    const equip = deps.equipSkinOnchain || equipSkinOnchain;
    const { hash } = await equip(from, id);
    onchainSkin = { skinId: id, hasEquipped: true };
    applySkin(id);
    setStatus(`${SKINS[id].name} equipped onchain.`, 'win');
    if (hash) txLink('Skin equipped', hash);
    return true;
  } catch (err) {
    setStatus(err.message || 'Skin change failed.', 'lose');
    return false;
  } finally {
    skinBusy = false;
    applySkin(currentSkin, false); // refresh status line / active swatch
  }
}

// On wallet connect the chain is the source of truth for the equipped skin.
async function syncSkinFromChain() {
  if (!account || !skinsConfigured() || !getProvider()) return;
  try {
    onchainSkin = await fetchEquippedSkin(account);
    applySkin(onchainSkin.hasEquipped ? onchainSkin.skinId : 0);
  } catch { /* keep local skin */ }
}

// game = { state, phase, dice, candidates, played, turnStart, selected,
//          seed, rollIndex, matchId, record, result, resigned, recorded }

function newGameObject(seed) {
  return {
    state: initialState(),
    phase: 'opening',            // opening|awaitRoll|moving|confirm|aiTurn|over
    auto: false,                 // auto bear-off mode
    autoRunning: false,
    rolling: false,
    turnRecorded: false,
    dice: null,
    candidates: [],
    played: [],
    turnStart: null,
    selected: null,
    diceUsed: [],
    lastMove: null,
    seed: seed || null,
    rollIndex: 0,
    matchId: null,
    result: null,
    resigned: false,
    recorded: false,
    record: {
      game: 'backgammon-arena', version: 1, mode,
      difficulty: $('difficulty').value,
      player: mode === 'onchain' ? account : null,
      startedAt: new Date().toISOString(),
      rolls: [],
    },
  };
}

function rollDice() {
  if (game.seed) return diceFromSeed(game.seed, game.rollIndex++);
  game.rollIndex++;
  return [1 + Math.floor(Math.random() * 6), 1 + Math.floor(Math.random() * 6)];
}

// ---------- rendering ----------
const TOP_POINTS = [12, 13, 14, 15, 16, 17, null, 18, 19, 20, 21, 22, 23, 'offBlack'];
const BOTTOM_POINTS = [11, 10, 9, 8, 7, 6, null, 5, 4, 3, 2, 1, 0, 'offWhite'];

// Every legal next move, keeping die variants apart (bearing off the same
// checker can be legal with two different dice — both variants matter).
function rawNextMoves() {
  if (!game || game.phase !== 'moving') return [];
  const idx = game.played.length;
  const seen = new Map();
  for (const seq of game.candidates) {
    if (seq.length <= idx) continue;
    if (!game.played.every((m, i) => seq[i].from === m.from && seq[i].to === m.to && seq[i].die === m.die)) continue;
    const m = seq[idx];
    seen.set(`${m.from}>${m.to}:${m.die}`, m);
  }
  return [...seen.values()];
}

function nextMoves() {
  const seen = new Map();
  for (const m of rawNextMoves()) {
    const key = `${m.from}>${m.to}`;
    if (!seen.has(key) || m.die < seen.get(key).die) seen.set(key, m);
  }
  return [...seen.values()];
}

function checkerEl(color, count, opts = {}) {
  const el = document.createElement('div');
  el.className = `checker ${color}` + (opts.movable ? ' movable' : '') + (opts.selected ? ' selected' : '');
  if (opts.source !== undefined) el.dataset.checkerSource = String(opts.source);
  if (count > 1 && opts.badge) el.textContent = count;
  return el;
}

function renderBoard() {
  const board = $('board');
  board.innerHTML = '';
  const s = game ? game.state : initialState();
  const moves = nextMoves();
  const movableSources = new Set(moves.map((m) => String(m.from)));
  const last = game ? game.lastMove : null;
  const lastClass = (key) => {
    if (!last) return '';
    if (String(last.from) === key) return ' last-from';
    if (String(last.to) === key) return ' last-to';
    return '';
  };
  const MAX_SHOWN = 7;

  const renderRow = (points, side) => {
    for (const p of points) {
      if (p === null) {
        const who = side === 'top' ? BLACK : WHITE;
        const cell = document.createElement('div');
        cell.className = `bar-cell ${side}` + lastClass(who === HUMAN ? 'bar' : 'bar-ai');
        cell.dataset.cell = `bar-${who}`;
        const n = s.bar[who];
        const label = document.createElement('div');
        label.className = 'cell-label'; label.textContent = 'bar';
        if (side === 'top') cell.appendChild(label);
        const shown = Math.min(n, MAX_SHOWN);
        for (let i = 0; i < shown; i++) {
          const isTop = i === shown - 1;
          cell.appendChild(checkerEl(who, n, {
            badge: isTop && n > MAX_SHOWN,
            source: who === HUMAN ? 'bar' : undefined,
            movable: who === HUMAN && movableSources.has('bar'),
            selected: game && game.selected === 'bar' && who === HUMAN && isTop,
          }));
        }
        if (side === 'bottom') cell.appendChild(label);
        if (who === HUMAN && movableSources.has('bar')) cell.classList.add('has-movable');
        board.appendChild(cell);
        continue;
      }
      if (p === 'offBlack' || p === 'offWhite') {
        const who = p === 'offBlack' ? BLACK : WHITE;
        const cell = document.createElement('div');
        cell.className = `off-cell ${side}` +
          (who === HUMAN ? lastClass('off') : '');
        cell.dataset.cell = `off-${who}`;
        const label = document.createElement('div');
        label.className = 'cell-label'; label.textContent = `off ${s.off[who]}`;
        if (side === 'top') cell.appendChild(label);
        const shown = Math.min(s.off[who], MAX_SHOWN);
        for (let i = 0; i < shown; i++) {
          cell.appendChild(checkerEl(who, s.off[who], { badge: i === shown - 1 && s.off[who] > MAX_SHOWN }));
        }
        if (side === 'bottom') cell.appendChild(label);
        board.appendChild(cell);
        continue;
      }
      const v = s.board[p];
      const cell = document.createElement('div');
      const colorClass = (p % 2 === 0) ? 'turq' : 'cream';
      cell.className = `point ${side} ${colorClass}` +
        (movableSources.has(String(p)) ? ' has-movable' : '') + lastClass(String(p));
      cell.dataset.cell = String(p);
      cell.setAttribute('role', 'gridcell');
      cell.setAttribute('aria-label', `Point ${p + 1}`);
      const num = document.createElement('div');
      num.className = 'num'; num.textContent = p + 1;
      cell.appendChild(num);
      const stack = document.createElement('div');
      const n = Math.abs(v);
      stack.className = 'stack' + (n > 5 ? ' compressed' : '');
      const who = v > 0 ? WHITE : BLACK;
      const shown = Math.min(n, MAX_SHOWN);
      for (let i = 0; i < shown; i++) {
        const isTopChecker = i === shown - 1;
        stack.appendChild(checkerEl(who, n, {
          badge: isTopChecker && n > MAX_SHOWN,
          source: who === HUMAN ? p : undefined,
          movable: who === HUMAN && movableSources.has(String(p)),
          selected: game && String(game.selected) === String(p) && isTopChecker,
        }));
      }
      cell.appendChild(stack);
      board.appendChild(cell);
    }
  };
  renderRow(TOP_POINTS, 'top');
  renderRow(BOTTOM_POINTS, 'bottom');
  applyPreview();

  $('aiPip').textContent = `pip ${pipCount(s, AI)} · off ${s.off[AI]}`;
  $('humanPip').textContent = `pip ${pipCount(s, HUMAN)} · off ${s.off[HUMAN]}`;
  // Turn indicator on the player rows.
  const humanTurn = game && (game.phase === 'moving' || game.phase === 'awaitRoll' || game.phase === 'confirm');
  const aiTurn = game && game.phase === 'aiTurn';
  document.querySelector('.player.human').classList.toggle('active', !!humanTurn);
  document.querySelector('.player.ai').classList.toggle('active', !!aiTurn);
}

// ---------- move animation (FLIP-style flying checker) ----------
function cellEl(key) {
  return $('board').querySelector(`[data-cell="${key}"]`);
}
function topCheckerEl(sourceKey) {
  const els = $('board').querySelectorAll(`[data-checker-source="${sourceKey}"]`);
  return els.length ? els[els.length - 1] : null;
}

// Cell key <-> move source/destination mapping.
function sourceFromCellKey(key) {
  if (key === 'bar-white') return 'bar';
  if (/^\d+$/.test(key)) return Number(key);
  return null;
}
function cellKeyForSource(source) {
  return source === 'bar' ? 'bar-white' : String(source);
}
function cellKeyForDest(to) {
  return to === 'off' ? 'off-white' : String(to);
}

// Hover/selection preview: highlight the previewed checker and glow every
// legal destination for the remaining dice, each with a die-number badge.
// Hover wins while the mouse is over a movable checker; otherwise the
// click-selected checker's preview stays. DOM-only (no re-render), so it
// never disturbs pointer state mid-hover.
function applyPreview() {
  const board = $('board');
  if (!board) return;
  board.querySelectorAll('.die-badge').forEach((b) => b.remove());
  board.querySelectorAll('.dest, .hover-dest, .hover-source').forEach((c) =>
    c.classList.remove('dest', 'hover-dest', 'hover-source'));
  board.querySelectorAll('.checker.hovered').forEach((c) => c.classList.remove('hovered'));
  if (!game || game.phase !== 'moving' || animating || game.auto) return;
  const movable = new Set(rawNextMoves().map((m) => String(m.from)));
  const hovering = hoverSource !== null && movable.has(String(hoverSource));
  const source = previewSource();
  if (source === null) return;
  const srcCell = cellEl(cellKeyForSource(source));
  if (srcCell && hovering) srcCell.classList.add('hover-source');
  const srcChecker = topCheckerEl(String(source));
  if (srcChecker && hovering) srcChecker.classList.add('hovered');
  const byDest = new Map();
  for (const m of rawNextMoves().filter((m) => String(m.from) === String(source))) {
    const key = cellKeyForDest(m.to);
    if (!byDest.has(key)) byDest.set(key, []);
    if (!byDest.get(key).includes(m.die)) byDest.get(key).push(m.die);
  }
  for (const [key, dice] of byDest) {
    const cell = cellEl(key);
    if (!cell) continue;
    cell.classList.add('dest');
    if (hovering) cell.classList.add('hover-dest');
    const badge = document.createElement('span');
    badge.className = 'die-badge';
    badge.textContent = dice.sort((a, b) => b - a).join('/');
    badge.setAttribute('aria-hidden', 'true');
    cell.appendChild(badge);
  }
}
// The checker whose destinations are previewed: hovered one wins, else the
// pre-selected single source.
function previewSource() {
  if (!game || game.phase !== 'moving') return null;
  const movable = new Set(rawNextMoves().map((m) => String(m.from)));
  if (hoverSource !== null && movable.has(String(hoverSource))) return hoverSource;
  if (game.selected !== null && movable.has(String(game.selected))) return game.selected;
  return null;
}

// Center point (board-relative) where a checker landing on `to` should end up.
function landingCenter(to, who) {
  const board = $('board');
  const br = board.getBoundingClientRect();
  const s = game.state;
  let cell, slotFromEdge = 0;
  if (to === 'off') {
    cell = cellEl(`off-${who}`);
    slotFromEdge = Math.min(s.off[who], 6);
  } else if (to === 'bar') {
    cell = cellEl(`bar-${who}`);
    slotFromEdge = Math.min(s.bar[who], 6);
  } else {
    cell = cellEl(String(to));
    const v = s.board[to];
    const own = who === WHITE ? Math.max(v, 0) : Math.max(-v, 0);
    slotFromEdge = Math.min(own, 6); // sits on top of own stack (or replaces blot)
  }
  if (!cell) return null;
  const r = cell.getBoundingClientRect();
  const size = Math.min(r.width * 0.84, 76);
  const isTop = cell.classList.contains('top');
  const x = r.left - br.left + r.width / 2;
  const y = isTop
    ? r.top - br.top + size * (slotFromEdge + 0.5) + 2
    : r.bottom - br.top - size * (slotFromEdge + 0.5) - 2;
  return { x, y, size };
}

function flyChecker(color, fromRect, toCenter, boardRect) {
  const el = document.createElement('div');
  el.className = `checker ${color} flying`;
  const size = fromRect.width;
  el.style.width = `${size}px`;
  el.style.height = `${size}px`;
  el.style.left = `${fromRect.left - boardRect.left}px`;
  el.style.top = `${fromRect.top - boardRect.top}px`;
  $('board').appendChild(el);
  const dx = toCenter.x - (fromRect.left - boardRect.left + size / 2);
  const dy = toCenter.y - (fromRect.top - boardRect.top + size / 2);
  // Force reflow so the transition runs from the start position.
  void el.getBoundingClientRect();
  el.style.transform = `translate(${dx}px, ${dy}px) scale(1.06)`;
  return el;
}

// Animate `move` for `who`, then apply it to the state and re-render.
// A hit blot flies to the bar at the same time.
async function animateAndApply(who, move) {
  const board = $('board');
  const duration = MOVE_MS();
  const apply = () => {
    game.state = applyMove(game.state, who, move);
    game.lastMove = { from: move.from, to: move.to, who };
    renderBoard();
  };
  if (!duration || typeof board.getBoundingClientRect !== 'function') { apply(); return; }
  const boardRect = board.getBoundingClientRect();
  if (!boardRect.width) { apply(); return; } // headless / hidden: no geometry

  const srcEl = who === HUMAN
    ? topCheckerEl(String(move.from))
    : (() => {
        const cell = move.from === 'bar' ? cellEl(`bar-${who}`) : cellEl(String(move.from));
        const cs = cell ? cell.querySelectorAll('.checker') : [];
        return cs.length ? cs[cs.length - 1] : null;
      })();
  const dest = landingCenter(move.to, who);
  if (!srcEl || !dest) { apply(); return; }

  const srcRect = srcEl.getBoundingClientRect();
  srcEl.style.visibility = 'hidden';
  flyChecker(who, srcRect, dest, boardRect);

  if (move.hit) {
    const foe = who === HUMAN ? AI : HUMAN;
    const destCell = cellEl(String(move.to));
    const blot = destCell ? destCell.querySelector('.checker') : null;
    const barCenter = landingCenter('bar', foe);
    if (blot && barCenter) {
      const blotRect = blot.getBoundingClientRect();
      blot.style.visibility = 'hidden';
      flyChecker(foe, blotRect, barCenter, boardRect);
    }
  }
  await sleep(duration + 20);
  apply(); // re-render also removes the flying clones
}

const PIP_MAP = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
// Shows the full roll (doubles = four dice); dice already spent this turn
// are dimmed with a check so remaining moves are obvious at a glance.
function renderDice(dice, who, rolling = false) {
  const zone = $('diceZone');
  zone.innerHTML = '';
  zone.className = 'dice-center' + (dice ? (who === AI ? ' ai' : ' human') : '');
  if (!dice) return;
  const group = document.createElement('div');
  group.className = 'dice-group';
  const shown = dice[0] === dice[1] ? [dice[0], dice[0], dice[0], dice[0]] : dice.slice();
  const used = game && game.dice && dice === game.dice ? game.diceUsed.slice() : [];
  shown.forEach((d, i) => {
    const die = document.createElement('div');
    const spentIdx = used.indexOf(d);
    const spent = spentIdx !== -1;
    if (spent) used.splice(spentIdx, 1);
    die.className = 'die' + (who === AI ? ' ai' : '') + (rolling ? ' rolling' : '') + (spent ? ' used' : '');
    die.style.animationDelay = `${i * 70}ms`;
    die.style.setProperty('--rot', `${(i % 2 ? -1 : 1) * (8 + i * 5)}deg`);
    die.setAttribute('aria-label', spent ? `${d}, used` : `${d}`);
    for (let j = 0; j < 9; j++) {
      const pip = document.createElement('i');
      if (PIP_MAP[d].includes(j)) pip.style.visibility = 'visible';
      die.appendChild(pip);
    }
    group.appendChild(die);
  });
  zone.appendChild(group);
  if (game && dice === game.dice && (game.phase === 'moving' || game.phase === 'aiTurn' || game.phase === 'confirm')) {
    const left = shown.length - game.diceUsed.length;
    const label = document.createElement('span');
    label.className = 'dice-label';
    label.textContent = game.phase === 'confirm' ? 'confirm \u2193'
      : left > 0 ? `${left} left` : 'done';
    zone.appendChild(label);
  }
}

function setStatus(text, cls = '') {
  const el = $('status');
  el.textContent = text;
  el.className = 'status' + (cls ? ' ' + cls : '');
}

// Gentle feedback for a tap that can't move: hint text + a small shake.
function invalidTapHint() {
  const el = $('status');
  el.classList.remove('shake');
  void el.offsetWidth;
  el.classList.add('shake');
  if (game && game.dice) {
    setStatus(`Can't move with ${game.dice.join('-')}.`);
    el.classList.add('shake');
  }
}

function logMove(who, dice, movesText) {
  const li = document.createElement('li');
  li.innerHTML = `<strong>${who === HUMAN ? 'You' : 'AI'}</strong> rolled ${dice.join('-')}` +
    (movesText ? `: ${movesText}` : ' — no legal move');
  $('moveLog').appendChild(li);
  $('moveLog').scrollTop = $('moveLog').scrollHeight;
}

function refreshControls() {
  const inGame = game && game.phase !== 'over';
  // Difficulty is chosen before the game starts, then locked until it ends.
  const diff = $('difficulty');
  if (diff) {
    diff.disabled = !!inGame;
    diff.title = inGame ? 'Locked during the game' : '';
  }
  $('rollBtn').disabled = !(game && game.phase === 'awaitRoll' && !game.auto && !game.rolling);
  $('confirmBtn').hidden = !(game && game.phase === 'confirm' && !game.auto);
  updateAutoButton();
  $('undoBtn').disabled = !(game && !game.auto &&
    (game.phase === 'moving' || game.phase === 'confirm') && game.played.length > 0);
  $('resignBtn').disabled = !inGame;
  $('newGameBtn').textContent = 'New game';
  $('copyRecordBtn').hidden = !(game && game.phase === 'over');
  const finishBtn = $('finishOnchainBtn');
  finishBtn.hidden = !(mode === 'onchain' && game && game.phase === 'over' && game.matchId !== null && !game.recorded);
  $('startOnchainBtn').disabled = !contractConfigured() || (game && game.phase !== 'over' && mode === 'onchain' && game.matchId !== null);
}

// ---------- auto bear-off ----------
// Auto is offered only in a pure race home: every human checker is in the
// home board (or already off) and no AI checker can hit — none inside the
// human home board and none on the bar (bar entry lands in that home board).
function canAutoBearOff() {
  if (!game || game.phase === 'over' || game.state.off[HUMAN] >= 15) return false;
  const s = game.state;
  if (!allInHome(s, HUMAN)) return false;
  if (s.bar[AI] > 0) return false;
  for (let i = 0; i <= 5; i++) if (s.board[i] < 0) return false;
  return true;
}

function updateAutoButton() {
  const btn = $('autoBtn');
  if (!btn) return;
  const show = !!game && game.phase !== 'over' && (canAutoBearOff() || game.auto);
  btn.hidden = !show;
  btn.textContent = game && game.auto ? 'Auto ON' : 'Auto';
  btn.classList.toggle('active', !!(game && game.auto));
  btn.setAttribute('aria-pressed', game && game.auto ? 'true' : 'false');
}

// Bear-off position quality: most checkers off, fewest pips, no gaps in the
// home board, no wasteful stacks.
function bearOffScore(s) {
  let score = s.off[HUMAN] * 120 - pipCount(s, HUMAN) * 4;
  let checkerAbove = false;
  for (let i = 5; i >= 0; i--) {
    const n = Math.max(s.board[i], 0);
    if (n > 0) {
      checkerAbove = true;
      if (n > 3) score -= (n - 3) * 2;
    } else if (checkerAbove) {
      score -= 6; // gap below occupied points wastes future dice
    }
  }
  return score;
}

// Best legal completion of the current human turn (candidates already enforce
// maximal dice use), scored as a bear-off race. Exact bear-offs are preferred
// over overshoot waste.
function chooseAutoCompletion() {
  const idx = game.played.length;
  let best = null;
  for (const seq of game.candidates) {
    if (!game.played.every((m, i) => seq[i] && seq[i].from === m.from && seq[i].to === m.to && seq[i].die === m.die)) continue;
    let state = game.state;
    let bonus = 0;
    for (const m of seq.slice(idx)) {
      state = applyMove(state, HUMAN, m);
      if (m.to === 'off') bonus += m.die === m.from + 1 ? 4 : -(m.die - (m.from + 1)) * 2;
    }
    const score = bearOffScore(state) + bonus;
    if (!best || score > best.score) best = { moves: seq.slice(idx), score };
  }
  return best ? best.moves : [];
}

// Play `moves` for the human with animation. Returns false if auto was
// toggled off (or the game changed) mid-sequence.
async function executeAutoMoves(moves) {
  const g = game;
  for (const move of moves) {
    if (game !== g || !game.auto || game.phase === 'over') return false;
    animating = true;
    game.selected = null;
    renderBoard();
    await animateAndApply(HUMAN, move);
    animating = false;
    if (game !== g) return false;
    game.played.push(move);
    game.diceUsed.push(move.die);
    renderDice(game.dice, HUMAN);
    refreshControls();
    await sleep(reducedMotion() ? 30 : 130);
  }
  return game === g && game.auto;
}

function recordHumanTurn() {
  if (!game || game.turnRecorded) return;
  game.turnRecorded = true;
  logMove(HUMAN, game.dice, game.played.map((m) => describeMove(HUMAN, m)).join(' '));
  game.record.rolls.push({
    turn: HUMAN, dice: game.dice,
    moves: game.played.map((m) => describeMove(HUMAN, m)),
  });
}

// Human turn is finished (dice used up or no legal move): record it and hand
// over. Used by the Confirm button and by auto mode (auto-confirm).
async function finishHumanTurnAndPass() {
  recordHumanTurn();
  renderBoard(); refreshControls();
  if (checkOver()) return;
  await nextTurn(HUMAN);
}

function enterConfirm() {
  game.phase = 'confirm';
  game.selected = null;
  setStatus(game.played.length ? 'Confirm?' : `No move with ${game.dice.join('-')} — Confirm to pass.`);
  renderBoard(); renderDice(game.dice, HUMAN); refreshControls();
  try { $('confirmBtn').focus({ preventScroll: true }); } catch {}
}

async function confirmTurn() {
  if (!game || game.phase !== 'confirm' || animating) return;
  game.phase = 'aiTurn'; // block double-confirm / board input immediately
  refreshControls();
  await finishHumanTurnAndPass();
}

// After a manual move leaves no legal moves: game over, auto-confirm, or
// wait for the player's Confirm.
async function humanTurnExhausted() {
  if (gameResult(game.state)) {
    recordHumanTurn();
    checkOver();
    return;
  }
  if (game.auto) { await finishHumanTurnAndPass(); return; }
  enterConfirm();
}

async function autoPlayHumanTurn() {
  if (!game || game.autoRunning) return;
  game.autoRunning = true;
  const moves = chooseAutoCompletion();
  const completed = await executeAutoMoves(moves);
  // Release the guard before handing the turn over: the AI turn and the next
  // auto human turn run inside humanTurnExhausted(), and must not see a
  // stale "already running" flag.
  if (game) game.autoRunning = false;
  if (!game || game.phase === 'over') return;
  if (!completed) { // toggled off mid-turn: hand control back
    if (nextMoves().length) {
      game.phase = 'moving';
      preselectIfSingleSource();
      setStatus('Your move.');
      renderBoard(); renderDice(game.dice, HUMAN); refreshControls();
    } else {
      await humanTurnExhausted();
    }
    return;
  }
  setStatus('Auto…');
  await humanTurnExhausted();
}

async function doHumanRoll() {
  if (!game || game.phase !== 'awaitRoll' || game.rolling || animating) return;
  const g = game;
  game.rolling = true;
  refreshControls();
  setStatus('Rolling…');
  const dice = rollDice();
  renderDice(dice, HUMAN, true);
  await sleep(reducedMotion() ? 150 : 500);
  if (game !== g) return;
  game.rolling = false;
  await playTurn(HUMAN, dice);
}

function setAutoMode(on) {
  if (!game || game.phase === 'over') return;
  if (on && !canAutoBearOff()) return;
  game.auto = on;
  updateAutoButton();
  refreshControls();
  if (!on) {
    if (game.phase === 'awaitRoll') setStatus('Your turn — Roll.');
    else if (game.phase === 'moving') setStatus('Your move.');
    return;
  }
  setStatus('Auto on.');
  if (game.phase === 'awaitRoll') {
    const g = game;
    sleep(reducedMotion() ? 120 : 380).then(() => {
      if (game === g && game.auto && game.phase === 'awaitRoll') doHumanRoll();
    });
  } else if (game.phase === 'moving') {
    autoPlayHumanTurn();
  } else if (game.phase === 'confirm') {
    confirmTurn();
  }
  // aiTurn / opening: auto takes over when the human turn arrives.
}

// ---------- game flow ----------
async function startGame(seed) {
  game = newGameObject(seed);
  const g = game;
  $('moveLog').innerHTML = '';
  renderBoard();
  refreshControls();
  setStatus('Opening roll…');
  await sleep(500);
  if (game !== g) return;
  let dice = rollDice();
  while (dice[0] === dice[1]) {
    renderDice(dice, HUMAN, true);
    setStatus(`Tie ${dice[0]}-${dice[1]} — again.`);
    await sleep(900);
    if (game !== g) return;
    dice = rollDice();
  }
  const starter = dice[0] > dice[1] ? HUMAN : AI;
  renderDice(dice, starter, true);
  setStatus(starter === HUMAN ? `You start · ${dice.join('-')}` : `AI starts · ${dice.join('-')}`);
  await sleep(800);
  if (game !== g) return;
  await playTurn(starter, dice);
}

async function playTurn(who, dice) {
  game.dice = dice;
  game.diceUsed = [];
  game.turnStart = cloneState(game.state);
  game.played = [];
  game.selected = null;
  game.candidates = legalSequences(game.state, who, dice);
  game.turnRecorded = false;
  suppressClickUntil = 0;
  hoverSource = null;
  const maxMoves = game.candidates[0] ? game.candidates[0].length : 0;

  if (maxMoves === 0) {
    if (who === HUMAN && !game.auto) {
      // Player confirms the pass before the AI rolls.
      enterConfirm();
      return;
    }
    if (who === HUMAN) recordHumanTurn();
    else {
      logMove(who, dice, '');
      game.record.rolls.push({ turn: who, dice, moves: [] });
    }
    setStatus(who === HUMAN ? `No move · ${dice.join('-')}` : `AI: no move · ${dice.join('-')}`);
    renderBoard(); renderDice(dice, who); refreshControls();
    await sleep(reducedMotion() ? 500 : 1100);
    return nextTurn(who);
  }

  if (who === AI) {
    game.phase = 'aiTurn';
    setStatus(`AI · ${dice.join('-')}`);
    renderBoard(); renderDice(dice, AI); refreshControls();
    const { sequence } = chooseMove(game.state, AI, dice, game.record.difficulty);
    await sleep(AI_PAUSE_MS());
    const g = game;
    for (const m of sequence) {
      if (game !== g || game.phase === 'over') return;
      animating = true;
      await animateAndApply(AI, m);
      animating = false;
      game.diceUsed.push(m.die);
      renderDice(dice, AI);
      setStatus(`AI: ${describeMove(AI, m)}${m.hit ? ' — hit!' : ''}`);
      await sleep(AI_PAUSE_MS());
    }
    logMove(AI, dice, sequence.map((m) => describeMove(AI, m)).join(' '));
    game.record.rolls.push({ turn: AI, dice, moves: sequence.map((m) => describeMove(AI, m)) });
    if (checkOver()) return;
    return nextTurn(AI);
  }

  game.phase = 'moving';
  if (game.auto) {
    if (!canAutoBearOff()) {
      game.auto = false;
      updateAutoButton();
      setStatus('Your move.');
    } else {
      setStatus(`Auto · ${dice.join('-')}`);
      renderBoard(); renderDice(dice, HUMAN); refreshControls();
      await autoPlayHumanTurn();
      return;
    }
  }
  preselectIfSingleSource();
  const total = dice[0] === dice[1] ? 4 : 2;
  setStatus(`Your move · ${dice.join('-')}`);
  renderBoard(); renderDice(dice, HUMAN); refreshControls();
}

function preselectIfSingleSource() {
  const sources = new Set(nextMoves().map((m) => String(m.from)));
  if (sources.size === 1) {
    const only = [...sources][0];
    game.selected = only === 'bar' ? 'bar' : Number(only);
  }
}

async function nextTurn(prev) {
  if (!game || game.phase === 'over') return;
  const who = prev === HUMAN ? AI : HUMAN;
  if (who === HUMAN) {
    game.phase = 'awaitRoll';
    game.dice = null;
    game.diceUsed = [];
    renderDice(null);
    if (game.auto && !canAutoBearOff()) {
      game.auto = false;
      setStatus('Your turn — Roll.');
    } else {
      setStatus(game.auto ? 'Auto…' : 'Your turn — Roll.');
    }
    renderBoard(); refreshControls();
    if (game.auto) {
      const g = game;
      await sleep(reducedMotion() ? 150 : 420);
      if (game === g && game.auto && game.phase === 'awaitRoll') await doHumanRoll();
    }
  } else {
    game.phase = 'aiTurn';
    setStatus('AI…');
    renderBoard(); refreshControls();
    await sleep(reducedMotion() ? 250 : 650);
    const dice = rollDice();
    renderDice(dice, AI, true);
    setStatus('AI rolling…');
    await sleep(reducedMotion() ? 200 : 550);
    await playTurn(AI, dice);
  }
}

// Single click/tap on a movable checker: move it immediately with the
// HIGHER remaining die that legally moves it (lower die if higher blocked).
// Raw moves keep die variants apart for bear-off overshoots.
function performHigherDieMove(from) {
  if (!game || game.phase !== 'moving' || animating || game.auto) return false;
  const options = rawNextMoves()
    .filter((m) => String(m.from) === String(from))
    .sort((a, b) => b.die - a.die);
  if (!options.length) return false;
  hoverSource = null;
  game.selected = from;
  performHumanMove(options[0]);
  return true;
}

// Whole point column (or bar / off tray) is the tap target.
// 1) Clicking a highlighted destination moves the previewed checker there
//    with that destination's die (so the lower die stays choosable).
// 2) Clicking a movable checker moves it with the higher die.
// A destination click never also triggers a checker move: step 1 returns.
function handleCellClick(key) {
  if (Date.now() < suppressClickUntil) return;
  if (!game || game.phase !== 'moving' || animating || game.auto) return;
  const preview = previewSource();
  if (preview !== null && String(key) !== String(preview)) {
    const destMoves = rawNextMoves()
      .filter((m) => String(m.from) === String(preview) && String(m.to) === String(key))
      .sort((a, b) => b.die - a.die);
    if (destMoves.length) { hoverSource = null; performHumanMove(destMoves[0]); return; }
  }
  if (key !== 'off' && rawNextMoves().some((m) => String(m.from) === String(key))) {
    performHigherDieMove(key);
    return;
  }
  invalidTapHint();
}

async function performHumanMove(move) {
  if (!game || game.phase !== 'moving' || animating) return;
  const g = game;
  hoverSource = null;
  animating = true;
  game.selected = null;
  renderBoard();
  await animateAndApply(HUMAN, move);
  animating = false;
  if (game !== g) return;
  game.played.push(move);
  game.diceUsed.push(move.die);
  renderDice(game.dice, HUMAN);
  refreshControls();

  const remaining = nextMoves();
  if (remaining.length > 0) {
    preselectIfSingleSource();
    const left = (game.dice[0] === game.dice[1] ? 4 : 2) - game.diceUsed.length;
    setStatus(`${describeMove(HUMAN, move)}${move.hit ? ' — hit!' : ''} ${left} move${left > 1 ? 's' : ''} left.`);
    renderBoard(); refreshControls();
    return;
  }
  // Dice used up: wait for the player's Confirm before the AI rolls
  // (auto mode confirms automatically; a finished game ends immediately).
  if (game === g) await humanTurnExhausted();
}

// ---------- board input: hover preview, single click, optional drag ----------
// IMPORTANT: pointer capture is taken ONLY once a press has moved past the
// drag threshold. Capturing on pointerdown retargets the following click to
// #board in real browsers, so cell clicks never fire and the player is
// forced to drag (the v1.2 bug). A press with <7px movement is a click,
// handled by the delegated board click listener.
let drag = null; // { source, pointerId, startX, startY, active, clone, dests }
const DRAG_THRESHOLD_PX = 7;

function cellFromEvent(e) {
  return e.target && e.target.closest ? e.target.closest('[data-cell]') : null;
}

function boardPointerDown(e) {
  if (!game || game.phase !== 'moving' || animating || game.auto) return;
  if (e.isPrimary === false) return;
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  const cell = cellFromEvent(e);
  if (!cell) return;
  const source = sourceFromCellKey(cell.dataset.cell);
  if (source === null) return;
  if (!nextMoves().some((m) => String(m.from) === String(source))) return;
  // Candidate only — no capture, no preventDefault: a plain click must be
  // free to fire click on the cell.
  drag = { source, pointerId: e.pointerId, startX: e.clientX, startY: e.clientY,
           active: false, clone: null, dests: [] };
}

function boardPointerMove(e) {
  if (!drag || e.pointerId !== drag.pointerId) return;
  const dx = e.clientX - drag.startX, dy = e.clientY - drag.startY;
  if (!drag.active) {
    if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return; // still a click, not a drag
    // Real drag starting: NOW capture, so moves keep tracking outside cells.
    drag.active = true;
    hoverSource = null;
    game.selected = drag.source;
    applyPreview(); // glows destinations + die badges for the drag source
    const seen = new Set();
    for (const m of nextMoves().filter((m) => String(m.from) === String(drag.source))) {
      const cellKey = cellKeyForDest(m.to);
      const cell = cellEl(cellKey);
      if (!cell || seen.has(cellKey)) continue;
      seen.add(cellKey);
      drag.dests.push({ key: m.to, cell, move: m });
    }
    try { $('board').setPointerCapture(e.pointerId); } catch {}
    const srcEl = topCheckerEl(String(drag.source));
    if (srcEl) {
      srcEl.classList.add('selected');
      const r = srcEl.getBoundingClientRect();
      const clone = document.createElement('div');
      clone.className = 'checker white dragging';
      clone.style.width = `${r.width}px`;
      clone.style.height = `${r.height}px`;
      clone.style.left = `${r.left}px`;
      clone.style.top = `${r.top}px`;
      document.body.appendChild(clone);
      drag.clone = clone;
      drag.cloneOffset = { x: e.clientX - r.left, y: e.clientY - r.top };
      srcEl.style.visibility = 'hidden';
      drag.srcEl = srcEl;
    }
  }
  if (drag.clone) {
    drag.clone.style.transform =
      `translate(${e.clientX - drag.cloneOffset.x - parseFloat(drag.clone.style.left)}px,` +
      `${e.clientY - drag.cloneOffset.y - parseFloat(drag.clone.style.top)}px) scale(1.12)`;
  }
  for (const d of drag.dests) {
    const r = d.cell.getBoundingClientRect();
    const over = e.clientX >= r.left - 6 && e.clientX <= r.right + 6 &&
                 e.clientY >= r.top - 6 && e.clientY <= r.bottom + 6;
    d.cell.classList.toggle('dest-over', over);
  }
}

function boardPointerUp(e) {
  if (!drag || e.pointerId !== drag.pointerId) return;
  const wasActive = drag.active;
  const dests = drag.dests;
  if (drag.clone) drag.clone.remove();
  drag = null;
  if (!wasActive) return; // plain click: the click handler deals with it
  suppressClickUntil = Date.now() + 400; // swallow the click after a drag
  const hit = dests.find((d) => {
    const r = d.cell.getBoundingClientRect();
    return e.clientX >= r.left - 10 && e.clientX <= r.right + 10 &&
           e.clientY >= r.top - 10 && e.clientY <= r.bottom + 10;
  });
  if (hit) {
    performHumanMove(hit.move);
  } else {
    // Dropped elsewhere: cancel cleanly, keep the checker selected.
    renderBoard();
    setStatus('Your move.');
  }
}

function boardPointerCancel(e) {
  if (!drag || (e.pointerId !== undefined && e.pointerId !== drag.pointerId)) return;
  const wasActive = drag.active;
  if (drag.clone) drag.clone.remove();
  drag = null;
  if (wasActive) renderBoard();
}

// Hover preview (fine pointers only; touch uses single tap).
function boardPointerOver(e) {
  if (drag && drag.active) return;
  if (e.buttons) return;
  if (e.pointerType && e.pointerType !== 'mouse' && e.pointerType !== 'pen') return;
  if (window.matchMedia && !window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
  if (!game || game.phase !== 'moving' || animating || game.auto) {
    if (hoverSource !== null) { hoverSource = null; applyPreview(); }
    return;
  }
  const cell = cellFromEvent(e);
  if (!cell) return;
  const source = sourceFromCellKey(cell.dataset.cell);
  const movable = source !== null &&
    rawNextMoves().some((m) => String(m.from) === String(source));
  if (movable) {
    if (String(hoverSource) !== String(source)) {
      hoverSource = source;
      applyPreview();
    }
    return;
  }
  // Keep the preview while hovering one of its destinations; clear otherwise
  // (a click-selected checker's preview then takes over again).
  if (hoverSource !== null) {
    const overDest = rawNextMoves().some((m) =>
      String(m.from) === String(hoverSource) && cellKeyForDest(m.to) === cell.dataset.cell);
    if (!overDest) { hoverSource = null; applyPreview(); }
  }
}

function boardPointerLeave() {
  if (hoverSource !== null) { hoverSource = null; applyPreview(); }
}

// Delegated click: works regardless of re-renders, and (unlike per-cell
// listeners) still receives clicks whose target is a checker/badge child.
function boardClick(e) {
  if (Date.now() < suppressClickUntil) return;
  const cell = cellFromEvent(e);
  if (!cell) return;
  const key = cell.dataset.cell;
  if (key === 'bar-white') handleCellClick('bar');
  else if (key === 'off-white') handleCellClick('off');
  else if (/^\d+$/.test(key)) handleCellClick(Number(key));
  // bar-black / off-black: not the player's, ignore.
}

function checkOver() {
  const result = gameResult(game.state);
  if (!result) return false;
  endGame(result);
  return true;
}

function endGame(result) {
  game.phase = 'over';
  game.result = result;
  game.record.result = {
    winner: result.winner === HUMAN ? 'player' : 'ai',
    points: result.points,
    gammon: !!result.gammon, backgammon: !!result.backgammon,
    resigned: game.resigned,
  };
  if (game.seed) game.record.seed = game.seed;
  const kind = result.backgammon ? ' Backgammon!' : result.gammon ? ' Gammon!' : '';
  if (result.winner === HUMAN) {
    setStatus(`You win ${result.points} point${result.points > 1 ? 's' : ''}.${kind}` +
      (mode === 'onchain' && game.matchId !== null ? ' Record it onchain.' : ''), 'win');
  } else {
    setStatus(`AI wins ${result.points} point${result.points > 1 ? 's' : ''}.${kind}` +
      (mode === 'onchain' && game.matchId !== null ? ' Record it onchain.' : ''), 'lose');
  }
  if (mode === 'practice') savePracticeResult(result.winner === HUMAN);
  renderBoard(); refreshControls();
}

// ---------- practice stats ----------
function practiceStats() {
  try { return JSON.parse(localStorage.getItem('backgammon-arena-practice') || '{"w":0,"l":0,"streak":0}'); }
  catch { return { w: 0, l: 0, streak: 0 }; }
}
function savePracticeResult(won) {
  const s = practiceStats();
  if (won) { s.w++; s.streak++; } else { s.l++; s.streak = 0; }
  try { localStorage.setItem('backgammon-arena-practice', JSON.stringify(s)); } catch {}
  renderPracticeStats();
}
function renderPracticeStats() {
  const s = practiceStats();
  $('practiceStats').textContent = `${s.w}W – ${s.l}L · streak ${s.streak}`;
}

// ---------- onchain ----------
function txLink(label, hash) {
  const a = document.createElement('a');
  a.href = explorerTx(hash); a.target = '_blank'; a.rel = 'noopener';
  a.textContent = `${label}: ${hash.slice(0, 10)}…`;
  $('txLinks').appendChild(a);
}

async function refreshOnchainStats() {
  if (!contractConfigured() || !account || !getProvider()) return;
  try {
    const [me, global] = await Promise.all([fetchPlayerStats(account), fetchGlobalStats()]);
    $('onchainStats').textContent =
      `${me.wins}W – ${me.losses}L · streak ${me.winStreak} · ${global.finished} matches · ${global.players} players`;
  } catch { /* stats are best-effort */ }
}

async function onConnect() {
  try {
    account = await connectWallet();
    $('connectBtn').textContent = shortAddr(account);
    setStatus(`Connected ${shortAddr(account)}`);
    refreshOnchainStats();
    syncSkinFromChain();
  } catch (err) {
    setStatus(err.message, 'lose');
  }
}

async function onStartOnchain() {
  if (!contractConfigured()) return;
  try {
    if (!account) await onConnect();
    if (!account) return;
    $('startOnchainBtn').disabled = true;
    setStatus('Confirm in wallet — start match…');
    const seed = randomSeed();
    const { hash, matchId } = await startMatchOnchain(account, 0, seedCommitment(seed));
    $('txLinks').innerHTML = '';
    txLink('Match started', hash);
    const playing = startGame(seed); // creates `game` synchronously
    game.matchId = matchId;
    game.record.matchId = matchId.toString();
    game.record.player = account;
    refreshControls();
    await playing;
  } catch (err) {
    setStatus(err.message || 'Start transaction failed.', 'lose');
    refreshControls();
  }
}

async function onFinishOnchain() {
  if (!game || game.matchId === null || !game.result) return;
  try {
    $('finishOnchainBtn').disabled = true;
    setStatus('Confirm in wallet — record result…');
    const won = game.result.winner === HUMAN;
    const { hash } = await finishMatchOnchain(
      account, game.matchId, won, game.result.points,
      recordHashOf(game.record), game.seed
    );
    game.recorded = true;
    txLink('Result recorded', hash);
    setStatus('Result recorded ✓', 'win');
    refreshControls();
    refreshOnchainStats();
  } catch (err) {
    setStatus(err.message || 'Record transaction failed.', 'lose');
    $('finishOnchainBtn').disabled = false;
  }
}

// ---------- wiring ----------
function setMode(next) {
  mode = next;
  $('modePractice').classList.toggle('active', mode === 'practice');
  $('modeOnchain').classList.toggle('active', mode === 'onchain');
  $('practicePanel').hidden = mode !== 'practice';
  $('onchainPanel').hidden = mode !== 'onchain';
  if (mode === 'onchain' && !contractConfigured()) {
    const notice = $('contractNotice');
    notice.hidden = false;
    notice.textContent = 'Registry not deployed yet.';
  }
  refreshControls();
  refreshOnchainStats();
}

$('modePractice').addEventListener('click', () => setMode('practice'));
$('modeOnchain').addEventListener('click', () => setMode('onchain'));
$('connectBtn').addEventListener('click', onConnect);
$('startOnchainBtn').addEventListener('click', onStartOnchain);
$('finishOnchainBtn').addEventListener('click', onFinishOnchain);
$('newGameBtn').addEventListener('click', () => { setMode('practice'); startGame(null); });
$('rollBtn').addEventListener('click', () => doHumanRoll());
$('confirmBtn').addEventListener('click', () => confirmTurn());
$('autoBtn').addEventListener('click', () => {
  if (game) setAutoMode(!game.auto);
});
// Board input: hover preview, single click, optional drag.
// Pointer capture is taken only once a drag actually starts (see above).
$('board').addEventListener('pointerdown', boardPointerDown);
$('board').addEventListener('pointermove', boardPointerMove);
$('board').addEventListener('pointerup', boardPointerUp);
$('board').addEventListener('pointercancel', boardPointerCancel);
$('board').addEventListener('pointerover', boardPointerOver);
$('board').addEventListener('pointerleave', boardPointerLeave);
$('board').addEventListener('click', boardClick);
// A press released outside the board must not leave a stale drag candidate.
window.addEventListener('pointerup', () => { if (drag && !drag.active) drag = null; });
window.addEventListener('pointercancel', () => { if (drag && !drag.active) drag = null; });
$('undoBtn').addEventListener('click', () => {
  if (!game || game.auto || (game.phase !== 'moving' && game.phase !== 'confirm') ||
      !game.played.length || animating) return;
  game.phase = 'moving'; // undoing from the confirm step reopens the turn
  // Undo just the last move: replay the rest of the turn from its start.
  game.played.pop();
  game.diceUsed.pop();
  game.state = cloneState(game.turnStart);
  for (const m of game.played) game.state = applyMove(game.state, HUMAN, m);
  game.lastMove = game.played.length
    ? { from: game.played[game.played.length - 1].from, to: game.played[game.played.length - 1].to, who: HUMAN }
    : null;
  game.selected = null;
  hoverSource = null;
  preselectIfSingleSource();
  setStatus('Undone.');
  renderBoard(); renderDice(game.dice, HUMAN); refreshControls();
});
$('resignBtn').addEventListener('click', () => {
  if (!game || game.phase === 'over' || animating) return;
  game.auto = false;
  game.resigned = true;
  endGame({ winner: AI, points: 1, gammon: false, backgammon: false });
});
$('copyRecordBtn').addEventListener('click', async () => {
  if (!game) return;
  try {
    await navigator.clipboard.writeText(JSON.stringify(game.record, null, 2));
    $('copyRecordBtn').textContent = 'Copied!';
    setTimeout(() => { $('copyRecordBtn').textContent = 'Copy record (JSON)'; }, 1600);
  } catch { setStatus('Could not copy the record.', 'lose'); }
});
if (getProvider() && getProvider().on) {
  getProvider().on('accountsChanged', (accounts) => {
    account = accounts && accounts.length ? accounts[0] : null;
    $('connectBtn').textContent = account ? shortAddr(account) : 'Connect wallet';
    refreshOnchainStats();
    syncSkinFromChain();
  });
}

if (contractConfigured()) {
  $('contractLink').innerHTML =
    `Registry: <a href="${explorerAddress(CONTRACT_ADDRESS)}" target="_blank" rel="noopener">${shortAddr(CONTRACT_ADDRESS)}</a>`;
}
// Test hooks (used by tests/ui.test.mjs; no effect on gameplay).
export const __testHooks = {
  get game() { return game; },
  stage(state) {
    mode = 'practice';
    game = newGameObject(null);
    game.state = cloneState(state);
    game.phase = 'awaitRoll';
    $('moveLog').innerHTML = '';
    renderBoard(); renderDice(null); refreshControls();
    return game;
  },
  playHumanTurn: (dice) => playTurn(HUMAN, dice),
  canAutoBearOff,
  setAutoMode,
  confirmTurn,
  selectSkin,
  refreshControls,
  get currentSkin() { return currentSkin; },
  get onchainSkin() { return onchainSkin; },
};

renderPracticeStats();
renderSkinPicker();
renderBoard();
refreshControls();
setStatus('Pick difficulty, then New game.');
