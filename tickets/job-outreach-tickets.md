# Outreach implementation tickets

Product requirements and pilot checklist: [Outreach tab PRD](job-outreach-prd.md).

## Parallel work

Land OUT-A first. After that, OUT-B, OUT-C, OUT-D, and OUT-E can all start against the shared contracts below. They own separate files. Integration order is OUT-B, OUT-C, OUT-D, then OUT-E. OUT-F connects the entry point, registers the routes and cron, and verifies the whole flow. No contact lookup or dispatch runs live by default.

| Ticket | Owns | Starts after | Acceptance |
| --- | --- | --- | --- |
| OUT-A: API and local time | `shared/job-outreach.ts`, `shared/job-outreach-time.ts` | None | One contract for UI and Worker. Nonexistent wall times have no candidate. Repeated wall times require an explicit offset. |
| OUT-B: Draft first, find a contact separately | `worker/job-outreach-prepare.ts`, `worker/job-fit.ts`, `worker/monid.ts` | OUT-A | Save a draft for an open, current strong-fit job with no recipient. Only explicit lookup in Outreach can call the free Monid endpoints. |
| OUT-C: Persist and approve | `migrations/0012_job_outreach.sql`, `migrations/0013_job_outreach_draft_first.sql`, `worker/job-outreach.ts` | OUT-A | One row per listing. Draft edits and explicit approval survive refresh. Competing writes cannot replace an approved snapshot or cancel a claim. |
| OUT-D: Dispatch and Gmail | `worker/job-outreach-dispatch.ts`, `worker/gmail.ts`, `worker/env.ts` | OUT-A | A due, current approval gets one send attempt. Unknown results never retry. The send credential is separate from company-case mail. |
| OUT-E: Review UI | `src/job-outreach.tsx`, optional `src/job-outreach.css` | OUT-A | Group by domain, display recipient history, review the exact send, and support keyboard editing, approval, and cancellation. |
| OUT-F: Integrate and verify | `worker/index.ts`, `wrangler.jsonc`, `worker-configuration.d.ts`, `src/dashboard.tsx`, `src/jobs-board.tsx`, `tests/job-outreach.test.mjs`, `ARCHITECTURE.md` | OUT-B, OUT-C, OUT-D, OUT-E | The Jobs entry and Outreach tab use the same Worker flow. Prove no early, unapproved, duplicate, or paid requests with fixtures and an isolated D1 database. Live pilot remains a separate release gate. |

## UI and HTTP contract

- `OutreachBoard({ selectedListingId }: { selectedListingId: string | null })` reads `GET /api/job-outreach`, then opens the selected record if present. Access the board at `#outreach` or `#outreach/<encoded listing id>`. Closing the drawer returns focus to the record's button or the board heading if the button no longer exists.
- **Draft outreach email** calls `POST /api/job-outreach` with `{ listingId }`. Jobs shows a bottom notification while the request runs. A `ready` result adds an **Open draft** or **Open outreach** link to the saved record without navigating. Neither Monid nor Gmail runs on this request.
- `GET /api/job-outreach` returns `{ sender, lookupEnabled, items }`. A draft can have a null domain and contact. Addressed records show scheduled and confirmed history for the same recipient, across companies.
- `POST /api/job-outreach/:listingId/contact` takes `{ revision, domain }` from an undelivered draft when lookup is enabled. Confirm the official employer domain without relying on the Apply URL. Attach a verified contact without replacing the saved message. If lookup fails, keep the draft.
- `POST /api/job-outreach/:listingId/edit` saves subject and body with the current row revision. A new UUID prevents stale requests from affecting a discarded and recreated draft. Editing a scheduled item removes its approval. Editing a cancelled or blocked item reopens it as a draft.
- `POST /api/job-outreach/:listingId/approve` requires the revision, exact sender, recipient, subject, body, and resolved schedule. Repeat the same approval to get the existing schedule. Approval cannot change a saved draft.
- `POST /api/job-outreach/:listingId/cancel`, `/discard`, and `/confirm-sent` take `{ revision }`. Discard returns `null`. Other mutations return the current item, including `sending` if cancellation loses the claim. Manual confirmation only changes `needs_review` and records a different state from Gmail API acceptance.
- Request and response schemas are in `shared/job-outreach.ts`. `outreachTimes({ date, time, zone })` in `shared/job-outreach-time.ts` returns the valid UTC candidates, with offsets in minutes east of UTC. Both the review and the Worker resolve the wall time. The Worker checks the exact candidate and future time.

## Worker contracts

- `worker/job-fit.ts` exports `currentOutreachFit(db, listingId)` returning `OutreachFit | null`. It shares the ranker's input digest. `OutreachFit` contains `{ listing, detailsJson, resumeId, inputDigest }`. `outreachFitGuard(fit)` returns `{ sql, bindings }`. The SQL expression rechecks the saved listing bytes, current résumé, and exact strong decision inside a D1 write. Do not store `detailsJson` in outreach.
- `worker/job-outreach-prepare.ts` generates subject and body without looking up a recipient. The caller returns an existing draft before calling the model and rechecks fit when saving a new draft. `JOB_OUTREACH_LOOKUP_ENABLED=1` permits a separate Monid lookup after terms and retention review. Save neither the full résumé nor raw provider output in outreach storage.
- `outreachRoute(request, env, pathname)` owns `/api/job-outreach` behind the existing access and same-origin checks. D1 `job_outreach` has `listing_id`, `job_title`, `company`, `domain`, `apply_url`, `contact_json`, `recipient`, `revision`, `subject`, `body`, `notice`, `status`, `approval_json`, `send_at`, `fit_resume_id`, `fit_input_digest`, `claim_at`, `sent_at`, `gmail_id`, `confirmed_at`, and `reason`. Times in numeric columns are UTC epoch milliseconds. `approval_json` is the shared `Approval` object. Claim, edit, and cancel compete on the same row and revision. The snapshot does not change while a claim is active.
- Gmail exports `outreachSender(env)`, `authorizeOutreachSender(env, expectedSender)`, and `sendOutreachMessage(token, approval)`. The last returns `{ kind: 'sent', messageId }`, `{ kind: 'blocked', reason }`, or `{ kind: 'needs_review', reason }`. Use `GMAIL_SEND_REFRESH_TOKEN` with the `gmail.send` scope and bind the configured sender to that Gmail account in the pilot. OAuth errors before submission are blocked. A timeout, unexpected response, or loss after submission is uncertain. Do not use a draft or read credential.
- `dispatchJobOutreach(env, now = Date.now())` runs each minute only when `JOB_OUTREACH_DISPATCH_ENABLED=1`. It checks due time, the 15-minute window, approval revision, current fit and approved sender, then claims by conditional update. Reject stale or missing eligibility before submitting. Turn stale claims into `needs_review`. Never move an uncertain claim back to `scheduled`.

A single per-listing row keeps the claim, cancellation, and edit race in one D1 predicate. Separate job and schedule tables would still need that predicate and would add a second source of state. Keep group identity and recipient history as read views, not mutable records shared between jobs.

## Controlled pilot

First review draft quality without contact lookup or dispatch. Later, evaluate Monid People's API for role relevance and useful, sourced context about each person before choosing a recipient. An address verification result alone is not that research.

1. Review Monid's terms and retention rules before enabling live contact lookup. Check the free quota and verify that a test posting produces a relevant work contact. Do not record personal data or raw provider responses in the pilot results.
2. Use a dedicated Gmail sender and a recipient you control. Configure `GMAIL_SEND_REFRESH_TOKEN` for the `gmail.send` scope only. In the pilot environment, enable `JOB_OUTREACH_DISPATCH_ENABLED=1`.
3. Schedule one known message and cancel a second. Run the scheduler before the due time. Verify neither message was submitted.
4. Let the approved time pass. Match the sender, recipient, subject, and body in Gmail Sent to the approval in Heracles. Verify that the cancelled message does not arrive and that a repeat scheduler run does not send again.
5. Record verified-contact yield, time to a reviewable draft, and send delay. Leave production flags off until the operator confirms the pilot.
