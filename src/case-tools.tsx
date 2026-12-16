import { useEffect, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import type { z } from 'zod';
import { Button } from '@/components/base/buttons/button';
import { contact } from '../shared/contacts';
import { jobList } from '../shared/jobs';
import { mailboxDraft, mailboxThread } from '../shared/mailbox';
import { artifactLink, artifactList, artifactRevision, ok, qualification } from '../shared/workspace';
import { postJson, readJson } from './api';

type TaskState = { kind: 'idle' | 'busy' } | { kind: 'ok' | 'error'; message: string };

function useTask() {
  const [state, setState] = useState<TaskState>({ kind: 'idle' });
  async function run(work: () => Promise<string | void>) {
    setState({ kind: 'busy' });
    try {
      const message = await work();
      setState(message ? { kind: 'ok', message } : { kind: 'idle' });
    } catch (error) {
      setState({ kind: 'error', message: error instanceof Error ? error.message : 'The request failed.' });
    }
  }
  return { state, busy: state.kind === 'busy', run };
}

function Feedback({ state }: { state: TaskState }) {
  return <><p className="tool-error" role="alert">{state.kind === 'error' ? state.message : ''}</p><p className="muted" role="status">{state.kind === 'busy' ? 'Working…' : state.kind === 'ok' ? state.message : ''}</p></>;
}

function Tool({ title, children }: { title: string; children: ReactNode }) {
  const [opened, setOpened] = useState(false);
  return <details className="case-tool" onToggle={event => { if (event.currentTarget.open) setOpened(true); }}>
    <summary>{title}</summary>
    {opened && <div className="case-tool-body">{children}</div>}
  </details>;
}

function Research({ base, qualified }: { base: string; qualified: boolean }) {
  const task = useTask();
  const [jobs, setJobs] = useState<z.output<typeof jobList>>([]);
  const path = `${base}/jobs`;
  async function refresh() {
    setJobs(await readJson(path, jobList));
  }
  useEffect(() => { void task.run(refresh); }, [path]);

  function enqueue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    void task.run(async () => {
      await postJson(path, jobList.element, {
        kind: fields.get('kind'), brief: fields.get('brief'),
        evidence: [{ url: fields.get('url'), excerpt: fields.get('excerpt') }],
      });
      await refresh();
      return 'Job queued. Refresh after the Codex runner picks it up.';
    });
  }

  return <>
    <p className="muted">Codex uses the evidence you provide. Review its output before acting on it.</p>
    <form className="tool-form" onSubmit={enqueue}>
      <label>Job<select name="kind"><option value="research">Research role fit</option>{qualified && <option value="artifact">Propose an artifact</option>}</select></label>
      <label>Brief<textarea name="brief" required rows={3} /></label>
      <label>Public source URL<input name="url" type="url" required /></label>
      <label>Evidence excerpt<textarea name="excerpt" required rows={2} /></label>
      <div className="tool-actions"><Button type="submit" disabled={task.busy}>Queue job</Button><Button variant="secondary" disabled={task.busy} onClick={() => void task.run(refresh)}>Refresh jobs</Button></div>
    </form>
    {jobs.map(job => <details className="job-result" key={job.id}>
      <summary>{job.kind === 'research' ? 'Role research' : 'Artifact proposal'}: {job.status}</summary>
      <p className="tool-copy">{job.brief}</p>
      {job.result && <div className="tool-copy"><strong>{job.result.title}</strong><p>{job.result.summary}</p><ul>{job.result.claims.map((claim, i) => <li key={i}>{claim.text} {claim.evidenceIndexes.map(index => <span key={index}>[{index + 1}] </span>)}</li>)}</ul></div>}
      {job.error && <p className="tool-error">{job.error}</p>}
      <ol>{job.evidence.map((item, index) => <li key={index}><p>{item.url}</p><p>{item.excerpt}</p></li>)}</ol>
    </details>)}
    <Feedback state={task.state} />
  </>;
}

function Contacts({ base, onChange }: { base: string; onChange: () => void }) {
  const task = useTask();
  const [person, setPerson] = useState<z.output<typeof contact> | null>(null);
  const path = `${base}/contact`;
  const result = contact.nullable();
  useEffect(() => { void task.run(async () => { setPerson(await readJson(path, result)); }); }, [path]);
  function lookup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const role = new FormData(event.currentTarget).get('role');
    void task.run(async () => {
      const match = await postJson(path, result, { role });
      if (match) {
        setPerson(match);
        onChange();
      }
      return match ? 'Verified work contact saved.' : 'No new verified match. Any previously saved contact was kept.';
    });
  }
  return <>
    {person && <div><strong>{person.name}</strong><p>{person.role}</p><p>{person.email}</p><a href={person.profileUrl} target="_blank" rel="noreferrer">LinkedIn profile</a><p className="muted">Verified {person.verifiedAt.slice(0, 10)}</p></div>}
    <form className="tool-form" onSubmit={lookup}>
      <label>Contact role<input name="role" maxLength={100} placeholder="Engineering lead" required /></label>
      <Button type="submit" disabled={task.busy}>Find work contact</Button>
    </form>
    <Feedback state={task.state} />
  </>;
}

function Artifacts({ base, onApprove }: { base: string; onApprove: () => void }) {
  const task = useTask();
  const [files, setFiles] = useState<z.output<typeof artifactList>>([]);
  const [link, setLink] = useState<z.output<typeof artifactLink>>();
  const path = `${base}/artifacts`;
  async function refresh() {
    setFiles(await readJson(path, artifactList));
  }
  useEffect(() => { void task.run(refresh); }, [path]);

  function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const file = new FormData(form).get('pdf');
    if (!(file instanceof File) || !file.size) return;
    void task.run(async () => {
      if (file.size > 2 * 1024 * 1024) throw new Error('Choose a PDF under 2 MiB.');
      await readJson(`${path}?${new URLSearchParams({ filename: file.name })}`, artifactRevision, {
        method: 'POST', headers: { 'Content-Type': 'application/pdf' }, body: file,
      });
      form.reset();
      await refresh();
      return 'Private PDF saved.';
    });
  }

  return <>
    <p className="muted">Download and review a PDF before making it public. Links can be revoked.</p>
    <form className="tool-form" onSubmit={upload}>
      <label>PDF revision<input name="pdf" type="file" accept="application/pdf,.pdf" required /></label>
      <Button type="submit" disabled={task.busy}>Upload private PDF</Button>
    </form>
    {files.map(file => <div className="artifact-row" key={file.id}>
      <a href={`${path}/${file.id}`}>{file.filename}</a>
      <p className="muted">{file.shared ? 'Public link active' : file.approved ? 'Approved · no public link' : 'Private · not approved'}</p>
      <div className="tool-actions">
        {!file.approved ? <Button variant="secondary" disabled={task.busy} onClick={() => void task.run(async () => {
          await readJson(`${path}/${file.id}/approve`, artifactRevision, { method: 'POST' });
          onApprove();
          await refresh();
          return 'PDF approved. It stays private unless you create a public link.';
        })}>Approve PDF</Button> : <Button variant="secondary" disabled={task.busy} onClick={() => void task.run(async () => {
          setLink(await readJson(`${path}/${file.id}/share`, artifactLink, { method: 'POST' }));
          await refresh();
          return 'Share link created. Copy it before leaving this case.';
        })}>{file.shared ? 'Replace public link' : 'Create public link'}</Button>}
        {file.shared && <Button variant="secondary" disabled={task.busy} onClick={() => void task.run(async () => {
          await readJson(`${path}/${file.id}/share`, ok, { method: 'DELETE' });
          setLink(value => value?.id === file.id ? undefined : value);
          await refresh();
          return 'Share link revoked.';
        })}>Revoke link</Button>}
      </div>
      {link?.id === file.id && <label className="tool-form">Share link<input readOnly value={link.url} onFocus={event => event.currentTarget.select()} /></label>}
    </div>)}
    <Feedback state={task.state} />
  </>;
}

function Mailbox({ base, revision }: { base: string; revision: number }) {
  const task = useTask();
  const [draft, setDraft] = useState<z.output<typeof mailboxDraft>['draft']>(null);
  const [thread, setThread] = useState<z.output<typeof mailboxThread>['thread']>(null);
  const [files, setFiles] = useState<z.output<typeof artifactList>>([]);
  const [recipient, setRecipient] = useState<string>();
  const draftPath = `${base}/draft`;
  useEffect(() => { void task.run(async () => {
    const [{ draft }, artifacts, person] = await Promise.all([
      readJson(draftPath, mailboxDraft),
      readJson(`${base}/artifacts`, artifactList),
      readJson(`${base}/contact`, contact.nullable()),
    ]);
    setDraft(draft);
    setFiles(artifacts.filter(file => file.approved));
    setRecipient(person?.email);
  }); }, [base, revision]);

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const artifactId = fields.get('artifactId') || undefined;
    void task.run(async () => {
      const result = await postJson(draftPath, mailboxDraft, { subject: fields.get('subject'), body: fields.get('body'), recipient, artifactId });
      setDraft(result.draft);
      return 'Draft saved. Review and send it in Gmail.';
    });
  }

  return <>
    <p className="muted">{recipient ? `To: ${recipient}` : 'Find a verified work contact to save a draft.'} Heracles does not send email.</p>
    <form className="tool-form" onSubmit={save}>
      <label>Subject<input name="subject" maxLength={200} required /></label>
      <label>Message<textarea name="body" rows={5} required /></label>
      {files.length > 0 && <label>Approved PDF<select name="artifactId"><option value="">No attachment</option>{files.map(file => <option key={file.id} value={file.id}>{file.filename}</option>)}</select></label>}
      <Button type="submit" disabled={task.busy || !recipient}>{draft ? 'Update Gmail draft' : 'Save Gmail draft'}</Button>
    </form>
    {draft && <div className="tool-actions"><a href="https://mail.google.com/mail/u/0/#drafts" target="_blank" rel="noreferrer">Open Gmail drafts</a><Button variant="secondary" disabled={task.busy} onClick={() => void task.run(async () => {
      const result = await readJson(`${base}/thread`, mailboxThread);
      setThread(result.thread);
      return result.thread ? 'Thread checked.' : 'No linked thread found.';
    })}>Check thread</Button></div>}
    {thread && <ul>{thread.messages.map(message => <li key={message.id}>{message.sent ? 'Sent' : 'Not marked sent'}{message.date && ` · ${message.date}`}{message.from && <p>{message.from}</p>}</li>)}</ul>}
    {thread?.messages.some(message => message.sent) && <form className="tool-form" onSubmit={event => {
      event.preventDefault();
      const fields = new FormData(event.currentTarget);
      void task.run(async () => {
        setDraft((await postJson(`${base}/follow-up`, mailboxDraft, { body: fields.get('body'), recipient })).draft);
        return 'Follow-up draft saved. Review and send it in Gmail.';
      });
    }}><label>Follow-up message<textarea name="body" rows={4} required /></label><Button type="submit" disabled={task.busy || !recipient}>Save follow-up draft</Button></form>}
    <Feedback state={task.state} />
  </>;
}

export function CaseTools({ companyId }: { companyId: string }) {
  const base = `/api/cases/${encodeURIComponent(companyId)}`;
  const task = useTask();
  const [qualified, setQualified] = useState<boolean>();
  const [revision, setRevision] = useState(0);
  const refreshMailboxInputs = () => setRevision(value => value + 1);
  useEffect(() => { void task.run(async () => {
    setQualified((await readJson(`${base}/qualification`, qualification)).qualified);
  }); }, [base]);
  return <div className="case-tools">
    <Tool title="Research with Codex"><Research base={base} qualified={qualified === true} /></Tool>
    {qualified === false && <div className="case-tool-body">
      <p className="muted">Confirm the company fits before looking up a contact or preparing outreach.</p>
      <Button variant="secondary" disabled={task.busy} onClick={() => void task.run(async () => {
        setQualified((await readJson(`${base}/qualification`, qualification, { method: 'POST' })).qualified);
        return 'Case qualified for outreach.';
      })}>Qualify for outreach</Button>
    </div>}
    <Feedback state={task.state} />
    {qualified && <>
      <Tool title="Work contact · Monid"><Contacts base={base} onChange={refreshMailboxInputs} /></Tool>
      <Tool title="PDF revisions and sharing"><Artifacts base={base} onApprove={refreshMailboxInputs} /></Tool>
      <Tool title="Gmail drafts and thread"><Mailbox base={base} revision={revision} /></Tool>
    </>}
  </div>;
}
