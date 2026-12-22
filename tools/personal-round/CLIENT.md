> Superseded setup. Follow ../dan-mart/STATIONS.md for four operational PCs and optional support.

# Five-PC commissioning checklist

The preserved RC2 Windows ZIP and draft PR 67 remain the client path. Keep the personal Windows app and its reader separate. A passing personal test does not authorize client operations.

## Central setup before the visit

- Review and approve the server change separately. Retain the existing Vercel website, admin approvals endpoint, Telegram webhook registration, buyer bot and existing checkout. Keep every live gate closed during preparation. No client system should point to the personal SQLite app.
- Configure the shared server-owned Firestore database, private receipt Storage, deny-by-default rules, tested indexes, 24-hour intake expiry and chunk cleanup, durable claims, decision history, backups and restoration. Validate permissions with client credentials issued through an authorized process.
- Provision the tenant roster with eight distinct employee IDs and one administrator. Complete email verification, TOTP, revocation and least-privilege checks. Bind five independent station keys and a single owner for each channel. Never put secrets or staff accounts in the ZIP.
- Validate the exact approved private bank record and holder against the actual client device. Confirm receiver evidence, the lottery-specific account binding, bank timestamp cutover, ledger-first matching, approved Check.et credentials and fallback budget. Block conflicts and V2 failures for review. Confirm clean inventory, exact 2,500 ETB, six digits, randomized assignment and blocked public checkout for this lottery only.
- Verify the dedicated Telegram owner and connection independently of the former pilot. Pair the new encrypted mailbox and leave other webhook routes alone. Check authorization and actual browser layouts for messaging and receipt collection.
- Plan a separate isolated client staging test. The preserved RC2 relay targets the fixed client service and is not a personal rehearsal tool. Confirm finance, staff and receiving-device sign-off before asking for explicit go-live approval.

## On each PC

1. Verify ZIP SHA-256 against the release record, extract to a stable private path and run Check.cmd. Enroll under the intended Windows user. Register only the public key. Deploy only the matching authorized station record.
2. Assign PC1 to the client Telegram mailbox, PC2 to WhatsApp, PC3 to imo, PC4 to the sole authorized client collector and PC5 to staff operations. Use the original RC2 installation instructions for the authorized account and extension IDs. An existing differently bound collector is never reassigned.
3. After authorization use Start.cmd on assigned channel PCs and pair each tab. Open the shared staff inbox. Confirm channel heartbeats, incoming fictional samples, duplicate handling and alert review. Enable sign-in startup only after commissioning.
4. Test internet disconnect and recovery with an authorized staging system, then sign-out or power recovery on each physical device. Re-pair browser tabs after restart. Confirm only one station per channel and reconcile incomplete, missed and held orders. Acknowledge no failed bank event as paid.
5. For rollback close the server gate first, stop station delivery and reconcile pending intake and receipts. Preserve device data, audit history and claims. Keep unchanged lottery operations running independently.

The Windows worker, browser reader and server run independently of Codex after setup. Sign-in, account checks, tab pairing, unread reconciliation and employee-assisted return remain human responsibilities.
