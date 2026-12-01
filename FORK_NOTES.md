# Local Full Page Capture

Privacy-focused fork of
[`vinceservidad/full-page-screenshot`](https://github.com/vinceservidad/full-page-screenshot),
used under the MIT License.

## Security changes

- Replaced permanent `<all_urls>` host access with an optional permission.
- Cross-origin embedded-frame access is disabled by default and can be granted
  or revoked explicitly from the popup.
- Captures are deleted from IndexedDB as soon as the preview loads.
- Direct-download captures are deleted from IndexedDB immediately after the
  browser starts the download.
- Direct downloads use a detached link that is never inserted into the page,
  so the page's scripts can't observe it and read the image's blob URL.
- Leftover captures (a preview that never loaded) are cleared when the browser
  starts and when the extension is installed or updated.
- The area-selection overlay listens on per-capture random event names, so the
  page can't cancel it.
- No analytics, telemetry, ads, accounts, remote code, or external network
  endpoints are included.
- Full-page capture offers Automatic and Document only modes. (A separate
  "Scrolling panel" mode existed in 0.2.0–0.2.1 but behaved exactly like
  Automatic, so it was removed in 0.2.2.)
- Inner-panel captures stitch only the panel, then composite it into the first
  full viewport so surrounding navigation appears exactly once.

## Permissions

- `activeTab`: temporary access to the tab on which the user invokes capture.
- `scripting`: measure and scroll the selected page or internal panel.
- `storage`: store preferences and transient capture hand-off state.
- Optional `<all_urls>`: only needed for cross-origin embedded frames.

## Install locally

1. Extract the ZIP to a permanent folder.
2. Open `chrome://extensions`.
3. Enable **Developer mode**.
4. Click **Load unpacked** and select the extracted folder containing
   `manifest.json`.

Keep embedded-frame access disabled unless a specific page requires it.
