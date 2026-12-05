const wibDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit',
});

export function operationalDayKey(value: Date | string) {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const parts = wibDate.formatToParts(date);
  return ['year', 'month', 'day'].map(type => parts.find(part => part.type === type)?.value).join('-');
}

export function countOperationalOrders<T extends { created_at: string }>(
  rows: T[], today: string, isDone: (row: T) => boolean,
) {
  let newToday = 0;
  let done = 0;
  let doneToday = 0;
  for (const row of rows) {
    const isToday = today !== '' && operationalDayKey(row.created_at) === today;
    if (isToday) newToday++;
    if (isDone(row)) {
      done++;
      if (isToday) doneToday++;
    }
  }
  return { total: rows.length, newToday, done, doneToday };
}
