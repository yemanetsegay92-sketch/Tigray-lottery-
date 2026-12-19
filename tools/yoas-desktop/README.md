# YOAS Desktop · Unattended intake pilot

Use only the approved test chat and fictional information. The pilot is disabled by default. The desktop needs Windows, Windows PowerShell 5.1, Node.js 24 and a provisioned endpoint. It has no npm dependencies. The previous clipboard application can keep running independently.

The installed shortcuts remain intake-only. The separate test 222 submission option requires explicit purchase activation approval, a matching server grant and a separately opted-in worker. See the [Milestone 4 review guide](../../docs/yoas-submission-bridge.md). Stop pauses new desktop work. An already dispatched checkout may finish.

## Connect this PC after pilot approval

1. Extract the whole folder to a private location on the receiving PC. Use the intended Windows user. Keep the PC clock synchronized.
2. Run **Pair.cmd** once. Windows protects a random device credential for this user with DPAPI. The window displays only the SHA-256 fingerprint for the deployment administrator. Running Pair again displays the same fingerprint. Never enter a Telegram bot token, QR code, password or login code.
3. After the administrator confirms the pilot configuration, open **Start.cmd**. It starts the worker and opens the private local dashboard. **Connected** with a recent last sync means the server accepted this device. This status alone cannot confirm that Telegram is delivering updates.
4. Leave the worker running. Closing the dashboard tab has no effect on sync. Use its private link from the YOAS window to reopen it. The link is a temporary local access key. Keep it private.
5. For unattended restarts, create a shortcut to **Unattended.cmd** in your Windows user's `shell:startup` folder. Set the shortcut to run minimized. This starts the same worker at sign-in without opening any browser. Leave the folder in place. Only one worker can run for this pairing. Remove the shortcut to disable automatic startup. Nothing installs itself.

**Stop sync** pauses this PC and persists across restarts. The webhook continues queuing authorized messages. **Start sync** resumes delivery. A running worker reconnects automatically after network loss or sleep. With no backlog it checks every ten seconds. Retry delays grow to one minute. A powered-off or signed-out PC catches up when the worker starts, subject to the 24-hour limit.

| What you see | What to do |
| --- | --- |
| Connecting / Syncing | Wait for the last sync time to advance. |
| Offline · retrying | Check connectivity. Leave the worker running. |
| Intake unavailable | Ask the administrator to confirm the approved deployment and feature switch. |
| Check pairing | Confirm this Windows profile and the registered fingerprint privately. |
| Local storage unavailable | Stop the worker, check free space and permissions, then restart. Unsaved events remain unacknowledged. |

## Review requests

- Send a PNG or JPEG screenshot, a short name and an Ethiopian mobile number as separate messages in any order. The parser also accepts an image caption. Examples include `Fiction Sample`, `ስመይ ሓጎስ ፈተና`, `0900000001` and `+251 700 000 002`. These are formatting fixtures only. Do not call or message sample numbers.
- Each conversation has its own 30-minute matching window based on original message times. Short conversational phrases can resemble names. Prefer a name label when uncertain. A match means all three pieces arrived. Always inspect the picture manually. No payment verification, tickets or messages are sent by this intake.
- Conflicts, ambiguous text, unsupported or unreadable images, reused screenshots across requests, timeouts and withdrawals require review. A repeated identical submission in the same window does not create another request. Select **Close request** before starting a separate submission in the same conversation.
- Images are limited to 8 MB and 16 megapixels each. Local normalized images have a combined 32 MB budget. A request can contain 20 distinct parts. Items over these limits are flagged for manual review. Never submit genuine receipts or unrelated private material.
- **Clear inbox** removes local rows and pictures. It leaves pending cloud deliveries and short-lived duplicate markers intact. **Clipboard desk** opens the separate manual 60-second tool. Leave it closed during automated testing.

## Privacy and retention

The dashboard listens on a random loopback port. Device credentials and encrypted snapshots stay under `%LOCALAPPDATA%\YOAS-Desk\unattended`. Do not share this folder. Protect the Windows session and use disk encryption. Local rows expire 24 hours after their first message, including time the PC spent offline. Expiration is checked before serving data, while running and when starting. Encrypted files on a powered-off PC can only be cleaned on the next launch.

The server stops serving messages at 24 hours and removes payloads on acknowledgement. Firestore's physical TTL deletion can lag. This policy covers the intake copies only. Telegram history, clipboard history and any screenshots saved separately have their own lifetimes. Removing a tester blocks future server deliveries. Clear the local inbox as well when withdrawing test access.

## Acceptance checklist

1. Verify the authorized sender and Yoas Technology receiver on their respective devices. Close Telegram Web without signing out. Use the sender's phone. Start the worker beforehand and leave the dashboard untouched.
2. Send three fictional items separately. Watch the request move from waiting to matched without a command, copy, paste, page refresh or receiver action. Resend the same name. Expect one match and one skipped duplicate.
3. Disconnect the PC from the network with the worker still running. Send another approved test submission in a different order after closing the first request. Reconnect within 24 hours. Verify automatic catch-up and no additional row after restarting.
4. Check for zero automated replies, payments, tickets or changes to lottery records. Use the isolated emulator for multiple senders. Never add a second real chat without separate authorization.
