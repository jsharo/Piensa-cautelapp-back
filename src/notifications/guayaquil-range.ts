const ZONE = 'America/Guayaquil';

export function guayaquilMonthRange(year: number, month: number): { desde: Date; hasta: Date } {
  const start = zonedDate(year, month, 1);
  const nextMonth = month === 12 ? 1 : month + 1;
  const nextYear = month === 12 ? year + 1 : year;
  return { desde: start, hasta: zonedDate(nextYear, nextMonth, 1) };
}

export function guayaquilDayKey(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function zonedDate(year: number, month: number, day: number): Date {
  const utcGuess = new Date(Date.UTC(year, month - 1, day, 5, 0, 0));
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(utcGuess);
  const read = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? '0');
  const asUtc = Date.UTC(read('year'), read('month') - 1, read('day'), read('hour'), read('minute'));
  const desired = Date.UTC(year, month - 1, day, 0, 0);
  return new Date(utcGuess.getTime() + (desired - asUtc));
}
