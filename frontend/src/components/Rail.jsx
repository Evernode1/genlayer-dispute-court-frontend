import { LABEL, STAGES } from "../format.js";

// Progress rail: open -> active -> ruled -> settled.
// appealed/final_ruled sit on the ruled step; cancelled/defaulted are terminal notes.
const STEP = { open: 0, active: 1, ruled: 2, appealed: 2, final_ruled: 2, settled: 3 };

export default function Rail({ status }) {
  if (status === "cancelled") return <div className="rail cancelled">Cancelled, deposit refunded</div>;
  if (status === "defaulted") return <div className="rail cancelled">Defaulted, claimant refunded</div>;
  const at = STEP[status] ?? 0;
  return (
    <ol className="rail" aria-label="Case progress">
      {STAGES.map((s, i) => (
        <li key={s} className={i < at || status === "settled" ? "done" : i === at ? "now" : ""}>
          {i === 2 && (status === "appealed" || status === "final_ruled") ? LABEL[status] : LABEL[s]}
        </li>
      ))}
    </ol>
  );
}
