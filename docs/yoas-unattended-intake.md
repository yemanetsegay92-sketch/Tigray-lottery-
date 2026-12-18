# YOAS unattended intake · Restricted pilot

This is a separate extension to PR #63. It is **off by default**. A code review, deployment approval, verified test identities and a real closed-browser acceptance run are separate steps. Do not use live customer data. Only one personal sender is authorized for the live test. Multiple conversations are exercised locally.

## Delivery and privacy boundaries

1. The existing admin webhook checks the Telegram secret before routing business updates. Only a production deployment with an explicit enable flag may use the queue. For an allowlisted private chat, the sender must match the chat and the live [business connection](https://core.telegram.org/bots/api#getbusinessconnection) must be enabled and owned by the configured Yoas account. The pilot ignores outgoing, bot, forwarded, protected and command messages. It makes read-only Telegram requests to resolve the connection and fetch selected files. There is no Telegram polling or webhook setup in this code.
2. The pilot consumes its assigned chats silently before the legacy demo expiry check, including commands. Keep the existing demonstration chat outside the pilot while the meeting demo is needed. Other chats still follow the existing PR #63 behavior and deadline. The buyer webhook, ordinary admin commands, payment paths, lottery records and ticket logic are unchanged.
3. Only extracted fields, review flags, message identity, time and selected image bytes enter the encrypted queue. Names use a heuristic, so dedicate the entire allowlisted chat to fictional tests. Never put a mixed-use private conversation on the list. The queue has no raw update log. HMACs hide the conversation and message IDs. Timing, ciphertext size, part count and delivery state remain observable to database administrators.
4. Server-only Firestore paths use `yoasDesktopMailboxes/{box}/yoasDesktopEvents/{id}/yoasDesktopChunks/{part}`. The event and numbered chunks use AES-256-GCM with a fresh nonce and authenticated document path, version, expiry and part. Image pieces are at most 500,000 bytes. Writes and duplicate checks run in transactions. Stored message keys include the owner, connection, chat and Telegram message ID. Dropped webhook acknowledgements are safe to retry.
5. One paired PC requests `next`, `chunk` and `ack` over HTTPS from `https://www.tigraylottery.com/api/telegram/desktop-intake`. The server checks the device fingerprint and current tester list on each operation. The client checks image hashes and atomically replaces its encrypted local snapshot before acknowledging. A lost ACK can trigger redelivery. The local message ledger prevents double processing. The server clears acknowledged payloads and keeps opaque replay markers until expiry. An edit or deletion replaces the original with a versioned withdrawal so a stale ACK cannot erase it. This depends on Telegram delivering those update types.
6. The desktop worker runs independently of both Telegram Web and the local dashboard tab. The dashboard requires a random loopback session key. Screenshots are normalized on Windows and phones are masked by default. The original clipboard tool remains available only on explicit request. See the [desktop guide](../tools/yoas-desktop/README.md) for startup, limits and the live checklist.

## Provision only after approval

Keep Telegram registration and the existing Vercel alias unchanged. Confirm the deployment baseline and existing demo schedule before enabling anything. Verify the admin bot identity, registered URL and relevant business update subscriptions with a trusted, read-only [getWebhookInfo](https://core.telegram.org/bots/api#getwebhookinfo) check. Keep all identifiers and credentials private. If the registration needs changes, stop for distinct approval. **Never invoke the existing setup endpoint to inspect configuration.** It registers the webhook and drops pending updates.

Use the current deployment's existing Firebase Admin credentials, admin bot token and admin webhook secret. The desktop receives none of those. Do not use buyer credentials. Confirm that request headers, bodies and Telegram file URLs are excluded from diagnostics, proxy logs and tracing. Keep secrets in production-only protected settings. Do not use public build variables, source files, a PR, screenshots or chat for secret transfer.

| New protected setting | Provisioning |
| --- | --- |
| `YOAS_OWNER_ID` | Verified positive numeric Telegram user ID of the receiving business account. A phone number, bot ID or username cannot substitute. |
| `YOAS_TEST_CHAT_IDS` | Positive numeric private sender IDs, separated by commas. Begin with the one approved personal test chat. There is no wildcard. The implementation caps this list at ten. |
| `YOAS_QUEUE_KEY_HEX` | Generate 32 independent random bytes in a trusted secret manager and encode as 64 lowercase hex characters. Keep stable until all prior messages expire or drain. Changing it changes mailbox IDs and encryption keys. |
| `YOAS_DEVICE_SHA256` | Lowercase SHA-256 hex fingerprint from **Pair.cmd** on the receiving Windows profile. Only the fingerprint is configured on the server. The worker sends the random credential over HTTPS for each authenticated request. |
| `YOAS_INTAKE_ENABLED` | Set to `true` only for the approved production pilot, after the controls below are verified. All other values leave the new channel disabled. |

- Verify Firestore's default-deny client rules cover these new paths. Grant no web, mobile or buyer access. Confirm there is no public route to the local store. Retain single-field indexing on `sort`. No lottery schema migration is needed.
- Enable and verify **two Firestore TTL policies** on the timestamp field `expiresAt`, one per collection group `yoasDesktopEvents` and `yoasDesktopChunks`. Deleting a parent does not delete its subcollections. Confirm policy activation before enabling intake. Firestore reads, writes and TTL deletions incur usage. At idle the paired PC polls every ten seconds, about 8,640 requests per day and one query per authorized chat per poll.
- The delivery cutoff is exactly 24 hours after the original Telegram timestamp. An expired head is also removed on active polling. Local rows expire from the first submitted item. Windows cleanup runs on access, while running and on restart. Firestore [TTL cleanup](https://firebase.google.com/docs/firestore/ttl) runs asynchronously and can leave encrypted bytes past the cutoff. This is a 24-hour access limit. It cannot guarantee physical erasure at the exact second on a powered-off PC or in Firestore. Review applicable backups and retention requirements before admitting any real data.
- Deploy the approved commit only after confirming that it contains no unrelated operational changes. Check the existing webhook again without altering it. Verify **Connected** and a fresh sync timestamp. Follow the [live acceptance checklist](../tools/yoas-desktop/README.md#acceptance-checklist). Keep Telegram Web closed without signing out, use the approved phone sender and fictional material, and verify the receiving PC needs no action during capture.
- To suspend the pilot, disable the feature and roll out that configuration or revert to the known previous deployment. Stop the desktop worker, revoke the fingerprint and clear local test data when retiring the device. Keep both TTL policies until all encrypted records and replay markers expire. No webhook replacement or buyer changes are needed. Revoking a tester immediately prevents subsequent fetches once the new configuration is active. Previously downloaded data follows the local retention policy.

## Repeat the isolated tests

Use Node 24, Java 21 and the pinned dependencies in this checkout. Use an empty local emulator on port 8080. The integration script refuses other project IDs and hosts. It uses generated secrets and a stub for Telegram. No real bot, Vercel project, connected Telegram session or production database is needed.

```powershell
npm.cmd ci --ignore-scripts
node --test tools/test-yoas.cjs tools/test-telegram-chat-demo.cjs
$env:CI = 'true'
.\node_modules\.bin\firebase.cmd --config firebase.emulator.json --project demo-yoas-intake emulators:exec --only firestore "node --test tools/test-yoas-emulator.cjs"
```

For optional dashboard checks, install the matching Playwright Chromium build and set `$env:YOAS_UI_TEST='1'` before the emulator command. Set `$env:YOAS_RECORD='1'` as well to record `test-results/yoas-rehearsal.webm`. The recording adds a simulation label to the header. All data enters through the webhook test server. The separate headless test receives and stores the first two complete submissions before any dashboard opens. The UI test toggles sync, checks both languages, confirms phone masking and loads the normalized screenshot. On Windows the suite uses real DPAPI and Windows image normalization. Other platforms use a test decoder and skip the Windows credential test.

Run `npm.cmd test` for the wider repository checks. The existing receipt OCR fixture renders with DejaVu Sans and depends on that font being available to the test process.
