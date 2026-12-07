# Party Field on the QR Form — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a party list (name and marka) that admins upload from the ERP export, plus an optional "Party or marka" picker on the QR check-in form.

**Architecture:**
- A new `Party` table, scoped by tenant, with an admin CRUD and import controller.
- A public search endpoint with no session, and an optional `partyId` on self check-in that also sets the visitor's company.
- On the web side:
  - a picker on `SelfCheckInPage`, shaped like the host picker
  - a lazy-loaded Parties page that reads `.xlsx` with `fflate` and `DOMParser`, and `.csv` with the existing `parseCsv`.

**Tech Stack:** NestJS 11, Prisma 6, Postgres, zod, React 19, TanStack Query, vitest, jest e2e, `fflate`.

**Spec:** `docs/superpowers/specs/2026-12-07-party-quick-checkin-design.md`

## Global Constraints

- Store only `name` and `marka` from the ERP file. No phone, GST or address.
- Public search:
  - fewer than 3 letters (after trim) returns `[]`
  - at most 8 results
  - each result has only `{ id, name, marka }`
- Import keeps rows only when the file has no `Account Type` column, or when the type is `SUNDRY DEBTORS`, `BROKER/AGENT`, or starts with `CREDITORS`. Types starting with `CREDITORS FOR SALARY` or `CREDITORS-DIRECTORS` are dropped.
- Import never deletes. Names match in any capitals.
- The company saved on a party check-in is `name`, or `name (marka)` when the marka differs from the name ignoring capitals. It is cut to 100 characters.
- UI copy is English. The existing form fields are unchanged.
- Module code `parties`, labelled "Parties". It is in the admin and reception defaults.

## Review Focus

- **The same party name appears twice in one upload, in different capitals.** Save one party, with the last marka in the file.
- **A visitor picks a party, then clears it with Change.** The Company field comes back, and no `partyId` is sent.
- **A party is deleted while a visitor has it picked.** Check-in fails with 422 "Please choose your party from the list again.", and nothing is saved.
- **The ERP file has blank Group cells.** `marka` is saved as null, and results show only the name.
- **A party from business A is sent to business B's check-in.** 422, as if the party does not exist.

---

### Task 1: Party table, module and admin API

**Files:**
- Modify:
  - `apps/api/prisma/schema.prisma`: add `model Party`, `Visit.partyId` and the relations.
  - `apps/api/src/tenancy/tenant-prisma.ts`: add `'Party'` to `TENANT_MODELS`, if the list is not derived.
  - `packages/shared/src/modules.ts`: add `parties` after `departments`, with the label `Parties`, and add it to the reception defaults.
  - `apps/api/test/setup.ts`: truncate `parties`.
  - `apps/api/test/modules.e2e.ts`: update the expected list.
  - `apps/api/src/app.module.ts`: register `PartiesController`.
- Create:
  - `apps/api/prisma/migrations/20261207090000_parties/migration.sql`. It creates the table and the unique index on `(business_id, lower(name))`, adds the visit column (FK `ON DELETE SET NULL`), and adds `parties` to the saved modules of every user who has `premises`.
  - `apps/api/src/admin/parties.controller.ts`
  - `apps/api/test/parties.e2e.ts`

**Interfaces (produces):**
- `GET /admin/parties?q=` returns `Party[]` (`{ id, name, marka }`), sorted by name, at most 200.
- `POST /admin/parties` with `{ name, marka? }` returns 201 and `Party`.
- `PATCH /admin/parties/:id` with the same body returns `Party`.
- `DELETE /admin/parties/:id` returns 204.
- `POST /admin/parties/import` with `{ rows: { name, marka? }[] }` (1 to 10,000 rows) returns 200 and `{ added, updated }`.
- All of these require `@RequireModule('parties')`. Writes call `audit` (one entry per import, entity `party`, action `import`, `after: { added, updated }`).
- A duplicate name on create or update returns 409 through `friendly`.

- [ ] **Step 1:** Write `parties.e2e.ts`:
  - **add, list, search:** search `q=tex` matches the name or marka in any capitals, and a guard gets 403.
  - **import:** 3 rows, two of which are the same name in different capitals, returns `{added:2, updated:0}`. A second import of `RAM TEXTILES` with a new marka returns `{added:0, updated:1}`, and the list shows the new marka.
  - **another business** never sees these parties.
  - **delete** returns 204.
- [ ] **Step 2:** Run `cd apps/api && npx jest -c test/jest-e2e.json parties`. Expect FAIL with 404.
- [ ] **Step 3:** Schema, migration, `prisma generate`, shared module (rebuild shared), and the controller.
  - Import runs in one transaction.
  - It finds existing parties by `lower(name)`, uses `createMany` for new ones, and updates marka only where it changed.
- [ ] **Step 4:** Run `parties` and `modules`. Expect PASS.

### Task 2: Public search and party check-in

**Files:**
- Modify:
  - `apps/api/src/self-checkin/self-checkin.controller.ts`: `GET parties` (no session) and `partyId: z.string().uuid().optional()` in `checkInBody`.
  - `apps/api/src/self-checkin/self-checkin.service.ts`: `parties(p, q)`, and in `checkIn` resolve the party before the upsert.
  - `packages/shared/src/types.ts`: `Party`, `PartyPick = { id; name; marka: string | null }`, and `SelfCheckInRequest.partyId?`.
  - `packages/shared/src/client.ts`:
    - `selfCheckIn().parties(q)`
    - `admin.parties` with `list(q)`, `create`, `update`, `remove`, `import(rows)`
- Test: `apps/api/test/self-checkin.e2e.ts`

**Interfaces (produces):**
- `GET public/premises/:b/:p/parties?q=` returns `PartyPick[]`.
- `desk.parties(q: string): Promise<PartyPick[]>`
- `api.admin.parties.import(rows: {name: string; marka?: string}[]): Promise<{added: number; updated: number}>`

- [ ] **Step 1:** Add tests:
  - **search:** `q=ra` returns `[]`. `q=tex` returns at most 8 results with keys `id`, `name` and `marka` only.
  - **check-in with partyId:** the visit has `partyId`, and the visitor's company is `RAM TEXTILES (RAM TEX)`. When the marka equals the name, the company is just the name.
  - **bad partyId:** an unknown id, or another business's id, returns 422 "Please choose your party from the list again." and no visit is created.
- [ ] **Step 2:** Run `npx jest -c test/jest-e2e.json self-checkin`. Expect FAIL.
- [ ] **Step 3:** Implement. When a party is given, `company` from the body is ignored.
- [ ] **Step 4:** Run `self-checkin`, `gate` and `parties`. Expect PASS. Rebuild shared.

### Task 3: Party picker on the QR form

**Files:**
- Modify: `apps/web/src/visitor/SelfCheckInPage.tsx`
- Test: `apps/web/src/visitor/selfcheckin.test.tsx`

**Behaviour:**
- The label "Party or marka" sits under Mobile number. The input is `type="search"` with the placeholder "Type party name or marka".
- Search runs at 3 or more letters, using `desk.parties`, and shows results in `ul.host-results`. Each result is the name, plus ` · marka` when a marka is set.
- Hint: "Regular party? Type your party name or marka and pick it from the list. Others leave this blank."
- After picking: `Party: NAME (MARKA)` and a **Change** button. The Company label and input are hidden, and `partyId` is sent with `company` undefined.

- [ ] **Step 1:** Write tests:
  - typing `ra` makes no call
  - typing `ram` lists `RAM TEXTILES · RAM TEX`
  - picking it hides "Company or firm" and sends `partyId: 'p1'`
  - Change brings Company back and sends no `partyId`
- [ ] **Step 2:** Run vitest on `selfcheckin`. Expect FAIL. Implement it, then run again and expect PASS.

### Task 4: Party file reader

**Files:**
- Create:
  - `apps/web/src/admin/partyFile.ts`
  - `apps/web/src/admin/partyFile.test.ts`
- Modify: `apps/web/package.json` (add `fflate`).

**Interfaces (produces):**
- `readPartyFile(file: File): Promise<PartyFileResult>`
- `partyRows(table: string[][]): PartyFileResult`
- `PartyFileResult = { rows: { name: string; marka?: string }[]; skipped: number; error?: string }`
- xlsx files: unzip `xl/sharedStrings.xml` and the first worksheet, then map cells by column letter. The `t` attribute may come before `r`.
- csv files: `parseCsv`.
- If no Name heading is found: `error: 'No "Name" column found. The first row must have the headings.'`

- [ ] **Step 1:** Test `partyRows`:
  - headings `Code, Name, Group, Account Type`
  - a `CREDITORS FOR SALARY` row is skipped
  - a `SUNDRY DEBTORS` row is kept, with Group as the marka
  - a blank Group gives no marka
  - a file with no Account Type keeps every row
  - `&amp;` is decoded
- [ ] **Step 2:** Test `readPartyFile` on a tiny xlsx built in the test with `fflate.zipSync`, using cells with `t="s"` before `r`.
- [ ] **Step 3:** Implement, then run and expect PASS.

### Task 5: Parties admin page

**Files:**
- Create:
  - `apps/web/src/admin/PartiesPage.tsx`
  - `apps/web/src/admin/parties.test.tsx`
- Modify:
  - `apps/web/src/app/routes.tsx`: lazy `PartiesPage` at `/admin/parties` under `<Allow module="parties" />`.
  - `apps/web/src/ui/Layout.tsx`: the `Parties` menu link.
  - `apps/web/src/admin/moduleTicks.ts`: only if it lists modules by hand.

**Behaviour:**
- Page header "Parties".
- **Search box:** searches by name or marka.
- **Table** (`className="stack"`) with Name (`stack-title`), Marka (`data-label`), and Actions: Edit and Delete with a confirm.
- **Add party form:** name and marka.
- **Upload list:** a file input that accepts `.xlsx,.xls,.csv`.
  - After reading, it shows "Ready: N parties. M rows skipped (staff, salary, bank and other non-party accounts)." with **Save** and **Cancel**.
  - Save calls import and shows "Saved: A new, U updated."

- [ ] **Step 1:** Write tests:
  - the list renders
  - add posts `{name, marka}`
  - upload (mock `readPartyFile`) shows the ready line, and Save posts rows and shows the saved line
  - every cell is labelled (`unlabelledCells` is `[]`)
  - a guard has no menu link
- [ ] **Step 2:** Implement, then run the web suite and typecheck (`pnpm -r typecheck`). Expect PASS.

### Task 6: Verify

- [ ] Run the full web vitest, the API e2e for parties, self-checkin, gate and modules, and typecheck.
- [ ] In a local browser at 375×812:
  - upload the user's file (from Downloads, local only), then confirm the count is about 4,350
  - on the QR form, type 3 letters and pick a party, then confirm the Company field hides
  - send the request, then confirm the approval card shows the party
