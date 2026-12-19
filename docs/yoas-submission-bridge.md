# YOAS Milestone 4 | Restricted submission for test 222

**Purchases remain disabled.** This change adds a server implementation and isolated tests. It grants no authority to deploy, enable or submit a live purchase. The installed intake pilot, clipboard application, Telegram webhooks and buyer bot keep their existing behavior.

## Production implementation

Only **test 222** (`t7880Io8RCANex7Owlob`) at **10 ETB per ticket** is eligible. The normal desktop command starts intake alone. A separately authorized installation must opt in with `--submit-test-222`. No browser button or request parameter can grant access. Start and Stop control local polling. A request already sent to the server may finish after Stop. Revoking the server grant blocks further commits.

1. The webhook uses the existing secret, private sender list, business-account check and filters. During an approved window it tags new messages with a keyed identifier for the run, mailbox and device. Encrypted payloads and chunks for this window retain their original 24-hour expiry after acknowledgement. The queue removes them from delivery. The ordinary pilot still discards content on acknowledgement.
2. The paired desktop matches a receipt, a messaged name and an Ethiopian phone number, in any order. It drains pending messages first. Its HTTPS POST to `/api/customer/create-request` contains only the action `yoas-submit-test-222` and opaque source IDs. The device credential stays in the authorization header. The server refuses browser origins, extra fields, invalid IDs and unpaired requests. It sends back a status and either a review reason or a quantity and amount. No buyer link, proof token or download URL is returned.
3. The server decrypts the referenced originals, checks their identity, dates, conversation, flags and digest, and examines the full authorized batch for pending messages and omitted conflicts. A second distinct receipt, name or phone in the matching interval requires review even after a local close. The pilot accepts at most 20 selected parts and 100 events per grant. A larger batch needs manual review.
4. Existing OCR and PDF extraction run on server-held bytes. Only one reference and an exact, labelled principal amount of 10, 20, 30, 40 or 50 ETB qualify. The bridge reserves both content and transfer reference with server-only keyed identifiers under `yoasPurchaseLedger/{lotteryId}/yoasDesktopEvents`. These records share the existing event TTL. No raw customer identity is stored in these locks.
5. Firebase Admin writes the original to a random create-only incoming object. The upload uses CRC32C, a private cache directive and a one-time proof session. The token is created and consumed inside the server. The existing checkout validates metadata, size and file signature, finalizes the private copy and reads it back. A SHA-256 mismatch blocks the order. Finalized purchase evidence follows the existing checkout's access controls and retention policy. The 24-hour inbox limit applies to the intake copies and replay markers. It does not purge a committed purchase or its required evidence.
6. The checkout transaction rechecks the grant, message versions, receipt, active lottery, configured price, automatic approval settings, upload claim and reference locks. It writes a pending order and its normal verification queue entry together with the submission result. An uncertain attempt goes to review. A lost response can recover the committed result without resubmitting. The buyer bot receives no Telegram chat identity from this channel. **OCR never authorizes payment.** The existing Check.et and approval worker retain that decision.

## Activation prerequisites and rollback

Keep all purchase controls absent until explicit activation approval. Existing intake authorization alone is insufficient. Use one fresh run per authorized test, with fictional information and the one approved private test chat.

- The server requires the production environment, the current paired intake configuration, `YOAS_PURCHASE_ENABLED` equal to `true`, `YOAS_PURCHASE_TARGET` equal to the pinned ID, `YOAS_PURCHASE_CHAT_ID` exactly equal to the sole intake sender and a fresh 32-character lowercase hexadecimal `YOAS_PURCHASE_RUN`. Use the platform's private configuration. Never put credentials, chat IDs or run values in source or PRs.
- A trusted operator must independently issue `yoasPurchaseGates/{lotteryId}` using server credentials. It must contain `enabled` set to true, the pinned `lotteryId`, numeric `price` 10, matching `run`, the paired device fingerprint in `device`, the approved keyed intake mailbox in `mailbox`, and Firestore timestamps `opensAt` and `closesAt` no more than 24 hours apart. No client may write that grant. Messages from before the window or a different run cannot be used.
- Before activation, verify production Firestore rules, both existing TTL policies, bucket IAM and anonymous access denial, account and lottery settings, existing rate limits, provider readiness, real receipt layouts and provider data-handling approval. Review [private receipt storage](private-receipt-rollout.md). Preserve existing lifecycle policies. Only stage abandoned uploads for automatic deletion. Never apply the temporary-object policy to finalized proofs.
- To halt purchases, disable the grant first, stop the opted-in worker and remove the purchase configuration. Keep intake and the buyer bot unchanged. Reconcile attempted requests with existing checkout records before considering any retry.
- A server-only `yoasPendingProofs` marker precedes upload. Checkout removes it atomically. Failed uploads are cleaned immediately when possible. On startup and every 15 minutes the opted-in worker requests cleanup during authenticated polling. The server processes up to four expired markers per pass, fences each pending write, verifies session and generation, and excludes committed proofs. The deadline is five minutes. If the worker is offline or the feature is removed, inspect pending markers with an authorized operator before retirement. Cleanup resumes on the next eligible poll. Do not expire these markers independently of their objects.

## Local verification

Use a clean checkout with Node 24, Java 21, DejaVu Sans, ports 8080 and 9199 free and no production credentials. The first emulator suite runs the original isolated bridge and the new server path with synthetic messages, storage fixtures and simulated bank replies. The second uses the Firebase Admin SDK against local Firestore and Storage, with a separate deny-all test rules file. No cloud deployment is part of these commands.

```powershell
npm.cmd ci --ignore-scripts
npm.cmd test
.\node_modules\.bin\playwright.cmd install chromium
$env:YOAS_UI_TEST = '1'
npm.cmd run test:yoas
```

Omit Chromium and the UI flag for worker-only tests. The dashboard fixtures write `test-results/bridge-review.png` and `test-results/yoas-secure.png`. An intentional provider outage emits `connection_failed`. Optional desktop setup is described in the [intake guide](yoas-unattended-intake.md).

## Original isolated bridge

The earlier loopback-only simulator remains separate from the production implementation. Its synthetic transactions cover the following matrix.

| Fictional amount | Requested tickets | Simulated provider outcome | Emulator result |
| --- | ---: | --- | --- |
| 10 ETB | 1 | Service unavailable | No tickets. The lost checkout response reconciled once. |
| 20 ETB | 2 | Provider reported a different amount | No tickets |
| 30 ETB | 3 | Matched | 3 unique test tickets |
| 40 ETB | 4 | Duplicate reported | No tickets |
| 50 ETB | 5 | Matched | 5 unique test tickets |

The test asserts exactly five requests against the single fixture lottery, eight unique simulated ticket numbers and a next number of nine. Zero, fractional, unsupported, unclear or conflicting amounts require review. The deliberate provider outage produces a `connection_failed` entry in the test output.

The desktop preview is separate from the encrypted original. Telegram may compress photos, so send a document when source bytes matter. The intake limit is 8,000,000 bytes per file. The local archive limit is 32,000,000 bytes. Checkout supports PNG, JPEG and WebP up to 420 KiB and PDF up to 2 MiB. Larger files require review. The image OCR model uses English. Tigrinya message fields and amount labels in extracted text are covered. Fully Tigrinya scanned receipts still require validation.
