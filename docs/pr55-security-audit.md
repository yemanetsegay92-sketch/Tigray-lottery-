# PR 55 security audit and release gate

Baseline: `main` at `dffbc08` (merge of PR #54). This review did not deploy, merge, write production data, or call the live Check.et service.

## Security assessment

```json
{
  "score": 3,
  "summary": "Server-side financial transactions and default-off production gates are strong, but the shared Firebase Auth tenant leaves password-reset namespace separation dependent on operational controls until administrators move to a separate tenant/project and enroll MFA.",
  "findings": [
    {
      "check": "identity separation",
      "severity": "critical",
      "issue": "A verified administrator Firebase identity could previously call customer wallet APIs and register a wallet.",
      "recommendation": "Fixed at the API boundary and transactionally during registration. Keep the users collection admin-only and migrate admin identities to a dedicated Auth tenant/project."
    },
    {
      "check": "shared password reset",
      "severity": "major",
      "issue": "Customer and administrator email/password accounts still share one Firebase Auth tenant; the public Firebase reset endpoint cannot apply the Firestore role boundary.",
      "recommendation": "Before activation, move administrators to a separate Auth tenant/project, restrict its authorized domains and reset templates, and enroll MFA."
    },
    {
      "check": "session security",
      "severity": "major",
      "issue": "Admin API tokens were not checked for revocation or age and admin browser persistence was not session-scoped.",
      "recommendation": "Fixed with checkRevoked, session-age limits, browser session persistence, recent-auth password resets and refresh-token revocation. Enable ADMIN_MFA_ENFORCED only after every admin is enrolled."
    },
    {
      "check": "wallet deposit evidence",
      "severity": "major",
      "issue": "Wallet deposits accepted reference-only submissions and Check.et reference lookup instead of the original receipt.",
      "recommendation": "Fixed by private original-file upload, immutable final copy, local OCR/O-to-0 normalization and receipt-file-only provider verification."
    },
    {
      "check": "payment replay",
      "severity": "major",
      "issue": "The shared permanent paymentClaims ledger was checked only when crediting, allowing avoidable pending duplicates/provider attempts.",
      "recommendation": "Fixed with a transactional submission-time paymentClaims check; permanent consumption still occurs only in the atomic credit transaction."
    },
    {
      "check": "authorization and financial integrity",
      "severity": "minor",
      "issue": "Lottery Admin financial reads are lottery-scoped; all wallet mutation paths are server-only. General Admin remains intentionally able to manage customer deposits and balances.",
      "recommendation": "Retain emulator regression tests for cross-lottery reads and General-Admin-only credits, receiving accounts, refunds and settlements."
    }
  ]
}
```

## Implemented controls

- Customer APIs reject General Admin and Lottery Admin UIDs; wallet registration repeats the exclusion inside the Firestore transaction.
- Firestore rules treat `users` as admin-only, remove the `buyer` role, block Lottery Admin use of overlapping customer records, and keep all financial writes server-only.
- Wallet deposits require an original PDF/JPG/PNG/WebP, store the immutable private receipt, extract the CBE reference locally, and send only the original file plus the server-configured receiving account and expected amount to Check.et.
- Consumed references are rejected before provider use. A durable one-attempt record prevents repeated billable calls. 404, provider errors, ambiguous OCR and uncertain ownership remain manual review.
- Corroborated `duplicate`, `account_mismatch`, `receiver_mismatch`, and confirmed insufficient-amount responses are rejected with evidence but do not create a permanent payment claim. General Admin can reconcile and manually credit after independent review.
- Credit, permanent payment claim and ledger entry remain one idempotent transaction. Wallet purchases atomically debit, allocate tickets and create owner obligations. Refund and settlement history remain append-only.
- Production registration/deposit/purchase flags remain default-off and still require `WALLET_PRODUCTION_MUTATIONS_ENABLED=true` plus the individual capability flag.

## Existing-identity audit

No production identity or Firestore data was read or modified in this work. Before activation, run a read-only comparison of Firebase Auth UIDs/emails against `users`, `customerProfiles`, `walletAccounts`, and `walletCustomerIdentityClaims`. Report, but do not automatically delete or rewrite, any UID/email/phone appearing in both the admin and customer domains. Resolve each overlap through an approved migration to separate Auth identities.

## Test status

- Focused unit/security suite: 66/66 passed (wallet policy, verification eligibility, direct-payment regression, preview isolation, admin authorization).
- Full unit suite: 164/165 passed. One fixed test mock was updated for the new `auth_time` requirement. The remaining failure is the pre-existing nondeterministic local Tesseract fixture (`FT263194G90Q5` vs `FT263194G9Q5`), unrelated to the wallet changes.
- Firestore/wallet emulator suite is configured to include rules, concurrent wallet purchases, duplicate deposits, automatic credit, manual approval and direct-payment regressions. It could not start on this workstation because Java is absent and the JRE download failed at the TLS layer. This is a release blocker: do not activate production wallet registration or automatic deposit crediting until the complete emulator command passes in CI or a Java-enabled isolated environment.
- No live Check.et request was made.

## Activation blockers and remaining risk

1. Separate administrator Auth tenant/project and customer Auth tenant, or obtain an equivalent reviewed Identity Platform isolation design.
2. Enroll every administrator in MFA, test recovery, then enable `ADMIN_MFA_ENFORCED=true`.
3. Run the complete `npm run test:emulator` suite with Java and retain the results.
4. Confirm that Check.et provides a reliable payer-identity-to-customer binding. Without it, automatic deposits correctly remain manual review even when receiver and amount match.
5. Review the 24 dependency audit findings (6 high, 18 moderate) and upgrade without using a breaking forced update blindly.
6. Keep wallet production capability flags off until explicit activation approval.

I've set up prototype Security Rules to keep the data in Firestore safe. They are designed to be secure for strict administrator/customer separation, server-only financial mutations, least-privilege lottery access, and immutable replay/financial records. However, you should review and verify them before broadly sharing your app. If you'd like, I can help you harden these rules.
