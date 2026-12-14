import { useState } from "react";
import { appealBond, fromWei, short, write } from "../genlayer.js";
import { LABEL, sideOf, when } from "../format.js";
import Rail from "./Rail.jsx";

const ANSWER = { C: "supports claimant", R: "supports respondent", U: "unproven (half weight)" };

function Evidence({ title, ev }) {
  if (!ev || !Number(ev.version)) return (
    <div className="subbox"><h3>{title} evidence</h3><p className="hint">Nothing filed yet.</p></div>
  );
  return (
    <div className="subbox">
      <h3>{title} evidence <span className="tag">v{ev.version}{ev.locked ? " · locked" : ""}</span></h3>
      <p className="meta">Filed {when(ev.submitted_at)}</p>
      <p className="req">{ev.statement}</p>
      {(ev.snapshots || []).map((s, i) => (
        <div className="snap" key={i}>
          <p>[{i}] <a href={s.url} target="_blank" rel="noreferrer">{s.url}</a></p>
          <p className="meta">{s.kind || "source"} · {s.ok ? "fetched and hash-pinned" : "could not be fetched"}</p>
          {s.hash && <p className="hash">sha256 {s.hash}</p>}
          {s.excerpt && <p className="excerpt">{s.excerpt}</p>}
        </div>
      ))}
    </div>
  );
}

export default function Detail({ c, me, cfg, run, busy }) {
  const [statement, setStatement] = useState("");
  const [urls, setUrls] = useState("");
  const [grounds, setGrounds] = useState("");
  const id = Number(c.id);
  const side = sideOf(c, me);
  const now = Date.now() / 1000;
  const deposit = BigInt(c.deposit || 0);
  const bond = appealBond(deposit);
  const mine = side ? c.evidence?.[side] : null;
  const bothLocked = c.evidence?.claimant?.locked && c.evidence?.respondent?.locked;
  const urlList = urls.split("\n").map((u) => u.trim()).filter(Boolean);
  const urlsOk = urlList.length >= 1 && urlList.length <= 5
    && new Set(urlList).size === urlList.length
    && urlList.every((u) => u.toLowerCase().startsWith("https://") && u.length >= 12);
  const canFile = (side === "claimant" && ["open", "active"].includes(c.status))
    || (side === "respondent" && c.status === "active");
  const fileBlocked = mine?.locked ? "Your evidence is locked and final."
    : c.status === "active" && now > Number(c.evidence_deadline) ? "The evidence deadline has passed."
    : "";
  const canRule = c.status === "active" && (bothLocked || now > Number(c.evidence_deadline));
  const myAccepted = side ? c[side + "_accepted"] : false;
  const bothAccepted = c.claimant_accepted && c.respondent_accepted;
  const isDefault = c.ruling_kind && c.ruling_kind !== "jury";
  const canAppeal = c.status === "ruled" && !isDefault && !c.appealed && side && !myAccepted
    && !bothAccepted && now <= Number(c.appeal_deadline)
    && !((side === "claimant" && Number(c.claimant_pct) === 100)
      || (side === "respondent" && Number(c.claimant_pct) === 0));
  const canSettle = c.status === "final_ruled"
    || (c.status === "ruled" && (bothAccepted || isDefault || now > Number(c.appeal_deadline)));
  const pct = Number(c.claimant_pct);

  return (
    <section className="detail">
      <button className="ghost close" onClick={() => { window.location.hash = "cases"; }}>Close</button>
      <h2>#{id} {c.title}</h2>
      <p className="meta">
        <span className={"tag " + c.status}>{LABEL[c.status] || c.status}</span>{" "}
        claimant {short(c.claimant)} · respondent {short(c.respondent)}
        {side && <> · you are the {side}</>}
      </p>
      <Rail status={c.status} />
      <p className="req">{c.summary}</p>
      <dl className="kv">
        <div><dt>Deposit each</dt><dd>{fromWei(deposit)} GEN</dd></div>
        <div><dt>Pot</dt><dd>{fromWei(deposit * 2n)} GEN</dd></div>
        <div><dt>Opened</dt><dd>{when(c.created_at)}</dd></div>
        <div><dt>Join deadline</dt><dd>{when(c.join_deadline)}</dd></div>
        <div><dt>Evidence deadline</dt><dd>{Number(c.evidence_deadline) ? when(c.evidence_deadline) : "set when respondent joins"}</dd></div>
        {Number(c.appeal_deadline) > 0 && c.status === "ruled" && (
          <div><dt>Appeal deadline</dt><dd>{when(c.appeal_deadline)}</dd></div>
        )}
      </dl>

      <h3>Fixed questions</h3>
      <ol className="qlist">
        {(c.questions || []).map((q, i) => (
          <li key={i}>{q.question} <span className="meta">(weight {q.weight}
            {c.answers?.[i] ? <> · answer <strong>{c.answers[i]}</strong> — {ANSWER[c.answers[i]] || ""}</> : ""})</span></li>
        ))}
      </ol>

      {pct >= 0 && (
        <div className="subbox">
          <h3>Ruling: {pct}/{100 - pct} to claimant/respondent</h3>
          <div className="splitbar" aria-hidden="true">
            <div className="c" style={{ width: pct + "%" }} /><div className="r" style={{ width: 100 - pct + "%" }} />
          </div>
          <p className="meta">
            {c.outcome} · {c.ruling_kind} · claimant points {Number(c.points_x2) >= 0 ? Number(c.points_x2) / 2 : "-"} / 100
            · ruled {when(c.ruled_at)}
          </p>
          {c.reason && <p className="req">{c.reason}</p>}
          <p className="meta">
            Claimant {c.claimant_accepted ? "accepted" : "has not accepted"} ·
            respondent {c.respondent_accepted ? "accepted" : "has not accepted"}
            {c.appealed && <> · appealed by {short(c.appellant)} (bond {fromWei(c.appeal_bond)} GEN)</>}
          </p>
          {c.appeal_grounds && <p className="req">Appeal grounds: {c.appeal_grounds}</p>}
          {(c.citations || []).length > 0 && (
            <>
              <h3>Citations</h3>
              <ul className="qlist">
                {c.citations.map((x, i) => (
                  <li key={i}>{x.side} evidence [{x.url_index}]: “{x.quote}”</li>
                ))}
              </ul>
            </>
          )}
          {c.status === "settled" && (
            <p className="ok">Settled {when(c.settled_at)}: claimant received {fromWei(c.claimant_amount)} GEN,
              respondent received {fromWei(c.respondent_amount)} GEN.</p>
          )}
        </div>
      )}

      <Evidence title="Claimant" ev={c.evidence?.claimant} />
      <Evidence title="Respondent" ev={c.evidence?.respondent} />

      {c.status === "open" && (
        <div className="subbox">
          <h3>Waiting for the respondent</h3>
          <p className="hint">The respondent joins by staking exactly {fromWei(deposit)} GEN before {when(c.join_deadline)}.
            {cfg?.paused ? " The contract is paused, so joins are blocked for now." : ""}</p>
          {side === "respondent" && now <= Number(c.join_deadline) && (
            <>
              <button disabled={!!busy} onClick={() => run("Join case", (cl) => write(cl, "join_case", [id], deposit))}>
                Join and stake {fromWei(deposit)} GEN</button>
              <button className="danger" disabled={!!busy}
                onClick={() => window.confirm("Decline this case? The claimant is refunded.") && run("Decline case", (cl) => write(cl, "decline_case", [id]))}>
                Decline</button>
            </>
          )}
          {side === "claimant" && (
            <button className="danger" disabled={!!busy}
              onClick={() => window.confirm("Cancel this case and take your deposit back?") && run("Cancel case", (cl) => write(cl, "cancel_case", [id]))}>
              Cancel and refund my deposit</button>
          )}
          {now > Number(c.join_deadline) && (
            <button disabled={!!busy} onClick={() => run("Claim no-show", (cl) => write(cl, "claim_no_show", [id]))}>
              Claim respondent no-show (refunds claimant)</button>
          )}
          {!me && <p className="hint">Connect your wallet to act on this case.</p>}
        </div>
      )}

      {canFile && (
        <form onSubmit={(e) => { e.preventDefault(); run("Submit evidence", (cl) => write(cl, "submit_evidence", [id, statement.trim(), JSON.stringify(urlList)])); }}>
          <h3>{Number(mine?.version) ? "Replace" : "Submit"} your evidence ({side})</h3>
          <p className="hint">Validators fetch each URL and pin a hash-checked snapshot. Re-filing before the
            deadline replaces your filing; locking makes it final. Both sides locking unlocks early ruling.</p>
          <label>Statement (20–3000 characters)
            <textarea rows={5} value={statement} onChange={(e) => setStatement(e.target.value)} maxLength={3000} /></label>
          {statement && statement.trim().length < 20 && <p className="err">Statement needs at least 20 characters.</p>}
          <label>Evidence URLs, one per line (1–5 unique public https URLs)
            <textarea rows={4} value={urls} onChange={(e) => setUrls(e.target.value)} placeholder={"https://github.com/owner/repo/issues/1\nhttps://example.com/record"} /></label>
          {urls && !urlsOk && <p className="err">Use 1–5 unique https:// URLs, one per line.</p>}
          {fileBlocked && <p className="err">{fileBlocked}</p>}
          <button disabled={!!busy || !!fileBlocked || statement.trim().length < 20 || !urlsOk}>File evidence</button>
          {Number(mine?.version) > 0 && !mine?.locked && (
            <button type="button" className="ghost" disabled={!!busy}
              onClick={() => window.confirm("Lock your evidence? It can no longer be changed.") && run("Lock evidence", (cl) => write(cl, "lock_evidence", [id]))}>
              Lock my evidence</button>
          )}
        </form>
      )}
      {side && !canFile && ["open", "active"].includes(c.status) && (
        <p className="hint">As respondent you file evidence after joining the case.</p>
      )}

      {c.status === "active" && (
        <div className="subbox">
          <h3>Ruling</h3>
          <p className="hint">{bothLocked
            ? "Both sides locked their evidence, so anyone can trigger the ruling now."
            : now > Number(c.evidence_deadline)
              ? "The evidence deadline has passed, so anyone can trigger the ruling. A side that filed nothing loses by default."
              : `Ruling unlocks when both sides lock evidence or after ${when(c.evidence_deadline)}.`}</p>
          <button disabled={!!busy || !canRule} onClick={() => run("Rule case", (cl) => write(cl, "rule", [id]))}>Trigger ruling</button>
        </div>
      )}

      {c.status === "ruled" && (
        <div className="subbox">
          <h3>Accept, appeal, or settle</h3>
          {isDefault && <p className="hint">This is a default judgement, so it cannot be appealed and can settle now.</p>}
          {side && !myAccepted && (
            <button disabled={!!busy} onClick={() => run("Accept ruling", (cl) => write(cl, "accept_ruling", [id]))}>
              Accept ruling (waive my appeal)</button>
          )}
          {side && myAccepted && <p className="hint">You accepted this ruling.</p>}
          {canAppeal && (
            <form onSubmit={(e) => { e.preventDefault(); run("Appeal ruling", (cl) => write(cl, "appeal", [id, grounds.trim()], bond)); }}>
              <label>Appeal grounds (10–1000 characters)
                <textarea rows={3} value={grounds} onChange={(e) => setGrounds(e.target.value)} maxLength={1000} /></label>
              <p className="hint">Bond is exactly {fromWei(bond)} GEN (10% of the deposit). It is refunded only if the
                recheck moves the split a full band in your favour; otherwise it goes to the other side.
                Appeal by {when(c.appeal_deadline)}.</p>
              {grounds && grounds.trim().length < 10 && <p className="err">Grounds need at least 10 characters.</p>}
              <button disabled={!!busy || grounds.trim().length < 10}>Appeal with {fromWei(bond)} GEN bond</button>
            </form>
          )}
          <button className="ghost" disabled={!!busy || !canSettle}
            onClick={() => run("Settle case", (cl) => write(cl, "settle", [id]))}>Settle and split the pot</button>
          {!canSettle && <p className="hint">Settlement unlocks when both parties accept, or after the appeal deadline ({when(c.appeal_deadline)}).</p>}
        </div>
      )}

      {c.status === "appealed" && (
        <div className="subbox">
          <h3>Appeal recheck</h3>
          <p className="hint">Anyone can trigger the stricter recheck: same pinned evidence, same questions,
            exact answer agreement plus verbatim citations. The new ruling is final.</p>
          <button disabled={!!busy} onClick={() => run("Rule appeal", (cl) => write(cl, "rule_appeal", [id]))}>Trigger appeal ruling</button>
        </div>
      )}

      {c.status === "final_ruled" && (
        <div className="subbox">
          <h3>Final ruling</h3>
          <p className="hint">Anyone can settle now. The appeal bond goes to the appellant only if the split
            moved a full band in their favour, otherwise to the other side.</p>
          <button disabled={!!busy} onClick={() => run("Settle case", (cl) => write(cl, "settle", [id]))}>Settle and split the pot</button>
        </div>
      )}
    </section>
  );
}
