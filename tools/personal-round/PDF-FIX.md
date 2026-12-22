# YOAS CBE Collector 0.3.3 · PDF.js standard fonts

This small update is already applied to the existing unpacked collector on the test PC. It contains no browser profile, ledger, permissions, manifest or credentials. It cannot be installed as an extension by itself.

The installed PDF.js library and worker match pdfjs-dist 5.4.296. The update includes the standard_fonts directory from that exact package with both redistribution licenses. The existing offscreen reader uses chrome.runtime.getURL('vendor/standard_fonts/') as standardFontDataUrl with a trailing slash. Worker fetching remains disabled. The update makes no font requests outside the extension.

## Applying to an identical second test installation

Only use this update with an existing, authorized 0.3.3 test installation. Check both pinned library hashes in pdf-fonts.cjs. The original offscreen.js must have SHA-256 27C02044D6E8BEA6380180058ADC547BB96836E6FA0AF06781B1918301487B39. Back up that file outside the extension. Copy vendor/standard_fonts to the same directory under the existing extension, then replace only offscreen.js. Keep the original folder and Chrome profile. A different version needs separate review.

When the extension has no receipt in flight, use the reload icon on the existing collector in Chrome Extensions. Never remove it or reset the receiver. Confirm the existing ledger count, total, receiver binding and pending jobs. An old warning can remain in Chrome’s stored error history. Check whether a fresh extraction produces a new warning. Do not clear data or send money to test.

## Verification

The local regression script reproduces the warning in an isolated Chromium profile before the change. It checks local font requests for twelve text styles and access to the two symbol fonts. Three additional synthetic CBE-style PDFs pass through the real extension service worker and offscreen reader. The fixture account, ledger entry and retry job survive reopening the browser. The existing nineteen collector parser and extraction tests also pass. These checks verify local extraction only. They do not verify the bank’s V2 service, confirm payment or authorize any purchase.

For rollback, keep the same extension location and restore only the saved offscreen.js. Extra unused font files do not alter the original reader. The local backup on this PC is in %LOCALAPPDATA%\YOAS-Test-Round-4\previous-offscreen-033.
