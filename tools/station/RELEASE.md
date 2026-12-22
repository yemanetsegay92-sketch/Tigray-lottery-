# YOAS Round 4 · Station release 2

**Installation and isolated testing only.** Never take live payments or use a practice export for a real draw.

The distributable is YOAS-Round4-Windows-x64.zip (73,726,233 bytes). The verified SHA-256 is `3C3AFDC9242412C8801FA10DB13C5E6820E7A4EA6A644FAB60883AFF8ECA5685`. Copy the ZIP only. The administrator's workstation and all four other client PCs should use the same build. Record which Windows login and station number belong to each installer. Do not distribute a configured Windows folder or browser profile.

## On the Toshiba and each new client test station

1. Use 64-bit Windows 10 or 11 with Windows PowerShell. Extract all files into an empty, short local path. For the first station build, stop the old worker first, use a **different extraction folder** and preserve the installed directory. Keep the same Windows user.
2. Run Check.cmd, then Install.cmd. It verifies 413 files, installs per user, and displays a private 24-character local administrator code once. Save it privately before closing. Treat the Windows profile as trusted. Only the installer should see the code. No global staff credential or private key is in the ZIP.
3. Use the desktop Start shortcut or Start.cmd. Choose Practice. For the laptop rehearsal, run the four sample orders, wait for four tickets, then stop and start again. Replaying those orders must leave four tickets. On a fresh station intended to test incoming phone submissions, use the unused fictional cards first. Do not send real receipts or test with payments.
4. Open Local test administrator, unlock and expand Previously Sold Tickets. Test with fictional data. Try a long ticket with leading zeros, then try the same number without the zeros. Only the first should save. Import UTF-8 CSV with the supplied template. Format ticket and phone cells as text before typing or opening in a spreadsheet. Dates are Gregorian YYYY-MM-DD in Ethiopia. Each group of 50 commits independently. If a group fails, reconcile the report before resuming. Earlier groups remain recorded.
5. Check Sales & draw eligibility. The export contains original eligible numbers, one per line, with no names or bank details. It includes historical and newly allocated tickets. It neither chooses nor saves a winner. Lock the administrator before leaving.
6. The Chrome 120+ extensions are optional for the sample run. Only use the approved test profile. Use Load unpacked with the installed reader directory shown by the dashboard. Use one approved direct chat per platform. To test the collector, use only a clean authorized receiving test PC and the adjacent collector directory. Do not install a second collector. Practice cannot take real bank evidence. Avoid the client receiver until separate commissioning.
7. Stop.cmd stops the local worker after work drains. It does not stop the Chrome collector. Reopen with Start and verify the same counts. After a power interruption sign in to the same Windows account. Re-pair authorized test tabs, check any unread messages and review receipts before re-entry. Never erase claims or the station identity to work around a failure.
8. Stop if any station has a different ZIP hash, an unexpected receiver or channel, duplicate tickets, unexplained credits, missing data after restart, or unrecognized extensions. Do not switch to live operations.

## Before using the shared system

The local administrator code is for a trusted Windows test profile. All five local practice databases are independent. Do not import client sales into them. The client subfolder supports separate offline workstation enrollment and disables live relay operation. Use only the public enrollment outputs as described in client/READ FIRST.txt.

The central changes are local source only. Central review and deployment, one shared database and private receipt store, actual staff accounts with two-factor authentication, five station authorizations, receiver and messaging validation and separate activation approval are pending. The trained administrator should import the real historical ledger once into the verified shared service. Reconcile historical sale count, payment references, dates, ticket labels and draw export against the original register before enabling any new sales. Keep the other lotteries unchanged. Live drawing remains disabled here.

## Evidence

- The local archive was extracted and installed with per-user shortcut creation suppressed during automated checks. The initial build was upgraded with an existing test ticket, credit data and claim intact. A reproducible rebuild matched the entire release file manifest.
- An isolated copy used separate loopback ports to avoid the existing PC worker. Desktop worker Start and Stop, administrator lock, employee denial, individual sale, 102 CSV sales across three batches, paging, export, repeated samples, encrypted persistence and restart passed.
- Disposable Chromium sessions used simulated Telegram, WhatsApp, imo and Google Messages pages and local OCR. Reconnect, matching, assisted drafts, duplicate blocking, V2 review and retries passed. This was not a live test on a client device.
- 16 isolated shared-service emulator tests, 14 domain and parser checks and 19 original collector regression tests passed. A simulated day of 10,000 requests with 100,000 synthetic customers yielded 8,200 distinct tickets and claims. This was a local serial exercise with simulated OCR and bank responses, not a forecast for the shared service.
- Private, read-only reprocessing of the existing transaction recognized the BOA debit and CBE BranchReceipt credit. Their references differ. No match, payment claim or ticket was created. Unresolved references must be reconciled independently. No paid verification, external deployment or customer reply occurred.
- Physical Toshiba and client Windows startup, extension pairing, real-device internet recovery, client staff sign-in and central synchronization remain unverified.
