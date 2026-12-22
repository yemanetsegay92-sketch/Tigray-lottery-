# Dan Mart Round 4 · Release 3 commissioning

**Prepared for testing only. Purchases and draws are disabled.** This replaces the previous nine-account and five-relay plan. No production records have been changed.

| Station | Required sign-in | Responsibility |
|---|---|---|
| PC1 | Administrator | Single collector, all channels, payment reconciliation, verification decisions, history, reports, employee assignments, support grants and gated draw |
| PC2 | Telegram operator | Telegram customers and submissions only |
| PC3 | WhatsApp operator | WhatsApp customers and submissions only |
| PC4 | imo operator | imo customers and submissions only |
| PC5 | Optional support identity | Temporary connection health only. No relay, enrollment, customer or financial access |

## Install and rehearse

Use YOAS-Round4-Windows-x64.zip from Downloads. Verify SHA-256 C6DB636AE065B46437BA6162CD3A7E2E15933E9E92EAE3076D0D7D69BF6ACB0A. Stop a previous station build first. Extract to an empty directory and use Check, Install, Start and Stop under the intended Windows user. Keep the original administrator code for an upgraded Release 2 station. Never duplicate an existing collector. Leave PC5 off.

Use only fictional data in Practice. The included local dashboard and local administrator code are rehearsal tools. They do not enforce the shared staff roster or synchronize the four local SQLite databases. Never load real client records into Practice. Keep the client relay disabled.

## Central commissioning after separate approval

1. Prepare the isolated staff tenant with protected recovery. The staff template starts with administrator, Telegram, WhatsApp and imo. The optional support template uses the extra --support flag. Prepare disabled identities with tools/dan-mart/staff.cjs and preserve the same saved plan on retries. Verify email, MFA and the exact assignment before enabling each login. Never grant global lottery roles. The administrator can create additional disabled accounts by channel and remove assignments. Removing the last operator from a required channel is refused.
2. Enroll independent public station keys only for PC1 through PC4. PC2 alone enrolls Telegram. Bind each signed device to the one assigned channel, including the collector on PC1. Preserve the validated extension paths and account locks. PC5 has no key or service dependency. Browser permissions follow the authenticated identity. Restrict workstation logins separately if physical PC enforcement is required.
3. Use tools/dan-mart/prepare.cjs to prepare disabled control records. Review the roster and device plan. Never overwrite an existing shared register, claims or audit history. Prior five-station configurations must be migrated before deploying the new server checks.
4. Stage the staff API, dashboard and Firestore rules together. Use one shared database, private proof storage and backups. Firestore listeners transmit revision changes only. Each browser fetches authorized data again. A periodic refresh remains available. Use Refresh latest after browsing older records. Check signed-in identities, proof access, live updates, connection indicators and the missed-message queue on all four actual PCs before use.
5. Operator corrections are limited to incomplete, unflagged, fresh submissions. Old, conflicting and approved submissions stay protected. Check the displayed channel and thread before manually sending a prepared reply. Only the administrator can review the full ledger, manage access and export historical or draw records. Never override payment safeguards.
6. For support grant 1–60 minutes with a reason. The optional support login can request connection health and timestamps only. Revoke immediately when finished. Every fresh request checks server time and the current grant. Do not give support the administrator login. No support PC is required for any operational service.
7. Keep the separate final draw gate off. A draw also requires a closed, reconciled lottery, inactive intake, verified installation, a consistent register and administrator confirmation. No live draw or purchase has been authorized. Rehearse in isolation first.

## Verification

18 Firestore and Storage emulator checks passed, including scoped data, real-time listener delivery, permanent claims, concurrent approvals, disabled access, support expiry, revocation, history and one final draw under concurrent calls. The Auth emulator created four disabled identities and verified idempotent staging. Eight station/domain checks passed. A disposable station used alternate local ports for the dashboard and restart checks.

The real client network, individual user sign-ins, client device, physical workstation restrictions and actual live synchronization still require commissioning. Audit events cover application activity and decisions. Platform login and infrastructure logs need retention configuration at central deployment.
