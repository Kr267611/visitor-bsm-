# Access Panel Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Any module can be given to any member, the gate desk is split into four modules, and an Admin → Access page sets ticks for everyone in one table.

**Architecture:** Modules (already stored in `users.modules` and resolved by `effectiveModules`) become the only thing that opens a screen. The role cap is removed; the role only gives the starting ticks. API route guards and service "site staff" checks move from role lists to modules; the web menu, routes and desk buttons follow modules.

**Tech Stack:** pnpm monorepo; NestJS 11 + Prisma 6 + Postgres (Jest e2e); React 19 + Vite + TanStack Query (Vitest); `packages/shared` (build with `pnpm --filter @visitor/shared build`).

**Spec:** `docs/superpowers/specs/2026-11-30-access-panel-design.md`

## Global Constraints

- Module keys: `dashboard`, `approvals`, `desk`, `register`, `visitors`, `users`, `premises`, `departments`, `devices` (this order everywhere).
- Labels: Dashboard, Approvals, Gate: check-in/out, Gate register, My visitors, Users & access, Premises & gates, Departments & designations, Devices.
- Starting ticks: admin all; security dashboard, approvals, desk, register, visitors, devices; reception dashboard, approvals, desk, register, visitors; guard approvals, desk, register; employee visitors; super_admin none.
- An empty saved list means the role's starting ticks. Saved ticks are used as-is (no role cap).
- Plan features (`RequireFeature`) and premises scoping are unchanged. Mobile app unchanged.
- Product copy, code and commits in professional English. Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

- A member saved with `['desk']` before this change must still see Dashboard, Approvals and Gate register afterwards (migration) — Task 2 test.
- A non-admin given Users must not create an admin, change anyone to admin, or edit an admin's account — Task 3 test.
- An admin editing their own row on the Access page must not be able to drop Users — Task 3 (server) and Task 5 (disabled box) tests.
- Approvals without Gate: the Awaiting approval list shows approve/reject but no check-in; Gate without Approvals shows check-in but no approve/reject — Task 4 test.
- An employee given Dashboard gets the live feed and stats (was role-blocked) — Task 3 test.

---

### Task 0: Commit the pending desk sound alerts

**Files:** `apps/web/src/desk/requestAlerts.ts`, `apps/web/src/desk/requestAlerts.test.tsx`, `apps/web/src/ui/Layout.tsx`, `apps/web/src/ui/tokens.css` (already written, uncommitted).

- [ ] Run `pnpm --filter web exec vitest run src/desk/requestAlerts.test.tsx` → 5 pass. Fix failures if any.
- [ ] Run the full web suite `pnpm --filter web test` → all pass.
- [ ] Commit: `feat(web): chime, pop-up and tab count for new gate requests`.

### Task 1: Shared module list without the role cap

**Files:** Modify `packages/shared/src/modules.ts`; Test `packages/shared/src/modules.test.ts`.

**Interfaces — Produces:**
- `MODULES` (9 keys above), `Module`, `MODULE_LABEL`, `ROLE_MODULES` (starting ticks above).
- `effectiveModules(role, chosen): Module[]` — super_admin → `[]`; empty/null chosen → `ROLE_MODULES[role]`; else `MODULES.filter((m) => chosen.includes(m))`.
- `DESK_FEED_MODULES: readonly Module[] = ['dashboard', 'approvals', 'desk', 'register']` (any one opens the live feed).
- `hasAny(modules: readonly string[], wanted: readonly Module[]): boolean`.

- [ ] Replace the test "ticks narrow the role, and can never go beyond it" with:
  - `effectiveModules('employee', ['dashboard','visitors'])` → `['dashboard','visitors']`
  - `effectiveModules('guard', ['users','bogus'])` → `['users']`
  - `effectiveModules('guard', [])` → `['approvals','desk','register']`
  - `effectiveModules('super_admin', ['users'])` → `[]`
  - `hasAny(['visitors'], DESK_FEED_MODULES)` → false; `hasAny(['register'], DESK_FEED_MODULES)` → true
- [ ] Run `pnpm --filter @visitor/shared test` → new tests FAIL.
- [ ] Implement; update the doc comment (role = starting ticks, not a cap).
- [ ] Run tests → PASS; `pnpm --filter @visitor/shared build`.
- [ ] Commit `feat(shared): any module for any member; gate desk split into four`.

### Task 2: Migration keeps today's gate access

**Files:** Create `apps/api/prisma/migrations/20261130090000_split_desk_modules/migration.sql`; Test `apps/api/test/modules.e2e.ts`.

- [ ] SQL: for every `users` row whose `modules` contains `desk`, append `dashboard`, `approvals`, `register` that are not already there (`array(select distinct unnest(modules || ARRAY[...]))`, keeping `desk`). Empty arrays untouched.
- [ ] Test `'members saved with desk keep dashboard, approvals and register'`: seed a user with `modules: ['desk']`, run the migration SQL file through `ctx.prisma.$executeRawUnsafe`, expect the row to contain all four.
- [ ] `pnpm --filter api exec prisma migrate dev` applies cleanly; run the test → PASS.
- [ ] Commit with Task 3.

### Task 3: API checks modules, not roles

**Files:** Modify `apps/api/src/auth/permissions.ts`, `dashboard/dashboard.controller.ts`, `gate/gate.controller.ts`, `gate/gate-pass.controller.ts`, `visits/visits.service.ts`, `visits/visits.controller.ts`, `approvals/approvals.service.ts`, `admin/users.controller.ts`, `admin/premises.controller.ts`, `admin/departments.controller.ts`, `devices/devices.controller.ts`; Tests `apps/api/test/modules.e2e.ts` plus fix-ups in existing e2e files.

**Interfaces:**
- Consumes: Task 1 exports.
- Produces: `RequireModule(...modules: Module[])` — passes when the user has any one. `VisitsService.isSiteStaff(user, visit, modules: readonly Module[])`.

Route mapping (remove `@Roles` wherever `@RequireModule` now decides; keep `@Roles('super_admin')`, `@Roles('admin')` on health, and the profile route):
- `GET dashboard/live` → `RequireModule(...DESK_FEED_MODULES)`; `GET dashboard/stats` → `dashboard`.
- Gate controller → `desk`. `GET visits/:id/gate-pass` → `desk, register`; `GET gate-passes` → `register` (move the class-level decorator to methods).
- `VisitsService`: site list (`scope=site`) and `get` → site staff with `approvals, desk, register`; `cancel`/`resendInvite` → host or site staff with `desk`.
- `ApprovalsService.loadForDecision` → host or site staff with `approvals`.
- Users, premises, departments, devices controllers → their module only (devices keeps its admin/other scope by role in the body).
- `UsersController`: when `me.role !== 'admin'`, refuse (403 `FORBIDDEN`, "Only an admin can do this.") creating or setting `role: 'admin'`, and any PATCH or password change on a user whose current role is admin. `assertKeepsOwnAccess` keeps working with the new `effectiveModules`.

- [ ] Rewrite `'ticks never go beyond the role'` as `'any module can be given to any member'`: employee with `['dashboard']` → `GET /dashboard/stats` 200 and `GET /dashboard/live` 200; same employee → `GET /users` 403 `MODULE_FORBIDDEN`.
- [ ] Add `'approvals and gate are separate'`: guard with `['desk']` → approve a pending walk-in 403; guard with `['approvals']` → approve 200 and `POST` gate check-in 403.
- [ ] Add `'gate register alone'`: reception with `['register']` → `GET /gate-passes?from=&to=` 200, `GET /visits/:id/gate-pass` 200, `GET /dashboard/stats` 403.
- [ ] Add `'a non-admin with Users cannot make or touch admins'`: reception with `['users']` → create with role admin 403; PATCH another user to admin 403; PATCH an admin's name 403; create an employee 201.
- [ ] Run `pnpm --filter api test:e2e -- modules` → new tests FAIL.
- [ ] Implement the mapping above.
- [ ] Run the whole API suite; update older tests that asserted role-only refusals (e.g. guard reading `/dashboard/stats`, employee on gate routes) so they set or rely on module ticks; expected total ≥ 315 + new, 0 failing.
- [ ] Commit `feat(api): modules decide access; desk split into dashboard, approvals, gate and register` (with Task 2).

### Task 4: Web follows modules

**Files:** Modify `apps/web/src/auth/RequireModule.tsx`, `app/routes.tsx`, `ui/Layout.tsx`, `desk/DeskPage.tsx`, `admin/UsersPage.tsx`; Tests `ui/layout.test.tsx`, `admin/users.test.tsx`, `desk` tests.

**Interfaces — Produces:** `PAGE: Record<Module,string>` with `dashboard:'/dashboard'`, `approvals:'/desk/pending'`, `desk:'/desk/expected'`, `register:'/desk/register'`, `users:'/admin/users'`; `homeForModules(role, modules)` → super_admin `/platform`, else first of `MODULES` the member has, else `/account/password`.

- Routes: `/dashboard` → `dashboard` (drop the inner `RequireRole`); `/desk/pending` → `approvals`; `/desk/expected`, `/desk/inside` → `desk`; `/desk/register` → `register`; `/desk/gate-pass/:id` → `desk` or `register` (allow either: `RequireModule` gains `anyOf?: Module[]`).
- Layout: each menu link shown by its own module, no role checks; group "Gate desk" shown when `hasAny(modules, DESK_FEED_MODULES)`; `LiveSiteProvider` mounted on the same condition (needs modules, so move the decision inside, keyed by premises); Admin group adds "Access" (`/admin/access`) under `users`; bottom bar follows the same modules.
- DeskPage: `canDecide = modules.includes('approvals')`, `canGate = modules.includes('desk')`.
- UsersPage: the tick list shows all `MODULES`; changing the role resets ticks to `ROLE_MODULES[role]`; `modulesToSave` stores `[]` when ticks equal the role's start.

- [ ] Tests: layout shows Dashboard and Gate register for an employee whose profile modules are `['dashboard','register','visitors']`, and no Approvals link; DeskPage on pending with modules `['approvals']` shows Approve but not Check in; users form for an employee lists the Dashboard tick.
- [ ] Run `pnpm --filter web test` → new tests FAIL; implement; run → all PASS; `pnpm --filter web typecheck`.
- [ ] Commit `feat(web): menu, pages and desk buttons follow module access`.

### Task 5: Access page

**Files:** Create `apps/web/src/admin/AccessPage.tsx`, `apps/web/src/admin/access.test.tsx`; Modify `app/routes.tsx` (`/admin/access` under `users`).

**Interfaces — Consumes:** `api.admin.users.list()`, `api.admin.users.update(id, { modules })`, `useAuth().user.id`, `MODULES`, `MODULE_LABEL`, `ROLE_MODULES`.

Page: title "Access", note "Tick the screens each person can open. The role only sets the starting ticks." Search box (name). Table: Name (+ role label) then one checkbox column per module (aria-label `"{Module label} for {name}"`). Active members only. A row's ticks start from `effectiveModules(role, saved)`; changed rows show "Save" and "Undo"; Save sends `modules` (`[]` when equal to the role start), shows "Saved" and refreshes the list. On the signed-in user's own row the Users box is checked and disabled with title "You cannot remove your own access to Users." Unticking every box disables Save with "Tick at least one, or deactivate the user."

- [ ] Tests: renders a row per active member with the right ticks; ticking Dashboard for an employee and saving sends `PATCH users/:id` with `{ modules: ['dashboard','visitors'] }`; own Users box is disabled; all-unticked row cannot save.
- [ ] Run → FAIL; implement; run full web suite → PASS; typecheck.
- [ ] Commit `feat(web): Access page to tick modules for every member`.

### Task 6: Check it live in the browser

- [ ] Start api + web previews; as admin open Admin → Access, give an employee Dashboard + Gate register, save.
- [ ] Sign in as that employee: menu shows Dashboard, Gate register, My visitors only; `/admin/users` shows "You do not have access".
- [ ] Screenshot for the user. Ask before pushing.
