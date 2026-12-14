// Wallet plumbing, mirroring SkillProof's connect pattern:
// a built-in (burner) wallet whose key is generated in the browser and stored
// AES-GCM-encrypted in localStorage, plus any EVM browser wallet discovered
// over EIP-6963 (with legacy injected-provider fallbacks).
import { addressFromKey } from "./genlayer.js";

const BURNER_KEY = "dc.wallet.v1";
export const LAST_INJECTED_KEY = "dc.lastInjected";
const PBKDF2_ITERATIONS = 210000;

const b64 = (bytes) => {
  const t = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let n = "";
  for (let i = 0; i < t.byteLength; i++) n += String.fromCharCode(t[i]);
  return btoa(n);
};
const unb64 = (s) => {
  const t = atob(s);
  const n = new Uint8Array(t.length);
  for (let i = 0; i < t.length; i++) n[i] = t.charCodeAt(i);
  return n;
};

async function deriveKey(password, salt) {
  const base = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: PBKDF2_ITERATIONS, hash: "SHA-256" },
    base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export function normalizePrivateKey(input) {
  let k = String(input || "").trim();
  if (/^[0-9a-fA-F]{64}$/.test(k)) k = "0x" + k;
  if (!/^0x[0-9a-fA-F]{64}$/.test(k)) {
    throw new Error("That doesn't look like a private key (0x followed by 64 hex characters).");
  }
  return k;
}

// Encrypt and store the key on this device; returns its address.
export async function saveBurner(privateKey, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt);
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv }, key, new TextEncoder().encode(privateKey));
  const record = {
    address: addressFromKey(privateKey),
    salt: b64(salt), iv: b64(iv), ciphertext: b64(ciphertext),
    createdAt: new Date().toISOString(),
  };
  localStorage.setItem(BURNER_KEY, JSON.stringify(record));
  return record.address;
}

export function burnerMeta() {
  try {
    const raw = localStorage.getItem(BURNER_KEY);
    if (!raw) return null;
    const t = JSON.parse(raw);
    return t?.address ? { address: t.address, createdAt: t.createdAt } : null;
  } catch { return null; }
}
export const hasBurner = () => {
  try { return localStorage.getItem(BURNER_KEY) !== null; } catch { return false; }
};

export async function unlockBurner(password) {
  const raw = localStorage.getItem(BURNER_KEY);
  if (!raw) throw new Error("No wallet found on this device.");
  const t = JSON.parse(raw);
  const key = await deriveKey(password, unb64(t.salt));
  try {
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: unb64(t.iv) }, key, unb64(t.ciphertext));
    return new TextDecoder().decode(plain);
  } catch { throw new Error("Wrong password."); }
}

export function forgetBurner() {
  try { localStorage.removeItem(BURNER_KEY); } catch { /* storage unavailable */ }
}

// --- Browser wallets ------------------------------------------------------

export function providerName(p) {
  if (!p) return "Browser wallet";
  if (p.isRabby) return "Rabby";
  if (p.isBraveWallet) return "Brave Wallet";
  if (p.isCoinbaseWallet) return "Coinbase Wallet";
  if (p.isTrust || p.isTrustWallet) return "Trust Wallet";
  if (p.isOkxWallet || p.isOKExWallet) return "OKX Wallet";
  if (p.isPhantom) return "Phantom";
  if (p.isMetaMask) return "MetaMask";
  return "Browser wallet";
}

// EIP-6963 discovery, then legacy injected providers some wallets still use.
export function discoverWallets(timeoutMs = 300) {
  return new Promise((resolve) => {
    if (typeof window === "undefined") return resolve([]);
    const found = new Map();
    const onAnnounce = (event) => {
      const d = event.detail;
      if (!d?.info || !d.provider) return;
      found.set(d.info.rdns || d.info.uuid, {
        id: d.info.rdns || d.info.uuid, name: d.info.name, icon: d.info.icon, provider: d.provider,
      });
    };
    window.addEventListener("eip6963:announceProvider", onAnnounce);
    window.dispatchEvent(new Event("eip6963:requestProvider"));
    setTimeout(() => {
      window.removeEventListener("eip6963:announceProvider", onAnnounce);
      const seen = (p) => [...found.values()].some((w) => w.provider === p);
      const add = (id, name, provider) => {
        if (provider && typeof provider.request === "function" && !seen(provider)) {
          found.set(id, { id, name, provider });
        }
      };
      const eth = window.ethereum;
      (eth?.providers?.length ? eth.providers : eth ? [eth] : [])
        .forEach((p, i) => add(`legacy-${i}`, providerName(p), p));
      add("vendor-phantom", "Phantom", window.phantom?.ethereum);
      add("vendor-okx", "OKX Wallet", window.okxwallet);
      add("vendor-trust", "Trust Wallet", window.trustwallet);
      add("vendor-coinbase", "Coinbase Wallet", window.coinbaseWalletExtension);
      add("vendor-binance", "Binance Wallet", window.BinanceChain);
      resolve([...found.values()]);
    }, timeoutMs);
  });
}

// On a phone with no injected wallet, reopen this page inside the wallet app.
export function walletDeepLinks() {
  if (typeof window === "undefined") return [];
  const url = window.location.href;
  const bare = url.replace(/^https?:\/\//, "");
  const encoded = encodeURIComponent(url);
  return [
    { name: "MetaMask", href: `https://metamask.app.link/dapp/${bare}` },
    { name: "Coinbase Wallet", href: `https://go.cb-w.com/dapp?cb_url=${encoded}` },
    { name: "Trust Wallet", href: `https://link.trustwallet.com/open_url?coin_id=60&url=${encoded}` },
  ];
}
