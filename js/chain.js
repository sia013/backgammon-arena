// Backgammon Arena — wallet + Soneium integration (EIP-1193, no libraries).
// Exactly two transactions per onchain match: startMatch + finishMatch.
// No money, no wagering: the registry contract holds no funds.

// BackgammonRegistry on Soneium, deployed 2027-01-01 by the project owner.
// Deploy tx: 0x97bddf7a476f6df1f2816ddbdf648b8f3203538d084cc23265de89eba8b41969
export const CONTRACT_ADDRESS = "0x77226400835a7c65111fd416881d6a79511dd7c1";

// BackgammonSkins on Soneium — NOT deployed yet. siya deploys it himself from
// deploy.html (so he is deployer of record), then this gets his address.
// Until then the skin picker shows a "deploy pending" state and sends no tx.
export const SKINS_CONTRACT_ADDRESS = "";

export const CHAIN = {
  chainId: 1868,
  chainIdHex: "0x74c",
  chainName: "Soneium",
  rpcUrls: ["https://rpc.soneium.org"],
  blockExplorerUrls: ["https://soneium.blockscout.com"],
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
};

import { keccak256, selector, hexToBytes, bytesToHex, utf8Bytes } from "./keccak.js";

export const contractConfigured = () => /^0x[0-9a-fA-F]{40}$/.test(CONTRACT_ADDRESS);
export const skinsConfigured = () => /^0x[0-9a-fA-F]{40}$/.test(SKINS_CONTRACT_ADDRESS);
export const explorerTx = (hash) => `${CHAIN.blockExplorerUrls[0]}/tx/${hash}`;
export const explorerAddress = (a) => `${CHAIN.blockExplorerUrls[0]}/address/${a}`;

const word = (v) => BigInt(v).toString(16).padStart(64, "0");
const bytes32Word = (hex) => hex.replace(/^0x/, "").padStart(64, "0");
const addrWord = (a) => a.toLowerCase().slice(2).padStart(64, "0");

export function getProvider() {
  return typeof window !== "undefined" ? window.ethereum : undefined;
}

export async function connectWallet() {
  const provider = getProvider();
  if (!provider) throw new Error("No wallet found. Install MetaMask or another EVM wallet, or play Practice mode.");
  const accounts = await provider.request({ method: "eth_requestAccounts" });
  if (!accounts || !accounts.length) throw new Error("Wallet connection was rejected.");
  await ensureChain(provider);
  return accounts[0];
}

export async function ensureChain(provider) {
  const current = await provider.request({ method: "eth_chainId" });
  if (current && current.toLowerCase() === CHAIN.chainIdHex) return;
  try {
    await provider.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: CHAIN.chainIdHex }],
    });
  } catch (err) {
    if (err && err.code === 4902) {
      await provider.request({
        method: "wallet_addEthereumChain",
        params: [{
          chainId: CHAIN.chainIdHex,
          chainName: CHAIN.chainName,
          rpcUrls: CHAIN.rpcUrls,
          blockExplorerUrls: CHAIN.blockExplorerUrls,
          nativeCurrency: CHAIN.nativeCurrency,
        }],
      });
    } else {
      throw new Error("Please switch your wallet to Soneium (chain 1868) to play onchain.");
    }
  }
}

async function waitReceipt(provider, hash) {
  for (let i = 0; i < 120; i++) {
    const receipt = await provider.request({ method: "eth_getTransactionReceipt", params: [hash] });
    if (receipt) {
      if (receipt.status !== "0x1") throw new Error("Transaction reverted onchain.");
      return receipt;
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error("Timed out waiting for the transaction. Check the explorer: " + explorerTx(hash));
}

async function sendTx(from, data, to = CONTRACT_ADDRESS) {
  const provider = getProvider();
  await ensureChain(provider);
  const hash = await provider.request({
    method: "eth_sendTransaction",
    params: [{ from, to, data }],
  });
  const receipt = await waitReceipt(provider, hash);
  return { hash, receipt };
}

// --- dice seed -------------------------------------------------------------
export function randomSeed() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}
export const seedCommitment = (seedHex) => keccak256(hexToBytes(seedHex));

// Deterministic dice from the committed seed: roll i is derived from
// keccak256(seed || i). Revealing the seed at match end lets anyone
// re-derive every roll and confirm the dice never changed mid-game.
export function diceFromSeed(seedHex, rollIndex) {
  const seed = hexToBytes(seedHex);
  const dice = [];
  let counter = 0;
  while (dice.length < 2) {
    const buf = new Uint8Array(32 + 4 + 1);
    buf.set(seed, 0);
    new DataView(buf.buffer).setUint32(32, rollIndex, false);
    buf[36] = counter++;
    const hash = hexToBytes(keccak256(buf));
    for (const b of hash) {
      if (dice.length >= 2) break;
      if (b < 252) dice.push((b % 6) + 1); // rejection sampling: unbiased 1..6
    }
  }
  return dice;
}

export const recordHashOf = (record) => keccak256(utf8Bytes(JSON.stringify(record)));

// --- contract calls ----------------------------------------------------------
const MATCH_STARTED_TOPIC = keccak256(utf8Bytes("MatchStarted(uint256,address,uint8,bytes32,uint256)"));

export async function startMatchOnchain(from, mode, commitment) {
  const data = selector("startMatch(uint8,bytes32)") + word(mode) + bytes32Word(commitment);
  const { hash, receipt } = await sendTx(from, data);
  const log = (receipt.logs || []).find(
    (l) => l.topics && l.topics[0] === MATCH_STARTED_TOPIC &&
      l.address && l.address.toLowerCase() === CONTRACT_ADDRESS.toLowerCase()
  );
  if (!log) throw new Error("Match started but matchId not found in receipt.");
  return { hash, matchId: BigInt(log.topics[1]) };
}

export async function finishMatchOnchain(from, matchId, won, points, recordHash, seed) {
  const data = selector("finishMatch(uint256,bool,uint8,bytes32,bytes32)")
    + word(matchId) + word(won ? 1 : 0) + word(points)
    + bytes32Word(recordHash) + bytes32Word(seed);
  const { hash } = await sendTx(from, data);
  return { hash };
}

function decodeWords(hex) {
  const out = [];
  for (let i = 2; i + 64 <= hex.length; i += 64) out.push(BigInt("0x" + hex.slice(i, i + 64)));
  return out;
}

export async function fetchPlayerStats(address) {
  const provider = getProvider();
  const data = selector("playerStats(address)") + addrWord(address);
  const res = await provider.request({
    method: "eth_call",
    params: [{ to: CONTRACT_ADDRESS, data }, "latest"],
  });
  const w = decodeWords(res);
  return {
    started: Number(w[0]), finished: Number(w[1]), wins: Number(w[2]),
    losses: Number(w[3]), winStreak: Number(w[4]), bestStreak: Number(w[5]),
    lastPlayed: Number(w[6]),
  };
}

export async function fetchGlobalStats() {
  const provider = getProvider();
  const data = selector("globalStats()");
  const res = await provider.request({
    method: "eth_call",
    params: [{ to: CONTRACT_ADDRESS, data }, "latest"],
  });
  const w = decodeWords(res);
  return { started: Number(w[0]), finished: Number(w[1]), players: Number(w[2]) };
}

// --- board skins (BackgammonSkins) -----------------------------------------
// Changing skin = one equipSkin transaction (gas only, no payment).
export async function equipSkinOnchain(from, skinId) {
  const data = selector("equipSkin(uint8)") + word(skinId);
  const { hash } = await sendTx(from, data, SKINS_CONTRACT_ADDRESS);
  return { hash };
}

export async function fetchEquippedSkin(address) {
  const provider = getProvider();
  const call = async (sig) => provider.request({
    method: "eth_call",
    params: [{ to: SKINS_CONTRACT_ADDRESS, data: selector(sig) + addrWord(address) }, "latest"],
  });
  const [skin, has] = await Promise.all([
    call("equippedSkin(address)"), call("hasEquippedSkin(address)"),
  ]);
  return { skinId: Number(BigInt(skin)), hasEquipped: BigInt(has) !== 0n };
}
