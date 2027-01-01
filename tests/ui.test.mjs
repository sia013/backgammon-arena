// UI playthrough tests (jsdom). Run:
//   cd tests && npm install && node ui.test.mjs
// Covers v1.2: double-click uses the higher die, Confirm gate before the AI
// rolls (incl. no-legal-move pass + undo pre-confirm), and Auto bear-off
// visibility + auto-playing a staged race to completion.
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

let passed = 0, failed = 0;
const check = (name, cond) => { console.log((cond ? 'PASS' : 'FAIL') + ' ' + name); cond ? passed++ : failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(cond, label, timeout = 30000) {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeout) throw new Error(`timeout waiting for ${label}`);
    await sleep(50);
  }
}

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
check('v1.2 label + confirm/auto buttons in page',
  html.includes('v1.2') && html.includes('id="confirmBtn"') && html.includes('id="autoBtn"'));
check('bigger board layout in CSS',
  css.includes('max-width:min(1600px,100%)') && css.includes('calc((100dvh - 228px)*1.32)'));

const dom = new JSDOM(html, { url: 'http://localhost/' });
dom.window.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.localStorage = dom.window.localStorage;

const { __testHooks: hooks } = await import('../js/app.js');
const $ = (id) => document.getElementById(id);
const clickCell = (key) => document.querySelector(`[data-cell="${key}"]`)
  .dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
const empty = () => ({ board: new Array(24).fill(0), bar: { white: 0, black: 0 }, off: { white: 0, black: 0 }, turn: 'white' });

// --- 1) double-click moves with the higher die; confirm gate; undo ---
let s = empty();
s.board[12] = 1; s.off.white = 14; s.board[18] = -15;
hooks.stage(s);
await hooks.playHumanTurn([6, 3]);
check('human turn starts in moving phase', hooks.game.phase === 'moving');
clickCell('12'); clickCell('12'); // double-click the checker on point 13
await sleep(80);
check('double-click used the higher die (6: 13/7)',
  hooks.game.played.length === 1 && hooks.game.played[0].die === 6 && hooks.game.played[0].to === 6);
clickCell('3'); // finish the turn: 7/4 with the 3
await sleep(80);
check('turn waits at Confirm instead of auto-passing',
  hooks.game.phase === 'confirm' && !$('confirmBtn').hidden &&
  $('status').textContent.includes('Confirm your move'));
await sleep(600);
check('AI has not rolled before Confirm',
  hooks.game.phase === 'confirm' && hooks.game.record.rolls.length === 0);
$('undoBtn').click();
await sleep(50);
check('undo works pre-confirm and reopens the turn',
  hooks.game.phase === 'moving' && hooks.game.played.length === 1 && $('confirmBtn').hidden);
clickCell('3');
await sleep(80);
check('back at Confirm after redoing the move', hooks.game.phase === 'confirm');
$('confirmBtn').click();
await waitFor(() => hooks.game.phase === 'awaitRoll', 'AI turn after confirm', 15000);
check('AI rolled only after Confirm; both rolls recorded',
  hooks.game.record.rolls.length === 2 &&
  hooks.game.record.rolls[0].turn === 'white' && hooks.game.record.rolls[1].turn === 'black');

// --- 2) no legal move: confirm to pass ---
s = empty();
s.bar.white = 1; s.off.white = 14;
for (let i = 18; i <= 23; i++) s.board[i] = -2;
s.board[17] = -3;
hooks.stage(s);
await hooks.playHumanTurn([6, 3]);
check('no-legal-move turn waits at Confirm',
  hooks.game.phase === 'confirm' && !$('confirmBtn').hidden &&
  $('status').textContent.includes('No legal move'));
await sleep(500);
check('AI still waiting before pass is confirmed', hooks.game.phase === 'confirm');
$('confirmBtn').click();
await waitFor(() => hooks.game.phase === 'awaitRoll', 'AI turn after pass confirm', 15000);
check('pass recorded with no moves', hooks.game.record.rolls[0].moves.length === 0);

// --- 3) auto bear-off: visibility rules + auto-play to completion ---
s = empty();
s.board[5] = 5; s.board[4] = 5; s.board[3] = 5;
s.board[2] = -1; s.board[18] = -14; // AI checker inside human home: contact
hooks.stage(s);
check('auto hidden while AI checker is in human home',
  !hooks.canAutoBearOff() && $('autoBtn').hidden);
s = empty();
s.board[5] = 5; s.board[4] = 5; s.board[3] = 5;
s.bar.black = 1; s.board[18] = -14; // AI on the bar can enter and hit
hooks.stage(s);
check('auto hidden while AI is on the bar', !hooks.canAutoBearOff() && $('autoBtn').hidden);
s = empty();
s.board[12] = 1; s.off.white = 14; s.board[18] = -15; // not all home yet
hooks.stage(s);
check('auto hidden before all checkers are home', !hooks.canAutoBearOff() && $('autoBtn').hidden);

s = empty();
s.board[5] = 2; s.board[0] = 1; s.off.white = 12;
s.board[18] = -5; s.board[20] = -5; s.board[23] = -5; // pure race, no contact
hooks.stage(s);
check('auto offered in no-contact bear-off', hooks.canAutoBearOff() && !$('autoBtn').hidden);
$('autoBtn').click();
check('auto toggles on', hooks.game.auto === true);
$('autoBtn').click(); // toggle straight back off before it rolls
await sleep(600);
check('auto toggles off and does not roll', hooks.game.auto === false && hooks.game.phase === 'awaitRoll');
$('autoBtn').click();
await waitFor(() => hooks.game.phase === 'over', 'auto bear-off completes the game', 60000);
check('auto played the race to a win', hooks.game.result && hooks.game.result.winner === 'white');
check('auto button hidden at game over', $('autoBtn').hidden);
const humanRolls = hooks.game.record.rolls.filter((r) => r.turn === 'white');
check('every auto turn recorded exactly once with moves',
  humanRolls.length >= 1 && humanRolls.every((r) => r.moves.length > 0));

// --- 4) double-click falls back to the lower die; auto mid-turn ---
s = empty();
s.board[10] = 1; s.off.white = 14; s.board[4] = -2; s.board[1] = -2; s.board[18] = -11;
hooks.stage(s);
await hooks.playHumanTurn([6, 3]); // 11/5 blocked, 11/8 then 8/2 blocked: only the 3 works
clickCell('10'); clickCell('10');
await sleep(80);
check('double-click falls back to lower die when higher is blocked',
  hooks.game.played.length === 1 && hooks.game.played[0].die === 3 && hooks.game.phase === 'confirm');
$('confirmBtn').click();
await waitFor(() => hooks.game.phase === 'awaitRoll', 'AI turn after lower-die confirm', 15000);

s = empty();
s.board[5] = 2; s.board[3] = 1; s.off.white = 12;
s.board[18] = -5; s.board[20] = -5; s.board[23] = -5;
hooks.stage(s);
await hooks.playHumanTurn([2, 1]);
check('auto can be enabled mid-turn', hooks.game.phase === 'moving' && !$('autoBtn').hidden);
$('autoBtn').click();
await waitFor(() => hooks.game.phase === 'over', 'mid-turn auto completes the game', 60000);
check('mid-turn auto finished the race', hooks.game.result && hooks.game.result.winner === 'white');

console.log(`\nui tests: ${passed} passed, ${failed} failed`);
dom.window.close();
process.exit(failed ? 1 : 0);
