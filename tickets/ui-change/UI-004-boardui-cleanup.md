# UI-004: Remove the unused BoardUI kit

Status: Implemented and independently reviewed. PR 1 is not merged.  
PR: 1  
Depends on: [UI-002](UI-002-startup-review.md), [UI-003](UI-003-jobs-cutover.md)

## Probe

The app imports `components/base` in four files: `src/dashboard.tsx`, `src/case-tools.tsx`, `src/jobs-board.tsx`, and `src/job-titles-field.tsx`. BoardUI imports from `components/foundations` and `utils`, so the cleanup needs a second reference pass after those app imports are gone. `styles/globals.css:726` defines `.bui-table`. `src/dashboard.css:245` uses it for narrow-screen cell padding. `styles/theme.css` and `styles/typography.css` still supply application tokens. `ARCHITECTURE.md:10` names BoardUI.

## Work

Remove `components/base`, unused foundations, and BoardUI-only selectors, tokens, helpers, and assets after all consumers migrate. Keep app-used tokens, icons, typography, and responsive rules. Keep any needed table padding under `.funding-table`, not a `.bui-*` selector. Remove `react-aria-components` from the manifest and lockfile only after checking for remaining consumers. Update the BoardUI name in `ARCHITECTURE.md`.

## Acceptance

- [ ] Search production source and CSS for leftover BoardUI imports and selectors. Do not count archived references in `UI-CHANGE.html` and `architecture.html` as active consumers. Verify each deleted token or asset has no remaining user.
- [ ] Run `npm run check` and `npm run build`. Repeat the queue import, case selection, saved-job search, title removal, and Escape focus-return browser checks from UI-002 and UI-003 after deletion.
- [ ] Complete the [common PR gate](README.md#gate-for-each-pr) before merging PR 1. Revert PR 1 if a preserved workflow fails.
