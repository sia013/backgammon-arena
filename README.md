# Backgammon Arena

**Live:** https://backgammonarena.vercel.app

**Contract (Soneium):**
[`0x77226400835a7c65111fd416881d6a79511dd7c1`](https://soneium.blockscout.com/address/0x77226400835a7c65111fd416881d6a79511dd7c1)
— deploy tx
[`0x97bddf7a…41969`](https://soneium.blockscout.com/tx/0x97bddf7a476f6df1f2816ddbdf648b8f3203538d084cc23265de89eba8b41969)
(2027-01-01, deployed by the project owner).
**Source verified on [Soneium Blockscout](https://soneium.blockscout.com/address/0x77226400835a7c65111fd416881d6a79511dd7c1)**
(partial match, verified 2027-01-01; compiler v0.8.24+commit.e11b9ed9,
optimizer 200 runs, MIT).

**Skins contract (Soneium):**
[`0x3f73092F2dd5D92740E939a1891b0834E348B60A`](https://soneium.blockscout.com/address/0x3f73092F2dd5D92740E939a1891b0834E348B60A)
— deploy tx
[`0x3ccb1a1b…4901c`](https://soneium.blockscout.com/tx/0x3ccb1a1bd174576bb31f8175e6f7a978435c357336e5ae4c6926a63b3474901c)
(2027-01-01, deployed by the project owner; runtime bytecode verified
byte-identical to the locally compiled `BackgammonSkins`).
**Source verified on [Soneium Blockscout](https://soneium.blockscout.com/address/0x3f73092F2dd5D92740E939a1891b0834E348B60A?tab=contract)**
(partial match, verified 2027-01-01; compiler v0.8.24+commit.e11b9ed9,
optimizer 200 runs, MIT).

Backgammon (nard) against an AI opponent, with match results recorded onchain.
Built for the **Sony Onchain Entertainment Incubation Program** on **Soneium** —
chain-agnostic by design, so it can expand to other EVM chains later.

**No money, no wagering.** The registry contract holds no funds, has no owner
and no admin or payable functions.

## How a match works

Gameplay is fully offchain. An onchain match uses exactly **two transactions**:

1. **Start** — `startMatch(mode, seedCommitment)` commits `keccak256(seed)` for a
   random dice seed generated in the browser.
2. **Finish** — `finishMatch(matchId, won, points, recordHash, seed)` reveals the
   seed and records the result. The contract checks the reveal against the
   commitment, so the dice sequence (derived deterministically from the seed)
   can be re-derived and verified by anyone afterwards.

Practice mode needs no wallet and sends no transactions.

## Features (v1.4)

- Complete backgammon rules: bar entry, hitting blots, blocked points, doubles,
  must-use-maximum-dice and higher-die rules, bearing off (exact + overshoot),
  gammon / backgammon scoring (1 / 2 / 3 points)
- Heuristic AI (Easy / Medium / Hard) that evaluates every legal move sequence.
  Difficulty is chosen before the game starts and locked while it runs.
- **Single-click moves**: click/tap a checker to move it with the higher die;
  hover previews every destination with a die-number badge, and clicking a
  highlighted point moves with that point's die. Drag-and-drop also works.
- Dice roll in the middle of the board — yours on the right, the AI's on the
  left — with a tumble animation; spent dice dim with a check.
- **Confirm step**: after your dice are used up (or you have no legal move),
  the AI rolls only once you press *Confirm* — Undo stays available until then.
- **Auto bear-off**: once all your checkers are home and no AI checker can
  hit, an *Auto* button appears; auto mode rolls and plays optimal bear-off
  moves until the game ends or you tap it off.
- **Board skins**: Classic Wood (default) plus Winter Frost, Midnight Neon,
  Royal Emerald and Desert Sunset. Changing skin sends one `equipSkin`
  transaction on Soneium (gas only, no payment) to the BackgammonSkins
  contract; the equipped skin is read back from chain on wallet connect.
- Winter atmosphere (snowfall, frosty accents) around the wooden board;
  `prefers-reduced-motion` disables the snow and animations.
- Minimal UI copy, move log, resign, copyable JSON game record, onchain
  player stats (wins/losses, win streaks, matches recorded).

## Architecture

Vanilla static site, no build step.

```
index.html          page shell
styles.css          board + UI styling
js/engine.js        pure backgammon engine (rules, legal sequences)
js/ai.js            heuristic AI over legal sequences
js/keccak.js        dependency-free Keccak-256
js/chain.js         wallet + Soneium integration; CONTRACT_ADDRESS lives here
js/app.js           UI + game flow
contracts/BackgammonRegistry.sol   match registry (Solidity 0.8.24, MIT)
contracts/BackgammonSkins.sol      equipped board skin per player (Solidity 0.8.24, MIT)
deploy.html         unlinked page to deploy the contract from your own wallet
tests/engine.test.mjs        engine / AI / keccak unit tests
tests/ui.test.mjs            jsdom UI playthrough tests (v1.4 controls)
```

## Run locally

```bash
python3 -m http.server 8000
# open http://localhost:8000
```

## Tests

```bash
node tests/engine.test.mjs
cd tests && npm install && node ui.test.mjs
cd ../contracts && npm install && node compile-and-test.mjs && node compile-skins-and-test.mjs
```

The contract script compiles with solc 0.8.24 (optimizer, 200 runs), writes the
ABI/bytecode, injects the bytecode into `deploy.html`, and runs the full
start/finish flow plus rejection cases on a local EVM.

## Deploy the contract (Soneium)

Done for Soneium mainnet (address above). For a fresh deployment on another
chain, the contract is deployed by the project owner from their own wallet so
they are the deployer of record:

1. Open `deploy.html` on the live site (it is intentionally unlinked).
2. Connect the builder wallet; the page switches/adds Soneium
   (chain 1868, RPC `https://rpc.soneium.org`, explorer
   `https://soneium.blockscout.com`). A small amount of ETH on Soneium is needed
   for gas.
3. Confirm the deployment, copy the contract address.
4. Set `CONTRACT_ADDRESS` at the top of `js/chain.js` to that address and
   redeploy the site. Until then, onchain mode shows a clear notice and
   practice mode works normally.
5. Verify the source on Blockscout: contract `BackgammonRegistry`, compiler
   `v0.8.24+commit.e11b9ed9`, optimizer enabled with 200 runs, no constructor
   arguments, MIT. (Already done for the Soneium deployment above — source
   verified, partial match.)

## Skins contract (Soneium) — deployed

`BackgammonSkins` is deployed on Soneium at
[`0x3f73092F2dd5D92740E939a1891b0834E348B60A`](https://soneium.blockscout.com/address/0x3f73092F2dd5D92740E939a1891b0834E348B60A)
(deploy tx
[`0x3ccb1a1b…4901c`](https://soneium.blockscout.com/tx/0x3ccb1a1bd174576bb31f8175e6f7a978435c357336e5ae4c6926a63b3474901c),
2027-01-01, deployed by the project owner from their own wallet) and wired
into the app via `SKINS_CONTRACT_ADDRESS` in `js/chain.js`. Changing skin in
the game sends one `equipSkin` transaction (gas only).

To redeploy on another chain, use the **BackgammonSkins** card on
https://backgammonarena.vercel.app/deploy.html, then update
`SKINS_CONTRACT_ADDRESS` in `js/chain.js`.

Source verification: done on
[Soneium Blockscout](https://soneium.blockscout.com/address/0x3f73092F2dd5D92740E939a1891b0834E348B60A?tab=contract)
(partial match, verified 2027-01-01; contract `BackgammonSkins`, file
`contracts/BackgammonSkins.sol`, compiler `v0.8.24+commit.e11b9ed9`,
optimizer enabled with 200 runs, no constructor arguments, MIT).

## Roadmap

- Player-vs-player matches (friend links, matchmaking)
- Seasons, leaderboards and tournaments
- More collectible boards / dice / checkers as cosmetics
- Additional chains alongside Soneium

## License

MIT
