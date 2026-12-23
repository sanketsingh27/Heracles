# UI-009: Change the private PDF approval UI

Status: Deferred. Needs explicit approval. The HTML defaults to the current approval button and list.  
Depends on: [UI-004](UI-004-boardui-cleanup.md). Does not block PR 3.

## Probe

`src/case-tools.tsx:105` gates PDF approval and public sharing separately. Approval POSTs to `/approve` and refreshes the server state; sharing is a separate `/share` call. The [Beautiful UI ApprovalCard registry](https://www.beautifului.dev/r/approval-card.json) auto-advances single-choice answers and sets its success state before the submission callback. It is not safe to drop in unchanged for an explicit, server-confirmed approval.

## Work if approved

Adapt the card for an explicit **Approve PDF** action. Keep the existing approval request and separate share action. Remove question auto-advance and optimistic success. Keep the Heracles theme and do not add a second button system.

## Acceptance

- [ ] On a private local PDF, success appears only after the approval response. A rejected request leaves the file private and unapproved and shows an error. Dismissal and keyboard navigation alone make no request.
- [ ] Approval never calls `/share`. A public link appears only after a separate explicit share action. Draft email behavior is unchanged.
- [ ] Verify the private-to-approved-to-shared sequence against local D1 and R2 and the relevant scenario in `tests/integrations.test.mjs`. Apply the [common PR gate](README.md#gate-for-each-pr).
