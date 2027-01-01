// Compiles BackgammonSkins.sol with solc 0.8.24 (optimizer on, 200 runs),
// writes BackgammonSkins.abi.json + BackgammonSkins.bytecode.txt, injects the
// bytecode into ../deploy.html, then runs logic tests on a local ganache EVM.
// Usage: npm install && node compile-skins-and-test.mjs
import solc from "solc";
import ganache from "ganache";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(join(here, "BackgammonSkins.sol"), "utf8");

const input = {
  language: "Solidity",
  sources: { "BackgammonSkins.sol": { content: source } },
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
const c = out.contracts["BackgammonSkins.sol"].BackgammonSkins;
const abi = c.abi;
const bytecode = "0x" + c.evm.bytecode.object;
writeFileSync(join(here, "BackgammonSkins.abi.json"), JSON.stringify(abi, null, 2) + "\n");
writeFileSync(join(here, "BackgammonSkins.bytecode.txt"), bytecode + "\n");
console.log(`compiled OK · solc ${solc.version()} · deployment bytecode ${(bytecode.length - 2) / 2} bytes · deployed code ${c.evm.deployedBytecode.object.length / 2} bytes`);
console.log("functions:", abi.filter((x) => x.type === "function").map((x) => `${x.name}(${x.inputs.map((i) => i.type).join(",")})`).join("  "));
console.log("payable functions:", abi.filter((x) => x.stateMutability === "payable").length);

const deployPath = join(here, "..", "deploy.html");
if (existsSync(deployPath)) {
  let html = readFileSync(deployPath, "utf8");
  if (!html.includes("SKINS_BYTECODE_START")) {
    console.error("deploy.html has no SKINS_BYTECODE markers — bytecode NOT injected");
    process.exit(1);
  }
  html = html.replace(/\/\*SKINS_BYTECODE_START\*\/[\s\S]*?\/\*SKINS_BYTECODE_END\*\//,
    `/*SKINS_BYTECODE_START*/"${bytecode}"/*SKINS_BYTECODE_END*/`);
  writeFileSync(deployPath, html);
  console.log("skins bytecode injected into deploy.html");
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
const call = (to, data, from) => rpc("eth_call", [{ to, data, from }, "latest"]);
const send = async (from, to, data, value) => {
  const hash = await rpc("eth_sendTransaction", [{ from, to, data, gas: "0x50000", ...(value ? { value } : {}) }]);
  let receipt = null;
  while (!receipt) receipt = await rpc("eth_getTransactionReceipt", [hash]);
  return receipt;
};
let passed = 0, failed = 0;
const check = (name, cond) => { console.log((cond ? "PASS" : "FAIL") + " " + name); cond ? passed++ : failed++; };
const expectRevert = async (name, from, to, data) => {
  let reverted = false;
  try { await call(to, data, from); } catch { reverted = true; }
  check(name, reverted);
};

const EQUIP = selector("equipSkin(uint8)");
const EQUIPPED = selector("equippedSkin(address)");
const HAS = selector("hasEquippedSkin(address)");
const TOTAL = selector("totalEquips()");
const MAXID = selector("MAX_SKIN_ID()");

const deployHash = await rpc("eth_sendTransaction", [{ from: alice, data: bytecode, gas: "0x200000" }]);
let dr = null;
while (!dr) dr = await rpc("eth_getTransactionReceipt", [deployHash]);
const addr = dr.contractAddress;
console.log("deployed locally at", addr, "· deploy gas used", Number(BigInt(dr.gasUsed)));
check("deploy succeeds", dr.status === "0x1");
check("MAX_SKIN_ID = 4", BigInt(await call(addr, MAXID, alice)) === 4n);
check("default equipped = 0, hasEquipped = false",
  BigInt(await call(addr, EQUIPPED + addrWord(alice), alice)) === 0n &&
  BigInt(await call(addr, HAS + addrWord(alice), alice)) === 0n);

let r = await send(alice, addr, EQUIP + word(2));
check("equipSkin(2) succeeds", r.status === "0x1");
check("SkinEquipped event emitted", r.logs.length === 1);
console.log("equipSkin gas used", Number(BigInt(r.gasUsed)));
check("equipped = 2, hasEquipped = true",
  BigInt(await call(addr, EQUIPPED + addrWord(alice), alice)) === 2n &&
  BigInt(await call(addr, HAS + addrWord(alice), alice)) === 1n);

r = await send(alice, addr, EQUIP + word(0)); // back to Classic also works
check("re-equip Classic (0) succeeds", r.status === "0x1" &&
  BigInt(await call(addr, EQUIPPED + addrWord(alice), alice)) === 0n &&
  BigInt(await call(addr, HAS + addrWord(alice), alice)) === 1n);

await expectRevert("invalid skin 5 rejected", alice, addr, EQUIP + word(5));
await expectRevert("invalid skin 255 rejected", alice, addr, EQUIP + word(255));

// per-address isolation: bob unaffected by alice, then equips his own
check("bob still default / not equipped",
  BigInt(await call(addr, EQUIPPED + addrWord(bob), bob)) === 0n &&
  BigInt(await call(addr, HAS + addrWord(bob), bob)) === 0n);
await send(bob, addr, EQUIP + word(4));
check("bob equipped 4, alice still 0",
  BigInt(await call(addr, EQUIPPED + addrWord(bob), bob)) === 4n &&
  BigInt(await call(addr, EQUIPPED + addrWord(alice), alice)) === 0n);
check("totalEquips = 3", BigInt(await call(addr, TOTAL, alice)) === 3n);

// no payable: plain ETH transfer reverts; contract balance stays 0
let ethReverted = false;
try {
  const h = await rpc("eth_sendTransaction", [{ from: bob, to: addr, value: "0x1", gas: "0x30000" }]);
  let rec = null; while (!rec) rec = await rpc("eth_getTransactionReceipt", [h]);
  ethReverted = rec.status === "0x0";
} catch { ethReverted = true; }
check("contract rejects plain ETH (holds no funds)", ethReverted);
check("contract balance is 0", BigInt(await rpc("eth_getBalance", [addr, "latest"])) === 0n);

console.log(`\nskins contract tests: ${passed} passed, ${failed} failed`);
await provider.disconnect();
process.exit(failed ? 1 : 0);
