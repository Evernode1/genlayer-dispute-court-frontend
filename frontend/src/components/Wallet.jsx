import { useEffect, useState } from "react";
import { fromWei, short } from "../genlayer.js";
import { walletDeepLinks } from "../wallet.js";

const Icon = ({ d, size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {d.map((p, i) => <path key={i} d={p} />)}
  </svg>
);
const WalletIcon = (p) => <Icon {...p} d={["M21 12V7H5a2 2 0 0 1 0-4h14v4", "M3 5v14a2 2 0 0 0 2 2h16v-5", "M18 12a2 2 0 0 0 0 4h4v-4Z"]} />;
const KeyIcon = (p) => <Icon {...p} d={["m21 2-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0 3 3L22 7l-3-3m-3.5 3.5L19 4"]} />;
const GlobeIcon = (p) => <Icon {...p} d={["M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z", "M2 12h20", "M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10Z"]} />;
const LockIcon = (p) => <Icon {...p} d={["M5 11h14v10H5z", "M8 11V7a4 4 0 0 1 8 0v4"]} />;
const XIcon = (p) => <Icon {...p} d={["M18 6 6 18", "m6 6 12 12"]} />;
const CopyIcon = (p) => <Icon {...p} size={14} d={["M8 8h12v12H8z", "M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"]} />;
const CheckIcon = (p) => <Icon {...p} size={14} d={["M20 6 9 17l-5-5"]} />;
const PlugIcon = (p) => <Icon {...p} d={["M9 2v6", "M15 2v6", "M5 8h14v3a7 7 0 0 1-14 0z", "M12 18v4"]} />;

function Modal({ title, onClose, children }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title}
        onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button type="button" className="iconbtn" onClick={onClose} aria-label="Close"><XIcon /></button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

function CopyButton({ value, label }) {
  const [copied, setCopied] = useState(false);
  return (
    <button type="button" className="copybtn" onClick={async () => {
      try { await navigator.clipboard.writeText(value); } catch { /* clipboard blocked */ }
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }}>
      {copied ? <CheckIcon /> : <CopyIcon />}{copied ? "Copied" : label}
    </button>
  );
}

const Field = ({ label, children }) => (
  <div className="field"><span className="field-label">{label}</span>{children}</div>
);

// Header wallet button + connect / unlock / account modals (SkillProof flow).
export default function WalletButton({ w, isOwner }) {
  const [view, setView] = useState(null); // choose | create | import | unlock | account
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [keyInput, setKeyInput] = useState("");
  const [shownKey, setShownKey] = useState(null);
  const [localError, setLocalError] = useState(null);

  const close = () => {
    setView(null); setPassword(""); setRepeat(""); setKeyInput("");
    setShownKey(null); setLocalError(null); w.clearError();
  };
  const open = (v) => { setLocalError(null); w.clearError(); setView(v); };
  const error = localError || w.error;
  const errorBox = error && <p className="err" role="alert">{error}</p>;

  const submitCreate = async () => {
    if (password !== repeat) { setLocalError("Passwords don't match."); return; }
    try { await w.createBurner(password); close(); } catch { /* error shown */ }
  };
  const submitImport = async () => {
    try { await w.importBurner(keyInput, password); close(); } catch { /* error shown */ }
  };
  const submitUnlock = async () => {
    try { await w.unlock(password); close(); } catch { /* error shown */ }
  };
  const connect = async (id) => {
    try { await w.connectInjected(id); close(); } catch { /* error shown */ }
  };

  if (w.mode === "none") {
    return (
      <>
        <button type="button" onClick={() => open("choose")}><WalletIcon /> Connect wallet</button>
        {view === "choose" && (
          <Modal title="Connect a wallet" onClose={close}>
            <div className="stack">
              <button type="button" className="option" onClick={() => open("create")}>
                <WalletIcon size={20} />
                <span>
                  <span className="option-title">Create a built-in wallet</span>
                  <span className="option-sub">A fresh address, encrypted with a password on this device.</span>
                </span>
              </button>
              <button type="button" className="option" onClick={() => open("import")}>
                <KeyIcon size={20} />
                <span>
                  <span className="option-title">Import a private key</span>
                  <span className="option-sub">Use a testnet key you already have.</span>
                </span>
              </button>
              <div className="option-box">
                <div className="option-head">
                  <GlobeIcon size={20} />
                  <span className="option-title">Browser wallet</span>
                </div>
                <p className="option-sub">Works with any EVM wallet. The app will ask it to switch to GenLayer Studionet.</p>
                {w.injectedWallets.length === 0 ? (
                  <>
                    <button type="button" className="detect" disabled={w.busy}
                      onClick={() => w.refreshInjectedWallets()}>Detect wallets</button>
                    <div className="deeplinks">
                      <p className="option-sub">On a phone? Open this page inside your wallet app:</p>
                      <div className="deeplink-row">
                        {walletDeepLinks().map((l) => (
                          <a key={l.name} className="deeplink" href={l.href}>{l.name}</a>
                        ))}
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="stack-sm">
                    {w.injectedWallets.map((b) => (
                      <button key={b.id} type="button" className="detect wallet-row" disabled={w.busy}
                        onClick={() => connect(b.id)}>
                        {b.icon
                          ? <img src={b.icon} alt="" width="20" height="20" className="wallet-icon" />
                          : <GlobeIcon size={20} />}
                        {b.name}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              {errorBox}
            </div>
          </Modal>
        )}
        {view === "create" && (
          <Modal title="Create a built-in wallet" onClose={close}>
            <div className="stack">
              <p className="note">The key is generated in this browser and stored encrypted with your password. Use it for testnets only.</p>
              <Field label="Password (6+ characters)">
                <input type="password" value={password} autoComplete="new-password"
                  onChange={(e) => setPassword(e.target.value)} />
              </Field>
              <Field label="Repeat password">
                <input type="password" value={repeat} autoComplete="new-password"
                  onChange={(e) => setRepeat(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && password && submitCreate()} />
              </Field>
              {errorBox}
              <button type="button" disabled={!password || w.busy} onClick={submitCreate}>
                {w.busy ? "Creating…" : "Create wallet"}
              </button>
            </div>
          </Modal>
        )}
        {view === "import" && (
          <Modal title="Import a private key" onClose={close}>
            <div className="stack">
              <Field label="Private key">
                <input type="password" className="mono" value={keyInput} placeholder="0x…"
                  autoComplete="off" onChange={(e) => setKeyInput(e.target.value)} />
              </Field>
              <Field label="Password to encrypt it (6+ characters)">
                <input type="password" value={password} autoComplete="new-password"
                  onChange={(e) => setPassword(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && keyInput && password && submitImport()} />
              </Field>
              {errorBox}
              <button type="button" disabled={!keyInput || !password || w.busy} onClick={submitImport}>
                {w.busy ? "Importing…" : "Import wallet"}
              </button>
            </div>
          </Modal>
        )}
      </>
    );
  }

  if (w.mode === "burner-locked") {
    return (
      <>
        <button type="button" className="secondary" onClick={() => open("unlock")}>
          <LockIcon /> Unlock {short(w.lockedAddress)}
        </button>
        {view === "unlock" && (
          <Modal title="Unlock your wallet" onClose={close}>
            <div className="stack">
              <Field label="Password">
                <input type="password" value={password} autoComplete="current-password"
                  onChange={(e) => setPassword(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && password && submitUnlock()} />
              </Field>
              {errorBox}
              <div className="btnrow">
                <button type="button" disabled={!password || w.busy} onClick={submitUnlock}>
                  {w.busy ? "Unlocking…" : "Unlock"}
                </button>
                <button type="button" className="ghost"
                  onClick={() => { w.forgetBurner(); close(); }}>Forget this wallet</button>
              </div>
            </div>
          </Modal>
        )}
      </>
    );
  }

  // Connected: burner-unlocked or injected.
  return (
    <>
      <button type="button" className="secondary pillbtn" onClick={() => open("account")}
        title={w.wrongNetwork ? "Wrong network — switch to GenLayer Studionet" : w.address}>
        <span className="mono">{short(w.address)}</span>
        {isOwner && <span className="owner-tag">owner</span>}
        {w.mode === "injected" && w.wrongNetwork && <span className="amber-dot" aria-label="wrong network">•</span>}
      </button>
      {view === "account" && w.address && (
        <Modal title="Account" onClose={close}>
          <div className="stack">
            <div>
              <span className="field-label">Address</span>
              <p className="addr">{w.address}</p>
              <CopyButton value={w.address} label="Copy address" />
            </div>
            <div>
              <span className="field-label">Balance</span>
              <p className="balance">{w.balanceWei === null ? "—" : fromWei(w.balanceWei)} GEN</p>
              <p className="note">Writes cost a little GEN for gas. Keep some in this account.</p>
            </div>
            <div>
              <span className="field-label">Connected with</span>
              <p className="note-strong">
                {w.mode === "injected" ? (w.walletName || "Browser wallet") : "Built-in wallet"}
              </p>
              {w.mode === "injected" && w.wrongNetwork && (
                <p className="err">This wallet is on a different network.
                  <button type="button" className="linkbtn" onClick={() => w.switchNetwork()}>
                    Switch to GenLayer Studionet</button>
                </p>
              )}
            </div>
            {w.mode === "burner-unlocked" && (
              <div className="modal-section">
                {shownKey ? (
                  <>
                    <span className="field-label">Private key (keep it secret)</span>
                    <p className="keybox">{shownKey}</p>
                    <CopyButton value={shownKey} label="Copy key" />
                  </>
                ) : (
                  <button type="button" className="secondary"
                    onClick={() => setShownKey(w.exportPrivateKey())}>Show private key</button>
                )}
              </div>
            )}
            <div className="btnrow modal-section">
              {w.mode === "burner-unlocked" && (
                <button type="button" className="secondary"
                  onClick={() => { w.lock(); close(); }}><LockIcon /> Lock</button>
              )}
              {w.mode === "injected" && (
                <button type="button" className="secondary"
                  onClick={() => { w.disconnectInjected(); close(); }}><PlugIcon /> Disconnect</button>
              )}
              {w.mode === "burner-unlocked" && (
                <button type="button" className="danger"
                  onClick={() => { w.forgetBurner(); close(); }}>Forget this device's wallet</button>
              )}
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
