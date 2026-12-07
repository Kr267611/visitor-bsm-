# Guard Scan Pass Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Guards scan the visitor's QR pass in the web panel to check them out (or in). Visitors can no longer check themselves out.

**Architecture:**
- A lazy-loaded `/desk/scan` page. A small camera helper (getUserMedia + jsQR) hands each decoded string to the page.
- The page posts it to the existing `POST /gate/scan`.
- The gate choice is shared with DeskPage through one hook.
- Self check-out is refused on the server and removed from the visitor UI.

**Tech Stack:** React 19, TanStack Query, jsQR, NestJS, vitest, jest e2e.

**Spec:** `docs/superpowers/specs/2026-12-07-guard-scan-pass-design.md`

## Global Constraints

- UI copy is in English.
- The default mode is Exit (`OUT`).
- The duplicate-scan cooldown is 3000 ms.
- Times are shown in `Asia/Kolkata`.
- The page needs the `desk` module.

## Review Focus

- **The same QR held in front of the camera:** it must cause one request, not dozens.
- **A visitor who is not checked in, scanned in Exit mode:** a red card with the server message, and the camera keeps scanning.
- **A camera that is denied or missing:** a clear message and a link to `/desk/inside`, and no crash.
- **Leaving the page:** the camera stops, so the light goes off.
- **An old self-checkin page still open:** the server refuses with the guard message.

---

### Task 1: Shared gate choice

**Files:** Create `apps/web/src/desk/useGateChoice.tsx`. Modify `apps/web/src/desk/DeskPage.tsx`.

**Interfaces:**
- Produces `useGateChoice(): { gates: Gate[] | undefined; gateId: string; setGateId(id: string): void }`, which remembers the choice in localStorage under `visitor.gate`.
- Produces `GateSelect({ gates, gateId, onChange })`, which renders only when there are more than one gate.

- [ ] Move `storedGate`, `rememberGate` and the "default to the first gate" effect out of DeskPage. DeskPage uses the hook. The existing desk tests must stay green.

### Task 2: Camera helper and Scan page

**Files:**
- Create `apps/web/src/desk/qrCamera.ts`: `startQrCamera(video: HTMLVideoElement, onCode: (text: string) => void): Promise<() => void>`. It throws `CameraError` with `reason: 'denied' | 'missing' | 'unsupported'`.
- Create `apps/web/src/desk/ScanPage.tsx`.
- Modify `apps/web/src/app/routes.tsx` (lazy `/desk/scan` under `Allow module="desk"`).
- Modify `apps/web/src/ui/Layout.tsx` (menu link "Scan pass").
- Modify `DeskPage.tsx` (a "Scan pass" link in the Inside header).
- Modify `tokens.css`.
- Test: `apps/web/src/desk/scan.test.tsx`, with `qrCamera` mocked so the test can fire codes.

- [ ] **Write tests:**
  - `exit scan checks the visitor out and shows the time and gate pass`: posts `{ qr, gateId: 'g1', mode: 'OUT' }`, then shows "Checked out", the name, "GP-2026-00045", and a "Print gate pass" link to `/desk/gate-pass/v1`.
  - `entry mode checks in`: the body has `mode: 'IN'`, and the card shows "Checked in".
  - `server refusal shows the message`: a 409 NOT_CHECKED_IN shows the message in an alert.
  - `the same code twice within 3 seconds is sent once`.
  - `blocked camera explains and links to the Inside list`.
  - Also: the menu shows "Scan pass" for a guard with `desk`.
- [ ] Run them and expect them to fail. Implement. Run them and expect them to pass.
- [ ] Add the `jsqr` dependency to `apps/web`.

### Task 3: No self check-out

**Files:**
- Modify `apps/api/src/self-checkin/self-checkin.controller.ts` and `self-checkin.service.ts`.
- Modify `packages/shared/src/client.ts` (remove `checkOut` from the self-checkin client).
- Modify `apps/web/src/visitor/SelfCheckInPage.tsx` and `apps/web/src/admin/PremisesPosterPage.tsx`.
- Tests: the self-checkin e2e (the check-out test now expects 403 and the visit stays `CHECKED_IN`), plus the web visitor and poster tests.

- [ ] Update the tests first. Then change the code. The full API e2e, web and mobile typecheck must pass.
