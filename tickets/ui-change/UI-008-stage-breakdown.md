# UI-008: Show the filtered funding-stage breakdown

Status: Deferred. Needs explicit approval. The HTML defaults to counts only.  
Depends on: [UI-005](UI-005-funding-counts.md). Does not block PR 2.

## Probe

`src/dashboard.tsx:180` filters rows before the table, and `shared/cases.ts:62` already supplies a stage string. [dashboardcn Bar List](https://dashboardcn.com/docs/components/bar-list) accepts named values as plain rows; no new data source is needed.

## Work if approved

Group the same `visible` rows by funding stage and show exact counts below the KPI cards. Preview the registry diff and use the Heracles theme. Do not add a chart package or a second filtering path.

## Acceptance

- [ ] Stage counts sum to **Cases** and update when filters change. Empty and error states do not show a misleading breakdown.
- [ ] Stage names and counts are readable without color or motion at 390 px and 1440 px. Apply the [common PR gate](README.md#gate-for-each-pr).
