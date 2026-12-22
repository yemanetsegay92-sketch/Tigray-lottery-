> Archived RC2 test results. For new installations use STATIONS.md and the release 3 ZIP.

# Dan Mart Round 4 | Installation decision

**December 22, 2026 · RC2 installation candidate · live purchases blocked**

The December 23 operating date requires separate acceptance. No job opens the lottery on a date. No production server, identity, lottery record, Telegram registration or live browser storage was changed. The existing unpacked collector source received a reversible update. Its signed-in profile was not reloaded or paired. This branch is based on fed6939. Automatic deployment is disabled for the branch.

## Installation scope

The exclusive target is `dan-mart-round-4`. A ticket costs 2,500 ETB. The sole receiving account is the client's CBE account ending 8013, held by DAN MART. Both verification paths use the full server-side account from private DM4_CBE_ACCOUNT configuration checked against the activation and station binding. Check the full number directly against the client record before installation. Do not use the existing collector's historical credits as acceptance evidence.

| Area | Local result | Required before operations |
|---|---|---|
| Inventory | Sparse Fisher–Yates draw with a server random integer, numeric ticket ID and six-digit display. The full local draw yielded 100,000 unique values. Six parallel purchases with two replays produced six tickets in Firestore emulation. | Confirm a clean inventory with no legacy sales or counter adjustments. The shared counter represents stock consumed. Never infer the next ticket from it. |
| Payment | One ticket for one complete and unused payment of exactly 250,000 santim. One immutable global payment claim, the ticket, order and audit commit together. | Confirm bank identity and time, private receipt storage, Check.et account checks and authorized payment evidence with the client. The tests used no live payment or billable provider request. |
| Operator access | Eight distinct employee slots plus one administrator, tenant authentication, revocation check and TOTP. Five station keys and one owner per channel. One server inbox. | Provision actual identities and five Windows stations. Manual access is identity-based. Station signatures protect automated events. A physical-PC restriction for staff logins would also require managed endpoint controls. |
| Telegram | Dedicated queue with separate pairing and encryption, retained business webhook and no buyer bot changes. Fourteen synthetic first-time senders shared one account mailbox with distinct conversation and message identities. | Verify the dedicated authorized owner and connection, test with Telegram Web closed and confirm new-sender delivery. The separate pilot retains its explicit allowlist. |
| WhatsApp and imo | Updated the 6.1.1 reader to 6.2.0 for automatic ingestion from open, paired direct chats. Isolated browser fixtures captured image, name and phone and ignored an outgoing bubble. Missing stable IDs go to review. | Verify the live web layouts, permitted use and account binding. Neither all unopened conversations nor full-resolution originals are guaranteed. Pair the tab again after reload or restart. Do not promise unattended inbox coverage. |
| Collector | Upgraded the 0.3.1 unpacked source to 0.3.2 with opt-in relay and retained receipt retries. A disposable Chromium profile loaded that actual folder. The original observer processed synthetic SMS, a mock bank response and a failed V2 receipt. | Pair only the authorized receiving phone. Confirm actual formats, time zone and status. Legacy or v2 responses with partial data cannot independently authorize a sale. v2 retrieval remains unverified. |
| Exceptions | Staff can submit originals and complete missing fields on the right thread. Administrator can hold, reject, resume eligible unfinished verification, resolve gaps and acknowledge late alerts. | Reconcile unread badges, offline periods and unsubmitted messages against the source apps. Unobserved messages have no guaranteed identity. No unverified approval override or customer reply is included. |

## Inactive server installation

1. Review the changes in isolation and deploy only after approval. Run the existing server as a unit with its functions, browser assets and Firestore rules. No new Vercel function or webhook registration is needed. The additional staff page is `/admin/dan-mart`. The POST action is `dan-mart` on the existing admin approvals endpoint.
2. Inspect storage policy and backups with the authorized operator. Require private original receipts under `payment-proofs/dan-mart-round-4/`. Verify no anonymous object access, listing or write permission. Verify rollback and recovery of server-owned records. The existing catalogue is publicly readable by design. Hidden status removes the listing, but a published catalogue document is not private. Keep the installation plan offline until publication of the receiving instructions is approved.
3. Use the staff workflow below to prepare nine individual identities in the existing isolated administrator authentication tenant with TOTP and protected recovery. Do not grant general lottery roles merely to let employees use this page. Collect UIDs and public station keys through the approved administrator. Never put a password, ID token, API key, seed or personal chat ID into the repository.
4. Supply the approved full account to the installer privately using DM4_CBE_ACCOUNT. No default number ships in this repository. Run `node tools/dan-mart/prepare.cjs --template` to obtain the offline roster layout. Keep the completed input outside the web root. Assign each channel once to one of five station public keys. Use a different random 64-character lowercase hexadecimal route identifier for each verified receiving identity. Use the IDs from Chrome for the installed extensions. An empty fifth station can use the staff UI. Run `node tools/dan-mart/prepare.cjs INPUT_FILE NEW_PRIVATE_DIRECTORY`. It validates the roster and creates five disabled station records and a private disabled server plan. No cloud credentials are needed by this utility.
5. Check for pre-existing documents under the target ID, including any inventory, tickets, requests or claims. Stop on collision. The authorized installer must use a create-only transaction for the three planned server records, add a server creation timestamp to the lottery and audit the installation. Never overwrite an existing lottery or import an entire configuration collection. Existing settings and non-Dan Mart accounts stay intact.
6. Check baseline server security configuration, TOTP isolation, OCR availability, CBE global switch, provider configuration and launch cutover without changing any shared switch. Telegram requires dedicated DM4_TELEGRAM_OWNER_ID, DM4_TELEGRAM_DEVICE_SHA256 and DM4_TELEGRAM_QUEUE_KEY_HEX. For restricted testing set DM4_TELEGRAM_CHAT_IDS. For the independently authorized client owner set DM4_TELEGRAM_MODE to account, omit the chat list and supply the SHA-256 of the approved business connection in DM4_TELEGRAM_CONNECTION_SHA256. Account mode rejects the legacy owner, incorrect or disabled connections, groups, outgoing messages and bots. Keep DM4_TELEGRAM_ENABLED and DAN_MART_ROUND_4_LIVE off. Keep the 24-hour event and chunk TTL policies. Never reuse Test 222 secrets or send its test messages to this lottery.
7. Follow INSTALL.md at each workstation. Validate account ownership, stable chat IDs and the exact authorized CBE thread. The code uses a workstation signature and explicit administrator attestation of verification. It does not remotely attest a physical phone or prove the authenticity of a screenshot. The receiving phone and operator must be verified independently. The station must not be used as the source of its own approval.
8. Record the client-authorized verification reference, time, workstation public key, expected account and reviewer in the private installation audit. Check real evidence and conduct a supervised end-to-end verification before any live cutover. A copied expected binding is not evidence of a payment. Verify the production receipt policy, provider response shape, duplicate flags and claim behavior. Test the web apps on both authorized senders. Test missed messages, internet loss, full Windows reboot, staff sign-out, workstation key revocation and rollback. No live action in this checklist is authorized by this release candidate.

### Release hold and rollback

There is no activation endpoint in the package. A future authorized release needs a separately approved server change, active lottery and automatic approval activation, verified device binding, installation acceptance, verified timestamp and a new explicit cutover. Fail closed on any mismatch. After applying a station key rotation, reverify its binding. Preserve all earlier claims. No automatic date switch is installed.

For a stop, pause the private control record first. Disable the dedicated live and Telegram switches, hide the target and disable only its activation. Stop the station processes. Keep the legacy buyer bot, other activations, CBE collector and web checkout running. The final transaction checks activation again. An in-flight external verification may still return. Reconcile it from its recorded attempt before resuming. Never replay a verification with unknown outcome.

## Matching, evidence and audit

- Group by channel, receiving identity and an opaque conversation identifier. A stable message identity suppresses replay. A 30-minute window limits matching. Conflicting data, identity uncertainty, edited content or uncertain originals require review. Employees can add missing fields only against the current version of a thread.
- OCR and SMS text supply candidates. Ledger-first automatic approval requires matching FT, principal, ETB, full account, holder, completed bank evidence, authorized station and valid bank time after cutover. A matching suffix is insufficient. An absent or incomplete unopposed entry can use the existing strict Check.et file verification. A contradiction blocks automatic issuance. Late discrepancies reopen attention without reissuing a ticket.
- An admin review is a hold. Other amounts do not create multiple tickets. There is no force approval, automatic refund, outgoing message or silent resubmission after a provider timeout. Route unresolved cases to authorized reconciliation. The inbox counts all records. Filters run in the database. Orders and alerts are paginated in groups of 100. Use older pages when the totals exceed the visible rows.
- Server-only dm4Messages, dm4Orders, dm4References, dm4Proofs, dm4Credits, dm4BankEvents, dm4Attempts, dm4Evidence and dm4Audit retain the linkage, submissions, decisions and exceptions. Payment claims are shared with existing purchases. Client rules deny direct writes. The local queue encrypts messages and replaces expired customer payloads with gap reports on cleanup. The private submitted records and audit are separate from temporary intake. Confirm retention, backups, access to case history and any required immutable archive policy before deployment. Activity outside observed messages cannot be reconstructed.

## Identity preparation and five stations

Use the private input template generated by `node tools/dan-mart/staff.cjs --template`. It lives under the Windows user’s local application data folder in YOAS-Dan-Mart-4/private-plan. Keep all input files outside the public repository. Record each assigned name and email once and the approved tenant ID. The --prepare command rejects duplicate emails or missing slots, generates separate UIDs and saves a restricted offline plan and seats.json. Merge those seats into the offline installation planner’s roster. No passwords or account-creation commands are distributed to employee PCs.

An authorized administrator can use staff.cjs stage with a trusted tenant-specific Firebase Admin Auth object and that saved plan. It preflights collisions, creates disabled identities only and resumes from identical disabled records. The existing verification, private credential onboarding and authenticator enrollment process is required before enabling staff access. The verify function checks enrolled TOTP, verified email, UID, tenant and account state. No global admin roles are assigned. Do not publish the staff folder.

Assign PC1 to Telegram, PC2 to WhatsApp, PC3 to imo, PC4 to the dedicated collector and PC5 to the shared staff UI, or assign the four channels once across other authorized stations. The planner enforces one owner per channel. Each PC generates its own public key. The kit has the signed Windows x64 Node runtime, integrity checks and opt-in user sign-in startup. The current PC’s startup was left unchanged. Device binding and key recovery are per Windows user. Keep the physical phone and profile dedicated.

## Architecture and release control

The website, approvals and checkout remain on the current Vercel routes. The existing Telegram webhook still receives business updates. The separate desktop-intake route selects only the authorized mailbox and its paired key. The staff endpoint uses the existing admin function. No additional webhook registration or production environment change is required for this draft. Firestore and private Storage remain server-owned. The existing Firebase queue dispatcher and scheduled CBE worker remain independent of the new path. Git deployment is disabled for codex/dan-mart-rc2 in vercel.json. PR checks are separate from production activation.

## RC2 evidence and limits

- 233 unit cases passed alongside the existing receipt, lookup and cleanup scripts. The local OCR test uses the project’s existing DejaVu font configuration.
- 31 existing YOAS Firestore and Storage cases passed. The original collector’s ten parser and ledger tests passed.
- 15 Dan Mart cases passed against isolated Firestore and Storage emulators, including the collector folder in headless Chromium. The integration used a synthetic Messages page, simulated bank response, signed relay, fourteen new Telegram sender fixtures, matching, SMS-first handling, simulated Check.et fallback and a cross-channel duplicate. Only two qualifying end-to-end submissions issued fictional tickets. Six concurrent approvals and two replays separately consumed six unique tickets.
- A local Auth emulator created nine disabled tenant users. Repeating the plan created zero extras. Duplicate, wrong-tenant and TOTP checks passed.
- Five package checks passed in a disposable Chromium context. The two web fixtures had three unread rows with the same display label, reordered lists, replies excluded and a second chat opened. Each retained a separate opaque identity. These were synthetic pages. The separate collector test ran the actual extension manifest, popup, service worker, observer and loopback transport. Live provider interfaces, client equipment and real SMS were not used.
- The extracted kit verified 58 checksummed files, including a signed Windows Node.js 24.22.0 runtime. The ZIP SHA-256 is `524E3C7FDAF665A26777A3E43A833B2662F9CB17C5BF6A6FDBD762E091435E13`.

### Workload

The reproducible `node tools/dan-mart/load.cjs` test created 100,000 synthetic customers in SQLite and modeled 10,000 requests from 9,093 distinct active customers. There were 4,477 Telegram, 2,985 WhatsApp, 1,791 imo and 747 manual requests. The synthetic schedule included an evening burst of up to 156 requests per minute and repeat buyers. The service processed 23,578 message parts, plus 500 replays.

| Result | Count |
|---|---:|
| Verified collector payments | 6,700 |
| Simulated successful Check.et fallback | 1,500 |
| Non-exact amounts | 600 |
| Bank conflicts | 400 |
| Unresolved verification | 300 |
| Duplicate submissions | 300 |
| Incomplete requests | 200 |
| Unique ticket and payment claim pairs | 8,200 |

The serialized run took 42.48 seconds. Local median processing time was 4.19 ms and the 95th percentile was 7.31 ms. Peak process memory was 305 MiB. This test exercised the actual intake, payment, claim and draw code against an in-memory transactional adapter with 64 KiB simulated receipt buffers and synthetic OCR. No OCR throughput, network, real provider, cloud latency, Firestore contention or cost is represented by those times. The mock counted 433,524 reads and 232,747 writes. Check deployment quotas, costs and the single inventory counter under a separate authorized staging load before confirming throughput. Do not infer 100,000 concurrent customers from this test.

### Running the isolated checks

Use Node 24 with the locked project dependencies and the local Java runtime for Firebase emulators. Use no production credentials. The demo-dan-mart suite runs tools/test-dan-mart-emulator.cjs under firebase.yoas-emulator.json on loopback Firestore and Storage. To include the real extension source set DM4_TEST_COLLECTOR to the reviewed 0.3.2 folder. Use `tools/dan-mart/auth-emulator.json` and project demo-dm4-staff for `node tools/dan-mart/staff-emulator.cjs`. For a built kit run `node tools/dan-mart/verify-package.cjs PATH_TO_UNPACKED_KIT` and `node tools/dan-mart/collector-browser.cjs PATH_TO_COLLECTOR`. The latter reserves local port 49749 and must run away from active relays.

For reproducible local builds use the reviewed 6.1.1 reader and 0.3.1 or upgraded 0.3.2 collector sources. The builder pins the signed Node.js 24.22.0 x64 binary and the matching Node license file at test-artifacts/node-LICENSE.txt. Neither the binary, account list nor private installation data is in the PR.
