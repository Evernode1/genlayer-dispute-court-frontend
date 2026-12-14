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

Open the printed URL, connect MetaMask (the app adds/switches to GenLayer
Studionet, chain 61999), and fund the account with GEN from the Studio
faucet/accounts page. No custom RPC endpoint is configured: `genlayer-js`
uses the chain definition's endpoint.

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
  App.jsx              shell: wallet, data loading, tabs/hash pages, transaction runner, activity log
  genlayer.js          client, wei helpers, read/write wrappers, Studionet switch, error text
  format.js            status labels, date and address helpers
  main.jsx             entry point with an error boundary
  components/          Rail, Detail, OpenCase, Stats, Reputation, Admin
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
Variables. Testnet only; never use a mainnet key. Wallet signing happens in
the visitor's own injected wallet; the app holds no keys.
