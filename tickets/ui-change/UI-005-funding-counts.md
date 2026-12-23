# UI-005: Add filtered funding counts

Status: Implemented, reviewed, and committed as `de411b645f`; contrast follow-up `3d044335df`.  
PR: 2  
Depends on: [UI-004](UI-004-boardui-cleanup.md)

## Probe

`src/dashboard.tsx:180` computes `visible`, the same rows used by the funding table. `shared/cases.ts:53` allows only `needs_research` and `skipped` for queue status. Qualification is a separate request in `src/case-tools.tsx:191`. The [dashboardcn KPI registry item](https://dashboardcn.com/r/kpi-card.json) imports trend and delta helpers and declares `recharts` and `lucide-react`, even when the card renders neither trend nor delta.

## Work

Above the table, show **Cases**, **Needs research**, and **Skipped** from `visible` when `queue.state === 'ready'`. Adapt the [KPI card](https://dashboardcn.com/docs/components/kpi-card) to label and count only, using the Heracles theme and shadcn Card. Preview the registry, keep its license notice, and omit trend, delta, tooltip, chart, and additional icon dependencies that the count-only version does not use. Keep the table, current queue counter, selection, filters, and API unchanged. The stage breakdown is not in this ticket.

Likely files: `src/dashboard.tsx`, `src/dashboard.css`, and the count-only card in `components/ui/`.

## Acceptance

- [ ] Import test cases that yield both queue statuses. Filter by search, stage, sector, and funding month, then clear. For each state, **Cases** equals the visible table row count, and **Needs research** plus **Skipped** equals **Cases**. Qualification does not change the classification shown by the queue.
- [ ] Show three zeros for an empty ready queue or no matches. Hide all cards while loading or after an error. Retry restores them when the queue is ready. Case selection and the existing empty message still work.
- [ ] Read the cards at 390 px and 1440 px without horizontal overflow. Confirm the manifest and production output do not add `recharts` or `lucide-react`. Apply the [common PR gate](README.md#gate-for-each-pr).
