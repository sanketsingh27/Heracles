import { useEffect, useState } from 'react';
import { RiMapPin2Line } from '@remixicon/react';
import { ComboBox, ListBox, ListBoxItem, Popover, Text } from 'react-aria-components';
import { MENU_ITEM, MENU_ITEM_ACTIVE, MENU_ITEM_COMPACT, MENU_POPOVER_COMPACT, MENU_POPOVER_SURFACE } from '@/components/base/dropdown/menu-styles';
import { InputBase } from '@/components/base/input/input';
import { Label } from '@/components/base/input/label';
import { savedCityOptions, type CityOption, type JobSearchFilters } from '../shared/job-listings';
import { readJson } from './api';

export type CityFieldValue = { kind: 'draft' | 'selected'; text: string };

type CityLookup = { path: string } & ({ kind: 'ready'; cities: CityOption[] } | { kind: 'error' });

export function JobCityField({ filters, value, disabled, onChange }: {
  filters: Pick<JobSearchFilters, 'country' | 'fromDate' | 'toDate'>;
  value: CityFieldValue;
  disabled: boolean;
  onChange: (value: CityFieldValue) => void;
}) {
  const [open, setOpen] = useState(false);
  const [lookup, setLookup] = useState<CityLookup | null>(null);
  const { country, fromDate, toDate } = filters;
  const enabled = country === 'IN' && Boolean(fromDate && toDate) && fromDate <= toDate;
  const path = `/api/job-listing-cities?${new URLSearchParams({ country, fromDate, toDate })}`;

  useEffect(() => {
    if (!open || !enabled || disabled) return;
    const controller = new AbortController();
    readJson(path, savedCityOptions, { signal: controller.signal })
      .then(({ cities }) => { if (!controller.signal.aborted) setLookup({ path, kind: 'ready', cities }); })
      .catch(() => { if (!controller.signal.aborted) setLookup({ path, kind: 'error' }); });
    return () => controller.abort();
  }, [open, enabled, disabled, path]);

  const response = lookup?.path === path ? lookup : null;
  const term = value.kind === 'draft' ? value.text.trim().toLowerCase() : '';
  const cities = response?.kind === 'ready' ? response.cities.filter(({ name, aliases }) =>
    name.toLowerCase().includes(term) || aliases.some(alias => alias.toLowerCase().includes(term))) : [];

  return <ComboBox className="jobs-native-field" isDisabled={disabled || !enabled} menuTrigger="focus"
    allowsEmptyCollection allowsCustomValue items={cities} value={value.kind === 'selected' ? value.text : null}
    inputValue={value.text} onOpenChange={setOpen}
    onInputChange={text => { if (text !== value.text) onChange({ kind: 'draft', text }); }}
    onChange={name => { if (typeof name === 'string') onChange({ kind: 'selected', text: name }); }}
  >
    <Label>City</Label>
    <InputBase type="search" leadingIcon={RiMapPin2Line} placeholder="Any city" maxLength={100} />
    <Text slot="description" className="text-caption-1-regular text-text-secondary">
      {country === 'IN' ? 'Selecting a city searches saved jobs.' : 'City suggestions are available for India'}
    </Text>
    <Popover className={`${MENU_POPOVER_SURFACE} ${MENU_POPOVER_COMPACT} jobs-city-options motion-reduce:transition-none`}>
      <ListBox<CityOption> className="outline-none" renderEmptyState={() => <span role="status" className="block px-2 py-1.5 text-body-2-regular text-text-secondary">
        {!response ? 'Loading saved cities…' : response.kind === 'error' ? 'Could not load cities. Reopen to retry.' : 'No saved cities match.'}
      </span>}>
        {city => <ListBoxItem id={city.name} textValue={city.name}
          className={({ isFocused, isHovered, isSelected }) => `${MENU_ITEM} ${MENU_ITEM_COMPACT} text-body-2-medium${isFocused || isHovered || isSelected ? ` ${MENU_ITEM_ACTIVE}` : ''}`}>
          {city.name}
        </ListBoxItem>}
      </ListBox>
    </Popover>
  </ComboBox>;
}
