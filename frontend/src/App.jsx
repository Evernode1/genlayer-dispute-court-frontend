import { useCallback, useEffect, useState } from "react";
import { ADDRESS, NETWORK, errText, fromWei, read, short } from "./genlayer.js";
import { FILTERS, LABEL, same } from "./format.js";
import useWallet from "./useWallet.js";
import WalletButton from "./components/Wallet.jsx";
import Rail from "./components/Rail.jsx";
import Detail from "./components/Detail.jsx";
import OpenCase from "./components/OpenCase.jsx";
import Stats from "./components/Stats.jsx";
import Reputation from "./components/Reputation.jsx";
import Admin from "./components/Admin.jsx";

const PAGES = ["home", "cases", "open", "stats", "reputation", "admin"];
const parseHash = () => {
  const h = window.location.hash.replace(/^#/, "");
  const m = /^case-(\d+)$/.exec(h);
  if (m) return { page: "cases", id: m[1] };
  return { page: PAGES.includes(h) ? h : "home", id: null };
};

export default function App() {
  const wallet = useWallet();
  const [cfg, setCfg] = useState(null);
  const [stats, setStats] = useState(null);
  const [list, setList] = useState([]);
  const [filter, setFilter] = useState("");
  const [route, setRoute] = useState(parseHash);
  const [one, setOne] = useState(null);
  const [loading, setLoading] = useState(true);
  const [log, setLog] = useState([]);
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState(null);             // { ok, text }

  const refresh = useCallback(async () => {
    if (!ADDRESS) return;
    try {
      const [s, c] = await Promise.all([read("get_platform_stats"), read("get_config")]);
      setStats(s); setCfg({ ...c, paused: s.paused });
      const next = Number(s.next_case_id) || 1;
      const ids = Array.from({ length: Math.max(0, Math.min(next - 1, 100)) }, (_, i) => next - 1 - i);
      const got = await Promise.allSettled(ids.map((id) => read("get_case", [id])));
      setList(got.filter((g) => g.status === "fulfilled").map((g) => g.value));
    } catch (e) { setMsg({ ok: false, text: "Could not read the contract: " + errText(e) }); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { refresh(); }, [refresh]);
  useEffect(() => {
    const f = () => setRoute(parseHash());
    window.addEventListener("hashchange", f);
    return () => window.removeEventListener("hashchange", f);
  }, []);
  const selId = route.id;
  const sel = list.find((c) => String(c.id) === selId) || (one && String(one.id) === selId ? one : null);
  useEffect(() => {
    if (selId && !list.find((c) => String(c.id) === selId)) {
      read("get_case", [Number(selId)]).then(setOne).catch(() => setOne(null));
    }
  }, [selId, list]);

  const me = wallet.address;
  const isOwner = same(me, stats?.owner);
  const page = route.page === "admin" && !isOwner ? "home" : route.page;
  const shown = filter ? list.filter((c) => c.status === filter) : list;

  async function run(label, fn) {
    if (!wallet.client) {
      setMsg({ ok: false, text: wallet.mode === "burner-locked" ? "Unlock your wallet first." : "Connect your wallet first." });
      return false;
    }
    if (wallet.wrongNetwork) {
      setMsg({ ok: false, text: "Your wallet is on a different network. Switch it to GenLayer Studionet first." });
      return false;
    }
    setBusy(label); setMsg(null);
    const note = (ok, hash) => setLog((l) => [{ label, ok, hash, at: Date.now() }, ...l].slice(0, 8));
    try {
      const hash = await fn(wallet.client);
      note(true, hash); setMsg({ ok: true, text: `${label} confirmed.` });
      await refresh();
      wallet.refreshBalance();
      return true;
    } catch (e) {
      note(false); setMsg({ ok: false, text: `${label} failed: ${errText(e)}` });
      return false;
    } finally { setBusy(""); }
  }
  const go = (p) => { window.location.hash = p; };

  if (!ADDRESS) return <main className="wrap"><h1>DisputeCourt</h1><p className="err">Set VITE_CONTRACT_ADDRESS in frontend/.env and restart.</p></main>;

  return (
    <main className="wrap">
      <header className="top">
        <div><h1>DisputeCourt</h1><p className="sub">Staked two-sided disputes, judged by GenLayer validators.</p></div>
        <WalletButton w={wallet} isOwner={isOwner} />
      </header>

      {wallet.wrongNetwork && (
        <p className="banner">Your wallet is on a different network.
          <button type="button" className="linkbtn" onClick={() => wallet.switchNetwork()}>
            Switch to GenLayer Studionet</button>
          {wallet.networkError && <> {wallet.networkError}</>}
        </p>
      )}

      {stats?.paused && <p className="banner">The contract is paused for new cases and joins. Evidence, ruling, appeal, and settlement still work.</p>}
      {stats && (
        <dl className="stats">
          <div><dt>Cases</dt><dd>{stats.cases}</dd></div>
          <div><dt>Settled</dt><dd>{stats.settled}</dd></div>
          <div><dt>Total deposited</dt><dd>{fromWei(stats.total_deposited)} GEN</dd></div>
          <div><dt>Total paid out</dt><dd>{fromWei(stats.total_paid_out)} GEN</dd></div>
        </dl>
      )}

      <nav className="tabs" role="tablist">
        {["home", "cases", "open", "stats", "reputation", ...(isOwner ? ["admin"] : [])].map((t) => (
          <button key={t} role="tab" aria-selected={page === t} onClick={() => go(t)}>
            {{ home: "Home", cases: "Cases", open: "Open case", stats: "Stats", reputation: "Reputation", admin: "Admin" }[t]}
          </button>
        ))}
      </nav>
      {msg && <p className={msg.ok ? "ok" : "err"} role="status">{msg.text}</p>}
      {busy && <p className="hint" aria-busy="true">{busy}… waiting for validator acceptance.</p>}

      {page === "home" && (
        <section>
          <div className="hero">
            <h2>Two sides stake. Evidence is pinned. Validators decide.</h2>
            <p>Open a case with fixed weighted questions and a GEN deposit. The respondent joins with an
              exactly matching deposit, both sides file evidence URLs that validators snapshot and hash-pin,
              and the jury answers every question — claimant, respondent, or unproven. Points map to a fixed
              split of the pot, with one bonded appeal before settlement.</p>
            <button onClick={() => go("open")}>Open a case</button>
            <button className="ghost" onClick={() => go("cases")}>Browse cases</button>
          </div>
          <h2>How it works</h2>
          <ol className="steps">
            <li><strong>1. Open and stake</strong>Claimant locks questions, windows, and a deposit. Terms never change.</li>
            <li><strong>2. Respondent joins</strong>Matching deposit, or decline / no-show and the claimant is refunded.</li>
            <li><strong>3. File evidence</strong>Statement plus 1–5 public https URLs, pinned as hash-checked snapshots.</li>
            <li><strong>4. Validators rule</strong>Each question answered C / R / U under exact agreement; fixed 100/0 to 0/100 split.</li>
            <li><strong>5. Accept or appeal</strong>One appeal with a 10% bond triggers a stricter citation-verified recheck.</li>
            <li><strong>6. Settle</strong>Anyone settles; the pot splits by the final ruling and reputation updates.</li>
          </ol>
          {stats && (
            <dl className="stats">
              <div><dt>Joined</dt><dd>{stats.joined}</dd></div>
              <div><dt>Ruled</dt><dd>{stats.ruled}</dd></div>
              <div><dt>Appeals</dt><dd>{stats.appeals}</dd></div>
              <div><dt>Defaults</dt><dd>{stats.defaults}</dd></div>
            </dl>
          )}
        </section>
      )}

      {page === "cases" && (
        <section>
          <div className="chips">
            {FILTERS.map((f) => (
              <button key={f || "all"} className={filter === f ? "on" : ""} onClick={() => setFilter(f)}>{f ? LABEL[f] : "All"}</button>
            ))}
            <button className="ghost" onClick={refresh}>Refresh</button>
          </div>
          {loading && <p className="empty" aria-busy="true">Loading cases…</p>}
          {!loading && shown.length === 0 && <p className="empty">No cases here yet. Open the first one from the Open case tab.</p>}
          <div className="grid">
            {shown.map((c) => (
              <article key={c.id} className={"card" + (sel?.id === c.id ? " sel" : "")}>
                <button className="cardbtn" onClick={() => { window.location.hash = "case-" + c.id; }}>
                  <strong>#{c.id} {c.title}</strong>
                  <span className="repo">{short(c.claimant)} vs {short(c.respondent)} · {LABEL[c.status] || c.status}</span>
                  <span className="reward">{fromWei(BigInt(c.deposit || 0) * 2n)} GEN pot</span>
                  <Rail status={c.status} />
                </button>
              </article>
            ))}
          </div>
          {selId && !sel && !loading && <p className="empty">Case #{selId} could not be loaded.</p>}
          {sel && <Detail key={sel.id} c={sel} me={me} cfg={cfg} run={run} busy={busy} />}
        </section>
      )}
      {page === "open" && <OpenCase cfg={cfg} me={me} run={run} busy={busy} goCases={() => go("cases")} />}
      {page === "stats" && <Stats stats={stats} cfg={cfg} />}
      {page === "reputation" && <Reputation me={me} />}
      {page === "admin" && isOwner && <Admin stats={stats} run={run} busy={busy} />}

      {log.length > 0 && (
        <aside className="log" aria-label="Recent activity">
          <h3>Recent activity</h3>
          <ul>{log.map((x) => <li key={x.at} className={x.ok ? "ok" : "err"}>{x.label}: {x.ok ? "confirmed" : "failed"}{x.hash ? ` · tx ${short(x.hash)}` : ""} · {new Date(x.at).toLocaleTimeString()}</li>)}</ul>
        </aside>
      )}
      <footer className="foot">Contract {short(ADDRESS)} on {NETWORK}. Amounts are in GEN. This software is unaudited: use small amounts.</footer>
    </main>
  );
}
