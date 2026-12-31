/**
 * Campaign start/end times are Asia/Dhaka wall-clock times: the admin
 * datetime-local input, the DB session timezone (pinned Asia/Dhaka in
 * db.ts) and to_char() output are all naive 'YYYY-MM-DDTHH:mm:ss'.
 *
 * Parsing that string with `new Date(...)` interprets it in the
 * runtime's local timezone — the browser's on the client, but the
 * Node process timezone on the server, which is UTC on many hosts.
 * That made isOfferUpcoming() disagree with the browser by 6 hours:
 * an offer starting later today (Dhaka) could read as already live
 * server-side, so prices were never stripped/blurred.
 *
 * Always parse naive campaign times as Asia/Dhaka (+06:00, no DST).
 * Strings that already carry a timezone pass through unchanged.
 */
export function parseOfferTime(value: string | null | undefined): number | null {
  if (!value) return null;
  const naive = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2})?)$/.exec(value.trim());
  const iso = naive
    ? `${naive[1]}T${naive[2].length === 5 ? `${naive[2]}:00` : naive[2]}+06:00`
    : value;
  const time = new Date(iso).getTime();
  return Number.isNaN(time) ? null : time;
}

/** True while a campaign start time (Dhaka wall clock) is still ahead. */
export function isOfferStartUpcoming(
  startsAt: string | null | undefined,
  now: number = Date.now()
): boolean {
  const start = parseOfferTime(startsAt);
  return start !== null && start > now;
}
