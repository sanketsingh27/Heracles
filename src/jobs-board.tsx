import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { RiArrowRightSLine, RiCloseLine, RiExternalLinkLine, RiSearchLine } from '@remixicon/react';
import { Button, ButtonLink } from '@/components/base/buttons/button';
import {
  employmentTypes, JOB_COST_USD, jobListing, jobRoleTitles, jobsPage, jobsSearchFilters, PAGE_SIZE,
  type JobListing, type JobSearchFilters, type JobsPage,
} from '../shared/job-listings';
import { readJson } from './api';
import { JobTitlesField, roleTitlesForInput } from './job-titles-field';
import './jobs-board.css';

const checkpointKey = 'heracles.jobs-search';
const searchPath = '/api/job-listings/search';
const dateLabel = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const regionNames = new Intl.DisplayNames('en', { type: 'region' });
const countryCodes = 'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW';
const countries = countryCodes.split(' ')
  .map(code => ({ code, name: regionNames.of(code) ?? code }))
  .sort((a, b) => a.name.localeCompare(b.name));

type Source = JobsPage['source'];
type Search = { filters: JobSearchFilters; source: Source; searchId?: string; roleTitles?: string[] };
type Row = JobsPage['jobs'][number] & { source: Source };
type Results = { search: Search; rows: Row[]; nextPage: number | null; total: number | null; fetched: number };
type Detail = { state: 'loading' } | { state: 'ready'; listing: JobListing } | { state: 'error'; message: string };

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

function sourceLabel(source: Source) {
  return source === 'api' ? 'Treg API' : 'Saved in SQL';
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

function JobDetails({ row, onClose }: { row: Row; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [detail, setDetail] = useState<Detail>({ state: 'loading' });

  useEffect(() => {
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
    const controller = new AbortController();
    readJson(`/api/job-listings/${encodeURIComponent(row.id)}`, jobListing, { signal: controller.signal })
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
    <dialog ref={dialog} className="jobs-drawer" aria-labelledby="jobs-drawer-title" onClose={onClose}>
      <header className="jobs-drawer-header">
        <div>
          <p className="muted">{listing.company ?? 'Company not listed'}</p>
          <h2 id="jobs-drawer-title">{listing.title}</h2>
        </div>
        <Button iconOnly leadingIcon={RiCloseLine} variant="secondary" aria-label="Close job details" autoFocus onClick={() => dialog.current?.close()} />
      </header>
      <div className="jobs-drawer-body">
        <dl className="jobs-facts">
          <div><dt>Status</dt><dd>{listing.status === 'active' ? 'Open' : 'Closed'}</dd></div>
          <div><dt>Location</dt><dd>{listing.location ?? 'Not listed'}</dd></div>
          <div><dt>Posted</dt><dd><time dateTime={listing.postedOn}>{postedLabel(listing.postedOn)}</time></dd></div>
          <div><dt>Employment type</dt><dd>{listing.employmentTypes.map(employmentLabel).join(', ') || 'Not listed'}</dd></div>
          <div><dt>Result source</dt><dd>{sourceLabel(row.source)}</dd></div>
          {detail.state === 'ready' && detail.listing.salary && <div><dt>Salary</dt><dd>{detail.listing.salary}</dd></div>}
        </dl>
        {detail.state === 'loading' && <p role="status" className="muted">Loading job details…</p>}
        {detail.state === 'error' && <p role="alert" className="jobs-error">{detail.message}</p>}
        {detail.state === 'ready' && <section aria-labelledby="job-description-heading">
          <h3 id="job-description-heading">Job description</h3>
          <p className="jobs-description">{detail.listing.description ?? 'No description was provided.'}</p>
        </section>}
      </div>
      {safeApply && <footer className="jobs-drawer-footer">
        <ButtonLink
          href={safeApply} target="_blank" rel="noopener noreferrer" trailingIcon={RiExternalLinkLine}
          aria-label={listing.status === 'closed' ? 'View posting (opens in a new tab)' : 'Apply (opens in a new tab)'}
        >
          {listing.status === 'closed' ? 'View posting' : 'Apply'}
        </ButtonLink>
      </footer>}
    </dialog>
  );
}

export function JobsBoard() {
  const [checkpoint, setCheckpoint] = useState(readCheckpoint);
  const [filters, setFilters] = useState(() => {
    const defaults = defaultFilters();
    return { ...defaults, ...checkpoint?.filters, toDate: defaults.toDate, employmentType: defaults.employmentType };
  });
  const [titleDraft, setTitleDraft] = useState('');
  const [source, setSource] = useState<Source>('api');
  const [results, setResults] = useState<Results | null>(null);
  const [selected, setSelected] = useState<Row | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<'page' | 'bulk' | null>(null);
  const [showQuote, setShowQuote] = useState(false);
  const [stopRequested, setStopRequested] = useState(false);
  const currentRequest = useRef<AbortController | null>(null);
  const stopBulk = useRef(false);

  useEffect(() => () => currentRequest.current?.abort(), []);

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
    void fetchPages({ search, rows: [], nextPage: 0, total: null, fetched: 0 }, 1);
  }

  const currentFilters = { ...filters, title: [filters.title, titleDraft.trim()].filter(Boolean).join(', ') };

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = jobsSearchFilters.safeParse(currentFilters);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Check the search filters.');
      return;
    }
    const search: Search = { filters: parsed.data, source };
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
  const filtersChanged = results !== null && (source !== results.search.source ||
    Object.entries(results.search.filters).some(([key, value]) => currentFilters[key as keyof JobSearchFilters]?.trim() !== value));
  const quotedPages = results?.total == null ? 4 : Math.max(1, Math.ceil((results.total - results.fetched) / PAGE_SIZE));
  const quoteCost = price(quotedPages * PAGE_SIZE * JOB_COST_USD);

  return (
    <main className="workspace jobs-board" id="jobs">
      <h1>Jobs</h1>
      <form className="jobs-panel jobs-filter-panel" onSubmit={submit}>
        <fieldset disabled={busy !== null} className="jobs-controls">
          <legend className="sr-only">Source and job filters</legend>
          <fieldset className="jobs-source-picker">
            <legend>Search source</legend>
            <label><input type="radio" name="jobs-source" checked={source === 'api'} onChange={() => setSource('api')} />Treg API</label>
            <label><input type="radio" name="jobs-source" checked={source === 'sql'} onChange={() => setSource('sql')} />Saved jobs</label>
          </fieldset>
          <div className="jobs-filters">
            <label>From<input required type="date" value={filters.fromDate} max={filters.toDate || undefined} onChange={event => setFilters({ ...filters, fromDate: event.target.value })} /></label>
            <label>To<input required type="date" value={filters.toDate} min={filters.fromDate || undefined} onChange={event => setFilters({ ...filters, toDate: event.target.value })} /></label>
            <label>Country<select value={filters.country} onChange={event => setFilters({ ...filters, country: event.target.value })}>
              {countries.map(country => <option key={country.code} value={country.code}>{country.name}</option>)}
            </select></label>
            <label>Company name<input type="search" placeholder="Any company" value={filters.company} maxLength={200} onChange={event => setFilters({ ...filters, company: event.target.value })} /></label>
            <JobTitlesField value={filters.title} draft={titleDraft} onChange={(title, draft) => {
              setFilters(current => ({ ...current, title }));
              setTitleDraft(draft);
            }} />
            <label>Employment type<select value={filters.employmentType} onChange={event => setFilters({ ...filters, employmentType: event.target.value as JobSearchFilters['employmentType'] })}>
              <option value="">Any type</option>
              {employmentTypes.map(type => <option key={type} value={type}>{employmentLabel(type)}</option>)}
            </select></label>
          </div>
          <div className="jobs-actions">
            <Button type="submit" leadingIcon={RiSearchLine}>Search</Button>
            {source === 'api' && <p className="muted">Up to {price(PAGE_SIZE * JOB_COST_USD)} per API page.</p>}
            {!results && checkpoint && source === 'api' && <Button variant="secondary" onClick={() => {
              setFilters(checkpoint.filters);
              setTitleDraft('');
              startSearch(checkpoint);
            }}>Resume last search</Button>}
          </div>
        </fieldset>
      </form>

      {error && <p className="jobs-error jobs-search-feedback" role="alert">{error}</p>}
      {results && <section className="jobs-panel" aria-labelledby="jobs-results-heading">
        <header className="jobs-results-header">
          <h2 id="jobs-results-heading">Results</h2>
          <p className="muted" role="status">
            {results.rows.length} {results.rows.length === 1 ? 'job' : 'jobs'} shown
            {results.total !== null && ` · ${results.total} matches`}
            {busy ? (stopRequested ? ' · Stopping after this page…' : ' · Loading…') : canPage && results.nextPage !== 0 ? ' · More results available' : ''}
          </p>
        </header>
        {results.rows.length === 0 && !busy && !error && <p className="jobs-empty muted">No jobs match these filters.</p>}
        {results.rows.length > 0 && <ul className="jobs-list">
          {results.rows.map(row => <li key={row.id}>
            <button type="button" className="jobs-result" aria-haspopup="dialog" onClick={() => setSelected(row)}>
              <span className="jobs-result-primary"><span className="jobs-title">{row.title}</span><span className="muted">{[row.company, row.location].filter(Boolean).join(' · ')}</span></span>
              <time className="jobs-result-date" dateTime={row.postedOn}>{postedLabel(row.postedOn)}</time>
              <span className="jobs-status" data-status={row.status}>{row.status === 'active' ? 'Open' : 'Closed'}</span>
              <span className="jobs-result-source" data-source={row.source}>{sourceLabel(row.source)}</span>
              <RiArrowRightSLine className="jobs-result-arrow" size={18} aria-hidden="true" />
            </button>
          </li>)}
        </ul>}
        {canPage && (results.nextPage !== 0 || error) && <footer className="jobs-pagination">
          <div className="jobs-actions">
            <Button variant="secondary" disabled={busy !== null || filtersChanged} onClick={() => void fetchPages(results, 1)}>{error ? 'Retry page' : 'Load more'}</Button>
            {canFetchRemaining && <Button variant="secondary" disabled={busy !== null || filtersChanged} aria-expanded={showQuote && !filtersChanged} aria-controls="jobs-bulk-quote" onClick={() => setShowQuote(value => !value)}>Fetch remaining</Button>}
            {busy === 'bulk' && <Button variant="secondary" disabled={stopRequested} onClick={() => { stopBulk.current = true; setStopRequested(true); }}>Stop after this page</Button>}
            {filtersChanged && <p className="muted">Search to apply the current filters.</p>}
          </div>
          <div id="jobs-bulk-quote" hidden={!showQuote || filtersChanged} className="jobs-quote">
            <p>Fetch up to {quotedPages} more {quotedPages === 1 ? 'page' : 'pages'} for an estimated maximum of <strong>{quoteCost}</strong>. Any remaining pages can be fetched in another batch.</p>
            <Button onClick={() => void fetchPages(results, quotedPages, true)}>Start fetch</Button>
          </div>
        </footer>}
      </section>}
      {selected && <JobDetails key={selected.id} row={selected} onClose={() => setSelected(null)} />}
    </main>
  );
}
