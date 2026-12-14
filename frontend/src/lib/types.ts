/**
 * UI model mirroring contract/dispute_court.py exactly (reconciled
 * 2026-12-14 against the contract source, not an assumed ABI).
 *
 * Public surface wired by this app:
 *   open_case(respondent: str, title: str, summary: str,
 *             questions_json: str,          // [{question, weight}], weights sum to 100
 *             join_window_seconds: u256,    // 600 .. 2_592_000 (10 min .. 30 days)
 *             evidence_window_seconds: u256) payable — value = claimant deposit
 *   join_case(case_id: u256)        payable — value must equal the deposit exactly
 *   decline_case(case_id)           respondent refuses pre-join; claimant refunded
 *   cancel_case(case_id)            claimant withdraws pre-join; deposit back
 *   claim_no_show(case_id)          anyone, after join deadline; claimant refunded
 *   submit_evidence(case_id, statement: str, evidence_urls_json: str)
 *                                   statement 20–3000 chars, 1–5 unique public
 *                                   https URLs; validators pin hash-verified snapshots
 *   lock_evidence(case_id)          make your filing final; both locks = early ruling
 *   rule(case_id)                   anyone; both locked OR evidence deadline passed
 *   accept_ruling(case_id)          party waives appeal; both waivers unlock settle
 *   appeal(case_id, grounds: str)   payable — value must equal the appeal bond
 *                                   exactly: max(1, deposit * 10%); grounds 10–1000 chars
 *   rule_appeal(case_id)            anyone; citation-verified recheck -> final_ruled
 *   settle(case_id)                 anyone, once final / accepted / window expired
 *   get_case(case_id) -> str        JSON record (shape mirrored below)
 *   get_platform_stats() -> str     JSON incl. next_case_id (case enumeration)
 *   get_config() / preview_split(deposit, claimant_pct) -> str  JSON views
 *
 * Amounts inside the JSON record are base-unit decimal strings (18 decimals);
 * timestamps are epoch seconds; claimant_pct is -1 before a ruling and one of
 * 100 / 70 / 50 / 30 / 0 afterwards — the contract, never the LLM, picks the split.
 */

export type CaseStatus =
  | 'open'        // claimant staked, awaiting respondent join (join_deadline running)
  | 'active'      // respondent matched; evidence phase (evidence_deadline running)
  | 'ruled'       // jury or default ruling recorded; appeal window if jury
  | 'appealed'    // bond posted, awaiting rule_appeal
  | 'final_ruled' // citation-verified appeal recheck done; ready to settle
  | 'settled'     // pot split + bond disposed + reputation updated
  | 'cancelled'   // declined by respondent or withdrawn by claimant pre-join
  | 'defaulted';  // respondent no-show; claimant refunded

export interface WeightedQuestion {
  question: string; // 10–300 chars, must end with '?'
  weight: number;   // integer 1–100; all weights sum to exactly 100
}

export interface EvidenceSnapshot {
  url: string;
  kind: string;    // 'authoritative' | 'general' (host classification)
  ok: boolean;     // false = fetch failed/empty at filing time
  hash: string;    // SHA-256 hex of excerpt, '' when !ok
  excerpt: string; // pinned normalised text the jury judges (<= 2500 chars)
}

export interface PartyEvidence {
  statement: string;
  snapshots: EvidenceSnapshot[];
  version: number;      // 0 = nothing filed; bumps on every re-filing
  submitted_at: number; // epoch seconds, 0 = not submitted
  locked: boolean;
}

export interface Citation {
  side: string;      // 'claimant' | 'respondent' | 'none' (U answers)
  url_index: number; // index into that side's snapshots, -1 for 'none'
  quote: string;     // verbatim quote verified against the pinned excerpt
}

export interface CourtCase {
  id: number;
  claimant: string;
  respondent: string;
  title: string;   // 3–120 chars
  summary: string; // 20–2000 chars
  questions: WeightedQuestion[];
  /** Each side's deposit, base units (decimal string). */
  deposit: string;
  status: CaseStatus | string;
  created_at: number;
  join_deadline: number;           // epoch seconds
  evidence_window_seconds: number; // evidence clock starts at join
  joined_at: number;               // 0 before join
  evidence_deadline: number;       // 0 before join (set to joined_at + window)
  claimant_evidence: PartyEvidence;
  respondent_evidence: PartyEvidence;
  /** Per-question 'C' | 'R' | 'U', index-aligned with questions; [] pre-ruling. */
  answers: string[];
  points_x2: number;     // twice claimant points (U = half weight); -1 pre-ruling
  claimant_pct: number;  // -1 pre-ruling, else 100 | 70 | 50 | 30 | 0
  outcome: string;       // claimant_full | claimant_major | even | respondent_major |
                         // respondent_full | declined_by_respondent |
                         // withdrawn_by_claimant | respondent_no_show | ''
  ruling_kind: string;   // jury | default_* | ''
  reason: string;
  citations: Citation[]; // appeal recheck only
  ruled_at: number;
  appeal_deadline: number; // jury ruling + 3 days; == ruled_at for defaults/final
  claimant_accepted: boolean;
  respondent_accepted: boolean;
  appealed: boolean;
  appellant: string;
  appeal_grounds: string;
  appeal_bond: string;     // base units actually posted, '0' if none
  pre_appeal_pct: number;  // -1 if never appealed
  appeal_succeeded: boolean;
  claimant_amount: string;   // base units; pot share at settle, deposit refund
                             // on cancel/decline/no-show, '0' before either
  respondent_amount: string; // base units; pot share at settle, else '0'
  settled_at: number;
}

export type TxStage = 'signing' | 'submitted' | 'accepted' | 'finalized' | 'failed' | 'demo';

export interface TxRecord {
  id: string;
  label: string; // e.g. "rule(case 3)"
  stage: TxStage;
  hash?: string; // live mode only — demo records never carry a hash
  detail?: string;
  at: string;
  demo: boolean;
}

export interface OpenCaseInput {
  respondent: string;
  title: string;
  summary: string;
  deposit_gen: string;
  questions: WeightedQuestion[];
  join_window_seconds: number;
  evidence_window_seconds: number;
}

export type DemoRole = 'claimant' | 'respondent' | 'keeper';

/** Contract constants (get_config mirrors these; kept here for form validation). */
export const LIMITS = {
  titleMin: 3, titleMax: 120,
  summaryMin: 20, summaryMax: 2000,
  maxQuestions: 8, questionMin: 10, questionMax: 300,
  statementMin: 20, statementMax: 3000,
  minEvidenceUrls: 1, maxEvidenceUrls: 5, maxUrlChars: 500,
  groundsMin: 10, groundsMax: 1000,
  minWindowSeconds: 600, maxWindowSeconds: 2592000,
  appealWindowSeconds: 259200,
  appealBondBps: 1000,
  allowedClaimantPcts: [100, 70, 50, 30, 0],
} as const;
