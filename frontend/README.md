# GenLayer AI Dispute Court frontend (`frontend/`)

Vercel-ready Vite + React + TypeScript frontend for the **DisputeCourt**
GenLayer Intelligent Contract (`../contract/dispute_court.py`): the claimant
stakes a deposit and locks 1–8 fixed weighted questions, the respondent joins
with an exactly matching deposit, each side files a statement plus evidence
URLs that validators pin as hash-verified snapshots, validators answer each
question C/R/U under exact agreement, the contract maps answers to a fixed
100/0, 70/30, 50/50, 30/70, or 0/100 split, and either party may appeal once
with a bond for a citation-verified recheck before settlement.

The wiring in `src/lib/chain.ts` is reconciled against the actual contract
signatures (not an assumed ABI); `npm run build` passes.

## Live mode vs demo mode (read this first)

| | Live | Demo |
| --- | --- | --- |
| Trigger | `VITE_CONTRACT_ADDRESS` set to a deployed DisputeCourt address | variable unset/empty |
| Data | Read from Studionet via `genlayer-js`: `get_platform_stats()` (for `next_case_id`) + `get_case(id)` | Built-in sample cases (open / active / ruled / appealed / settled) shaped exactly like the `get_case` record |
| Writes | Real wallet-signed transactions with hash + stage tracking (signing → submitted → accepted → finalized) | Simulated locally; **no hash is invented** and every surface is labelled “Demo” |
| Role | Derived from the connected wallet vs each case's claimant/respondent (anyone else is a keeper) | “Act as Claimant / Respondent / Keeper” switcher, so the full flow can be walked through solo |
| Verdict | Validator ruling from the contract record (answers, points, split, citations) | Deterministic local simulation mirroring the contract's default/split rules, labelled as such wherever it appears |

Demo mode exists so reviewers can explore the complete UX before a contract
address is available. It never claims anything happened on-chain.

## Full transaction lifecycle in the UI

Every public contract method is wired, in order, with client-side validation
mirroring the contract limits (the contract remains authoritative):

1. `open_case(respondent, title, summary, questions_json,
   join_window_seconds, evidence_window_seconds)` payable — value is the
   claimant deposit. Form: respondent address, title (3–120 chars), summary
   (20–2000 chars), deposit (GEN), 1–8 unique questions (10–300 chars, each
   ending in `?`) with integer weights summing to exactly 100 (live sum
   indicator), and join/evidence windows as durations (10 minutes – 30 days;
   the evidence deadline is set at join time so both sides share one clock).
2. `join_case(case_id)` payable — respondent only, before the join deadline;
   sends **exactly** the deposit from the case record. Exits while `open`:
   `decline_case` (respondent), `cancel_case` (claimant), and
   `claim_no_show` (anyone, after the join deadline) refunding the claimant.
3. `submit_evidence(case_id, statement, evidence_urls_json)` — statement
   20–3000 chars plus **1–5** unique public https URLs (at least one is
   required and must be fetchable). The claimant may file while the case is
   still `open`; the respondent files after joining. Re-filing replaces the
   filing (version bumps); `lock_evidence(case_id)` makes it final. Both
   sides' statements and pinned snapshots (URL, source kind, fetch status,
   SHA-256, excerpt) are shown.
4. `rule(case_id)` — anyone (keeper), once **both sides locked evidence** or
   the evidence deadline passed. Missing evidence is a deterministic default
   judgement. The verdict panel shows the fixed split, claimant points,
   per-question C/R/U answers with weights, outcome/ruling kind, reasoning,
   and the pot split in GEN for both sides.
5. `accept_ruling(case_id)` — a party waives appeal; both waivers unlock
   immediate settlement. Or `appeal(case_id, grounds)` payable — jury
   rulings only, once, within 3 days, grounds 10–1000 chars, value is
   **exactly** the bond the contract demands (10% of the deposit, computed
   from the record — there is no optional/blank bond). Then
   `rule_appeal(case_id)` — anyone — runs the stricter citation-verified
   recheck; citations are shown per question and the bond disposition
   (refunded only on a full-band move in the appellant's favour) is stated.
6. `settle(case_id)` — anyone; enabled from `final_ruled`, from a default
   ruling, once both parties accepted, or after the appeal window expires,
   with the blocker explained otherwise. Settled cases show actual pot
   shares and bond disposition.

Also shown: case search + status filter (contract statuses `open`, `active`,
`ruled`, `appealed`, `final_ruled`, `settled`, `cancelled`, `defaulted`),
derived court stats, per-case lifecycle stepper, join/evidence/appeal
countdowns ticking every second, and a transaction log with copyable hashes
in live mode (demo entries carry no hash).

### Contract ABI (from `../contract/dispute_court.py`)

```python
open_case(respondent: str, title: str, summary: str, questions_json: str,
          join_window_seconds: u256, evidence_window_seconds: u256) -> u256
          # payable, value = deposit; questions_json = [{"question","weight"}],
          # weights sum to 100; windows are durations, 600..2592000 seconds
join_case(case_id: u256)              # payable, value = deposit exactly
decline_case(case_id: u256)           # respondent, pre-join
cancel_case(case_id: u256)            # claimant, pre-join
claim_no_show(case_id: u256)          # anyone, after join deadline
submit_evidence(case_id: u256, statement: str, evidence_urls_json: str)
                                      # 1-5 unique https URLs, hash-pinned
lock_evidence(case_id: u256)
rule(case_id: u256)                   # anyone; both locked or deadline passed
accept_ruling(case_id: u256)          # party waives appeal
appeal(case_id: u256, grounds: str)   # payable, value = 10% of deposit exactly
rule_appeal(case_id: u256)            # anyone; citation-verified, final
settle(case_id: u256)                 # anyone, once final/accepted/expired
get_case(case_id: u256) -> str        # JSON record (see src/lib/types.ts)
get_platform_stats() -> str           # JSON incl. next_case_id
get_config() / preview_split(deposit, claimant_pct) -> str  # JSON views
```

`get_case` returns the exact record mirrored in `src/lib/types.ts`: title,
summary, weighted questions, deposit as a base-unit decimal string, status,
join/evidence deadlines (epoch seconds; evidence deadline is 0 until join),
per-side evidence `{statement, snapshots[{url, kind, ok, hash, excerpt}],
version, submitted_at, locked}`, answers (C/R/U), `points_x2`,
`claimant_pct` (-1 pre-ruling, else 100/70/50/30/0), outcome, ruling kind,
reason, citations, acceptance flags, appeal fields, and pot-share amounts.
Amounts are 18-decimal base units throughout.

### How live reads enumerate cases

Case IDs are sequential from 1. The app reads `get_platform_stats()` for
`next_case_id`, then `get_case(1) … get_case(next_case_id - 1)` (capped at
50; falls back to probing until the contract rejects an ID if the stats view
is unavailable). A “Load by ID” box fetches any specific case directly.
After every write, state is re-read from chain rather than patched locally.

## Run locally

```bash
cd frontend
npm install
cp .env.example .env.local   # set VITE_CONTRACT_ADDRESS, or leave empty for demo
npm run dev
```

Scripts: `dev`, `build` (`tsc -b && vite build`), `preview`, `typecheck`.

## Deploy on Vercel

1. Deploy `../contract/dispute_court.py` in
   [GenLayer Studio](https://studio.genlayer.com) (Studionet, no constructor
   args) and copy the contract address.
2. Import this `frontend/` folder as a Vercel project (framework preset **Vite**).
   `vercel.json` already pins `npm run build` → `dist` with an SPA rewrite
   and immutable caching for hashed assets.
3. Vercel → Project → Settings → Environment Variables:
   `VITE_CONTRACT_ADDRESS=0x…` (optionally `VITE_GENLAYER_RPC_URL` to
   override the Studionet RPC endpoint bundled with `genlayer-js`).
4. Deploy. With the variable set the banner flips to **LIVE on GenLayer
   Studionet**; without it the same build serves the labelled demo.
5. Five-minute live demo: open a case against a second wallet (short join +
   evidence windows) → that wallet joins with the matching deposit → both
   file evidence with real public URLs and lock → anyone calls `rule` →
   accept or appeal → settle.

Testnet only. Never use a mainnet key. Wallet signing happens in the
visitor's own injected wallet (MetaMask etc.); the app holds no keys.

## Project layout

```
frontend/
  index.html            entry + metadata
  vercel.json           Vercel build/output/SPA rewrite
  .env.example          VITE_CONTRACT_ADDRESS (+ optional RPC override)
  src/
    main.tsx            React root
    App.tsx             dashboard, case detail, lifecycle actions, tx log
    styles.css          premium dark UI (no CSS framework)
    lib/types.ts        UI model mirroring the get_case record + limits
    lib/chain.ts        genlayer-js (studionet) reads/writes + tx lifecycle
                        + exact get_case parsing + bond/split helpers
    lib/demo.ts         labelled demo sample cases + simulated verdict
```
