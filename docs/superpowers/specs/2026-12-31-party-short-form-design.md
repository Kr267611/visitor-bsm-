# Short QR form for regular parties — design

**Status:** approved by the user on 2026-12-31 (party or marka, plus mobile number).

## Why

Regular parties come often. They should not have to fill the full visitor form. The user asked for "party name or marka, that's it", and then chose to keep the mobile number too, so there is a way to know who came.

## What the visitor sees

```
Visitor check-in
[ Party / Marka ]  [ Other visitor ]

Party name or marka
[ RAM TE...            ]
  RAM TEXTILES · RAM TEX
Mobile number
[ 98765 43210          ]
[ Go in ]
```

## Rules

- The tabs show only when OTP is off and the business has at least one party. Otherwise the page is as before.
- "Other visitor" is the existing form, unchanged.
- **Go in** follows the premises setting. Without approval the visitor is Inside at once; with approval the button is "Send request" and the guard approves.
- No name, photo, purpose or host is asked. The visit is saved with purpose "Party visit" and no host.
- Consent: a line above the button says what is stored, with a link to the privacy notice. Tapping the button is the consent.
- The visit shows as the party, for example "RAM TEXTILES (RAM TEX)", on every staff screen, the pass and the register.
- **The number is not proved.** So the short form never shows, changes or deletes a name or photo saved earlier for that number.
- Search shows exact matches first, then names or markas starting with the text, then the rest. On a sample of 60 live markas, 1 did not show even when typed in full.
- If the server is asleep (free plan), the QR page waits for it and says so, the same as the login page.

## Approaches

| Approach | Trade-off |
|---|---|
| **A. A short form in its own tab, with its own check-in route (chosen)** | The full form and its rules stay as they are. |
| B. Make the full form's fields optional once a party is picked | One form, but every rule gets an exception and the form changes while it is being filled. |
| C. A separate QR poster for parties | No tabs, but two posters to print and explain. |

## Non-goals

- Cleaning the party list (6,555 rows, some look like bank or salary accounts). Separate work.
- Asking for the person's name.
