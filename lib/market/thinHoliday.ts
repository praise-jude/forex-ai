/**
 * Days when brokers quote very thinly or not at all (operator report 2026-12-25: "prices look stuck" and constant "disconnects" on
 * Christmas Day, when nothing was wrong with the connection). marketHours.ts only knows the weekly session, not holidays, so the
 * freeze warning and the watchdog's reconnect/restart escalation treated a quiet holiday feed as a broken one. On these days they stand
 * down. Trading rules are NOT changed by this -- only the "is the feed broken" alarms.
 * Christmas Day and New Year's Day, whole UTC day.
 */
export function isThinMarketHoliday(utcMs: number): boolean {
  const d = new Date(utcMs);
  const month = d.getUTCMonth();
  const day = d.getUTCDate();
  return (month === 11 && day === 25) || (month === 0 && day === 1);
}
