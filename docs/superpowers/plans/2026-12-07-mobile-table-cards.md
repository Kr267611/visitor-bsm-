# Admin Tables as Cards on Phones Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On screens up to 640px wide, each admin table row shows as a card instead of a wide scrolling table.

**Architecture:** One shared CSS rule (`table.stack`) in `tokens.css`. Each affected table gets the `stack` class, and each cell gets a `data-label`. Desktop rendering is unchanged.

**Tech Stack:** React 19, plain CSS, vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-07-mobile-table-cards-design.md`

## Global Constraints

- Breakpoint: `@media (max-width: 640px)`.
- No change above 640px. No data, API or logic change.
- UI copy is in English.

## Review Focus

- **Empty cells ("—")** must still show their label, so a card line never reads as a stray dash.
- **Long values** (email, many premises names) must wrap inside the card and never widen the page.
- **Access read-only rows** (an admin seen by a non-admin) must still show the disabled ticks with labels.
- **Inline edit forms inside a cell** (Departments rename, Designations select) must fit the card width.
- **Screen readers** must still get the column headers: `thead` is visually hidden, not `display: none`.

---

### Task 1: Shared stack CSS and the Users and Access tables

**Files:**
- Modify: `apps/web/src/ui/tokens.css` (add the stack rules near `.table-scroll`; on phones, stack `.filters` to one column)
- Modify: `apps/web/src/admin/UsersPage.tsx`, `apps/web/src/admin/AccessPage.tsx`
- Test: `apps/web/src/admin/users.test.tsx`, `apps/web/src/admin/access.test.tsx`

**Interfaces:**
- Produces:
  - The class `stack` on `<table>`.
  - `data-label` on each `<td>`.
  - The class `stack-title` on the title cell.
  - The class `stack-actions` on the action cell.

- [ ] **Step 1: Write the test.** `every cell of the users table is labelled for the phone card view`:
  - `container.querySelector('table')` has the class `stack`.
  - Every `td` either has a non-empty `data-label` or has the class `stack-title` or `stack-actions`.
  - Write the same test for the Access table.
- [ ] **Step 2: Run the test.** Run `pnpm --filter web test -- users access` and expect it to FAIL.
- [ ] **Step 3: Add the classes and labels in both pages.**
  - Users labels: Mobile, Role, Department, Designation, Host, Premises, Reg. date, Last login. Name is the title, Action is the actions cell.
  - Access: each module cell gets `data-label={MODULE_LABEL[m]}`. The person cell is the title and the save cell is the actions cell.
- [ ] **Step 4: Add the CSS stack rules described in the spec.** At ≤640px, `.filters` becomes `grid-template-columns: 1fr 1fr`, with the search box spanning both columns.
- [ ] **Step 5: Run the tests again** and expect them to PASS.

### Task 2: The remaining tables

**Files:**
- Modify: `apps/web/src/admin/DepartmentsPage.tsx`, `apps/web/src/admin/DesignationsPage.tsx`, `apps/web/src/admin/PremisesPage.tsx`, `apps/web/src/admin/DevicesPanel.tsx`, `apps/web/src/desk/DashboardPage.tsx`
- Test: `apps/web/src/admin/admin.test.tsx`

- [ ] **Step 1: Add `stack` and the labels.** Use the existing header text as each label. The first cell is the title and the last button cell is the actions cell.
- [ ] **Step 2: Add the same labelled-cells assertion** for the Departments table in `admin.test.tsx`, then run the full web suite. Expect it to PASS.

### Task 3: Verify and commit

- [ ] **Step 1: Check the phone view.** Open the app at 375×812 and check every page above.
  - Run `document.documentElement.scrollWidth === 375`.
  - Check that no table is wider than its panel.
  - Take screenshots of Users and Access.
- [ ] **Step 2: Check the desktop view.** At desktop width, check that the tables look the same as before.
- [ ] **Step 3: Run the checks.** Run `pnpm --filter web test` and `pnpm --filter web build`, and expect both to pass.
- [ ] **Step 4: Commit** with the message `feat(web): admin tables become cards on phones`.
