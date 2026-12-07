# Admin tables as cards on phones — short design

**Status:** approved by the user on 2026-12-07.

## Why

The web panel is used on phones. At 375px wide, the Users table is about 1360px wide and the Access table about 1260px. Only the first three columns show. The Edit button needs sideways scrolling. Departments, Designations, Premises, Devices and the Dashboard visits table also spill over.

## Goal

- On screens up to 640px wide, every row of these tables shows as a card:
  - The first cell (name) is the card title.
  - Each other cell is a "Label: value" line.
  - The action buttons sit at the bottom, full width.
- On the Access page, each person is a card with one line per module ("Visitor Desk ☐").
- The Users filters stack one per line, so the select text is not cut off.

## Non-goals

- No change on screens wider than 640px.
- No data, API or logic change.
- Column-header sorting on the Users page is not offered in card view. The list keeps its current order.

## Approaches

| Approach | Trade-off |
|---|---|
| **A. One shared CSS "stack" rule plus a `data-label` on each cell (chosen)** | Small, one rule for every table. Desktop is untouched. |
| B. A separate card component per page for phones | Duplicates markup on six pages, and the two copies can drift apart. |
| C. Keep sideways scrolling and pin the first column | The Edit button still needs scrolling, so it does not fix the problem. |

## Design

- Add the class `stack` to each affected `<table>`. Each `<td>` gets `data-label="<column name>"`.
- In `tokens.css`, under `@media (max-width: 640px)`:
  - `thead` is visually hidden but stays readable by screen readers.
  - Each `tr` becomes a block card.
  - Each `td` becomes a two-column grid, with the label drawn by `td::before { content: attr(data-label) }`.
  - The title cell (`.stack-title`) spans the full width with no label.
  - Action cells (`.stack-actions`) span the full width.
- `.table-scroll` keeps working on desktop.

## Left to the builder

- Exact spacing and colours, using the existing tokens.
- Which cells count as the title or the actions on each page.
