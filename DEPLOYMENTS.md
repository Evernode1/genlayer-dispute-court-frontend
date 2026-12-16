# Deployments — contract to address pairing

One contract is submitted: **DisputeCourt** (`dispute_court.py`, class
`DisputeCourt`, no constructor arguments). There is no second contract.

| Contract source | Deployed address (GenLayer Studionet) | Status |
| --- | --- | --- |
| `contract/dispute_court.py` | `0xc794Bc6FEAFa7136f6EE09ceaf32ec040F1110b4` | **Current / submitted deployment** |
| `dispute_court.py` (repository root) | `0xc794Bc6FEAFa7136f6EE09ceaf32ec040F1110b4` | Byte-identical duplicate copy of `contract/dispute_court.py` (same SHA-256 `597bd3098ec1fcca0b982bedecd6d5020315a75c2b8de78da637dbcf75a89d04`); not a separate contract, no separate deployment |

Notes for reviewers:

- The deployment at `0xc794Bc6FEAFa7136f6EE09ceaf32ec040F1110b4` was made
  from this exact contract logic. The only difference between the file used
  at deploy time and the submitted copies is three comment lines that point
  to `README.md`/`DECISIONS.md` instead of `docs/...`; no code, storage, or
  method differs.
- `dispute_court_helper.html` is a static helper page, not a contract; it
  has no deployment. It now lists the same current address above.
- `tests/` files are tests, not contracts; they have no deployments.
- Earlier test deployments used during development are superseded and are
  not part of this submission; the only address to review is
  `0xc794Bc6FEAFa7136f6EE09ceaf32ec040F1110b4` on Studionet.
- Frontend (separate repo `Evernode1/genlayer-dispute-court-frontend`)
  reads/writes this same address via `VITE_CONTRACT_ADDRESS`.
