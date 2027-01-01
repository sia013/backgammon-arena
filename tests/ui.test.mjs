// UI playthrough tests (jsdom). Run:
//   cd tests && npm install && node ui.test.mjs
// Covers v1.4: single-click higher die, destination click = that die, hover
// preview, Confirm gate, Auto bear-off, difficulty lock, board skins
// (deploy-pending + mocked equip tx), center dice, decluttered page.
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
const appJs = readFileSync(new URL('../js/app.js', import.meta.url), 'utf8');
check('v1.4 label + confirm/auto/skin picker in page',
  html.includes('v1.4') && html.includes('id="confirmBtn"') &&
  html.includes('id="autoBtn"') && html.includes('id="skinRow"'));
check('decluttered: no How-it-works prose, one-line hint only',
  !html.includes('How it works') && html.includes('class="hint"') &&
  html.length < 5200);
check('dice live in board center overlay, pointer-events none',
  html.includes('class="board-wrap"') && html.includes('class="dice-center"') &&
  css.includes('.dice-center{position:absolute') && css.includes('pointer-events:none') &&
  css.includes('.dice-center.human{align-items:flex-end') &&
  css.includes('.dice-center.ai{align-items:flex-start'));
check('winter snowfall + reduced-motion off switch in CSS',
  css.includes('.snow{') && css.includes('@keyframes snowFall') &&
  css.includes('.snow{display:none}'));
check('four extra skins in CSS', [1, 2, 3, 4].every((i) =>
  css.includes(`body[data-skin="${i}"]`) && css.includes(`.skin-swatch-${i}{`)));
check('no double-click move logic left', !appJs.includes('dblclick'));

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
const cellEl = (key) => document.querySelector(`[data-cell="${key}"]`);
const badgeOf = (key) => { const b = cellEl(key).querySelector('.die-badge'); return b ? b.textContent : null; };
function pointer(el, type, x = 0, y = 0, pointerType = 'mouse') {
  const ev = new dom.window.MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 });
  Object.defineProperty(ev, 'pointerId', { value: 1 });
  Object.defineProperty(ev, 'pointerType', { value: pointerType });
  Object.defineProperty(ev, 'isPrimary', { value: true });
  el.dispatchEvent(ev);
}

// --- 0) setup state: difficulty selectable before the game starts ---
check('no game auto-started; difficulty enabled at setup',
  hooks.game === null && $('difficulty').disabled === false);
check('skin picker renders 5 swatches, Classic active, deploy pending',
  document.querySelectorAll('#skinRow .skin-swatch').length === 5 &&
  document.body.dataset.skin === '0' &&
  $('skinStatus').textContent.includes('deploy pending'));
document.querySelector('[data-skin="2"]').click();
await sleep(30);
check('skin click while deploy pending does not apply or fake a tx',
  hooks.currentSkin === 0 && document.body.dataset.skin === '0' &&
  $('status').textContent.includes('deploy pending'));

// --- 1) single click moves higher die; confirm gate; undo; difficulty lock ---
let s = empty();
s.board[12] = 1; s.off.white = 14; s.board[18] = -15;
hooks.stage(s);
check('difficulty locked once a game exists', $('difficulty').disabled === true);
await hooks.playHumanTurn([6, 3]);
check('human turn starts in moving phase', hooks.game.phase === 'moving');
check('dice shown on player (right) side of board center',
  $('diceZone').className.includes('human') &&
  $('diceZone').querySelectorAll('.die').length === 2);
clickCell('12'); // single click the checker on point 13
await sleep(80);
check('single click used the higher die (6: 13/7)',
  hooks.game.played.length === 1 && hooks.game.played[0].die === 6 && hooks.game.played[0].to === 6);
clickCell('3'); // highlighted destination: 7/4 with the 3
await sleep(80);
check('turn waits at Confirm instead of auto-passing',
  hooks.game.phase === 'confirm' && !$('confirmBtn').hidden &&
  $('status').textContent.includes('Confirm'));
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
check('difficulty still locked mid-game', $('difficulty').disabled === true);
$('resignBtn').click();
await sleep(30);
check('difficulty unlocked after game ends',
  hooks.game.phase === 'over' && $('difficulty').disabled === false);

// --- 2) no legal move: confirm to pass ---
s = empty();
s.bar.white = 1; s.off.white = 14;
for (let i = 18; i <= 23; i++) s.board[i] = -2;
s.board[17] = -3;
hooks.stage(s);
await hooks.playHumanTurn([6, 3]);
check('no-legal-move turn waits at Confirm',
  hooks.game.phase === 'confirm' && !$('confirmBtn').hidden &&
  $('status').textContent.includes('No move'));
await sleep(500);
check('AI still waiting before pass is confirmed', hooks.game.phase === 'confirm');
$('confirmBtn').click();
await waitFor(() => hooks.game.phase === 'awaitRoll', 'AI turn after pass confirm', 15000);
check('pass recorded with no moves', hooks.game.record.rolls[0].moves.length === 0);

// --- 3) auto bear-off: visibility rules + auto-play to completion ---
s = empty();
s.board[5] = 5; s.board[4] = 5; s.board[3] = 5;
s.board[2] = -1; s.board[18] = -14;
hooks.stage(s);
check('auto hidden while AI checker is in human home',
  !hooks.canAutoBearOff() && $('autoBtn').hidden);
s = empty();
s.board[5] = 5; s.board[4] = 5; s.board[3] = 5;
s.bar.black = 1; s.board[18] = -14;
hooks.stage(s);
check('auto hidden while AI is on the bar', !hooks.canAutoBearOff() && $('autoBtn').hidden);
s = empty();
s.board[12] = 1; s.off.white = 14; s.board[18] = -15;
hooks.stage(s);
check('auto hidden before all checkers are home', !hooks.canAutoBearOff() && $('autoBtn').hidden);

s = empty();
s.board[5] = 2; s.board[0] = 1; s.off.white = 12;
s.board[18] = -5; s.board[20] = -5; s.board[23] = -5;
hooks.stage(s);
check('auto offered in no-contact bear-off', hooks.canAutoBearOff() && !$('autoBtn').hidden);
$('autoBtn').click();
check('auto toggles on', hooks.game.auto === true);
$('autoBtn').click();
await sleep(600);
check('auto toggles off and does not roll', hooks.game.auto === false && hooks.game.phase === 'awaitRoll');
$('autoBtn').click();
await waitFor(() => hooks.game.phase === 'over', 'auto bear-off completes the game', 60000);
check('auto played the race to a win', hooks.game.result && hooks.game.result.winner === 'white');
check('auto button hidden at game over', $('autoBtn').hidden);
const humanRolls = hooks.game.record.rolls.filter((r) => r.turn === 'white');
check('every auto turn recorded exactly once with moves',
  humanRolls.length >= 1 && humanRolls.every((r) => r.moves.length > 0));

// --- 4) single click falls back to lower die; auto mid-turn ---
s = empty();
s.board[10] = 1; s.off.white = 14; s.board[4] = -2; s.board[1] = -2; s.board[18] = -11;
hooks.stage(s);
await hooks.playHumanTurn([6, 3]); // 11/5 blocked: only the 3 works
clickCell('10');
await sleep(80);
check('single click falls back to lower die when higher is blocked',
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

// --- 5) hover preview + destination click uses that specific (lower) die ---
s = empty();
s.board[12] = 1; s.board[10] = 1; s.off.white = 13; s.board[18] = -15;
hooks.stage(s);
await hooks.playHumanTurn([6, 3]); // 13->7/10, 11->5/8 (point numbers)
check('two movable sources, none pre-selected', hooks.game.selected === null);
pointer(cellEl('12'), 'pointerover');
check('hover shows both destinations with die badges',
  cellEl('6').classList.contains('dest') && badgeOf('6') === '6' &&
  cellEl('9').classList.contains('dest') && badgeOf('9') === '3' &&
  cellEl('12').classList.contains('hover-source'));
check('hover does not show the other checker destinations',
  !cellEl('4').classList.contains('dest') && !cellEl('7').classList.contains('dest'));
pointer(cellEl('10'), 'pointerover');
check('hover switches preview to the other checker',
  cellEl('4').classList.contains('dest') && badgeOf('4') === '6' &&
  cellEl('7').classList.contains('dest') && badgeOf('7') === '3' &&
  !cellEl('6').classList.contains('dest'));
$('board').dispatchEvent(new dom.window.MouseEvent('pointerleave', { bubbles: false }));
check('mouseleave clears hover preview',
  document.querySelectorAll('#board .dest').length === 0 &&
  document.querySelectorAll('#board .die-badge').length === 0);
pointer(cellEl('18'), 'pointerover');
check('hovering a non-movable checker shows nothing',
  document.querySelectorAll('#board .dest').length === 0);
pointer(cellEl('12'), 'pointerover', 0, 0, 'touch');
check('touch pointerover does not trigger hover preview',
  document.querySelectorAll('#board .dest').length === 0);

// hover checker, then click its LOWER-die destination: that die is used,
// and the destination click does not also move a checker from that point.
pointer(cellEl('12'), 'pointerover');
clickCell('9');
await sleep(80);
check('destination click moves previewed checker with that die (3: 13/10)',
  hooks.game.played.length === 1 && hooks.game.played[0].die === 3 &&
  hooks.game.played[0].from === 12 && hooks.game.played[0].to === 9);

// --- 6) bar checker: single click enters with higher die ---
s = empty();
s.bar.white = 1; s.off.white = 14; s.board[18] = -15;
hooks.stage(s);
await hooks.playHumanTurn([6, 3]); // enter on 24-6=18? blocked by stack; 24-3=21 open
clickCell('bar-white');
await sleep(80);
check('bar checker single click enters (higher legal die)',
  hooks.game.played.length === 1 && hooks.game.played[0].from === 'bar');

// --- 7) doubles show four center dice ---
s = empty();
s.board[12] = 2; s.off.white = 13; s.board[18] = -15;
hooks.stage(s);
await hooks.playHumanTurn([6, 6]);
check('doubles show four dice in center',
  $('diceZone').querySelectorAll('.die').length === 4 &&
  $('diceZone').className.includes('human'));

// --- 8) tiny press = single click move (not drag) ---
s = empty();
s.board[12] = 1; s.board[10] = 1; s.off.white = 13; s.board[18] = -15;
hooks.stage(s);
await hooks.playHumanTurn([6, 3]);
pointer(cellEl('12'), 'pointerdown', 100, 100);
pointer(cellEl('12'), 'pointermove', 103, 102);
pointer(cellEl('12'), 'pointerup', 103, 102);
clickCell('12');
await sleep(120);
check('press with tiny movement single-clicks with higher die, no drag clone',
  hooks.game.played.length === 1 && hooks.game.played[0].die === 6 &&
  !document.querySelector('.checker.dragging'));

// --- 9) drag beyond threshold still works; drop click is swallowed ---
s = empty();
s.board[12] = 1; s.off.white = 14; s.board[18] = -15;
hooks.stage(s);
await hooks.playHumanTurn([6, 3]);
pointer(cellEl('12'), 'pointerdown', 0, 0);
pointer(cellEl('12'), 'pointermove', 40, 0);
check('drag starts past threshold and glows destinations',
  !!document.querySelector('.checker.dragging') &&
  document.querySelectorAll('#board .dest').length >= 1);
pointer($('board'), 'pointerup', 0, 0);
await sleep(120);
check('drop on destination moves the checker', hooks.game.played.length === 1);
clickCell('9'); clickCell('6');
await sleep(80);
check('click after drag is swallowed', hooks.game.played.length === 1);

// --- 10) touch: single tap moves with higher die ---
s = empty();
s.board[12] = 1; s.off.white = 14; s.board[18] = -15;
hooks.stage(s);
await hooks.playHumanTurn([6, 3]);
pointer(cellEl('12'), 'pointerdown', 50, 50, 'touch');
pointer(cellEl('12'), 'pointerup', 50, 50, 'touch');
clickCell('12');
await sleep(120);
check('touch single tap moves with the higher die',
  hooks.game.played.length === 1 && hooks.game.played[0].die === 6);

// --- 11) skins: mocked equip tx flow ---
let equipCalls = [];
const mockDeps = (chainState) => ({
  configured: true,
  account: '0x00000000000000000000000000000000000000aa',
  fetchEquippedSkin: async () => chainState,
  equipSkinOnchain: async (from, id) => { equipCalls.push(id); return { hash: '0xabc' }; },
});
let ok = await hooks.selectSkin(2, mockDeps({ skinId: 0, hasEquipped: false }));
check('equip skin sends tx then applies after confirm',
  ok === true && equipCalls.join() === '2' && hooks.currentSkin === 2 &&
  document.body.dataset.skin === '2');
equipCalls = [];
ok = await hooks.selectSkin(0, mockDeps({ skinId: 2, hasEquipped: true }));
check('switching back to Classic also sends tx when skin equipped onchain',
  ok === true && equipCalls.join() === '0' && hooks.currentSkin === 0);
equipCalls = [];
ok = await hooks.selectSkin(3, mockDeps({ skinId: 3, hasEquipped: true }));
check('already-equipped skin applies without a tx',
  ok === true && equipCalls.length === 0 && hooks.currentSkin === 3);
equipCalls = [];
ok = await hooks.selectSkin(0, mockDeps({ skinId: 0, hasEquipped: false }));
check('Classic with nothing equipped onchain needs no tx',
  ok === true && equipCalls.length === 0 && hooks.currentSkin === 0);

console.log(`\nui tests: ${passed} passed, ${failed} failed`);
dom.window.close();
process.exit(failed ? 1 : 0);
