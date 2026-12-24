import { useId, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { Chip } from '@/components/base/badges/chip';
import { CloseButton } from '@/components/base/buttons/close-button';
import { InputBase } from '@/components/base/input/input';
import { Label } from '@/components/base/input/label';

const roleSuggestions = [
  { label: 'Backend Engineer', titles: ['Backend Engineer', 'Back-end Engineer', 'Backend Developer', 'Back-end Developer'] },
  {
    label: 'Backend-heavy Full-stack Engineer',
    titles: ['Backend Engineer', 'Back-end Engineer', 'Full-stack Engineer', 'Full Stack Engineer', 'Fullstack Engineer', 'Full Stack Developer', 'Full-stack Developer', 'Fullstack Developer'],
  },
  { label: 'Agentic Engineer', titles: ['Agentic Engineer', 'Agentic AI Engineer', 'AI Agent Engineer', 'AI Agents Engineer'] },
  { label: 'AI Engineer', titles: ['AI Engineer', 'Artificial Intelligence Engineer'] },
  { label: 'GenAI Developer', titles: ['GenAI Developer', 'Generative AI Developer', 'GenAI Engineer', 'Generative AI Engineer'] },
];

function roleKey(title: string) {
  return title.toLowerCase().replace(/[\s-]+/g, '');
}

function splitTitles(value: string) {
  return value.split(',').map(title => title.trim()).filter(Boolean);
}

export function roleTitlesForInput(value: string) {
  const titles = new Map<string, string>();
  for (const term of splitTitles(value)) {
    const preset = roleSuggestions.find(role => roleKey(role.label) === roleKey(term));
    for (const title of preset?.titles ?? [term]) titles.set(title.toLowerCase(), title);
  }
  return [...titles.values()];
}

export function JobTitlesField({ value, draft, onChange }: {
  value: string;
  draft: string;
  onChange: (value: string, draft: string) => void;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [highlighted, setHighlighted] = useState(-1);
  const selected = splitTitles(value);
  const selectedKeys = new Set(selected.map(roleKey));
  const maxDraftLength = Math.max(0, 200 - value.length - (value ? 2 : 0));
  const term = roleKey(draft);
  const suggestions = roleSuggestions.filter(role =>
    !selectedKeys.has(roleKey(role.label)) && role.label.length <= maxDraftLength &&
    [role.label, ...role.titles].some(title => roleKey(title).includes(term))
  ).map(role => ({ label: role.label, custom: false }));
  if (term && !selectedKeys.has(term) && !suggestions.some(role => roleKey(role.label) === term)) {
    suggestions.push({ label: draft.trim(), custom: true });
  }
  const expanded = open && suggestions.length > 0;

  function updateTitles(titles: string[], nextDraft: string) {
    const unique = [...new Map(titles.map(title => [roleKey(title), title])).values()];
    onChange(unique.join(', '), nextDraft);
    setOpen(nextDraft.trim() !== '');
    setHighlighted(-1);
  }

  function handleKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape' && expanded) {
      event.preventDefault();
      setOpen(false);
      setHighlighted(-1);
    } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && suggestions.length > 0) {
      event.preventDefault();
      const last = suggestions.length - 1;
      const index = event.key === 'ArrowDown' ? (highlighted + 1) % suggestions.length : highlighted <= 0 ? last : highlighted - 1;
      setOpen(true);
      setHighlighted(index);
      document.getElementById(`${id}-option-${index}`)?.scrollIntoView({ block: 'nearest' });
    } else if (event.key === 'Enter' && expanded && suggestions[highlighted]) {
      event.preventDefault();
      updateTitles([...selected, suggestions[highlighted].label], '');
    }
  }

  return <div className="job-titles-field">
    <Label htmlFor={id}>Job titles</Label>
    <div className="job-title-picker">
      <InputBase
        id={id} ref={input} type="search" role="combobox" autoComplete="off" placeholder="Add a role"
        aria-autocomplete="list" aria-expanded={expanded} aria-controls={`${id}-options`}
        aria-activedescendant={expanded && suggestions[highlighted] ? `${id}-option-${highlighted}` : undefined}
        value={draft} maxLength={maxDraftLength}
        onFocus={() => setOpen(true)} onClick={() => setOpen(true)}
        onBlur={() => { setOpen(false); setHighlighted(-1); }}
        onChange={event => {
          const parts = event.target.value.split(',');
          const nextDraft = parts.pop() ?? '';
          updateTitles([...selected, ...parts.map(title => title.trim()).filter(Boolean)], nextDraft);
        }}
        onKeyDown={handleKey}
      />
      <ul id={`${id}-options`} className="job-title-suggestions" role="listbox" aria-label="Suggested job titles" hidden={!expanded}>
        {expanded && suggestions.map((role, index) => <li
          key={role.label} id={`${id}-option-${index}`} role="option" aria-selected={highlighted === index}
          onMouseDown={event => event.preventDefault()} onClick={() => updateTitles([...selected, role.label], '')}
        >{role.custom ? `Add “${role.label}”` : role.label}</li>)}
      </ul>
    </div>
    {selected.length > 0 && <ul className="job-title-chips" aria-label="Selected job titles">
      {selected.map(title => <li key={title}>
        <Chip variant="caption" color="blue" className="max-w-full gap-1 py-0.5 pe-0.5 whitespace-normal">
          <span>{title}</span>
          <CloseButton size="sm" aria-label={`Remove ${title}`} onClick={() => {
            onChange(selected.filter(item => item !== title).join(', '), draft);
            input.current?.focus();
            setOpen(false);
          }} />
        </Chip>
      </li>)}
    </ul>}
  </div>;
}
