export function escapeHtml(str: string | undefined | null): string {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export function parseLocalDate(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function formatDayOfWeek(dateStr: string, style: 'short' | 'long' = 'short'): string {
  const dt = parseLocalDate(dateStr);
  return dt.toLocaleDateString('en-US', { weekday: style });
}

export function formatDateShort(dateStr: string): string {
  const dt = parseLocalDate(dateStr);
  return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export function formatDateFull(dateStr: string): string {
  const dt = parseLocalDate(dateStr);
  return dt.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  });
}

export function formatDateRange(start: string, end: string): string {
  const s = parseLocalDate(start);
  const e = parseLocalDate(end);
  if (start === end) {
    return s.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }
  const sameMonth = s.getMonth() === e.getMonth() && s.getFullYear() === e.getFullYear();
  if (sameMonth) {
    return `${s.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}–${e.getDate()}`;
  }
  return `${formatDateShort(start)} – ${formatDateShort(end)}`;
}

export function countNights(arrivalDate: string, departureDate: string): number {
  const s = parseLocalDate(arrivalDate).getTime();
  const e = parseLocalDate(departureDate).getTime();
  return Math.max(0, Math.round((e - s) / 86400000));
}

export function formatIsoTime(isoStr: string): string {
  // Extracts HH:mm nicely without shifting across user's browser timezone
  const match = isoStr.match(/T(\d{2}):(\d{2})/);
  if (!match) return isoStr;
  const h = Number(match[1]);
  const m = match[2];
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${m} ${suffix}`;
}

export function formatIsoDateAndTime(isoStr: string): string {
  const datePart = isoStr.slice(0, 10);
  return `${formatDayOfWeek(datePart)} ${formatDateShort(datePart)}, ${formatIsoTime(isoStr)}`;
}

export function formatTemp(tempC: number, unit: 'F' | 'C'): string {
  if (unit === 'F') {
    return `${Math.round((tempC * 9) / 5 + 32)}°F`;
  }
  return `${Math.round(tempC)}°C`;
}

export function describeWmoCode(code?: number): { label: string; icon: string } {
  if (code === undefined || code === null) return { label: 'Typical', icon: '🌤️' };
  if (code === 0) return { label: 'Clear sky', icon: '☀️' };
  if (code <= 2) return { label: 'Partly cloudy', icon: '⛅' };
  if (code === 3) return { label: 'Overcast', icon: '☁️' };
  if (code <= 48) return { label: 'Fog / Mist', icon: '🌫️' };
  if (code <= 57) return { label: 'Drizzle', icon: '🌦️' };
  if (code <= 67) return { label: 'Rain', icon: '🌧️' };
  if (code <= 77) return { label: 'Snow', icon: '❄️' };
  if (code <= 82) return { label: 'Rain showers', icon: '🌦️' };
  if (code <= 86) return { label: 'Snow showers', icon: '🌨️' };
  return { label: 'Thunderstorm', icon: '⛈️' };
}

export function laundryAvailabilityLabel(status: string): string {
  switch (status) {
    case 'in_room':
      return 'In-Room Washer/Dryer';
    case 'on_site':
      return 'On-Site Laundry';
    case 'nearby':
      return 'Nearby Laundromat';
    case 'none':
      return 'No Laundry';
    default:
      return 'Laundry Unconfirmed';
  }
}

export type TempBandId = 'warm' | 'cool' | 'cooler' | 'cold';

export interface TempBandInfo {
  id: TempBandId;
  label: string;
  rangeF: string;
  rangeC: string;
  icon: string;
}

export const TEMP_BANDS: TempBandInfo[] = [
  { id: 'warm', label: 'Warm', rangeF: '70°F+', rangeC: '21°C+', icon: '☀️' },
  { id: 'cool', label: 'Cool', rangeF: '60s °F', rangeC: '16–20°C', icon: '🌤️' },
  { id: 'cooler', label: 'Cooler', rangeF: '50s °F', rangeC: '10–15°C', icon: '🧥' },
  { id: 'cold', label: 'Cold', rangeF: '30s–40s °F', rangeC: '<10°C', icon: '❄️' }
];

export function classifyTempBand(tempMaxC: number): TempBandInfo {
  const tempF = (tempMaxC * 9) / 5 + 32;
  if (tempF >= 70) return TEMP_BANDS[0];
  if (tempF >= 60) return TEMP_BANDS[1];
  if (tempF >= 50) return TEMP_BANDS[2];
  return TEMP_BANDS[3];
}

