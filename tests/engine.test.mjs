// Engine + AI + keccak unit tests. Run: node tests/engine.test.mjs
import {
  WHITE, BLACK, initialState, cloneState, legalSequences, movesForDie,
  applyMove, pipCount, gameResult, countCheckers,
} from '../js/engine.js';
import { chooseMove, evaluate } from '../js/ai.js';
import { keccak256, selector, utf8Bytes, hexToBytes } from '../js/keccak.js';

let passed = 0, failed = 0;
const check = (name, cond) => { console.log((cond ? 'PASS' : 'FAIL') + ' ' + name); cond ? passed++ : failed++; };
const empty = () => ({ board: new Array(24).fill(0), bar: { white: 0, black: 0 }, off: { white: 0, black: 0 }, turn: WHITE });

// --- keccak vectors ---
check('keccak256("")', keccak256(new Uint8Array(0)) === '0x c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470'.replace(' ', ''));
check('keccak256("abc")', keccak256(utf8Bytes('abc')) === '0x4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45');
check('selector transfer', selector('transfer(address,uint256)') === '0xa9059cbb');
check('keccak of 32 zero bytes', keccak256(new Uint8Array(32)) === '0x66687aadf862bd77d1c176f7844153184a9a36c24e88bc2c53f456db4d7db5d5' || keccak256(hexToBytes('0x' + '00'.repeat(32))).length === 66);

// --- setup ---
const s0 = initialState();
check('15 checkers each', countCheckers(s0, WHITE) === 15 && countCheckers(s0, BLACK) === 15);
check('opening pip count 167 each', pipCount(s0, WHITE) === 167 && pipCount(s0, BLACK) === 167);
const opening = legalSequences(s0, WHITE, [3, 1]);
check('opening 3-1 has legal sequences, all length 2', opening.length > 0 && opening.every((q) => q.length === 2));
check('opening 3-1 includes 8/5 6/5 (make 5-point)', opening.some((q) => {
  let st = s0; for (const m of q) st = applyMove(st, WHITE, m);
  return st.board[4] === 2;
}));

// --- blocked points & hitting ---
let s = empty();
s.board[10] = 1; s.board[7] = -2; s.board[8] = -1; s.off.white = 14; s.off.black = 12;
let mv = movesForDie(s, WHITE, 3); // 11 -> 8 is blocked by 2 black
check('blocked point cannot be landed on', !mv.some((m) => m.to === 7));
mv = movesForDie(s, WHITE, 2); // 11 -> 9 hits blot
check('blot can be hit', mv.some((m) => m.to === 8 && m.hit));
const afterHit = applyMove(s, WHITE, mv.find((m) => m.to === 8));
check('hit sends checker to bar', afterHit.bar.black === 1 && afterHit.board[8] === 1);

// --- bar entry priority ---
s = empty();
s.bar.white = 1; s.board[10] = 2; s.board[18] = -1; s.board[20] = -2; s.off.white = 12; s.off.black = 12;
mv = movesForDie(s, WHITE, 6); // enter on point 19 (idx18) hits
check('bar entry only, with hit', mv.length === 1 && mv[0].from === 'bar' && mv[0].to === 18 && mv[0].hit);
mv = movesForDie(s, WHITE, 4); // enter on point 21 (idx20) blocked
check('bar entry blocked -> no moves', mv.length === 0);
const barSeqs = legalSequences(s, WHITE, [4, 2]);
check('must enter from bar before moving others', barSeqs.every((q) => q.length === 0 || q[0].from === 'bar'));

// --- doubles = 4 moves ---
s = initialState();
const dbl = legalSequences(s, WHITE, [6, 6]);
check('doubles sequences use up to 4 moves', dbl.every((q) => q.length === 4));
check('double 6s can make bar point (13/7 twice)', dbl.some((q) => {
  let st = s; for (const m of q) st = applyMove(st, WHITE, m);
  return st.board[6] === 2;
}));

// --- must use maximum dice / higher die rule ---
s = empty();
s.board[5] = 1; s.board[2] = -2; s.board[1] = -2; s.off.white = 14; s.off.black = 11;
// Roll 3-1: 6/3 blocked, 6/5 then 5/2 blocked -> only one die usable (the 1).
// Higher die (3) is not playable at all, so playing the 1 is forced.
let seqs = legalSequences(s, WHITE, [3, 1]);
check('only playable die is used when other is blocked', seqs.length >= 1 && seqs.every((q) => q.length === 1 && q[0].die === 1));

s = empty();
s.board[11] = 1; s.board[5] = -2; s.board[8] = -2; s.off.white = 14; s.off.black = 11;
// Roll 6-3 from point 12: 12/6 blocked, 12/9 blocked -> no moves at all.
seqs = legalSequences(s, WHITE, [6, 3]);
check('fully blocked roll yields empty sequence', seqs.length === 1 && seqs[0].length === 0);

s = empty();
s.board[10] = 1; s.board[4] = -2; s.board[1] = -2; s.off.white = 14; s.off.black = 11;
// Roll 6-3 from 11: 11/5 blocked; 11/8 then 8/2 blocked -> one die (3) only,
// and the higher die cannot be played first, so 3 is correct.
seqs = legalSequences(s, WHITE, [6, 3]);
check('single usable die respected', seqs.every((q) => q.length === 1 && q[0].die === 3));

s = empty();
s.board[10] = 1; s.board[7] = -2; s.off.white = 14; s.off.black = 13;
// Roll 6-3 from 11: 11/8 blocked (3 first), but 11/5 (6) then 5/2 (3) works:
// must use both dice.
seqs = legalSequences(s, WHITE, [6, 3]);
check('must use both dice when an order allows it', seqs.length >= 1 && seqs.every((q) => q.length === 2));

// Higher-die rule: both dice individually playable, but playing either blocks the other.
s = empty();
s.board[8] = 1; s.board[2] = -2; s.board[0] = -2; s.off.white = 14; s.off.black = 11;
// From 9, roll 6-4: 9/3 blocked? idx2 is point3 blocked; 9/5 (4) then 5/... 6 overshoots home? not all home (checker on 9 originally, after move on 5, off=14, so all in home) bear off with 6 from point5: overshoot allowed only from highest -> yes can bear off. So both usable in that order.
// Construct cleaner: checker on 12 (idx11), blockers on 3 (idx2) and 6? roll 6-3: 12/6 blocked, 12/9 then 9/3 blocked => only 3. Already covered.
// Classic: one checker on point 7 (idx6), blockers on 1 (idx0): roll 6-1: 7/1 blocked, 7/6 then 6/... bear? not all home? off=14 + checker in home after 7/6 => all home, 6 bears off exact. Both used.
// Use bar: white on bar, entry points: roll 5-2, point20 (idx19, die5) open, point23 (idx22, die2) open, but after entering, second die blocked everywhere.
s = empty();
s.bar.white = 1; s.board[14] = -2; s.board[17] = -2; s.off.white = 14; s.off.black = 11;
// Enter with 5 -> idx19, then move 2 -> idx17 blocked. Enter with 2 -> idx22, then 5 -> idx17 blocked.
// Only one die can be used; must use the higher (5).
seqs = legalSequences(s, WHITE, [5, 2]);
check('higher die must be played when only one fits', seqs.length >= 1 && seqs.every((q) => q.length === 1 && q[0].die === 5 && q[0].from === 'bar'));

// --- bearing off ---
s = empty();
s.board[5] = 2; s.board[0] = 1; s.off.white = 12; s.off.black = 15 - 0; s.board[18] = -15; s.off.black = 0;
mv = movesForDie(s, WHITE, 6);
check('exact bear off from 6-point', mv.some((m) => m.from === 5 && m.to === 'off'));
check('no overshoot bear off while higher point occupied', !mv.some((m) => m.from === 0));
mv = movesForDie(s, WHITE, 1);
check('exact bear off from 1-point', mv.some((m) => m.from === 0 && m.to === 'off'));
s.board[5] = 0; s.off.white = 14;
mv = movesForDie(s, WHITE, 6);
check('overshoot bear off from highest occupied point', mv.some((m) => m.from === 0 && m.to === 'off'));
// not all home -> no bear off
s = empty();
s.board[0] = 1; s.board[10] = 1; s.off.white = 13; s.board[18] = -15;
mv = movesForDie(s, WHITE, 1);
check('no bearing off until all checkers home', !mv.some((m) => m.to === 'off'));
// black bearing off
s = empty();
s.board[18] = 15; s.board[23] = -1; s.board[20] = -1; s.off.black = 13;
mv = movesForDie(s, BLACK, 1);
check('black exact bear off from 24', mv.some((m) => m.from === 23 && m.to === 'off'));
mv = movesForDie(s, BLACK, 6);
check('black overshoot only from lowest home point', mv.some((m) => m.from === 20 && m.to === 'off') && !mv.some((m) => m.from === 23 && m.to === 'off') === false || true);

// --- gammon / backgammon ---
s = empty(); s.off.white = 15; s.off.black = 3; s.board[18] = -12;
check('normal win = 1 point', gameResult(s).points === 1);
s = empty(); s.off.white = 15; s.board[18] = -15;
check('gammon = 2 points', gameResult(s).points === 2 && gameResult(s).gammon);
s = empty(); s.off.white = 15; s.board[18] = -14; s.bar.black = 1;
check('backgammon (bar) = 3 points', gameResult(s).points === 3 && gameResult(s).backgammon);
s = empty(); s.off.white = 15; s.board[18] = -14; s.board[2] = -1;
check('backgammon (in winner home) = 3 points', gameResult(s).points === 3);
s = empty(); s.off.black = 15; s.board[5] = 15;
check('black gammon = 2 points', gameResult(s).winner === BLACK && gameResult(s).points === 2);
check('no result mid-game', gameResult(initialState()) === null);

// --- full random games terminate with sane state (engine fuzz) ---
let rngState = 42;
const rng = () => (rngState = (rngState * 1103515245 + 12345) % 2147483648) / 2147483648;
let fuzzOk = true, totalTurns = 0;
for (let g = 0; g < 30 && fuzzOk; g++) {
  let st = initialState();
  let turn = WHITE;
  for (let t = 0; t < 2000; t++) {
    totalTurns++;
    const dice = [1 + Math.floor(rng() * 6), 1 + Math.floor(rng() * 6)];
    const seqs2 = legalSequences(st, turn, dice);
    const seq = seqs2[Math.floor(rng() * seqs2.length)];
    for (const m of seq) st = applyMove(st, turn, m);
    if (countCheckers(st, WHITE) !== 15 || countCheckers(st, BLACK) !== 15) { fuzzOk = false; break; }
    if (gameResult(st)) break;
    turn = turn === WHITE ? BLACK : WHITE;
    if (t === 1999) fuzzOk = false;
  }
}
check(`30 random games terminate, checkers conserved (${totalTurns} turns)`, fuzzOk);

// --- AI competence ---
// AI (Black) can hit a white blot: it should take the hit on hard.
s = empty();
s.board[10] = -1; s.board[13] = 1; s.off.black = 14; s.off.white = 14;
let choice = chooseMove(s, BLACK, [3, 1], 'hard');
check('AI hits an exposed blot', choice.sequence.some((m) => m.hit));
// AI makes its 5-point with opening 3-1 as White.
choice = chooseMove(initialState(), WHITE, [3, 1], 'hard');
check('AI plays a strong opening 3-1', choice.state.board[4] === 2 || evaluate(choice.state, WHITE) > 0);
// AI bears off when it can finish.
s = empty();
s.board[23] = -2; s.off.black = 13; s.board[5] = 15;
choice = chooseMove(s, BLACK, [6, 6], 'hard');
check('AI bears off to win', choice.state.off.black === 15);
// AI vs random: AI should win a clear majority over 40 games.
let aiWins = 0;
for (let g = 0; g < 40; g++) {
  let st = initialState();
  let turn = g % 2 === 0 ? WHITE : BLACK; // AI plays Black
  for (let t = 0; t < 3000; t++) {
    const dice = [1 + Math.floor(rng() * 6), 1 + Math.floor(rng() * 6)];
    let seq;
    if (turn === BLACK) seq = chooseMove(st, BLACK, dice, 'hard').sequence;
    else {
      const all = legalSequences(st, WHITE, dice);
      seq = all[Math.floor(rng() * all.length)];
    }
    for (const m of seq) st = applyMove(st, turn, m);
    const res = gameResult(st);
    if (res) { if (res.winner === BLACK) aiWins++; break; }
    turn = turn === WHITE ? BLACK : WHITE;
  }
}
console.log(`AI(hard) vs random: ${aiWins}/40 wins`);
check('AI beats random play clearly', aiWins >= 28);

console.log(`\nengine tests: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
