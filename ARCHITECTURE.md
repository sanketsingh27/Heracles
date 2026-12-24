# Heracles architecture

Heracles is a private web dashboard for job outreach to India-based Seed to Series A B2B software and AI startups. It prioritizes Applied AI engineering, with software and backend roles also in scope. A company without an open role qualifies only when public evidence and the candidate's work support a specific pitch.

## Deployment

```mermaid
flowchart LR
    Owner[Operator] --> Access[Cloudflare Access]
    Access --> App[Worker and BoardUI dashboard]
    App --> D1[(D1: cases and workflow)]
    App --> R2[(Private R2: artifact files)]
    Reader[Recipient] --> Share[Revocable artifact route]
    Share --> D1
    Share --> R2
    App <-->|Provider adapters| Vendors[Mindcase / Monid / Gmail / OpenAI]
    Runner[VPS: isolated Codex runner] -->|Claim and complete jobs over HTTPS| App
```

**Cloudflare Workers** serve the React dashboard and private API. **D1** is the source of truth for application records and uses SQLite semantics. **R2** stores versioned PDFs and other approved artifact files, not the case records. Use Cloudflare Access on the operator hostname and disable alternate public entry points. Expose only the artifact route on the share hostname. Disable direct public access to the R2 bucket.

Keep the VPS only for jobs that require the Codex CLI or a project workspace. A Worker cannot launch the CLI. The runner claims a bounded job with a lease and submits a validated result. It has no D1, R2, Monid, or Gmail credentials. The Worker rejects expired leases and cannot apply a completion twice. Replacing Codex means replacing the runner, not the case schema or dashboard. A hosted model can use the same job contract without the VPS.

Run `npm ci`, `npm run db:migrate`, and `npm run dev` to open the dashboard with local D1 and R2. Manual JSON import, queue review, and private PDF storage do not need provider credentials. Use **Fetch from Mindcase** to import funding from the current and previous two UTC calendar months. Heracles fetches Seed, Pre-Series A, and Series A rounds, joins companies by `companyId`, and adds only operating companies headquartered in India. Review each case for sector and role fit before qualifying it.

## Domain interfaces

Signatures below describe contracts, not interfaces to scaffold before they have a caller.

| Boundary and owner | Input → output | Invariant |
| --- | --- | --- |
| Dashboard → case API | `listCases() → CaseSummary[]`; `importFunding(FundingBatch) → ImportReceipt` | Read D1. An import validates the whole batch before any write. |
| Funding adapter → intake | `readRounds(window) → FundingRound[]`; `readCompanies(ids) → Company[]` | Map by Mindcase `roundId` and `companyId`. Keep round month distinct from import time. |
| Research → model runner | `claimJob() → LeasedJob`; `completeJob(lease, result)` | Research returns facts with evidence IDs, hypotheses, and a fit decision. Missing evidence or invalid output cannot advance a case. |
| Contacts → outreach | `findContact(company, role) → VerifiedWorkContact or NoMatch` | Look up only qualified companies. Record employer match, role, verification source, and date. Never guess an email. |
| Artifacts → review | `createRevision(case, content) → ArtifactRevision`; `publishRevision(id) → ShareLink` | The operator approves new builds and publishing. A share link resolves only to the approved revision. A PDF attachment uses that same revision. |
| Company-case mailbox → outreach | `saveDraft(message) → MailboxDraftRef`; `readLinkedThread(ref) → ThreadSnapshot` | Heracles creates company-case drafts. The operator sends them in Gmail. |
| Jobs → job outreach | `outreachRoute` creates drafts, finds contacts on request, and approves schedules | One draft per saved listing. Drafting needs a current strong fit, not a recipient. Approval also needs a verified recipient. |
| Cron → Gmail | `dispatchJobOutreach` claims a due approval in D1, then invokes Gmail `users.messages.send` | Claim, edit, and cancellation compete on the same row. Only a valid Gmail message ID marks the item Sent. An uncertain attempt never retries. |

D1 owns `Company`, `FundingRound`, and `Case`. A company has at most one case in this workflow. A later round can update evidence, but it cannot reset the case's decisions. Evidence, verified contacts, artifact revisions, and Gmail references belong to their case. Keep artifact approval and mailbox state separate: the draft can exist before the operator sends it, and the artifact can be revoked without changing mail history.

## Provider contracts

| Provider | Official source | Integration |
| --- | --- | --- |
| Mindcase | [Funding rounds](https://mindcase.co/api/india-funding/rounds), [Companies](https://mindcase.co/api/india-funding/companies) | Join by `companyId`. Follow the job result path if an inline result is truncated. The dataset refreshes monthly. |
| Monid | [Free People API](https://monid.ai/lp/free-people-api), [Search and enrichment fields](https://github.com/monid-ai/skills/blob/main/skills/find-me-customers/SKILL.md), [Terms](https://monid.ai/legal/terms) | Look up a role after you qualify the case. Store a work address only if Monid marks it verified and the employer and email domains match the company website. No paid fallback. |
| Gmail | [Drafts](https://developers.google.com/workspace/gmail/api/guides/drafts), [Threads](https://developers.google.com/workspace/gmail/api/guides/threads), [OAuth scopes](https://developers.google.com/workspace/gmail/api/auth/scopes), [User data policy](https://developers.google.com/workspace/workspace-api-user-data-developer-policy) | Create MIME drafts. Add thread ID, matching subject, and reply headers for follow-ups. Request mailbox read access separately. A missing draft is not proof of send; match a sent message or ask for reconciliation. |
| Codex | [Non-interactive mode](https://learn.chatgpt.com/docs/non-interactive-mode) | Submit structured jobs and validate response schemas. Give the runner only the evidence it needs. Never pass raw mailbox history by default. |
| Cloudflare | [React on Workers](https://developers.cloudflare.com/workers/framework-guides/web-apps/react/), [Local D1](https://developers.cloudflare.com/d1/best-practices/local-development/), [R2 bindings](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/) | Serve the dashboard and API from one project. Apply tracked D1 migrations. Stream artifacts from private R2 after checking the share token. |

## Connect providers locally

Put the values in `.dev.vars` and restart Vite. Keep this file private. In production, use `npx wrangler secret put NAME` for keys, passwords, and tokens.

| Feature | Worker settings |
| --- | --- |
| Funding fetch | `MINDCASE_API_KEY` |
| Work contact lookup | `MONID_API_KEY` |
| Gmail drafts | `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_FROM_EMAIL`, `GMAIL_DRAFT_REFRESH_TOKEN` |
| Gmail thread metadata and follow-ups | `GMAIL_READ_REFRESH_TOKEN`, in addition to the Gmail draft settings |
| Job outreach contact lookup | `MONID_API_KEY` and `JOB_OUTREACH_LOOKUP_ENABLED=1`. Review Monid terms and retention before enabling. |
| Job outreach scheduling and dispatch | `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_FROM_EMAIL`, and `GMAIL_SEND_REFRESH_TOKEN`. Set `JOB_OUTREACH_DISPATCH_ENABLED=1` only for the controlled pilot or after the pilot passes. |
| Job fit ranking | `OPENAI_API_KEY`. Use an OpenAI API key with billing enabled. |
| Codex runner for proposals | `RUNNER_TOKEN`. Use the same high-entropy token on the runner and Worker. |

### Gmail consent

1. Enable the Gmail API in Google Cloud. Create a Web OAuth client and configure the consent screen for your mailbox.
2. Add `https://developers.google.com/oauthplayground` as an authorized redirect URI. In the [OAuth Playground](https://developers.google.com/oauthplayground), enable **Use your own OAuth credentials** and enter the client ID and secret.
3. Authorize `https://www.googleapis.com/auth/gmail.compose` with offline access. Exchange the authorization code for tokens and store the refresh token as `GMAIL_DRAFT_REFRESH_TOKEN`.
4. Repeat with only `https://www.googleapis.com/auth/gmail.metadata`. Store the refresh token as `GMAIL_READ_REFRESH_TOKEN`. Use the same mailbox for both.
5. Set `GMAIL_FROM_EMAIL` to that mailbox. External Google apps in Testing may issue refresh tokens that expire after seven days. Check the OAuth publishing and verification requirements before production use.

For company cases, Heracles calls only the draft API, even though the compose scope grants send permission. Check Gmail before retrying an uncertain draft write. Heracles creates follow-up drafts only when it can match the original sent message, no reply is present, and the recipient has not changed. Otherwise reconcile the thread in Gmail.

### Rank open jobs

On the **Jobs** board, choose **Add résumé** or **Edit résumé**. Paste your résumé text in the editor and save. Heracles shows the matching jobs first, then ranks open listings in batches of up to 25. Results show a fit label. Open a job and read **Résumé match** for the reason. Ranking does not need the Codex runner.

Heracles saves fit decisions in the private database. It reuses a decision when the résumé and the job details used for ranking still match. In a batch with new or changed jobs, Heracles sends only those jobs and the résumé text to OpenAI. If you replace the résumé, Heracles deletes its old decisions.

Remove contact details before you save the résumé. Ranking stores no extra copy of the résumé text.

### Draft a job outreach email

Open a strong-fit job and choose **Draft outreach email**. The notification stays at the bottom of the job details. If you close the details, it moves to the bottom corner of the Jobs page. Heracles saves the draft in **Outreach** without Monid or Gmail. Select **Open draft** to review and edit the saved email. If OpenAI cannot write the email, the notification explains why and lets you open the blank draft.

### Find a recipient and schedule a job outreach email

Keep live lookup and dispatch disabled while you review draft quality. When lookup is enabled, confirm the official employer domain from the saved draft and choose **Find verified contact**. Heracles uses only Monid's free lookup endpoints. Research about individual people is not part of this step yet. The Apply link remains separate.

Create a separate OAuth grant for the account in `GMAIL_FROM_EMAIL`. Request only `https://www.googleapis.com/auth/gmail.send` with offline access and store the refresh token as `GMAIL_SEND_REFRESH_TOKEN`. Do not reuse a company-case draft or read token. Verify the sender account with the controlled Gmail pilot before enabling production dispatch.

Choose a future local time and time zone, then review the exact sender, recipient, subject, body, and time before you approve. An edit removes the active approval. Cancel before the Worker claims the message. The once-a-minute trigger does not send early. It blocks approvals more than 15 minutes overdue. If Gmail acceptance is uncertain, check Gmail Sent. Heracles will not submit the message again.

Run `node --test tests/job-outreach.test.mjs` to verify the Worker with isolated D1 and provider fixtures. Follow the [Outreach pilot checklist](tickets/job-outreach-tickets.md#controlled-pilot) before enabling real contact lookup or dispatch.

If Outreach reports that the database is not set up, run `npx wrangler d1 migrations list heracles --local`. Review pending migrations before applying them. Drafting without a recipient requires `0013_job_outreach_draft_first.sql`.

For API failures with a reference, find the same `errorId` in the `npm run dev` terminal. For a deployed Worker, start `npx wrangler tail heracles --format json --search heracles.request_failed` before the next failure. The structured record includes the operation, HTTP status, and failure category. It excludes raw errors, URLs, request headers, bodies, and provider responses.

### Find Indian places in a job description

On the **Jobs** board, select **India** and enter a name in **City**. The list shows cities from saved jobs in the selected date range. Select a city, then choose **Search**. A city selection switches the source to **Saved jobs**. The database icon marks saved results. The cloud download icon marks results fetched from Treg in the current search.

Open a job on the **Jobs** board. **Places in the job description** shows work locations and other places in separate groups. Read the quote under each place to see why it appears. The provider's **Location** field does not change.

The Worker checks the saved description when you open the job. It uses a local catalog of Indian cities, states, union territories, and aliases. A plain “Remote” does not mean “Remote within India.” The detector does not cover every place or phrase, so an absent match does not mean the job is unavailable in that place. This check does not call an external service.

### Run proposal jobs with Codex

Install the Codex CLI and a current Node.js release on the VPS. Run `node scripts/codex-runner.mjs` as a dedicated unprivileged OS user. Schedule it at your preferred interval. Each invocation claims at most one proposal job, then exits. The runner cannot publish artifacts or send email.

Set `HERACLES_ORIGIN`, `RUNNER_TOKEN`, and `CODEX_API_KEY` in the runner's private environment. `HERACLES_ORIGIN` must be the operator's HTTPS origin or an HTTP loopback origin for local use. To use an existing Codex login instead of an API key, authenticate as the runner user and point `CODEX_HOME` at its auth store.

### Cloudflare deployment

1. Create the D1 database `heracles` and replace the local `database_id` in `wrangler.jsonc`. Create the private R2 bucket `heracles-artifacts`. Do not enable `r2.dev` or attach a domain directly to the bucket.
2. Bind the operator and public share hostnames as Worker Custom Domains. Protect the operator hostname with a Cloudflare Access application that allows only your account. Keep `workers.dev` and preview URLs disabled.
3. Configure `OPERATOR_ORIGIN` and `SHARE_ORIGIN` as distinct HTTPS origins without trailing slashes. Set `ACCESS_TEAM_DOMAIN` to your `https://<team>.cloudflareaccess.com` URL and `ACCESS_AUD` to the operator application's audience tag.
4. For the VPS, create a more specific Cloudflare Access Service Auth application on `/api/runner/*`. Restrict it to the runner's service token. Set `CF_ACCESS_CLIENT_ID` and `CF_ACCESS_CLIENT_SECRET` on the VPS alongside `RUNNER_TOKEN`.
5. Apply remote D1 migrations with `npx wrangler d1 migrations apply heracles --remote`. Build with `npm run build` and deploy with `npx wrangler deploy`. Before using real data, verify that the share hostname serves only a valid `/share/<token>` and that the operator hostname rejects requests without Access.

Upload a PDF to a qualified case and download it before approval. Use **Approve PDF** to make it eligible for attachment without making it public. Use **Create public link** only if you want anyone with the URL to download that revision. Copy the URL before leaving the case. Replacing or revoking a link invalidates the old URL but does not remove copies already downloaded or attached.
