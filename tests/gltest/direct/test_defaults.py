"""Direct-mode: default judgements -- no-show, decline/cancel, silence."""

from conftest import DEPOSIT

PAST_JOIN_DEADLINE = "2026-12-15T10:00:01Z"      # T0 + 1 day + 1s
PAST_EVIDENCE_DEADLINE = "2026-12-16T10:00:01Z"  # join(T0) + 2 days + 1s


def test_respondent_no_show_refunds_claimant(court):
    case_id = court.open_case()
    court.as_(court.stranger)
    with court.vm.expect_revert("join deadline has not passed"):
        court.contract.claim_no_show(case_id)

    court.warp(PAST_JOIN_DEADLINE)
    court.as_(court.respondent, DEPOSIT)
    with court.vm.expect_revert("join deadline has passed"):
        court.contract.join_case(case_id)  # too late to join

    court.as_(court.stranger)  # keeper-callable; refund goes to claimant
    court.contract.claim_no_show(case_id)
    record = court.case(case_id)
    assert record["status"] == "defaulted"
    assert record["outcome"] == "respondent_no_show"
    assert record["claimant_amount"] == str(DEPOSIT)
    assert court.reputation(court.respondent)["as_respondent"]["no_shows"] == 1
    assert court.reputation(court.claimant)["as_claimant"]["defaults_won"] == 1
    assert court.stats()["defaults"] == 1


def test_decline_and_cancel_refund_before_join(court):
    case_id = court.open_case()
    court.as_(court.claimant)
    with court.vm.expect_revert("only the named respondent can decline"):
        court.contract.decline_case(case_id)
    court.as_(court.respondent)
    court.contract.decline_case(case_id)
    record = court.case(case_id)
    assert (record["status"], record["outcome"],
            record["claimant_amount"]) == \
        ("cancelled", "declined_by_respondent", str(DEPOSIT))
    rep = court.reputation(court.respondent)["as_respondent"]
    assert (rep["declined"], rep["no_shows"]) == (1, 0)

    case2 = court.open_case()
    court.as_(court.claimant)
    court.contract.cancel_case(case2)
    assert court.case(case2)["outcome"] == "withdrawn_by_claimant"
    assert court.stats()["cancelled"] == 2


def test_no_cancel_or_decline_after_join(court):
    case_id = court.joined()
    court.as_(court.claimant)
    with court.vm.expect_revert("only an unjoined case can be cancelled"):
        court.contract.cancel_case(case_id)
    court.as_(court.respondent)
    with court.vm.expect_revert("case is not awaiting the respondent"):
        court.contract.decline_case(case_id)


def test_respondent_no_evidence_defaults_to_claimant(court):
    case_id = court.joined()
    court.mock_evidence_pages()
    court.submit(case_id, "claimant")
    court.as_(court.stranger)
    with court.vm.expect_revert("evidence deadline has not passed"):
        court.contract.rule(case_id)  # too early, not both locked

    court.warp(PAST_EVIDENCE_DEADLINE)
    court.as_(court.stranger)
    court.contract.rule(case_id)  # deterministic default, no jury mock needed
    record = court.case(case_id)
    assert record["ruling_kind"] == "default_respondent_no_evidence"
    assert record["claimant_pct"] == 100

    # Defaults cannot be appealed and settle immediately.
    court.as_(court.respondent, 100)
    with court.vm.expect_revert("default judgements cannot be appealed"):
        court.contract.appeal(
            case_id, "I was away and missed the evidence deadline.")
    court.as_(court.stranger)
    court.contract.settle(case_id)
    record = court.case(case_id)
    assert (record["claimant_amount"], record["respondent_amount"]) == \
        ("2000", "0")
    assert court.reputation(court.respondent)["as_respondent"]["defaults_lost"] == 1


def test_claimant_no_evidence_defaults_to_respondent(court):
    case_id = court.joined()
    court.mock_evidence_pages()
    court.submit(case_id, "respondent")
    court.warp(PAST_EVIDENCE_DEADLINE)
    court.as_(court.stranger)
    court.contract.rule(case_id)
    record = court.case(case_id)
    assert record["ruling_kind"] == "default_claimant_no_evidence"
    assert record["claimant_pct"] == 0
    court.contract.settle(case_id)
    assert court.case(case_id)["respondent_amount"] == "2000"


def test_neither_side_files_splits_evenly(court):
    case_id = court.joined()
    court.warp(PAST_EVIDENCE_DEADLINE)
    court.as_(court.stranger)
    court.contract.rule(case_id)
    record = court.case(case_id)
    assert record["ruling_kind"] == "default_both_no_evidence"
    assert record["claimant_pct"] == 50
    court.contract.settle(case_id)
    record = court.case(case_id)
    assert (record["claimant_amount"], record["respondent_amount"]) == \
        ("1000", "1000")
    assert court.reputation(court.claimant)["as_claimant"]["even"] == 1


def test_evidence_deadline_enforced(court):
    case_id = court.joined()
    court.mock_evidence_pages()
    court.warp(PAST_EVIDENCE_DEADLINE)
    with court.vm.expect_revert("evidence deadline has passed"):
        court.submit(case_id, "claimant")
