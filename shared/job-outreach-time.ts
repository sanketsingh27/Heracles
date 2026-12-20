import { outreachWallTime, type OutreachSchedule, type OutreachWallTime } from './job-outreach';

const hour = 3_600_000;
const minute = 60_000;

export function outreachTimes(input: OutreachWallTime): OutreachSchedule[] {
  const parsed = outreachWallTime.safeParse(input);
  if (!parsed.success || !/^(?:UTC|[A-Za-z_]+(?:\/[A-Za-z0-9_+.-]+)+)$/.test(parsed.data.zone)) return [];
  const { date, time, zone } = parsed.data;
  const wall = Date.parse(`${date}T${time}:00Z`);
  let format: Intl.DateTimeFormat;
  try {
    format = new Intl.DateTimeFormat('en', { timeZone: zone, timeZoneName: 'longOffset' });
  } catch {
    return [];
  }
  function offsetAt(instant: number) {
    const label = format.formatToParts(instant).find(part => part.type === 'timeZoneName')?.value;
    const match = /^GMT([+-])(\d\d):(\d\d)$/.exec(label ?? '');
    return match ? (match[1] === '-' ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3])) : 0;
  }
  const offsets = new Set<number>();
  for (let step = -24; step <= 24; step += 6) offsets.add(offsetAt(wall + step * hour));
  return [...offsets].flatMap(offsetMinutes => {
    const sendAt = wall - offsetMinutes * minute;
    return offsetAt(sendAt) === offsetMinutes ? [{ date, time, zone, offsetMinutes, sendAt }] : [];
  }).sort((left, right) => left.sendAt - right.sendAt);
}
