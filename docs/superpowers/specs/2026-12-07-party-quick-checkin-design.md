# Party field on the QR form — design

**Status:** approved by the user on 2026-12-07 (simplified version).

## Why

BSM's regular parties send people (owner, munim, driver, anyone) to meet Master ji or other staff. Staff should see at once which party a visitor comes from. The user wants the QR form to stay exactly as it is, with one more field: **Party / marka**. The visitor types the party name or marka and picks it from a list, the same way "Who are you here to meet?" works today. Visitors who are not from a listed party leave it blank.

## What changes for the visitor

```
Your name          [__________]
Mobile number      [__________]
Party or marka     [ RAM TE...        ]   <- new; list appears after 3 letters
                     RAM TEXTILES · RAM TEX
Company or firm    [__________]           <- hidden once a party is picked
Purpose ... About ... Whom to meet ... Photo ... Consent   (unchanged)
```

- The field is optional. Hint under it: "Regular party? Type your party name or marka and pick it from the list. Others leave this blank."
- After picking: "Party: RAM TEXTILES (RAM TEX) · Change". The Company field is hidden, because the party name is saved as the visitor's company.
- Everything else on the form is unchanged.

## Goals

1. **`Party` table** per business: `id`, `businessId`, `name` (unique per business), `marka` (optional), `createdAt`. Nothing else from the ERP is stored.
2. **`Visit.partyId`**: optional link to the party picked on the form. It is cleared if the party is deleted.
3. **Parties page** in the admin panel (`/admin/parties`), behind a new `parties` module labelled "Parties". It is on by default for the admin and reception roles. On it:
   - a search box and the list (name, marka), shown as cards on phones like the other admin tables
   - **Add party** (name, optional marka), **Edit** and **Delete**
   - **Upload list**: an Excel (`.xlsx`, or the ERP's `.xls` that is really xlsx) or a `.csv` file
     - Columns are found by heading. **Name** (or "Party", "Party Name") becomes the name. **Group** (or "Marka") becomes the marka. Every other column is ignored.
     - Safety rule: if the file has an **Account Type** column, only party accounts are kept. Those are `SUNDRY DEBTORS`, `BROKER/AGENT`, and every type starting with `CREDITORS` except `CREDITORS FOR SALARY` and the directors' remuneration type. This keeps staff names, salary accounts, banks and assets out of the public search. Without that column, every row is kept.
     - Saving adds new names and updates the marka of names already there. Nothing is deleted.
     - Afterwards the page says, for example: "4,352 parties saved: 4,352 new, 0 updated. 2,204 rows skipped (staff, salary, bank and other non-party accounts)."
4. **Public party search**: `GET public/premises/:business/:premises/parties?q=`.
   - It works with OTP on or off, so it does not need the check-in session.
   - Fewer than 3 letters returns an empty list.
   - It matches the name or marka anywhere, ignoring capitals.
   - It returns at most 8 results, each with only `id`, `name` and `marka`.
   - It is under the existing public rate limit.
5. **Check-in** accepts an optional `partyId`.
   - If the party is not found in this business: 422 "Please choose your party from the list again."
   - If it is found, the visit saves `partyId`. The visitor's company is saved as the party name, plus the marka in brackets when the marka differs from the name.
   - Every staff screen (approvals, Inside list, register, host message) already shows the company, so staff see the party there with no further change.

## Non-goals

- Changing or removing any existing form field.
- Any other ERP column: mobile, GST, address, stop flags.
- Live sync with the ERP. The admin re-uploads when parties change.

## Anti-goals

- **The public form must not hand out BSM's customer list.** This is why search needs 3 letters, returns at most 8 results, and gives no data beyond name and marka.
- **Staff, salary and bank accounts must not appear as parties.**

## Approaches

| Approach | Trade-off |
|---|---|
| **A. Upload the ERP export on a Parties page (chosen)** | Uses the file BSM already has. Re-uploading keeps it fresh. Needs a small xlsx reader in the browser. |
| B. Add parties one by one | No file handling, but about 4,350 parties is too many. Kept as **Add party** for new ones. |
| C. Live ERP sync | The ERP has no reachable API, and it would cost money. |

## The user's file (checked 2026-12-07; counts only)

- 6,556 accounts in total. About 4,350 are party accounts under the rule above.
- The marka (Group column) is filled for 4,224 of them.
- One marka can cover many parties (up to 95), so results show both the name and the marka.
- The file is named `.xls` but is really an xlsx zip.

## Calls made while writing this

- The Company field hides when a party is picked, and the party name is saved as the company. This avoids two boxes asking the same thing, and staff screens show the party with no other change.
- The search needs no session, so it also works when OTP is on.
- Reception gets the Parties page by default, so a new party can be added while the visitor is at the gate.

## Left to the builder

- The xlsx reader: a small unzip library plus the browser's XML parser, loaded only on the Parties page.
- The upload is sent in one request of at most 10,000 rows.
