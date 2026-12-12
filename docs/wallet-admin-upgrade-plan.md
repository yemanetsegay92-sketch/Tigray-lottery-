# Tigray Lottery upgrade (22 November 2026) — draft specification

## Agreed scope
- Customers may register for free, verify phone, and hold one wallet balance shared across all lotteries of **the same company**.
- First and later deposits minimum **100 ETB**. Only General Admin can approve or reject deposits. Open the original receipt and independently verify the completed CBE transfer, receiving account, exact ETB amount, reference and date before confirming approval once. The Check.et diagnostic is optional, may be billable, and does not approve anything. Record a reason when rejecting.
- Wallet purchases instantly approve and assign tickets when balance and lottery capacity suffice; no bank-to-lottery-admin transfer occurs. Atomically debit customer, issue tickets, record immutable ledger and owner obligation. Idempotency and concurrency must prevent negative balance or double issuance.
- General Manager settles any owner/lottery obligation at any time, with partial payments and bank-transfer evidence; Lottery Admin views read-only balances and settlements.
- Each new lottery can choose `standard` (default RF, image/PDF, or both) or `reference_only` (RF required, no uploads); old lotteries remain standard.
- Redesign both admin workspaces as one active section at a time with lazy querying. Default General Manager overview; default Lottery Admin pending payments.
- **No tax reporting module** until government rules are official; Telegram feature work is out of scope for this chat.

## Financial engineering requirements before launch
- Use verified Firebase Auth customer identity and authenticated server-only writes. No client balance edits.
- Use integer santim, permanent double-entry or equivalent immutable wallet ledger, ledger idempotency keys, balance reconciliation and never delete ledger during lottery cleanup.
- Deposits, direct ticket payment and wallet credits share the permanent bank-reference claim namespace. A bank reference may be consumed once across ALL methods and lotteries, never double credited.
- For auto deposit: require an original receipt with one clear CBE reference and strict Check.et verification of completed payment to the dedicated wallet account captured at submission, exact ETB amount, date and matching reference. A masked account requires an authorized provider match against the full configured number; matching trailing digits alone are not proof. Reject confirmed duplicates, wrong receivers or insufficient ETB payments. Hold uncertain or overpaid results for manual review. Unreadable receipts are not submitted.
- Use the direct lottery date policy for automatic deposits: the request and the bank payment must both be on or after the independent `WALLET_CBE_AUTO_DEPOSIT_START_AT` cutover; the bank payment must have a valid date, no more than five minutes in the future. There is no rolling seven-day limit on the automatic path. Manual review is unchanged.
- A strict HTTP 422 `account_mismatch` from the original submitted file may have no bank date or may return a different receipt ID. Only that explicit, non-contradictory response can reject without a matching provider reference or date, and only for a post-cutover submission. The server binds the response to the original file hash, the extracted reference, and the wallet receiving account, then rechecks that binding and records evidence and audit data in the rejection transaction. The provider's different reference is never used to claim a payment or credit a wallet.
- Wallet purchase is one Firestore transaction checking funds and lottery capacity, writing debit, unique ticket allocation, public status and owner-sale obligation. Repeated request ID returns same result, never second debit.
- General Manager can control payouts without changing buyer balance; partial settlements and full audit trails.
- Keep company money separate from personal funds and confirm regulatory/payment-provider eligibility before accepting live wallet deposits.

## Integration and acceptance gates
- Firestore emulator tests for concurrency, deposit threshold, duplicate RF cross-flow, fund ownership, race conditions, partial owner settlements and full rules isolation.
- Browser tests on actual admin roles and devices including lazy network queries and session expiry.
- Mocked provider tests first; live provider receiver verification only with explicit authorization.
- Load tests and alerts in isolated environment. Preserve production payments and rollback path.
- **Do not merge or activate wallet until backend, front-end, rules, auth and financial tests all pass.**

## Implementation status
This branch now includes free Firebase Phone Auth registration, a company-scoped wallet account, authenticated customer wallet routes, a 100 ETB deposit floor, permanent cross-flow bank-reference claims, atomic/idempotent wallet purchase and ticket assignment, refunds, owner obligations, partial General Manager settlements, read-only Lottery Admin finance views, RF-only/standard creation choice, and lazy single-workspace dashboards. Client Security Rules deny every wallet balance and financial-history write.

Both methods permit legitimate third-party deposits without a payer-name match or payer identity binding. Keep receipts private until deposits are credited. Handle receipt misuse disputes without deleting claims or rewriting financial history. Do not enable `WALLET_AUTO_DEPOSITS_ENABLED` without a separate activation decision documenting residual risk, provider authorization, receiver-account controls, reconciliation and dispute handling. This does not change direct lottery payments.

### Automatic verification reliability

The request still waits for OCR and Check.et. Reusing the existing receipt bytes and returning the deposit snapshot with the attempt claim avoids another Storage download or Firestore read. The route has a 60-second [Vercel function limit](https://vercel.com/docs/functions/configuring-functions/duration); the receipt fetch has a 25-second provider timeout, so a slow OCR or provider response can still leave a submitted deposit pending. A recorded attempt without an outcome must be reconciled, not retried against Check.et.

Before increasing volume, measure submission latency and pending attempts. If needed, return the saved deposit immediately and move Check.et into a durable, wallet-only queue with leases, alerts for stale attempts and persisted results. Resume decisions from saved results; never retry an ambiguous paid lookup automatically or replace the original receipt. Do not reuse or alter the direct lottery queue.

All wallet mutations are disabled by default in production. Authorization requires `WALLET_PRODUCTION_MUTATIONS_ENABLED=true` plus the operation flag (`WALLET_REGISTRATION_ENABLED`, `WALLET_DEPOSITS_ENABLED`, `WALLET_PURCHASES_ENABLED`, `WALLET_REFUNDS_ENABLED`, or `WALLET_SETTLEMENTS_ENABLED`). Preview may mutate only a `demo-*` Firestore emulator project or the exact `WALLET_STAGING_PROJECT_ID` when `WALLET_STAGING_MUTATIONS_ENABLED=true`; it cannot mutate production. General Manager deposit and settlement reviews record immutable receiver, owner, amount, reference, transfer date, reviewer and review-note evidence. Browser verification booleans are not accepted.

Unit and responsive browser layout checks have been executed locally. Full Auth/Firestore emulator, authenticated role-browser, isolated load, production-compatibility and rollback drills remain required before merge. Production payments remain disabled and unchanged.
