import { useState } from "react";
import { toWei, write } from "../genlayer.js";
import { isAddr, same } from "../format.js";

export default function OpenCase({ cfg, me, run, busy, goCases }) {
  const maxQ = Number(cfg?.max_questions) || 8;
  const [f, setF] = useState({ respondent: "", title: "", summary: "", deposit: "1", joinH: "72", evidenceH: "72" });
  const [qs, setQs] = useState([{ question: "", weight: "100" }]);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const setQ = (i, k) => (e) => setQs(qs.map((q, j) => (j === i ? { ...q, [k]: e.target.value } : q)));
  const sum = qs.reduce((a, q) => a + (Number(q.weight) || 0), 0);
  const joinSec = Math.round(Number(f.joinH) * 3600);
  const evSec = Math.round(Number(f.evidenceH) * 3600);
  const minW = Number(cfg?.min_window_seconds) || 600;
  const maxW = Number(cfg?.max_window_seconds) || 2592000;
  const errors = [];
  if (!isAddr(f.respondent.trim())) errors.push("Respondent must be a 0x address.");
  if (same(f.respondent.trim(), me)) errors.push("Respondent must differ from your wallet.");
  if (f.title.trim().length < 3 || f.title.trim().length > 120) errors.push("Title must be 3–120 characters.");
  if (f.summary.trim().length < 20 || f.summary.trim().length > 2000) errors.push("Summary must be 20–2000 characters.");
  try { if (toWei(f.deposit) <= 0n) errors.push("Deposit must be above 0 GEN."); }
  catch { errors.push("Deposit must be a GEN amount with up to 18 decimals."); }
  if (!(joinSec >= minW && joinSec <= maxW)) errors.push(`Join window must be ${minW / 60} minutes to ${maxW / 86400} days.`);
  if (!(evSec >= minW && evSec <= maxW)) errors.push(`Evidence window must be ${minW / 60} minutes to ${maxW / 86400} days.`);
  if (qs.length < 1 || qs.length > maxQ) errors.push(`Use 1–${maxQ} questions.`);
  qs.forEach((q, i) => {
    const t = q.question.trim();
    if (t.length < 10 || t.length > 300 || !t.endsWith("?")) errors.push(`Question ${i + 1} must be 10–300 characters and end with "?".`);
    if (!Number.isInteger(Number(q.weight)) || Number(q.weight) < 1 || Number(q.weight) > 100) errors.push(`Question ${i + 1} weight must be an integer 1–100.`);
  });
  if (new Set(qs.map((q) => q.question.trim().toLowerCase())).size !== qs.length) errors.push("Questions must be unique.");
  if (sum !== 100) errors.push(`Question weights must sum to exactly 100 (now ${sum}).`);

  return (
    <form onSubmit={(e) => {
      e.preventDefault();
      run("Open case", (c) => write(c, "open_case", [
        f.respondent.trim(), f.title.trim(), f.summary.trim(),
        JSON.stringify(qs.map((q) => ({ question: q.question.trim(), weight: Number(q.weight) }))),
        joinSec, evSec,
      ], toWei(f.deposit))).then((ok) => ok && goCases());
    }}>
      <h2>Open a case</h2>
      <p className="hint">You stake the deposit now. The respondent sees the questions, stake, and windows
        before joining with an exactly matching deposit. Terms can never be edited after opening.
        {cfg?.paused ? " The contract is currently paused for new cases." : ""}</p>
      <label>Respondent wallet<input value={f.respondent} onChange={set("respondent")} placeholder="0x..." /></label>
      <label>Title (3–120 characters)<input value={f.title} onChange={set("title")} maxLength={120} /></label>
      <label>Summary (20–2000 characters)<textarea rows={5} value={f.summary} onChange={set("summary")} maxLength={2000} /></label>
      <label>Your deposit in GEN (respondent matches it exactly)<input value={f.deposit} onChange={set("deposit")} inputMode="decimal" /></label>
      <div className="row">
        <label>Join window (hours)<input value={f.joinH} onChange={set("joinH")} inputMode="decimal" /></label>
        <label>Evidence window (hours, starts at join)<input value={f.evidenceH} onChange={set("evidenceH")} inputMode="decimal" /></label>
      </div>
      <h3>Fixed questions (weights sum to 100)</h3>
      <p className="hint">Validators answer each question for the claimant, the respondent, or unproven.
        Weighted points map to a fixed 100/0, 70/30, 50/50, 30/70, or 0/100 split.</p>
      {qs.map((q, i) => (
        <div className="qrow" key={i}>
          <label>Question {i + 1}<input value={q.question} onChange={setQ(i, "question")} maxLength={300} placeholder="Did the respondent deliver the agreed work?" /></label>
          <label>Weight<input value={q.weight} onChange={setQ(i, "weight")} inputMode="numeric" /></label>
          {qs.length > 1 && <button type="button" className="ghost" onClick={() => setQs(qs.filter((_, j) => j !== i))}>Remove</button>}
        </div>
      ))}
      <p className={sum === 100 ? "ok" : "err"}>Weights sum: {sum} / 100</p>
      {qs.length < maxQ && (
        <button type="button" className="ghost" onClick={() => setQs([...qs, { question: "", weight: "" }])}>Add question</button>
      )}
      {errors.length > 0 && <ul className="err">{errors.map((x) => <li key={x}>{x}</li>)}</ul>}
      <button disabled={errors.length > 0 || !!busy || cfg?.paused}>Stake deposit and open case</button>
    </form>
  );
}
