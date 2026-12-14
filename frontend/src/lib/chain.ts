import { createClient } from 'genlayer-js';
import { studionet } from 'genlayer-js/chains';
import { TransactionStatus } from 'genlayer-js/types';
import type {
  Citation, CourtCase, EvidenceSnapshot, OpenCaseInput, PartyEvidence, TxStage, WeightedQuestion,
} from './types';

/**
 * Live wiring to contract/dispute_court.py on GenLayer Studionet via
 * genlayer-js. Active only when VITE_CONTRACT_ADDRESS is a valid address;
 * otherwise the app runs in clearly-labelled demo mode and this module
 * performs no chain calls (and never invents a hash).
 *
 * Signatures reconciled against the contract source (see lib/types.ts):
 *   open_case(respondent, title, summary, questions_json,
 *             join_window_seconds, evidence_window_seconds) payable
 *   join_case(case_id) payable (value = deposit exactly)
 *   decline_case / cancel_case / claim_no_show(case_id)
 *   submit_evidence(case_id, statement, evidence_urls_json)  // 1–5 https URLs
 *   lock_evidence(case_id)
 *   rule(case_id) · accept_ruling(case_id)
 *   appeal(case_id, grounds) payable (value = bond exactly, 10% of deposit)
 *   rule_appeal(case_id) · settle(case_id)
 *   get_case(case_id) -> JSON record · get_platform_stats() -> JSON
 */
export const CONTRACT_ADDRESS = (import.meta.env.VITE_CONTRACT_ADDRESS ?? '').trim();
export const IS_LIVE = /^0x[0-9a-fA-F]{40}$/.test(CONTRACT_ADDRESS);
const RPC_URL = (import.meta.env.VITE_GENLAYER_RPC_URL ?? '').trim();
type Addr = `0x${string}`;
const address = CONTRACT_ADDRESS as Addr;

function readClient() {
  return createClient({ chain: studionet, ...(RPC_URL ? { endpoint: RPC_URL } : {}) });
}
function writeClient(account: string) {
  return createClient({
    chain: studionet, account: account as Addr,
    provider: window.ethereum as never,
    ...(RPC_URL ? { endpoint: RPC_URL } : {}),
  });
}

export const STUDIONET_CHAIN_ID = 61999;
export interface WalletState { address: string; chainId: number; network: string; onStudionet: boolean }
const eth = () => {
  if (!window.ethereum) throw new Error('No browser wallet found. Install MetaMask (or another injected EVM wallet), then connect to sign Studionet transactions.');
  return window.ethereum;
};
export async function ensureStudionet(): Promise<void> {
  const provider = eth();
  const hexId = `0x${STUDIONET_CHAIN_ID.toString(16)}`;
  try {
    await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: hexId }] });
  } catch (e) {
    if ((e as { code?: number })?.code === 4902) {
      await provider.request({ method: 'wallet_addEthereumChain', params: [{
        chainId: hexId, chainName: 'GenLayer Studionet',
        nativeCurrency: { name: 'GEN Token', symbol: 'GEN', decimals: 18 },
        rpcUrls: ['https://studio.genlayer.com/api'],
        blockExplorerUrls: ['https://explorer-studio.genlayer.com'],
      }] });
    } else throw e;
  }
}
export async function getWalletState(): Promise<WalletState | null> {
  if (!window.ethereum) return null;
  const accounts = (await window.ethereum.request({ method: 'eth_accounts' })) as string[];
  if (!accounts?.length) return null;
  const chainHex = (await window.ethereum.request({ method: 'eth_chainId' })) as string;
  const chainId = parseInt(chainHex, 16);
  return { address: accounts[0], chainId, onStudionet: chainId === STUDIONET_CHAIN_ID,
    network: chainId === STUDIONET_CHAIN_ID ? 'GenLayer Studionet' : `Chain ${chainId}` };
}
export async function connectWallet(): Promise<string> {
  const provider = eth();
  const accounts = (await provider.request({ method: 'eth_requestAccounts' })) as string[];
  if (!accounts?.length) throw new Error('Wallet returned no account.');
  await ensureStudionet();
  try { await writeClient(accounts[0]).connect('studionet'); } catch { /* SDK errors clearly at write time if chain is wrong */ }
  return accounts[0];
}
export async function disconnectWallet(): Promise<void> {
  try { await window.ethereum?.request({ method: 'wallet_revokePermissions', params: [{ eth_accounts: {} }] }); }
  catch { /* some wallets do not support revoke; local disconnect still applies */ }
}
export function onWalletChange(cb: () => void): () => void {
  const provider = window.ethereum as unknown as { on?: (e: string, f: () => void) => void; removeListener?: (e: string, f: () => void) => void } | undefined;
  provider?.on?.('accountsChanged', cb); provider?.on?.('chainChanged', cb);
  return () => { provider?.removeListener?.('accountsChanged', cb); provider?.removeListener?.('chainChanged', cb); };
}

/* ---------------- amounts: GEN (UI) <-> base units (contract) -------- */
export function parseGen(amount: string): bigint {
  const s = amount.trim();
  if (!/^\d+(\.\d+)?$/.test(s)) throw new Error(`Invalid GEN amount: "${s}"`);
  const [whole, frac = ''] = s.split('.');
  if (frac.length > 18) throw new Error('GEN amount has more than 18 decimal places.');
  return BigInt(whole) * 10n ** 18n + BigInt((frac + '0'.repeat(18)).slice(0, 18));
}
export function weiToGen(wei: string | bigint): number {
  const v = typeof wei === 'bigint' ? wei : BigInt(wei || '0');
  return Number(v / 10n ** 12n) / 1e6; // micro-GEN precision, float-safe display
}
export function fmtWei(wei: string | bigint): string {
  return weiToGen(wei).toLocaleString(undefined, { maximumFractionDigits: 6 });
}
export const fmtGen = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 6 });
export const shortAddr = (a: string) => (a && a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a || '—');
export const isAddress = (a: string) => /^0x[0-9a-fA-F]{40}$/.test(a.trim());
export const sameAddr = (a: string, b: string) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

/** Contract _appeal_bond: 10% of the deposit, at least 1 base unit. Exact. */
export function appealBondWei(depositWei: string | bigint): bigint {
  const bond = (BigInt(depositWei) * 1000n) / 10000n;
  return bond > 0n ? bond : 1n;
}
/** Contract _split_pot: pot = 2*deposit, dust to the respondent. */
export function splitPot(depositWei: string | bigint, claimantPct: number) {
  const pot = BigInt(depositWei) * 2n;
  const claimant = (pot * BigInt(Math.max(0, claimantPct))) / 100n;
  return { pot, claimant, respondent: pot - claimant };
}
/** Contract _split_for_points_x2: snap doubled points to 100/70/50/30/0. */
export function splitForPointsX2(pointsX2: number): number {
  if (pointsX2 >= 170) return 100;
  if (pointsX2 >= 120) return 70;
  if (pointsX2 >= 80) return 50;
  if (pointsX2 >= 30) return 30;
  return 0;
}

/* ---------------- get_case JSON -> CourtCase (exact record shape) ---- */
type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec => (v && typeof v === 'object' ? (v as Rec) : {});
const str = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v));
const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : 0;
};
const bool = (v: unknown): boolean => v === true || v === 'true' || v === 1;
/** Amounts in the record are base-unit decimal strings; keep them exact. */
const amountWei = (v: unknown): string =>
  typeof v === 'string' && /^\d+$/.test(v.trim()) ? v.trim()
    : typeof v === 'bigint' ? v.toString()
    : typeof v === 'number' && Number.isFinite(v) ? BigInt(Math.round(v)).toString()
    : '0';

function parseQuestions(v: unknown): WeightedQuestion[] {
  if (!Array.isArray(v)) return [];
  return v.map((item) => {
    const q = rec(item);
    return { question: str(q.question), weight: num(q.weight) };
  }).filter((q) => q.question);
}
function parseEvidence(v: unknown): PartyEvidence {
  const e = rec(v);
  const snapshots: EvidenceSnapshot[] = (Array.isArray(e.snapshots) ? e.snapshots : []).map((item) => {
    const s = rec(item);
    return {
      url: str(s.url), kind: str(s.kind) || 'general', ok: bool(s.ok),
      hash: str(s.hash), excerpt: str(s.excerpt),
    };
  });
  return {
    statement: str(e.statement), snapshots,
    version: num(e.version), submitted_at: num(e.submitted_at), locked: bool(e.locked),
  };
}
function parseCitations(v: unknown): Citation[] {
  if (!Array.isArray(v)) return [];
  return v.map((item) => {
    const c = rec(item);
    return { side: str(c.side), url_index: num(c.url_index), quote: str(c.quote) };
  });
}

export function normaliseCase(rawInput: unknown, fallbackId: number): CourtCase {
  const raw = typeof rawInput === 'string' ? (JSON.parse(rawInput) as unknown) : rawInput;
  const r = rec(raw);
  const evidence = rec(r.evidence);
  return {
    id: num(r.id) || fallbackId,
    claimant: str(r.claimant),
    respondent: str(r.respondent),
    title: str(r.title),
    summary: str(r.summary),
    questions: parseQuestions(r.questions),
    deposit: amountWei(r.deposit),
    status: str(r.status) || 'open',
    created_at: num(r.created_at),
    join_deadline: num(r.join_deadline),
    evidence_window_seconds: num(r.evidence_window_seconds),
    joined_at: num(r.joined_at),
    evidence_deadline: num(r.evidence_deadline),
    claimant_evidence: parseEvidence(evidence.claimant),
    respondent_evidence: parseEvidence(evidence.respondent),
    answers: Array.isArray(r.answers) ? r.answers.map(str) : [],
    points_x2: r.points_x2 === undefined ? -1 : num(r.points_x2),
    claimant_pct: r.claimant_pct === undefined ? -1 : num(r.claimant_pct),
    outcome: str(r.outcome),
    ruling_kind: str(r.ruling_kind),
    reason: str(r.reason),
    citations: parseCitations(r.citations),
    ruled_at: num(r.ruled_at),
    appeal_deadline: num(r.appeal_deadline),
    claimant_accepted: bool(r.claimant_accepted),
    respondent_accepted: bool(r.respondent_accepted),
    appealed: bool(r.appealed),
    appellant: str(r.appellant),
    appeal_grounds: str(r.appeal_grounds),
    appeal_bond: amountWei(r.appeal_bond),
    pre_appeal_pct: r.pre_appeal_pct === undefined ? -1 : num(r.pre_appeal_pct),
    appeal_succeeded: bool(r.appeal_succeeded),
    claimant_amount: amountWei(r.claimant_amount),
    respondent_amount: amountWei(r.respondent_amount),
    settled_at: num(r.settled_at),
  };
}

/* ---------------- live reads ----------------------------------------- */
async function readCase(id: number): Promise<CourtCase> {
  const raw = await readClient().readContract({ address, functionName: 'get_case', args: [id] });
  return normaliseCase(raw, id);
}
export const fetchCase = readCase;
export async function fetchReputation(party: string): Promise<Record<string, any>> {
  const raw = await readClient().readContract({ address, functionName: 'get_reputation', args: [party] });
  return (typeof raw === 'string' ? JSON.parse(raw) : raw) as Record<string, any>;
}
export async function fetchPlatformStats(): Promise<Record<string, any>> {
  const raw = await readClient().readContract({ address, functionName: 'get_platform_stats', args: [] });
  return (typeof raw === 'string' ? JSON.parse(raw) : raw) as Record<string, any>;
}

/**
 * Case IDs are sequential from 1 and get_platform_stats() exposes
 * next_case_id, so enumeration reads stats first and then get_case for
 * 1 .. next_case_id-1 (capped). If the stats view is unavailable, fall back
 * to probing until the contract rejects an ID. "Load by ID" in the UI
 * always fetches a specific case directly.
 */
export async function fetchLiveCases(maxCases = 50): Promise<CourtCase[]> {
  let count: number | null = null;
  try {
    const raw = await readClient().readContract({ address, functionName: 'get_platform_stats', args: [] });
    const stats = rec(typeof raw === 'string' ? (JSON.parse(raw) as unknown) : raw);
    const next = num(stats.next_case_id);
    if (next >= 1) count = Math.min(next - 1, maxCases);
  } catch { /* fall through to probing */ }
  const cases: CourtCase[] = [];
  if (count !== null) {
    for (let id = 1; id <= count; id++) cases.push(await readCase(id));
    return cases;
  }
  for (let id = 1; id <= maxCases; id++) {
    try {
      cases.push(await readCase(id));
    } catch {
      break;
    }
  }
  return cases;
}

/* ---------------- writes: full tx lifecycle -------------------------- */
export type TxProgress = (stage: TxStage, hash?: string, detail?: string) => void;

async function write(
  account: string, functionName: string,
  args: (string | number | bigint)[], valueWei: bigint, onProgress: TxProgress,
): Promise<string> {
  const client = writeClient(account);
  onProgress('signing');
  const hash = (await client.writeContract({ address, functionName, args, value: valueWei })) as string;
  onProgress('submitted', hash);
  await client.waitForTransactionReceipt({
    hash: hash as `0x${string}` & { length: 66 }, status: TransactionStatus.ACCEPTED, retries: 90, interval: 4000,
  });
  onProgress('accepted', hash);
  try {
    await client.waitForTransactionReceipt({
      hash: hash as `0x${string}` & { length: 66 }, status: TransactionStatus.FINALIZED, retries: 45, interval: 4000,
    });
    onProgress('finalized', hash);
  } catch {
    onProgress('accepted', hash, 'Accepted by validators; finalization still pending. Displayed state is refreshed from chain.');
  }
  return hash;
}

export const chain = {
  /** Payable: value is the claimant deposit. Windows are durations in
   *  seconds (600–2,592,000); the evidence deadline is set at join time. */
  openCase: (account: string, input: OpenCaseInput, p: TxProgress) =>
    write(account, 'open_case', [
      input.respondent.trim(),
      input.title.trim(),
      input.summary.trim(),
      JSON.stringify(input.questions.map((q) => ({ question: q.question.trim(), weight: q.weight }))),
      input.join_window_seconds,
      input.evidence_window_seconds,
    ], parseGen(input.deposit_gen), p),
  /** Payable: value must match the case deposit exactly (from the record). */
  joinCase: (account: string, courtCase: CourtCase, p: TxProgress) =>
    write(account, 'join_case', [courtCase.id], BigInt(courtCase.deposit), p),
  declineCase: (account: string, caseId: number, p: TxProgress) =>
    write(account, 'decline_case', [caseId], 0n, p),
  cancelCase: (account: string, caseId: number, p: TxProgress) =>
    write(account, 'cancel_case', [caseId], 0n, p),
  claimNoShow: (account: string, caseId: number, p: TxProgress) =>
    write(account, 'claim_no_show', [caseId], 0n, p),
  /** Statement 20–3000 chars; 1–5 unique public https URLs, hash-pinned. */
  submitEvidence: (account: string, caseId: number, statement: string, urls: string[], p: TxProgress) =>
    write(account, 'submit_evidence', [caseId, statement, JSON.stringify(urls)], 0n, p),
  lockEvidence: (account: string, caseId: number, p: TxProgress) =>
    write(account, 'lock_evidence', [caseId], 0n, p),
  rule: (account: string, caseId: number, p: TxProgress) =>
    write(account, 'rule', [caseId], 0n, p),
  acceptRuling: (account: string, caseId: number, p: TxProgress) =>
    write(account, 'accept_ruling', [caseId], 0n, p),
  /** Payable: value is exactly the 10%-of-deposit bond the contract demands. */
  appeal: (account: string, courtCase: CourtCase, grounds: string, p: TxProgress) =>
    write(account, 'appeal', [courtCase.id, grounds], appealBondWei(courtCase.deposit), p),
  ruleAppeal: (account: string, caseId: number, p: TxProgress) =>
    write(account, 'rule_appeal', [caseId], 0n, p),
  settle: (account: string, caseId: number, p: TxProgress) =>
    write(account, 'settle', [caseId], 0n, p),
};
