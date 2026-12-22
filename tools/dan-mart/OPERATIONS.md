# Dan Mart Round 4 | Private online operation

## Where staff sign in after release

Use https://www.tigraylottery.com/admin/dan-mart from a trusted computer. The general website administrator page has a different authentication policy. There is no public signup or order form for this lottery. The shared URL is accessible on the internet. The server authenticates the staff member, checks verification and assignment, and restricts access by channel. Device signatures apply to ingestion. Browser sign-in is not restricted to a fixed PC or IP.

| Staff | Scope |
| --- | --- |
| Admin | All Dan Mart channels, ledger, history import, reports, review, staff and gated draw |
| Telegram | Telegram requests, manual intake, correction, status, ticket and reply preparation |
| WhatsApp | Same functions for WhatsApp |
| imo | Same functions for imo |

### First use

1. Use the assigned full email alias and its separate password. The owner can retrieve the current credentials locally in Downloads using Dan Mart - Private sign-in. Keep that viewer on the owner's Windows account. Transfer only the intended employee's credentials through a private password manager. Do not transfer the backup, the password viewer or the operator's browser profile.
2. Remember username saves the email on the current browser only. Leave it off on shared PCs. Sign out before changing users. The API requires a fresh password session after eight hours.
3. Admin opens Employees and temporary support and selects Load assignments. Check the email and channel. Enable sign-in for the intended operator. For the preconfigured WhatsApp and imo accounts leave the optional password blank to retain their separate generated passwords. For a new employee create a disabled assignment first and provide a unique password of 16 or more characters when enabling it.
4. An operator whose address is unverified signs in and selects Send verification email. The mailbox owner opens the correct verification link privately. The operator signs in again. Verification is required once. No authenticator is required for this private tenant. All initial aliases share the owner's Gmail mailbox. Transfer control to client-owned addresses before giving the client exclusive account administration.
5. Confirm the operator sees only the assigned channel. Use Disable sign-in immediately if a password is exposed. Remove a former operator's assignment after appointing a replacement. Never share an administrator session.

### Register and reports

- Previously Sold Tickets accepts individual entries and UTF-8 CSV. Use the downloadable template. Keep ticket and mobile columns as text. Dates use YYYY-MM-DD. Each 50-row batch commits atomically. Earlier completed batches persist after a later error. Verify the reported offset before resuming.
- Previously sold tickets are real records even while purchases are paused. Never insert a demonstration sale into the client register. Original digit strings are preserved. Zero-padded equivalents reserve the same number. References create permanent claims. Review data before import.
- Use the request search for a complete name, individual name word, phone, exact ticket or reference. Use Find a sale in Previously Sold Tickets for the historical and approved register. Export sales CSV includes daily channel and method counts on screen. Face value includes historical records and is not proof of bank settlement. Reconcile against the private payment ledger. Review Activity log and Needs attention for gaps, rejected requests, verification outcomes and unresolved items.
- Do not infer a match from the same amount and date. Verify the receiving account, payer and receiving references independently. A V2 retrieval failure or conflicting evidence stays under review. There is no forced payment approval. Never run a second payment to resolve a discrepancy.
- Check the channel and conversation identifier before sending a prepared ticket reply. Staff confirm sending in the messaging app. No automatic customer messages are enabled.

### Operation and recovery

The online register uses Vercel and Firestore. It has no dependency on an owner's PC, PC5, ChatGPT or Codex. The client must keep the signed-in source devices and authorized relays online for continuous capture. Telegram uses the dedicated business connection, encrypted queue and client relay. WhatsApp and imo depend on approved open browser sessions. Unread alerts cannot guarantee capture of every unopened conversation. Keep the single collector on the verified CBE receiving device. Do not install a duplicate. A disconnected reader is not evidence of an empty inbox.

After a power or network interruption, restore connectivity and sign in to the client Windows accounts. Check the corresponding relay and source session, then the dashboard connection status. Reconcile unread messages and offline gaps with the original source, especially beyond the 24-hour queue window. Do not purge pending spools or clear payment claims. Central sign-in and history remain available when a relay is off. Offline browser writes are not supported.
