"""Direct-mode validator equivalence checks.

Direct mode runs the leader function and captures the validator.
run_validator() re-runs that validator; swapping mocks first simulates
a validator that fetched a changed page / got different LLM answers.
Exact agreement is required, so any difference must reject.
"""


def test_snapshot_validator_agrees_on_same_page(court):
    case_id = court.joined()
    court.mock_evidence_pages()
    court.submit(case_id, "claimant")
    assert court.vm.run_validator() is True


def test_snapshot_validator_rejects_changed_page(court):
    case_id = court.joined()
    court.mock_evidence_pages()
    court.submit(case_id, "claimant")
    court.vm.clear_mocks()
    court.mock_evidence_pages(
        claimant_page="Edited page: nothing was ever delivered here.")
    assert court.vm.run_validator() is False


def test_jury_validator_agrees_on_same_answers(court):
    court.ruled(("C", "C", "R"))
    assert court.vm.run_validator() is True


def test_jury_validator_rejects_disagreeing_answers(court):
    court.ruled(("C", "C", "R"))
    court.vm.clear_mocks()
    court.mock_jury(("R", "R", "R"))
    assert court.vm.run_validator() is False


def test_unfetchable_evidence_rejected(court):
    case_id = court.joined()
    # Empty rendered body -> snapshot ok=False for the only URL.
    court.mock_evidence_pages(claimant_page="")
    with court.vm.expect_revert("no evidence URL could be fetched"):
        court.submit(case_id, "claimant")
    assert court.case(case_id)["evidence"]["claimant"]["version"] == 0
