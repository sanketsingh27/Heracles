# UI-002: Migrate Startup review and case tools

Status: Implemented and independently reviewed  
PR: 1  
Depends on: [UI-001](UI-001-shadcn-foundation.md)

## Probe

`src/dashboard.tsx:4` imports BoardUI buttons, search, select, badges, counter, spinner, table, and accordion. The queue uses a `filter:` sentinel for each All option and explicitly returns focus to search after clearing. The row button selects a case and focuses the details section at widths up to 1050 px. `src/case-tools.tsx:33` mounts a tool's contents only after its first expansion; those children load API data when they mount. Losing that behavior can issue requests before the user opens a tool or reset form state on collapse.

## Work

Replace the controls in `src/dashboard.tsx` and `src/case-tools.tsx`. Update local styles in `src/dashboard.css` as needed. Keep the current queue counter in PR 1. Keep the table semantic and its case-selection action a button. Preserve labelled fields, native file inputs, form names and validation, independent tool mounting after first open, and all current API calls.

## Acceptance

- [ ] Import a valid funding JSON file into local D1. At 390 px and 1440 px, use the keyboard to search, set each of Stage, Sector, and Funding month, and clear filters. Clear returns focus to search. The queue retains its loading, empty, error, and retry behavior.
- [ ] Confirm the accessible table name, column and row headers, current selection, and case button names. Press Enter on a case. At 390 px, focus moves to the details section. At 1440 px, the selected row and details update without moving focus away from the button.
- [ ] Open and close case tools by keyboard. No tool load occurs before first expansion. Collapse and reopen do not discard the mounted tool state. Approve a synthetic PDF without sharing it. Email must still offer draft actions only. Check visible and announced success or error feedback without calling external providers.
- [ ] Run the relevant scenarios in `tests/integrations.test.mjs` and apply the [common PR gate](README.md#gate-for-each-pr).
