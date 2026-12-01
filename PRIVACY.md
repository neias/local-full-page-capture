# Privacy Policy — Local Full Page Capture

_Last updated: December 1, 2026_

Local Full Page Capture is a Chrome extension that captures screenshots of the
web page you're viewing. It is designed to work entirely on your device.

## What it collects

**Nothing.** The extension does not collect, transmit, sell or share any
personal data, browsing history, page content or screenshots. It contains no
analytics, tracking or advertising code and makes no network requests to the
developer or any third party.

## What it stores on your device

- **Screenshots you take** are processed locally in your browser. A capture is
  placed briefly in the extension's IndexedDB only to hand it to the preview
  tab, then deleted as soon as the preview loads. Direct downloads are deleted
  from IndexedDB immediately after Chrome starts the download. Anything left
  over (for example if the preview never opened) is cleared when the browser
  starts.
- **Your settings** (capture mode, full-page behavior, image format and
  quality, delay, what
  happens after a capture) are kept in `chrome.storage.local`.
- **The result of the last capture** (for example an error message) is kept
  briefly in `chrome.storage.session`, which Chrome clears when the browser
  closes.

All of this stays on your computer and is removed when you uninstall the
extension.

## Permissions

- **activeTab** — to capture the page you explicitly invoke the extension on.
- **Optional host access** — disabled by default and requested only when you
  choose to enable cross-origin embedded-frame capture.
- **scripting** — to run short-lived code in that page to scroll it, measure
  its layout, hide repeating fixed elements during the capture, show the
  area-selection overlay, and restore the page afterwards.
- **storage** — to remember your settings.

These permissions are used only to take the screenshot you request.

## Contact

Questions or concerns: open an issue at
<https://github.com/neias/local-full-page-capture/issues>.
