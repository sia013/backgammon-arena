// Backgammon Arena — backgammon engine (pure, no DOM). Used by the browser app
// and by the Node unit tests in ../tests/.
//
// Board model
//   points 1..24 from White's perspective; board[i] is point i+1.
//   board[i] > 0  -> that many White checkers
//   board[i] < 0  -> that many Black checkers
//   White moves 24 -> 1 (decreasing), home board = points 1..6, bears off past 1.
//   Black moves 1 -> 24 (increasing), home board = points 19..24, bears off past 24.
// A move is { from: 0..23 | 'bar', to: 0..23 | 'off', die, hit }.

export const WHITE = 'white';
export const BLACK = 'black';
export const opponent = (p) => (p === WHITE ? BLACK : WHITE);
const sign = (p) => (p === WHITE ? 1 : -1);
const dir = (p) => (p === WHITE ? -1 : 1);

export function initialState() {
  const board = new Array(24).fill(0);
  // White: 2@24, 5@13, 3@8, 5@6
  board[23] = 2; board[12] = 5; board[7] = 3; board[5] = 5;
  // Black: 2@1, 5@12, 3@17, 5@19
  board[0] = -2; board[11] = -5; board[16] = -3; board[18] = -5;
  return {
    board,
    bar: { white: 0, black: 0 },
    off: { white: 0, black: 0 },
    turn: WHITE,
  };
}

export function cloneState(s) {
  return {
    board: s.board.slice(),
    bar: { ...s.bar },
    off: { ...s.off },
    turn: s.turn,
  };
}

export function countCheckers(s, p) {
  let n = s.bar[p] + s.off[p];
  for (const v of s.board) if (sign(p) * v > 0) n += Math.abs(v);
  return n;
}

function ownAt(s, p, i) { return sign(p) * s.board[i] > 0 ? Math.abs(s.board[i]) : 0; }
function oppAt(s, p, i) { return sign(p) * s.board[i] < 0 ? Math.abs(s.board[i]) : 0; }

export function allInHome(s, p) {
  if (s.bar[p] > 0) return false;
  const home = p === WHITE ? [0, 5] : [18, 23];
  let n = s.off[p];
  for (let i = home[0]; i <= home[1]; i++) n += ownAt(s, p, i);
  return n === 15;
}

// Can `p` bear off from index i with this die? (Assumes allInHome.)
function canBearOff(s, p, i, die) {
  if (p === WHITE) {
    if (i === die - 1) return true;               // exact
    if (i < die - 1) {                            // overshoot: only from highest occupied
      for (let j = i + 1; j <= 5; j++) if (ownAt(s, p, j) > 0) return false;
      return true;
    }
    return false;
  }
  if (i === 24 - die) return true;
  if (i > 24 - die) {
    for (let j = 18; j < i; j++) if (ownAt(s, p, j) > 0) return false;
    return true;
  }
  return false;
}

// All single moves for `player` using one die value.
export function movesForDie(s, player, die) {
  const moves = [];
  const tryLand = (from, to) => {
    const opp = oppAt(s, player, to);
    if (opp >= 2) return; // blocked point
    moves.push({ from, to, die, hit: opp === 1 });
  };

  if (s.bar[player] > 0) {
    // Bar entry has priority: no other checker may move.
    const to = player === WHITE ? 24 - die : die - 1;
    tryLand('bar', to);
    return moves;
  }

  const bearOff = allInHome(s, player);
  for (let i = 0; i < 24; i++) {
    if (ownAt(s, player, i) === 0) continue;
    const to = i + dir(player) * die;
    if (to >= 0 && to < 24) tryLand(i, to);
    else if (bearOff && canBearOff(s, player, i, die)) {
      moves.push({ from: i, to: 'off', die, hit: false });
    }
  }
  return moves;
}

export function applyMove(s, player, move) {
  const ns = cloneState(s);
  const sg = sign(player);
  if (move.from === 'bar') ns.bar[player] -= 1;
  else ns.board[move.from] -= sg;

  if (move.to === 'off') {
    ns.off[player] += 1;
  } else {
    if (oppAt(ns, player, move.to) === 1) {
      ns.board[move.to] = 0;
      ns.bar[opponent(player)] += 1;
    }
    ns.board[move.to] += sg;
  }
  return ns;
}

const moveKey = (m) => `${m.from}>${m.to}:${m.die}`;
export const seqKey = (seq) => seq.map(moveKey).join(' ');

// All maximal legal move sequences for a roll, enforcing:
//  - use as many dice as possible,
//  - if only one die can be played, it must be the higher one (when playable).
export function legalSequences(s, player, dice) {
  const isDouble = dice[0] === dice[1];
  const diceList = isDouble ? [dice[0], dice[0], dice[0], dice[0]] : dice.slice();
  const results = [];

  function dfs(state, remaining, seq) {
    if (remaining.length === 0) { results.push(seq); return; }
    const tried = new Set();
    let any = false;
    for (let k = 0; k < remaining.length; k++) {
      const die = remaining[k];
      if (tried.has(die)) continue;
      tried.add(die);
      const moves = movesForDie(state, player, die);
      for (const m of moves) {
        any = true;
        const rest = remaining.slice();
        rest.splice(k, 1);
        dfs(applyMove(state, player, m), rest, [...seq, m]);
      }
    }
    if (!any) results.push(seq); // stuck: sequence ends here
  }

  dfs(s, diceList, []);
  const maxLen = Math.max(...results.map((r) => r.length));
  let best = results.filter((r) => r.length === maxLen);
  if (!isDouble && maxLen === 1) {
    const higher = Math.max(...dice);
    const withHigher = best.filter((r) => r[0].die === higher);
    if (withHigher.length) best = withHigher;
  }
  // Dedupe identical sequences (can arise from dice permutations).
  const seen = new Set();
  return best.filter((r) => {
    const k = seqKey(r);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export function pipCount(s, player) {
  let pips = s.bar[player] * 25;
  for (let i = 0; i < 24; i++) {
    const n = ownAt(s, player, i);
    if (n) pips += n * (player === WHITE ? i + 1 : 24 - i);
  }
  return pips;
}

// Winner info once a player has borne off all 15, else null.
// points: 1 normal, 2 gammon (loser bore off none), 3 backgammon
// (loser bore off none and still has a checker on the bar or in winner's home).
export function gameResult(s) {
  for (const p of [WHITE, BLACK]) {
    if (s.off[p] === 15) {
      const loser = opponent(p);
      let points = 1;
      if (s.off[loser] === 0) {
        points = 2;
        const winnerHome = p === WHITE ? [0, 5] : [18, 23];
        let trapped = s.bar[loser] > 0;
        for (let i = winnerHome[0]; i <= winnerHome[1] && !trapped; i++) {
          if (ownAt(s, loser, i) > 0) trapped = true;
        }
        if (trapped) points = 3;
      }
      return { winner: p, points, gammon: points >= 2, backgammon: points === 3 };
    }
  }
  return null;
}

export function pointLabel(idx) { return idx + 1; }

export function describeMove(player, m) {
  const from = m.from === 'bar' ? 'bar' : pointLabel(m.from);
  const to = m.to === 'off' ? 'off' : pointLabel(m.to);
  return `${from}/${to}${m.hit ? '*' : ''}`;
}
