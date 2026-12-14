import { createAccount, createClient, generatePrivateKey } from "genlayer-js";
import { studionet, localnet, testnetAsimov } from "genlayer-js/chains";
import { TransactionStatus } from "genlayer-js/types";

export const ADDRESS = import.meta.env.VITE_CONTRACT_ADDRESS || "";
const NET = import.meta.env.VITE_GENLAYER_NETWORK || "studionet";
export const NETWORK = NET;
const baseChain = { studionet, localnet, testnetAsimov }[NET] || studionet;
// Studionet JSON-RPC (same endpoint SkillProof uses). Browsers on some
// networks/ad-blockers cannot reach studio.genlayer.com directly
// ("An unknown RPC error occurred" / "Failed to fetch"), so the app talks
// to a same-origin Vercel proxy (/api/rpc) first and falls back to the
// direct endpoint. The proxy forwards to DIRECT_RPC server-side.
export const DIRECT_RPC = baseChain.rpcUrls.default.http[0];
export const PROXY_RPC =
  typeof window !== "undefined" && NET === "studionet"
    ? window.location.origin + "/api/rpc"
    : DIRECT_RPC;
// Clone the chain per client: genlayer-js mutates chain.rpcUrls when an
// endpoint is set, and the imported chain object must stay pristine.
const chainFor = (endpoint) => ({
  ...baseChain,
  rpcUrls: { default: { http: [endpoint] } },
});
const chain = chainFor(PROXY_RPC);
const makeClient = (opts = {}) =>
  createClient({ chain: chainFor(PROXY_RPC), ...opts });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Run fn against the proxy client, retrying, then the direct endpoint.
async function withFallback(fn) {
  let lastErr;
  for (const endpoint of [PROXY_RPC, DIRECT_RPC]) {
    if (endpoint === DIRECT_RPC && PROXY_RPC === DIRECT_RPC) break;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await fn(createClient({ chain: chainFor(endpoint) }));
      } catch (e) {
        lastErr = e;
        await sleep(600 * (attempt + 1));
      }
    }
  }
  throw lastErr;
}
export const CHAIN_ID = chain.id;
export const STUDIONET_CHAIN_ID = studionet.id; // 61999
const GEN = 10n ** 18n;

// Money is always BigInt wei, never floats.
export function toWei(text) {
  const t = String(text).trim();
  if (!/^\d+(\.\d{1,18})?$/.test(t)) throw new Error("Enter a GEN amount with up to 18 decimals");
  const [a, b = ""] = t.split(".");
  return BigInt(a) * GEN + BigInt(b.padEnd(18, "0"));
}
export function fromWei(w) {
  const v = BigInt(w || 0);
  const neg = v < 0n;
  const a = neg ? -v : v;
  const f = (a % GEN).toString().padStart(18, "0").replace(/0+$/, "").slice(0, 6);
  return (neg ? "-" : "") + (a / GEN).toString() + (f ? "." + f : "");
}
// genlayer-js decodes dicts as Map and ints as bigint; normalise for React.
export const plain = (x) =>
  x instanceof Map ? Object.fromEntries([...x].map(([k, v]) => [k, plain(v)]))
  : Array.isArray(x) ? x.map(plain)
  : typeof x === "bigint" ? x.toString() : x;

// Views return dict/list; accept a JSON string defensively too.
const maybeJson = (x) => {
  if (typeof x !== "string") return x;
  try { return JSON.parse(x); } catch { return x; }
};

export const read = async (functionName, args = []) =>
  plain(maybeJson(await withFallback((c) => c.readContract({ address: ADDRESS, functionName, args }))));

// Balance via the same proxy/direct fallback as reads, so a browser wallet
// sitting on another network can never skew the number.
export async function getBalanceWei(address) {
  if (!address) return null;
  return withFallback((c) => c.getBalance({ address }));
}

// Appeal bond: exactly max(1, deposit * 10%) base units, as the contract computes it.
export const appealBond = (deposit) => {
  const bond = (BigInt(deposit || 0) * 1000n) / 10000n;
  return bond > 0n ? bond : 1n;
};

// --- Wallet clients -------------------------------------------------------
// Built-in wallet: a local genlayer-js account from the private key, so
// writes are signed in the browser and sent to the chain endpoint.
export { generatePrivateKey };
export const addressFromKey = (privateKey) => createAccount(privateKey).address;
export const clientForBurner = (privateKey) =>
  makeClient({ account: createAccount(privateKey) });
// Browser wallet: account is the address and eth_* signing requests go to
// that wallet's own EIP-1193 provider (not just window.ethereum).
export const clientForInjected = (provider, account) =>
  makeClient({ account, provider });

export async function chainIdOf(provider) {
  try {
    const t = await provider.request({ method: "eth_chainId" });
    const n = typeof t === "number" ? t : parseInt(String(t), String(t).startsWith("0x") ? 16 : 10);
    return Number.isFinite(n) ? n : null;
  } catch { return null; }
}

const isRejection = (e) => {
  const code = e?.code ?? e?.data?.originalError?.code;
  return code === 4001 || (code === -32000 && /reject|denied|cancel/i.test(e?.message || ""))
    || /user (rejected|denied|cancel)/i.test(e?.message || "");
};

// Switch the browser wallet to GenLayer Studionet (chain 61999), adding the
// chain first if the wallet does not know it yet.
export async function ensureStudionet(provider) {
  if (!provider || NET !== "studionet") return;
  if ((await chainIdOf(provider)) === STUDIONET_CHAIN_ID) return;
  const chainId = "0x" + STUDIONET_CHAIN_ID.toString(16);
  const switchChain = () => provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId }] });
  try {
    await switchChain();
  } catch (e) {
    if (isRejection(e)) throw new Error("Switch your wallet to GenLayer Studionet to continue.");
    try {
      await provider.request({
        method: "wallet_addEthereumChain",
        params: [{
          chainId,
          chainName: "GenLayer Studionet",
          nativeCurrency: chain.nativeCurrency,
          rpcUrls: [DIRECT_RPC],
          blockExplorerUrls: [chain.blockExplorers.default.url],
        }],
      });
    } catch (addErr) {
      throw isRejection(addErr)
        ? new Error("Add and switch to GenLayer Studionet in your wallet to continue.")
        : new Error(addErr?.message || "Your wallet couldn't add the network.");
    }
  }
  if ((await chainIdOf(provider)) !== STUDIONET_CHAIN_ID) {
    try { await switchChain(); } catch (e) {
      throw isRejection(e)
        ? new Error("Switch your wallet to GenLayer Studionet to continue.")
        : new Error("Your wallet is still on a different network. Switch it to GenLayer Studionet.");
    }
  }
}

export async function write(client, functionName, args = [], value = 0n) {
  // Studionet requires explicit transaction fees: a write without them
  // reverts ("fees are required on this chain"). Estimate with a message-fee
  // budget so payout/refund transfers inside settle/cancel can settle.
  let est;
  try {
    est = await client.estimateTransactionFees({
      leaderTimeunitsAllocation: 600n,
      validatorTimeunitsAllocation: 600n,
      totalMessageFees: 10n ** 18n,
    });
  } catch {
    est = await client.estimateTransactionFees({
      leaderTimeunitsAllocation: 600n,
      validatorTimeunitsAllocation: 1200n,
      totalMessageFees: 10n ** 18n,
    });
  }
  const hash = await client.writeContract({
    address: ADDRESS, functionName, args, value,
    fees: { distribution: est.distribution, feeValue: est.feeValue },
  });
  const receipt = await client.waitForTransactionReceipt({
    hash, status: TransactionStatus.ACCEPTED, retries: 80, interval: 3000,
  });
  if (receipt?.txExecutionResultName && receipt.txExecutionResultName !== "FINISHED_WITH_RETURN") {
    throw new Error(functionName + " failed on-chain: " + receipt.txExecutionResultName);
  }
  return hash;
}

export const short = (a) => (a ? a.slice(0, 6) + "…" + a.slice(-4) : "");
export const ZERO = "0x" + "0".repeat(40);

export const errText = (e) => String(e?.shortMessage || e?.message || e).slice(0, 240);
