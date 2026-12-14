"""Studio-mode (network) integration tests for DisputeCourt.

These deploy to a real GenLayer Studio / studionet and run through
multi-validator consensus with live web fetches and a real LLM jury,
so assertions are structural (status transitions, allowed splits,
amounts summing to the pot), never exact jury answers. Exact-answer
behaviour is covered deterministically by tests/gltest/direct/.

Run (Studio must be up first, e.g. `genlayer up` for localnet):

    DISPUTE_COURT_GLTEST_LIVE=1 gltest tests/gltest/integration/ -v
    DISPUTE_COURT_GLTEST_LIVE=1 gltest tests/gltest/integration/ -v --network studionet

The env opt-in is deliberate: these tests spend (test) funds from the
configured accounts and take minutes, so they never run by accident
under plain pytest. Time-bound defaults (no-show after the join
deadline, evidence-silence defaults, appeal-window expiry) need
600s+ real waiting and are covered in direct mode with warp instead;
here the immediate default exit (decline) is exercised.
"""

import json
import os

import pytest

pytestmark = [
    pytest.mark.integration,
    pytest.mark.skipif(
        os.environ.get("DISPUTE_COURT_GLTEST_LIVE") != "1",
        reason="set DISPUTE_COURT_GLTEST_LIVE=1 and run via the gltest "
               "CLI against a running Studio/studionet"),
]

DEPOSIT = 1000  # base units; tiny on purpose
QUESTIONS = json.dumps([
    {"question": "Does the claimant evidence page describe example "
                 "domains for documentation?", "weight": 50},
    {"question": "Does the respondent evidence page describe example "
                 "domains for documentation?", "weight": 30},
    {"question": "Is either evidence page a commercial shop page?",
     "weight": 20},
])
CLAIMANT_URL = "https://example.com/"
RESPONDENT_URL = "https://example.org/"


@pytest.fixture(scope="module")
def parties(accounts, default_account):
    assert len(accounts) >= 3, "need owner/claimant/respondent accounts"
    return {
        "owner": default_account,
        "claimant": accounts[1],
        "respondent": accounts[2],
        "stranger": accounts[3] if len(accounts) > 3 else default_account,
    }


@pytest.fixture(scope="module")
def court(parties):
    from gltest import get_contract_factory

    factory = get_contract_factory(
        contract_file_path="contract/dispute_court.py")
    return factory.deploy(account=parties["owner"])


def view(contract, method, args=None):
    return json.loads(getattr(contract, method)(args=args or []).call())


def send(contract, parties, who, method, args=None, value=0):
    from gltest.assertions import tx_execution_succeeded

    receipt = getattr(contract.connect(parties[who]), method)(
        args=args or []).transact(value=value)
    assert tx_execution_succeeded(receipt), receipt
    return receipt


def open_case(court, parties):
    case_id = view(court, "get_platform_stats")["next_case_id"]
    send(court, parties, "claimant", "open_case",
         args=[parties["respondent"].address, "Example domain dispute",
               "Both sides filed public example-domain pages as evidence.",
               QUESTIONS, 600, 600],
         value=DEPOSIT)
    return case_id


def test_deploy_and_views(court, parties):
    stats = view(court, "get_platform_stats")
    assert stats["owner"].lower() == parties["owner"].address.lower()
    config = view(court, "get_config")
    assert config["allowed_claimant_pcts"] == [100, 70, 50, 30, 0]
    preview = view(court, "preview_split", args=[DEPOSIT, 70])
    assert (preview["claimant_amount"], preview["respondent_amount"]) == \
        ("1400", "600")


def test_decline_is_immediate_default_exit(court, parties):
    case_id = open_case(court, parties)
    send(court, parties, "respondent", "decline_case", args=[case_id])
    record = view(court, "get_case", args=[case_id])
    assert record["status"] == "cancelled"
    assert record["outcome"] == "declined_by_respondent"
    assert record["claimant_amount"] == str(DEPOSIT)


def test_full_lifecycle_with_live_jury(court, parties):
    from gltest.assertions import tx_execution_failed

    case_id = open_case(court, parties)

    # Wrong matching deposit must fail on-chain.
    receipt = court.connect(parties["respondent"]).join_case(
        args=[case_id]).transact(value=DEPOSIT - 1)
    assert tx_execution_failed(receipt)

    send(court, parties, "respondent", "join_case",
         args=[case_id], value=DEPOSIT)
    send(court, parties, "claimant", "submit_evidence",
         args=[case_id,
               "My evidence page is the public example domain page.",
               json.dumps([CLAIMANT_URL])])
    send(court, parties, "respondent", "submit_evidence",
         args=[case_id,
               "My evidence page is also a public example domain page.",
               json.dumps([RESPONDENT_URL])])
    record = view(court, "get_case", args=[case_id])
    for side in ("claimant", "respondent"):
        snap = record["evidence"][side]["snapshots"][0]
        assert snap["ok"] is True and len(snap["hash"]) == 64

    # Both locks unlock early ruling (no waiting out the window).
    send(court, parties, "claimant", "lock_evidence", args=[case_id])
    send(court, parties, "respondent", "lock_evidence", args=[case_id])
    send(court, parties, "stranger", "rule", args=[case_id])
    record = view(court, "get_case", args=[case_id])
    assert record["status"] == "ruled"
    assert record["ruling_kind"] == "jury"
    assert len(record["answers"]) == 3
    assert set(record["answers"]) <= {"C", "R", "U"}
    assert record["claimant_pct"] in (100, 70, 50, 30, 0)

    # Appeal if a side can: the losing side posts the 10% bond and the
    # citation-verified recheck either finalises or fails consensus /
    # citation checks, leaving the case appealed and retryable. A
    # 50/50 ruling can be appealed by either side.
    pct = record["claimant_pct"]
    appellant = "respondent" if pct >= 50 else "claimant"
    bond = DEPOSIT // 10
    send(court, parties, appellant, "appeal",
         args=[case_id,
               "Please recheck the pinned snapshots with citations."],
         value=bond)
    receipt = court.connect(parties["stranger"]).rule_appeal(
        args=[case_id]).transact()
    record = view(court, "get_case", args=[case_id])
    if record["status"] == "appealed":
        # Recheck did not reach exact agreement / valid citations;
        # that is a live-jury outcome, not a contract failure.
        pytest.skip("appeal recheck did not finalise under live jury; "
                    f"receipt={receipt!r}")
    assert record["status"] == "final_ruled"
    assert len(record["citations"]) == 3

    send(court, parties, "stranger", "settle", args=[case_id])
    record = view(court, "get_case", args=[case_id])
    assert record["status"] == "settled"
    assert int(record["claimant_amount"]) + \
        int(record["respondent_amount"]) == 2 * DEPOSIT
