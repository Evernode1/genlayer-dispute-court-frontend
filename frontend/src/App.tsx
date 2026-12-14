import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CONTRACT_ADDRESS, IS_LIVE, appealBondWei, chain, connectWallet, disconnectWallet, ensureStudionet, fetchCase, fetchLiveCases, fetchPlatformStats, fetchReputation, getWalletState, onWalletChange,
  fmtWei, isAddress, parseGen, sameAddr, shortAddr, splitPot, type TxProgress,
} from './lib/chain';
import { DEMO_CASES, DEMO_CLAIMANT, DEMO_RESPONDENT, demoVerdict } from './lib/demo';
import { LIMITS, type CourtCase, type DemoRole, type PartyEvidence, type TxRecord } from './lib/types';

const DAY = 86400;
const STATUS_LABEL: Record<string, string> = {
  open: 'Open — awaiting respondent', active: 'Active — evidence phase',
  ruled: 'Ruled — appeal window', appealed: 'Appealed — recheck pending',
  final_ruled: 'Final ruling — ready to settle', settled: 'Settled',
  cancelled: 'Cancelled', defaulted: 'Defaulted — respondent no-show',
};
const ANSWER_LABEL: Record<string, string> = {
  C: 'C — supports claimant', R: 'R — supports respondent', U: 'U — unproven (half weight)',
};
const WINDOW_PRESETS: [string, number][] = [
  ['10 minutes (minimum)', 600], ['1 hour', 3600], ['1 day', DAY], ['3 days', 3 * DAY],
  ['7 days', 7 * DAY], ['14 days', 14 * DAY], ['30 days (maximum)', 30 * DAY],
];
const fmtDate = (sec: number) => (sec > 1 ? new Date(sec * 1000).toLocaleString() : '—');
const fmtWindow = (sec: number) =>
  sec >= DAY ? `${sec / DAY} day${sec === DAY ? '' : 's'}` : sec >= 3600 ? `${sec / 3600} hour${sec === 3600 ? '' : 's'}` : `${sec / 60} minutes`;
function countdown(sec: number, nowSec: number): string {
  if (!sec) return 'not set yet';
  const diff = sec - nowSec;
  if (diff <= 0) return 'deadline passed';
  const d = Math.floor(diff / DAY);
  const h = Math.floor((diff % DAY) / 3600);
  const m = Math.floor((diff % 3600) / 60);
  const s = diff % 60;
  return d > 0 ? `${d}d ${h}h ${m}m left` : h > 0 ? `${h}h ${m}m ${s}s left` : `${m}m ${s}s left`;
}
const hasEvidence = (e: PartyEvidence) => e.version > 0;
/** GEN actually locked right now: claimant deposit pre-join, pot after join,
 *  nothing once refunded (cancelled/defaulted) or paid out (settled). */
const lockedPot = (c: CourtCase): bigint =>
  c.status === 'open' ? BigInt(c.deposit)
    : ['cancelled', 'defaulted', 'settled'].includes(c.status) ? 0n
    : BigInt(c.deposit) * 2n;

export default function App() {
  const [cases, setCases] = useState<CourtCase[]>(IS_LIVE ? [] : DEMO_CASES);
  const [selectedId, setSelectedId] = useState<number>(IS_LIVE ? 0 : DEMO_CASES[2].id);
  const [wallet, setWallet] = useState('');
  const [walletChain, setWalletChain] = useState<number | null>(null);
  const syncWallet = useCallback(async () => {
    const st = await getWalletState().catch(() => null);
    setWallet(st?.address ?? ''); setWalletChain(st?.chainId ?? null);
  }, []);
  useEffect(() => { if (IS_LIVE) { void syncWallet(); return onWalletChange(() => void syncWallet()); } }, [syncWallet]);
  const [demoRole, setDemoRole] = useState<DemoRole>('claimant');
  const [txs, setTxs] = useState<TxRecord[]>([]);
  const [busy, setBusy] = useState('');
  const [loading, setLoading] = useState(IS_LIVE);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [loadId, setLoadId] = useState('');
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));
  const [route, setRoute] = useState(() => window.location.hash.replace('#/','') || 'home');
  useEffect(() => {
    const onHash = () => { setRoute(window.location.hash.replace('#/','') || 'home'); window.scrollTo({top:0}); };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  const [repAddr, setRepAddr] = useState('');
  const [rep, setRep] = useState<Record<string, any> | null>(null);
  const [platform, setPlatform] = useState<Record<string, any> | null>(null);
  useEffect(() => { if (IS_LIVE && route==='stats') fetchPlatformStats().then(setPlatform).catch(()=>undefined); }, [route]);


  // open-case form — mirrors open_case(respondent, title, summary,
  // questions_json, join_window_seconds, evidence_window_seconds) payable
  const [respondent, setRespondent] = useState(IS_LIVE ? '' : DEMO_RESPONDENT);
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [deposit, setDeposit] = useState('100');
  const [questions, setQuestions] = useState<{ question: string; weight: string }[]>([
    { question: '', weight: '60' }, { question: '', weight: '40' },
  ]);
  const [joinWindow, setJoinWindow] = useState(3 * DAY);
  const [evidenceWindow, setEvidenceWindow] = useState(3 * DAY);
  // evidence + appeal forms (reset per case)
  const [statement, setStatement] = useState('');
  const [evidenceUrls, setEvidenceUrls] = useState('');
  const [appealGrounds, setAppealGrounds] = useState('');

  useEffect(() => {
    const t = setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => { setStatement(''); setEvidenceUrls(''); setAppealGrounds(''); }, [selectedId]);

  const refresh = useCallback(async (keepSelection = true) => {
    if (!IS_LIVE) return;
    setLoading(true);
    try {
      const live = await fetchLiveCases();
      setCases((prev) => {
        const extra = prev.filter((c) => !live.some((l) => l.id === c.id));
        return [...live, ...extra].sort((a, b) => a.id - b.id);
      });
      if (!keepSelection || !live.length) setSelectedId(live[0]?.id ?? 0);
      else setSelectedId((cur) => (live.some((c) => c.id === cur) ? cur : live[live.length - 1].id));
    } catch (e) {
      setError(`Could not read cases from Studionet: ${e instanceof Error ? e.message : String(e)}`);
    } finally { setLoading(false); }
  }, []);
  useEffect(() => { void refresh(false); }, [refresh]);

  const selected = cases.find((c) => c.id === selectedId) ?? cases[0];
  const roleOf = (c: CourtCase): DemoRole | 'observer' => {
    if (!IS_LIVE) return demoRole;
    if (sameAddr(wallet, c.claimant)) return 'claimant';
    if (sameAddr(wallet, c.respondent)) return 'respondent';
    return wallet ? 'keeper' : 'observer';
  };

  const pushTx = (tx: TxRecord) => setTxs((prev) => [tx, ...prev].slice(0, 30));
  const patchTx = (id: string, patch: Partial<TxRecord>) =>
    setTxs((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)));

  /**
   * One execution path for every write. Live: wallet-signed genlayer-js
   * transaction with signing → submitted → accepted → finalized tracking,
   * then state is re-read from chain. Demo: local mutation only, recorded
   * as a demo entry with NO hash.
   */
  async function execute(
    label: string,
    live: (account: string, progress: TxProgress) => Promise<string>,
    demo: () => string,
  ) {
    setError('');
    setBusy(label);
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    try {
      if (IS_LIVE) {
        const account = wallet || (await connectWallet());
        setWallet(account);
        pushTx({ id, label, stage: 'signing', at: new Date().toLocaleTimeString(), demo: false });
        const progress: TxProgress = (stage, hash, detail) =>
          patchTx(id, { stage, ...(hash ? { hash } : {}), ...(detail ? { detail } : {}) });
        await live(account, progress);
        await refresh();
      } else {
        const detail = demo();
        pushTx({ id, label, stage: 'demo', detail, at: new Date().toLocaleTimeString(), demo: true });
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (IS_LIVE) patchTx(id, { stage: 'failed', detail: message });
      setError(message);
    } finally { setBusy(''); }
  }

  const patchCase = (id: number, fn: (c: CourtCase) => CourtCase) =>
    setCases((prev) => prev.map((c) => (c.id === id ? fn(c) : c)));

  /* ---------------- actions ------------------------------------------- */
  function openCase() {
    const qs = questions
      .map((q) => ({ question: q.question.trim(), weight: Number(q.weight) }))
      .filter((q) => q.question);
    if (!isAddress(respondent)) return setError('Respondent must be a valid 0x address (40 hex characters).');
    if (IS_LIVE && wallet && sameAddr(wallet, respondent)) return setError('Claimant and respondent must differ — respondent cannot be your own wallet.');
    if (!IS_LIVE && sameAddr(respondent, DEMO_CLAIMANT)) return setError('Claimant and respondent must differ — respondent cannot be the demo claimant address.');
    const cleanTitle = title.trim();
    if (cleanTitle.length < LIMITS.titleMin || cleanTitle.length > LIMITS.titleMax)
      return setError(`Title must be ${LIMITS.titleMin}–${LIMITS.titleMax} characters (currently ${cleanTitle.length}).`);
    const cleanSummary = summary.trim();
    if (cleanSummary.length < LIMITS.summaryMin || cleanSummary.length > LIMITS.summaryMax)
      return setError(`Summary must be ${LIMITS.summaryMin}–${LIMITS.summaryMax} characters (currently ${cleanSummary.length}).`);
    let depositWei: bigint;
    try { depositWei = parseGen(deposit); } catch { return setError('Deposit must be a positive GEN amount.'); }
    if (depositWei <= 0n) return setError('Deposit must be greater than zero.');
    if (qs.length < 1 || qs.length > LIMITS.maxQuestions)
      return setError(`Ask between 1 and ${LIMITS.maxQuestions} fixed questions.`);
    for (const q of qs) {
      if (q.question.length < LIMITS.questionMin || q.question.length > LIMITS.questionMax)
        return setError(`Each question must be ${LIMITS.questionMin}–${LIMITS.questionMax} characters: “${q.question}”`);
      if (!q.question.endsWith('?')) return setError(`Each fixed question must end with '?': “${q.question}”`);
      if (!Number.isInteger(q.weight) || q.weight < 1 || q.weight > 100)
        return setError(`Question weights must be integers between 1 and 100: “${q.question}”`);
    }
    if (new Set(qs.map((q) => q.question.toLowerCase().replace(/\s+/g, ' '))).size !== qs.length)
      return setError('Questions must be unique.');
    const totalWeight = qs.reduce((s, q) => s + q.weight, 0);
    if (totalWeight !== 100)
      return setError(`Question weights must sum to exactly 100 (currently ${totalWeight}).`);
    for (const [window, label] of [[joinWindow, 'Join'], [evidenceWindow, 'Evidence']] as const) {
      if (window < LIMITS.minWindowSeconds || window > LIMITS.maxWindowSeconds)
        return setError(`${label} window must be between 10 minutes and 30 days.`);
    }
    void execute(`open_case(${shortAddr(respondent)}, ${deposit} GEN)`,
      (account, p) => chain.openCase(account, {
        respondent, title: cleanTitle, summary: cleanSummary, deposit_gen: deposit,
        questions: qs, join_window_seconds: joinWindow, evidence_window_seconds: evidenceWindow,
      }, p),
      () => {
        const id = Math.max(0, ...cases.map((c) => c.id)) + 1;
        const created: CourtCase = {
          id, claimant: DEMO_CLAIMANT, respondent: respondent.trim(),
          title: cleanTitle, summary: cleanSummary, questions: qs,
          deposit: depositWei.toString(), status: 'open',
          created_at: nowSec, join_deadline: nowSec + joinWindow,
          evidence_window_seconds: evidenceWindow, joined_at: 0, evidence_deadline: 0,
          claimant_evidence: { statement: '', snapshots: [], version: 0, submitted_at: 0, locked: false },
          respondent_evidence: { statement: '', snapshots: [], version: 0, submitted_at: 0, locked: false },
          answers: [], points_x2: -1, claimant_pct: -1, outcome: '', ruling_kind: '',
          reason: '', citations: [], ruled_at: 0, appeal_deadline: 0,
          claimant_accepted: false, respondent_accepted: false,
          appealed: false, appellant: '', appeal_grounds: '', appeal_bond: '0',
          pre_appeal_pct: -1, appeal_succeeded: false,
          claimant_amount: '0', respondent_amount: '0', settled_at: 0,
        };
        setCases((prev) => [...prev, created]);
        setSelectedId(id);
        setDemoRole('respondent');
        return `Demo only: case #${id} opened locally with a ${deposit} GEN claimant deposit, join window ${fmtWindow(joinWindow)}, evidence window ${fmtWindow(evidenceWindow)} (starts at join). Switch roles (now Respondent) to join it. Nothing was sent on-chain.`;
      });
  }

  function joinCase(c: CourtCase) {
    void execute(`join_case(case ${c.id}, matching ${fmtWei(c.deposit)} GEN)`,
      (account, p) => chain.joinCase(account, c, p),
      () => {
        patchCase(c.id, (x) => ({
          ...x, status: 'active', joined_at: nowSec,
          evidence_deadline: nowSec + x.evidence_window_seconds,
        }));
        return `Demo only: respondent matched the ${fmtWei(c.deposit)} GEN deposit locally; pot is now ${fmtWei(BigInt(c.deposit) * 2n)} GEN and the evidence clock (${fmtWindow(c.evidence_window_seconds)}) has started. No transaction was sent.`;
      });
  }

  function declineCase(c: CourtCase) {
    void execute(`decline_case(case ${c.id})`,
      (account, p) => chain.declineCase(account, c.id, p),
      () => {
        patchCase(c.id, (x) => ({ ...x, status: 'cancelled', outcome: 'declined_by_respondent', claimant_amount: x.deposit }));
        return `Demo only: respondent declined locally; claimant refunded ${fmtWei(c.deposit)} GEN. No transaction was sent.`;
      });
  }

  function cancelCase(c: CourtCase) {
    void execute(`cancel_case(case ${c.id})`,
      (account, p) => chain.cancelCase(account, c.id, p),
      () => {
        patchCase(c.id, (x) => ({ ...x, status: 'cancelled', outcome: 'withdrawn_by_claimant', claimant_amount: x.deposit }));
        return `Demo only: claimant withdrew locally and reclaimed the ${fmtWei(c.deposit)} GEN deposit. No transaction was sent.`;
      });
  }

  function claimNoShow(c: CourtCase) {
    void execute(`claim_no_show(case ${c.id})`,
      (account, p) => chain.claimNoShow(account, c.id, p),
      () => {
        patchCase(c.id, (x) => ({
          ...x, status: 'defaulted', outcome: 'respondent_no_show',
          ruling_kind: 'default_respondent_no_show', claimant_amount: x.deposit,
        }));
        return `Demo only: no-show claimed locally; claimant refunded ${fmtWei(c.deposit)} GEN and a no-show recorded against the respondent. No transaction was sent.`;
      });
  }

  function submitEvidence(c: CourtCase) {
    const urls = evidenceUrls.split('\n').map((u) => u.trim()).filter(Boolean);
    const cleanStatement = statement.trim();
    if (cleanStatement.length < LIMITS.statementMin || cleanStatement.length > LIMITS.statementMax)
      return setError(`Statement must be ${LIMITS.statementMin}–${LIMITS.statementMax} characters (currently ${cleanStatement.length}).`);
    if (urls.length < LIMITS.minEvidenceUrls || urls.length > LIMITS.maxEvidenceUrls)
      return setError(`Submit between ${LIMITS.minEvidenceUrls} and ${LIMITS.maxEvidenceUrls} evidence URLs — the contract requires at least one, and validators pin a snapshot of each.`);
    if (new Set(urls).size !== urls.length) return setError('Evidence URLs must be unique.');
    for (const u of urls) {
      if (u.length > LIMITS.maxUrlChars) return setError(`Evidence URL is too long (max ${LIMITS.maxUrlChars} chars): ${u}`);
      try {
        const parsed = new URL(u);
        if (parsed.protocol !== 'https:' || parsed.username || parsed.password) throw new Error();
        if (!parsed.hostname.includes('.')) throw new Error();
      } catch { return setError(`Evidence URL must be a public https link without embedded credentials: ${u}`); }
    }
    const role = roleOf(c);
    void execute(`submit_evidence(case ${c.id}, as ${role})`,
      (account, p) => chain.submitEvidence(account, c.id, cleanStatement, urls, p),
      () => {
        const side = role === 'respondent' ? 'respondent_evidence' : 'claimant_evidence';
        patchCase(c.id, (x) => ({
          ...x,
          [side]: {
            statement: cleanStatement,
            snapshots: urls.map((url) => ({
              url, kind: /github\.com|docs\.google\.com|figma\.com/.test(url) ? 'authoritative' : 'general',
              ok: true, hash: '',
              excerpt: '(demo snapshot — in live mode validators pin the fetched page text here, hash-verified)',
            })),
            version: x[side].version + 1, submitted_at: nowSec, locked: false,
          },
        }));
        return `Demo only: ${role} evidence saved locally (${urls.length} URL${urls.length === 1 ? '' : 's'}). In live mode validators fetch each URL and pin a hash-verified snapshot; at least one must be fetchable.`;
      });
  }

  function lockEvidence(c: CourtCase) {
    const role = roleOf(c);
    void execute(`lock_evidence(case ${c.id}, as ${role})`,
      (account, p) => chain.lockEvidence(account, c.id, p),
      () => {
        const side = role === 'respondent' ? 'respondent_evidence' : 'claimant_evidence';
        patchCase(c.id, (x) => ({ ...x, [side]: { ...x[side], locked: true } }));
        return `Demo only: ${role} evidence locked locally. When both sides lock, anyone can rule early, before the evidence deadline.`;
      });
  }

  function rule(c: CourtCase) {
    void execute(`rule(case ${c.id})`,
      (account, p) => chain.rule(account, c.id, p),
      () => {
        const verdict = demoVerdict(c);
        patchCase(c.id, (x) => ({
          ...x, ...verdict, status: 'ruled', ruled_at: nowSec,
          appeal_deadline: verdict.ruling_kind === 'jury' ? nowSec + LIMITS.appealWindowSeconds : nowSec,
          claimant_accepted: false, respondent_accepted: false,
        }));
        return verdict.ruling_kind === 'jury'
          ? `Demo only: simulated jury verdict issued locally — ${verdict.claimant_pct}/${100 - verdict.claimant_pct} split. Appeal window: 3 days, bond exactly ${fmtWei(appealBondWei(c.deposit))} GEN.`
          : `Demo only: simulated default judgement (${verdict.ruling_kind}) — final immediately, no appeal. Settle to pay out.`;
      });
  }

  function acceptRuling(c: CourtCase) {
    const role = roleOf(c);
    void execute(`accept_ruling(case ${c.id}, as ${role})`,
      (account, p) => chain.acceptRuling(account, c.id, p),
      () => {
        patchCase(c.id, (x) => ({
          ...x,
          claimant_accepted: role === 'claimant' ? true : x.claimant_accepted,
          respondent_accepted: role === 'respondent' ? true : x.respondent_accepted,
        }));
        return `Demo only: ${role} accepted the ruling locally and waived appeal. Once both sides accept, anyone can settle immediately.`;
      });
  }

  function appeal(c: CourtCase) {
    const grounds = appealGrounds.trim();
    if (grounds.length < LIMITS.groundsMin || grounds.length > LIMITS.groundsMax)
      return setError(`Appeal grounds must be ${LIMITS.groundsMin}–${LIMITS.groundsMax} characters (currently ${grounds.length}).`);
    const role = roleOf(c);
    const bond = appealBondWei(c.deposit);
    void execute(`appeal(case ${c.id}, as ${role}, bond ${fmtWei(bond)} GEN)`,
      (account, p) => chain.appeal(account, c, grounds, p),
      () => {
        patchCase(c.id, (x) => ({
          ...x, status: 'appealed', appealed: true,
          appellant: role === 'respondent' ? DEMO_RESPONDENT : DEMO_CLAIMANT,
          appeal_grounds: grounds, appeal_bond: bond.toString(), pre_appeal_pct: x.claimant_pct,
        }));
        return `Demo only: appeal lodged locally with the exact ${fmtWei(bond)} GEN bond (10% of deposit). Call rule_appeal for the citation-verified recheck; the bond is refunded only if the split moves a full band (≥20 points) in the appellant's favour.`;
      });
  }

  function ruleAppeal(c: CourtCase) {
    void execute(`rule_appeal(case ${c.id})`,
      (account, p) => chain.ruleAppeal(account, c.id, p),
      () => {
        const verdict = demoVerdict(c);
        const appellantIsClaimant = sameAddr(c.appellant, c.claimant);
        const succeeded = appellantIsClaimant
          ? verdict.claimant_pct - c.pre_appeal_pct >= 20
          : c.pre_appeal_pct - verdict.claimant_pct >= 20;
        patchCase(c.id, (x) => ({
          ...x, ...verdict,
          citations: verdict.answers.map((a) => a === 'U'
            ? { side: 'none', url_index: -1, quote: '' }
            : { side: a === 'C' ? 'claimant' : 'respondent', url_index: 0, quote: '(demo citation — live appeal quotes are verified verbatim against the pinned snapshot)' }),
          status: 'final_ruled', ruled_at: nowSec, appeal_deadline: nowSec,
          appeal_succeeded: succeeded,
        }));
        return `Demo only: final simulated recheck issued — ${verdict.claimant_pct}/${100 - verdict.claimant_pct} split, appeal ${succeeded ? 'succeeded (bond refunded at settle)' : 'did not move a full band (bond forfeited to the counterparty at settle)'}. Settle to pay out.`;
      });
  }

  function settle(c: CourtCase) {
    void execute(`settle(case ${c.id})`,
      (account, p) => chain.settle(account, c.id, p),
      () => {
        const { claimant, respondent: resp } = splitPot(c.deposit, c.claimant_pct);
        const bond = BigInt(c.appeal_bond || '0');
        patchCase(c.id, (x) => ({
          ...x, status: 'settled', settled_at: nowSec,
          claimant_amount: claimant.toString(), respondent_amount: resp.toString(),
        }));
        const bondNote = c.appealed && bond > 0n
          ? c.appeal_succeeded
            ? ` Appeal bond ${fmtWei(bond)} GEN refunded to the appellant.`
            : ` Appeal bond ${fmtWei(bond)} GEN forfeited to the counterparty.`
          : '';
        return `Demo only: pot split locally — claimant ${fmtWei(claimant)} GEN, respondent ${fmtWei(resp)} GEN.${bondNote} No funds moved.`;
      });
  }

  async function loadById() {
    const id = Number(loadId);
    if (!Number.isInteger(id) || id < 1) return setError('Enter a numeric case ID (IDs start at 1).');
    setError(''); setLoading(true);
    try {
      const found = await fetchCase(id);
      setCases((prev) => [...prev.filter((c) => c.id !== found.id), found].sort((a, b) => a.id - b.id));
      setSelectedId(found.id);
    } catch (e) {
      setError(`get_case(${id}) failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally { setLoading(false); }
  }

  /* ---------------- derived ------------------------------------------- */
  const stats = useMemo(() => ({
    total: cases.length,
    active: cases.filter((c) => !['settled', 'cancelled', 'defaulted'].includes(c.status)).length,
    settled: cases.filter((c) => c.status === 'settled').length,
    appealed: cases.filter((c) => c.appealed).length,
    pot: cases.reduce((s, c) => s + lockedPot(c), 0n),
  }), [cases]);
  const visible = cases.filter((c) =>
    (statusFilter === 'all' || c.status === statusFilter) &&
    (!search || `${c.id} ${c.title} ${c.summary} ${c.claimant} ${c.respondent}`.toLowerCase().includes(search.toLowerCase())));
  const weightSum = questions.reduce((s, q) => s + (Number(q.weight) || 0), 0);

  return (
    <div>
      <header className="topbar">
        <a className="brand" href="#/home"><span className="logo">⚖</span>AI <b>Dispute Court</b></a>
        <nav>{[['home','Home'],['dashboard','Dashboard'],['open-case','Open Case'],['join','Join Case'],['evidence','Evidence'],['rule','Rule'],['appeal','Appeal'],['settle','Settle'],['reputation','Reputation'],['stats','Stats']].map(([r,label])=>(
          <a key={r} href={`#/${r}`} className={route===r?'active':''}>{label}</a>))}</nav>
        {IS_LIVE ? (
          wallet ? (
            <span className="wallet-box">
              <span className={`wallet-pill ${walletChain === 61999 ? '' : 'wrong'}`} title={wallet}>
                ● {shortAddr(wallet)} · {walletChain === 61999 ? 'GenLayer Studionet' : `Wrong network (${walletChain ?? '?'})`}
              </span>
              {walletChain !== 61999 && <button className="ghost" onClick={() => void ensureStudionet().then(syncWallet).catch((e: Error) => setError(e.message))}>Switch to Studionet</button>}
              <button className="ghost" onClick={() => void disconnectWallet().then(() => { setWallet(''); setWalletChain(null); })}>Disconnect</button>
            </span>
          ) : (
            <button className="primary" disabled={!!busy}
              onClick={() => void connectWallet().then(syncWallet).catch((e: Error) => setError(e.message))}>
              Connect MetaMask / Wallet
            </button>
          )
        ) : (
          <label className="role-switch">Act as
            <select value={demoRole} onChange={(e) => setDemoRole(e.target.value as DemoRole)}>
              <option value="claimant">Claimant</option>
              <option value="respondent">Respondent</option>
              <option value="keeper">Keeper (anyone)</option>
            </select>
          </label>
        )}
      </header>

      <div className={`mode-banner ${IS_LIVE ? 'live' : 'demo'}`} role="status">
        {IS_LIVE ? (
          <>● <strong>LIVE on GenLayer Studionet</strong> — contract <code>{CONTRACT_ADDRESS}</code>.
            Reads and wallet-signed writes go through <code>genlayer-js</code>; every hash below is real.</>
        ) : (
          <>● <strong>DEMO MODE</strong> — <code>VITE_CONTRACT_ADDRESS</code> is not set, so these are sample
            cases and every action is simulated locally. <strong>No transaction is sent and no hash is invented.</strong>{' '}
            Use “Act as” to walk both sides of a case solo.</>
        )}
      </div>

      <main data-route={route}>
        <section className="hero" data-pages="home">
          <p className="eyebrow">GenLayer · Intelligent Contract · Studionet</p>
          <h1>Fixed questions in.<br />One <span className="grad">validator verdict</span> out.</h1>
          <p className="lede">
            The claimant stakes a deposit and locks 1–8 weighted questions (weights sum to 100) plus join and
            evidence windows. The respondent joins with an exactly matching deposit — informed consent to the
            questions, stake, and deadlines — or declines. Each side files a statement plus evidence URLs that
            validators fetch live and pin as hash-verified snapshots. Validators answer each question
            C / R / U under exact agreement, and the contract — never the LLM — maps answers to a fixed
            100/0, 70/30, 50/50, 30/70, or 0/100 split, with one bonded, citation-verified appeal.
          </p>
          <div className="hero-cta">
            <a className="primary btn" href="#/open-case">Open a case</a>
            <a className="ghost btn" href="#/dashboard">Browse cases</a>
          </div>
          <ol className="lifecycle-strip">
            {['open_case', 'join_case', 'submit_evidence ×2', 'lock_evidence (optional)', 'rule',
              'accept_ruling | appeal', 'rule_appeal', 'settle'].map((s, i) => (
              <li key={s}><span>{i + 1}</span>{s}</li>
            ))}
          </ol>
          <div className="feature-grid">
            {[['open-case','Open Case','Stake a deposit and lock fixed weighted questions.'],['join','Join Case','Respondent matches the deposit exactly — or declines.'],['evidence','Evidence','Hash-pinned snapshots fetched live by validators.'],['rule','Rule','C/R/U answers snap to a fixed payout split.'],['appeal','Bonded Appeal','10% bond, verbatim citations, stricter recheck.'],['settle','Settle','Pot split, bond disposed, reputation updated.'],['reputation','Reputation','Win rates and history for any party address.'],['stats','Court Stats','Cases, rulings, appeals and GEN analytics.']].map(([r,t,d])=>(
              <a key={r} className="feature-card" href={`#/${r}`}><b>{t}</b><span>{d}</span></a>))}
          </div>
        </section>

        {error && (
          <div className="alert" role="alert"><span>{error}</span>
            <button aria-label="Dismiss" onClick={() => setError('')}>×</button></div>
        )}

        <section className="stats-grid" aria-label="Court statistics" data-pages="home dashboard stats">
          <div className="stat"><strong>{stats.total}</strong><span>Cases {IS_LIVE ? 'loaded' : '(demo)'}</span></div>
          <div className="stat"><strong>{stats.active}</strong><span>Active</span></div>
          <div className="stat"><strong>{stats.settled}</strong><span>Settled</span></div>
          <div className="stat"><strong>{stats.appealed}</strong><span>Appeals</span></div>
          <div className="stat"><strong>{fmtWei(stats.pot)} GEN</strong><span>Currently locked</span></div>
        </section>

        {['join','evidence','rule','appeal','settle'].includes(route) && (
          <div className="page-head"><h2>{{join:'Join Case',evidence:'Submit Evidence',rule:'Rule on Case',appeal:'Appeal Ruling',settle:'Settle Case'}[route]}</h2>
          <p>Select a case below — only the actions for this step are shown. Every button calls the deployed DisputeCourt contract directly.</p></div>
        )}
        {route==='stats' && (
          <div className="chart-card"><h2>Court Stats</h2>
            {Object.entries(STATUS_LABEL).map(([k,label])=>{ const n=cases.filter((c)=>c.status===k).length; const max=Math.max(1,cases.length);
              return (<div className="chart-row" key={k}><span>{label}</span><div className="chart-bar"><i style={{width:`${Math.max(2,(n/max)*100)}%`}}/></div><b>{n} cases</b></div>);})}
            {platform && <p className="muted small">On-chain get_platform_stats(): {String(platform.cases)} cases · {String(platform.joined)} joined · {String(platform.ruled)} ruled · {String(platform.appeals)} appeals · {String(platform.settled)} settled · {String(platform.defaults)} defaults · deposited {fmtWei(String(platform.total_deposited))} GEN · paid out {fmtWei(String(platform.total_paid_out))} GEN · bonds forfeited {fmtWei(String(platform.total_bonds_forfeited))} GEN.</p>}
          </div>
        )}
        {route==='reputation' && (
          <section className="section" data-pages="reputation"><div className="page-head"><h2>Reputation</h2>
          <p>Look up any party's on-chain record via get_reputation().</p></div>
            <div className="card">
              <label>Party address<input placeholder="0x…" value={repAddr} onChange={(e)=>setRepAddr(e.target.value)} /></label>
              <div className="row-gap">
                <button className="primary" disabled={!isAddress(repAddr.trim())} onClick={()=>{
                  if (IS_LIVE) fetchReputation(repAddr.trim()).then(setRep).catch((e:Error)=>setError(e.message));
                  else { const mine=cases.filter((c)=>sameAddr(c.claimant,repAddr.trim())||sameAddr(c.respondent,repAddr.trim()));
                    setRep({party:repAddr.trim(),as_claimant:{opened:cases.filter((c)=>sameAddr(c.claimant,repAddr.trim())).length,settled:mine.filter((c)=>c.status==='settled').length,win_rate_pct:0},as_respondent:{joined:cases.filter((c)=>sameAddr(c.respondent,repAddr.trim())).length,settled:mine.filter((c)=>c.status==='settled').length,win_rate_pct:0}}); }
                }}>Look up reputation</button>
                {selected && <button className="ghost" onClick={()=>setRepAddr(selected.claimant)}>Use selected claimant</button>}
                {selected && <button className="ghost" onClick={()=>setRepAddr(selected.respondent)}>Use selected respondent</button>}
              </div>
              {rep && <div className="stats-grid">
                <div className="stat"><strong>{String(rep.as_claimant?.opened ?? 0)}</strong><span>Opened as claimant</span></div>
                <div className="stat"><strong>{String(rep.as_claimant?.settled ?? 0)}</strong><span>Settled as claimant</span></div>
                <div className="stat"><strong>{String(rep.as_claimant?.win_rate_pct ?? 0)}%</strong><span>Claimant win rate</span></div>
                <div className="stat"><strong>{String(rep.as_respondent?.joined ?? 0)}</strong><span>Joined as respondent</span></div>
                <div className="stat"><strong>{String(rep.as_respondent?.settled ?? 0)}</strong><span>Settled as respondent</span></div>
                <div className="stat"><strong>{String(rep.as_respondent?.win_rate_pct ?? 0)}%</strong><span>Respondent win rate</span></div>
              </div>}
            </div>
          </section>
        )}
        <section id="cases" className="section" data-pages="dashboard join evidence rule appeal settle">
          <div className="row-between">
            <h2>Cases</h2>
            {IS_LIVE && (
              <div className="row-gap">
                <input style={{ width: 130, margin: 0 }} inputMode="numeric" placeholder="Case ID"
                  value={loadId} onChange={(e) => setLoadId(e.target.value)} aria-label="Case ID to load" />
                <button className="ghost" disabled={loading} onClick={() => void loadById()}>Load by ID</button>
                <button className="ghost" disabled={loading} onClick={() => void refresh()}>
                  {loading ? 'Reading chain…' : '↻ Refresh from chain'}
                </button>
              </div>
            )}
          </div>
          <div className="toolbar">
            <input placeholder="Search title, summary, party address, or case ID…" value={search}
              onChange={(e) => setSearch(e.target.value)} aria-label="Search cases" />
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label="Filter by status">
              <option value="all">All statuses</option>
              {Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </div>

          {loading && IS_LIVE && <p className="muted">Reading cases from Studionet via <code>get_platform_stats</code> + <code>get_case</code>…</p>}
          {!loading && cases.length === 0 && (
            <div className="card"><h3>No cases found{IS_LIVE ? ' on-chain yet' : ''}</h3>
              <p>{IS_LIVE
                ? 'The contract reports no cases yet. Open the first case below, or load a known ID directly.'
                : 'Open a demo case below to start.'}</p></div>
          )}

          <div className="layout">
            <div className="agreement-list">
              {visible.map((c) => (
                <button key={c.id} className={`agreement-card ${selected?.id === c.id ? 'selected' : ''}`}
                  onClick={() => setSelectedId(c.id)}>
                  <span className="row-between"><strong>Case #{c.id}</strong>
                    <span className={`pill st-${c.status}`}>{STATUS_LABEL[c.status] ?? c.status}</span></span>
                  <span>{c.title || `Case #${c.id}`}</span>
                  <span className="muted small">
                    Deposit {fmtWei(c.deposit)} GEN/side · pot {fmtWei(BigInt(c.deposit) * 2n)} GEN ·{' '}
                    {c.questions.length} weighted question{c.questions.length === 1 ? '' : 's'}
                    {c.claimant_pct >= 0 && <> · split {c.claimant_pct}/{100 - c.claimant_pct}</>}
                  </span>
                  <span className="muted small">
                    {shortAddr(c.claimant)} vs {shortAddr(c.respondent)}
                    {c.status === 'open' && <> · join: {countdown(c.join_deadline, nowSec)}</>}
                    {c.status === 'active' && <> · evidence: {countdown(c.evidence_deadline, nowSec)}</>}
                    {c.status === 'ruled' && c.ruling_kind === 'jury' && <> · appeal: {countdown(c.appeal_deadline, nowSec)}</>}
                  </span>
                </button>
              ))}
              {visible.length === 0 && cases.length > 0 && <p className="muted">No cases match the filter.</p>}
            </div>

            {selected && (
              <CaseDetail
                key={selected.id} c={selected} nowSec={nowSec} role={roleOf(selected)}
                busy={busy} isLive={IS_LIVE}
                statement={statement} setStatement={setStatement}
                evidenceUrls={evidenceUrls} setEvidenceUrls={setEvidenceUrls}
                appealGrounds={appealGrounds} setAppealGrounds={setAppealGrounds}
                onJoin={() => joinCase(selected)} onDecline={() => declineCase(selected)}
                onCancel={() => cancelCase(selected)} onNoShow={() => claimNoShow(selected)}
                onEvidence={() => submitEvidence(selected)} onLock={() => lockEvidence(selected)}
                onRule={() => rule(selected)} onAccept={() => acceptRuling(selected)}
                onAppeal={() => appeal(selected)} onRuleAppeal={() => ruleAppeal(selected)}
                onSettle={() => settle(selected)}
              />
            )}
          </div>
        </section>

        <section id="open" className="section" data-pages="open-case">
          <h2>Open a case</h2>
          <div className="create-grid">
            <div className="card">
              <h3><code>open_case</code> {IS_LIVE ? '' : '(demo)'}</h3>
              <p>Your deposit locks immediately and the terms below can never be edited. The respondent
                reads the exact title, summary, weighted questions, stake, and windows, then joins with a
                matching deposit, declines, or walks away (you reclaim via <code>claim_no_show</code>).</p>
              <label>Respondent address
                <input placeholder="0x…" value={respondent} onChange={(e) => setRespondent(e.target.value)} />
              </label>
              <label>Title <em>— {LIMITS.titleMin}–{LIMITS.titleMax} chars ({title.trim().length})</em>
                <input placeholder="e.g. Launch site delivered to spec?" maxLength={LIMITS.titleMax}
                  value={title} onChange={(e) => setTitle(e.target.value)} />
              </label>
              <label>Summary <em>— {LIMITS.summaryMin}–{LIMITS.summaryMax} chars ({summary.trim().length})</em>
                <textarea rows={4} placeholder="What was agreed, what each side claims happened, and what the evidence will show…"
                  value={summary} onChange={(e) => setSummary(e.target.value)} />
              </label>
              <label>Your deposit (GEN) <em>— respondent matches this exactly</em>
                <input inputMode="decimal" value={deposit} onChange={(e) => setDeposit(e.target.value)} />
              </label>
              <label>Join window <em>— respondent must join within this</em>
                <select value={joinWindow} onChange={(e) => setJoinWindow(Number(e.target.value))}>
                  {WINDOW_PRESETS.map(([label, secs]) => <option key={secs} value={secs}>{label}</option>)}
                </select>
              </label>
              <label>Evidence window <em>— starts when the respondent joins, same clock for both sides</em>
                <select value={evidenceWindow} onChange={(e) => setEvidenceWindow(Number(e.target.value))}>
                  {WINDOW_PRESETS.map(([label, secs]) => <option key={secs} value={secs}>{label}</option>)}
                </select>
              </label>
              <p className="muted small">
                Windows are durations the contract bounds to 10 minutes – 30 days. The evidence deadline is
                set at join time (join + {fmtWindow(evidenceWindow)}), so neither side gets a head start.
                Appeal window after a jury ruling is fixed at 3 days; appeal bond is exactly 10% of the deposit.
              </p>
            </div>
            <div className="stack">
              <div className="milestone-builder">
                <div className="builder-head">
                  <span>Fixed weighted questions ({questions.filter((q) => q.question.trim()).length}/{LIMITS.maxQuestions})
                    {' '}· weights sum <strong className={weightSum === 100 ? 'ok' : 'bad'}>{weightSum}/100</strong></span>
                  <button type="button" className="ghost" disabled={questions.length >= LIMITS.maxQuestions}
                    onClick={() => setQuestions([...questions, { question: '', weight: '0' }])}>+ Add question</button>
                </div>
                {questions.map((q, i) => (
                  <div key={i} className="question-row weighted">
                    <span className="q-num">Q{i + 1}</span>
                    <input placeholder="e.g. Was the final report delivered within 10 business days?"
                      value={q.question}
                      onChange={(e) => setQuestions(questions.map((x, j) => (j === i ? { ...x, question: e.target.value } : x)))} />
                    <input aria-label={`Weight for question ${i + 1}`} inputMode="numeric" title="Weight (1–100)"
                      value={q.weight}
                      onChange={(e) => setQuestions(questions.map((x, j) => (j === i ? { ...x, weight: e.target.value } : x)))} />
                    <button type="button" className="icon-btn" aria-label={`Remove question ${i + 1}`}
                      disabled={questions.length <= 1}
                      onClick={() => setQuestions(questions.filter((_, j) => j !== i))}>×</button>
                  </div>
                ))}
                <p className="muted small">
                  Each question is {LIMITS.questionMin}–{LIMITS.questionMax} chars and must end with “?”.
                  Validators answer C (supports claimant), R (supports respondent), or U (unproven, half
                  weight); claimant points snap to a fixed 100/0, 70/30, 50/50, 30/70, or 0/100 split.
                  Weight the questions that should move the money most.
                </p>
                <button className="primary big" disabled={!!busy} onClick={openCase}>
                  {busy.startsWith('open_case') ? 'Opening…' : IS_LIVE
                    ? `Open case & lock ${deposit || '0'} GEN`
                    : `Open demo case (simulated ${deposit || '0'} GEN deposit)`}
                </button>
              </div>
            </div>
          </div>
        </section>

        <section id="activity" className="section" data-pages="dashboard stats">
          <h2>Transaction activity</h2>
          {txs.length === 0
            ? <p className="muted">No actions yet this session. {IS_LIVE
                ? 'Wallet-signed transactions will appear here with their real hashes and stage.'
                : 'Demo actions will appear here, clearly labelled, with no hash.'}</p>
            : (
              <ul className="tx-log">
                {txs.map((t) => (
                  <li key={t.id} className={`tx stage-${t.stage}`}>
                    <span className="tx-stage">{t.demo ? 'demo' : t.stage}</span>
                    <span className="tx-label">{t.label}</span>
                    <span className="muted small">{t.at}</span>
                    {t.hash && (
                      <span className="row-gap">
                        <code>{shortAddr(t.hash)}</code>
                        <button className="ghost small-btn"
                          onClick={() => void navigator.clipboard?.writeText(t.hash ?? '').catch(() => undefined)}>
                          Copy hash
                        </button>
                      </span>
                    )}
                    {t.detail && <span className="tx-detail">{t.detail}</span>}
                  </li>
                ))}
              </ul>
            )}
        </section>

        <section id="how" className="section" data-pages="home">
          <h2>How it works</h2>
          <div className="how-grid">
            {[
              ['1 · Open & join', 'open_case stakes the claimant deposit and locks title, summary, 1–8 weighted questions (sum 100), and the join/evidence windows. join_case matches the deposit exactly before the join deadline; decline_case refuses the terms, cancel_case withdraws pre-join, and claim_no_show refunds the claimant after a no-show.'],
              ['2 · Hash-pinned evidence', 'Each side files a statement (20–3000 chars) plus 1–5 public https URLs. Validators fetch every URL live and pin a SHA-256-hashed snapshot on-chain, so the jury judges the pinned record, not whatever the page says later. Re-filing replaces your filing until you lock_evidence; both locks unlock early ruling.'],
              ['3 · Rule', 'Anyone calls rule once both sides locked or the evidence deadline passes. A side that filed nothing loses by deterministic default (neither filing splits 50/50). Otherwise validators answer each question C/R/U under exact agreement and the contract snaps weighted points to 100/0, 70/30, 50/50, 30/70, or 0/100.'],
              ['4 · Accept or appeal', 'Either party may accept_ruling to waive appeal — both waivers unlock immediate settlement. Or appeal a jury ruling once within 3 days, posting a bond of exactly 10% of the deposit. rule_appeal is stricter: exact agreement plus a verbatim citation from the pinned snapshots for every C/R answer. The bond is refunded only if the split moves a full band (≥20 points) in the appellant’s favour.'],
              ['5 · Settle', 'settle splits the pot by the final ruling, disposes of the bond, and updates on-chain reputation. It is permissionless once final, accepted by both, defaulted, or the appeal window has expired — nobody can stall forever, and the owner pause can never trap funds.'],
              ['Demo vs live', 'Without VITE_CONTRACT_ADDRESS this page is a labelled local simulation with sample cases and no hashes. With it set, reads are get_platform_stats + get_case on Studionet and every write is signed by your own wallet.'],
            ].map(([heading, body]) => (
              <div key={heading} className="card"><h3>{heading}</h3><p>{body}</p></div>
            ))}
          </div>
        </section>

        <section id="deploy" className="section" data-pages="home">
          <div className="deploy">
            <h2>Deploy on Vercel</h2>
            <ol className="deploy-steps">
              <li>Deploy <code>contract/dispute_court.py</code> in <a href="https://studio.genlayer.com" target="_blank" rel="noreferrer">GenLayer Studio</a> (Studionet, no constructor args) and copy its address.</li>
              <li>Import this <code>frontend/</code> folder as a Vercel project (framework preset <strong>Vite</strong>); <code>vercel.json</code> pins <code>npm run build</code> → <code>dist</code> with an SPA rewrite.</li>
              <li>Set the environment variable below and redeploy — the banner flips from DEMO to LIVE.</li>
            </ol>
            <pre>VITE_CONTRACT_ADDRESS=0x…</pre>
            <p className="muted">Testnet only. Never use a mainnet key. Signing happens in the visitor’s own injected wallet; this app holds no keys.</p>
          </div>
        </section>
      </main>

      <footer>
        <span>AI Dispute Court · GenLayer Studionet {IS_LIVE ? '· LIVE' : '· DEMO'}</span>
        <span>open_case → join_case → submit_evidence → rule → accept_ruling | appeal → rule_appeal → settle</span>
      </footer>
    </div>
  );
}

/* ================= case detail ================= */
interface DetailProps {
  c: CourtCase; nowSec: number; role: DemoRole | 'observer'; busy: string; isLive: boolean;
  statement: string; setStatement: (v: string) => void;
  evidenceUrls: string; setEvidenceUrls: (v: string) => void;
  appealGrounds: string; setAppealGrounds: (v: string) => void;
  onJoin: () => void; onDecline: () => void; onCancel: () => void; onNoShow: () => void;
  onEvidence: () => void; onLock: () => void; onRule: () => void; onAccept: () => void;
  onAppeal: () => void; onRuleAppeal: () => void; onSettle: () => void;
}

function CaseDetail(p: DetailProps) {
  const { c, nowSec, role } = p;
  const isParty = role === 'claimant' || role === 'respondent';
  const myEvidence = role === 'respondent' ? c.respondent_evidence : c.claimant_evidence;
  const bothLocked = c.claimant_evidence.locked && c.respondent_evidence.locked;
  const joinClosed = nowSec > c.join_deadline;
  const evidenceClosed = c.status === 'active' && nowSec > c.evidence_deadline;
  const appealClosed = nowSec > c.appeal_deadline;
  const isDefault = c.ruling_kind !== '' && c.ruling_kind !== 'jury';
  const bothAccepted = c.claimant_accepted && c.respondent_accepted;
  const myAccepted = role === 'claimant' ? c.claimant_accepted
    : role === 'respondent' ? c.respondent_accepted : false;
  const ruled = c.claimant_pct >= 0;
  const { pot, claimant: claimantShare, respondent: respondentShare } =
    splitPot(c.deposit, Math.max(0, c.claimant_pct));
  const bond = appealBondWei(c.deposit);
  const fullInMyFavour = (role === 'claimant' && c.claimant_pct === 100)
    || (role === 'respondent' && c.claimant_pct === 0);

  const canJoin = c.status === 'open' && role === 'respondent' && !joinClosed;
  const canDecline = c.status === 'open' && role === 'respondent';
  const canCancel = c.status === 'open' && role === 'claimant';
  const canNoShow = c.status === 'open' && joinClosed;
  const canFile = isParty && !myEvidence.locked && !evidenceClosed
    && ((role === 'claimant' && (c.status === 'open' || c.status === 'active'))
      || (role === 'respondent' && c.status === 'active'));
  const canLock = isParty && (c.status === 'open' || c.status === 'active')
    && hasEvidence(myEvidence) && !myEvidence.locked;
  const ruleReady = c.status === 'active' && (bothLocked || evidenceClosed);
  const canAccept = c.status === 'ruled' && isParty && !myAccepted;
  const canAppeal = c.status === 'ruled' && c.ruling_kind === 'jury' && !c.appealed
    && isParty && !myAccepted && !bothAccepted && !appealClosed && !fullInMyFavour;
  const canSettle = c.status === 'final_ruled'
    || (c.status === 'ruled' && (isDefault || bothAccepted || appealClosed));

  const steps = ['Opened', 'Joined', 'Evidence', 'Ruled', c.appealed ? 'Appealed' : 'Accept / appeal', 'Settled'];
  const stepIndex = c.status === 'open' ? 0 : c.status === 'active' ? 2
    : c.status === 'ruled' || c.status === 'appealed' || c.status === 'final_ruled' ? 4
    : c.status === 'settled' ? 5 : 0;

  return (
    <article className="detail">
      <div className="row-between">
        <h3>Case #{c.id} — {c.title || 'Untitled'}</h3>
        <span className={`pill st-${c.status}`}>{STATUS_LABEL[c.status] ?? c.status}</span>
      </div>
      <p className="muted small">
        You are acting as <strong>{role}</strong>{p.isLive ? ' (from connected wallet)' : ' (demo role switcher)'} ·
        opened {fmtDate(c.created_at)}{c.joined_at > 1 ? ` · joined ${fmtDate(c.joined_at)}` : ''}
        {c.settled_at > 1 ? ` · settled ${fmtDate(c.settled_at)}` : ''}
      </p>
      {c.summary && <p className="spec">{c.summary}</p>}
      {c.outcome && ['cancelled', 'defaulted'].includes(c.status) && (
        <p className="muted small">Outcome: <code>{c.outcome}</code>
          {c.ruling_kind && <> · <code>{c.ruling_kind}</code></>}</p>
      )}

      <ol className="stepper">
        {steps.map((s, i) => (
          <li key={s} className={i < stepIndex ? 'done' : i === stepIndex ? 'current' : ''}>
            <span className="dot">{i < stepIndex ? '✓' : i + 1}</span>{s}
          </li>
        ))}
      </ol>

      <div className="rep-grid">
        {([
          ['Claimant', c.claimant, c.claimant_evidence, c.claimant_accepted, c.claimant_amount],
          ['Respondent', c.respondent, c.respondent_evidence, c.respondent_accepted, c.respondent_amount],
        ] as const).map(([label, addr, ev, accepted, amount]) => (
          <div key={label} className="rep">
            <strong>{label}</strong>
            <code>{addr || '—'}</code>
            <span>Deposit: <strong>{fmtWei(c.deposit)} GEN</strong>
              {label === 'Respondent' && c.status === 'open' && ' (must match exactly to join)'}</span>
            <span>Evidence: {hasEvidence(ev)
              ? <span className="ok">filed v{ev.version}{ev.submitted_at > 1 ? ` ${fmtDate(ev.submitted_at)}` : ''}{ev.locked ? ' · locked 🔒' : ''}</span>
              : <span className="muted">not filed yet</span>}</span>
            {c.status === 'ruled' && <span>Ruling accepted: {accepted ? <span className="ok">yes — appeal waived</span> : 'not yet'}</span>}
            {c.status === 'settled' && <span>Pot share paid: <strong className="ok">{fmtWei(amount)} GEN</strong></span>}
            {label === 'Claimant' && ['cancelled', 'defaulted'].includes(c.status) && amount !== '0' && (
              <span>Deposit refunded: <strong className="ok">{fmtWei(amount)} GEN</strong></span>
            )}
          </div>
        ))}
      </div>
      <p className="pot-line">
        Pot: <strong>{fmtWei(pot)} GEN</strong>
        <span className="muted"> ({fmtWei(c.deposit)} GEN per side
          {c.status === 'open' ? '; respondent has not staked yet' : ''})</span>
      </p>

      {c.status === 'open' && (
        <div className="countdown-box">
          ⏳ Join deadline: <strong>{fmtDate(c.join_deadline)}</strong> — {countdown(c.join_deadline, nowSec)}.
          Evidence window is {fmtWindow(c.evidence_window_seconds)} and starts at join.
          {joinClosed && ' The respondent can no longer join; anyone can claim the no-show refund for the claimant.'}
        </div>
      )}
      {c.status === 'active' && (
        <div className="countdown-box">
          ⏳ Evidence deadline: <strong>{fmtDate(c.evidence_deadline)}</strong> — {countdown(c.evidence_deadline, nowSec)}.
          {bothLocked
            ? ' Both sides locked their evidence — anyone can rule early.'
            : evidenceClosed
              ? ' Filing is closed; anyone can rule on the pinned record (missing evidence = default judgement).'
              : ' Ruling unlocks when both sides lock evidence or the deadline passes.'}
        </div>
      )}
      {c.status === 'ruled' && c.ruling_kind === 'jury' && (
        <div className="countdown-box">
          ⏳ Appeal deadline: <strong>{fmtDate(c.appeal_deadline)}</strong> — {countdown(c.appeal_deadline, nowSec)}.
          {bothAccepted
            ? ' Both parties accepted — anyone can settle now.'
            : appealClosed
              ? ' Window closed — anyone can settle.'
              : ` Either party may accept, or appeal once with a bond of exactly ${fmtWei(bond)} GEN.`}
        </div>
      )}
      {c.status === 'ruled' && isDefault && (
        <div className="countdown-box">Default judgement — final immediately, no appeal. Anyone can settle.</div>
      )}

      <h4>Fixed weighted questions</h4>
      <ol className="question-list">
        {c.questions.map((q, i) => (
          <li key={i}>
            <span>{q.question} <span className="pill">weight {q.weight}</span></span>
            {c.answers[i] && <em>{ANSWER_LABEL[c.answers[i]] ?? c.answers[i]}</em>}
            {c.citations[i]?.quote && (
              <em>Citation ({c.citations[i].side} evidence #{c.citations[i].url_index + 1}): “{c.citations[i].quote}”</em>
            )}
          </li>
        ))}
        {c.questions.length === 0 && <li className="muted">No questions on the case record.</li>}
      </ol>

      <h4>Evidence on record (hash-pinned snapshots)</h4>
      {([
        ['Claimant', c.claimant_evidence], ['Respondent', c.respondent_evidence],
      ] as const).map(([label, ev]) => (
        <div key={label} className="evidence">
          <strong>{label} statement</strong>
          {hasEvidence(ev) ? (
            <>
              <p className="spec">{ev.statement || <span className="muted">(no statement text)</span>}</p>
              <ul>
                {ev.snapshots.map((snap) => (
                  <li key={snap.url}>
                    <a href={snap.url} target="_blank" rel="noreferrer">{snap.url}</a>
                    <span className={`pill kind-${snap.kind}`}>{snap.kind}</span>
                    {snap.ok
                      ? <span className="ok small"> pinned{snap.hash ? <> · sha256 <code>{snap.hash.slice(0, 12)}…</code></> : ''}</span>
                      : <span className="bad small"> fetch failed at filing</span>}
                    {snap.excerpt && (
                      <details className="snapshot-excerpt">
                        <summary>Pinned excerpt</summary>
                        <p className="muted small">{snap.excerpt}</p>
                      </details>
                    )}
                  </li>
                ))}
              </ul>
            </>
          ) : <p className="muted">Nothing filed yet{label === 'Respondent' && c.status === 'open' ? ' — the respondent files after joining' : ''}.</p>}
        </div>
      ))}

      {ruled && (
        <div className="verdict">
          <div className="score-ring" style={{ '--p': `${c.claimant_pct}%` } as React.CSSProperties}>
            <strong>{c.claimant_pct}%</strong><span>to claimant</span>
          </div>
          <div className="verdict-body">
            <div className="row-between">
              <strong>{c.status === 'final_ruled' || (c.status === 'settled' && c.appealed) ? 'Final ruling' : 'Ruling'}
                {' '}— {c.claimant_pct}/{100 - c.claimant_pct} split</strong>
              <span className="muted small">ruled {fmtDate(c.ruled_at)}</span>
            </div>
            <div className="split-bar" role="img"
              aria-label={`Claimant ${c.claimant_pct} percent, respondent ${100 - c.claimant_pct} percent`}>
              <i className="split-claimant" style={{ width: `${c.claimant_pct}%` }} />
              <i className="split-respondent" style={{ width: `${100 - c.claimant_pct}%` }} />
            </div>
            <div className="row-between small">
              <span>Claimant {c.claimant_pct}% · <strong>{fmtWei(claimantShare)} GEN</strong></span>
              <span>Respondent {100 - c.claimant_pct}% · <strong>{fmtWei(respondentShare)} GEN</strong></span>
            </div>
            <p className="muted small">
              {c.points_x2 >= 0 && <>Claimant points: {c.points_x2 / 2}/100 · </>}
              {c.outcome && <>outcome <code>{c.outcome}</code> · </>}
              {c.ruling_kind && <>kind <code>{c.ruling_kind}</code></>}
              {c.status === 'settled' ? ' · pot shares paid (bond disposed separately).' : ''}
            </p>
            {c.reason && <p className="reason">“{c.reason}”</p>}
          </div>
        </div>
      )}

      {c.appealed && (
        <div className="appeal-box">
          <strong>Appeal</strong> by <code>{shortAddr(c.appellant)}</code>
          {' '}· bond {fmtWei(c.appeal_bond)} GEN
          {c.pre_appeal_pct >= 0 && <> · pre-appeal split {c.pre_appeal_pct}/{100 - c.pre_appeal_pct}</>}
          {(c.status === 'final_ruled' || c.status === 'settled') && (
            <> · {c.appeal_succeeded
              ? <span className="ok">succeeded — bond refunded to appellant</span>
              : <span className="bad">did not move a full band — bond forfeited to counterparty</span>}</>
          )}
          {c.appeal_grounds && <p className="reason">“{c.appeal_grounds}”</p>}
          {c.status === 'appealed' && (
            <p className="muted small">Awaiting <code>rule_appeal</code> — the citation-verified recheck. That ruling is final.</p>
          )}
        </div>
      )}

      {/* ---- actions ---- */}
      {c.status === 'open' && (
        <div className="actions">
          <button data-action="join" className="primary" disabled={!canJoin || !!p.busy} onClick={p.onJoin}>
            {p.busy.startsWith('join_case') ? 'Joining…' : `Join case — match ${fmtWei(c.deposit)} GEN deposit`}
          </button>
          <button data-action="join" className="ghost" disabled={!canDecline || !!p.busy} onClick={p.onDecline}>
            {p.busy.startsWith('decline_case') ? 'Declining…' : 'Decline (respondent)'}
          </button>
          <button data-action="join" className="ghost" disabled={!canCancel || !!p.busy} onClick={p.onCancel}>
            {p.busy.startsWith('cancel_case') ? 'Cancelling…' : 'Cancel & reclaim (claimant)'}
          </button>
          <button data-action="join settle" className="ghost" disabled={!canNoShow || !!p.busy} onClick={p.onNoShow}>
            {p.busy.startsWith('claim_no_show') ? 'Claiming…' : 'Claim no-show refund (anyone)'}
          </button>
          <span className="muted small">
            {joinClosed
              ? 'Join deadline passed — claim_no_show refunds the claimant and records a respondent no-show.'
              : `Only the respondent (${shortAddr(c.respondent)}) can join or decline; only the claimant can cancel${p.isLive ? ' — connect that wallet' : ' — switch “Act as”'}.`}
          </span>
        </div>
      )}

      {(c.status === 'open' || c.status === 'active') && (
        <div className="inline-form">
          <strong>Submit evidence{isParty ? ` as ${role}` : ''}</strong>
          <textarea rows={4}
            placeholder={`Your statement (${LIMITS.statementMin}–${LIMITS.statementMax} chars): what happened, and how the evidence proves it, question by question…`}
            value={p.statement} onChange={(e) => p.setStatement(e.target.value)} disabled={!canFile} />
          <span className="muted small">{p.statement.trim().length}/{LIMITS.statementMax} chars</span>
          <textarea rows={3}
            placeholder={'Evidence URLs, one per line (1–5 unique public https links, at least one required)\nhttps://github.com/…'}
            value={p.evidenceUrls} onChange={(e) => p.setEvidenceUrls(e.target.value)} disabled={!canFile} />
          <div className="row-gap">
            <button data-action="evidence" className="primary" disabled={!canFile || !!p.busy} onClick={p.onEvidence}>
              {p.busy.startsWith('submit_evidence') ? 'Filing & pinning snapshots…' : hasEvidence(myEvidence) ? 'Replace evidence' : 'File evidence'}
            </button>
            <button data-action="evidence" className="ghost" disabled={!canLock || !!p.busy} onClick={p.onLock}>
              {p.busy.startsWith('lock_evidence') ? 'Locking…' : 'Lock my evidence (final)'}
            </button>
          </div>
          {!canFile && !canLock && <span className="muted small">
            {myEvidence.locked ? 'Your evidence is locked and final.'
              : evidenceClosed ? 'The evidence deadline has passed.'
              : !isParty ? 'Only the claimant or respondent can file evidence.'
              : 'The respondent must join before filing; the claimant may file while the case is open.'}
          </span>}
          {canFile && (
            <span className="muted small">
              Validators fetch each URL and pin a hash-verified snapshot — at least one URL must be
              fetchable, and re-filing replaces your previous filing (version bumps). Locking makes it
              final; both sides locking unlocks early ruling.
            </span>
          )}
        </div>
      )}

      {c.status === 'active' && (
        <div className="actions">
          <button data-action="rule" className="primary" disabled={!ruleReady || !!p.busy} onClick={p.onRule}>
            {p.busy.startsWith('rule(') ? 'Validators ruling…' : 'Rule on this case (anyone)'}
          </button>
          <span className="muted small">
            {ruleReady
              ? bothLocked
                ? 'Both sides locked evidence — ready for the exact-agreement jury.'
                : 'Evidence deadline passed — ready to rule; a side that filed nothing loses by default.'
              : `Waiting for both sides to lock evidence or the deadline to pass (${countdown(c.evidence_deadline, nowSec)}).`}
          </span>
        </div>
      )}

      {c.status === 'ruled' && (
        <div className="inline-form">
          <strong>Accept or appeal{isParty ? ` as ${role}` : ''}</strong>
          <div className="row-gap">
            <button data-action="settle appeal" className="ghost" disabled={!canAccept || !!p.busy} onClick={p.onAccept}>
              {p.busy.startsWith('accept_ruling') ? 'Accepting…' : myAccepted ? 'You accepted ✓' : 'Accept ruling (waive appeal)'}
            </button>
          </div>
          <textarea rows={3}
            placeholder={`Appeal grounds (${LIMITS.groundsMin}–${LIMITS.groundsMax} chars): what did the ruling get wrong? Point at the specific pinned evidence or question…`}
            value={p.appealGrounds} onChange={(e) => p.setAppealGrounds(e.target.value)} disabled={!canAppeal} />
          <span className="muted small">{p.appealGrounds.trim().length}/{LIMITS.groundsMax} chars</span>
          <button data-action="appeal" className="ghost" disabled={!canAppeal || !!p.busy} onClick={p.onAppeal}>
            {p.busy.startsWith('appeal(') ? 'Appealing…' : `Lodge appeal — bond exactly ${fmtWei(bond)} GEN (10% of deposit)`}
          </button>
          <span className="muted small">
            {isDefault
              ? 'Default judgements cannot be appealed — there is no evidence record to recheck.'
              : c.appealed ? 'This case has already been appealed; one appeal per case.'
              : appealClosed ? 'The 3-day appeal window has closed.'
              : !isParty ? 'Only a party to the case can accept or appeal.'
              : myAccepted ? 'You accepted the ruling, so your appeal right is waived.'
              : fullInMyFavour ? 'The ruling is already fully in your favour.'
              : 'The recheck requires verbatim citations from the pinned snapshots. Bond refunded only if the split moves a full band (≥20 points) in your favour; otherwise forfeited to the counterparty. No new evidence on appeal.'}
          </span>
        </div>
      )}

      {c.status === 'appealed' && (
        <div className="actions">
          <button data-action="appeal rule" className="primary" disabled={!!p.busy} onClick={p.onRuleAppeal}>
            {p.busy.startsWith('rule_appeal') ? 'Validators rechecking…' : 'Rule on appeal — citation-verified recheck (anyone)'}
          </button>
          <span className="muted small">Same pinned evidence and questions; every C/R answer must cite a verbatim quote. The result is final.</span>
        </div>
      )}

      {(c.status === 'ruled' || c.status === 'final_ruled') && (
        <div className="actions">
          <button data-action="settle" className="primary" disabled={!canSettle || !!p.busy} onClick={p.onSettle}>
            {p.busy.startsWith('settle') ? 'Settling…' : `Settle — split ${fmtWei(pot)} GEN pot (anyone)`}
          </button>
          <span className="muted small">
            {canSettle
              ? `Claimant ${fmtWei(claimantShare)} GEN, respondent ${fmtWei(respondentShare)} GEN${c.appealed ? `, bond ${c.appeal_succeeded ? 'refunded to appellant' : 'forfeited to counterparty'}` : ''}; reputation updates on-chain.`
              : `Settlement unlocks when both parties accept or the appeal window closes (${countdown(c.appeal_deadline, nowSec)}).`}
          </span>
        </div>
      )}

      {c.status === 'settled' && (
        <p className="ok pad-top">✓ Settled — claimant received {fmtWei(c.claimant_amount)} GEN,
          respondent {fmtWei(c.respondent_amount)} GEN from the pot
          {c.appealed && <>; appeal bond {fmtWei(c.appeal_bond)} GEN {c.appeal_succeeded ? 'refunded to the appellant' : 'forfeited to the counterparty'}</>}.</p>
      )}
      {c.status === 'cancelled' && (
        <p className="bad pad-top">Cancelled ({c.outcome || 'pre-join'}) — claimant refunded {fmtWei(c.claimant_amount)} GEN.</p>
      )}
      {c.status === 'defaulted' && (
        <p className="bad pad-top">Respondent no-show — claimant refunded {fmtWei(c.claimant_amount)} GEN; no-show recorded on the respondent’s reputation.</p>
      )}
    </article>
  );
}
