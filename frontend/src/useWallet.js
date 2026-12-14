import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CHAIN_ID, addressFromKey, chainIdOf, clientForBurner, clientForInjected,
  ensureStudionet, generatePrivateKey, getBalanceWei,
} from "./genlayer.js";
import {
  LAST_INJECTED_KEY, burnerMeta, discoverWallets, forgetBurner as forgetStoredBurner,
  hasBurner, normalizePrivateKey, saveBurner, unlockBurner,
} from "./wallet.js";

// Wallet state machine (SkillProof pattern):
//   none -> burner-unlocked (create/import) -> burner-locked (lock/reload)
//   none -> injected (browser wallet) -> none or burner-locked (disconnect)
export default function useWallet() {
  const [mode, setMode] = useState("none");
  const [address, setAddress] = useState(null);
  const [lockedAddress, setLockedAddress] = useState(null);
  const [privateKey, setPrivateKey] = useState(null); // burner only, memory only
  const [balanceWei, setBalanceWei] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [injectedWallets, setInjectedWallets] = useState([]);
  const [provider, setProvider] = useState(null);
  const [walletName, setWalletName] = useState(null);
  const [walletChainId, setWalletChainId] = useState(null);
  const [networkError, setNetworkError] = useState(null);
  const autoTried = useRef(false);

  const refreshInjectedWallets = useCallback(async () => {
    const list = await discoverWallets();
    setInjectedWallets(list);
    return list;
  }, []);
  const idleMode = useCallback(() => (hasBurner() ? "burner-locked" : "none"), []);

  // Restore a locked built-in wallet from this device.
  useEffect(() => {
    if (hasBurner()) {
      setMode((m) => (m === "none" ? "burner-locked" : m));
      const meta = burnerMeta();
      if (meta) setLockedAddress(meta.address);
    }
  }, []);

  // Auto-reconnect the last browser wallet, if it still exposes an account.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const list = await refreshInjectedWallets();
      if (cancelled || autoTried.current) return;
      autoTried.current = true;
      let last = null;
      try { last = localStorage.getItem(LAST_INJECTED_KEY); } catch { /* ignore */ }
      const found = last ? list.find((w) => w.id === last) : undefined;
      if (!found) return;
      try {
        const accounts = await found.provider.request({ method: "eth_accounts" });
        if (cancelled || !accounts?.[0]) return;
        setAddress(accounts[0]);
        setPrivateKey(null);
        setProvider(found.provider);
        setWalletName(found.name);
        setWalletChainId(await chainIdOf(found.provider));
        setMode("injected");
      } catch { /* wallet locked or gone; stay disconnected */ }
    })();
    return () => { cancelled = true; };
  }, [refreshInjectedWallets]);

  // Follow account / network changes in the browser wallet.
  useEffect(() => {
    if (mode !== "injected" || !provider?.on) return;
    const onAccounts = (accounts) => {
      const next = accounts?.[0];
      if (next) setAddress(next);
      else {
        setAddress(null); setBalanceWei(null); setProvider(null);
        setWalletName(null); setWalletChainId(null); setMode(idleMode());
      }
    };
    const onChain = (hex) => {
      const n = typeof hex === "number" ? hex : parseInt(String(hex), String(hex).startsWith("0x") ? 16 : 10);
      const id = Number.isFinite(n) ? n : null;
      setWalletChainId(id);
      if (id === CHAIN_ID) setNetworkError(null);
    };
    provider.on("accountsChanged", onAccounts);
    provider.on("chainChanged", onChain);
    return () => {
      provider.removeListener?.("accountsChanged", onAccounts);
      provider.removeListener?.("chainChanged", onChain);
    };
  }, [mode, provider, idleMode]);

  const refreshBalance = useCallback(async () => {
    if (!address) { setBalanceWei(null); return; }
    try { setBalanceWei(await getBalanceWei(address)); } catch { /* keep last */ }
  }, [address]);
  useEffect(() => {
    refreshBalance();
    const t = setInterval(refreshBalance, 15000);
    return () => clearInterval(t);
  }, [refreshBalance]);

  const adoptBurner = (key, addr) => {
    setPrivateKey(key);
    setAddress(addr);
    setLockedAddress(addr);
    setProvider(null);
    setWalletName(null);
    setWalletChainId(null);
    setNetworkError(null);
    setMode("burner-unlocked");
  };

  const createBurner = useCallback(async (password) => {
    setBusy(true); setError(null);
    try {
      if (password.length < 6) throw new Error("Choose a password with at least 6 characters.");
      const key = generatePrivateKey();
      const addr = await saveBurner(key, password);
      adoptBurner(key, addr);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create a wallet.");
      throw e;
    } finally { setBusy(false); }
  }, []);

  const importBurner = useCallback(async (keyInput, password) => {
    setBusy(true); setError(null);
    try {
      if (password.length < 6) throw new Error("Choose a password with at least 6 characters.");
      const key = normalizePrivateKey(keyInput);
      const addr = await saveBurner(key, password);
      adoptBurner(key, addr);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not import that key.");
      throw e;
    } finally { setBusy(false); }
  }, []);

  const unlock = useCallback(async (password) => {
    setBusy(true); setError(null);
    try {
      const key = await unlockBurner(password);
      adoptBurner(key, addressFromKey(key));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not unlock the wallet.");
      throw e;
    } finally { setBusy(false); }
  }, []);

  const lock = useCallback(() => {
    setPrivateKey(null);
    setAddress(null);
    setBalanceWei(null);
    setMode("burner-locked");
  }, []);

  const forgetBurner = useCallback(() => {
    forgetStoredBurner();
    setPrivateKey(null);
    setAddress(null);
    setLockedAddress(null);
    setBalanceWei(null);
    setMode("none");
  }, []);

  const connectInjected = useCallback(async (id) => {
    setBusy(true); setError(null);
    try {
      const list = injectedWallets.length ? injectedWallets : await refreshInjectedWallets();
      const found = id ? list.find((w) => w.id === id) : list[0];
      if (!found) {
        throw new Error("No browser wallet was found. Install any EVM wallet (MetaMask, Rabby, Coinbase Wallet, Trust, OKX, Phantom, Brave...) or use the built-in wallet.");
      }
      const accounts = await found.provider.request({ method: "eth_requestAccounts" });
      if (!accounts?.[0]) throw new Error("No account was returned by the wallet.");
      setAddress(accounts[0]);
      setPrivateKey(null);
      setProvider(found.provider);
      setWalletName(found.name);
      setMode("injected");
      try { localStorage.setItem(LAST_INJECTED_KEY, found.id); } catch { /* ignore */ }
      setNetworkError(null);
      try {
        await ensureStudionet(found.provider);
        setWalletChainId(await chainIdOf(found.provider));
      } catch (e) {
        setWalletChainId(await chainIdOf(found.provider));
        setNetworkError(e instanceof Error ? e.message : "Your wallet is on a different network.");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not connect a browser wallet.");
      throw e;
    } finally { setBusy(false); }
  }, [injectedWallets, refreshInjectedWallets]);

  const disconnectInjected = useCallback(() => {
    try { localStorage.removeItem(LAST_INJECTED_KEY); } catch { /* ignore */ }
    setAddress(null);
    setBalanceWei(null);
    setProvider(null);
    setWalletName(null);
    setWalletChainId(null);
    setNetworkError(null);
    setMode(idleMode());
  }, [idleMode]);

  const switchNetwork = useCallback(async () => {
    if (!provider) return false;
    setNetworkError(null);
    try {
      await ensureStudionet(provider);
      setWalletChainId(await chainIdOf(provider));
      return true;
    } catch (e) {
      setWalletChainId(await chainIdOf(provider));
      setNetworkError(e instanceof Error ? e.message : "Could not switch the network.");
      return false;
    }
  }, [provider]);

  // The genlayer-js client writes sign with: local account for the built-in
  // wallet, the wallet's own provider for a browser wallet.
  const client = useMemo(() => {
    if (mode === "burner-unlocked" && privateKey) return clientForBurner(privateKey);
    if (mode === "injected" && provider && address) return clientForInjected(provider, address);
    return null;
  }, [mode, privateKey, provider, address]);

  return {
    mode, address, lockedAddress, balanceWei, busy, error, client,
    injectedWallets, walletName, walletChainId, networkError,
    wrongNetwork: mode === "injected" && walletChainId !== null && walletChainId !== CHAIN_ID,
    refreshInjectedWallets, refreshBalance, clearError: () => setError(null),
    createBurner, importBurner, unlock, lock, forgetBurner,
    connectInjected, disconnectInjected, switchNetwork,
    exportPrivateKey: () => privateKey,
  };
}
