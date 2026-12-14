"""Shared helpers for direct-mode gltest tests of DisputeCourt.

Direct mode (genlayer-test): the contract Python runs in-process against
the real GenLayer SDK -- no Studio, no Docker, no network after the
one-time GenVM runner download. Cheatcodes used here:

  direct_vm.sender / direct_vm.value   msg.sender / msg.value
  direct_vm.warp(iso)                  transaction datetime
                                       (gl.message_raw["datetime"])
  direct_vm.mock_web(pattern, {...})   gl.nondet.web.render() replies
  direct_vm.mock_llm(pattern, json)    gl.nondet.exec_prompt() replies
  direct_vm.expect_revert(substr)      UserError assertions
  direct_vm.run_validator()            re-run the captured validator_fn
                                       of the last run_nondet call

Direct mode executes the leader function only; the validator is
captured, not run, unless a test calls run_validator() explicitly
(after optionally swapping mocks to simulate a validator that sees
different web/LLM data). Full multi-validator consensus is what the
Studio-mode suite in tests/gltest/integration/ is for.

Roles: owner = direct_owner (default sender), claimant = direct_alice,
respondent = direct_bob, stranger = direct_charlie.

Version pinning (important): this contract targets the pre-v0.3 SDK
(`from genlayer import *`, `gl.vm.run_nondet_unsafe`, `gl.message_raw`).
genlayer-test 0.30+ direct mode only loads the new v0.3 SDK layout and
cannot deploy it; genlayer-test 0.29.0 is the last legacy-layout
release. Its SDK resolver also follows genvm releases/latest, whose
current asset name breaks its downloader (404), so the GenVM SDK is
pinned to v0.2.16 via sdk_version below. First run downloads the
~206 MB GenVM bundle into ~/.cache/gltest-direct; later runs are
sub-second per test.

The shipped contract is deployed from a temp copy with two mechanical,
documented rewrites (the file in contract/ is never modified):
  1. header `py-genlayer:1jb45aa8ynh2a9c9xn3b7qqh8sm5q93hwfp7jqmwsfhh8jpz09h6` -> `py-genlayer:1jb45aa8...`, the real
     pre-v0.3 runner hash; direct mode cannot resolve the Studio
     `test` alias.
  2. `self.cases = TreeMap()` / `self.reputation = TreeMap()` lines
     removed: bare TreeMap() assignment in __init__ fails storage
     type-desc checking in direct mode (TreeMap storage is
     auto-initialised from the class annotations). If the contract
     drops those lines, this rewrite becomes a no-op.
"""

import hashlib
import json
from pathlib import Path

import pytest

CONTRACT_PATH = str(
    Path(__file__).resolve().parents[3] / "contract" / "dispute_court.py")

T0 = "2026-12-14T10:00:00Z"
DEPOSIT = 1000
BOND = 100  # 10% of DEPOSIT
JOIN_WINDOW = 86400        # 1 day
EVIDENCE_WINDOW = 172800   # 2 days

QUESTIONS = json.dumps([
    {"question": "Did the respondent deliver the agreed goods?",
     "weight": 50},
    {"question": "Were the goods delivered by the agreed date?",
     "weight": 30},
    {"question": "Did the claimant pay the agreed price in full?",
     "weight": 20},
])
TITLE = "Undelivered order"
SUMMARY = "Claimant says the paid order was never delivered or refunded."

CLAIMANT_URL = "https://github.com/example/order/issues/7"
RESPONDENT_URL = "https://example.com/receipts/order-7"
CLAIMANT_PAGE = ("Order tracker: parcel marked delivered on 12 December, "
                 "signed for at the respondent office reception desk.")
RESPONDENT_PAGE = ("Refund ledger: a full refund was issued to the "
                   "claimant on 13 December for order seven.")
CLAIMANT_STATEMENT = "The goods never reached me and no refund arrived."
RESPONDENT_STATEMENT = "The parcel was delivered and later refunded fully."


def addr_str(address) -> str:
    """Direct-mode addresses may be SDK Address objects or raw bytes."""
    if isinstance(address, (bytes, bytearray)):
        return "0x" + bytes(address).hex()
    return str(address)


class Court:
    """Thin driver: sets sender/value before every write, parses views."""

    def __init__(self, vm, contract, owner, claimant, respondent, stranger):
        self.vm = vm
        self.contract = contract
        self.owner = owner
        self.claimant = claimant
        self.respondent = respondent
        self.stranger = stranger

    # -- plumbing ---------------------------------------------------------
    def as_(self, sender, value=0):
        self.vm.sender = sender
        self.vm.value = value
        return self.contract

    def warp(self, iso):
        self.vm.warp(iso)
        # genlayer-test 0.29's warp refreshes sender/value but not
        # gl.message_raw["datetime"], which is what this contract reads
        # for deadlines. Sync it explicitly.
        import sys
        gl = sys.modules.get("genlayer.gl")
        if gl is not None and getattr(gl, "message_raw", None) is not None:
            gl.message_raw["datetime"] = iso

    def case(self, case_id):
        return json.loads(self.contract.get_case(case_id))

    def stats(self):
        return json.loads(self.contract.get_platform_stats())

    def reputation(self, party):
        return json.loads(self.contract.get_reputation(addr_str(party)))

    # -- mocks --------------------------------------------------------------
    def mock_evidence_pages(self, claimant_page=CLAIMANT_PAGE,
                            respondent_page=RESPONDENT_PAGE):
        self.vm.mock_web(r"github\.com/example/order/issues/7",
                         {"status": 200, "body": claimant_page})
        self.vm.mock_web(r"example\.com/receipts/order-7",
                         {"status": 200, "body": respondent_page})

    def mock_jury(self, answers, citations=None):
        """Mock the jury prompt. Appeal prompts contain 'appeal recheck';
        first-match wins, so callers clear mocks before re-mocking."""
        reply = {"answers": list(answers),
                 "reason": "Snapshots support these answers."}
        pattern = r"impartial juror"
        if citations is not None:
            reply["citations"] = citations
            pattern = r"appeal recheck"
        self.vm.mock_llm(pattern, json.dumps(reply))

    # -- lifecycle ------------------------------------------------------------
    def open_case(self, deposit=DEPOSIT, join_window=JOIN_WINDOW,
                  evidence_window=EVIDENCE_WINDOW):
        self.as_(self.claimant, deposit)
        case_id = self.contract.open_case(
            addr_str(self.respondent), TITLE, SUMMARY, QUESTIONS,
            join_window, evidence_window)
        return int(case_id)

    def join(self, case_id, deposit=DEPOSIT):
        self.as_(self.respondent, deposit)
        self.contract.join_case(case_id)

    def joined(self, deposit=DEPOSIT):
        case_id = self.open_case(deposit)
        self.join(case_id, deposit)
        return case_id

    def submit(self, case_id, side):
        if side == "claimant":
            self.as_(self.claimant)
            self.contract.submit_evidence(
                case_id, CLAIMANT_STATEMENT, json.dumps([CLAIMANT_URL]))
        else:
            self.as_(self.respondent)
            self.contract.submit_evidence(
                case_id, RESPONDENT_STATEMENT, json.dumps([RESPONDENT_URL]))

    def lock(self, case_id, side):
        self.as_(self.claimant if side == "claimant" else self.respondent)
        self.contract.lock_evidence(case_id)

    def both_filed_locked(self, deposit=DEPOSIT):
        case_id = self.joined(deposit)
        self.mock_evidence_pages()
        self.submit(case_id, "claimant")
        self.submit(case_id, "respondent")
        self.lock(case_id, "claimant")
        self.lock(case_id, "respondent")
        return case_id

    def ruled(self, answers=("C", "C", "R"), deposit=DEPOSIT):
        case_id = self.both_filed_locked(deposit)
        self.mock_jury(answers)
        self.as_(self.stranger)  # anyone may trigger the ruling
        self.contract.rule(case_id)
        return case_id

    def accept_both_and_settle(self, case_id):
        self.as_(self.claimant)
        self.contract.accept_ruling(case_id)
        self.as_(self.respondent)
        self.contract.accept_ruling(case_id)
        self.as_(self.stranger)
        self.contract.settle(case_id)


RUNNER_HASH = "1jb45aa8ynh2a9c9xn3b7qqh8sm5q93hwfp7jqmwsfhh8jpz09h6"
SDK_VERSION = "v0.2.16"


@pytest.fixture
def court(direct_vm, direct_deploy, direct_owner, direct_alice,
          direct_bob, direct_charlie, tmp_path):
    source = Path(CONTRACT_PATH).read_text()
    source = source.replace("py-genlayer:1jb45aa8ynh2a9c9xn3b7qqh8sm5q93hwfp7jqmwsfhh8jpz09h6",
                            "py-genlayer:" + RUNNER_HASH, 1)
    source = source.replace("        self.cases = TreeMap()\n", "")
    source = source.replace("        self.reputation = TreeMap()\n", "")
    deploy_path = tmp_path / "dispute_court.py"
    deploy_path.write_text(source)

    direct_vm.warp(T0)
    direct_vm.sender = direct_owner
    direct_vm.value = 0
    contract = direct_deploy(str(deploy_path), sdk_version=SDK_VERSION)
    return Court(direct_vm, contract, direct_owner, direct_alice,
                 direct_bob, direct_charlie)


def snapshot_hash(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()
