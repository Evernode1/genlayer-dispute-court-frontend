export const STAGES = ["open", "active", "ruled", "settled"];
export const LABEL = {
  open: "Open", active: "Active", ruled: "Ruled", appealed: "Appealed",
  final_ruled: "Final ruling", settled: "Settled",
  cancelled: "Cancelled", defaulted: "Defaulted",
};
export const FILTERS = ["", "open", "active", "ruled", "appealed", "final_ruled", "settled", "cancelled", "defaulted"];
export const when = (s) => (Number(s) ? new Date(Number(s) * 1000).toLocaleString() : "-");
export const same = (a, b) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
export const isAddr = (a) => /^0x[0-9a-fA-F]{40}$/.test(a || "");
export const sideOf = (c, me) => (same(me, c?.claimant) ? "claimant" : same(me, c?.respondent) ? "respondent" : "");
