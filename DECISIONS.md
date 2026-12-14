# DisputeCourt — design decisions

Why the contract is shaped the way it is, what was rejected, and where the
honest trade-offs sit. Companion to `README.md` (the what); this is
the why.

## 1. Fixed questions, locked at open, consented to by joining

**Decision.** The claimant proposes 1–8 weighted questions in `open_case`;
they are immutable. The respondent's protection is informed consent:
read the questions, stake, and windows, then join, decline, or walk away.

**Rejected.** Co-authored questions (negotiation rounds on-chain: deadlock
surface, griefing, and no clear moment when terms lock); a free-text
"describe the dispute" prompt (unauditable — neither party can price the
risk, and validators have no fixed target to agree on); owner/platform
question templates (reintroduces a trusted framer).

**Trade-off.** A claimant can frame loaded questions. Symmetric stakes,
symmetric evidence rights, and the walk-away option bound the damage, and
parties who want neutral framing can agree wording off-chain first. The
reputation record (declines vs no-shows vs losses) makes repeat loaded
framing visible.

## 2. C / R / U answers instead of scores

**Decision.** Each question is answered claimant / respondent / unproven.
`U` counts half weight.

**Rejected.** 0–100 scores per question (false precision in an adversarial
setting, and tolerance-band equivalence lets two validators settle a pot
while materially disagreeing); binary C/R only (forces guesses on thin
evidence and makes exact agreement brittle — `U` is the pressure valve
that makes exact agreement practical); yes/no propositions (phrasing
games: "did X fail to deliver?" inverts the burden invisibly).

**Trade-off.** Coarse answers lose nuance. The weights carry the nuance
instead: parties express importance in the question set, where both can
see it before staking.

## 3. Exact-agreement equivalence, no tolerance

**Decision.** A validator accepts the leader only if its own answer vector
is identical. Disagreement retries consensus with a fresh jury.

**Why it works here.** Answers are three-valued, evidence is pinned and
byte-identical for every validator, and questions are fixed. The usual
reason for tolerance bands (free-form scores, live pages drifting between
fetches) is engineered away first, so exactness is affordable — and for a
pot both parties staked, "validators materially agreed" is the right bar,
not "validators were within N points".

**Trade-off.** Genuinely borderline questions can take several consensus
rounds. That is a liveness cost paid for settlement integrity; `U` and the
discrete split bands keep it bounded in practice.

## 4. Five discrete splits, contract-computed

**Decision.** Claimant points snap to {100/0, 70/30, 50/50, 30/70, 0/100}
at band midpoints (85/60/40/15; ties toward the claimant). The LLM never
does arithmetic that moves money; validators re-derive points and split
from the answer vector.

**Rejected.** Continuous payout by points (a 1-point judgement wobble moves
money, inviting boundary disputes and making pre-stake pricing fuzzy);
winner-take-all only (too harsh for mixed-evidence disputes, and it makes
every question effectively binary-weighted).

**Trade-off.** A party at 84.5 points gets 70, not 84.5. That coarseness
is the product: five known outcomes, priceable before staking, with
appeals defined as moving a full band.

## 5. Evidence snapshotted and hash-pinned at filing, not fetched at ruling

**Decision.** `submit_evidence` fetches URLs in the nondet block, pins the
normalised excerpt (≤ 2,500 chars/URL) and its SHA-256 hash on-chain, and
the jury later judges the pinned snapshot. Snapshot equivalence is exact:
validators re-fetch and must match the fetched/failed pattern and every
hash; each leader hash must really hash its excerpt.

**Rejected.** Live fetch at ruling time (the record moves between filing
and ruling; a party can edit a page after seeing the opponent's evidence;
validators fetching minutes apart see different pages); storing URLs only
with a party-supplied hash (unverifiable claim); hashing the full page
while storing an excerpt (nobody can verify the hash from chain data —
hashing the stored excerpt makes verification self-contained).

**Trade-off.** Volatile pages (timestamps, ads, counters) can fail exact
agreement and need resubmission or an immutable URL (commit SHA, archive).
That friction is deliberate: it pushes parties toward stable, primary
records, which is what a court should judge. The 2,500-char cap bounds
storage/prompt cost; parties should link pages whose probative content is
near the top.

## 6. Matching deposits; the pot is the remedy

**Decision.** Both sides stake the same deposit; the split applies to the
combined pot. No separate damages, fees, or platform cut.

**Rejected.** Claimant-only bond with respondent owing damages (uncollectable
on-chain without pre-locked funds); asymmetric stakes (complicates the
split semantics and invites stake-size signalling games); a court fee
skimmed from the pot (a revenue admin key by another name — this contract
has no beneficiary).

**Trade-off.** The remedy is capped at the pot, and a respondent who never
joins risks only reputation. Both are stated plainly in the docs rather
than papered over; escrow-integrated deposits are the honest next step.

## 7. Default judgements are deterministic and unappealable

**Decision.** No evidence by the deadline against a filed opponent =
100/0 or 0/100 with no jury; neither filed = 50/50; respondent no-show =
claimant refund + reputation record. Defaults settle immediately and
cannot be appealed.

**Rejected.** Jury ruling on one-sided evidence (spends validator work to
ratify a foregone conclusion, and lets a silent party free-ride on `U`
answers); appealable defaults (an appeal would become a late-evidence
channel and deadlines would mean nothing); indefinite waiting (deadlock
is the failure mode this design exists to kill).

**Trade-off.** Harsh for a party who genuinely missed a deadline. The
mitigations are consent (windows visible before joining), a shared
evidence clock, and windows the claimant must set within sane bounds.
Harsh-but-predictable beats forgiving-but-stallable for staked money.

## 8. Appeal = bonded recheck under a stricter, verifiable standard

**Decision.** One appeal, 3-day window, bond 10% of deposit, same pinned
evidence, exact agreement — plus every C/R answer must cite a verbatim
quote from a pinned snapshot, verified deterministically by validators.
Bond refunded only on a full-band (≥ 20-point) move toward the appellant;
otherwise forfeited to the counterparty. The full winner cannot appeal;
accepting waives your own appeal.

**Rejected.** Appeal as a plain re-roll (same standard, second dice throw:
pure delay/griefing unless bonded into oblivion); appeal with new evidence
(deadlines become advisory); unlimited appeals (no finality); bond refunded
on any improvement (a 70→70 "win" on re-rolled answers would make appeals
free).

**Why citations are the right strictness.** "Stricter" has to be
machine-checkable inside the equivalence rule, not a prompt adjective.
Verbatim quotes are: they force the appeal jury to ground each answer in
the pinned record, they are verified character-for-character against
stored excerpts, and they leave an auditable trail in the case record.
Allowing quotes from either side's snapshot matters — admissions live in
the opponent's filing.

**Trade-off.** A correct-but-unquotable answer becomes `U` on appeal,
which can move the split against the appellant. That asymmetry is the
point of a higher standard, and the bond prices it.

## 9. Deadlines: relative windows, shared evidence clock, fail-closed time

**Decision.** The claimant sets join and evidence *windows* (600 s–30
days); the evidence deadline is join time + evidence window, identical
for both sides. Both sides locking evidence unlocks early ruling. Time
comes from `gl.message_raw["datetime"]`, parsed with integer arithmetic;
unavailable time fails closed.

**Rejected.** Absolute deadlines set at open (a late-joining respondent
gets a shorter evidence clock than the claimant — unfair and gameable);
per-side deadlines (ambush filings); host clock / block timestamps from
outside the transaction (not identical across validators).

**Trade-off.** A 10-minute minimum window is short for a real dispute, but
the respondent consents to it by joining, and short windows make demos and
testnet trials practical. Real cases should use days.

## 10. Pause blocks new commitments only — never funds or clocks

**Decision.** Owner pause blocks `open_case` and `join_case` only.
Evidence, ruling, appeal, settlement, cancel, decline, and no-show
refunds all keep working. A no-show claimed while paused records no
reputation penalty, because joins were blocked.

**Rejected.** Full pause (traps funds and runs out evidence/appeal clocks
— an owner who pauses and disappears becomes a single point of failure,
exactly what the contract removes); no pause at all (a newly discovered
bug in case creation should be stoppable without touching live cases).

**Trade-off.** Pause cannot stop a buggy ruling path mid-flight. That is
accepted: the ruling path only ever splits a pot under rules both parties
staked on, while a trapping pause breaks the core promise.

## 11. Storage: JSON records in flat TreeMaps

**Decision.** GenVM-safe types only (`u256`, `TreeMap`, `Address`, `str`,
`bool`); case/reputation records are canonical JSON strings; amounts are
decimal strings inside JSON.

**Why.** Most portable storage shape across GenVM runners, human-readable
in explorers, directly consumable by a frontend, and 256-bit amounts
survive JSON's float64 numbers. Sequential case ids plus `next_case_id`
in stats give a frontend enumeration without map iteration.

**Trade-off.** No on-chain querying/filtering; a frontend or indexer does
that off-chain from `get_case` reads. Snapshot excerpts make case records
large (≤ ~25 KB); that is the cost of a self-contained, verifiable record.

## 12. Prompt-injection and SSRF posture

**Decision.** Defence in depth: party text screened for known injection
phrasing before storage; all untrusted content (summary, statements,
questions, grounds, excerpts) delimiter-wrapped with markers stripped from
the content at snapshot time; prompt instructs the jury that in-evidence
instructions, claimed concessions, and claimed prior rulings are attempted
manipulation; URLs restricted to public https with credential/private-IP
rejection (including IPv6 literals).

**Trade-off.** Screening can false-positive on legitimate text discussing
injection itself; rephrasing is the documented workaround. DNS rebinding
and render-service behaviour remain outside the contract's control and are
named as such, not silently assumed away.
