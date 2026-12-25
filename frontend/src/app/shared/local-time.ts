/** Conversions between UTC times and the device's own time zone, as used by date and date-time boxes. */

const two = (n: number): string => String(n).padStart(2, '0');

/** The value of a `date` box for a UTC time, e.g. `2026-12-25`. */
export function toLocalDate(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

/** The value of a `datetime-local` box for a UTC time, e.g. `2026-12-25T09:07`. */
export function toLocalInput(iso: string): string {
  const d = new Date(iso);
  return `${toLocalDate(iso)}T${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** The UTC time for a `datetime-local` value, or undefined when the box is empty or incomplete. */
export function fromLocalInput(value: string): string | undefined {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)) return undefined;
  const d = new Date(value); // With a time and no zone, this is read as device time.
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
