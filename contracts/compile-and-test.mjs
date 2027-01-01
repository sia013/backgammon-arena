// Compiles BackgammonRegistry.sol with solc 0.8.24 (optimizer on, 200 runs),
// writes BackgammonRegistry.abi.json + BackgammonRegistry.bytecode.txt, injects the
// bytecode into ../deploy.html, then runs logic tests on a local ganache EVM.
// Usage: npm install && node compile-and-test.mjs
import solc from "solc";
import ganache from "ganache";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(join(here, "BackgammonRegistry.sol"), "utf8");

const input = {
  language: "Solidity",
  sources: { "BackgammonRegistry.sol": { content: source } },
  settings: {
    optimizer: { enabled: true, runs: 200 },
    outputSelection: { "*": { "*": ["abi", "evm.bytecode.object", "evm.deployedBytecode.object"] } },
  },
};
const out = JSON.parse(solc.compile(JSON.stringify(input)));
const errors = (out.errors || []).filter((e) => e.severity === "error");
const warnings = (out.errors || []).filter((e) => e.severity !== "error");
if (warnings.length) console.log("warnings:", warnings.map((w) => w.message));
if (errors.length) { console.error(errors); process.exit(1); }
const c = out.contracts["BackgammonRegistry.sol"].BackgammonRegistry;
const abi = c.abi;
const bytecode = "0x" + c.evm.bytecode.object;
writeFileSync(join(here, "BackgammonRegistry.abi.json"), JSON.stringify(abi, null, 2) + "\n");
writeFileSync(join(here, "BackgammonRegistry.bytecode.txt"), bytecode + "\n");
console.log(`compiled OK · solc ${solc.version()} · deployment bytecode ${(bytecode.length - 2) / 2} bytes · deployed code ${c.evm.deployedBytecode.object.length / 2} bytes`);
console.log("functions:", abi.filter((x) => x.type === "function").map((x) => `${x.name}(${x.inputs.map((i) => i.type).join(",")})`).join("  "));
console.log("payable functions:", abi.filter((x) => x.stateMutability === "payable").length);

// Inject bytecode into deploy.html (between markers) so siya can deploy
// from his own wallet in the browser.
const deployPath = join(here, "..", "deploy.html");
if (existsSync(deployPath)) {
  let html = readFileSync(deployPath, "utf8");
  html = html.replace(/\/\*BYTECODE_START\*\/[\s\S]*?\/\*BYTECODE_END\*\//,
    `/*BYTECODE_START*/"${bytecode}"/*BYTECODE_END*/`);
  writeFileSync(deployPath, html);
  console.log("bytecode injected into deploy.html");
}

// --- local EVM tests ---
const sha3 = (await import("js-sha3")).default;
const keccak256 = sha3.keccak256;
const provider = ganache.provider({ logging: { quiet: true } });
const rpc = (method, params) => provider.request({ method, params });
const [alice, bob] = await rpc("eth_accounts", []);
const selector = (sig) => "0x" + keccak256(sig).slice(0, 8);
const word = (v) => BigInt(v).toString(16).padStart(64, "0");
const addrWord = (a) => a.toLowerCase().slice(2).padStart(64, "0");
const bytes32 = (hex) => hex.replace(/^0x/, "").padStart(64, "0");
const call = (to, data, from) => rpc("eth_call", [{ to, data, from }, "latest"]);
const send = async (from, to, data, value) => {
  const hash = await rpc("eth_sendTransaction", [{ from, to, data, gas: "0x50000", ...(value ? { value } : {}) }]);
  let receipt = null;
  while (!receipt) receipt = await rpc("eth_getTransactionReceipt", [hash]);
  return receipt;
};
const words = (hex) => {
  const o = [];
  for (let i = 2; i + 64 <= hex.length; i += 64) o.push(BigInt("0x" + hex.slice(i, i + 64)));
  return o;
};
let passed = 0, failed = 0;
const check = (name, cond) => { console.log((cond ? "PASS" : "FAIL") + " " + name); cond ? passed++ : failed++; };
const expectRevert = async (name, from, to, data) => {
  let reverted = false;
  try { await call(to, data, from); } catch { reverted = true; }
  check(name, reverted);
};

const START = selector("startMatch(uint8,bytes32)");
const FINISH = selector("finishMatch(uint256,bool,uint8,bytes32,bytes32)");
const PSTATS = selector("playerStats(address)");
const GSTATS = selector("globalStats()");
const GETMATCH = selector("getMatch(uint256)");

const deployHash = await rpc("eth_sendTransaction", [{ from: alice, data: bytecode, gas: "0x200000" }]);
let dr = null;
while (!dr) dr = await rpc("eth_getTransactionReceipt", [deployHash]);
const addr = dr.contractAddress;
console.log("deployed locally at", addr, "· deploy gas used", Number(BigInt(dr.gasUsed)));
check("deploy succeeds", dr.status === "0x1");

// seed + commitment (commitment = keccak256(seed bytes))
const seed = "11".repeat(32);
const commitment = keccak256(Buffer.from(seed, "hex"));
const recordHash = keccak256("game-record-1");

// start match 1 (alice, mode 0)
let r = await send(alice, addr, START + word(0) + bytes32(commitment));
check("startMatch succeeds", r.status === "0x1");
check("MatchStarted event emitted", r.logs.length === 1);
check("matchId in event topic = 1", BigInt(r.logs[0].topics[1]) === 1n);
console.log("startMatch gas used", Number(BigInt(r.gasUsed)));

await expectRevert("empty commitment rejected", alice, addr, START + word(0) + bytes32("0"));

// wrong player cannot finish
await expectRevert("wrong player finish rejected", bob, addr,
  FINISH + word(1) + word(1) + word(2) + bytes32(recordHash) + bytes32(seed));
// bad seed reveal rejected
await expectRevert("bad seed reveal rejected", alice, addr,
  FINISH + word(1) + word(1) + word(2) + bytes32(recordHash) + bytes32("22".repeat(32)));
// bad points rejected
await expectRevert("points=0 rejected", alice, addr,
  FINISH + word(1) + word(1) + word(0) + bytes32(recordHash) + bytes32(seed));
await expectRevert("points=4 rejected", alice, addr,
  FINISH + word(1) + word(1) + word(4) + bytes32(recordHash) + bytes32(seed));
// unknown match rejected
await expectRevert("unknown match rejected", alice, addr,
  FINISH + word(99) + word(1) + word(1) + bytes32(recordHash) + bytes32(seed));

// finish match 1: alice wins a gammon (2 points)
r = await send(alice, addr, FINISH + word(1) + word(1) + word(2) + bytes32(recordHash) + bytes32(seed));
check("finishMatch succeeds", r.status === "0x1");
check("MatchFinished event emitted", r.logs.length === 1);
console.log("finishMatch gas used", Number(BigInt(r.gasUsed)));

// double finish rejected
await expectRevert("double finish rejected", alice, addr,
  FINISH + word(1) + word(1) + word(2) + bytes32(recordHash) + bytes32(seed));

// stats after 1 win: started,finished,wins,losses,winStreak,bestStreak,lastPlayed
let st = words(await call(addr, PSTATS + addrWord(alice), alice));
check("alice stats 1/1/1/0 streak 1/1", st[0] === 1n && st[1] === 1n && st[2] === 1n && st[3] === 0n && st[4] === 1n && st[5] === 1n);
check("alice lastPlayed set", st[6] > 0n);

// getMatch reflects result
let m = words(await call(addr, GETMATCH + word(1), alice));
check("getMatch finished/won/points", m[3] === 1n && m[4] === 1n && m[5] === 2n);

// second match: alice wins again -> streak 2; third: alice loses -> streak resets, best stays 2
const seed2 = "33".repeat(32), commit2 = keccak256(Buffer.from(seed2, "hex"));
await send(alice, addr, START + word(0) + bytes32(commit2));
await send(alice, addr, FINISH + word(2) + word(1) + word(1) + bytes32(recordHash) + bytes32(seed2));
st = words(await call(addr, PSTATS + addrWord(alice), alice));
check("streak 2 after second win", st[4] === 2n && st[5] === 2n && st[2] === 2n);

const seed3 = "44".repeat(32), commit3 = keccak256(Buffer.from(seed3, "hex"));
await send(alice, addr, START + word(0) + bytes32(commit3));
await send(alice, addr, FINISH + word(3) + word(0) + word(3) + bytes32(recordHash) + bytes32(seed3));
st = words(await call(addr, PSTATS + addrWord(alice), alice));
check("loss resets streak, best=2, W2 L1", st[4] === 0n && st[5] === 2n && st[2] === 2n && st[3] === 1n);
check("started=3 finished=3", st[0] === 3n && st[1] === 3n);

// bob starts a match -> global totals: started 4, finished 3, players 2
await send(bob, addr, START + word(0) + bytes32(commitment));
let g = words(await call(addr, GSTATS, alice));
check("globalStats started=4 finished=3 players=2", g[0] === 4n && g[1] === 3n && g[2] === 2n);

// no payable: plain ETH transfer reverts; contract balance stays 0
let ethReverted = false;
try {
  const h = await rpc("eth_sendTransaction", [{ from: bob, to: addr, value: "0x1", gas: "0x30000" }]);
  let rec = null; while (!rec) rec = await rpc("eth_getTransactionReceipt", [h]);
  ethReverted = rec.status === "0x0";
} catch { ethReverted = true; }
check("contract rejects plain ETH (holds no funds)", ethReverted);
check("contract balance is 0", BigInt(await rpc("eth_getBalance", [addr, "latest"])) === 0n);

console.log(`\ncontract tests: ${passed} passed, ${failed} failed`);
await provider.disconnect();
process.exit(failed ? 1 : 0);
