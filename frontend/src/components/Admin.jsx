import { write } from "../genlayer.js";

export default function Admin({ stats, run, busy }) {
  const paused = !!stats?.paused;
  return (
    <section>
      <h2>Admin</h2>
      <p className="hint">Owner only. Pause blocks opening new cases and joining only — evidence, ruling,
        appeal, settlement, cancellation, decline, and no-show refunds keep working, so pausing can never
        trap funds or run out anyone's deadline. The owner has no other power over cases or funds.</p>
      <p className={paused ? "err" : "ok"}>Contract is {paused ? "paused" : "live"}.</p>
      <button disabled={!!busy} onClick={() => run(paused ? "Unpause" : "Pause", (c) => write(c, paused ? "unpause" : "pause", []))}>
        {paused ? "Unpause contract" : "Pause contract"}</button>
    </section>
  );
}
