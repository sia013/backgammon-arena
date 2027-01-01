import {
  WHITE, BLACK, initialState, cloneState, legalSequences, applyMove,
  pipCount, gameResult, describeMove,
} from './engine.js';
import { chooseMove } from './ai.js';
import {
  CONTRACT_ADDRESS, contractConfigured, connectWallet, getProvider,
  randomSeed, seedCommitment, diceFromSeed, recordHashOf,
  startMatchOnchain, finishMatchOnchain, fetchPlayerStats, fetchGlobalStats,
  explorerTx, explorerAddress,
} from './chain.js';

const $ = (id) => document.getElementById(id);
const HUMAN = WHITE, AI = BLACK;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shortAddr = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : '');

let mode = 'practice';           // 'practice' | 'onchain'
let account = null;
let game = null;                 // current game object or null

// game = { state, phase, dice, candidates, played, turnStart, selected,
//          seed, rollIndex, matchId, record, result, resigned, recorded }

function newGameObject(seed) {
  return {
    state: initialState(),
    phase: 'opening',            // opening|awaitRoll|moving|aiTurn|over
    dice: null,
    candidates: [],
    played: [],
    turnStart: null,
    selected: null,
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

function nextMoves() {
  if (!game || game.phase !== 'moving') return [];
  const idx = game.played.length;
  const seen = new Map();
  for (const seq of game.candidates) {
    if (seq.length <= idx) continue;
    if (!game.played.every((m, i) => seq[i].from === m.from && seq[i].to === m.to)) continue;
    const m = seq[idx];
    const key = `${m.from}>${m.to}`;
    if (!seen.has(key) || m.die < seen.get(key).die) seen.set(key, m);
  }
  return [...seen.values()];
}

function checkerEl(color, count, opts = {}) {
  const el = document.createElement('div');
  el.className = `checker ${color}` + (opts.movable ? ' movable' : '') + (opts.selected ? ' selected' : '');
  if (count > 1 && opts.badge) el.textContent = count;
  if (opts.onClick) el.addEventListener('click', (e) => { e.stopPropagation(); opts.onClick(); });
  return el;
}

function renderBoard() {
  const board = $('board');
  board.innerHTML = '';
  const s = game ? game.state : initialState();
  const moves = nextMoves();
  const movableSources = new Set(moves.map((m) => String(m.from)));
  const destinations = game && game.selected !== null
    ? new Set(moves.filter((m) => String(m.from) === String(game.selected)).map((m) => String(m.to)))
    : new Set();

  const renderRow = (points, side) => {
    for (const p of points) {
      if (p === null) {
        const cell = document.createElement('div');
        cell.className = `bar-cell ${side}`;
        const who = side === 'top' ? BLACK : WHITE;
        const n = s.bar[who];
        const label = document.createElement('div');
        label.className = 'cell-label'; label.textContent = 'bar';
        if (side === 'top') cell.appendChild(label);
        for (let i = 0; i < Math.min(n, 4); i++) {
          const isTop = i === Math.min(n, 4) - 1;
          cell.appendChild(checkerEl(who, n, {
            badge: isTop && n > 4,
            movable: who === HUMAN && movableSources.has('bar'),
            selected: game && game.selected === 'bar' && who === HUMAN,
            onClick: who === HUMAN ? () => selectSource('bar') : null,
          }));
        }
        if (side === 'bottom') cell.appendChild(label);
        board.appendChild(cell);
        continue;
      }
      if (p === 'offBlack' || p === 'offWhite') {
        const who = p === 'offBlack' ? BLACK : WHITE;
        const cell = document.createElement('div');
        cell.className = `off-cell ${side}` + (who === HUMAN && destinations.has('off') ? ' dest' : '');
        const label = document.createElement('div');
        label.className = 'cell-label'; label.textContent = `off ${s.off[who]}`;
        if (side === 'top') cell.appendChild(label);
        for (let i = 0; i < Math.min(s.off[who], 5); i++) {
          cell.appendChild(checkerEl(who, s.off[who], { badge: i === 4 && s.off[who] > 5 }));
        }
        if (side === 'bottom') cell.appendChild(label);
        if (who === HUMAN) cell.addEventListener('click', () => clickDestination('off'));
        board.appendChild(cell);
        continue;
      }
      const v = s.board[p];
      const cell = document.createElement('div');
      const colorClass = (p % 2 === 0) ? 'turq' : 'cream';
      cell.className = `point ${side} ${colorClass}` + (destinations.has(String(p)) ? ' dest' : '');
      cell.setAttribute('role', 'gridcell');
      cell.setAttribute('aria-label', `Point ${p + 1}`);
      const num = document.createElement('div');
      num.className = 'num'; num.textContent = p + 1;
      cell.appendChild(num);
      const stack = document.createElement('div');
      stack.className = 'stack';
      const n = Math.abs(v);
      const who = v > 0 ? WHITE : BLACK;
      for (let i = 0; i < Math.min(n, 5); i++) {
        const isTopChecker = i === Math.min(n, 5) - 1;
        stack.appendChild(checkerEl(who, n, {
          badge: isTopChecker && n > 5,
          movable: who === HUMAN && movableSources.has(String(p)),
          selected: game && String(game.selected) === String(p) && isTopChecker,
          onClick: who === HUMAN ? () => selectSource(p) : null,
        }));
      }
      cell.appendChild(stack);
      cell.addEventListener('click', () => clickDestination(p));
      board.appendChild(cell);
    }
  };
  renderRow(TOP_POINTS, 'top');
  renderRow(BOTTOM_POINTS, 'bottom');

  $('aiPip').textContent = `pip ${pipCount(s, AI)} · off ${s.off[AI]}`;
  $('humanPip').textContent = `pip ${pipCount(s, HUMAN)} · off ${s.off[HUMAN]}`;
}

const PIP_MAP = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
function renderDice(dice, who, rolling = false) {
  const zone = $('diceZone');
  zone.innerHTML = '';
  if (!dice) return;
  for (const d of dice) {
    const die = document.createElement('div');
    die.className = 'die' + (who === AI ? ' ai' : '') + (rolling ? ' rolling' : '');
    for (let i = 0; i < 9; i++) {
      const pip = document.createElement('i');
      if (PIP_MAP[d].includes(i)) pip.style.visibility = 'visible';
      die.appendChild(pip);
    }
    zone.appendChild(die);
  }
}

function setStatus(text, cls = '') {
  const el = $('status');
  el.textContent = text;
  el.className = 'status' + (cls ? ' ' + cls : '');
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
  $('rollBtn').disabled = !(game && game.phase === 'awaitRoll');
  $('undoBtn').disabled = !(game && game.phase === 'moving' && game.played.length > 0);
  $('resignBtn').disabled = !inGame;
  $('newGameBtn').textContent = mode === 'onchain' ? 'New practice game' : 'New game';
  $('copyRecordBtn').hidden = !(game && game.phase === 'over');
  const finishBtn = $('finishOnchainBtn');
  finishBtn.hidden = !(mode === 'onchain' && game && game.phase === 'over' && game.matchId !== null && !game.recorded);
  $('startOnchainBtn').disabled = !contractConfigured() || (game && game.phase !== 'over' && mode === 'onchain' && game.matchId !== null);
}

// ---------- game flow ----------
async function startGame(seed) {
  game = newGameObject(seed);
  const g = game;
  $('moveLog').innerHTML = '';
  renderBoard();
  refreshControls();
  setStatus('Opening roll — higher die starts and plays both numbers.');
  await sleep(500);
  if (game !== g) return;
  let dice = rollDice();
  while (dice[0] === dice[1]) {
    renderDice(dice, HUMAN, true);
    setStatus(`Opening roll ${dice[0]}-${dice[1]} — tie, rolling again.`);
    await sleep(900);
    if (game !== g) return;
    dice = rollDice();
  }
  const starter = dice[0] > dice[1] ? HUMAN : AI;
  renderDice(dice, starter, true);
  setStatus(starter === HUMAN
    ? `You rolled ${dice[0]}, AI rolled ${dice[1]} — you start with ${dice.join('-')}.`
    : `You rolled ${dice[0]}, AI rolled ${dice[1]} — AI starts with ${dice.join('-')}.`);
  await sleep(800);
  if (game !== g) return;
  await playTurn(starter, dice);
}

async function playTurn(who, dice) {
  game.dice = dice;
  game.turnStart = cloneState(game.state);
  game.played = [];
  game.selected = null;
  game.candidates = legalSequences(game.state, who, dice);
  const maxMoves = game.candidates[0] ? game.candidates[0].length : 0;

  if (maxMoves === 0) {
    logMove(who, dice, '');
    game.record.rolls.push({ turn: who, dice, moves: [] });
    setStatus(who === HUMAN ? `No legal move with ${dice.join('-')}. Turn passes.` : `AI has no legal move with ${dice.join('-')}.`);
    renderBoard(); refreshControls();
    await sleep(1100);
    return nextTurn(who);
  }

  if (who === AI) {
    game.phase = 'aiTurn';
    renderBoard(); refreshControls();
    const { sequence } = chooseMove(game.state, AI, dice, $('difficulty').value);
    await sleep(450);
    const g = game;
    for (const m of sequence) {
      if (game !== g || game.phase === 'over') return;
      game.state = applyMove(game.state, AI, m);
      renderBoard();
      await sleep(560);
    }
    logMove(AI, dice, sequence.map((m) => describeMove(AI, m)).join(' '));
    game.record.rolls.push({ turn: AI, dice, moves: sequence.map((m) => describeMove(AI, m)) });
    if (checkOver()) return;
    return nextTurn(AI);
  }

  game.phase = 'moving';
  const sources = new Set(nextMoves().map((m) => String(m.from)));
  if (sources.size === 1) game.selected = [...sources][0] === 'bar' ? 'bar' : Number([...sources][0]);
  setStatus(`Your move: ${dice.join('-')}. Click a checker, then a highlighted point.`);
  renderBoard(); refreshControls();
}

async function nextTurn(prev) {
  if (!game || game.phase === 'over') return;
  const who = prev === HUMAN ? AI : HUMAN;
  if (who === HUMAN) {
    game.phase = 'awaitRoll';
    game.dice = null;
    renderDice(null);
    setStatus('Your turn — roll the dice.');
    renderBoard(); refreshControls();
  } else {
    game.phase = 'aiTurn';
    setStatus('AI is rolling…');
    renderBoard(); refreshControls();
    await sleep(650);
    const dice = rollDice();
    renderDice(dice, AI, true);
    await sleep(550);
    await playTurn(AI, dice);
  }
}

function selectSource(from) {
  if (!game || game.phase !== 'moving') return;
  const moves = nextMoves();
  if (!moves.some((m) => String(m.from) === String(from))) return;
  game.selected = String(game.selected) === String(from) ? null : from;
  renderBoard();
}

async function clickDestination(to) {
  if (!game || game.phase !== 'moving' || game.selected === null) return;
  const move = nextMoves().find((m) => String(m.from) === String(game.selected) && String(m.to) === String(to));
  if (!move) return;
  game.state = applyMove(game.state, HUMAN, move);
  game.played.push(move);
  game.selected = null;

  const remaining = nextMoves();
  const done = remaining.length === 0;
  if (!done) {
    const sources = new Set(remaining.map((m) => String(m.from)));
    if (sources.size === 1) game.selected = [...sources][0] === 'bar' ? 'bar' : Number([...sources][0]);
    renderBoard(); refreshControls();
    return;
  }
  // turn complete
  logMove(HUMAN, game.dice, game.played.map((m) => describeMove(HUMAN, m)).join(' '));
  game.record.rolls.push({ turn: HUMAN, dice: game.dice, moves: game.played.map((m) => describeMove(HUMAN, m)) });
  renderBoard(); refreshControls();
  if (checkOver()) return;
  await sleep(350);
  await nextTurn(HUMAN);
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
      (mode === 'onchain' && game.matchId !== null ? ' Record the result onchain to finish the match.' : ''), 'win');
  } else {
    setStatus(`AI wins ${result.points} point${result.points > 1 ? 's' : ''}.${kind}` +
      (mode === 'onchain' && game.matchId !== null ? ' Record the result onchain to finish the match.' : ''), 'lose');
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
  $('practiceStats').textContent = `Practice record: ${s.w}W – ${s.l}L · win streak ${s.streak}`;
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
      `Onchain: ${me.wins}W – ${me.losses}L · streak ${me.winStreak} (best ${me.bestStreak}) · ` +
      `${global.finished} matches recorded by ${global.players} players`;
  } catch { /* stats are best-effort */ }
}

async function onConnect() {
  try {
    account = await connectWallet();
    $('connectBtn').textContent = shortAddr(account);
    setStatus(`Wallet connected: ${shortAddr(account)} on Soneium.`);
    refreshOnchainStats();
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
    setStatus('Confirm the start-match transaction in your wallet…');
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
    setStatus('Confirm the record-result transaction in your wallet…');
    const won = game.result.winner === HUMAN;
    const { hash } = await finishMatchOnchain(
      account, game.matchId, won, game.result.points,
      recordHashOf(game.record), game.seed
    );
    game.recorded = true;
    txLink('Result recorded', hash);
    setStatus('Result recorded on Soneium. The seed is now revealed — anyone can re-derive the dice.', 'win');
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
    notice.textContent = 'The BackgammonRegistry contract is not deployed on Soneium yet, so onchain matches are not live. Practice mode is fully playable — check back soon.';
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
$('rollBtn').addEventListener('click', async () => {
  if (!game || game.phase !== 'awaitRoll') return;
  $('rollBtn').disabled = true;
  const dice = rollDice();
  renderDice(dice, HUMAN, true);
  await sleep(500);
  await playTurn(HUMAN, dice);
});
$('undoBtn').addEventListener('click', () => {
  if (!game || game.phase !== 'moving' || !game.played.length) return;
  game.state = cloneState(game.turnStart);
  game.played = [];
  game.selected = null;
  renderBoard(); refreshControls();
});
$('resignBtn').addEventListener('click', () => {
  if (!game || game.phase === 'over') return;
  game.resigned = true;
  endGame({ winner: AI, points: 1, gammon: false, backgammon: false });
});
$('copyRecordBtn').addEventListener('click', async () => {
  if (!game) return;
  try {
    await navigator.clipboard.writeText(JSON.stringify(game.record, null, 2));
    $('copyRecordBtn').textContent = 'Copied!';
    setTimeout(() => { $('copyRecordBtn').textContent = 'Copy game record (JSON)'; }, 1600);
  } catch { setStatus('Could not copy the record.', 'lose'); }
});
if (getProvider() && getProvider().on) {
  getProvider().on('accountsChanged', (accounts) => {
    account = accounts && accounts.length ? accounts[0] : null;
    $('connectBtn').textContent = account ? shortAddr(account) : 'Connect wallet';
    refreshOnchainStats();
  });
}

if (contractConfigured()) {
  $('contractLink').innerHTML =
    `Registry: <a href="${explorerAddress(CONTRACT_ADDRESS)}" target="_blank" rel="noopener">${shortAddr(CONTRACT_ADDRESS)}</a>`;
}
renderPracticeStats();
renderBoard();
refreshControls();
startGame(null);
