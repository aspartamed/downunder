import type { FlightItem, LiveFlightStatusResult, UserSettings } from '../types';
import { formatIsoTime } from '../utils/formatters';

export function buildFlightDeepLinks(flight: FlightItem): {
  flightAware: string;
  flightAwareOnTime: string;
  flightRadar24: string;
  googleSearch: string;
  airlineStatus?: string;
} {
  const cleanCode = flight.iataCode.replace(/\s+/g, '').toUpperCase();
  return {
    flightAware:
      flight.links?.flightAware || `https://www.flightaware.com/live/flight/${encodeURIComponent(cleanCode)}`,
    flightAwareOnTime:
      flight.links?.onTimePerformance ||
      `https://www.flightaware.com/live/flight/${encodeURIComponent(cleanCode)}/history`,
    flightRadar24:
      flight.links?.flightRadar24 ||
      `https://www.flightradar24.com/data/flights/${encodeURIComponent(cleanCode.toLowerCase())}`,
    googleSearch: `https://www.google.com/search?q=${encodeURIComponent(
      `${flight.airline} ${flight.flightNumber} flight status`
    )}`,
    airlineStatus: flight.links?.airlineStatus
  };
}

function extractTimeHHMM(isoLike?: string): string | null {
  if (!isoLike) return null;
  const m = isoLike.match(/(\d{2}):(\d{2})/);
  return m ? `${m[1]}:${m[2]}` : null;
}

function minutesDiff(hhmmA: string | null, hhmmB: string | null): number {
  if (!hhmmA || !hhmmB) return 0;
  const [ah, am] = hhmmA.split(':').map(Number);
  const [bh, bm] = hhmmB.split(':').map(Number);
  let diff = bh * 60 + bm - (ah * 60 + am);
  if (diff > 720) diff -= 1440;
  if (diff < -720) diff += 1440;
  return diff;
}

export function hasStaticScheduleChange(flight: FlightItem): {
  changed: boolean;
  summary: string;
} {
  if (!flight.previousSchedule) {
    return { changed: false, summary: 'Matches originally planned schedule.' };
  }
  const prevDep = extractTimeHHMM(flight.previousSchedule.departure);
  const curDep = extractTimeHHMM(flight.plannedDeparture);
  const prevArr = extractTimeHHMM(flight.previousSchedule.arrival);
  const curArr = extractTimeHHMM(flight.plannedArrival);

  const depDiff = minutesDiff(prevDep, curDep);
  const arrDiff = minutesDiff(prevArr, curArr);
  const numChanged =
    flight.previousSchedule.flightNumber &&
    flight.previousSchedule.flightNumber !== flight.flightNumber;

  if (depDiff === 0 && arrDiff === 0 && !numChanged) {
    return { changed: false, summary: 'Matches originally planned schedule.' };
  }

  const parts: string[] = [];
  if (numChanged) {
    parts.push(`Flight # changed from ${flight.previousSchedule.flightNumber} to ${flight.flightNumber}`);
  }
  if (depDiff !== 0) {
    parts.push(
      `Dep ${formatIsoTime(flight.previousSchedule.departure)} → ${formatIsoTime(flight.plannedDeparture)} (${depDiff > 0 ? '+' : ''}${depDiff}m)`
    );
  }
  if (arrDiff !== 0) {
    parts.push(
      `Arr ${formatIsoTime(flight.previousSchedule.arrival)} → ${formatIsoTime(flight.plannedArrival)} (${arrDiff > 0 ? '+' : ''}${arrDiff}m)`
    );
  }
  if (flight.previousSchedule.note) {
    parts.push(flight.previousSchedule.note);
  }

  return {
    changed: true,
    summary: parts.join(' • ')
  };
}

/**
 * Live browser-side JavaScript query for flight status & schedule changes.
 * Uses user's locally stored API key (never committed to repo).
 */
export async function fetchLiveFlightStatus(
  flight: FlightItem,
  settings: UserSettings
): Promise<LiveFlightStatusResult> {
  const nowIso = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const provider = settings.flightApiProvider;
  const apiKey = settings.flightApiKey.trim();

  if (provider === 'none' || !apiKey) {
    return {
      status: 'unknown',
      statusLabel: 'Live API Not Configured',
      scheduleChanged: false,
      fetchedAt: nowIso,
      provider: 'none',
      error:
        'Add a free AeroDataBox (RapidAPI) or AirLabs API key in Settings to query live in-air status & gate changes directly on this page.'
    };
  }

  const cleanCode = flight.iataCode.replace(/\s+/g, '').toUpperCase();

  try {
    if (provider === 'aerodatabox') {
      const fetchAeroForDate = async (dateStr: string) => {
        const url = `https://aerodatabox.p.rapidapi.com/flights/number/${encodeURIComponent(
          cleanCode
        )}/${encodeURIComponent(dateStr)}?withAircraftImage=false&withLocation=false`;
        const res = await fetch(url, {
          headers: {
            'X-RapidAPI-Key': apiKey,
            'X-RapidAPI-Host': 'aerodatabox.p.rapidapi.com'
          }
        });
        if (res.status === 204) return null;
        if (!res.ok) {
          let detail = '';
          try {
            const errJson = await res.json();
            detail = errJson?.message || errJson?.error || '';
          } catch {
            // ignore non-JSON body
          }
          if (res.status === 403) {
            throw new Error(
              `AeroDataBox HTTP 403${detail ? ` (${detail})` : ''}. Make sure you clicked "Subscribe" to the Basic (Free) plan on the AeroDataBox Pricing tab in RapidAPI.`
            );
          }
          throw new Error(`AeroDataBox HTTP ${res.status}${detail ? `: ${detail}` : ''}`);
        }
        const list = await res.json();
        return Array.isArray(list) ? list[0] : list;
      };

      let usedTodayPreview = false;
      const todayStr = new Date().toISOString().slice(0, 10);
      let rec = await fetchAeroForDate(flight.date);
      if (!rec && flight.date > todayStr) {
        rec = await fetchAeroForDate(todayStr);
        if (rec) usedTodayPreview = true;
      }
      if (!rec) {
        throw new Error(
          `No live record returned for ${cleanCode} on ${flight.date} (or today ${todayStr}). Airlines typically publish live flight status 24–48h before departure.`
        );
      }

      const rawStatus = String(rec.status || 'Unknown').toLowerCase();
      let status: LiveFlightStatusResult['status'] = 'scheduled';
      let statusLabel = rec.status || 'Scheduled';

      if (rawStatus.includes('enroute') || rawStatus.includes('departed') || rawStatus.includes('active')) {
        status = 'active';
        statusLabel = 'In the Air';
      } else if (rawStatus.includes('arrived') || rawStatus.includes('landed')) {
        status = 'landed';
        statusLabel = 'Landed';
      } else if (rawStatus.includes('cancel')) {
        status = 'cancelled';
        statusLabel = 'Cancelled';
      } else if (rawStatus.includes('delay')) {
        status = 'delayed';
        statusLabel = 'Delayed';
      }

      const liveDep = rec.departure?.revisedTime?.local || rec.departure?.scheduledTime?.local;
      const liveArr = rec.arrival?.revisedTime?.local || rec.arrival?.scheduledTime?.local;
      const depDiff = minutesDiff(extractTimeHHMM(flight.plannedDeparture), extractTimeHHMM(liveDep));
      const arrDiff = minutesDiff(extractTimeHHMM(flight.plannedArrival), extractTimeHHMM(liveArr));
      const scheduleChanged = Math.abs(depDiff) >= 5 || Math.abs(arrDiff) >= 5 || status === 'cancelled';

      if (depDiff >= 15 && status === 'scheduled') {
        status = 'delayed';
        statusLabel = `Delayed (+${depDiff}m)`;
      }

      const changes: string[] = [];
      if (Math.abs(depDiff) >= 5 && liveDep) {
        changes.push(`Dep now ${formatIsoTime(liveDep)} (${depDiff > 0 ? '+' : ''}${depDiff}m vs plan)`);
      }
      if (Math.abs(arrDiff) >= 5 && liveArr) {
        changes.push(`Arr now ${formatIsoTime(liveArr)} (${arrDiff > 0 ? '+' : ''}${arrDiff}m vs plan)`);
      }

      return {
        status,
        statusLabel,
        liveDeparture: liveDep,
        liveArrival: liveArr,
        departureTerminal: rec.departure?.terminal,
        departureGate: rec.departure?.gate,
        arrivalTerminal: rec.arrival?.terminal,
        arrivalGate: rec.arrival?.gate,
        aircraft: rec.aircraft?.model,
        delayMinutes: depDiff > 0 ? depDiff : 0,
        scheduleChanged,
        changeSummary: scheduleChanged
          ? changes.join(' • ') || 'Flight status differs from planned schedule.'
          : 'Live schedule matches planned times.',
        fetchedAt: nowIso,
        provider: usedTodayPreview ? `AeroDataBox (Today's ${todayStr} flight preview)` : 'AeroDataBox'
      };
    }

    // AirLabs provider
    const url = `https://airlabs.co/api/v9/flight?flight_iata=${encodeURIComponent(
      cleanCode
    )}&api_key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`AirLabs HTTP ${res.status}`);
    }
    const json = await res.json();
    const rec = json.response;
    if (!rec) {
      throw new Error(json.error?.message || 'No live record returned by AirLabs.');
    }

    const rawStatus = String(rec.status || 'scheduled').toLowerCase();
    let status: LiveFlightStatusResult['status'] = 'scheduled';
    let statusLabel = 'Scheduled';
    if (rawStatus === 'en-route') {
      status = 'active';
      statusLabel = 'In the Air';
    } else if (rawStatus === 'landed') {
      status = 'landed';
      statusLabel = 'Landed';
    } else if (rawStatus === 'cancelled') {
      status = 'cancelled';
      statusLabel = 'Cancelled';
    }

    const liveDep = rec.dep_estimated || rec.dep_time;
    const liveArr = rec.arr_estimated || rec.arr_time;
    const depDiff = Number(rec.dep_delayed || 0) || minutesDiff(extractTimeHHMM(flight.plannedDeparture), extractTimeHHMM(liveDep));
    const arrDiff = Number(rec.arr_delayed || 0) || minutesDiff(extractTimeHHMM(flight.plannedArrival), extractTimeHHMM(liveArr));
    const scheduleChanged = Math.abs(depDiff) >= 5 || Math.abs(arrDiff) >= 5 || status === 'cancelled';

    if (depDiff >= 15 && status === 'scheduled') {
      status = 'delayed';
      statusLabel = `Delayed (+${depDiff}m)`;
    }

    return {
      status,
      statusLabel,
      liveDeparture: liveDep,
      liveArrival: liveArr,
      departureTerminal: rec.dep_terminal,
      departureGate: rec.dep_gate,
      arrivalTerminal: rec.arr_terminal,
      arrivalGate: rec.arr_gate,
      aircraft: rec.aircraft_icao,
      delayMinutes: depDiff > 0 ? depDiff : 0,
      scheduleChanged,
      changeSummary: scheduleChanged
        ? `Live timing shifted (${depDiff > 0 ? '+' : ''}${depDiff}m dep / ${arrDiff > 0 ? '+' : ''}${arrDiff}m arr).`
        : 'Live schedule matches planned times.',
      fetchedAt: nowIso,
      provider: 'AirLabs'
    };
  } catch (err) {
    return {
      status: 'unknown',
      statusLabel: 'Live Check Unavailable',
      scheduleChanged: false,
      fetchedAt: nowIso,
      provider,
      error: err instanceof Error ? err.message : 'Unable to reach live flight API.'
    };
  }
}
