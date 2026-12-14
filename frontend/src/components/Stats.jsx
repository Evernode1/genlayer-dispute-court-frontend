import { useState } from "react";
import { errText, fromWei, read, short, toWei } from "../genlayer.js";

export default function Stats({ stats, cfg }) {
  const [dep, setDep] = useState("1");
  const [pct, setPct] = useState("70");
  const [res, setRes] = useState(null);
  const preview = async () => {
    try { setRes(await read("preview_split", [toWei(dep), Number(pct)])); }
    catch (e) { setRes({ error: errText(e) }); }
  };
  return (
    <section>
      <h2>Platform stats</h2>
      {stats ? (
        <dl className="stats">
          <div><dt>Cases opened</dt><dd>{stats.cases}</dd></div>
          <div><dt>Joined</dt><dd>{stats.joined}</dd></div>
          <div><dt>Ruled</dt><dd>{stats.ruled}</dd></div>
          <div><dt>Appeals</dt><dd>{stats.appeals}</dd></div>
          <div><dt>Settled</dt><dd>{stats.settled}</dd></div>
          <div><dt>Defaults</dt><dd>{stats.defaults}</dd></div>
          <div><dt>Cancelled</dt><dd>{stats.cancelled}</dd></div>
          <div><dt>Total deposited</dt><dd>{fromWei(stats.total_deposited)} GEN</dd></div>
          <div><dt>Total paid out</dt><dd>{fromWei(stats.total_paid_out)} GEN</dd></div>
          <div><dt>Bonds forfeited</dt><dd>{fromWei(stats.total_bonds_forfeited)} GEN</dd></div>
          <div><dt>Owner</dt><dd>{short(stats.owner)}</dd></div>
          <div><dt>Paused</dt><dd>{stats.paused ? "Yes" : "No"}</dd></div>
        </dl>
      ) : <p className="empty">Loading stats…</p>}

      <section>
        <h3>Contract config</h3>
        {cfg ? (
          <dl className="kv">
            <div><dt>Max questions</dt><dd>{cfg.max_questions}</dd></div>
            <div><dt>Max evidence URLs</dt><dd>{cfg.max_evidence_urls}</dd></div>
            <div><dt>Snapshot chars per URL</dt><dd>{cfg.max_snapshot_chars_per_url}</dd></div>
            <div><dt>Max deposit</dt><dd>{fromWei(cfg.max_deposit)} GEN</dd></div>
            <div><dt>Window range</dt><dd>{Number(cfg.min_window_seconds) / 60} min – {Number(cfg.max_window_seconds) / 86400} days</dd></div>
            <div><dt>Appeal window</dt><dd>{Number(cfg.appeal_window_seconds) / 86400} days</dd></div>
            <div><dt>Appeal bond</dt><dd>{Number(cfg.appeal_bond_bps) / 100}% of deposit</dd></div>
            <div><dt>Allowed claimant splits</dt><dd>{(cfg.allowed_claimant_pcts || []).join(", ")}%</dd></div>
          </dl>
        ) : <p className="empty">Loading config…</p>}
        {cfg?.lifecycle && <p className="hint">Lifecycle: {cfg.lifecycle.join(" → ")}</p>}
      </section>

      <section>
        <h3>Split preview</h3>
        <p className="hint">Reads <code>preview_split</code> on-chain, so the maths is never reimplemented here.</p>
        <div className="row">
          <label>Deposit each (GEN)<input value={dep} onChange={(e) => { setDep(e.target.value); setRes(null); }} inputMode="decimal" /></label>
          <label>Claimant split
            <select value={pct} onChange={(e) => { setPct(e.target.value); setRes(null); }}>
              {[100, 70, 50, 30, 0].map((p) => <option key={p} value={p}>{p}% / {100 - p}%</option>)}
            </select></label>
        </div>
        <button onClick={preview}>Preview split</button>
        {res?.error && <p className="err">{res.error}</p>}
        {res && !res.error && (
          <p className="ok">Pot {fromWei(res.pot)} GEN → claimant {fromWei(res.claimant_amount)} GEN,
            respondent {fromWei(res.respondent_amount)} GEN. Appeal bond {fromWei(res.appeal_bond)} GEN.</p>
        )}
      </section>
    </section>
  );
}
