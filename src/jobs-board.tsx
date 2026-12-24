import { useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import {
  RiArrowRightSLine, RiBriefcaseLine, RiDatabase2Line, RiDownloadCloud2Line, RiExternalLinkLine,
  RiFileTextLine, RiMailAddLine, RiMapPin2Line, RiSearchLine,
} from '@remixicon/react';
import { Chip } from '@/components/base/badges/chip';
import { Counter } from '@/components/base/badges/counter';
import { Button, ButtonLink } from '@/components/base/buttons/button';
import { Drawer, DrawerBody, DrawerFooter, DrawerHeader } from '@/components/base/drawer/drawer';
import { InputBase } from '@/components/base/input/input';
import { Label } from '@/components/base/input/label';
import { Modal, ModalBody, ModalFooter, ModalHeader } from '@/components/base/modal/modal';
import { Notification, NotificationViewport } from '@/components/base/notification/notification';
import { Radio, RadioGroup } from '@/components/base/radio/radio';
import { SearchField } from '@/components/base/search-field/search-field';
import { Select, SelectItem } from '@/components/base/select/select';
import { Spinner } from '@/components/base/spinner/spinner';
import { Textarea } from '@/components/base/textarea/textarea';
import { FIT_RESUME_LIMIT, resumeResponse, type FitResult, type SavedResume } from '../shared/job-fit';
import {
  employmentTypes, JOB_COST_USD, jobListingDetail, jobRoleTitles, jobsPage, jobsSearchFilters, PAGE_SIZE,
  type JobListingDetail, type JobSearchFilters, type JobsPage,
} from '../shared/job-listings';
import { outreachResult } from '../shared/job-outreach';
import { readJson } from './api';
import { JobCityField, type CityFieldValue } from './job-city-field';
import { fitLabels, fitOrder, useJobFit } from './job-fit-ranking';
import { JobTitlesField, roleTitlesForInput } from './job-titles-field';
import './jobs-board.css';

const checkpointKey = 'heracles.jobs-search';
const searchPath = '/api/job-listings/search';
const dateLabel = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const emptyCity: CityFieldValue = { kind: 'draft', text: '' };
const regionNames = new Intl.DisplayNames('en', { type: 'region' });
const countryCodes = 'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW';
const countries = countryCodes.split(' ')
  .map(code => ({ code, name: regionNames.of(code) ?? code }))
  .sort((a, b) => a.name.localeCompare(b.name));

type Source = JobsPage['source'];
type Search = { filters: JobSearchFilters; source: Source; city?: string; searchId?: string; roleTitles?: string[] };
type Row = JobsPage['jobs'][number] & { source: Source };
type Results = { search: Search; rows: Row[]; nextPage: number | null; total: number | null; fetched: number };
type Detail = { state: 'loading' } | { state: 'ready'; listing: JobListingDetail } | { state: 'error'; message: string };
type DraftNotice = { title: string } & (
  { kind: 'drafting' } |
  { kind: 'ready'; message: string; href: string; action: string } |
  { kind: 'error'; message: string }
);

function dateInput(date: Date) {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

function defaultFilters(): JobSearchFilters {
  const today = new Date();
  const from = new Date(today);
  from.setDate(today.getDate() - 6);
  return { fromDate: dateInput(from), toDate: dateInput(today), company: '', title: '', country: 'IN', employmentType: 'full-time' };
}

function readCheckpoint(): Search | null {
  try {
    const stored = JSON.parse(sessionStorage.getItem(checkpointKey) ?? 'null');
    const filters = jobsSearchFilters.safeParse(stored?.filters);
    const roleTitles = jobRoleTitles.optional().safeParse(stored?.roleTitles);
    if (filters.success && roleTitles.success && typeof stored.searchId === 'string') {
      return { source: 'api', filters: filters.data, searchId: stored.searchId, roleTitles: roleTitles.data };
    }
  } catch {
    // Search still works if the browser blocks session storage.
  }
  return null;
}

function employmentLabel(type: string) {
  const words = type.replaceAll('_', '-');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function JobSource({ source }: { source: Source }) {
  const cached = source === 'sql';
  const Icon = cached ? RiDatabase2Line : RiDownloadCloud2Line;
  const label = cached ? 'Saved job' : 'Fetched from Treg';
  return <span className="jobs-result-source">
    <Icon size={14} aria-hidden="true" />
    {label}
  </span>;
}

function JobStatus({ status }: { status: Row['status'] }) {
  const open = status === 'active';
  return <Chip variant="caption" color={open ? 'lime' : 'soft'}>{open ? 'Open' : 'Closed'}</Chip>;
}

function JobFitChip({ decision }: { decision: FitResult['decision'] }) {
  return <Chip variant="caption" color={decision === 'strong' ? 'blue' : 'soft'}>{fitLabels[decision]}</Chip>;
}

function postedLabel(date: string) {
  return dateLabel.format(new Date(`${date}T00:00:00Z`));
}

function price(usd: number) {
  return `$${(Math.ceil(usd * 1000) / 1000).toFixed(3)}`;
}

function mergePage(current: Results, page: JobsPage): Results {
  const byId = new Map(current.rows.map(row => [row.id, row]));
  for (const job of page.jobs) byId.set(job.id, { ...job, source: page.source });
  return { ...current, rows: [...byId.values()], nextPage: page.nextPage, total: page.total, fetched: page.fetched };
}

function JobPlaces({ places }: { places: JobListingDetail['indiaPlaces'] }) {
  if (places.length === 0) return null;
  const work = new Map<string, string[]>();
  const mentions = new Map<string, string[]>();
  for (const place of places) {
    const group = place.kind === 'mention' ? mentions : work;
    const label = place.kind === 'remote-india' ? 'Remote within India' : place.place;
    const labels = group.get(place.evidence);
    if (labels) labels.push(label);
    else group.set(place.evidence, [label]);
  }

  return <section className="jobs-places" aria-labelledby="job-places-heading">
    <h3 id="job-places-heading"><RiMapPin2Line aria-hidden="true" size={18} />Places in the job description</h3>
    {([['Work locations', work], ['Other places mentioned', mentions]] as const).map(([title, excerpts]) =>
      excerpts.size > 0 && <div className="jobs-places-group" key={title}>
        <h4>{title}</h4>
        <ul>
          {[...excerpts].map(([evidence, labels]) => <li key={evidence}>
            <div className="jobs-place-labels">
              {labels.map(label => <Chip key={label} variant="caption" color={excerpts === work ? 'blue' : 'soft'}>{label}</Chip>)}
            </div>
            <q>{evidence}</q>
          </li>)}
        </ul>
      </div>,
    )}
  </section>;
}

function JobDetails({ row, fit, onClose, onDraft, drafting, draftNotice }: {
  row: Row; fit: FitResult | undefined; onClose: () => void;
  onDraft: () => void; drafting: boolean; draftNotice: ReactNode;
}) {
  const [detail, setDetail] = useState<Detail>({ state: 'loading' });

  useEffect(() => {
    const controller = new AbortController();
    readJson(`/api/job-listings/${encodeURIComponent(row.id)}`, jobListingDetail, { signal: controller.signal })
      .then(listing => { if (!controller.signal.aborted) setDetail({ state: 'ready', listing }); })
      .catch(error => {
        if (!controller.signal.aborted) setDetail({ state: 'error', message: error instanceof Error ? error.message : 'Could not load the job.' });
      });
    return () => controller.abort();
  }, [row.id]);

  const listing = detail.state === 'ready' ? detail.listing : row;
  const apply = detail.state === 'ready' && detail.listing.applyUrl ? URL.parse(detail.listing.applyUrl) : null;
  const safeApply = apply && ['https:', 'http:'].includes(apply.protocol) && !apply.username && !apply.password ? apply.href : null;

  return (
    <Drawer isOpen placement="end" size="lg" onOpenChange={open => { if (!open) onClose(); }}>
      <DrawerHeader
        title={<span className="text-title-2-semibold wrap-anywhere">{listing.title}</span>}
        description={listing.company ?? 'Company not listed'}
        closeLabel="Close job details"
        className="jobs-drawer-header"
      />
      <DrawerBody className="jobs-drawer-body">
        <dl className="jobs-facts">
          <div><dt>Status</dt><dd><JobStatus status={listing.status} /></dd></div>
          <div><dt>Location</dt><dd>{listing.location ?? 'Not listed'}</dd></div>
          <div><dt>Posted</dt><dd><time dateTime={listing.postedOn}>{postedLabel(listing.postedOn)}</time></dd></div>
          <div><dt>Employment type</dt><dd>{listing.employmentTypes.map(employmentLabel).join(', ') || 'Not listed'}</dd></div>
          <div><dt>Result source</dt><dd><JobSource source={row.source} /></dd></div>
          {detail.state === 'ready' && detail.listing.salary && <div><dt>Salary</dt><dd>{detail.listing.salary}</dd></div>}
        </dl>
        {fit && <section className="jobs-fit-detail" aria-labelledby="job-fit-heading">
          <div className="jobs-actions">
            <h3 id="job-fit-heading">Résumé match</h3>
            <JobFitChip decision={fit.decision} />
          </div>
          <p className="jobs-description">{fit.reason}</p>
          {detail.state === 'ready' && listing.status === 'active' && fit.decision === 'strong' &&
            <div className="jobs-actions jobs-fit-actions">
              <Button variant="secondary" leadingIcon={RiMailAddLine} aria-disabled={drafting} onClick={onDraft}>Draft outreach email</Button>
              <p>Review the draft before it can be sent.</p>
            </div>}
        </section>}
        {detail.state === 'loading' && <p role="status" className="jobs-progress"><Spinner size="sm" aria-hidden />Loading job details…</p>}
        {detail.state === 'error' && <p role="alert" className="jobs-error">{detail.message}</p>}
        {detail.state === 'ready' && <section aria-labelledby="job-description-heading">
          <h3 id="job-description-heading">Job description</h3>
          <p className="jobs-description">{detail.listing.description ?? 'No description was provided.'}</p>
        </section>}
        {detail.state === 'ready' && <JobPlaces places={detail.listing.indiaPlaces} />}
      </DrawerBody>
      {safeApply && <DrawerFooter className="jobs-drawer-footer">
        <ButtonLink
          href={safeApply} target="_blank" rel="noopener noreferrer" trailingIcon={RiExternalLinkLine}
          aria-label={listing.status === 'closed' ? 'View posting (opens in a new tab)' : 'Apply (opens in a new tab)'}
        >
          {listing.status === 'closed' ? 'View posting' : 'Apply'}
        </ButtonLink>
      </DrawerFooter>}
      {draftNotice && <div className="mx-4 mt-2 shrink-0">{draftNotice}</div>}
    </Drawer>
  );
}

export function JobsBoard() {
  const [resume, setResume] = useState<SavedResume | null>(null);
  const [resumeLoading, setResumeLoading] = useState(true);
  const [resumeError, setResumeError] = useState('');
  const [editingResume, setEditingResume] = useState(false);
  const searchForm = useRef<HTMLFormElement>(null);
  const [savingResume, setSavingResume] = useState(false);
  const [resumeLoadAttempt, setResumeLoadAttempt] = useState(0);
  const [checkpoint, setCheckpoint] = useState(readCheckpoint);
  const [filters, setFilters] = useState(() => {
    const defaults = defaultFilters();
    return { ...defaults, ...checkpoint?.filters, toDate: defaults.toDate, employmentType: defaults.employmentType };
  });
  const [titleDraft, setTitleDraft] = useState('');
  const [cityField, setCityField] = useState(emptyCity);
  const [source, setSource] = useState<Source>('api');
  const [results, setResults] = useState<Results | null>(null);
  const activeIds = useMemo(() => results?.rows.filter(row => row.status === 'active').map(row => row.id) ?? [], [results]);
  const fit = useJobFit(resume?.id ?? null, activeIds);
  const [selected, setSelected] = useState<Row | null>(null);
  const [draftNotice, setDraftNotice] = useState<DraftNotice | null>(null);
  const draftRequest = useRef<AbortController | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<'page' | 'bulk' | null>(null);
  const [showQuote, setShowQuote] = useState(false);
  const [stopRequested, setStopRequested] = useState(false);
  const currentRequest = useRef<AbortController | null>(null);
  const stopBulk = useRef(false);

  useEffect(() => () => {
    currentRequest.current?.abort();
    draftRequest.current?.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setResumeLoading(true);
    setResumeError('');
    readJson('/api/job-resume', resumeResponse, { signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setResume(data.resume); })
      .catch(error => {
        if (!controller.signal.aborted) setResumeError(error instanceof Error ? error.message : 'Could not load your résumé.');
      })
      .finally(() => { if (!controller.signal.aborted) setResumeLoading(false); });
    return () => controller.abort();
  }, [resumeLoadAttempt]);

  async function draftEmail(row: Row) {
    if (draftRequest.current) return;
    const request = new AbortController();
    draftRequest.current = request;
    setDraftNotice({ kind: 'drafting', title: row.title });
    try {
      const result = await readJson('/api/job-outreach', outreachResult, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ listingId: row.id }),
        signal: request.signal,
      });
      if (request.signal.aborted) return;
      if (result.outcome === 'unavailable') {
        setDraftNotice({ kind: 'error', title: row.title, message: result.message });
        return;
      }
      const { item } = result;
      const isDraft = item.status === 'draft';
      setDraftNotice({
        kind: 'ready',
        title: item.jobTitle,
        message: !isDraft ? 'Outreach already exists for this job.' : item.notice ?? 'Email draft is ready to review.',
        href: `#outreach/${encodeURIComponent(item.listingId)}`,
        action: isDraft ? 'Open draft' : 'Open outreach',
      });
    } catch (error) {
      if (!request.signal.aborted) {
        setDraftNotice({ kind: 'error', title: row.title, message: error instanceof Error ? error.message : 'Could not draft the email. Try again.' });
      }
    } finally {
      draftRequest.current = null;
    }
  }

  function closeResumeEditor() {
    setResumeError('');
    setEditingResume(false);
  }

  async function saveResume(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (savingResume) return;
    setSavingResume(true);
    setResumeError('');
    try {
      const data = await readJson('/api/job-resume', resumeResponse, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: new FormData(event.currentTarget).get('resume') }),
      });
      if (!data.resume) throw new Error('Could not save your résumé. Try again.');
      if (data.resume.id !== resume?.id) fit.reset();
      setResume(data.resume);
      closeResumeEditor();
    } catch (error) {
      setResumeError(error instanceof Error ? error.message : 'Could not save your résumé. Try again.');
    } finally {
      setSavingResume(false);
    }
  }

  async function fetchPages(start: Results, pages: number, bulk = false) {
    if (currentRequest.current || start.nextPage === null) return;
    const controller = new AbortController();
    currentRequest.current = controller;
    stopBulk.current = false;
    setStopRequested(false);
    setBusy(bulk ? 'bulk' : 'page');
    setError('');
    setShowQuote(false);
    setResults(start);

    try {
      let current = start;
      for (let index = 0; index < pages && current.nextPage !== null && !stopBulk.current; index++) {
        const requestedPage = current.nextPage;
        const page = await readJson(searchPath, jobsPage, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...current.search, page: requestedPage }),
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (page.page !== requestedPage || (page.nextPage !== null && page.nextPage !== requestedPage + 1)) {
          throw new Error('The search returned an invalid next page. Retry this page.');
        }
        current = mergePage(current, page);
        setResults(current);
      }
    } catch (error) {
      if (!controller.signal.aborted) setError(error instanceof Error ? error.message : 'Could not fetch jobs.');
    } finally {
      currentRequest.current = null;
      if (!controller.signal.aborted) setBusy(null);
    }
  }

  function startSearch(search: Search) {
    fit.reset();
    void fetchPages({ search, rows: [], nextPage: 0, total: null, fetched: 0 }, 1);
  }

  const currentFilters = { ...filters, title: [filters.title, titleDraft.trim()].filter(Boolean).join(', ') };
  const city = cityField.kind === 'selected' ? cityField.text : undefined;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!city && cityField.text.trim()) {
      setError('Choose a city from the suggestions or clear the City field.');
      return;
    }
    const parsed = jobsSearchFilters.safeParse(currentFilters);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Check the search filters.');
      return;
    }
    const search: Search = { filters: parsed.data, source, city };
    const roleTitles = roleTitlesForInput(parsed.data.title);
    if (parsed.data.title && (roleTitles.length !== 1 || roleTitles[0] !== parsed.data.title)) search.roleTitles = roleTitles;
    setFilters(parsed.data);
    setTitleDraft('');
    if (source === 'api') {
      search.searchId = crypto.randomUUID();
      setCheckpoint(search);
      try { sessionStorage.setItem(checkpointKey, JSON.stringify(search)); } catch { /* Saved jobs remain available. */ }
    }
    startSearch(search);
  }

  const canPage = results !== null && results.nextPage !== null;
  const canFetchRemaining = canPage && results.search.source === 'api' && results.nextPage !== 0;
  const filtersChanged = results !== null && (source !== results.search.source || city !== results.search.city ||
    (cityField.kind === 'draft' && cityField.text.trim() !== '') ||
    Object.entries(results.search.filters).some(([key, value]) => currentFilters[key as keyof JobSearchFilters]?.trim() !== value));
  const quotedPages = results?.total == null ? 4 : Math.max(1, Math.ceil((results.total - results.fetched) / PAGE_SIZE));
  const quoteCost = price(quotedPages * PAGE_SIZE * JOB_COST_USD);
  const searching = busy !== null;
  const rows = useMemo(() => results ? fitOrder(results.rows, fit.ranked) : [], [results, fit.ranked]);
  const ranking = fit.status.kind === 'running';
  const rankedCount = activeIds.reduce((count, id) => count + Number(fit.ranked.has(id)), 0);
  const notification = draftNotice && (
    <Notification
      key={draftNotice.kind}
      status={draftNotice.kind === 'drafting' ? 'information' : draftNotice.kind === 'error' ? 'error' : 'success'}
      title={draftNotice.kind === 'drafting' ? 'Drafting email with AI…' : draftNotice.message}
      description={draftNotice.title}
      dismissible={draftNotice.kind !== 'drafting'}
      closeLabel="Dismiss draft notification"
      onDismiss={() => setDraftNotice(current => current === draftNotice ? null : current)}
      actions={draftNotice.kind === 'ready' ? [{
        label: draftNotice.action,
        variant: 'primary',
        onClick: () => { window.location.hash = draftNotice.href; },
      }] : undefined}
      className="wrap-anywhere"
    />
  );

  return (
    <main className="workspace jobs-board jobs-workspace" id="jobs">
      <header className="workspace-title jobs-page-header">
        <div>
          <h1 className="text-title-1-semibold">Jobs</h1>
          <p>Find openings, compare résumé matches, and draft outreach.</p>
        </div>
        {resumeLoading ? <p className="jobs-progress" role="status"><Spinner size="sm" aria-hidden />Loading résumé…</p> :
          resumeError && !editingResume ? <div className="jobs-actions">
            <p className="jobs-error" role="alert">{resumeError}</p>
            <Button variant="secondary" onClick={() => setResumeLoadAttempt(value => value + 1)}>Retry loading résumé</Button>
          </div> : <Button variant="secondary" leadingIcon={RiFileTextLine} aria-haspopup="dialog" onClick={event => {
            event.currentTarget.focus({ preventScroll: true });
            setEditingResume(true);
          }}>{resume ? 'Edit résumé' : 'Add résumé'}</Button>}
      </header>
      <Modal size="lg" isOpen={editingResume} isDismissable={false} isKeyboardDismissDisabled={savingResume}
        onOpenChange={open => { if (!open) closeResumeEditor(); }}>
        <ModalHeader title={<span className="text-title-2-semibold">{resume ? 'Edit résumé' : 'Add résumé'}</span>}
          description="Heracles saves this résumé and sends it to OpenAI to rank open jobs."
          closeLabel="Close résumé editor" showCloseButton={!savingResume} />
        <ModalBody>
          <form id="jobs-resume-form" className="jobs-resume-form" onSubmit={saveResume}>
            <Textarea name="resume" label="Résumé text" rows={9} autoFocus defaultValue={resume?.text ?? ''}
              maxLength={FIT_RESUME_LIMIT} isReadOnly={savingResume} isRequired
              hint="Remove contact details before saving." />
            {resumeError && <p className="jobs-error" role="alert">{resumeError}</p>}
          </form>
        </ModalBody>
        <ModalFooter>
          <Button variant="secondary" disabled={savingResume} onClick={closeResumeEditor}>Cancel</Button>
          <Button type="submit" form="jobs-resume-form" disabled={savingResume}>{savingResume ? 'Saving…' : 'Save résumé'}</Button>
        </ModalFooter>
      </Modal>
      <form ref={searchForm} className="jobs-panel jobs-filter-panel" onSubmit={submit} aria-labelledby="jobs-search-heading">
        <h2 id="jobs-search-heading" className="text-headline-semibold">Search jobs</h2>
        <fieldset disabled={searching} className="jobs-controls">
          <legend className="sr-only">Source and job filters</legend>
          <RadioGroup
            name="jobs-source" value={source} isDisabled={searching} orientation="horizontal" aria-describedby="jobs-source-hint"
            onChange={value => {
              if (value === 'api') setCityField(emptyCity);
              setSource(value === 'sql' ? 'sql' : 'api');
            }}
          >
            <Label>Search source</Label>
            <div className="jobs-source-options">
              <Radio value="api" className="jobs-source-option">Treg API</Radio>
              <Radio value="sql" className="jobs-source-option">Saved jobs</Radio>
            </div>
            <p id="jobs-source-hint" className="jobs-source-hint">
              {source === 'api' ? <>Fetch new listings. Up to <strong>{price(PAGE_SIZE * JOB_COST_USD)}</strong> per page.</> :
                'Search listings already saved. No API charge.'}
            </p>
          </RadioGroup>
          <div className="jobs-filters">
            <div className="jobs-native-field">
              <Label htmlFor="jobs-from-date">Posted from</Label>
              <InputBase
                id="jobs-from-date" className="jobs-native-input" type="date" required
                value={filters.fromDate} max={filters.toDate || undefined}
                onChange={event => {
                  setFilters({ ...filters, fromDate: event.target.value });
                  setCityField(emptyCity);
                }}
              />
            </div>
            <div className="jobs-native-field">
              <Label htmlFor="jobs-to-date">Posted to</Label>
              <InputBase
                id="jobs-to-date" className="jobs-native-input" type="date" required
                value={filters.toDate} min={filters.fromDate || undefined}
                onChange={event => {
                  setFilters({ ...filters, toDate: event.target.value });
                  setCityField(emptyCity);
                }}
              />
            </div>
            <Select label="Country" value={filters.country} isDisabled={searching} onChange={value => {
              if (typeof value === 'string') {
                setFilters({ ...filters, country: value });
                setCityField(emptyCity);
              }
            }}>
              {countries.map(country => <SelectItem key={country.code} id={country.code}>{country.name}</SelectItem>)}
            </Select>
            <JobCityField filters={filters} value={cityField} disabled={searching} onChange={value => {
              setCityField(value);
              if (value.kind === 'selected') setSource('sql');
            }} />
            <JobTitlesField value={filters.title} draft={titleDraft} onChange={(title, draft) => {
              setFilters(current => ({ ...current, title }));
              setTitleDraft(draft);
            }} />
            <SearchField label="Company name" shape="rounded" placeholder="e.g. Acme"
              clearLabel="Clear company name" value={filters.company} maxLength={200} isDisabled={searching}
              onChange={company => setFilters({ ...filters, company })}
              onSubmit={() => searchForm.current?.requestSubmit()}
            />
            <Select label="Employment type" value={filters.employmentType || 'any'} isDisabled={searching} onChange={value => {
              const type = employmentTypes.find(option => option === value);
              setFilters({ ...filters, employmentType: type ?? '' });
            }}>
              <SelectItem id="any">Any type</SelectItem>
              {employmentTypes.map(type => <SelectItem key={type} id={type}>{employmentLabel(type)}</SelectItem>)}
            </Select>
          </div>
          <div className="jobs-actions jobs-filter-actions">
            <Button type="submit" leadingIcon={RiSearchLine}>{searching ? 'Searching…' : 'Search'}</Button>
            {!results && checkpoint && source === 'api' && <Button variant="secondary" onClick={() => {
              setFilters(checkpoint.filters);
              setTitleDraft('');
              setCityField(emptyCity);
              startSearch(checkpoint);
            }}>Resume last search</Button>}
          </div>
        </fieldset>
      </form>

      <section className="jobs-panel jobs-results" aria-labelledby="jobs-results-heading">
        <header className="jobs-results-header">
          <div className="jobs-results-title">
            <h2 id="jobs-results-heading">Results</h2>
            {results && <Counter aria-hidden="true" className="min-w-6 px-1.5 tabular-nums">{results.rows.length}</Counter>}
          </div>
          <p className="jobs-progress" role="status">
            {busy && <Spinner size="sm" aria-hidden />}
            {results && <span>
              {busy ? (stopRequested ? 'Stopping after this page…' : 'Loading jobs…') :
                results.total !== null && results.total !== results.rows.length ? `Showing ${results.rows.length} of ${results.total}` :
                  `${results.rows.length} ${results.rows.length === 1 ? 'job' : 'jobs'} shown`}
            </span>}
          </p>
        </header>
        {error && <p className="jobs-error jobs-search-feedback" role="alert">{error}</p>}
        {filtersChanged && <p className="jobs-results-hint">Filters changed. Search again to update these results.</p>}
        {rows.length === 0 && !error && <div className="jobs-empty">
          <span className="jobs-empty-icon"><RiBriefcaseLine size={22} aria-hidden /></span>
          <h3>{busy ? 'Finding jobs' : results ? 'No matching jobs' : 'No results yet'}</h3>
          <p>{busy ? (results?.search.source === 'sql' ? 'Checking saved jobs…' : 'Checking Treg…') :
            results ? 'Try a wider date range or remove a filter.' : 'Choose a search source and set your filters to see jobs here.'}</p>
        </div>}
        {resume && activeIds.length > 0 && <div className="jobs-ranking-status">
          <p className="jobs-progress" role="status">
            {ranking && <Spinner size="sm" aria-hidden />}
            {ranking ? `Ranking résumé matches (${rankedCount} of ${activeIds.length} open jobs)…` :
              `Résumé matches ranked: ${rankedCount} of ${activeIds.length} open jobs`}
          </p>
          {fit.status.kind === 'failed' && <div className="jobs-actions">
            <p className="jobs-error" role="alert">{fit.status.error}</p>
            <Button variant="secondary" onClick={fit.retry}>Retry ranking</Button>
          </div>}
        </div>}
        {rows.length > 0 && <ul className="jobs-list">
          {rows.map(row => {
            const match = row.status === 'active' ? fit.ranked.get(row.id) : undefined;
            return <li key={row.id}>
              <button type="button" className="jobs-result" aria-haspopup="dialog" onClick={event => {
                event.currentTarget.focus({ preventScroll: true });
                setSelected(row);
              }}>
                <span className="jobs-result-primary">
                  <span className="jobs-title">{row.title}</span>
                  <span className="muted">{[row.company, row.location].filter(Boolean).join(' · ')}</span>
                  <span className="jobs-result-meta">
                    <time dateTime={row.postedOn}>{postedLabel(row.postedOn)}</time>
                    <JobSource source={row.source} />
                  </span>
                </span>
                <span className="jobs-result-badges">
                  <JobStatus status={row.status} />
                  {match && <JobFitChip decision={match.decision} />}
                </span>
                <RiArrowRightSLine className="jobs-result-arrow" size={18} aria-hidden="true" />
              </button>
            </li>;
          })}
        </ul>}
        {canPage && (results.nextPage !== 0 || error) && <footer className="jobs-pagination">
          <div className="jobs-actions">
            <Button variant="secondary" disabled={busy !== null || filtersChanged} onClick={() => void fetchPages(results, 1)}>{error ? 'Retry page' : 'Load more'}</Button>
            {canFetchRemaining && <Button variant="secondary" disabled={busy !== null || filtersChanged} aria-expanded={showQuote && !filtersChanged} aria-controls="jobs-bulk-quote" onClick={() => setShowQuote(value => !value)}>Fetch remaining</Button>}
            {busy === 'bulk' && <Button variant="secondary" disabled={stopRequested} onClick={() => { stopBulk.current = true; setStopRequested(true); }}>Stop after this page</Button>}
          </div>
          <div id="jobs-bulk-quote" hidden={!showQuote || filtersChanged} className="jobs-quote">
            <p>Fetch up to {quotedPages} more {quotedPages === 1 ? 'page' : 'pages'} for an estimated maximum of <strong>{quoteCost}</strong>. Any remaining pages can be fetched in another batch.</p>
            <Button onClick={() => void fetchPages(results, quotedPages, true)}>Start fetch</Button>
          </div>
        </footer>}
      </section>
      {selected ? <JobDetails key={selected.id} row={selected} fit={fit.ranked.get(selected.id)} onClose={() => setSelected(null)}
        onDraft={() => void draftEmail(selected)} drafting={draftNotice?.kind === 'drafting'} draftNotice={notification} /> :
        notification && <NotificationViewport position="bottom-end" aria-label="Draft notifications">{notification}</NotificationViewport>}
    </main>
  );
}
