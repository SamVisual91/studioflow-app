export const currencyFormatter = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});

export const shortDate = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
});

export const shortDateWithYear = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
});

export const dateTime = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

export function parseStoredDate(value: string) {
  if (!value) {
    return null;
  }

  const normalizedValue = String(value).trim();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(normalizedValue)
    ? new Date(`${normalizedValue}T00:00:00`)
    : new Date(normalizedValue);

  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatStoredShortDate(value: string) {
  const date = parseStoredDate(value);
  return date ? shortDate.format(date) : value;
}

export function formatStoredShortDateWithYear(value: string) {
  const date = parseStoredDate(value);
  return date ? shortDateWithYear.format(date) : value;
}

export function parseLeadDate(value: string) {
  // Some old inquiries contain just a day number. Date.parse treats "1" as January 2001.
  const normalized = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}(?:T|$)/.test(normalized)) return null;
  const day = normalized.slice(0, 10);
  const calendar = parseStoredDate(day);
  if (!calendar || calendar.getDate() !== Number(day.slice(-2))) return null;
  return normalized === day ? calendar : parseStoredDate(normalized);
}

export function byLatestEvent(a: { eventDate: string }, b: { eventDate: string }) {
  const first = parseLeadDate(a.eventDate);
  const second = parseLeadDate(b.eventDate);
  if (!first || !second) return Number(!!second) - Number(!!first);
  return second.getTime() - first.getTime();
}

export function formatLeadDate(value: string) {
  const date = parseLeadDate(value);
  return date ? shortDateWithYear.format(date) : "Date unavailable";
}

export function formatNotificationTime(value: string) {
  const date = parseStoredDate(value);
  return date ? dateTime.format(date) : "Time unavailable";
}
