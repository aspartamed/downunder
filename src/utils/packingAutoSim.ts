import type { DayPlan, GarmentShape, LoadedTripData, PackingItem } from '../types';
import type { TempBandId, TempBandInfo } from './formatters';
import type { CharacterMood } from '../components/CharacterSvg';

export type ComfortTopPref = 'tee' | 'longsleeve' | 'dressy';
export type ComfortBottomPref = 'shorts' | 'pants' | 'waterproof_pants';
export type ComfortFootwearPref = 'shoes' | 'sandals';
export type ComfortHeadgearPref = 'none' | 'sunhat' | 'beanie';
export type AutoLaundryPolicy = 'planned_hotels' | 'every_available' | 'none';

export interface WeatherComfortRule {
  top: ComfortTopPref;
  bottom: ComfortBottomPref;
  outerwear: ('fleece' | 'rain_jacket' | 'puffer')[];
  thermals: boolean;
  footwear: ComfortFootwearPref;
  headgear: ComfortHeadgearPref;
}

export type ComfortProfile = Record<TempBandId, WeatherComfortRule>;

export interface AutoSimDayStep {
  dayIndex: number;
  day: DayPlan;
  locationName: string;
  bandId: TempBandId;
  bandLabel: string;
  bandIcon: string;
  daytimeItems: PackingItem[];
  sleepItems: PackingItem[];
  washToday: boolean;
  mood: CharacterMood;
  failed: boolean;
  failureReason?: string;
  missingSlotLabel?: string;
  notes: string[];
}

export interface LuggageTier {
  id: 'backpack' | 'carryon' | 'checked_med' | 'checked_lg' | 'oversized';
  label: string;
  icon: string;
  maxPoints: number;
  summary: string;
}

export interface AutoSimReport {
  passed: boolean;
  grade: 'S' | 'A' | 'B' | 'C' | 'F';
  gradeSummary: string;
  steps: AutoSimDayStep[];
  failedStep?: AutoSimDayStep;
  daysSurvived: number;
  totalDays: number;
  totalPacked: number;
  volumePoints: number;
  luggageTier: LuggageTier;
  unusedItems: PackingItem[];
  usedItems: { item: PackingItem; wears: number }[];
  washDaysUsed: number;
  maxDaysBetweenWashes: number;
  tightestCategories: string[];
  optimizationTips: string[];
}

export const DEFAULT_COMFORT_PROFILE: ComfortProfile = {
  warm: {
    top: 'tee',
    bottom: 'shorts',
    outerwear: [],
    thermals: false,
    footwear: 'sandals',
    headgear: 'sunhat'
  },
  cool: {
    top: 'longsleeve',
    bottom: 'pants',
    outerwear: ['fleece'],
    thermals: false,
    footwear: 'shoes',
    headgear: 'none'
  },
  cooler: {
    top: 'longsleeve',
    bottom: 'pants',
    outerwear: ['fleece', 'rain_jacket'],
    thermals: false,
    footwear: 'shoes',
    headgear: 'none'
  },
  cold: {
    top: 'longsleeve',
    bottom: 'pants',
    outerwear: ['puffer'],
    thermals: true,
    footwear: 'shoes',
    headgear: 'beanie'
  }
};

export const LUGGAGE_TIERS: LuggageTier[] = [
  {
    id: 'backpack',
    label: 'Personal Backpack',
    icon: '🎒',
    maxPoints: 55,
    summary: 'Ultralight one-bag mastery!'
  },
  {
    id: 'carryon',
    label: 'Carry-On Roller',
    icon: '🧳',
    maxPoints: 82,
    summary: 'No checked-bag fees — ideal for multi-flight trips.'
  },
  {
    id: 'checked_med',
    label: 'Medium Checked Bag',
    icon: '🧳',
    maxPoints: 112,
    summary: 'Comfortable room with a few backup layers.'
  },
  {
    id: 'checked_lg',
    label: 'Large Checked Suitcase',
    icon: '📦',
    maxPoints: 140,
    summary: 'Heavy suitcase — check for unused extras to trim.'
  },
  {
    id: 'oversized',
    label: 'Overstuffed Trunk',
    icon: '🐘',
    maxPoints: 999,
    summary: 'Way too much stuff! Trim unused clothes.'
  }
];

export function itemVolumePoints(item: PackingItem): number {
  switch (item.shape) {
    case 'underwear':
    case 'socks':
      return 1;
    case 'beanie':
    case 'sunhat':
    case 'swimsuit':
      return 1.5;
    case 'tee':
    case 'shorts':
    case 'thermal_top':
    case 'thermal_bottom':
      return 2;
    case 'longsleeve':
    case 'dressy':
    case 'sleep_pants':
      return 2.5;
    case 'pants':
    case 'waterproof_pants':
      return 3.5;
    case 'rain_jacket':
    case 'fleece':
    case 'sandals':
      return 4;
    case 'puffer':
    case 'shoes':
      return 6;
    default:
      return 2;
  }
}

export function classifyLuggageSize(volumePoints: number): LuggageTier {
  for (const tier of LUGGAGE_TIERS) {
    if (volumePoints <= tier.maxPoints) return tier;
  }
  return LUGGAGE_TIERS[LUGGAGE_TIERS.length - 1];
}

function isNoRewear(item: PackingItem): boolean {
  return Boolean(item.noRewear || item.category === 'underwear' || item.category === 'socks');
}

function effectiveMaxWears(item: PackingItem): number {
  return isNoRewear(item) ? 1 : Math.max(1, item.maxWears || 1);
}

/**
 * Deterministic auto-packing simulation driven by the player's comfort guidance.
 * Walks through every day of the trip, picks clean garments from the packed suitcase,
 * enforces strict underwear/sock no-rewear & maxWears limits, washes on hotel laundry days,
 * and fails immediately if the traveler runs out of a required clean garment.
 */
export function runPackingAutoSim(
  data: LoadedTripData,
  weatherByDate: Map<string, { band: TempBandInfo; maxC: number; minC: number }>,
  packedItems: PackingItem[],
  profile: ComfortProfile,
  laundryPolicy: AutoLaundryPolicy
): AutoSimReport {
  const wearsSinceWash = new Map<string, number>();
  const totalWears = new Map<string, number>();
  const steps: AutoSimDayStep[] = [];
  let washDaysUsed = 0;
  let failedStep: AutoSimDayStep | undefined;

  const isClean = (item: PackingItem, usedToday: Set<string>): boolean => {
    const used = wearsSinceWash.get(item.id) ?? 0;
    const maxW = effectiveMaxWears(item);
    if (isNoRewear(item) && usedToday.has(item.id)) return false;
    return used < maxW;
  };

  /**
   * Picks the best available clean item matching predicate.
   * Prefers items with remaining wears (rotates cleanly, or finishes partially worn multi-wear items first).
   */
  const pickItem = (
    predicate: (item: PackingItem) => boolean,
    usedToday: Set<string>,
    preferLeastTotalWears = true
  ): PackingItem | null => {
    const candidates = packedItems.filter((i) => predicate(i) && isClean(i, usedToday));
    if (candidates.length === 0) return null;
    candidates.sort((a, b) => {
      const aW = wearsSinceWash.get(a.id) ?? 0;
      const bW = wearsSinceWash.get(b.id) ?? 0;
      // For multi-wear items, prefer continuing to wear an already-started clean item before dirtying a fresh one
      if (!isNoRewear(a) && !isNoRewear(b) && aW !== bW) {
        if (aW > 0 && bW === 0) return -1;
        if (bW > 0 && aW === 0) return 1;
      }
      if (preferLeastTotalWears) {
        return (totalWears.get(a.id) ?? 0) - (totalWears.get(b.id) ?? 0);
      }
      return 0;
    });
    return candidates[0];
  };

  const recordWear = (item: PackingItem, usedToday: Set<string>): void => {
    if (usedToday.has(item.id)) return;
    wearsSinceWash.set(item.id, (wearsSinceWash.get(item.id) ?? 0) + 1);
    totalWears.set(item.id, (totalWears.get(item.id) ?? 0) + 1);
    usedToday.add(item.id);
  };

  for (let idx = 0; idx < data.days.length; idx++) {
    const day = data.days[idx];
    const loc = data.locationMap.get(day.locationId);
    const wb = weatherByDate.get(day.date);
    const bandId: TempBandId = wb?.band.id ?? 'cool';
    const bandLabel = wb?.band.label ?? 'Cool';
    const bandIcon = wb?.band.icon ?? '🌤️';
    const rule = profile[bandId];

    const usedToday = new Set<string>();
    const daytimeItems: PackingItem[] = [];
    const sleepItems: PackingItem[] = [];
    const notes: string[] = [];

    const reqText = (day.clothingRequirements ?? []).join(' ').toLowerCase();
    const needsWaterproof = /milford|waterproof|rain/.test(reqText);
    const needsSwim = /swim|reef|snorkel/.test(reqText);

    let failureReason: string | undefined;
    let missingSlotLabel: string | undefined;

    const fail = (slot: string, reason: string) => {
      if (!failureReason) {
        missingSlotLabel = slot;
        failureReason = reason;
      }
    };

    // 1. Underwear (strictly 1 fresh pair per day)
    const underwear = pickItem((i) => i.category === 'underwear', usedToday);
    if (underwear) {
      daytimeItems.push(underwear);
      recordWear(underwear, usedToday);
    } else {
      fail('Underwear', `Ran out of clean underwear on Day ${day.dayNumber} (${loc?.name ?? day.locationId})!`);
    }

    // 2. Top (follow player's weather guidance; fallback to alternate shirt only if preferred shape wasn't packed? No — honor guidance strictly so rules matter!)
    const topShapes: GarmentShape[] =
      rule.top === 'tee'
        ? ['tee']
        : rule.top === 'dressy'
          ? ['dressy', 'longsleeve']
          : ['longsleeve', 'dressy'];
    const top = pickItem((i) => topShapes.includes(i.shape), usedToday);
    if (top) {
      daytimeItems.push(top);
      recordWear(top, usedToday);
    } else {
      const label = rule.top === 'tee' ? 'T-Shirt' : rule.top === 'dressy' ? 'Dressy Shirt' : 'Long-Sleeve Shirt';
      fail(label, `No clean ${label} left for ${bandLabel} weather on Day ${day.dayNumber}!`);
    }

    // 3. Bottom (honor guidance; if tour requires waterproof pants and we have them, prefer them)
    let bottom: PackingItem | null = null;
    if (needsWaterproof && rule.bottom === 'waterproof_pants') {
      bottom = pickItem((i) => i.shape === 'waterproof_pants', usedToday);
    }
    if (!bottom) {
      const bottomShapes: GarmentShape[] =
        rule.bottom === 'shorts'
          ? ['shorts']
          : rule.bottom === 'waterproof_pants'
            ? ['waterproof_pants', 'pants']
            : ['pants', 'waterproof_pants'];
      bottom = pickItem((i) => bottomShapes.includes(i.shape), usedToday);
    }
    if (bottom) {
      daytimeItems.push(bottom);
      recordWear(bottom, usedToday);
    } else {
      const label = rule.bottom === 'shorts' ? 'Shorts' : 'Pants';
      fail(label, `No clean ${label} left for ${bandLabel} weather on Day ${day.dayNumber}!`);
    }

    // 4. Footwear (+ socks if required)
    const footShape: GarmentShape = rule.footwear === 'sandals' ? 'sandals' : 'shoes';
    let footwear = pickItem((i) => i.shape === footShape, usedToday);
    if (!footwear && rule.footwear === 'sandals') {
      // Fallback to shoes if no sandals packed
      footwear = pickItem((i) => i.shape === 'shoes', usedToday);
    }
    if (footwear) {
      daytimeItems.push(footwear);
      recordWear(footwear, usedToday);
      if (footwear.requiresSocks !== false && footwear.shape !== 'sandals') {
        const socks = pickItem((i) => i.category === 'socks', usedToday);
        if (socks) {
          daytimeItems.push(socks);
          recordWear(socks, usedToday);
        } else {
          fail('Socks', `Ran out of clean socks for your shoes on Day ${day.dayNumber}!`);
        }
      }
    } else {
      fail('Footwear', `No ${rule.footwear} packed for Day ${day.dayNumber}!`);
    }

    // 5. Outerwear from player's weather guidance
    for (const owShape of rule.outerwear) {
      const ow = pickItem((i) => i.shape === owShape, usedToday);
      if (ow) {
        daytimeItems.push(ow);
        recordWear(ow, usedToday);
      } else {
        const owName =
          owShape === 'puffer'
            ? 'Puffer Jacket'
            : owShape === 'rain_jacket'
              ? 'Rain Jacket'
              : 'Fleece Midlayer';
        fail(owName, `Your ${bandLabel} rule needs a ${owName}, but none was packed/clean on Day ${day.dayNumber}!`);
      }
    }

    // Ensure rain jacket on waterproof-required days if packed
    if (needsWaterproof && !daytimeItems.some((i) => i.shape === 'rain_jacket')) {
      const rain = pickItem((i) => i.shape === 'rain_jacket', usedToday);
      if (rain) {
        daytimeItems.push(rain);
        recordWear(rain, usedToday);
        notes.push('🌧️ Added Rain Jacket for wet excursion');
      }
    }

    // 6. Thermals from player's weather guidance
    if (rule.thermals) {
      const tTop = pickItem((i) => i.shape === 'thermal_top', usedToday);
      const tBot = pickItem((i) => i.shape === 'thermal_bottom', usedToday);
      if (tTop) {
        daytimeItems.push(tTop);
        recordWear(tTop, usedToday);
      } else {
        fail('Thermal Top', `Your ${bandLabel} rule calls for a Thermal Base Top on Day ${day.dayNumber}!`);
      }
      if (tBot) {
        daytimeItems.push(tBot);
        recordWear(tBot, usedToday);
      } else {
        fail('Thermal Leggings', `Your ${bandLabel} rule calls for Thermal Leggings on Day ${day.dayNumber}!`);
      }
    }

    // 7. Optional Headgear from guidance (warn note if missing, don't hard fail unless desired — let's keep headgear helpful)
    if (rule.headgear !== 'none') {
      const hat = pickItem((i) => i.shape === rule.headgear, usedToday);
      if (hat) {
        daytimeItems.push(hat);
        recordWear(hat, usedToday);
      } else {
        notes.push(`Missing optional ${rule.headgear === 'beanie' ? 'Beanie' : 'Sun Hat'}`);
      }
    }

    // 8. Swimwear on reef/swim days if packed
    if (needsSwim) {
      const swim = pickItem((i) => i.shape === 'swimsuit', usedToday);
      if (swim) {
        recordWear(swim, usedToday);
        notes.push('🏊 Packed Swim Trunks used for Reef');
      }
    }

    // 9. Sleepwear (all nights except final return day)
    const isFinalDay = day.date === data.meta.endDate;
    if (!isFinalDay && !failureReason) {
      const sleepPants = pickItem((i) => i.shape === 'sleep_pants', usedToday);
      if (sleepPants) {
        sleepItems.push(sleepPants);
        recordWear(sleepPants, usedToday);
      } else {
        fail('Sleep Pants', `Ran out of clean Sleep Pants on Night ${day.dayNumber}!`);
      }

      // Prefer a tee with maxWears >= 2 (sleep tee), else any clean tee
      const sleepTee =
        pickItem((i) => i.shape === 'tee' && i.maxWears >= 2, usedToday) ??
        pickItem((i) => i.shape === 'tee', usedToday);
      if (sleepTee) {
        sleepItems.push(sleepTee);
        recordWear(sleepTee, usedToday);
      } else {
        fail('Sleep Tee', `Ran out of clean T-Shirts to sleep in on Night ${day.dayNumber}!`);
      }
    }

    // 10. Decide if we wash laundry tonight
    let washToday = false;
    if (!failureReason && !isFinalDay && laundryPolicy !== 'none') {
      const assess = data.laundryByDate.get(day.date);
      const canWashHere = loc && loc.laundry.status !== 'none';
      if (laundryPolicy === 'planned_hotels' && assess?.isLaundryDay) {
        washToday = true;
      } else if (laundryPolicy === 'every_available' && canWashHere) {
        // Smart auto-wash: wash when underwear or socks are <= 2 clean left, or every 5+ days
        const cleanUnderwear = packedItems.filter(
          (i) => i.category === 'underwear' && (wearsSinceWash.get(i.id) ?? 0) < 1
        ).length;
        const cleanSocks = packedItems.filter(
          (i) => i.category === 'socks' && (wearsSinceWash.get(i.id) ?? 0) < 1
        ).length;
        if (cleanUnderwear <= 2 || cleanSocks <= 2 || assess?.isLaundryDay) {
          washToday = true;
        }
      }
    }

    if (washToday) {
      washDaysUsed++;
      wearsSinceWash.clear();
      notes.push(`🧺 Washed all clothes at ${loc?.name ?? 'hotel'}`);
    }

    const mood: CharacterMood = failureReason
      ? bandId === 'cold' || bandId === 'cooler'
        ? 'cold'
        : 'frown'
      : 'happy';

    const step: AutoSimDayStep = {
      dayIndex: idx,
      day,
      locationName: loc?.name ?? day.locationId,
      bandId,
      bandLabel,
      bandIcon,
      daytimeItems,
      sleepItems,
      washToday,
      mood,
      failed: Boolean(failureReason),
      failureReason,
      missingSlotLabel,
      notes
    };
    steps.push(step);

    if (failureReason) {
      failedStep = step;
      break;
    }
  }

  const passed = !failedStep;
  const volumePoints = Math.round(
    packedItems.reduce((sum, item) => sum + itemVolumePoints(item), 0) * 10
  ) / 10;
  const luggageTier = classifyLuggageSize(volumePoints);

  const unusedItems = packedItems.filter((i) => (totalWears.get(i.id) ?? 0) === 0);
  const usedItems = packedItems
    .filter((i) => (totalWears.get(i.id) ?? 0) > 0)
    .map((item) => ({ item, wears: totalWears.get(item.id) ?? 0 }))
    .sort((a, b) => b.wears - a.wears);

  // Compute longest stretch between washes
  let maxDaysBetweenWashes = 0;
  let currentStreak = 0;
  steps.forEach((s) => {
    currentStreak++;
    if (currentStreak > maxDaysBetweenWashes) maxDaysBetweenWashes = currentStreak;
    if (s.washToday) currentStreak = 0;
  });

  // Generate smart optimization tips
  const optimizationTips: string[] = [];
  if (!passed && failedStep?.failureReason) {
    optimizationTips.push(`❌ Fix failure first: ${failedStep.failureReason}`);
  }
  if (unusedItems.length > 0) {
    const wastedVol = Math.round(unusedItems.reduce((s, i) => s + itemVolumePoints(i), 0) * 10) / 10;
    optimizationTips.push(
      `✂️ Trim ${unusedItems.length} unused ${unusedItems.length === 1 ? 'item' : 'items'} (saves ${wastedVol} vol pts).`
    );
  }

  // Check duplicate heavy outerwear (e.g. 2 fleeces, 2 puffers, 2 rain jackets)
  const checkHeavyDup = (shape: GarmentShape, label: string) => {
    const list = packedItems.filter((i) => i.shape === shape);
    if (list.length > 1) {
      const maxSingleStretch = list[0]?.maxWears ?? 6;
      if (maxDaysBetweenWashes <= maxSingleStretch) {
        optimizationTips.push(
          `🧥 You packed ${list.length} ${label}s — since ${label} lasts ${maxSingleStretch}x wears and your longest stretch between washes is ${maxDaysBetweenWashes} days, 1 is optimal!`
        );
      }
    }
  };
  checkHeavyDup('fleece', 'Fleece');
  checkHeavyDup('puffer', 'Puffer Jacket');
  checkHeavyDup('rain_jacket', 'Rain Jacket');

  // Check surplus underwear/socks beyond maxDaysBetweenWashes + 1 buffer
  const undCount = packedItems.filter((i) => i.category === 'underwear').length;
  const sockCount = packedItems.filter((i) => i.category === 'socks').length;
  if (passed && undCount > maxDaysBetweenWashes + 2) {
    optimizationTips.push(
      `🩲 Longest stretch between washes is ${maxDaysBetweenWashes} days — ${maxDaysBetweenWashes + 1} underwear is plenty (you packed ${undCount}).`
    );
  }
  if (passed && sockCount > maxDaysBetweenWashes + 2) {
    optimizationTips.push(
      `🧦 Longest stretch between washes is ${maxDaysBetweenWashes} days — ${maxDaysBetweenWashes + 1} socks is plenty (you packed ${sockCount}).`
    );
  }

  // Check missing optional headgear mentioned in comfort notes
  const missingSunhatDays = steps.filter((s) => s.notes.some((n) => n.includes('Sun Hat'))).length;
  const missingBeanieDays = steps.filter((s) => s.notes.some((n) => n.includes('Beanie'))).length;
  if (missingSunhatDays > 0) {
    optimizationTips.push(
      `👒 Your Warm rule calls for a Sun Hat, but none was packed (${missingSunhatDays} warm ${missingSunhatDays === 1 ? 'day' : 'days'} without one — only 1.5 vol pts).`
    );
  }
  if (missingBeanieDays > 0) {
    optimizationTips.push(
      `🧶 Your Cold rule calls for a Beanie, but none was packed (${missingBeanieDays} cold ${missingBeanieDays === 1 ? 'day' : 'days'} without one — only 1.5 vol pts).`
    );
  }

  if (passed && optimizationTips.length === 0) {
    optimizationTips.push('✨ Optimal loadout! Every packed item was used with no bulky duplicates.');
  }

  // Determine tightest categories (most worn relative to packed count)
  const tightestCategories: string[] = [];
  if (undCount <= 7) tightestCategories.push(`Underwear (${undCount} packed)`);
  if (sockCount <= 7) tightestCategories.push(`Socks (${sockCount} packed)`);

  let grade: AutoSimReport['grade'] = 'F';
  let gradeSummary = failedStep?.failureReason ?? 'Simulation failed.';
  if (passed) {
    if (luggageTier.id === 'backpack' || (luggageTier.id === 'carryon' && unusedItems.length <= 2)) {
      grade = 'S';
      gradeSummary = 'Master Packer! Survived all 24 days in a compact bag with almost zero waste.';
    } else if (
      (luggageTier.id === 'carryon' || luggageTier.id === 'checked_med') &&
      unusedItems.length <= 5
    ) {
      grade = 'A';
      gradeSummary = 'Great packing job! Smart suitcase size and minimal unused gear.';
    } else if (unusedItems.length <= 10 && luggageTier.id !== 'oversized') {
      grade = 'B';
      gradeSummary = 'You made it! A few extra items stayed untouched in your suitcase.';
    } else {
      grade = 'C';
      gradeSummary = 'Survived the trip, but your bag is carrying too many unused extras.';
    }
  }

  return {
    passed,
    grade,
    gradeSummary,
    steps,
    failedStep,
    daysSurvived: passed ? data.days.length : Math.max(0, steps.length - 1),
    totalDays: data.days.length,
    totalPacked: packedItems.length,
    volumePoints,
    luggageTier,
    unusedItems,
    usedItems,
    washDaysUsed,
    maxDaysBetweenWashes,
    tightestCategories,
    optimizationTips
  };
}

const CHECKLIST_CATEGORIES: { id: PackingItem['category']; label: string }[] = [
  { id: 'tops', label: 'Tops' },
  { id: 'bottoms', label: 'Bottoms' },
  { id: 'outerwear', label: 'Outerwear' },
  { id: 'thermals', label: 'Thermals' },
  { id: 'underwear', label: 'Underwear' },
  { id: 'socks', label: 'Socks' },
  { id: 'sleepwear', label: 'Sleepwear' },
  { id: 'swim_active', label: 'Swim & Active' },
  { id: 'footwear_gear', label: 'Shoes & Gear' }
];

export interface ChecklistLineEntry {
  key: string;
  label: string;
  count: number;
  usedCount: number;
  unusedCount: number;
  totalWears: number;
}

function genericGarmentName(shape: GarmentShape, count: number): string {
  const plural = count !== 1;
  switch (shape) {
    case 'tee':
      return plural ? 'Short-Sleeve T-Shirts' : 'Short-Sleeve T-Shirt';
    case 'longsleeve':
      return plural ? 'Long-Sleeve Shirts' : 'Long-Sleeve Shirt';
    case 'dressy':
      return plural ? 'Dressy Shirts' : 'Dressy Shirt';
    case 'pants':
      return 'Pants';
    case 'waterproof_pants':
      return 'Waterproof Pants';
    case 'shorts':
      return 'Shorts';
    case 'sleep_pants':
      return 'Sleep Pants';
    case 'swimsuit':
      return 'Swim Trunks';
    case 'puffer':
      return plural ? 'Puffer Jackets' : 'Puffer Jacket';
    case 'rain_jacket':
      return plural ? 'Rain Jackets' : 'Rain Jacket';
    case 'fleece':
      return plural ? 'Fleece Midlayers' : 'Fleece Midlayer';
    case 'thermal_top':
      return plural ? 'Thermal Base Tops' : 'Thermal Base Top';
    case 'thermal_bottom':
      return 'Thermal Leggings';
    case 'underwear':
      return 'Underwear';
    case 'socks':
      return plural ? 'Pairs of Socks' : 'Pair of Socks';
    case 'shoes':
      return plural ? 'Pairs of Walking Shoes' : 'Pair of Walking Shoes';
    case 'sandals':
      return plural ? 'Pairs of Sandals' : 'Pair of Sandals';
    case 'beanie':
      return plural ? 'Beanies & Gloves' : 'Beanie & Gloves';
    case 'sunhat':
      return plural ? 'Sun Hats' : 'Sun Hat';
  }
}

export function groupChecklistItems(report: AutoSimReport): {
  categoryLabel: string;
  totalItems: number;
  entries: ChecklistLineEntry[];
}[] {
  const wearMap = new Map<string, number>();
  report.usedItems.forEach((u) => wearMap.set(u.item.id, u.wears));
  const allPacked: PackingItem[] = [
    ...report.usedItems.map((u) => u.item),
    ...report.unusedItems
  ];

  return CHECKLIST_CATEGORIES.map((cat) => {
    const catItems = allPacked.filter((i) => i.category === cat.id);
    const byShape = new Map<GarmentShape, PackingItem[]>();
    catItems.forEach((item) => {
      const arr = byShape.get(item.shape) ?? [];
      arr.push(item);
      byShape.set(item.shape, arr);
    });

    const entries: ChecklistLineEntry[] = [...byShape.entries()]
      .map(([shape, list]) => {
        let totalWears = 0;
        let usedCount = 0;
        list.forEach((i) => {
          const w = wearMap.get(i.id) ?? 0;
          totalWears += w;
          if (w > 0) usedCount++;
        });
        return {
          key: `${cat.id}:${shape}`,
          label: genericGarmentName(shape, list.length),
          count: list.length,
          usedCount,
          unusedCount: list.length - usedCount,
          totalWears
        };
      })
      .sort((a, b) => b.totalWears - a.totalWears || a.label.localeCompare(b.label));

    return {
      categoryLabel: cat.label,
      totalItems: catItems.length,
      entries
    };
  }).filter((g) => g.entries.length > 0);
}

export function formatAutoSimChecklistText(report: AutoSimReport): string {
  const lines: string[] = [
    `NZ & Australia 2027 Packing Checklist`,
    `Grade: ${report.grade} | Bag: ${report.luggageTier.label} (${report.totalPacked} items)`,
    `Laundry Washes: ${report.washDaysUsed} (max ${report.maxDaysBetweenWashes} days between washes)`,
    ''
  ];

  const groups = groupChecklistItems(report);
  for (const g of groups) {
    lines.push(`=== ${g.categoryLabel.toUpperCase()} ===`);
    for (const e of g.entries) {
      const note =
        e.usedCount === 0
          ? ' [unused]'
          : e.unusedCount > 0
            ? ` (${e.usedCount} used, ${e.unusedCount} extra)`
            : '';
      lines.push(`[ ] ${e.count} ${e.label}${note}`);
    }
    lines.push('');
  }

  const washDays = report.steps.filter((s) => s.washToday);
  if (washDays.length > 0) {
    lines.push('=== LAUNDRY SCHEDULE ===');
    for (const s of washDays) {
      lines.push(`- Day ${s.day.dayNumber} (${s.day.date}) · ${s.locationName}`);
    }
  }

  return lines.join('\n');
}
