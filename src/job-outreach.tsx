import { useEffect, useMemo, useRef, useState } from 'react';
import { z } from 'zod';
import { Accordion, AccordionItem } from '@/components/base/accordion/accordion';
import { Button } from '@/components/base/buttons/button';
import { Drawer, DrawerBody, DrawerHeader } from '@/components/base/drawer/drawer';
import { Textarea } from '@/components/base/textarea/textarea';
import { outreachContactInput, outreachInstructionLimit, outreachItem, outreachList, outreachResult, type OutreachItem, type OutreachSchedule } from '../shared/job-outreach';
import { outreachTimes } from '../shared/job-outreach-time';
import { jobListingDetail } from '../shared/job-listings';
import { postJson, readJson } from './api';
import './jobs-board.css';
import './job-outreach.css';

const labels: Record<OutreachItem['status'], string> = {
  draft: 'Draft', scheduled: 'Scheduled', sending: 'Sending', sent: 'Sent', confirmed: 'Manually confirmed',
  cancelled: 'Cancelled', blocked: 'Blocked', needs_review: 'Needs review',
};

function offsetLabel(minutes: number) {
  const sign = minutes < 0 ? '-' : '+';
  const value = Math.abs(minutes);
  return `UTC${sign}${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`;
}

function scheduleLabel(schedule: OutreachSchedule) {
  return `${schedule.date} ${schedule.time} ${schedule.zone} (${offsetLabel(schedule.offsetMinutes)})`;
}
function outcomeTime(item: OutreachItem) {
  if (item.status !== 'sent' && item.status !== 'confirmed') return null;
  const instant = item.status === 'sent' ? item.sentAt : item.confirmedAt;
  const zone = item.approval.schedule.zone;
  return `${new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: zone }).format(instant)} ${zone} (${new Intl.DateTimeFormat('en', { timeZone: zone, timeZoneName: 'longOffset' }).formatToParts(instant).find(part => part.type === 'timeZoneName')?.value ?? 'GMT'})`;
}
function safeLink(value: string | null) {
  const url = value ? URL.parse(value) : null;
  return url && ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : null;
}

function JobDescription({ listingId }: { listingId: string }) {
  const [description, setDescription] = useState<string | null>();

  useEffect(() => {
    const controller = new AbortController();
    readJson(`/api/job-listings/${encodeURIComponent(listingId)}`, jobListingDetail, { signal: controller.signal })
      .then(listing => { if (!controller.signal.aborted) setDescription(listing.description); })
      .catch(() => { if (!controller.signal.aborted) setDescription(null); });
    return () => controller.abort();
  }, [listingId]);

  return <Accordion variant="separated">
    <AccordionItem id="outreach-job-description" title="Job description">
      {description?.trim()
        ? <div tabIndex={0} role="region" aria-label="Saved job description" className="outreach-body max-h-64 overflow-y-auto">{description}</div>
        : <p role="status">{description === undefined ? 'Loading job description…' : 'No saved job description is available.'}</p>}
    </AccordionItem>
  </Accordion>;
}

function Review({ item, sender, items, busy, lookupEnabled, onMutation, onContact }: {
  item: OutreachItem; sender: string | null; items: OutreachItem[]; busy: boolean; lookupEnabled: boolean;
  onMutation: (action: string, body: unknown, message: string) => Promise<void>;
  onContact: (input: z.infer<typeof outreachContactInput>) => Promise<void>;
}) {
  const [subject, setSubject] = useState(item.subject);
  const [body, setBody] = useState(item.body);
  const [editing, setEditing] = useState(item.status === 'draft');
  const [date, setDate] = useState(item.approval?.schedule.date ?? '');
  const [time, setTime] = useState(item.approval?.schedule.time ?? '');
  const [zone, setZone] = useState(item.approval?.schedule.zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC');
  const [offset, setOffset] = useState<number | null>(null);
  const [validation, setValidation] = useState('');
  const [instructions, setInstructions] = useState('');
  const candidates = useMemo(() => outreachTimes({ date, time, zone }), [date, time, zone]);
  const [confirmedInGmail, setConfirmedInGmail] = useState(false);
  const [domain, setDomain] = useState('');
  const [officialDomain, setOfficialDomain] = useState(false);
  const schedule = candidates.length === 1 ? candidates[0] : candidates.find(candidate => candidate.offsetMinutes === offset);
  const dirty = subject !== item.subject || body !== item.body;
  const history = item.contact ? items.filter(other => other.listingId !== item.listingId && other.contact?.email.toLowerCase() === item.contact?.email.toLowerCase() && ['scheduled', 'sent', 'confirmed'].includes(other.status))
    .sort((a, b) => (a.approval?.schedule.sendAt ?? 0) - (b.approval?.schedule.sendAt ?? 0)) : [];
  const apply = safeLink(item.applyUrl);
  const canDraft = item.status === 'draft';

  function approve() {
    if (!item.contact) return;
    if (dirty) { setValidation('Save your draft before approving it.'); return; }
    if (!sender) { setValidation('Connect the send-only Gmail account, then close this review and refresh statuses.'); return; }
    if (!subject.trim() || !body.trim()) { setValidation('Enter a subject and message before approval.'); return; }
    if (!schedule) { setValidation(candidates.length > 1 ? 'Choose an offset for this repeated local time.' : 'Enter a valid date, time, and IANA time zone. This local time may not exist.'); return; }
    if (schedule.sendAt <= Date.now()) { setValidation('Choose a future send time.'); return; }
    setValidation('');
    void onMutation('approve', { revision: item.revision, sender, recipient: item.contact.email, subject, body, schedule }, 'Outreach scheduled.');
  }

  return <>
    <dl className="jobs-facts">
      <div><dt>Status</dt><dd>{labels[item.status]}</dd></div>
      {item.domain && <div><dt>Official domain</dt><dd>{item.domain}</dd></div>}
      {item.contact && <>
        <div><dt>Contact</dt><dd>{item.contact.name}, {item.contact.role}</dd></div>
        <div><dt>Verified address</dt><dd>{item.contact.email}</dd></div>
        <div><dt>Verified on</dt><dd><time dateTime={item.contact.verifiedAt}>{item.contact.verifiedAt.slice(0, 10)}</time></dd></div>
        <div><dt>Profile</dt><dd><a href={item.contact.profileUrl} target="_blank" rel="noopener noreferrer">View LinkedIn profile (opens in a new tab)</a></dd></div>
      </>}
      {apply && <div><dt>Job</dt><dd><a href={apply} target="_blank" rel="noopener noreferrer">Apply (opens in a new tab)</a></dd></div>}
      {item.contact && <div><dt>Sender</dt><dd>{item.approval?.sender ?? sender ?? 'Not configured'}</dd></div>}
      <div><dt>Recipient</dt><dd>{item.approval?.recipient ?? item.contact?.email ?? 'No recipient'}</dd></div>
      {item.approval && <div><dt>Approved time</dt><dd>{scheduleLabel(item.approval.schedule)}</dd></div>}
      {outcomeTime(item) && <div><dt>{item.status === 'sent' ? 'Sent' : 'Confirmed'}</dt><dd>{outcomeTime(item)}</dd></div>}
    </dl>
    {item.notice && <p>{item.notice}</p>}
    {'reason' in item && <p>{item.reason}</p>}
    {item.contact && <section aria-labelledby="outreach-history-heading">
      <h3 id="outreach-history-heading">Other outreach to this address</h3>
      {history.length === 0 ? <p>No other scheduled or confirmed outreach.</p> : <ul className="outreach-history">{history.map(other => <li key={other.listingId}>
        <strong>{other.jobTitle}</strong> · {other.company} ({other.domain}) · {labels[other.status]} · {outcomeTime(other) ?? (other.approval && scheduleLabel(other.approval.schedule))}
      </li>)}</ul>}
    </section>}
    <section className="outreach-message" aria-labelledby="outreach-message-heading">
      <h3 id="outreach-message-heading">Message</h3>
      {editing ? <>
        <label className="jobs-native-field">Subject<input className="jobs-native-input outreach-input" value={subject} maxLength={200} disabled={busy} onChange={event => setSubject(event.target.value)} /></label>
        <label className="jobs-native-field">Body<textarea className="jobs-native-input outreach-input" rows={9} maxLength={12000} value={body} disabled={busy} onChange={event => setBody(event.target.value)} /></label>
        <div className="jobs-actions">
          <Button disabled={busy} onClick={() => { setValidation(''); void onMutation('edit', { revision: item.revision, subject, body }, 'Draft saved.'); }}>Save draft</Button>
          <Button variant="secondary" disabled={busy} onClick={() => { setSubject(item.subject); setBody(item.body); setEditing(false); setValidation(''); }}>Discard changes</Button>
        </div>
      </> : <>
        <p><strong>Subject:</strong> {item.subject || 'No subject'}</p>
        <p className="outreach-body">{item.body || 'No message'}</p>
        {['draft', 'scheduled', 'blocked', 'cancelled'].includes(item.status) && <Button disabled={busy} onClick={() => setEditing(true)}>{item.status === 'scheduled' ? 'Reopen and edit' : item.status === 'draft' ? 'Edit draft' : 'Reopen as draft'}</Button>}
        {item.status === 'scheduled' && <p>Saving an edit removes the current approval.</p>}
      </>}
    </section>
    {canDraft && <section className="outreach-message" aria-labelledby="outreach-regenerate-heading">
      <h3 id="outreach-regenerate-heading">Regenerate email</h3>
      <Textarea label="Instructions (optional)" placeholder="Use a friendly tone and keep it brief."
        hint="OpenAI receives your instructions. A new draft replaces the saved subject and body."
        rows={2} maxLength={outreachInstructionLimit} value={instructions} onChange={setInstructions} isDisabled={busy} />
      {dirty && <p>Save or discard your changes before regenerating.</p>}
      <div className="jobs-actions">
        <Button variant="secondary" disabled={busy || dirty} onClick={() => {
          setValidation('');
          void onMutation('regenerate', { revision: item.revision, instructions: instructions.trim() || undefined }, 'Email regenerated.');
        }}>Regenerate email</Button>
      </div>
    </section>}
    {canDraft && !item.contact && lookupEnabled && <form className="outreach-message" onSubmit={event => {
      event.preventDefault();
      if (dirty) { setValidation('Save your draft before finding a contact.'); return; }
      if (!officialDomain) { setValidation('Confirm this is the official employer domain, not a job board.'); return; }
      const input = outreachContactInput.safeParse({ revision: item.revision, domain });
      if (!input.success) { setValidation(input.error.issues[0]?.message ?? 'Enter a valid employer domain.'); return; }
      setValidation('');
      void onContact(input.data);
    }}>
      <h3>Find a recipient</h3>
      <label className="jobs-native-field">Official employer domain<input className="jobs-native-input outreach-input" value={domain} onChange={event => { setDomain(event.target.value); setOfficialDomain(false); }} placeholder="example.com" /></label>
      <label className="outreach-radio"><input type="checkbox" checked={officialDomain} onChange={event => setOfficialDomain(event.target.checked)} />I confirm this is the official employer domain, not a job board.</label>
      {dirty && <p>Save your draft before finding a contact.</p>}
      <Button type="submit" disabled={busy || dirty}>Find contact</Button>
    </form>}
    {canDraft && item.contact && <section className="outreach-message" aria-labelledby="outreach-schedule-heading">
      <h3 id="outreach-schedule-heading">Schedule</h3>
      <label className="jobs-native-field">Date<input className="jobs-native-input outreach-input" type="date" value={date} onChange={event => { setDate(event.target.value); setOffset(null); }} /></label>
      <label className="jobs-native-field">Time<input className="jobs-native-input outreach-input" type="time" value={time} onChange={event => { setTime(event.target.value); setOffset(null); }} /></label>
      <label className="jobs-native-field">IANA time zone<input className="jobs-native-input outreach-input" value={zone} onChange={event => { setZone(event.target.value); setOffset(null); }} placeholder="America/New_York" /></label>
      {candidates.length > 1 && <fieldset><legend>This time occurs twice. Choose an offset.</legend>{candidates.map(candidate => <label className="outreach-radio" key={candidate.offsetMinutes}><input type="radio" name="outreach-offset" checked={offset === candidate.offsetMinutes} onChange={() => setOffset(candidate.offsetMinutes)} />{offsetLabel(candidate.offsetMinutes)}</label>)}</fieldset>}
      <div className="outreach-preview"><h3>Approval preview</h3><p><strong>From:</strong> {sender ?? 'Not configured'}</p><p><strong>To:</strong> {item.contact.email}</p><p><strong>Subject:</strong> {item.subject || 'No subject'}</p><p className="outreach-body">{item.body || 'No message'}</p><p><strong>Send time:</strong> {schedule ? scheduleLabel(schedule) : 'Choose a valid time and offset'}</p></div>
      <p className="jobs-error" role="alert">{validation}</p>
      <div className="jobs-actions">
        <Button disabled={busy} onClick={approve}>Approve and schedule</Button>
        <Button variant="secondary" disabled={busy} onClick={() => void onMutation('discard', { revision: item.revision }, 'Draft discarded.')}>Discard draft</Button>
      </div>
    </section>}
    {canDraft && !item.contact && <>
      <p className="jobs-error" role="alert">{validation}</p>
      <Button variant="secondary" disabled={busy} onClick={() => void onMutation('discard', { revision: item.revision }, 'Draft discarded.')}>Discard draft</Button>
    </>}
    {item.status === 'scheduled' && <Button variant="secondary" disabled={busy} onClick={() => void onMutation('cancel', { revision: item.revision }, 'Schedule cancelled.')}>Cancel schedule</Button>}
    {item.status === 'sending' && <p>This message is being sent and cannot be edited or cancelled.</p>}
    {item.status === 'needs_review' && <section className="outreach-message">
      <h3>Check Gmail Sent</h3>
      <p>The send outcome is uncertain. Check Gmail Sent before recording confirmation. Do not resend this message.</p>
      <a href="https://mail.google.com/mail/u/0/#sent" target="_blank" rel="noopener noreferrer">Open Gmail Sent (opens in a new tab)</a>
      <label className="outreach-radio">
        <input type="checkbox" checked={confirmedInGmail} onChange={event => setConfirmedInGmail(event.target.checked)} />
        I checked Gmail Sent and confirmed this message was sent.
      </label>
      <Button disabled={busy || !confirmedInGmail} onClick={() => void onMutation('confirm-sent', { revision: item.revision }, 'Manual confirmation recorded.')}>Confirm sent manually</Button>
    </section>}
  </>;
}

export function OutreachBoard({ selectedListingId }: { selectedListingId: string | null }) {
  const [data, setData] = useState<z.infer<typeof outreachList> | null>(null);
  const hadSelection = useRef(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const reviewHeading = useRef<HTMLSpanElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!selectedListingId) {
      if (hadSelection.current) {
        const target = trigger.current?.isConnected ? trigger.current : heading.current;
        const frame = requestAnimationFrame(() => target?.focus());
        hadSelection.current = false;
        return () => cancelAnimationFrame(frame);
      }
      heading.current?.focus();
    }
    hadSelection.current = Boolean(selectedListingId);
  }, [selectedListingId]);

  async function refresh() {
    setBusy(true); setError(''); setStatus('Refreshing outreach…');
    try { setData(await readJson('/api/job-outreach', outreachList)); setStatus('Outreach refreshed.'); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not load outreach.'); setStatus(''); }
    finally { setBusy(false); }
  }
  useEffect(() => { void refresh(); }, []);

  const item = data?.items.find(row => row.listingId === selectedListingId);
  async function mutate(action: string, body: unknown, message: string) {
    if (!item) return;
    reviewHeading.current?.focus();
    setBusy(true); setError(''); setStatus(action === 'regenerate' ? 'Regenerating email…' : 'Saving outreach…');
    try {
      const result = await postJson(`/api/job-outreach/${encodeURIComponent(item.listingId)}/${action}`, action === 'discard' ? outreachItem.nullable() : outreachItem, body);
      setData(current => current && { ...current, items: result ? current.items.map(row => row.listingId === item.listingId ? result : row) : current.items.filter(row => row.listingId !== item.listingId) });
      setStatus(action === 'cancel' && result?.status !== 'cancelled' ? 'Cancellation did not take effect. Check the current status.' : message);
      if (!result) window.location.hash = 'outreach';
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not update outreach.'); setStatus(''); }
    finally { setBusy(false); }
  }
  async function findContact(input: z.infer<typeof outreachContactInput>) {
    if (!item) return;
    setBusy(true); setError(''); setStatus('Finding a contact…');
    try {
      const result = await postJson(`/api/job-outreach/${encodeURIComponent(item.listingId)}/contact`, outreachResult, input);
      if (result.outcome === 'unavailable') {
        setError(result.message);
        setStatus('');
      } else {
        setData(current => current && { ...current, items: current.items.map(row => row.listingId === item.listingId ? result.item : row) });
        setStatus('Contact found.');
      }
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not find a contact.'); setStatus(''); }
    finally { setBusy(false); }
  }
  const groups = new Map<string, OutreachItem[]>();
  for (const row of data?.items ?? []) {
    const key = row.contact && row.domain ? row.domain : '';
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  const earliest = (rows: OutreachItem[]) => rows.reduce((time, row) =>
    row.status === 'scheduled' ? Math.min(time, row.approval.schedule.sendAt) : time, Infinity);
  const sortedGroups = [...groups.entries()].sort((a, b) => earliest(a[1]) - earliest(b[1]) || a[1][0].company.localeCompare(b[1][0].company) || a[0].localeCompare(b[0]));

  return <main className="workspace jobs-board outreach-board" id="outreach">
    <header className="workspace-title">
      <h1 className="text-title-1-semibold" tabIndex={-1} ref={heading}>Outreach</h1>
      <Button variant="secondary" disabled={busy} onClick={() => void refresh()}>Refresh statuses</Button>
    </header>
    <p role="status" aria-live="polite">{item ? '' : status}</p><p role="alert" className="jobs-error">{item ? '' : error}</p>
    {data && data.items.length === 0 && <div className="jobs-panel jobs-empty"><p>No outreach yet.</p><a href="#jobs">Go to Jobs</a></div>}
    {selectedListingId && data && !item && <p>No outreach record found for this job. <a href="#outreach">Return to Outreach</a></p>}
    {sortedGroups.map(([domain, rows]) => <section className="jobs-panel" key={domain}>
      <div className="jobs-results-header"><h2>{domain ? rows[0].company : 'Without a recipient'}</h2>{domain && <span>{domain}</span>}</div>
      <ul className="jobs-list">
        {rows.sort((a, b) => (a.status === 'scheduled' ? a.approval.schedule.sendAt : Infinity) -
          (b.status === 'scheduled' ? b.approval.schedule.sendAt : Infinity) || a.jobTitle.localeCompare(b.jobTitle)).map(row =>
          <li key={row.listingId}>
            <button className="jobs-result outreach-result" type="button" aria-haspopup="dialog" onClick={event => {
              trigger.current = event.currentTarget;
              window.location.hash = `outreach/${encodeURIComponent(row.listingId)}`;
            }}>
              <span className="jobs-result-primary"><span className="jobs-title">{row.jobTitle}</span><span>{row.company} · {row.contact?.email ?? 'No recipient'}</span></span>
              <span>{labels[row.status]}</span>
              {row.approval && ['scheduled', 'sent', 'confirmed'].includes(row.status) &&
                <span>{outcomeTime(row) ?? scheduleLabel(row.approval.schedule)}</span>}
            </button>
          </li>)}
      </ul>
    </section>)}
    {item && <Drawer isOpen placement="end" size="lg" onOpenChange={open => { if (!open) window.location.hash = 'outreach'; }}>
      <DrawerHeader title={<span ref={reviewHeading} tabIndex={-1} className="text-title-2-semibold wrap-anywhere">{item.jobTitle}</span>}
        description={item.company} closeLabel="Close outreach review" className="jobs-drawer-header" />
      <DrawerBody className="jobs-drawer-body outreach-drawer">
        <p role="status">{status}</p>
        <p role="alert" className="jobs-error">{error}</p>
        <JobDescription key={item.listingId} listingId={item.listingId} />
        <Review key={`${item.listingId}:${item.revision}`} item={item} sender={data?.sender ?? null}
          items={data?.items ?? []} busy={busy} lookupEnabled={data?.lookupEnabled ?? false} onMutation={mutate} onContact={findContact} />
      </DrawerBody>
    </Drawer>}
  </main>;
}
