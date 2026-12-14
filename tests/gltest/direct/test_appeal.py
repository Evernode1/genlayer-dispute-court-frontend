"""Direct-mode: bonded appeal with citation-verified recheck."""

from conftest import BOND

GROUNDS = "The pinned snapshots were misread by the first jury."

# Verbatim quotes from the mocked evidence pages in conftest.py.
CITE_C1 = {"side": "claimant", "url_index": 0,
           "quote": "parcel marked delivered on 12 December"}
CITE_C2 = {"side": "claimant", "url_index": 0,
           "quote": "signed for at the respondent office"}
CITE_R1 = {"side": "respondent", "url_index": 0,
           "quote": "full refund was issued to the claimant"}
CITE_NONE = {"side": "none", "url_index": -1, "quote": ""}


def appeal_and_recheck(court, case_id, appellant, answers, citations):
    court.as_(appellant, BOND)
    court.contract.appeal(case_id, GROUNDS)
    assert court.case(case_id)["status"] == "appealed"
    # Swap mocks: the appeal prompt also matches the first ruling's
    # generic jury pattern, and first match wins.
    court.vm.clear_mocks()
    court.mock_jury(answers, citations=citations)
    court.as_(court.stranger)
    court.contract.rule_appeal(case_id)
    return court.case(case_id)


def test_successful_appeal_refunds_bond(court):
    case_id = court.ruled(("R", "R", "R"))  # 0/100 against claimant
    record = appeal_and_recheck(
        court, case_id, court.claimant,
        ["C", "C", "U"], [CITE_C1, CITE_C2, CITE_NONE])
    # 50 + 30 + half of 20 = 90 points -> 100/0, a full-band move.
    assert (record["status"], record["claimant_pct"],
            record["appeal_succeeded"]) == ("final_ruled", 100, True)
    assert len(record["citations"]) == 3

    court.as_(court.stranger)
    court.contract.settle(case_id)
    record = court.case(case_id)
    assert (record["claimant_amount"], record["respondent_amount"]) == \
        ("2000", "0")
    assert court.stats()["total_bonds_forfeited"] == "0"  # bond refunded
    assert court.reputation(court.claimant)["as_claimant"]["appeals_won"] == 1
    assert court.stats()["appeals"] == 1


def test_one_band_move_is_enough_to_refund_bond(court):
    case_id = court.ruled(("C", "C", "R"))  # 70/30
    record = appeal_and_recheck(
        court, case_id, court.respondent,
        ["C", "R", "R"], [CITE_C1, CITE_R1,
                          {"side": "respondent", "url_index": 0,
                           "quote": "on 13 December for order seven"}])
    assert record["claimant_pct"] == 50  # exactly one band toward respondent
    assert record["appeal_succeeded"] is True


def test_unchanged_appeal_forfeits_bond(court):
    case_id = court.ruled(("C", "C", "R"))  # 70/30
    record = appeal_and_recheck(
        court, case_id, court.respondent,
        ["C", "C", "R"], [CITE_C1, CITE_C2, CITE_R1])
    assert record["claimant_pct"] == 70
    assert record["appeal_succeeded"] is False
    court.as_(court.stranger)
    court.contract.settle(case_id)
    assert court.stats()["total_bonds_forfeited"] == str(BOND)
    assert court.reputation(court.respondent)["as_respondent"]["appeals_lost"] == 1


def test_appeal_requires_exact_bond_party_and_no_waiver(court):
    case_id = court.ruled()
    court.as_(court.respondent, BOND - 1)
    with court.vm.expect_revert("appeal bond must be exactly"):
        court.contract.appeal(case_id, GROUNDS)
    court.as_(court.stranger, BOND)
    with court.vm.expect_revert("only a party to the case can appeal"):
        court.contract.appeal(case_id, GROUNDS)
    court.as_(court.respondent)
    court.contract.accept_ruling(case_id)  # waives own appeal right
    court.as_(court.respondent, BOND)
    with court.vm.expect_revert("appeal waived"):
        court.contract.appeal(case_id, GROUNDS)


def test_appeal_window_and_full_winner_and_once_only(court):
    case_id = court.ruled(("C", "C", "C"))  # 100/0 for claimant
    court.as_(court.claimant, BOND)
    with court.vm.expect_revert("already fully in your favour"):
        court.contract.appeal(case_id, GROUNDS)
    court.as_(court.respondent, BOND)
    court.contract.appeal(case_id, GROUNDS)
    with court.vm.expect_revert("only a ruled case can be appealed"):
        court.contract.appeal(case_id, GROUNDS)  # no second appeal

    case2 = court.ruled()
    court.warp("2026-12-17T10:00:01Z")  # past the 3-day appeal window
    court.as_(court.respondent, BOND)
    with court.vm.expect_revert("appeal window has closed"):
        court.contract.appeal(case2, GROUNDS)


def test_appeal_citation_must_be_verbatim(court):
    case_id = court.ruled(("R", "R", "R"))
    court.as_(court.claimant, BOND)
    court.contract.appeal(case_id, GROUNDS)
    court.vm.clear_mocks()
    court.mock_jury(
        ["C", "C", "C"],
        citations=[{"side": "claimant", "url_index": 0,
                    "quote": "this sentence is not in any snapshot"},
                   CITE_C1, CITE_C2])
    court.as_(court.stranger)
    with court.vm.expect_revert("not in the pinned snapshot"):
        court.contract.rule_appeal(case_id)
    assert court.case(case_id)["status"] == "appealed"  # unchanged, retryable
