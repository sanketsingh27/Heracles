# UI-006: Show fit ranking progress with Beautiful UI

Status: Implemented, reviewed, and committed as `348a763cb7`.  
PR: 3  
Depends on: [UI-005](UI-005-funding-counts.md)

## Probe

`src/job-fit-ranking.ts:21` owns request, abort, polling, and results. Completion merges ranks and returns to `idle`; there is no separate completed hook state. `src/jobs-board.tsx:344` already shows separate queued and running messages. The up-to-date rank order comes from `fitOrder`, not the status label. The [Beautiful UI LoadingState registry](https://www.beautifului.dev/r/loading-state.json) imports its foundation and ships a 100 ms elapsed timer, inline infinite animations, a live region, and an optional external video.

## Work

Adapt only the loading indicator for queued and running. Keep the exact current status text and a single `role="status"` region. Keep errors in `role="alert"` and the existing completion message and list order. Use a 180 ms opacity transition for status changes. Apply `prefers-reduced-motion` so the status is static without movement or loops. Keep the decorative cue hidden from assistive tech. Omit the timer, shimmer, alternate variants, video, and global foundation import; map the needed styles to existing tokens. Preserve the [MIT notice](https://www.beautifului.dev/license).

Likely files: `src/jobs-board.tsx`, `src/jobs-board.css`, and the adapted loading indicator. Do not change `useJobFit`, API records, polling, résumé handling, or the job runner.

## Acceptance

- [ ] Drive queued → running → completed and queued or running → failed using local fixtures and synthetic résumé text. Status is distinct, never invents a percent or a step, and is announced once per actual change. The error and completion text remain available.
- [ ] Confirm rank labels, reasons, ordering, and keyboard focus update without waiting for the animation. With reduced motion, the same text remains readable and no indicator loops run. Confirm no extra timer, media request, or motion package in the change.
- [ ] Run `tests/job-fit.test.mjs`. In the same PR, confirm Saved jobs stays free and inspect the paid quote without starting the paid fetch. Apply the [common PR gate](README.md#gate-for-each-pr).
