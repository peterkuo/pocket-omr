# PocketOMR

Online app: [https://peterkuo.github.io/pocket-omr/](https://peterkuo.github.io/pocket-omr/)

**PocketOMR** (`v001 · Beta`) is a 100% local, zero-upload offline AR answer-strip grader for teachers on phones, tablets, and desktops. Print 8-up A4 bookmark-style answer strips with four corner finder targets and mini seat QR codes, scan them locally in seconds with green/red AR grading, spot class-wide error hotspots immediately, export UTF-8 BOM CSV scores, and share clean grading cards with parents.

## Features

- **100% local & zero upload**: All image processing, QR decoding, grading, PDF generation, and CSV exports run entirely inside your browser. No server, account, or paid AI API is required.
- **3-second workflow**: Set your answer key (tap A/B/C/D or scan a teacher `KEY` strip photo) → scan student strips (2-frame consensus lock + gentle chime) → view class error heatmap, export CSV, or share grading card PNGs.
- **Deterministic pure-JS CV engine**: Integral-image adaptive thresholding, `1:1:3:1:1` 4-corner target detection, DLT homography warp, genuine QR Code Version 1-M (21×21, Reed-Solomon GF(256)) seat decoding with 180° auto-rotation, and per-question relative darkness comparison (handles 2B pencil, ballpoint pen, and classroom shadows).
- **1-tap quick review**: Unclear, double-marked, or faint erased bubbles are flagged in amber for instant correction without re-scanning.
- **Built-in print generator**: Pure-JS 1:1 full-page **A4 8-up PDF** generator (multi-page continuous seat numbers, optional teacher `KEY` strip, dashed cut lines) plus high-DPI **Header Strip PNG** export to paste onto worksheets.
- **Sample / Demo mode**: Works without a camera! Generates realistic tilted, shadowed synthetic camera frames and feeds them through the exact same CV pipeline.
- **18-language architecture**: Complete UI in English, Traditional Chinese, and Simplified Chinese, with full localized chrome and clean fallback across all 18 languages during Beta.

## Limitations & browser notes

- Live camera scanning requires `https://` (or `localhost`). On HTTP LAN previews or desktop devices without cameras, use **Demo mode** or **Grade photo** upload fallback.
- Print generated A4 PDFs at **100% Actual Size** (disable "Fit to page") for best target spacing.
- Only lightweight exam settings and recent compressed thumbnails are kept in local browser storage. Clearing site data removes saved records; use **Backup JSON** or **Export CSV** regularly.

## Updates and offline use

Browser tabs check for updates automatically when opened online. An installed Home Screen app keeps a separate copy and updates only when you tap **? → Check for updates and install**. Both modes work offline after loading once online.

Use **Ctrl+S / ⌘S** or **? → Download offline HTML** to save a fixed standalone single-file copy that never auto-updates.

- **iPhone / iPad**: Open in Safari → **Share → Add to Home Screen → Add**.
- **Android**: Open in Chrome → **⋮ → Install** or **Add to Home screen**.

## Page views

On the official site, [GoatCounter](https://www.goatcounter.com/help/privacy) counts online page visits under the fixed path `/pocket-omr/` with a random cache buster, excluding URL parameters, fragments, images, and grades. Local previews, offline launches, and downloaded HTML files skip counting.

## Version history

Open **? → Version history** while online to open or download earlier verified releases in isolated storage.

## Development

Use Node.js 22.15+ or 24+ and Git. Run from the project root:

```sh
node tools/icons.mjs
node tools/prepare-preview.mjs
node --test tools/verify.mjs
node tools/preview.mjs
```

Public directory: [TaiOne's Web Apps](https://peterkuo.github.io/webApps/)

## Author and license

I write under the pen name TaiOne, which sounds like Taiwan. If these little tools make your day a bit easier, I hope they’ll bring Taiwan a little closer to your heart.

[MIT License](LICENSE) · [Handoff](docs/HANDOFF.md) · [Rights](docs/RIGHTS.md)
