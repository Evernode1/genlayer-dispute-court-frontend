# DisputeCourt (frontend)

React + Vite + `genlayer-js`. Covers every function of `contract/dispute_court.py`:
the claimant stakes a deposit and locks 1–8 fixed weighted questions, the
respondent joins with an exactly matching deposit, each side files a statement
plus evidence URLs that validators pin as hash-verified snapshots, validators
answer each question C/R/U under exact agreement, the contract maps answers to
a fixed 100/0, 70/30, 50/50, 30/70, or 0/100 split, and either party may
appeal once with a bond for a citation-verified recheck before settlement.

## Run

```
cd frontend
cp .env.example .env      # set VITE_CONTRACT_ADDRESS to your deployed contract
npm install
npm run dev
```

Open the printed URL and connect a wallet (below), then fund the account with
GEN from the Studio faucet/accounts page. No custom RPC endpoint is
configured: `genlayer-js` uses the chain definition's endpoint.

## Wallets

The header **Connect wallet** button opens the same flow as SkillProof, with
three ways in:

1. **Create a built-in wallet** — a fresh key generated in the browser,
   encrypted with your password (PBKDF2 + AES-GCM) and stored in
   `localStorage` (`dc.wallet.v1`). Reloading shows **Unlock 0x…**; the
   Account modal can reveal/copy the key, lock it, or forget it from this
   device. Testnets only.
2. **Import a private key** — an existing testnet key, stored encrypted the
   same way.
3. **Browser wallet** — any EVM wallet found via EIP-6963 (MetaMask, Rabby,
   Coinbase Wallet, Trust, OKX, Phantom, Brave…), with phone deep links when
   none is injected. Connecting asks the wallet to switch to GenLayer
   Studionet (chain 61999), adding the chain if needed; a wrong network shows
   an amber dot and a switch banner. The last browser wallet auto-reconnects
   on reload (`dc.lastInjected`).

Writes sign either with the built-in wallet's local `genlayer-js` account or
through the browser wallet's own provider; reads always go to the chain
definition's endpoint.

## What each screen does

| Screen | Contract calls |
|---|---|
| Header stats, paused banner, owner tag | `get_platform_stats`, `get_config` |
| Home | hero, how it works, stats preview |
| Cases (status chips, cards, progress rail) | `get_platform_stats` (`next_case_id`) + `get_case(id)` enumeration |
| Case detail (`#case-<id>`) | `join_case` (payable, exact deposit), `decline_case`, `cancel_case`, `claim_no_show`, `submit_evidence`, `lock_evidence`, `rule`, `accept_ruling`, `appeal` (payable, exact bond), `rule_appeal`, `settle` — each shown only for the right role/state |
| Open case | `open_case` (payable deposit; questions JSON, weights sum to 100) |
| Stats | `get_platform_stats`, `get_config`, `preview_split` tool |
| Reputation | `get_reputation(party)` lookup |
| Admin (owner only) | `pause` / `unpause` (blocks new cases and joins only) |

## Structure

```
frontend/src/
  App.jsx              shell: data loading, tabs/hash pages, transaction runner, activity log
  genlayer.js          clients (reader / built-in / browser wallet), wei helpers, Studionet switch
  wallet.js            built-in wallet crypto (PBKDF2 + AES-GCM), EIP-6963 discovery, deep links
  useWallet.js         wallet state machine: none / burner-locked / burner-unlocked / injected
  format.js            status labels, date and address helpers
  main.jsx             entry point with an error boundary
  components/          Wallet (connect/unlock/account modals), Rail, Detail, OpenCase, Stats, Reputation, Admin
```

## Safety in the UI

- Money is `BigInt` wei only. GEN text is parsed with a strict regex, never floats.
- Join and appeal send exactly the deposit/bond from the case record.
- Buttons are disabled while a transaction is pending, and every action shows
  a plain success or error message. Contract-side rules are enforced on-chain;
  the UI only mirrors them.
- Read results can come back as `Map`/`bigint` (or a JSON string); `plain()`
  in `src/genlayer.js` normalises them.

## Deploy on Vercel

Import this `frontend/` folder as a Vercel project (framework preset **Vite**,
root directory `frontend`). Set `VITE_CONTRACT_ADDRESS` (and optionally
`VITE_GENLAYER_NETWORK=studionet`) in Project → Settings → Environment
Variables. Testnet only; never use a mainnet key. A built-in wallet's key
never leaves the visitor's browser (encrypted at rest, decrypted in memory
only while unlocked); browser-wallet signing happens in the visitor's wallet.
