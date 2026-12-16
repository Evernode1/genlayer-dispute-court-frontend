# DisputeCourt — staked AI dispute court on GenLayer

Two parties disagree about a fact-laden question — was the work delivered,
did the seller ship what was listed, did the contributor meet the grant
terms — and money should move depending on the answer. A human arbiter
reintroduces the trusted third party (fees, bias, jurisdiction); a plain
smart contract cannot read the evidence; and an unstructured "ask an LLM who
wins" contract is neither auditable nor reproducible, so neither party can
price the risk of staking.

**DisputeCourt** locks every degree of freedom before money is at risk. The
claimant stakes a deposit and locks 1–8 fixed weighted questions; the
respondent joins with a matching deposit (informed consent to the exact
questions, stake, and deadlines) or declines/walks away. Each side files a
statement plus evidence URLs, which validators fetch live and **pin as
hash-verified snapshots** on-chain — the record cannot be edited after the
other side has seen it. Validators then answer each fixed question
`C` / `R` / `U` under an **exact-agreement** equivalence rule, and the
contract — never the LLM — maps answers to one of five fixed splits
(100/0, 70/30, 50/50, 30/70, 0/100). Silence and no-shows get deterministic
default judgements instead of deadlocks. Either party may appeal once with a
bond for a **stricter, citation-verified recheck** (every answer must quote
the pinned evidence verbatim). Settlements update on-chain reputation for
both roles, and the owner pause can never trap funds or run out a party's
clock. No admin key can rule, edit, redirect, or seize funds.

| | |
| --- | --- |
| Network | GenLayer Studionet (testnet) |
| Contract address | `0xc794Bc6FEAFa7136f6EE09ceaf32ec040F1110b4` (Studionet; see `DEPLOYMENTS.md`) |
| Contract source | `contract/dispute_court.py` (identical copy at the repository root: `dispute_court.py`) |
| Constructor arguments | None |
| Helper page | `dispute_court_helper.html` (static function list + Studio/explorer links) |
| Design rationale | `DECISIONS.md` |

## Flow

1. **Open** — the claimant calls `open_case(respondent, title, summary,
   questions_json, join_window_seconds, evidence_window_seconds)` staking the
   deposit. The 1–8 weighted questions (weights sum to exactly 100, each ends
   with `?`), stake, and windows lock forever; there is no edit method.
2. **Join or walk away** — the named respondent reads the exact terms, then
   `join_case(case_id)` with **exactly** the matching deposit (informed
   consent), `decline_case(case_id)`, or simply never joins. Pre-join exits:
   `cancel_case` (claimant) and `claim_no_show` (anyone, after the join
   deadline) refund the claimant; decline vs no-show is recorded distinctly
   in reputation.
3. **File evidence** — each party calls `submit_evidence(case_id, statement,
   evidence_urls_json)` with 1–5 public https URLs. Validators fetch each URL
   live inside the nondeterministic block and pin the normalised excerpt
   (≤ 2,500 chars) plus its SHA-256 hash on-chain, under exact snapshot
   agreement. Re-filing before the deadline replaces the snapshot;
   `lock_evidence(case_id)` makes a filing final, and both locks unlock
   ruling early. The claimant may file before the respondent joins.
4. **Rule** — anyone calls `rule(case_id)` once both sides locked evidence or
   the evidence deadline passed. Validators answer each question `C`
   (claimant) / `R` (respondent) / `U` (unproven, half weight) from the
   pinned snapshots; a validator accepts only an **identical** answer vector.
   The contract computes claimant points and snaps to a fixed split at the
   band midpoints (85/60/40/15). Missing evidence is a deterministic default
   judgement instead: filed-vs-silent is 100/0 or 0/100, neither filed is
   50/50 — no jury, no appeal, settle immediately.
5. **Accept or appeal** — each party may `accept_ruling(case_id)` to waive
   appeal (both waivers unlock settlement immediately), or either party may
   `appeal(case_id, grounds)` once within 3 days, posting a bond of exactly
   10% of the deposit. Anyone then calls `rule_appeal(case_id)`: a stricter
   recheck where every `C`/`R` answer must carry a citation quoting the
   pinned evidence verbatim. The bond is refunded only if the split moves at
   least one full band (≥ 20 points) in the appellant's favour.
6. **Settle** — anyone calls `settle(case_id)`: the pot (`2 × deposit`) is
   split, the bond disposed of, and reputation updated for both roles.

After joining there is deliberately **no cancel path** — a party who sees the
evidence going against them cannot rug-pull, and neither side can be held
hostage because `rule()` and `settle()` are permissionless. The owner pause
blocks only `open_case` / `join_case` (new commitments); evidence, ruling,
appeal, settlement, and refunds keep working while paused.

## Functions

### Write

| Function | Caller | Value | Effect |
| --- | --- | --- | --- |
| `open_case(respondent: str, title: str, summary: str, questions_json: str, join_window_seconds: u256, evidence_window_seconds: u256) -> u256` | claimant | deposit | Case `open`; questions/stake/windows locked; returns case id |
| `join_case(case_id: u256)` | named respondent | exactly matching deposit | Case `active`; evidence deadline set |
| `decline_case(case_id: u256)` | named respondent | — | Case `cancelled`, claimant refunded |
| `cancel_case(case_id: u256)` | claimant, pre-join | — | Case `cancelled`, deposit refunded |
| `claim_no_show(case_id: u256)` | anyone, after join deadline | — | Case `defaulted`, claimant refunded, no-show recorded |
| `submit_evidence(case_id: u256, statement: str, evidence_urls_json: str)` | each party | — | Statement + hash-pinned snapshots stored |
| `lock_evidence(case_id: u256)` | each party | — | Own evidence final; both locks unlock early ruling |
| `rule(case_id: u256)` | anyone | — | Jury ruling or deterministic default → `ruled` |
| `accept_ruling(case_id: u256)` | each party | — | Waives own appeal |
| `appeal(case_id: u256, grounds: str)` | either party, once | exactly 10%-of-deposit bond | Case `appealed` |
| `rule_appeal(case_id: u256)` | anyone | — | Citation-verified recheck → `final_ruled` |
| `settle(case_id: u256)` | anyone | — | Pot split + bond + reputation → `settled` |
| `pause()` / `unpause()` | owner | — | Blocks new commitments only; never traps funds |

### View (all return JSON strings; amounts are decimal strings)

| Function | Returns |
| --- | --- |
| `get_case(case_id: u256)` | Full case record (questions, snapshots + hashes, answers, split, amounts) |
| `get_reputation(party: str)` | Per-party reputation for both roles, incl. derived win rate |
| `get_platform_stats()` | Platform totals incl. `next_case_id` for enumeration |
| `get_config()` | Every constant a frontend needs (limits, windows, bond, bands) |
| `preview_split(deposit: u256, claimant_pct: u256)` | Deterministic pot-split preview |

## Statuses

```
open ──join──▶ active ──rule──▶ ruled ──appeal (bond)──▶ appealed
 │                │                │                        │
 │                │                │                        ▼
 │                │                │                     final_ruled
 │                ▼                │                        │
 │         (both accept | 3 days | default)                 │
 │                └──────────────settle◀────────────────────┘
 │                                │
 │                                ▼
 │                             settled
 ├──decline / cancel──▶ cancelled (claimant refunded)
 └──join deadline─────▶ defaulted (claim_no_show; claimant refunded)
```

Fixed splits by claimant points: 85–100 → **100/0** (`claimant_full`),
60–84.5 → **70/30** (`claimant_major`), 40–59.5 → **50/50** (`even`),
15–39.5 → **30/70** (`respondent_major`), 0–14.5 → **0/100**
(`respondent_full`). Integer-division dust goes to the respondent, so the two
amounts always sum to exactly the pot.

## Deploy and test

Test (offline unit tests, stdlib only — a stub `genlayer` module runs the
real leader/validator pairs in-process):

```bash
python3 -m unittest discover -s tests -p "test_dispute_court.py" -v   # 36 tests
```

gltest (genlayer-test; config, requirements, and pytest config live in
`tests/gltest/`). Note the version pin: this contract targets the pre-v0.3
SDK, so direct mode needs `genlayer-test==0.29.0` (see
`tests/gltest/requirements-gltest.txt` and the header of
`tests/gltest/direct/conftest.py`):

```bash
pip install -r tests/gltest/requirements-gltest.txt
pytest tests/gltest/direct/ -v                                        # Direct Mode, 26 tests, offline
DISPUTE_COURT_GLTEST_LIVE=1 gltest tests/gltest/integration/ --network studionet -v
```

Deploy: open [GenLayer Studio](https://studio.genlayer.com), paste
`contract/dispute_court.py` (no constructor arguments), deploy to Studionet,
and record the address in the table at the top of this README and in
`dispute_court_helper.html`. Testnet only — never use a mainnet key.

Five-minute demo: open a case against a second wallet (deposit e.g. 10¹⁸,
questions weighted 50/30/20, short join/evidence windows) → that wallet joins
with the matching deposit → both file evidence with real public URLs and lock
→ anyone calls `rule` → both accept → anyone calls `settle`. Variant: appeal
with the 10% bond and `rule_appeal` to demo verbatim citations, or skip one
side's evidence to demo a default judgement.

## Lint and deploy

```bash
python3 -m py_compile contract/dispute_court.py dispute_court.py tests/test_dispute_court.py
python3 -m unittest discover -s tests -p "test_dispute_court.py" -v
```

Keep the root `dispute_court.py` byte-identical to `contract/dispute_court.py`
whenever the contract changes. The contract pins its runner on the first line
(`# { "Depends": "py-genlayer:1jb45aa8ynh2a9c9xn3b7qqh8sm5q93hwfp7jqmwsfhh8jpz09h6" }`), uses GenVM-safe storage types only
(`u256`, `TreeMap`, `Address`, `str`, `bool`), and has no dependencies and no
constructor arguments, so Studio deployment is one paste. After deploying,
keep the contract address above, in `DEPLOYMENTS.md`, and in `dispute_court_helper.html` in sync
(including the explorer link).

## Frontend

The `frontend/` directory is a Vercel-ready Vite + React + TypeScript app
that drives the full lifecycle above against a deployed contract. See
`frontend/README.md` for the complete guide, including the exact contract ABI
the wiring is reconciled against.

- **Live mode** — set `VITE_CONTRACT_ADDRESS` to the deployed DisputeCourt
  address (see `frontend/.env.example`). Reads come from Studionet via
  `genlayer-js` (`get_platform_stats` for `next_case_id`, then `get_case(id)`);
  writes are real wallet-signed transactions with hash + stage tracking
  (signing → submitted → accepted → finalized). Role is derived from the
  connected wallet vs each case's claimant/respondent.
- **Demo mode** — with the variable unset, the same build serves clearly
  labelled sample cases shaped exactly like the `get_case` record, with an
  "Act as Claimant / Respondent / Keeper" switcher. No hash is invented and
  nothing is claimed to have happened on-chain.
- Every public method is wired in order: open/join/decline/cancel/no-show,
  hash-pinned evidence filing + lock (snapshots, SHA-256 hashes, and excerpts
  shown), rule with per-question C/R/U answers, accept/appeal with the exact
  10% bond and citation display, and settle — plus case search/status filter,
  lifecycle stepper, and join/evidence/appeal countdowns.

Run locally:

```bash
cd frontend
npm install
cp .env.example .env.local   # set VITE_CONTRACT_ADDRESS, or leave empty for demo
npm run dev
```

Deploy on Vercel: import the `frontend/` folder as a Vercel project
(framework preset **Vite**; `frontend/vercel.json` pins `npm run build` →
`dist` with an SPA rewrite), set `VITE_CONTRACT_ADDRESS=0x…` in Project →
Settings → Environment Variables (optionally `VITE_GENLAYER_RPC_URL`), and
deploy. Frontend URL: https://genlayer-dispute-court-frontend.vercel.app . Wallet signing happens in the visitor's own
injected wallet; the app holds no keys. Testnet only.

## Limitations

- **The court binds parties who stake.** A respondent who never joins loses
  nothing but reputation; the claimant's deposit is locked until the join
  deadline. Integrating with a pre-existing escrow (deposits pulled, not
  volunteered) is the natural next step.
- The jury judges **pinned evidence**, not ground truth: convincing but false
  public evidence can win questions. Immutable, authoritative sources are the
  mitigation, as with any human arbiter.
- Evidence must be public and fetchable as text, and snapshots pin the first
  2,500 normalised chars per URL — link pages where the probative content is
  near the top, and prefer immutable URLs (commit SHAs, release tags):
  volatile pages can fail exact snapshot agreement and need resubmission.
- Exact answer agreement means a genuinely borderline case may need several
  consensus rounds; `U` answers and coarse splits are the designed pressure
  valves.
- The claimant frames the questions. The respondent's protection is consent
  (read, decline, or walk away) plus symmetric stakes, deadlines, and
  evidence rights — not co-authorship. Agree wording off-chain first for
  neutral framing.
- One appeal per case, on the same pinned evidence; no second look at
  genuinely new proof.
- Party-supplied text is screened for known prompt-injection phrasing; text
  that legitimately discusses such phrases must rephrase. DNS rebinding and
  render-service behaviour are outside the contract's control.
- Limits: 1–8 questions (weights sum to 100, each ends with `?`), deposit
  ≤ 10²⁷ base units matched exactly, join/evidence windows 600 s – 30 days,
  1–5 evidence URLs per filing (≤ 500 chars each), appeal window 3 days /
  bond 10% of deposit / minimum improvement one band (20 points).
