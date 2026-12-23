# UI-007: Animate the existing job details sheet

Status: Implemented, reviewed, and committed as `634cbf19b5`.  
PR: 3  
Depends on: [UI-005](UI-005-funding-counts.md)

## Probe

`src/jobs-board.tsx:385` currently mounts `JobDetails` only while a row is selected. Its data fetch uses `row.id` and aborts on unmount at `src/jobs-board.tsx:96`. Clearing selection and unmounting the entire dialog immediately makes a CSS exit impossible. The replacement in UI-003 already provides the modal and opener focus contract; PR 3 only adds timing.

## Work

Use the same Radix Sheet and the existing selection. Use a 220 ms CSS transform for opening and a shorter transform for closing. Let the visual exit finish without keeping a closed dialog interactive or delaying focus return. Preserve the request cancellation on close and reset the detail state when switching rows. Skip movement for `prefers-reduced-motion`. Do not add a motion library or animate result reordering.

Likely files: `src/jobs-board.tsx`, `src/jobs-board.css`, and the sheet styles from UI-003. Scope the timing to job details.

## Acceptance

- [ ] At 390 px and 1440 px, open from a saved job result with Enter, tab through the dialog, and close using Escape or **Close job details**. Focus returns to the same row immediately. Clicking outside still does not dismiss the sheet.
- [ ] Open and close normally, then close and reopen quickly on another listing. Check the shorter exit finishes, no stale listing appears, and a closed dialog cannot trap focus or accept input. Close while detail is loading and confirm the request is aborted.
- [ ] Repeat with reduced motion. The sheet opens and closes without movement, and keyboard behavior is unchanged. Apply the [common PR gate](README.md#gate-for-each-pr).
