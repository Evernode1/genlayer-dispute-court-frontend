import { splitForPointsX2 } from './chain';
import type { CourtCase, PartyEvidence } from './types';

/**
 * DEMO MODE sample data (VITE_CONTRACT_ADDRESS unset). Shaped exactly like
 * the contract's get_case JSON record (weighted questions summing to 100,
 * hash-pinned snapshot shape, claimant_pct in {100,70,50,30,0}, appeal bond
 * = 10% of deposit) but NOT read from any chain. Every surface rendering
 * this is labelled "Demo"; demo actions mutate local state only, the demo
 * "verdict" is a deterministic local simulation, snapshot excerpts are
 * simulated (no hash is invented), and no transaction hash is ever produced.
 */
const gen = (n: number) => (BigInt(Math.round(n * 1000)) * 10n ** 15n).toString();
const now = Math.floor(Date.now() / 1000);
const HOUR = 3600;
const DAY = 86400;

export const DEMO_CLAIMANT = '0x71C7656EC7ab88b098defB751B7401B5f6d8976F';
export const DEMO_RESPONDENT = '0x3fC91A3afd70395Cd496C647d5a6CC9D4B2b7FAD';

const noEvidence: PartyEvidence = { statement: '', snapshots: [], version: 0, submitted_at: 0, locked: false };

function filed(statement: string, urls: string[], submittedAt: number, locked = false): PartyEvidence {
  return {
    statement,
    snapshots: urls.map((url) => ({
      url,
      kind: /github\.com|docs\.google\.com|figma\.com/.test(url) ? 'authoritative' : 'general',
      ok: true,
      hash: '', // demo: no pinned hash is invented; live mode shows the real SHA-256
      excerpt: '(demo snapshot — in live mode validators pin the fetched page text here, hash-verified)',
    })),
    version: 1,
    submitted_at: submittedAt,
    locked,
  };
}

function base(
  c: Partial<CourtCase> & Pick<CourtCase, 'id' | 'title' | 'summary' | 'status' | 'questions'> & { deposit_gen: number },
): CourtCase {
  const { deposit_gen, ...rest } = c;
  return {
    claimant: DEMO_CLAIMANT, respondent: DEMO_RESPONDENT,
    deposit: gen(deposit_gen),
    created_at: now - DAY, join_deadline: now + 2 * DAY,
    evidence_window_seconds: 3 * DAY, joined_at: 0, evidence_deadline: 0,
    claimant_evidence: { ...noEvidence }, respondent_evidence: { ...noEvidence },
    answers: [], points_x2: -1, claimant_pct: -1, outcome: '', ruling_kind: '',
    reason: '', citations: [], ruled_at: 0, appeal_deadline: 0,
    claimant_accepted: false, respondent_accepted: false,
    appealed: false, appellant: '', appeal_grounds: '', appeal_bond: '0',
    pre_appeal_pct: -1, appeal_succeeded: false,
    claimant_amount: '0', respondent_amount: '0', settled_at: 0,
    ...rest,
  };
}
const joined = (c: CourtCase): CourtCase => ({
  ...c,
  joined_at: c.created_at + HOUR,
  evidence_deadline: c.created_at + HOUR + c.evidence_window_seconds,
});

export const DEMO_CASES: CourtCase[] = [
  base({
    id: 1, title: 'Launch site delivered to spec?', status: 'open', deposit_gen: 250,
    summary: 'Claimant says the handover build missed sections from the signed brief and the waitlist form never sent confirmations; respondent has not joined yet.',
    created_at: now - 5 * HOUR, join_deadline: now + 2 * DAY, evidence_window_seconds: 3 * DAY,
    questions: [
      { question: 'Did the delivered site include every section listed in the signed brief?', weight: 50 },
      { question: 'Was the waitlist form functional (posts + confirmation email) at handover?', weight: 30 },
      { question: 'Did delivery happen on or before the agreed launch date?', weight: 20 },
    ],
    claimant_evidence: filed(
      'The handover build was missing the pricing section and the waitlist never sent a confirmation email. Screenshots and the brief are linked as evidence.',
      ['https://github.com/example/landing/issues/21', 'https://example.com/brief'],
      now - 4 * HOUR,
    ),
  }),
  joined(base({
    id: 2, title: 'ETL freshness SLA breach?', status: 'active', deposit_gen: 400,
    summary: 'Claimant alleges the nightly ETL missed its 06:00 freshness SLA repeatedly in the audit window; respondent blames an upstream API outage.',
    created_at: now - DAY, evidence_window_seconds: 2 * DAY,
    questions: [
      { question: 'Did the nightly ETL miss its 06:00 freshness SLA on 3+ days in the audit window?', weight: 60 },
      { question: 'Were the misses caused by the upstream API outage documented by the provider?', weight: 40 },
    ],
    claimant_evidence: filed(
      'Freshness dashboard shows the load finishing after 09:00 on four of the fourteen audited days, each linked from the dashboard export.',
      ['https://example.com/freshness-dashboard'],
      now - 20 * HOUR,
    ),
  })),
  joined(base({
    id: 3, title: 'Logo redesign — final files delivered?', status: 'ruled', deposit_gen: 150,
    summary: 'Claimant says only raster exports were delivered and the wordmark spacing differs from the approved concept; respondent says vectors are in the shared drive.',
    created_at: now - 6 * DAY, evidence_window_seconds: 3 * DAY,
    questions: [
      { question: 'Were final vector source files (AI/SVG) delivered, not only raster exports?', weight: 60 },
      { question: 'Did the delivered mark match the approved concept without unapproved changes?', weight: 40 },
    ],
    claimant_evidence: filed(
      'Only PNG exports were shared; the drive folder has no vector sources and the wordmark spacing differs from the approved concept.',
      ['https://example.com/delivery-folder', 'https://example.com/approved-concept'],
      now - 5 * DAY, true,
    ),
    respondent_evidence: filed(
      'Vector files were uploaded to the shared drive under /final; the spacing tweak was requested by the claimant in chat.',
      ['https://example.com/chat-export'],
      now - 4 * DAY, true,
    ),
    answers: ['C', 'R'], points_x2: 120, claimant_pct: 70, outcome: 'claimant_major',
    ruling_kind: 'jury',
    reason: 'Demo verdict: the delivery folder contains no vector sources, so question 1 supports the claimant; the chat export shows the spacing change was requested, so question 2 supports the respondent.',
    ruled_at: now - DAY + 7 * HOUR, appeal_deadline: now + 2 * DAY + 7 * HOUR,
  })),
  joined(base({
    id: 4, title: 'Smart-contract audit scope dispute', status: 'appealed', deposit_gen: 600,
    summary: 'Claimant says the audit never covered the upgrade proxy contracts and the report was late; respondent points to appendix C and an access pause.',
    created_at: now - 12 * DAY, evidence_window_seconds: 3 * DAY,
    questions: [
      { question: 'Did the audit cover the upgrade proxy contracts listed in the statement of work?', weight: 60 },
      { question: 'Was the final report delivered within the agreed 10 business days?', weight: 40 },
    ],
    claimant_evidence: filed(
      'The report never mentions the proxy contracts and arrived on business day 16, as the linked report and statement of work show.',
      ['https://example.com/audit-report', 'https://example.com/sow'],
      now - 11 * DAY, true,
    ),
    respondent_evidence: filed(
      'Proxy review is in appendix C of the report; the delivery clock paused while waiting for repository access, per the access log.',
      ['https://example.com/access-log'],
      now - 10 * DAY, true,
    ),
    answers: ['R', 'C'], points_x2: 80, claimant_pct: 50, outcome: 'even',
    ruling_kind: 'jury',
    reason: 'Demo verdict: appendix C does cover the proxies, but the report was still late even after the access pause, so the pot splits evenly.',
    ruled_at: now - 5 * DAY, appeal_deadline: now - 2 * DAY,
    appealed: true, appellant: DEMO_CLAIMANT,
    appeal_grounds: 'Appendix C reviews a different proxy version than the one deployed; the deployed bytecode hash is linked in my evidence.',
    appeal_bond: gen(60), pre_appeal_pct: 50, // bond = exactly 10% of the 600 GEN deposit
  })),
  joined(base({
    id: 5, title: 'Podcast edit — turnaround and loudness spec', status: 'settled', deposit_gen: 100,
    summary: 'Claimant says delivery took five days and the master missed the loudness target; respondent says re-uploads reset the clock. Appeal recheck is final and settled.',
    created_at: now - 20 * DAY, evidence_window_seconds: 3 * DAY,
    questions: [
      { question: 'Was the edited episode delivered within 48 hours of the raw upload?', weight: 50 },
      { question: 'Does the master meet the -16 LUFS loudness target within tolerance?', weight: 50 },
    ],
    claimant_evidence: filed(
      'Delivery took five days from the raw upload and the master measures -11 LUFS against the -16 LUFS target in the brief.',
      ['https://example.com/loudness-report'],
      now - 19 * DAY, true,
    ),
    respondent_evidence: filed(
      'Raw files were re-uploaded twice, resetting the turnaround clock; loudness was normalised per platform guidance.',
      ['https://example.com/upload-history'],
      now - 18 * DAY, true,
    ),
    answers: ['C', 'U'], points_x2: 150, claimant_pct: 70, outcome: 'claimant_major',
    ruling_kind: 'jury',
    reason: 'Demo final verdict: delivery exceeded 48 hours even allowing one re-upload; the loudness evidence is inconclusive, so that question is unproven.',
    citations: [
      { side: 'claimant', url_index: 0, quote: '(demo citation — live appeal quotes are verified verbatim against the pinned snapshot)' },
      { side: 'none', url_index: -1, quote: '' },
    ],
    ruled_at: now - 10 * DAY, appeal_deadline: now - 10 * DAY,
    appealed: true, appellant: DEMO_RESPONDENT,
    appeal_grounds: 'The re-upload history shows the clock reset twice, so the 48-hour question should favour the respondent.',
    appeal_bond: gen(10), pre_appeal_pct: 50, appeal_succeeded: false,
    claimant_amount: gen(140), respondent_amount: gen(60), settled_at: now - 9 * DAY,
  })),
];

const outcomeLabel = (pct: number) =>
  pct === 100 ? 'claimant_full' : pct === 70 ? 'claimant_major' : pct === 50 ? 'even'
    : pct === 30 ? 'respondent_major' : 'respondent_full';

/**
 * Deterministic local simulation for demo mode ONLY, mirroring the
 * contract's shapes: missing evidence = deterministic default judgement,
 * otherwise C/R/U answers -> weighted points -> snapped split band.
 * Labelled as a demo verdict everywhere it appears; not a validator ruling.
 */
export function demoVerdict(c: CourtCase): Pick<
  CourtCase, 'answers' | 'points_x2' | 'claimant_pct' | 'outcome' | 'ruling_kind' | 'reason' | 'citations'
> {
  const claimantFiled = c.claimant_evidence.version > 0;
  const respondentFiled = c.respondent_evidence.version > 0;
  const n = c.questions.length;
  if (!claimantFiled || !respondentFiled) {
    const answers = Array.from({ length: n }, () =>
      claimantFiled ? 'C' : respondentFiled ? 'R' : 'U');
    const points_x2 = claimantFiled ? 200 : respondentFiled ? 0 : 100;
    const claimant_pct = splitForPointsX2(points_x2);
    return {
      answers, points_x2, claimant_pct, outcome: outcomeLabel(claimant_pct),
      ruling_kind: claimantFiled ? 'default_respondent_no_evidence'
        : respondentFiled ? 'default_claimant_no_evidence' : 'default_both_no_evidence',
      reason: 'Demo default judgement (local simulation): a side that files no evidence loses by default, exactly as the contract rules it.',
      citations: [],
    };
  }
  const score = (e: PartyEvidence) => e.snapshots.length * 2 + (e.statement.trim() ? 2 : 0);
  const cs = score(c.claimant_evidence);
  const rs = score(c.respondent_evidence);
  const answer = cs > rs ? 'C' : rs > cs ? 'R' : 'U';
  const answers = Array.from({ length: n }, () => answer);
  const points_x2 = c.questions.reduce(
    (sum, q) => sum + (answer === 'C' ? 2 * q.weight : answer === 'U' ? q.weight : 0), 0);
  const claimant_pct = splitForPointsX2(points_x2);
  return {
    answers, points_x2, claimant_pct, outcome: outcomeLabel(claimant_pct),
    ruling_kind: 'jury',
    reason: `Demo verdict (local simulation, not a validator ruling): weighing the statements and ${c.claimant_evidence.snapshots.length + c.respondent_evidence.snapshots.length} evidence link(s), every question is answered ${answer}, giving the claimant ${points_x2 / 2} points and a ${claimant_pct}/${100 - claimant_pct} split. In live mode GenLayer validators answer each question C/R/U under exact agreement.`,
    citations: [],
  };
}
