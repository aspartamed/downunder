import type { WeatherDaySummary } from '../types';
import { parseLocalDate } from '../utils/formatters';

const WEATHER_CACHE_PREFIX = 'downunder_weather_v1_';
const FORECAST_TTL_MS = 1000 * 60 * 60 * 3; // 3 hours
const TYPICAL_TTL_MS = 1000 * 60 * 60 * 24 * 14; // 14 days

interface CachedWeather {
  timestamp: number;
  ttl: number;
  data: WeatherDaySummary[];
}

function readCache(key: string): WeatherDaySummary[] | null {
  try {
    const raw = localStorage.getItem(WEATHER_CACHE_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedWeather;
    if (Date.now() - parsed.timestamp > parsed.ttl) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

function writeCache(key: string, data: WeatherDaySummary[], ttl: number): void {
  try {
    const payload: CachedWeather = { timestamp: Date.now(), ttl, data };
    localStorage.setItem(WEATHER_CACHE_PREFIX + key, JSON.stringify(payload));
  } catch {
    // ignore storage quota
  }
}

function daysFromToday(dateStr: string): number {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const target = parseLocalDate(dateStr).getTime();
  return Math.round((target - today) / 86400000);
}

function shiftYear(dateStr: string, targetYear: number): string {
  const [, m, d] = dateStr.split('-');
  // Handle Feb 29 safely for non-leap years
  const day = m === '02' && d === '29' && targetYear % 4 !== 0 ? '28' : d;
  return `${targetYear}-${m}-${day}`;
}

/**
 * Fetches live 16-day forecast (when dates are within 0..15 days of today)
 * AND historical typical weather (3-year average for those exact calendar dates)
 * directly from Open-Meteo (free, CORS-enabled, no API key required).
 */
export async function fetchLocationWeather(
  locationId: string,
  coords: [number, number],
  dates: string[]
): Promise<{
  typicalByDate: Map<string, WeatherDaySummary>;
  forecastByDate: Map<string, WeatherDaySummary>;
}> {
  const uniqueDates = [...new Set(dates)].sort();
  const typicalByDate = new Map<string, WeatherDaySummary>();
  const forecastByDate = new Map<string, WeatherDaySummary>();

  if (uniqueDates.length === 0) {
    return { typicalByDate, forecastByDate };
  }

  const [lat, lon] = coords;
  const startDate = uniqueDates[0];
  const endDate = uniqueDates[uniqueDates.length - 1];

  // 1. Live 16-day forecast for any date within [-1, 15] days of today
  const forecastEligible = uniqueDates.filter((d) => {
    const diff = daysFromToday(d);
    return diff >= -1 && diff <= 15;
  });

  if (forecastEligible.length > 0) {
    const cacheKey = `forecast_${locationId}_${forecastEligible[0]}_${forecastEligible[forecastEligible.length - 1]}`;
    const cached = readCache(cacheKey);
    if (cached) {
      cached.forEach((w) => forecastByDate.set(w.date, w));
    } else {
      try {
        const url = new URL('https://api.open-meteo.com/v1/forecast');
        url.searchParams.set('latitude', lat.toFixed(4));
        url.searchParams.set('longitude', lon.toFixed(4));
        url.searchParams.set(
          'daily',
          'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum'
        );
        url.searchParams.set('timezone', 'auto');
        url.searchParams.set('forecast_days', '16');

        const res = await fetch(url.toString());
        if (res.ok) {
          const json = await res.json();
          const times: string[] = json.daily?.time ?? [];
          const results: WeatherDaySummary[] = [];
          times.forEach((d, idx) => {
            if (forecastEligible.includes(d)) {
              const summary: WeatherDaySummary = {
                date: d,
                tempMaxC: json.daily.temperature_2m_max?.[idx] ?? 20,
                tempMinC: json.daily.temperature_2m_min?.[idx] ?? 12,
                precipProb: json.daily.precipitation_probability_max?.[idx],
                precipMm: json.daily.precipitation_sum?.[idx],
                weatherCode: json.daily.weather_code?.[idx],
                source: 'forecast'
              };
              forecastByDate.set(d, summary);
              results.push(summary);
            }
          });
          if (results.length > 0) {
            writeCache(cacheKey, results, FORECAST_TTL_MS);
          }
        }
      } catch {
        // Offline or network error; fall back to typical weather silently
      }
    }
  }

  // 2. Historical typical weather (average of past 3 completed years for these calendar dates)
  const typicalCacheKey = `typical_${locationId}_${startDate}_${endDate}`;
  const cachedTypical = readCache(typicalCacheKey);
  if (cachedTypical) {
    cachedTypical.forEach((w) => typicalByDate.set(w.date, w));
  } else {
    const currentYear = new Date().getFullYear();
    const sampleYears = [currentYear - 1, currentYear - 2, currentYear - 3];

    try {
      const yearResponses = await Promise.all(
        sampleYears.map(async (yr) => {
          const s = shiftYear(startDate, yr);
          // Handle year-boundary trips (e.g. Dec 29 - Jan 3)
          const endYr = endDate.slice(0, 4) !== startDate.slice(0, 4) ? yr + 1 : yr;
          const adjustedEnd = shiftYear(endDate, endYr);

          const url = new URL('https://archive-api.open-meteo.com/v1/archive');
          url.searchParams.set('latitude', lat.toFixed(4));
          url.searchParams.set('longitude', lon.toFixed(4));
          url.searchParams.set('start_date', s);
          url.searchParams.set('end_date', adjustedEnd);
          url.searchParams.set(
            'daily',
            'weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum'
          );
          url.searchParams.set('timezone', 'auto');

          const res = await fetch(url.toString());
          if (!res.ok) return null;
          return res.json();
        })
      );

      const accumulator = new Map<
        string,
        { maxSum: number; minSum: number; precipSum: number; count: number; codes: number[] }
      >();

      yearResponses.forEach((json) => {
        if (!json?.daily?.time) return;
        const times: string[] = json.daily.time;
        times.forEach((histDate, idx) => {
          const mmdd = histDate.slice(5); // MM-DD
          const matchingTripDate = uniqueDates.find((d) => d.slice(5) === mmdd);
          if (!matchingTripDate) return;

          const tmax = json.daily.temperature_2m_max?.[idx];
          const tmin = json.daily.temperature_2m_min?.[idx];
          const pr = json.daily.precipitation_sum?.[idx] ?? 0;
          const code = json.daily.weather_code?.[idx];
          if (typeof tmax !== 'number' || typeof tmin !== 'number') return;

          const cur = accumulator.get(matchingTripDate) ?? {
            maxSum: 0,
            minSum: 0,
            precipSum: 0,
            count: 0,
            codes: []
          };
          cur.maxSum += tmax;
          cur.minSum += tmin;
          cur.precipSum += pr;
          cur.count += 1;
          if (typeof code === 'number') cur.codes.push(code);
          accumulator.set(matchingTripDate, cur);
        });
      });

      const typicalList: WeatherDaySummary[] = [];
      accumulator.forEach((agg, date) => {
        if (agg.count === 0) return;
        const avgCode = agg.codes.length
          ? agg.codes.sort((a, b) => a - b)[Math.floor(agg.codes.length / 2)]
          : undefined;
        const item: WeatherDaySummary = {
          date,
          tempMaxC: agg.maxSum / agg.count,
          tempMinC: agg.minSum / agg.count,
          precipMm: Math.round((agg.precipSum / agg.count) * 10) / 10,
          weatherCode: avgCode,
          source: 'typical'
        };
        typicalByDate.set(date, item);
        typicalList.push(item);
      });

      if (typicalList.length > 0) {
        writeCache(typicalCacheKey, typicalList, TYPICAL_TTL_MS);
      }
    } catch {
      // Offline or API temporarily unavailable
    }
  }

  return { typicalByDate, forecastByDate };
}
