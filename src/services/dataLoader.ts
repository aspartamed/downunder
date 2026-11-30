import type {
  DayPlan,
  FlightItem,
  LoadedTripData,
  LocationItem,
  SequenceNode,
  TransitLeg,
  TripMeta
} from '../types';
import { computeLaundryPlan } from './laundryEngine';

async function fetchJson<T>(path: string): Promise<T> {
  const res = await fetch(path, { cache: 'no-cache' });
  if (!res.ok) {
    throw new Error(`Failed to load ${path} (HTTP ${res.status})`);
  }
  return res.json() as Promise<T>;
}

export async function loadTripData(): Promise<LoadedTripData> {
  const [meta, locations, flights, transit, days] = await Promise.all([
    fetchJson<TripMeta>('./data/trip.json'),
    fetchJson<LocationItem[]>('./data/locations.json'),
    fetchJson<FlightItem[]>('./data/flights.json'),
    fetchJson<TransitLeg[]>('./data/transit.json'),
    fetchJson<DayPlan[]>('./data/days.json')
  ]);

  const sortedLocations = [...locations].sort((a, b) => a.order - b.order);
  const sortedDays = [...days].sort((a, b) => a.date.localeCompare(b.date));

  const locationMap = new Map<string, LocationItem>();
  sortedLocations.forEach((loc) => locationMap.set(loc.id, loc));

  const flightMap = new Map<string, FlightItem>();
  flights.forEach((f) => flightMap.set(f.id, f));

  const transitMap = new Map<string, TransitLeg>();
  transit.forEach((t) => transitMap.set(t.id, t));

  const daysByLocation = new Map<string, DayPlan[]>();
  const addDayToLocation = (locId: string | undefined, day: DayPlan) => {
    if (!locId || !locationMap.has(locId)) return;
    const arr = daysByLocation.get(locId) ?? [];
    if (!arr.some((existing) => existing.date === day.date)) {
      arr.push(day);
      daysByLocation.set(locId, arr);
    }
  };

  sortedDays.forEach((d) => {
    addDayToLocation(d.locationId, d);

    // Also attach travel days to both the departing and arriving city
    (d.flightIds ?? []).forEach((fid) => {
      const f = flightMap.get(fid);
      if (!f) return;
      if (f.fromLocationId && f.date === d.date) {
        addDayToLocation(f.fromLocationId, d);
      }
      if (f.toLocationId && f.plannedArrival.slice(0, 10) === d.date) {
        addDayToLocation(f.toLocationId, d);
      }
    });

    (d.transitIds ?? []).forEach((tid) => {
      const t = transitMap.get(tid);
      if (!t) return;
      if (t.fromLocationId) addDayToLocation(t.fromLocationId, d);
      if (t.toLocationId) addDayToLocation(t.toLocationId, d);
    });
  });

  daysByLocation.forEach((arr) => arr.sort((a, b) => a.date.localeCompare(b.date)));

  const { byDate: laundryByDate, laundryDays } = computeLaundryPlan(
    sortedDays,
    locationMap,
    meta.laundryTargetDays || 7
  );

  // Build unified chronological trip sequence: Leg -> Location -> Leg -> Location...
  const sequence: SequenceNode[] = [];
  const addedKeys = new Set<string>();

  const pushNode = (node: SequenceNode) => {
    const key = `${node.kind}:${node.id}`;
    if (!addedKeys.has(key)) {
      addedKeys.add(key);
      sequence.push(node);
    }
  };

  sortedLocations.forEach((loc) => {
    if (loc.prevLegId) {
      const [kind, id] = loc.prevLegId.split(':');
      if (kind === 'flight' && flightMap.has(id)) {
        const f = flightMap.get(id)!;
        pushNode({
          kind: 'flight',
          id: f.id,
          label: `${f.flightNumber} (${f.origin.code} → ${f.destination.code})`,
          date: f.date
        });
      } else if (kind === 'transit' && transitMap.has(id)) {
        const t = transitMap.get(id)!;
        pushNode({
          kind: 'transit',
          id: t.id,
          label: t.name,
          date: t.date
        });
      }
    }

    pushNode({
      kind: 'location',
      id: loc.id,
      label: loc.name,
      date: loc.arrivalDate
    });

    if (loc.nextLegId) {
      const [kind, id] = loc.nextLegId.split(':');
      if (kind === 'flight' && flightMap.has(id)) {
        const f = flightMap.get(id)!;
        pushNode({
          kind: 'flight',
          id: f.id,
          label: `${f.flightNumber} (${f.origin.code} → ${f.destination.code})`,
          date: f.date
        });
      } else if (kind === 'transit' && transitMap.has(id)) {
        const t = transitMap.get(id)!;
        pushNode({
          kind: 'transit',
          id: t.id,
          label: t.name,
          date: t.date
        });
      }
    }
  });

  // Append any unlinked flights/transit legs at the end just in case
  flights.forEach((f) =>
    pushNode({
      kind: 'flight',
      id: f.id,
      label: `${f.flightNumber} (${f.origin.code} → ${f.destination.code})`,
      date: f.date
    })
  );
  transit.forEach((t) =>
    pushNode({
      kind: 'transit',
      id: t.id,
      label: t.name,
      date: t.date
    })
  );

  return {
    meta,
    locations: sortedLocations,
    flights,
    transit,
    days: sortedDays,
    locationMap,
    flightMap,
    transitMap,
    daysByLocation,
    laundryByDate,
    laundryDays,
    sequence
  };
}
