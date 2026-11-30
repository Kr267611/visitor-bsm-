# Access panel: any module for any member

Date: 2026-11-30. Status: approved in chat ("Haan, bana de").

## Why

The admin wants to decide screen by screen who sees what. Today the role caps module access: an employee
can only ever get "My visitors", so a CEO cannot be given the Dashboard or the Gate register. The gate
screens are also one module ("Gate desk"), so Dashboard, Approvals and the Gate register cannot be given
separately. Ticks are set one user at a time inside the user form.

## Goals

- Any module can be given to any member. The role only picks the starting ticks for a new member.
- Gate desk is split so each screen can be given on its own.
- One Access page (Admin → Access) shows every member against every module, with ticks saved per row.
- Hidden in the menu and refused by the server: a module not ticked cannot be opened by URL or API.

## Non-goals

- The mobile app keeps its role-based tabs. The server still enforces modules for its calls.
- Plan features (`RequireFeature`) stay as they are: a module missing from the plan stays closed.
- Data scope does not change: staff still see only their own premises, hosts only their own visitors.

## Anti-goals

- An admin must never lock themselves out (they keep Users access and the admin role).
- A non-admin given the Users module must not be able to make anyone an admin or edit an admin's account.

## Modules

| Key | Label | Screens and calls |
|---|---|---|
| `dashboard` (new) | Dashboard | `/dashboard`, `GET /dashboard/stats` |
| `approvals` (new) | Approvals | Awaiting approval list, approve/reject as site staff |
| `desk` | Gate: check-in/out | Expected, Inside, scan, walk-in, check-in, check-out, cancel/resend at the desk |
| `register` (new) | Gate register | `/desk/register`, `GET /gate-passes` |
| `visitors` | My visitors | as today |
| `users` | Users & access | Users page, Access page |
| `premises`, `departments`, `devices` | as today | as today |

The live desk feed (`GET /dashboard/live`, the live connection) opens with any of approvals, desk,
register or dashboard. A gate pass (`GET /visits/:id/gate-pass`) opens with desk or register.
Reading one visit or the site list counts as site staff with any of approvals, desk or register.

Starting ticks by role (also what an empty saved list means):

- admin: all
- security: dashboard, approvals, desk, register, visitors, devices
- reception: dashboard, approvals, desk, register, visitors
- guard: approvals, desk, register
- employee: visitors
- super_admin: none

## Approach

Considered:

1. **Modules replace roles for screen access (chosen).** `effectiveModules` drops the role cap; route guards
   check modules (`RequireModule` takes several, any one is enough); service checks such as "site staff"
   use modules instead of role lists. Role stays for meaning (host, admin safety, devices scope, mobile tabs).
2. Keep the role cap and only add the Access page. Rejected: it does not let a CEO see the Dashboard,
   which is the point.
3. A separate permissions table per action. Rejected: more than needed; the module list already exists
   and is stored on the user.

## Data

`users.modules` (text[]) is unchanged. A migration adds `dashboard`, `approvals` and `register` to every
row whose saved list contains `desk`, so nobody loses a screen they have today. Empty lists stay empty
(they mean the role's starting ticks).

## Web

- Access page `/admin/access`: rows = active members (name, role), columns = modules, a checkbox per cell,
  "Save" per changed row (PATCH `users/:id` with `modules`). Search by name. Admin rows show a note that
  an admin always keeps Users.
- User form shows every module (not only the role's); changing the role resets ticks to that role's start.
- Menu and bottom bar follow modules only (no role checks); home page picks the first module the member has.
- Desk page: approve/reject buttons need `approvals`; check-in/out and walk-in need `desk`.

## Left to the builder

Exact column order and wording on the Access page, test names, and how the migration is written.
