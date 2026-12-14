import { useState } from "react";
import { errText, fromWei, read } from "../genlayer.js";
import { isAddr } from "../format.js";

function Role({ title, r }) {
  if (!r) return null;
  const rows = [
    ["Opened", r.opened], ["Joined", r.joined], ["Declined", r.declined], ["No-shows", r.no_shows],
    ["Settled", r.settled], ["Won", r.won], ["Lost", r.lost], ["Even", r.even],
    ["Win rate", (r.win_rate_pct ?? 0) + "%"],
    ["Defaults won", r.defaults_won], ["Defaults lost", r.defaults_lost],
    ["Appeals won", r.appeals_won], ["Appeals lost", r.appeals_lost],
  ].filter(([, v]) => v !== undefined);
  return (
    <div className="subbox">
      <h3>{title}</h3>
      <dl className="kv">
        {rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
        <div><dt>Deposited</dt><dd>{fromWei(r.deposited)} GEN</dd></div>
        <div><dt>Received</dt><dd>{fromWei(r.received)} GEN</dd></div>
      </dl>
    </div>
  );
}

export default function Reputation({ me }) {
  const [who, setWho] = useState("");
  const [res, setRes] = useState(null);
  const target = (who || me || "").trim();
  const lookup = async () => {
    try { setRes(await read("get_reputation", [target])); }
    catch (e) { setRes({ error: errText(e) }); }
  };
  return (
    <section>
      <h2>Reputation</h2>
      <p className="hint">Every party's on-chain record, split by role. Check a respondent before you open a case against them.</p>
      <label>Wallet address<input value={who} onChange={(e) => { setWho(e.target.value); setRes(null); }} placeholder={me || "0x..."} /></label>
      {who && !isAddr(target) && <p className="err">Enter a valid 0x address.</p>}
      <button disabled={!isAddr(target)} onClick={lookup}>Look up reputation</button>
      {res?.error && <p className="err">{res.error}</p>}
      {res && !res.error && (
        <>
          <p className="meta">Record for {res.party || target}</p>
          <Role title="As claimant" r={res.as_claimant} />
          <Role title="As respondent" r={res.as_respondent} />
        </>
      )}
    </section>
  );
}
