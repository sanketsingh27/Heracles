# Heracles dashboard UI tickets

Source: [UI-CHANGE.html](../../UI-CHANGE.html). Replace BoardUI without changing the existing Startup review and Jobs layouts or workflows. Add filtered case counts, then Jobs fit feedback and drawer motion.

All seven planned tickets are implemented, independently reviewed, and committed. The complete local stack is on `heracles/ui-pr3` at `3d044335df`. The reviewed PR 1 and PR 2 points remain at `heracles/ui-pr1` and `heracles/ui-pr2`. Follow-up commits were stacked directly without merging into `main`.

## Landing order

| PR | Ticket | Depends on |
| --- | --- | --- |
| 1 | [UI-001: Set up Radix shadcn and map the theme](UI-001-shadcn-foundation.md) | Trunk |
| 1 | [UI-002: Migrate Startup review and case tools](UI-002-startup-review.md) | UI-001 |
| 1 | [UI-003: Migrate Jobs search and details](UI-003-jobs-cutover.md) | UI-001 |
| 1 | [UI-004: Remove the unused BoardUI kit](UI-004-boardui-cleanup.md) | UI-002, UI-003 |
| 2 | [UI-005: Add filtered funding counts](UI-005-funding-counts.md) | UI-004 |
| 3 | [UI-006: Show fit ranking progress](UI-006-fit-progress.md) | UI-005 |
| 3 | [UI-007: Animate the job details sheet](UI-007-job-sheet-motion.md) | UI-005 |

UI-002 and UI-003 can proceed in parallel after UI-001. UI-006 and UI-007 land in the same PR. Sequence their edits to `src/jobs-board.tsx` or give that file one owner.

## Deferred decisions

| Ticket | Default in the HTML | If approved |
| --- | --- | --- |
| [UI-008: Show counts by funding stage](UI-008-stage-breakdown.md) | Counts only | After UI-005; does not block PR 2 |
| [UI-009: Change the private PDF approval UI](UI-009-pdf-approval.md) | Keep the current approval action and list | After UI-004; does not block PR 3 |

## Gate for each PR

- [ ] Run `npm run check` and `npm run build`. Run the relevant existing tests listed in the tickets and drive the affected browser workflows in an isolated worktree. Run `npm run db:migrate` and `npm run dev` for local D1 and R2 checks. Use synthetic cases, listings, PDFs, and résumé text. Do not call paid providers.
- [ ] Check at 390 px and 1440 px. Keep the existing layout, names, keyboard and focus behavior, dark theme, and live status. Get UI review before merge. Do not merge the next PR before this gate passes.
- [ ] Preview each registry item with `shadcn add --dry-run` before copying. Keep required license notices. Scope the copied styles to the components. Do not add a reset, font set, icon set, theme switch, chart package, or motion package.
- [ ] Capture the baseline on the PR's immediate base before the change. Proposed limits from the HTML: at most 30 KiB additional gzip JavaScript at first load and at most 50 ms added median interaction latency. Measure compressed first-load JavaScript on `#queue` and `#jobs` using production builds. Compare five browser traces per side using the same device, cache policy, and local data. Trace queue keyboard selection and saved-job sheet open in PR 1, funded-case filter to table and KPI update in PR 2, and fit status update and job sheet open in PR 3. Measure each interaction separately. Do not count provider response time as UI latency.
- [ ] Keep each PR independently revertible. Reverting PR 2 must leave the shadcn cutover intact. Reverting PR 3 must leave the queue counts intact.

## Boundaries

Keep `#queue`, `#jobs`, case selection, job search limits, provider costs, the Worker, D1, R2, API contracts, GPT runner, and access rules. Saved search stays free. PDF approval stays private until a separate share action. Email stays draft-only. Do not introduce a new AI chat.

## PR 1 verification

- Independent reviews passed for UI-001 through UI-004. The active-source scan found no BoardUI or `react-aria-components` references.
- `npm run check`, `npm run build`, and eight scoped tests passed after cleanup. The tests covered saved Jobs, fit ranking, local access behavior, private R2 revisions, and Gmail drafts.
- Local WebKit checks passed for queue search and selection, saved-job search, and modal keyboard behavior at 390 px and 1440 px. Separate local checks covered all funding filters, private PDF approval, draft retention, title chips, a stubbed Treg quote without a paid fetch, and dark mode.
- The first-load gzip JavaScript and five alternating keyboard interaction traces per build stayed within the proposed limits. The trace evidence is `/tmp/heracles-ui.pwoJJB/browser-traces.json`.

## PR 2 and PR 3 verification

- `npm run check`, `npm run build`, and eight scoped tests passed on the final source.
- At 390 px and 1440 px, the funded-case cards matched the visible rows across search, each filter, empty results, and Retry. Qualification left counts unchanged. The final KPI labels passed the 4.5:1 contrast check in both themes.
- Local fixtures verified queued, running, completed, and failed fit states, immediate reordering, and reduced-motion behavior. Saved jobs loaded from local SQL. Inspecting the stubbed paid quote made no additional request.
- Chrome keyboard checks at 390 px and 1440 px verified focus trapping, immediate focus return, rapid reopen, and no movement under reduced motion. The exiting visual copy kept the drawer scroll position. Closing a loading sheet canceled its request. Paired entrance and exit captures passed motion review.
- The first-load gzip and five alternating interaction traces per build stayed within the proposed limits. Evidence: `/tmp/heracles-ui.pwoJJB/pr2-traces.json` and `/tmp/heracles-ui.pwoJJB/pr3-traces.json`.
