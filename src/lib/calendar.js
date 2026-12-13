// "ใส่ปฏิทิน": a Google Calendar link and an .ics file for a decided meetup. Pure, no dependencies.
// Google's template link: https://github.com/InteractionDesignFoundation/add-event-to-calendar-docs (services/google.md)

const compact = (key) => key.replace(/-/g, '');
function nextDay(key) {
  const [y, m, d] = key.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + 1));
  return t.toISOString().slice(0, 10);
}
// Local wall-clock "YYYYMMDDTHHMMSS" for a date key + "HH:MM", plus `hours`.
function at(key, time, hours = 0) {
  const [y, m, d] = key.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d, hh + hours, mm));
  return t.toISOString().slice(0, 19).replace(/[-:]/g, '');
}

/** { start, end, allDay } in calendar form. With no time it is an all-day event (end is the next day, exclusive). */
export function eventDates(date, time = '') {
  if (!time) return { start: compact(date), end: compact(nextDay(date)), allDay: true };
  return { start: at(date, time), end: at(date, time, 2), allDay: false }; // shortcut: assumes 2 hours; add an end time if people ask
}

/** Link that opens Google Calendar's "new event" page, filled in. tz: the person's IANA time zone. */
export function googleCalendarUrl({ title, date, time = '', place = '', details = '', tz = '' }) {
  const e = eventDates(date, time);
  const q = new URLSearchParams({ action: 'TEMPLATE', text: title, dates: e.start + '/' + e.end });
  if (!e.allDay && tz) q.set('ctz', tz);
  if (place) q.set('location', place);
  if (details) q.set('details', details);
  return 'https://calendar.google.com/calendar/render?' + q.toString();
}

// RFC 5545: lines over 75 octets continue on the next line after CRLF + space, never inside a UTF-8 character.
function fold(line) {
  const enc = new TextEncoder();
  const parts = []; let cur = ''; let size = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (size + n > (parts.length ? 74 : 75)) { parts.push(cur); cur = ''; size = 0; }
    cur += ch; size += n;
  }
  parts.push(cur);
  return parts.join('\r\n ');
}

const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

/** An iCalendar (.ics) file Apple Calendar, Outlook and others open. uid keeps re-imports from duplicating. */
export function icsFile({ uid, title, date, time = '', place = '', details = '', tz = '', stamp = new Date() }) {
  const e = eventDates(date, time);
  const when = e.allDay
    ? ['DTSTART;VALUE=DATE:' + e.start, 'DTEND;VALUE=DATE:' + e.end]
    : [(tz ? 'DTSTART;TZID=' + tz + ':' : 'DTSTART:') + e.start, (tz ? 'DTEND;TZID=' + tz + ':' : 'DTEND:') + e.end];
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//wang-mai//TH', 'CALSCALE:GREGORIAN', 'BEGIN:VEVENT',
    'UID:' + uid, 'DTSTAMP:' + stamp.toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z',
    ...when, 'SUMMARY:' + esc(title),
    ...(place ? ['LOCATION:' + esc(place)] : []),
    ...(details ? ['DESCRIPTION:' + esc(details)] : []),
    'END:VEVENT', 'END:VCALENDAR',
  ];
  return lines.map(fold).join('\r\n') + '\r\n';
}
