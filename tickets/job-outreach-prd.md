# Heracles Outreach tab PRD

**Status:** Implemented and verified with isolated D1 and provider fixtures. Live provider pilot pending.  
**Primary user:** A Heracles operator who wants to contact employers about selected jobs.  
**Decision:** Heracles owns drafts, approval, and scheduling. Gmail sends the approved email when it is due. This replaces the earlier proposal to schedule each draft in Gmail.

## Problem and outcome

The Jobs board ranks listings against the operator's saved CV. To pursue a strong match, the operator still needs to find a credible contact, write a note, and remember when to send it. Heracles should let the operator do that work in one place and see what happened after approval.

Add an **Outreach** tab next to **Jobs**. Group outreach by company, but tie each email to one job listing. The operator can prepare and review drafts, approve a send time, and cancel or reschedule before dispatch. The original Apply action is unchanged. Outreach does not submit an application.

## Scope

- Start from an open listing with a current **Strong fit** decision. The operator selects the listing; ranking never starts outreach automatically.
- Use Monid to find a verified work contact. Start with a recruiter in the relevant function or location. If none qualifies, try a manager in the relevant function. Display the actual role. Do not claim the person owns the opening without evidence.
- Prepare one short, editable initial email per listing. Show earlier scheduled or sent outreach to the same address, including messages for other jobs at the company.
- Keep drafts and schedules in Heracles. After approval, send through the operator's Gmail account without further action in Gmail.
- Exclude bulk approval, recurring sends, paid contact lookup, guessed or personal addresses, attachments, automatic follow-ups, and reply tracking. Leave company-case outreach unchanged.

## User flow

1. **Start in Jobs.** Open a strong-fit listing and select **Draft outreach email**. If outreach already exists, reuse it. Retry an old blank draft saved after the drafting skill check found no match.
2. **Find a contact.** Confirm the official employer domain if it is missing. Search Monid. Show the contact's name, role, profile link, verified work address, and verification date. If no contact qualifies, explain the reason. Keep the application link available.
3. **Review in Outreach.** Open the draft under its company. Expand **Job description** to read the saved posting. Edit the email or select **Regenerate email**, with optional writing instructions. Select a future date, time, and time zone. Review any earlier outreach to the recipient before approval.
4. **Approve and schedule.** Show the exact sender, recipient, message, and local send time. **Approve and schedule** authorizes only that version. Show the scheduled item in the Outreach tab. The operator can close Heracles without interrupting dispatch.
5. **See the result.** The tab shows **Sent** after Gmail accepts the email. If the outcome is uncertain, show **Needs review**. If Gmail accepts nothing, show the reason and the allowed next action.

## Functional requirements

| ID | Requirement |
| --- | --- |
| OUT-01 | Add **Outreach** to the existing navigation. Group records by verified employer identity, not display name alone. Show each job, recipient, status, and scheduled or sent time where applicable. Sort scheduled items by the next send time. Show an empty state that links to Jobs. |
| OUT-02 | Validate eligibility on the Worker. Read the saved listing and its current fit decision. A closed or missing listing, a stale decision, or a changed CV cannot create or approve outreach based on the old decision. Opening the Jobs board, ranking listings, and opening listing details must make no Monid outreach calls. |
| OUT-03 | Use the Monid `sft` endpoints `/free/linkedin/search` and `/free/people/enrich`. Bound lookup attempts. Accept a contact only if their current employer matches the company, Monid marks the work email verified, and the employer and email domains match the confirmed official domain. A posting URL hosted by a job board or application service is not evidence of an employer domain. Stop on quota exhaustion. Never switch to a paid endpoint. |
| OUT-04 | Draft a plain-text email from the job and relevant CV evidence. If no skill from the drafting list matches both the job and CV, write about the role without claims about the operator's experience. Regeneration accepts optional writing instructions and replaces only a current, unscheduled draft after successful generation. Failure leaves the saved draft unchanged. Treat the listing and CV as data, not instructions. Do not invent experience, a referral, or an application status. Do not provide the model with the recipient's email, the full CV, or mailbox contents. |
| OUT-05 | Save one initial outreach record per listing. Recover the draft after refresh. Subject and body are editable; the recipient must come from a verified contact. Discarding an unscheduled draft sends nothing. Company grouping does not merge jobs or messages. |
| OUT-06 | Resolve the chosen date, time, and named time zone to a future UTC instant and keep both. Display the chosen zone, not just the browser zone. Reject invalid local times and ask the operator to disambiguate repeated times during a daylight-saving change. Show the same instant after reload in another zone. |
| OUT-07 | Require explicit approval of the exact sender, recipient, subject, body, and send time. Store that version as an immutable snapshot for dispatch. Repeated approval of the same version must return the existing schedule. An edit to an approved field invalidates approval. Approve again before dispatch. |
| OUT-08 | Let the operator cancel or reschedule before the Worker claims the approved message. Cancellation and claim must compete on the same D1 state. If cancellation wins, no Gmail call occurs. If claim wins, return **Sending** and do not show a successful cancellation. Do not offer recall after Gmail accepts the message. |
| OUT-09 | A Cloudflare Worker claims only current, approved, due messages. Before leaving Heracles, block sends whose saved listing is closed or whose fit or approved sender is no longer current. Send the approved snapshot through Gmail. Do not call Gmail before the stored UTC instant. Do not promise delivery at the exact minute. |
| OUT-10 | Show **Sent** only when Gmail returns a valid success response and message ID. A timeout, an invalid response after submission, or an interrupted claim can leave acceptance unknown. Mark the item **Needs review**, direct the operator to check Gmail Sent, and never send it again automatically. Do not allow the same uncertain item to be rescheduled. |
| OUT-11 | Keep contact, draft, and schedule data private. Use existing operator access and same-origin checks. Keyboard users can open a draft, edit it, pick a time, approve, and cancel. Announce progress and errors and return focus to the originating control when a review closes. |

## State and recovery

| State | Meaning | Operator action |
| --- | --- | --- |
| Finding contact | Monid lookup is in progress. No mail can go out. | Wait or leave the tab. |
| Contact unavailable | No verified match, missing domain, free quota reached, or lookup failed. | Confirm the domain, retry when the issue clears, or apply directly. |
| Draft | A draft exists but has no active approval. | Edit, discard, or approve with a send time. |
| Scheduled | One version is approved and waiting for its due time. | Cancel or edit. An edit returns the item to Draft and removes the active approval. |
| Sending | The Worker claimed the approved version. | Wait. Heracles cannot guarantee cancellation after claim. |
| Sent | Gmail accepted the email. This does not prove receipt or a reply. | Review in Outreach or Gmail Sent. |
| Cancelled | The schedule was removed before dispatch. | Reopen as a draft and approve a new time if wanted. |
| Blocked | Heracles did not submit the message or Gmail explicitly rejected it. | Resolve the stated cause, then review and approve a new time. |
| Needs review | Heracles cannot tell whether Gmail accepted the message. | Check Gmail Sent. Do not retry from Heracles. If Gmail acceptance can be confirmed, record it separately from an API-confirmed send. |

If the draft model is unavailable, keep the verified contact and let the operator enter the subject and body. If Gmail authorization is missing or expired, keep the draft and show how to reconnect. A reconnect must not schedule messages that the operator never reapproved.

**Proposed pilot default:** A message more than 15 minutes past its approved time enters **Blocked** instead of sending as part of an outage backlog. Confirm this default in the pilot. A slightly late send may still occur within the allowed window. Never send early.

## Data, providers, and boundaries

- **Navigation and entry point.** Add the tab in [`src/dashboard.tsx`](../src/dashboard.tsx). Start from job details in [`src/jobs-board.tsx`](../src/jobs-board.tsx). Add worker endpoints behind existing access controls in [`worker/index.ts`](../worker/index.ts).
- **Eligibility and contact.** Reuse saved listings and fit decisions from [`worker/job-listings.ts`](../worker/job-listings.ts) and [`worker/job-fit.ts`](../worker/job-fit.ts). Reuse validation and free endpoints in [`worker/monid.ts`](../worker/monid.ts). Keep company-case contact records separate from job outreach records.
- **Record and dispatch.** D1 owns the listing reference, verified contact, draft and approved version, UTC send time, display zone, dispatch state, and Gmail receipt. Claim by a conditional state change before the external write. A stale claim moves to **Needs review**, not back to **Scheduled**. The scheduler reads this record. It does not ask a model to choose whom to contact or rewrite an approved message.
- **Gmail.** Use [`users.messages.send`](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/send) with the `gmail.send` scope and reuse MIME handling in [`worker/gmail.ts`](../worker/gmail.ts). Request send-only authorization for this workflow. Do not use the Gmail draft API or add mailbox read access. Scheduled items appear in Heracles, not in Gmail Scheduled. Gmail Sent shows accepted sends.
- **Cloudflare.** Add the [`scheduled()` handler](https://developers.cloudflare.com/workers/runtime-apis/handlers/scheduled/) to the existing Worker and configure the trigger in [`wrangler.jsonc`](../wrangler.jsonc). Keep live dispatch disabled until the controlled Gmail pilot passes and the operator enables it.
- **Privacy.** Keep tokens, CV excerpts, email contents, and recipient addresses out of logs. Do not store raw provider responses or a second copy of the CV. Confirm [Monid's terms](https://monid.ai/legal/terms) and the endpoint's retention rules before live contact lookup. [Monid advertises a free quota](https://monid.ai/lp/free-people-api); account limits and contact yield still need a live check.

## Implementation sequence

See [Outreach implementation tickets](job-outreach-tickets.md) for component interfaces, file ownership, and parallel work.

1. **Outreach tab and drafts.** Add navigation, per-job records, contact lookup, and message review. Verify with seeded jobs and provider fixtures. Gmail dispatch remains disabled.
2. **Approval and scheduling.** Add approval of an immutable version, time-zone handling, schedule display, cancellation, and rescheduling. Verify with a controlled clock and no Gmail writes.
3. **Scheduled dispatch.** Add the D1 claim, Gmail send, and final states. Run the controlled Gmail pilot before enabling production dispatch. Each step depends on the step before it.

## Acceptance and controlled pilot

- [ ] Use a seeded strong-fit listing to create a draft. Reload Outreach and find the same email under the same company and job. A second job at the same company has a separate record. A second preparation request for the same job does not create another record.
- [ ] Test no verified contact, a wrong employer, a wrong domain, a personal address, and free quota exhaustion. None creates a draft for an unverified recipient or starts a paid lookup.
- [ ] Approve one future time. Render the same instant after switching browser zones. Cover nonexistent and repeated local times. Edit the body or time and prove the old approval cannot send.
- [ ] Run two concurrent approval requests and two concurrent dispatch attempts. Observe one schedule and one Gmail submission. Simulate a cancellation that wins and one that loses the claim. Neither path shows a false status.
- [ ] Use a controlled sender and recipient for the Gmail pilot. Verify the exact approved body and recipient. Run before the due time and verify no Gmail submission. Dispatch when due, confirm the accepted message in Gmail Sent, and confirm the cancelled message never arrives.
- [ ] Simulate an uncertain Gmail response and a Worker interruption after claim. Run the scheduler again. The item moves to **Needs review** and no new Gmail call occurs. Simulate an overdue item and a closed saved listing. Both block without a Gmail call.
- [ ] Complete the draft, approval, and cancellation flow by keyboard. Check visible focus, status announcements, the empty state, and explicit labels for date, time, and zone.

Record verified-contact yield, time to the first reviewable draft, and send delay during the pilot. Set targets after collection. Release gates are zero unapproved, early, or duplicate sends in the acceptance scenarios and zero paid contact requests. Do not include personal data in the pilot report.
