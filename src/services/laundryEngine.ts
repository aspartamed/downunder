import type {
  DayPlan,
  LaundryAvailability,
  LaundryDayAssessment,
  LocationItem
} from '../types';

function capabilityScore(status: LaundryAvailability): number {
  switch (status) {
    case 'in_room':
      return 3;
    case 'on_site':
      return 2;
    case 'nearby':
      return 1;
    default:
      return 0;
  }
}

/**
 * Evaluates every day in chronological order to compute:
 * - daysSinceLastLaundry (Day 1 = 1 day into trip)
 * - Auto-suggested laundry days targeting ~targetIntervalDays (default 7)
 *   at the best laundry-capable stop in a [target-2, target+1] window,
 *   while honoring manual JSON overrides (`plannedLaundry: true | false`).
 */
export function computeLaundryPlan(
  days: DayPlan[],
  locationMap: Map<string, LocationItem>,
  targetIntervalDays = 7
): {
  byDate: Map<string, LaundryDayAssessment>;
  laundryDays: LaundryDayAssessment[];
} {
  const sortedDays = [...days].sort((a, b) => a.date.localeCompare(b.date));
  const selectedIndices = new Set<number>();
  const manualIndices = new Set<number>();

  // 1. Mark explicit manual overrides first
  sortedDays.forEach((day, idx) => {
    if (day.plannedLaundry === true) {
      selectedIndices.add(idx);
      manualIndices.add(idx);
    }
  });

  // 2. Walk forward and auto-suggest laundry days roughly every targetIntervalDays
  let lastLaundryIdx = -1; // before trip starts (freshly packed)
  const totalDays = sortedDays.length;

  for (let i = 0; i < totalDays; i++) {
    if (selectedIndices.has(i)) {
      lastLaundryIdx = i;
      continue;
    }

    const daysSince = i - lastLaundryIdx;
    // Skip suggesting laundry on the final day of the trip
    if (i >= totalDays - 1) continue;

    // Look ahead if we hit the target window (target - 1)
    if (daysSince >= targetIntervalDays - 1) {
      // If there's already a manual laundry day within the next 2 days, wait for it
      let upcomingManual = false;
      for (let look = i + 1; look <= Math.min(totalDays - 2, i + 2); look++) {
        if (manualIndices.has(look)) {
          upcomingManual = true;
          break;
        }
      }
      if (upcomingManual) continue;

      // Search candidate window: [max(lastLaundryIdx + target - 2, i), min(totalDays - 2, lastLaundryIdx + target + 1)]
      const windowStart = Math.max(lastLaundryIdx + Math.max(4, targetIntervalDays - 2), i);
      const windowEnd = Math.min(totalDays - 2, lastLaundryIdx + targetIntervalDays + 1);

      let bestIdx = -1;
      let bestScore = -1;

      for (let cand = windowStart; cand <= windowEnd; cand++) {
        const candDay = sortedDays[cand];
        if (candDay.plannedLaundry === false) continue;
        const loc = locationMap.get(candDay.locationId);
        const cap = capabilityScore(loc?.laundry.status ?? 'unknown');
        if (cap === 0) continue;

        // Prefer higher laundry capability, closer to exact targetIntervalDays, and fewer flights
        const distFromTarget = Math.abs(cand - lastLaundryIdx - targetIntervalDays);
        const hasFlight = (candDay.flightIds?.length ?? 0) > 0 ? -1 : 0;
        const score = cap * 10 - distFromTarget * 2 + hasFlight;

        if (score > bestScore) {
          bestScore = score;
          bestIdx = cand;
        }
      }

      if (bestIdx === i) {
        selectedIndices.add(i);
        lastLaundryIdx = i;
      } else if (bestIdx > i) {
        // Wait until bestIdx in this window
        continue;
      } else if (daysSince >= targetIntervalDays) {
        // No capable stop in window; check if current day allows nearby/on_site/in_room
        const loc = locationMap.get(sortedDays[i].locationId);
        if (
          sortedDays[i].plannedLaundry !== false &&
          capabilityScore(loc?.laundry.status ?? 'unknown') > 0
        ) {
          selectedIndices.add(i);
          lastLaundryIdx = i;
        }
      }
    }
  }

  // 3. Build assessments for every day
  const byDate = new Map<string, LaundryDayAssessment>();
  const laundryDays: LaundryDayAssessment[] = [];

  let runningSince = 0;
  sortedDays.forEach((day, idx) => {
    runningSince += 1;
    const loc = locationMap.get(day.locationId);
    const availability: LaundryAvailability = loc?.laundry.status ?? 'unknown';
    const isLaundryDay = selectedIndices.has(idx);
    const isManualOverride = manualIndices.has(idx);

    let state: LaundryDayAssessment['state'] = 'ok';
    let reason = `Day ${runningSince} of ${targetIntervalDays} since last laundry`;

    if (isLaundryDay) {
      state = isManualOverride ? 'planned' : 'suggested';
      reason = isManualOverride
        ? day.laundryNote || `Planned laundry day (Day ${runningSince})`
        : day.laundryNote || `Suggested ~${targetIntervalDays}-day laundry stop (Day ${runningSince})`;
    } else if (runningSince > targetIntervalDays) {
      state = 'overdue';
      reason = `Day ${runningSince} since last laundry (target: every ${targetIntervalDays} days)`;
    } else if (runningSince === targetIntervalDays) {
      state = 'due';
      reason = `Day ${runningSince} — laundry due around now`;
    }

    const assessment: LaundryDayAssessment = {
      date: day.date,
      dayNumber: day.dayNumber,
      locationId: day.locationId,
      locationName: loc?.name ?? day.locationId,
      daysSinceLastLaundry: runningSince,
      isLaundryDay,
      isManualOverride,
      state,
      availability,
      reason
    };

    byDate.set(day.date, assessment);
    if (isLaundryDay) {
      laundryDays.push(assessment);
      runningSince = 0; // reset counter after doing laundry
    }
  });

  return { byDate, laundryDays };
}
