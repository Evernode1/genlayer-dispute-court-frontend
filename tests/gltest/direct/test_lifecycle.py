"""Direct-mode: deploy, open/join, evidence, rule, settle, pause."""

import json

from conftest import (
    BOND, CLAIMANT_PAGE, CLAIMANT_STATEMENT, CLAIMANT_URL, DEPOSIT,
    QUESTIONS, SUMMARY, TITLE, addr_str, snapshot_hash,
)


def test_deploy_views_and_config(court):
    stats = court.stats()
    assert stats["owner"].lower() == addr_str(court.owner).lower()
    assert stats["paused"] is False
    assert (stats["cases"], stats["next_case_id"]) == (0, 1)

    config = json.loads(court.contract.get_config())
    assert config["allowed_claimant_pcts"] == [100, 70, 50, 30, 0]
    assert config["max_questions"] == 8
    assert config["appeal_bond_bps"] == 1000

    preview = json.loads(court.contract.preview_split(DEPOSIT, 70))
    assert (preview["pot"], preview["claimant_amount"],
            preview["respondent_amount"], preview["appeal_bond"]) == \
        ("2000", "1400", "600", str(BOND))
    with court.vm.expect_revert("claimant_pct must be one of"):
        court.contract.preview_split(DEPOSIT, 60)


def test_open_case_locks_terms_and_validates(court):
    case_id = court.open_case()
    record = court.case(case_id)
    assert record["status"] == "open"
    assert record["claimant"].lower() == addr_str(court.claimant).lower()
    assert record["respondent"].lower() == addr_str(court.respondent).lower()
    assert record["deposit"] == str(DEPOSIT)
    assert [q["weight"] for q in record["questions"]] == [50, 30, 20]
    assert record["join_deadline"] > record["created_at"]

    # Same party both sides / zero deposit / too-short window / bad weights.
    court.as_(court.claimant, DEPOSIT)
    with court.vm.expect_revert("claimant and respondent must differ"):
        court.contract.open_case(addr_str(court.claimant), TITLE, SUMMARY,
                                 QUESTIONS, 86400, 86400)
    court.as_(court.claimant, 0)
    with court.vm.expect_revert("deposit out of range"):
        court.contract.open_case(addr_str(court.respondent), TITLE, SUMMARY,
                                 QUESTIONS, 86400, 86400)
    court.as_(court.claimant, DEPOSIT)
    with court.vm.expect_revert("join window must be between"):
        court.contract.open_case(addr_str(court.respondent), TITLE, SUMMARY,
                                 QUESTIONS, 60, 86400)
    bad_questions = json.dumps(
        [{"question": "Was it delivered on time?", "weight": 90}])
    with court.vm.expect_revert("weights must sum to exactly 100"):
        court.contract.open_case(addr_str(court.respondent), TITLE, SUMMARY,
                                 bad_questions, 86400, 86400)


def test_join_requires_named_respondent_and_exact_match(court):
    case_id = court.open_case()
    court.as_(court.stranger, DEPOSIT)
    with court.vm.expect_revert("only the named respondent can join"):
        court.contract.join_case(case_id)
    court.as_(court.respondent, DEPOSIT - 1)
    with court.vm.expect_revert("must match the claimant deposit exactly"):
        court.contract.join_case(case_id)

    court.join(case_id)
    record = court.case(case_id)
    assert record["status"] == "active"
    assert record["evidence_deadline"] == record["joined_at"] + 172800
    assert court.stats()["total_deposited"] == str(2 * DEPOSIT)


def test_evidence_snapshot_hash_pinned_replace_and_lock(court):
    case_id = court.joined()
    court.mock_evidence_pages()
    court.submit(case_id, "claimant")
    snap = court.case(case_id)["evidence"]["claimant"]["snapshots"][0]
    assert snap["ok"] is True
    assert snap["kind"] == "authoritative"  # github.com
    assert snap["excerpt"] == CLAIMANT_PAGE
    assert snap["hash"] == snapshot_hash(CLAIMANT_PAGE)

    # Re-filing replaces and bumps the version until locked.
    court.submit(case_id, "claimant")
    assert court.case(case_id)["evidence"]["claimant"]["version"] == 2
    court.lock(case_id, "claimant")
    with court.vm.expect_revert("your evidence is locked"):
        court.submit(case_id, "claimant")

    # Only parties may file; URLs must be public https.
    court.as_(court.stranger)
    with court.vm.expect_revert("only a party to the case"):
        court.contract.submit_evidence(
            case_id, CLAIMANT_STATEMENT, json.dumps([CLAIMANT_URL]))
    court.as_(court.respondent)
    with court.vm.expect_revert("evidence URLs must use https"):
        court.contract.submit_evidence(
            case_id, CLAIMANT_STATEMENT,
            json.dumps(["http://example.com/receipts/order-7"]))


def test_claimant_may_file_before_respondent_joins(court):
    case_id = court.open_case()
    court.mock_evidence_pages()
    court.submit(case_id, "claimant")
    assert court.case(case_id)["evidence"]["claimant"]["version"] == 1
    with court.vm.expect_revert("respondent must join before"):
        court.submit(case_id, "respondent")


def test_full_lifecycle_rule_accept_settle_reputation(court):
    # C/C/R on weights 50/30/20 = 80 points -> 70/30 split.
    case_id = court.ruled(("C", "C", "R"))
    record = court.case(case_id)
    assert record["status"] == "ruled"
    assert record["ruling_kind"] == "jury"
    assert record["answers"] == ["C", "C", "R"]
    assert record["points_x2"] == 160
    assert record["claimant_pct"] == 70
    assert record["outcome"] == "claimant_major"

    # Settle is blocked while the appeal window is open and unwaived.
    court.as_(court.stranger)
    with court.vm.expect_revert("appeal window still open"):
        court.contract.settle(case_id)

    court.accept_both_and_settle(case_id)
    record = court.case(case_id)
    assert (record["status"], record["claimant_amount"],
            record["respondent_amount"]) == ("settled", "1400", "600")

    rep = court.reputation(court.claimant)
    assert rep["as_claimant"]["opened"] == 1
    assert rep["as_claimant"]["won"] == 1
    assert rep["as_claimant"]["deposited"] == str(DEPOSIT)
    assert rep["as_claimant"]["received"] == "1400"
    rep_r = court.reputation(court.respondent)
    assert rep_r["as_respondent"]["joined"] == 1
    assert rep_r["as_respondent"]["lost"] == 1

    stats = court.stats()
    assert (stats["cases"], stats["joined"], stats["ruled"],
            stats["settled"], stats["total_paid_out"]) == \
        (1, 1, 1, 1, "2000")
    with court.vm.expect_revert("case is not ready to settle"):
        court.contract.settle(case_id)  # no double settlement


def test_settle_after_appeal_window_expires(court):
    case_id = court.ruled(("U", "U", "U"))  # 50 points -> 50/50
    assert court.case(case_id)["claimant_pct"] == 50
    court.warp("2026-12-17T10:00:01Z")  # past the 3-day appeal window
    court.as_(court.stranger)
    court.contract.settle(case_id)
    record = court.case(case_id)
    assert (record["claimant_amount"], record["respondent_amount"]) == \
        ("1000", "1000")


def test_pause_blocks_new_commitments_never_traps_funds(court):
    case_id = court.both_filed_locked()
    court.as_(court.stranger)
    with court.vm.expect_revert("only owner can pause"):
        court.contract.pause()
    court.as_(court.owner)
    court.contract.pause()
    with court.vm.expect_revert("paused for new cases"):
        court.open_case()

    # Ruling and settlement keep working while paused.
    court.mock_jury(("C", "C", "R"))
    court.as_(court.stranger)
    court.contract.rule(case_id)
    court.accept_both_and_settle(case_id)
    assert court.case(case_id)["status"] == "settled"

    court.as_(court.owner)
    court.contract.unpause()
    court.open_case()  # new cases work again
