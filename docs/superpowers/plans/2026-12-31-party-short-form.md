# Party Short Form Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Regular parties check in from the QR page with only a party or marka and a mobile number.

**Architecture:** A new public route `POST public/premises/:business/:premises/party-check-in` next to the full check-in. The party label is kept on the visit (`visits.invited_name`), so the visitor record behind an unproven number is never shown or overwritten. The web page gets two tabs that share the phone, session and party state. No database migration.

**Tech Stack:** NestJS, Prisma, zod, React, TanStack Query, jest e2e, vitest.

**Spec:** `docs/superpowers/specs/2026-12-31-party-short-form-design.md`

## Global Constraints

- Purpose is exactly `Party visit`. Button copy is `Go in`, or `Send request` when approval is on.
- Public responses never carry a name or photo saved for a number.
- An old page with a new server, and a new page with an old server, both keep working (`partyForm` is optional).

## Review Focus

- A number already saved with a name and photo uses the short form: both stay saved, and neither is shown. (Task 1)
- The same number comes back from another party: each visit shows its own party. (Task 1)
- The same number is still inside: 409, nothing new is saved. (Task 1)
- The visitor picks no party from the list, or types one that does not exist: the button stays off and the page says what to do. (Task 2)
- The server is asleep when the QR is scanned: a message, then the form. (Task 2)

### Task 1: API

**Files:** create `apps/api/src/visits/visit-person.ts`; modify `self-checkin.service.ts`, `self-checkin.controller.ts`, `visits.service.ts`, `public-invites.controller.ts`, `gate.service.ts`, `gate-pass.controller.ts`; test `apps/api/test/party-check-in.e2e.ts`.

**Produces:**
- `visitPerson(v): { name: string; company: string | null; photoKey: string | null }`
- `info()` adds `partyForm: boolean`
- `POST party-check-in` with `{ partyId, consent, location? }` returns `{ status, token, existing }`
- `parties()` ranks exact, then starts-with, then contains

- [ ] Write the failing e2e tests, run them, implement, run the whole e2e suite.

### Task 2: Web

**Files:** create `apps/web/src/visitor/PartyPicker.tsx`, `apps/web/src/visitor/PartyForm.tsx`; modify `SelfCheckInPage.tsx`, `packages/shared/src/client.ts`; test `apps/web/src/visitor/party-form.test.tsx`.

**Consumes:** the route and `partyForm` flag from Task 1.

**Produces:** `desk.partyCheckIn(session, { partyId, consent, location? })`

- [ ] Write the failing tests, run them, implement, run the web and shared suites, type check, and look at the page in a phone-size browser.
