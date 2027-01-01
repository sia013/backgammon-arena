// Heuristic backgammon AI: enumerates every legal sequence for the roll and
// picks the one whose resulting position scores best.
import { WHITE, BLACK, opponent, legalSequences, applyMove, pipCount } from './engine.js';

const own = (s, p, i) => ((p === WHITE ? s.board[i] : -s.board[i]) > 0 ? Math.abs(s.board[i]) : 0);
const opp = (s, p, i) => own(s, opponent(p), i);

// How many opponent checkers can hit a blot on index i with a single die
// (including entry from the bar). Rough shot count, ignores intervening blocks.
function shotsOn(s, player, i) {
  const o = opponent(player);
  let shots = 0;
  for (let d = 1; d <= 6; d++) {
    // Opponent travels toward increasing index if Black, decreasing if White.
    const from = o === BLACK ? i - d : i + d;
    if (from >= 0 && from < 24 && opp(s, player, from) > 0) shots += Math.min(opp(s, player, from), 2);
    // Entry from bar: Black enters on points 1..6, White on 24..19.
    if (s.bar[o] > 0) {
      const entry = o === BLACK ? d - 1 : 24 - d;
      if (entry === i) shots += 2;
    }
  }
  return shots;
}

export function evaluate(s, player) {
  const o = opponent(player);
  const home = player === WHITE ? [0, 5] : [18, 23];
  const oppHome = player === WHITE ? [18, 23] : [0, 5];

  // Contact? If every own checker has passed every opponent checker it's a race.
  let contact = s.bar[player] > 0 || s.bar[o] > 0;
  if (!contact) {
    const ownIdx = [], oppIdx = [];
    for (let i = 0; i < 24; i++) {
      if (own(s, player, i)) ownIdx.push(i);
      if (opp(s, player, i)) oppIdx.push(i);
    }
    if (ownIdx.length && oppIdx.length) {
      contact = player === WHITE
        ? Math.max(...ownIdx) >= Math.min(...oppIdx)
        : Math.min(...ownIdx) <= Math.max(...oppIdx);
    }
  }

  let score = 0;
  score += (pipCount(s, o) - pipCount(s, player)) * (contact ? 1.0 : 2.2);
  score += (s.off[player] - s.off[o]) * 14;
  score += (s.bar[o] - s.bar[player]) * 6; // pip count already prices the bar; extra for tempo

  let made = 0, homeMade = 0, anchors = 0, primeRun = 0, bestPrime = 0;
  for (let i = 0; i < 24; i++) {
    const n = own(s, player, i);
    if (n >= 2) {
      made++;
      primeRun++;
      bestPrime = Math.max(bestPrime, primeRun);
      if (i >= home[0] && i <= home[1]) homeMade++;
      if (i >= oppHome[0] && i <= oppHome[1]) anchors++;
      if (n > 5) score -= (n - 5) * 1.5; // stacked checkers are wasted
    } else {
      primeRun = 0;
      if (n === 1 && contact) {
        const shots = shotsOn(s, player, i);
        // Blots deep in opponent territory / on the bar entry are costly.
        const inOppHome = i >= oppHome[0] && i <= oppHome[1];
        score -= shots * (inOppHome ? 1.6 : 0.9);
        if (shots > 0) score -= 2;
      }
    }
  }
  if (contact) {
    score += made * 4 + homeMade * 5 + anchors * 6 + bestPrime * bestPrime * 1.2;
    // Opponent home-board strength makes our bar checkers / blots worse.
    let oppHomeMade = 0;
    for (let i = oppHome[0]; i <= oppHome[1]; i++) if (opp(s, player, i) >= 2) oppHomeMade++;
    score -= oppHomeMade * (s.bar[player] * 4 + 1);
  }
  return score;
}

// Returns { sequence, state } for the AI. difficulty: 'easy' | 'medium' | 'hard'
export function chooseMove(s, player, dice, difficulty = 'medium', rng = Math.random) {
  const seqs = legalSequences(s, player, dice);
  const scored = seqs.map((sequence) => {
    let state = s;
    for (const m of sequence) state = applyMove(state, player, m);
    let score = evaluate(state, player);
    score += sequence.filter((m) => m.hit).length * 3;
    return { sequence, state, score };
  });
  scored.sort((a, b) => b.score - a.score);
  if (difficulty === 'hard' || scored.length === 1) return scored[0];
  if (difficulty === 'easy') {
    // Often plays a clearly suboptimal (but legal) sequence.
    if (rng() < 0.45) {
      const pool = scored.slice(Math.floor(scored.length / 2));
      return pool[Math.floor(rng() * pool.length)] || scored[0];
    }
    const top = scored.slice(0, Math.min(5, scored.length));
    return top[Math.floor(rng() * top.length)];
  }
  // medium: near-best, small variety
  const top = scored.slice(0, Math.min(3, scored.length));
  return rng() < 0.8 ? scored[0] : top[Math.floor(rng() * top.length)];
}
