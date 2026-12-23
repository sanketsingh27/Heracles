# UI-003: Migrate Jobs search and details

Status: Implemented and independently reviewed  
PR: 1  
Depends on: [UI-001](UI-001-shadcn-foundation.md)

## Probe

`src/jobs-board.tsx:4` imports BoardUI buttons, badges, drawer, inputs, labels, radio group, selects, spinner, and textarea. `src/job-titles-field.tsx:65` owns the title combobox keyboard interactions. Its chip removal returns focus to the text input. `JobDetails` at `src/jobs-board.tsx:93` aborts the listing request on unmount and sets `isDismissable={false}`. The result row is focused at `src/jobs-board.tsx:355` but is not a dialog trigger, so a controlled Radix Sheet needs explicit focus return to the actual opener. The paid bulk quote and the **Start fetch** action are separate at `src/jobs-board.tsx:375`.

## Work

Migrate `src/jobs-board.tsx`, `src/job-titles-field.tsx`, and their rules in `src/jobs-board.css`. Preserve the existing form state, native dates, autocomplete, results, fit controls, paging, checkpoint, quote boundaries, and detail requests. Use the Radix-based shadcn [Sheet](https://ui.shadcn.com/docs/components/radix/sheet) for the existing end-side modal. Change the modal implementation here; leave custom motion to UI-007. Set explicit button types in forms so action and chip buttons never submit accidentally.

## Acceptance

- [ ] Search a seeded Saved jobs dataset at 390 px and 1440 px. Validate date, source, country, company, and employment controls. Verify the search sends `source: 'sql'`, makes no paid request, and preserves empty results and paging.
- [ ] Add a title with keyboard arrows and Enter. Verify Escape closes suggestions, pasted comma-separated titles still work, the 200-character limit still applies, and removing a named chip focuses the input without submitting the form.
- [ ] Open a listing with Enter. Check the dialog's title, description, loading, error and ready states, and available Apply or View posting link. Tab stays in the dialog. Clicking the backdrop does not dismiss it. Escape and **Close job details** return focus to that exact row. Closing early aborts the request.
- [ ] Use local API fixtures to open the Treg bulk quote without pressing **Start fetch**. Verify opening the quote does not start another page request. Run `tests/job-listings.test.mjs` and apply the [common PR gate](README.md#gate-for-each-pr).
