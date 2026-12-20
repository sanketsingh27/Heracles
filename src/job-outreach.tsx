import { useEffect, useMemo, useRef, useState } from 'react';
import { z } from 'zod';
import { Button } from '@/components/base/buttons/button';
import { Drawer, DrawerBody, DrawerHeader } from '@/components/base/drawer/drawer';
import { outreachItem, outreachList, type OutreachItem, type OutreachSchedule } from '../shared/job-outreach';
import { outreachTimes } from '../shared/job-outreach-time';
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

function hashSelection() {
  const match = /^#outreach\/(.+)$/.exec(window.location.hash);
  if (!match) return null;
  try { return decodeURIComponent(match[1]); } catch { return null; }
}

function Review({ item, sender, items, busy, onMutation }: {
  item: OutreachItem; sender: string | null; items: OutreachItem[]; busy: boolean;
  onMutation: (action: string, body: unknown, message: string) => Promise<void>;
}) {
  const [subject, setSubject] = useState(item.subject);
  const [body, setBody] = useState(item.body);
  const [editing, setEditing] = useState(item.status === 'draft');
  const [date, setDate] = useState(item.approval?.schedule.date ?? '');
  const [time, setTime] = useState(item.approval?.schedule.time ?? '');
  const [zone, setZone] = useState(item.approval?.schedule.zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC');
  const [offset, setOffset] = useState<number | null>(null);
  const [validation, setValidation] = useState('');
  const candidates = useMemo(() => outreachTimes({ date, time, zone }), [date, time, zone]);
  const [confirmedInGmail, setConfirmedInGmail] = useState(false);
  const schedule = candidates.length === 1 ? candidates[0] : candidates.find(candidate => candidate.offsetMinutes === offset);
  const dirty = subject !== item.subject || body !== item.body;
  const history = items.filter(other => other.listingId !== item.listingId && other.contact.email.toLowerCase() === item.contact.email.toLowerCase() && ['scheduled', 'sent', 'confirmed'].includes(other.status))
    .sort((a, b) => (a.approval?.schedule.sendAt ?? 0) - (b.approval?.schedule.sendAt ?? 0));
  const apply = safeLink(item.applyUrl);
  const canDraft = item.status === 'draft';

  function approve() {
    if (dirty) { setValidation('Save your draft before approving it.'); return; }
    if (!sender) { setValidation('A send-only Gmail account is not configured.'); return; }
    if (!subject.trim() || !body.trim()) { setValidation('Enter a subject and message before approval.'); return; }
    if (!schedule) { setValidation(candidates.length > 1 ? 'Choose an offset for this repeated local time.' : 'Enter a valid date, time, and IANA time zone. This local time may not exist.'); return; }
    if (schedule.sendAt <= Date.now()) { setValidation('Choose a future send time.'); return; }
    setValidation('');
    void onMutation('approve', { revision: item.revision, sender, recipient: item.contact.email, subject, body, schedule }, 'Outreach scheduled.');
  }

  return <>
    <dl className="jobs-facts">
      <div><dt>Status</dt><dd>{labels[item.status]}</dd></div>
      <div><dt>Official domain</dt><dd>{item.domain}</dd></div>
      <div><dt>Contact</dt><dd>{item.contact.name}, {item.contact.role}</dd></div>
      <div><dt>Verified address</dt><dd>{item.contact.email}</dd></div>
      <div><dt>Verified on</dt><dd><time dateTime={item.contact.verifiedAt}>{item.contact.verifiedAt.slice(0, 10)}</time></dd></div>
      <div><dt>Profile</dt><dd><a href={item.contact.profileUrl} target="_blank" rel="noopener noreferrer">View LinkedIn profile (opens in a new tab)</a></dd></div>
      {apply && <div><dt>Job</dt><dd><a href={apply} target="_blank" rel="noopener noreferrer">Apply (opens in a new tab)</a></dd></div>}
      <div><dt>Sender</dt><dd>{item.approval?.sender ?? sender ?? 'Not configured'}</dd></div>
      <div><dt>Recipient</dt><dd>{item.approval?.recipient ?? item.contact.email}</dd></div>
      {item.approval && <div><dt>Approved time</dt><dd>{scheduleLabel(item.approval.schedule)}</dd></div>}
      {outcomeTime(item) && <div><dt>{item.status === 'sent' ? 'Sent' : 'Confirmed'}</dt><dd>{outcomeTime(item)}</dd></div>}
    </dl>
    {item.notice && <p>{item.notice}</p>}
    {'reason' in item && <p>{item.reason}</p>}
    <section aria-labelledby="outreach-history-heading">
      <h3 id="outreach-history-heading">Other outreach to this address</h3>
      {history.length === 0 ? <p>No other scheduled or confirmed outreach.</p> : <ul className="outreach-history">{history.map(other => <li key={other.listingId}>
        <strong>{other.jobTitle}</strong> · {other.company} ({other.domain}) · {labels[other.status]} · {outcomeTime(other) ?? (other.approval && scheduleLabel(other.approval.schedule))}
      </li>)}</ul>}
    </section>
    <section className="outreach-message" aria-labelledby="outreach-message-heading">
      <h3 id="outreach-message-heading">Message</h3>
      {editing ? <>
        <label className="jobs-native-field">Subject<input className="jobs-native-input outreach-input" value={subject} maxLength={200} onChange={event => setSubject(event.target.value)} /></label>
        <label className="jobs-native-field">Body<textarea className="jobs-native-input outreach-input" rows={9} maxLength={12000} value={body} onChange={event => setBody(event.target.value)} /></label>
        <div className="jobs-actions">
          <Button isDisabled={busy} onPress={() => { setValidation(''); void onMutation('edit', { revision: item.revision, subject, body }, 'Draft saved.'); }}>Save draft</Button>
          <Button variant="secondary" isDisabled={busy} onPress={() => { setSubject(item.subject); setBody(item.body); setEditing(false); setValidation(''); }}>Discard changes</Button>
        </div>
      </> : <>
        <p><strong>Subject:</strong> {item.subject || 'No subject'}</p>
        <p className="outreach-body">{item.body || 'No message'}</p>
        {['draft', 'scheduled', 'blocked', 'cancelled'].includes(item.status) && <Button isDisabled={busy} onPress={() => setEditing(true)}>{item.status === 'scheduled' ? 'Reopen and edit' : item.status === 'draft' ? 'Edit draft' : 'Reopen as draft'}</Button>}
        {item.status === 'scheduled' && <p>Saving an edit removes the current approval.</p>}
      </>}
    </section>
    {canDraft && <section className="outreach-message" aria-labelledby="outreach-schedule-heading">
      <h3 id="outreach-schedule-heading">Schedule</h3>
      <label className="jobs-native-field">Date<input className="jobs-native-input outreach-input" type="date" value={date} onChange={event => { setDate(event.target.value); setOffset(null); }} /></label>
      <label className="jobs-native-field">Time<input className="jobs-native-input outreach-input" type="time" value={time} onChange={event => { setTime(event.target.value); setOffset(null); }} /></label>
      <label className="jobs-native-field">IANA time zone<input className="jobs-native-input outreach-input" value={zone} onChange={event => { setZone(event.target.value); setOffset(null); }} placeholder="America/New_York" /></label>
      {candidates.length > 1 && <fieldset><legend>This time occurs twice. Choose an offset.</legend>{candidates.map(candidate => <label className="outreach-radio" key={candidate.offsetMinutes}><input type="radio" name="outreach-offset" checked={offset === candidate.offsetMinutes} onChange={() => setOffset(candidate.offsetMinutes)} />{offsetLabel(candidate.offsetMinutes)}</label>)}</fieldset>}
      <div className="outreach-preview"><h3>Approval preview</h3><p><strong>From:</strong> {sender ?? 'Not configured'}</p><p><strong>To:</strong> {item.contact.email}</p><p><strong>Subject:</strong> {item.subject || 'No subject'}</p><p className="outreach-body">{item.body || 'No message'}</p><p><strong>Send time:</strong> {schedule ? scheduleLabel(schedule) : 'Choose a valid time and offset'}</p></div>
      <p className="jobs-error" role="alert">{validation}</p>
      <div className="jobs-actions"><Button isDisabled={busy} onPress={approve}>Approve and schedule</Button><Button variant="secondary" isDisabled={busy} onPress={() => void onMutation('discard', { revision: item.revision }, 'Draft discarded.')}>Discard draft</Button></div>
    </section>}
    {item.status === 'scheduled' && <Button variant="secondary" isDisabled={busy} onPress={() => void onMutation('cancel', { revision: item.revision }, 'Schedule updated.')}>Cancel schedule</Button>}
    {item.status === 'sending' && <p>This message is being sent and cannot be edited or cancelled.</p>}
    {item.status === 'needs_review' && <section className="outreach-message"><h3>Check Gmail Sent</h3><p>The send outcome is uncertain. Check Gmail Sent before recording confirmation. Do not resend this message.</p><a href="https://mail.google.com/mail/u/0/#sent" target="_blank" rel="noopener noreferrer">Open Gmail Sent (opens in a new tab)</a><label className="outreach-radio"><input type="checkbox" checked={confirmedInGmail} onChange={event => setConfirmedInGmail(event.target.checked)} />I checked Gmail Sent and confirmed this message was sent.</label><Button isDisabled={busy || !confirmedInGmail} onPress={() => void onMutation('confirm-sent', { revision: item.revision }, 'Manual confirmation recorded.')}>Confirm sent manually</Button></section>}
  </>;
}

export function OutreachBoard({ selectedListingId }: { selectedListingId: string | null }) {
  const [data, setData] = useState<z.infer<typeof outreachList> | null>(null);
  const [selected, setSelected] = useState<string | null>(selectedListingId);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);

  useEffect(() => { setSelected(selectedListingId); }, [selectedListingId]);
  useEffect(() => {
    const onHash = () => {
      const next = hashSelection();
      if (selected && !next) window.setTimeout(() => (trigger.current?.isConnected ? trigger.current : heading.current)?.focus(), 0);
      setSelected(next);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [selected]);

  async function refresh() {
    setBusy(true); setError(''); setStatus('Refreshing outreach…');
    try { setData(await readJson('/api/job-outreach', outreachList)); setStatus('Outreach refreshed.'); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not load outreach.'); setStatus(''); }
    finally { setBusy(false); }
  }
  useEffect(() => { void refresh(); }, []);

  function close() {
    setSelected(null);
    if (window.location.hash.startsWith('#outreach/')) window.location.hash = 'outreach';
    window.setTimeout(() => (trigger.current?.isConnected ? trigger.current : heading.current)?.focus(), 0);
  }
  const item = data?.items.find(row => row.listingId === selected);
  async function mutate(action: string, body: unknown, message: string) {
    if (!item) return;
    setBusy(true); setError(''); setStatus('Saving outreach…');
    try {
      const result = await postJson(`/api/job-outreach/${encodeURIComponent(item.listingId)}/${action}`, action === 'discard' ? outreachItem.nullable() : outreachItem, body);
      setData(current => current && { ...current, items: result ? current.items.map(row => row.listingId === item.listingId ? result : row) : current.items.filter(row => row.listingId !== item.listingId) });
      setStatus(result?.status === 'sending' && action === 'cancel' ? 'Already sending; cancellation did not take effect.' : message);
      if (!result) close();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not update outreach.'); setStatus(''); }
    finally { setBusy(false); }
  }
  const groups = new Map<string, OutreachItem[]>();
  for (const row of data?.items ?? []) groups.set(row.domain, [...(groups.get(row.domain) ?? []), row]);
  const earliest = (rows: OutreachItem[]) => Math.min(...rows.filter(row => row.status === 'scheduled').map(row => row.approval.schedule.sendAt), Infinity);
  const sortedGroups = [...groups.entries()].sort((a, b) => earliest(a[1]) - earliest(b[1]) || a[1][0].company.localeCompare(b[1][0].company) || a[0].localeCompare(b[0]));

  return <div className="jobs-board outreach-board">
    <div className="jobs-results-header"><h2 tabIndex={-1} ref={heading}>Outreach</h2><Button variant="secondary" isDisabled={busy} onPress={() => void refresh()}>Refresh statuses</Button></div>
    <p role="status" aria-live="polite">{item ? '' : status}</p><p role="alert" className="jobs-error">{item ? '' : error}</p>
    {data && data.items.length === 0 && <div className="jobs-panel jobs-empty"><p>No outreach yet.</p><a href="#jobs">Go to Jobs</a></div>}
    {selected && data && !item && <p>No outreach record found for this job. <a href="#outreach" onClick={close}>Return to Outreach</a></p>}
    {sortedGroups.map(([domain, rows]) => <section className="jobs-panel" key={domain}><div className="jobs-results-header"><h3>{rows[0].company}</h3><span>{domain}</span></div><ul className="jobs-list">{rows.sort((a, b) => (a.status === 'scheduled' ? a.approval.schedule.sendAt : Infinity) - (b.status === 'scheduled' ? b.approval.schedule.sendAt : Infinity) || a.jobTitle.localeCompare(b.jobTitle)).map(row => <li key={row.listingId}><button className="jobs-result outreach-result" type="button" onClick={event => { trigger.current = event.currentTarget; setSelected(row.listingId); window.location.hash = `outreach/${encodeURIComponent(row.listingId)}`; }}><span className="jobs-result-primary"><span className="jobs-title">{row.jobTitle}</span><span>{row.contact.email}</span></span><span>{labels[row.status]}</span>{row.approval && ['scheduled', 'sent', 'confirmed'].includes(row.status) && <span>{outcomeTime(row) ?? scheduleLabel(row.approval.schedule)}</span>}</button></li>)}</ul></section>)}
    {item && <Drawer isOpen placement="end" size="lg" isDismissable={false} onOpenChange={open => { if (!open) close(); }}><DrawerHeader title={<span className="text-title-2-semibold wrap-anywhere">{item.jobTitle}</span>} description={item.company} closeLabel="Close outreach review" className="jobs-drawer-header" /><DrawerBody className="jobs-drawer-body outreach-drawer"><p role="status" aria-live="polite">{status}</p><p role="alert" className="jobs-error">{error}</p><Review key={`${item.listingId}:${item.revision}`} item={item} sender={data?.sender ?? null} items={data?.items ?? []} busy={busy} onMutation={mutate} /></DrawerBody></Drawer>}
  </div>;
}
