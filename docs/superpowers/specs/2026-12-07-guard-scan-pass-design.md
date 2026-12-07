# Guard scans the visitor's pass at the gate — short design

**Status:** approved by the user on 2026-12-07.

## Why

The flow BSM wants:
1. The visitor scans the premises poster and fills in the form.
2. The host approves.
3. The visitor gets a QR pass on their phone.
4. When leaving, the visitor shows that QR to the guard. The guard scans it, and the system records the check-out and its time.

The server already supports this (`POST /gate/scan` with mode `OUT` saves `checkedOutAt` and a gate pass number). The visitor's pass already says "Show this QR at the gate when you leave." The gap is the scanner: it exists only in the mobile app, which nobody has installed. Guards use the web panel on their phones.

## Goals

- A **Scan pass** page in the web panel (`/desk/scan`) for anyone with the Gate check-in/out (`desk`) module.
- It opens the phone's back camera and reads the QR.
- Exit (check-out) is the default mode. Entry (check-in) is the other choice.
- After a successful scan, a large green card shows:
  - the visitor's name
  - "Checked out at 4:32 pm" (India time)
  - the gate pass number
  - a "Print gate pass" link
- The phone vibrates where supported.
- Failures show a red card with the server's message: invalid QR, wrong premises, not checked in, or expired.
- The same QR is not sent twice within 3 seconds.
- If the camera is blocked or missing, the page says why and links to the Inside list for manual check-out.
- The page uses the same gate choice as the Visitor Desk (remembered per browser).
- Visitors can no longer check themselves out:
  - The Check out button is removed from the QR check-in page.
  - `POST /self-checkin/.../check-out` always answers 403 with "Please show your pass to the guard at the gate to check out."
  - The poster and page copy say "Leaving? Show your pass to the guard at the gate."

## Non-goals

- The "carrying out" items box on scan. Manual check-out keeps it.
- The WhatsApp message to the host. That is the next piece of work.
- Changes to the mobile app.

## Approaches

| Approach | Trade-off |
|---|---|
| **A. getUserMedia + jsQR (chosen)** | Works in Chrome on Android and Safari on iPhone. Adds one library (the Scan page chunk is ~50 KB gzipped), loaded only with the Scan page. |
| B. The browser's BarcodeDetector | No library, but iPhone Safari and Firefox do not support it. |
| C. Take a photo with a file input, then decode it | Works everywhere, but it is slow and clumsy at a gate. |

## Left to the builder

- Layout and styles, using the existing tokens and the phone card look.
- The frame rate of the camera scanning.
