import type {
  DayOutfitPlan,
  DayPlan,
  GarmentShape,
  LoadedTripData,
  PackingCategory,
  PackingItem,
  PackingState,
  UserSettings
} from '../types';
import { fetchLocationWeather } from '../services/weatherService';
import {
  classifyTempBand,
  escapeHtml,
  formatDateShort,
  formatDayOfWeek,
  formatTemp,
  laundryAvailabilityLabel,
  TEMP_BANDS,
  type TempBandId,
  type TempBandInfo
} from '../utils/formatters';
import { renderCharacterDoll, renderGarmentIcon } from './CharacterSvg';

const STORAGE_KEY = 'downunder_packing_state_v3';

interface StarterPackingFile {
  items: PackingItem[];
  changeDayHints?: Record<string, string>;
}

interface SimulatedWearBadge {
  itemId: string;
  itemName: string;
  wearNumber: number;
  maxWears: number;
  noRewear: boolean;
  status: 'clean' | 'rewear' | 'dirty';
}

interface DaySimulationResult {
  date: string;
  daytime: SimulatedWearBadge[];
  change: SimulatedWearBadge[];
  sleep: SimulatedWearBadge[];
  washToday: boolean;
  dirtyCount: number;
  wearsBeforeDay: Map<string, number>;
}

type BodyZoneTab = 'all' | 'top' | 'legs' | 'base' | 'gear';

const BODY_ZONE_TABS: { id: BodyZoneTab; label: string; icon: string }[] = [
  { id: 'all', label: 'All', icon: '' },
  { id: 'top', label: 'Top', icon: '👕' },
  { id: 'legs', label: 'Legs', icon: '👖' },
  { id: 'base', label: 'Base', icon: '🩲' },
  { id: 'gear', label: 'Gear', icon: '🥾' }
];

const ADD_CATEGORIES: { id: PackingCategory; label: string; icon: string }[] = [
  { id: 'tops', label: 'Tops', icon: '👕' },
  { id: 'bottoms', label: 'Bottoms', icon: '👖' },
  { id: 'outerwear', label: 'Outerwear', icon: '🧥' },
  { id: 'thermals', label: 'Thermals', icon: '❄️' },
  { id: 'underwear', label: 'Underwear', icon: '🩲' },
  { id: 'socks', label: 'Socks', icon: '🧦' },
  { id: 'sleepwear', label: 'Sleep Pants', icon: '🌙' },
  { id: 'swim_active', label: 'Swim', icon: '🩳' },
  { id: 'footwear_gear', label: 'Shoes & Gear', icon: '🥾' }
];

function itemBodyZone(item: PackingItem): BodyZoneTab {
  switch (item.shape) {
    case 'tee':
    case 'longsleeve':
    case 'dressy':
    case 'fleece':
    case 'puffer':
    case 'rain_jacket':
    case 'thermal_top':
      return 'top';
    case 'pants':
    case 'waterproof_pants':
    case 'shorts':
    case 'swimsuit':
    case 'sleep_pants':
    case 'thermal_bottom':
      return 'legs';
    case 'underwear':
    case 'socks':
      return 'base';
    default:
      return 'gear';
  }
}

/**
 * Defines which garment shapes are mutually exclusive on the body.
 * Equipping an item in a group automatically swaps out any existing item in that same group
 * (e.g., you can't wear Shorts and Pants at the same time!).
 */
function exclusiveSlotGroup(shape: GarmentShape): string | null {
  switch (shape) {
    case 'tee':
    case 'longsleeve':
    case 'dressy':
      return 'main_top';
    case 'pants':
    case 'waterproof_pants':
    case 'shorts':
    case 'swimsuit':
    case 'sleep_pants':
      return 'main_bottom';
    case 'underwear':
      return 'underwear';
    case 'socks':
      return 'socks';
    case 'shoes':
    case 'sandals':
      return 'footwear';
    case 'beanie':
    case 'sunhat':
      return 'headgear';
    case 'thermal_top':
      return 'thermal_top';
    case 'thermal_bottom':
      return 'thermal_bottom';
    case 'puffer':
    case 'rain_jacket':
    case 'fleece':
      return shape; // Can layer Fleece under Puffer or Rain Jacket!
  }
}

function stackGroupMeta(item: PackingItem): { key: string; title: string } {
  switch (item.shape) {
    case 'tee': return { key: 'tee', title: 'T-Shirts' };
    case 'longsleeve': return { key: 'longsleeve', title: 'Long-Sleeves' };
    case 'dressy': return { key: 'dressy', title: 'Dressy Shirt' };
    case 'pants': return { key: 'pants', title: 'Khaki / Pants' };
    case 'waterproof_pants': return { key: 'waterproof_pants', title: 'Waterproof Pants' };
    case 'shorts': return { key: 'shorts', title: 'Shorts' };
    case 'sleep_pants': return { key: 'sleep_pants', title: 'Sleep Pants' };
    case 'swimsuit': return { key: 'swimsuit', title: 'Swim Trunks' };
    case 'puffer': return { key: 'puffer', title: 'Down Puffer' };
    case 'rain_jacket': return { key: 'rain_jacket', title: 'Rain Jacket' };
    case 'fleece': return { key: 'fleece', title: 'Fleece' };
    case 'thermal_top': return { key: 'thermal_top', title: 'Thermal Top' };
    case 'thermal_bottom': return { key: 'thermal_bottom', title: 'Thermal Leggings' };
    case 'underwear': return { key: 'underwear', title: 'Underwear' };
    case 'socks': return { key: 'socks', title: 'Socks' };
    case 'shoes': return { key: 'shoes', title: 'Shoes' };
    case 'sandals': return { key: 'sandals', title: 'Sandals' };
    case 'beanie': return { key: 'beanie', title: 'Beanie & Gloves' };
    case 'sunhat': return { key: 'sunhat', title: 'Sun Hat' };
  }
}

function defaultShapeForCategory(cat: PackingCategory): GarmentShape {
  switch (cat) {
    case 'tops': return 'tee';
    case 'bottoms': return 'pants';
    case 'outerwear': return 'puffer';
    case 'thermals': return 'thermal_top';
    case 'underwear': return 'underwear';
    case 'socks': return 'socks';
    case 'sleepwear': return 'sleep_pants';
    case 'swim_active': return 'swimsuit';
    case 'footwear_gear': return 'shoes';
  }
}

export class PackingSimulatorView {
  private container: HTMLElement;
  private data: LoadedTripData;
  private settings: UserSettings;

  private starterItems: PackingItem[] = [];
  private changeDayHints: Record<string, string> = {};
  private state: PackingState = { items: [], days: {} };
  private weatherByDate = new Map<string, { maxC: number; minC: number; band: TempBandInfo }>();

  private stage: 'pack' | 'wizard' | 'log' = 'wizard';
  private wizardDayIndex = 0;
  private activeTargetSlot: 'daytime' | 'change' | 'sleep' = 'daytime';
  private enabledChangeDays = new Set<string>();
  private zoneFilter: BodyZoneTab = 'all';
  private selectedVariantByStack = new Map<string, string>();
  private logTab: 'days' | 'items' = 'days';
  private toastMessage: string | null = null;
  private initialized = false;
  private onExitToTrip?: () => void;

  constructor(
    container: HTMLElement,
    data: LoadedTripData,
    settings: UserSettings,
    onExitToTrip?: () => void
  ) {
    this.container = container;
    this.data = data;
    this.settings = settings;
    this.onExitToTrip = onExitToTrip;
  }

  public updateSettings(settings: UserSettings): void {
    this.settings = settings;
    if (this.initialized) this.render();
  }

  public async init(): Promise<void> {
    if (this.initialized) {
      this.render();
      return;
    }

    try {
      const res = await fetch('./data/packing.json', { cache: 'no-cache' });
      if (res.ok) {
        const json = (await res.json()) as StarterPackingFile;
        this.starterItems = (json.items ?? []).map((i) => {
          const noRewear = Boolean(i.noRewear || i.category === 'underwear' || i.category === 'socks');
          return {
            ...i,
            packed: i.packed !== false,
            noRewear,
            maxWears: noRewear ? 1 : i.maxWears
          };
        });
        this.changeDayHints = json.changeDayHints ?? {};
      }
    } catch {
      // ignore
    }

    const saved = this.loadSavedState();
    if (saved && saved.items.length > 0) {
      this.state = saved;
    } else {
      this.state = this.buildDefaultState();
    }

    this.initialized = true;
    await this.loadWeatherBands();

    const anyDressed = Object.values(this.state.days).some(
      (d) => d.daytime.length > 0 || d.sleep.length > 0
    );
    if (!anyDressed) {
      this.autoDressAllDays();
    }

    this.render();
  }

  private loadSavedState(): PackingState | null {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      return JSON.parse(raw) as PackingState;
    } catch {
      return null;
    }
  }

  private saveState(): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
    } catch {
      // ignore
    }
  }

  private buildDefaultState(): PackingState {
    const days: Record<string, DayOutfitPlan> = {};
    this.data.days.forEach((d) => {
      const laundry = this.data.laundryByDate.get(d.date);
      days[d.date] = {
        daytime: [],
        change: [],
        sleep: [],
        washToday: Boolean(laundry?.isLaundryDay),
        changeReason: this.changeDayHints[d.date]
      };
    });
    return {
      items: this.starterItems.map((i) => ({ ...i })),
      days
    };
  }

  private async loadWeatherBands(): Promise<void> {
    const datesByLoc = new Map<string, string[]>();
    this.data.days.forEach((d) => {
      const arr = datesByLoc.get(d.locationId) ?? [];
      arr.push(d.date);
      datesByLoc.set(d.locationId, arr);
    });

    await Promise.all(
      [...datesByLoc.entries()].map(async ([locId, dates]) => {
        const loc = this.data.locationMap.get(locId);
        if (!loc) return;
        const { typicalByDate, forecastByDate } = await fetchLocationWeather(
          loc.id,
          loc.coords,
          dates
        );
        dates.forEach((date) => {
          const w = forecastByDate.get(date) || typicalByDate.get(date);
          if (!w) return;
          this.weatherByDate.set(date, {
            maxC: w.tempMaxC,
            minC: w.tempMinC,
            band: classifyTempBand(w.tempMaxC)
          });
        });
      })
    );
  }

  private packedItems(): PackingItem[] {
    return this.state.items.filter((i) => i.packed !== false);
  }

  private isNoRewear(item: PackingItem): boolean {
    return Boolean(item.noRewear || item.category === 'underwear' || item.category === 'socks');
  }

  private showToast(msg: string): void {
    this.toastMessage = msg;
    this.render();
    setTimeout(() => {
      if (this.toastMessage === msg) {
        this.toastMessage = null;
        this.render();
      }
    }, 3200);
  }

  private evaluateOutfitHealth(
    day: DayPlan,
    wornItems: PackingItem[],
    mode: 'daytime' | 'change' | 'sleep',
    weatherBandId?: TempBandId
  ): {
    warmthScore: number;
    targetWarmth: number;
    warnings: string[];
    slots: { label: string; ok: boolean; required: boolean }[];
  } {
    const warnings: string[] = [];
    const hasUnderwear = wornItems.some((i) => i.category === 'underwear');
    const hasTop = wornItems.some((i) => i.category === 'tops' || i.shape === 'thermal_top');
    const hasBottom = wornItems.some(
      (i) => i.category === 'bottoms' || i.category === 'sleepwear' || i.category === 'swim_active'
    );
    const shoes = wornItems.find((i) => i.shape === 'shoes' || i.shape === 'sandals');
    const hasSocks = wornItems.some((i) => i.category === 'socks');
    const needsSocks = Boolean(shoes?.requiresSocks);
    const warmthScore = wornItems.reduce((sum, i) => sum + (i.warmth ?? 0), 0);

    if (mode === 'sleep') {
      const hasSleepBottom = wornItems.some((i) => i.category === 'sleepwear' || i.shape === 'shorts');
      const hasSleepTop = wornItems.some((i) => i.shape === 'tee' || i.shape === 'thermal_top' || i.shape === 'longsleeve');
      if (!hasSleepTop) warnings.push('👕 Pick a T-shirt to sleep in.');
      if (!hasSleepBottom) warnings.push('🌙 Pick Sleep Pants to sleep in.');
      return {
        warmthScore,
        targetWarmth: 3,
        warnings,
        slots: [
          { label: 'Sleep Tee', ok: hasSleepTop, required: true },
          { label: 'Sleep Pants', ok: hasSleepBottom, required: true },
          { label: 'Day Underwear', ok: true, required: false }
        ]
      };
    }

    if (!hasUnderwear) warnings.push('🩲 Missing Underwear.');
    if (!hasTop) warnings.push('👕 Missing Shirt.');
    if (!hasBottom) warnings.push('👖 Missing Pants / Shorts.');
    if (!shoes) warnings.push('🥾 Missing Shoes.');
    if (needsSocks && !hasSocks) warnings.push(`🧦 ${shoes?.name || 'Shoes'} require Socks!`);

    let targetWarmth = 4;
    if (weatherBandId === 'warm') targetWarmth = 2;
    else if (weatherBandId === 'cool') targetWarmth = 4;
    else if (weatherBandId === 'cooler') targetWarmth = 6;
    else if (weatherBandId === 'cold') targetWarmth = 9;

    if (weatherBandId === 'cold' && warmthScore < 8) {
      warnings.push('🥶 Too cold! Add Puffer, Fleece, or Thermals.');
    } else if (weatherBandId === 'cooler' && warmthScore < 5) {
      warnings.push('🌬️ Chilly! Add Long-Sleeve or Jacket.');
    } else if (weatherBandId === 'warm' && warmthScore >= 6) {
      warnings.push('🥵 Too warm for Puffer/Thermals!');
    }

    if (mode === 'daytime') {
      const gearText = (day.clothingRequirements ?? []).join(' ').toLowerCase();
      const hasRainJacket = wornItems.some((i) => i.waterproof && i.category === 'outerwear');
      const hasSwim = wornItems.some((i) => i.category === 'swim_active');
      if (gearText.includes('waterproof') && !hasRainJacket) {
        warnings.push('🌧️ Tour recommends Rain Jacket!');
      }
      if (gearText.includes('swim') && !hasSwim) {
        warnings.push('🏊 Swim day — equip Swim Trunks!');
      }
    }

    return {
      warmthScore,
      targetWarmth,
      warnings,
      slots: [
        { label: 'Und', ok: hasUnderwear, required: true },
        { label: 'Top', ok: hasTop, required: true },
        { label: 'Legs', ok: hasBottom, required: true },
        { label: 'Shoes', ok: Boolean(shoes), required: true },
        { label: 'Socks', ok: !needsSocks || hasSocks, required: needsSocks }
      ]
    };
  }

  private autoDressSingleDay(dayIdx: number, wearsBefore: Map<string, number>): void {
    const day = this.data.days[dayIdx];
    if (!day) return;

    const packed = this.packedItems();
    const wears = new Map(wearsBefore);

    const pickBest = (
      predicate: (i: PackingItem) => boolean,
      preferredHints: string[],
      excludeIds: Set<string> = new Set()
    ): PackingItem | null => {
      const candidates = packed.filter((i) => predicate(i) && !excludeIds.has(i.id));
      const valid = candidates.filter((item) => !(this.isNoRewear(item) && (wears.get(item.id) ?? 0) >= 1));
      if (valid.length === 0) return null;

      const scored = valid.map((item) => {
        const w = wears.get(item.id) ?? 0;
        const underLimit = w < item.maxWears ? 100 : 0;
        const hintMatch = preferredHints.includes(item.tempHint || 'any') ? 20 : 0;
        return { item, score: underLimit + hintMatch - w * 4 };
      });
      scored.sort((a, b) => b.score - a.score);
      return scored[0].item;
    };

    const recordWear = (id: string) => wears.set(id, (wears.get(id) ?? 0) + 1);

    const plan = this.state.days[day.date] ?? {
      daytime: [],
      change: [],
      sleep: [],
      washToday: Boolean(this.data.laundryByDate.get(day.date)?.isLaundryDay),
      changeReason: this.changeDayHints[day.date]
    };

    const wb = this.weatherByDate.get(day.date);
    const bandId = wb?.band.id ?? 'cool';
    const gearText = (day.clothingRequirements ?? []).join(' ').toLowerCase();
    const isSwimDay = gearText.includes('swim');
    const isRainDay = gearText.includes('waterproof') || gearText.includes('rain');
    const isColdDay = bandId === 'cold';
    const isCoolerDay = bandId === 'cooler';
    const isWarmDay = bandId === 'warm';

    const daytime: string[] = [];
    const change: string[] = [];
    const sleep: string[] = [];

    const und = pickBest((i) => i.category === 'underwear', ['any']);
    if (und) { daytime.push(und.id); recordWear(und.id); }

    if (isSwimDay) {
      const swim = pickBest((i) => i.category === 'swim_active', ['warm', 'any']);
      if (swim) { daytime.push(swim.id); recordWear(swim.id); }
      const tee = pickBest((i) => i.shape === 'tee', ['warm']);
      if (tee) { daytime.push(tee.id); recordWear(tee.id); }
      const sandal = packed.find((i) => i.shape === 'sandals') || packed.find((i) => i.shape === 'shoes');
      if (sandal) { daytime.push(sandal.id); recordWear(sandal.id); }
      const sunhat = packed.find((i) => i.shape === 'sunhat');
      if (sunhat) { daytime.push(sunhat.id); recordWear(sunhat.id); }
    } else {
      const top = isWarmDay
        ? pickBest((i) => i.shape === 'tee', ['warm'])
        : pickBest((i) => i.shape === 'longsleeve' || i.shape === 'tee', isColdDay ? ['cold', 'cool'] : ['cool', 'any']);
      if (top) { daytime.push(top.id); recordWear(top.id); }

      const bot = isWarmDay
        ? pickBest((i) => i.shape === 'shorts', ['warm'])
        : isRainDay
          ? pickBest((i) => i.shape === 'waterproof_pants' || i.shape === 'pants', ['cold', 'any'])
          : pickBest((i) => i.shape === 'pants', ['any']);
      if (bot) { daytime.push(bot.id); recordWear(bot.id); }

      if (isColdDay) {
        const thermTop = pickBest((i) => i.shape === 'thermal_top', ['cold']);
        if (thermTop) { daytime.push(thermTop.id); recordWear(thermTop.id); }
        const puffer = packed.find((i) => i.shape === 'puffer');
        if (puffer) { daytime.push(puffer.id); recordWear(puffer.id); }
        const beanie = packed.find((i) => i.shape === 'beanie');
        if (beanie) { daytime.push(beanie.id); recordWear(beanie.id); }
      } else if (isCoolerDay) {
        const fleece = packed.find((i) => i.shape === 'fleece');
        if (fleece) { daytime.push(fleece.id); recordWear(fleece.id); }
      }

      if (isRainDay) {
        const rain = packed.find((i) => i.shape === 'rain_jacket');
        if (rain && !daytime.includes(rain.id)) { daytime.push(rain.id); recordWear(rain.id); }
      }

      const shoes = packed.find((i) => i.shape === 'shoes');
      if (shoes) {
        daytime.push(shoes.id);
        recordWear(shoes.id);
        if (shoes.requiresSocks) {
          const sock = pickBest((i) => i.category === 'socks', isColdDay ? ['cold', 'any'] : ['any']);
          if (sock) { daytime.push(sock.id); recordWear(sock.id); }
        }
      }
    }

    if (plan.changeReason || isSwimDay) {
      const dressy =
        packed.find((i) => i.dressy && !daytime.includes(i.id) && (wears.get(i.id) ?? 0) < i.maxWears) ||
        pickBest((i) => i.category === 'tops', ['any', 'cool'], new Set(daytime));
      if (dressy) { change.push(dressy.id); recordWear(dressy.id); }

      const khakis = pickBest((i) => i.shape === 'pants', ['any'], new Set(daytime));
      if (khakis) { change.push(khakis.id); recordWear(khakis.id); }

      const shoes = packed.find((i) => i.shape === 'shoes');
      if (shoes) change.push(shoes.id);
    }

    if (day.date !== this.data.meta.endDate) {
      const sleepTee =
        pickBest((i) => i.shape === 'tee' && i.name.toLowerCase().includes('sleep'), ['any'], new Set(daytime)) ||
        pickBest((i) => i.shape === 'tee', ['any'], new Set(daytime));
      if (sleepTee) { sleep.push(sleepTee.id); recordWear(sleepTee.id); }

      const sleepPants = pickBest((i) => i.category === 'sleepwear', ['any']);
      if (sleepPants) { sleep.push(sleepPants.id); recordWear(sleepPants.id); }
    }

    plan.daytime = daytime;
    plan.change = change;
    plan.sleep = sleep;
    this.state.days[day.date] = plan;
  }

  private autoDressAllDays(): void {
    const wears = new Map<string, number>();
    this.data.days.forEach((day, idx) => {
      this.autoDressSingleDay(idx, wears);
      const plan = this.state.days[day.date];
      if (!plan) return;
      const seenToday = new Set<string>();
      [...plan.daytime, ...plan.change, ...plan.sleep].forEach((id) => {
        const item = this.state.items.find((i) => i.id === id);
        if (item?.category === 'footwear_gear' && seenToday.has(id)) return;
        seenToday.add(id);
        wears.set(id, (wears.get(id) ?? 0) + 1);
      });
      if (plan.washToday) wears.clear();
    });
    this.saveState();
  }

  private simulateTrip(): {
    dayResults: DaySimulationResult[];
    totalDirtyAlerts: number;
    totalWashDays: number;
    dressedDaysCount: number;
    usageCountByItem: Map<string, number>;
    bandCounts: Record<TempBandId, number>;
  } {
    const itemMap = new Map<string, PackingItem>();
    this.state.items.forEach((i) => itemMap.set(i.id, i));

    const wears = new Map<string, number>();
    const usageCountByItem = new Map<string, number>();
    const dayResults: DaySimulationResult[] = [];
    const bandCounts: Record<TempBandId, number> = { warm: 0, cool: 0, cooler: 0, cold: 0 };
    let totalDirtyAlerts = 0;
    let totalWashDays = 0;
    let dressedDaysCount = 0;

    this.data.days.forEach((day) => {
      const wb = this.weatherByDate.get(day.date);
      if (wb) bandCounts[wb.band.id] += 1;

      const plan = this.state.days[day.date] ?? {
        daytime: [],
        change: [],
        sleep: [],
        washToday: false
      };

      const wearsBeforeDay = new Map(wears);
      let dirtyCount = 0;
      const seenNonConsumableToday = new Set<string>();

      if (plan.daytime.length > 0 || plan.change.length > 0 || plan.sleep.length > 0) {
        dressedDaysCount++;
      }

      const evalSlot = (ids: string[]): SimulatedWearBadge[] => {
        const out: SimulatedWearBadge[] = [];
        ids.forEach((id) => {
          const item = itemMap.get(id);
          if (!item || item.packed === false) return;
          const noRewear = this.isNoRewear(item);
          const maxWears = noRewear ? 1 : item.maxWears;

          const reuseSameDay =
            (item.category === 'footwear_gear' || item.category === 'outerwear') &&
            seenNonConsumableToday.has(id);
          const nextWear = reuseSameDay ? wears.get(id) ?? 1 : (wears.get(id) ?? 0) + 1;
          if (!reuseSameDay) {
            wears.set(id, nextWear);
            usageCountByItem.set(id, (usageCountByItem.get(id) ?? 0) + 1);
            seenNonConsumableToday.add(id);
          }

          let status: SimulatedWearBadge['status'] = 'clean';
          if (nextWear > maxWears) {
            status = 'dirty';
            dirtyCount++;
            totalDirtyAlerts++;
          } else if (nextWear > 1) {
            status = 'rewear';
          }

          out.push({
            itemId: id,
            itemName: item.name,
            wearNumber: nextWear,
            maxWears,
            noRewear,
            status
          });
        });
        return out;
      };

      const daytime = evalSlot(plan.daytime);
      const change = evalSlot(plan.change);
      const sleep = evalSlot(plan.sleep);

      if (plan.washToday) {
        totalWashDays++;
        wears.clear();
      }

      dayResults.push({
        date: day.date,
        daytime,
        change,
        sleep,
        washToday: plan.washToday,
        dirtyCount,
        wearsBeforeDay
      });
    });

    return {
      dayResults,
      totalDirtyAlerts,
      totalWashDays,
      dressedDaysCount,
      usageCountByItem,
      bandCounts
    };
  }

  public render(): void {
    const sim = this.simulateTrip();
    const packed = this.packedItems();
    const unit = this.settings.tempUnit;

    const weatherSummaryPills = TEMP_BANDS.map(
      (b) =>
        `<span class="temp-band-pill band-${b.id}" title="${b.label} (${unit === 'F' ? b.rangeF : b.rangeC})">${b.icon} ${sim.bandCounts[b.id]}d</span>`
    ).join('');

    const toastHtml = this.toastMessage
      ? `<div class="pack-toast" role="alert">${escapeHtml(this.toastMessage)}</div>`
      : '';

    let bodyHtml = '';
    if (this.stage === 'pack') {
      bodyHtml = this.renderPackStage(sim.usageCountByItem);
    } else if (this.stage === 'wizard') {
      bodyHtml = this.renderWizardStage(sim);
    } else {
      bodyHtml = this.renderBottomLog(sim);
    }

    this.container.innerHTML = `
      <div class="packing-game-viewport stage-${this.stage}">
        <div class="landscape-mobile-hint">
          📱 Rotate to <strong>Landscape</strong> for the best full-screen Packing Game board!
        </div>

        <header class="game-hud-bar">
          <div class="game-hud-left">
            <button class="btn btn-step btn-xs" id="game-exit-btn" title="Back to Trip Map">← Trip</button>
            <div class="game-stage-tabs" role="tablist">
              <button class="game-tab-btn ${this.stage === 'pack' ? 'is-active' : ''}" id="stage-pack-btn">
                1. 🧳 Pack (${packed.length})
              </button>
              <button class="game-tab-btn ${this.stage === 'wizard' ? 'is-active' : ''}" id="stage-wizard-btn">
                2. 👕 Dress (D${this.wizardDayIndex + 1})
              </button>
              <button class="game-tab-btn ${this.stage === 'log' ? 'is-active' : ''}" id="stage-log-btn">
                3. 📋 History
              </button>
            </div>
          </div>

          <div class="game-hud-mid">
            ${weatherSummaryPills}
            <span class="meta-pill pill-laundry">🧺 ${sim.totalWashDays}</span>
            <span class="meta-pill ${sim.totalDirtyAlerts > 0 ? 'pill-danger' : 'pill-good'}">
              ${sim.totalDirtyAlerts > 0 ? `⚠️ ${sim.totalDirtyAlerts}` : '✓ 0 dirty'}
            </span>
          </div>

          <div class="game-hud-right">
            <button class="btn btn-secondary btn-xs" id="pack-autofill-all-btn" title="Auto-dress all 23 days">✨ Auto</button>
            <button class="btn btn-ghost btn-xs" id="pack-export-btn" title="Export JSON">Export</button>
            <button class="btn btn-ghost btn-xs" id="pack-reset-btn" title="Reset">Reset</button>
          </div>
        </header>

        ${toastHtml}

        <div class="game-stage-body">
          ${bodyHtml}
        </div>
      </div>
    `;

    this.bindEvents(sim);
  }

  /**
   * Groups similar items by garment shape into clean visual stacks with clickable color swatches!
   */
  private groupIntoStacks(items: PackingItem[]): { key: string; title: string; items: PackingItem[] }[] {
    const map = new Map<string, { key: string; title: string; items: PackingItem[] }>();
    items.forEach((item) => {
      const meta = stackGroupMeta(item);
      const existing = map.get(meta.key);
      if (existing) {
        existing.items.push(item);
      } else {
        map.set(meta.key, { key: meta.key, title: meta.title, items: [item] });
      }
    });
    return [...map.values()];
  }

  private renderPackStage(usageCountByItem: Map<string, number>): string {
    const closetItems = this.state.items.filter((i) => i.packed === false);
    const suitcaseItems = this.state.items.filter((i) => i.packed !== false);
    const filterFn = (i: PackingItem) => this.zoneFilter === 'all' || itemBodyZone(i) === this.zoneFilter;

    const renderStackTile = (
      stack: { key: string; title: string; items: PackingItem[] },
      inSuitcase: boolean
    ) => {
      const stackId = `${inSuitcase ? 's' : 'c'}:${stack.key}`;
      const selectedId = this.selectedVariantByStack.get(stackId);
      const activeItem = stack.items.find((i) => i.id === selectedId) ?? stack.items[0];
      const totalUses = usageCountByItem.get(activeItem.id) ?? 0;

      const swatchesHtml =
        stack.items.length > 1
          ? `<div class="swatch-row">
              ${stack.items
                .map(
                  (variant) =>
                    `<button
                      class="color-swatch-dot ${variant.id === activeItem.id ? 'is-selected' : ''}"
                      style="background: ${escapeHtml(variant.color)}"
                      data-pick-variant="${escapeHtml(stackId)}|${escapeHtml(variant.id)}"
                      title="${escapeHtml(variant.name)}"
                      aria-label="${escapeHtml(variant.name)}"
                    ></button>`
                )
                .join('')}
            </div>`
          : '';

      return `
        <div
          class="visual-cloth-tile ${inSuitcase ? 'is-packed' : ''}"
          draggable="true"
          data-drag-item="${escapeHtml(activeItem.id)}"
          title="${escapeHtml(activeItem.name)}"
        >
          <div class="tile-icon-wrap">
            ${renderGarmentIcon(activeItem)}
            <span class="tile-wear-badge mono-text">×${stack.items.length}</span>
          </div>
          <div class="tile-name">${escapeHtml(stack.items.length > 1 ? stack.title : activeItem.name)}</div>
          ${swatchesHtml}
          <div class="tile-meta tiny-text muted-text">${inSuitcase ? `Used ${totalUses}x` : 'Closet'}</div>
          <button class="btn btn-secondary btn-xs tile-move-btn" data-move-item="${escapeHtml(activeItem.id)}">
            ${inSuitcase ? '← Out' : 'Pack →'}
          </button>
        </div>
      `;
    };

    const closetStacks = this.groupIntoStacks(closetItems.filter(filterFn));
    const suitcaseStacks = this.groupIntoStacks(suitcaseItems.filter(filterFn));

    return `
      <div class="pack-cat-tabs compact">
        ${BODY_ZONE_TABS.map(
          (t) =>
            `<button class="filter-chip ${this.zoneFilter === t.id ? 'is-active' : ''}" data-zone-tab="${t.id}">${t.icon ? `${t.icon} ` : ''}${t.label}</button>`
        ).join('')}
      </div>

      <div class="pack-stage-grid side-by-side-always">
        <section class="drop-column closet-zone" data-drop-zone="closet">
          <div class="drop-col-head">
            <h2>🏠 Closet (${closetItems.length})</h2>
            <form id="add-suitcase-item-form" class="inline-add-form">
              <input type="text" name="name" placeholder="+ Add item..." required />
              <select name="category">
                ${ADD_CATEGORIES.map((c) => `<option value="${c.id}">${c.icon} ${c.label}</option>`).join('')}
              </select>
              <input type="color" name="color" value="#2B507A" title="Color" />
              <button type="submit" class="btn btn-primary btn-xs">+</button>
            </form>
          </div>
          <div class="visual-tile-grid">
            ${closetStacks.length > 0 ? closetStacks.map((s) => renderStackTile(s, false)).join('') : '<div class="drop-empty-hint">Drag items here to unpack.</div>'}
          </div>
        </section>

        <section class="drop-column suitcase-zone" data-drop-zone="suitcase">
          <div class="drop-col-head">
            <h2>🧳 Suitcase (${suitcaseItems.length})</h2>
            <button class="btn btn-primary btn-xs" id="go-to-wizard-btn">Dress →</button>
          </div>
          <div class="visual-tile-grid">
            ${suitcaseStacks.length > 0 ? suitcaseStacks.map((s) => renderStackTile(s, true)).join('') : '<div class="drop-empty-hint">Drop clothes here!</div>'}
          </div>
        </section>
      </div>
    `;
  }

  private renderWizardStage(sim: ReturnType<PackingSimulatorView['simulateTrip']>): string {
    const day = this.data.days[this.wizardDayIndex];
    const simDay = sim.dayResults[this.wizardDayIndex];
    const loc = this.data.locationMap.get(day.locationId);
    const plan = this.state.days[day.date] ?? {
      daytime: [],
      change: [],
      sleep: [],
      washToday: false
    };
    const wb = this.weatherByDate.get(day.date);
    const unit = this.settings.tempUnit;

    const hasSecondOutfit = Boolean(
      plan.changeReason || plan.change.length > 0 || this.enabledChangeDays.has(day.date)
    );
    if (this.activeTargetSlot === 'change' && !hasSecondOutfit) {
      this.activeTargetSlot = 'daytime';
    }

    const itemMap = new Map(this.state.items.map((i) => [i.id, i]));
    const activeIds = plan[this.activeTargetSlot] ?? [];
    const activeWornItems = activeIds
      .map((id) => itemMap.get(id))
      .filter((i): i is PackingItem => Boolean(i));

    const dayUnderwear = plan.daytime
      .map((id) => itemMap.get(id))
      .find((i) => i?.category === 'underwear');
    const dollItems = [...activeWornItems];
    if (
      (this.activeTargetSlot === 'sleep' || this.activeTargetSlot === 'change') &&
      dayUnderwear &&
      !dollItems.some((i) => i.category === 'underwear')
    ) {
      dollItems.push(dayUnderwear);
    }

    const health = this.evaluateOutfitHealth(day, dollItems, this.activeTargetSlot, wb?.band.id);

    const dayPillsHtml = this.data.days
      .map((d, idx) => {
        const sr = sim.dayResults[idx];
        const isDressed = sr.daytime.length > 0;
        return `
          <button
            class="wiz-day-pill ${idx === this.wizardDayIndex ? 'is-current' : ''} ${isDressed ? 'is-dressed' : ''} ${sr.dirtyCount > 0 ? 'has-dirty' : ''}"
            data-jump-day="${idx}"
            title="Day ${d.dayNumber}: ${escapeHtml(formatDateShort(d.date))}"
          >
            <span>${d.dayNumber}</span>
            ${sr.washToday ? '<span class="wiz-pill-wash">🧺</span>' : ''}
          </button>
        `;
      })
      .join('');

    const packedFiltered = this.packedItems().filter(
      (i) => this.zoneFilter === 'all' || itemBodyZone(i) === this.zoneFilter
    );
    const stacks = this.groupIntoStacks(packedFiltered);

    const stackCardsHtml = stacks
      .map((stack) => {
        const stackId = `w:${stack.key}`;
        const noRewear = this.isNoRewear(stack.items[0]);

        // Pick best default item in stack: currently equipped > user-selected swatch > first clean/available
        const equippedVariant = stack.items.find((i) => activeIds.includes(i.id));
        const userPicked = stack.items.find(
          (i) => i.id === this.selectedVariantByStack.get(stackId)
        );
        const firstClean = stack.items.find((i) => {
          const pw = simDay.wearsBeforeDay.get(i.id) ?? 0;
          return noRewear ? pw === 0 : pw < i.maxWears;
        });

        const activeItem = userPicked ?? equippedVariant ?? firstClean ?? stack.items[0];
        const maxWears = noRewear ? 1 : activeItem.maxWears;
        const priorWears = simDay.wearsBeforeDay.get(activeItem.id) ?? 0;
        const totalWears = sim.usageCountByItem.get(activeItem.id) ?? 0;
        const isLockedDirty = noRewear && priorWears >= 1;
        const isOverLimit = !noRewear && priorWears >= maxWears;
        const isEquippedNow = activeIds.includes(activeItem.id);

        const cleanCount = stack.items.filter((i) => {
          const pw = simDay.wearsBeforeDay.get(i.id) ?? 0;
          return this.isNoRewear(i) ? pw === 0 : pw < i.maxWears;
        }).length;

        const statusShort = isLockedDirty
          ? '🔒 Wash'
          : isOverLimit
            ? `⚠️ ${priorWears}/${maxWears}`
            : priorWears > 0
              ? `Wear ${priorWears}/${maxWears}`
              : 'Clean';

        const statusCls = isLockedDirty
          ? 'ward-locked'
          : isOverLimit
            ? 'ward-dirty'
            : priorWears > 0
              ? 'ward-rewear'
              : 'ward-clean';

        const swatchesHtml =
          stack.items.length > 1
            ? `<div class="swatch-row">
                ${stack.items
                  .map((v) => {
                    const vpw = simDay.wearsBeforeDay.get(v.id) ?? 0;
                    const vDirty = this.isNoRewear(v) ? vpw >= 1 : vpw >= v.maxWears;
                    const vOn = activeIds.includes(v.id);
                    return `<button
                      class="color-swatch-dot ${v.id === activeItem.id ? 'is-selected' : ''} ${vDirty ? 'is-dirty-dot' : ''} ${vOn ? 'is-on-dot' : ''}"
                      style="background: ${escapeHtml(v.color)}"
                      data-pick-variant="${escapeHtml(stackId)}|${escapeHtml(v.id)}"
                      title="${escapeHtml(v.name)}${vDirty ? ' (Needs wash)' : ''}"
                    ></button>`;
                  })
                  .join('')}
              </div>`
            : '';

        return `
          <div
            class="visual-wardrobe-tile ${statusCls} ${isEquippedNow ? 'is-worn-today' : ''}"
            draggable="${isLockedDirty ? 'false' : 'true'}"
            data-drag-item="${escapeHtml(activeItem.id)}"
            title="${escapeHtml(activeItem.name)} (${totalWears}x total)"
          >
            <div class="tile-icon-wrap">
              ${renderGarmentIcon(activeItem)}
              <span class="tile-total-pill mono-text" title="Clean available / total in stack">
                ${stack.items.length > 1 ? `${cleanCount}/${stack.items.length}` : `${totalWears}x`}
              </span>
            </div>
            <div class="tile-name">${escapeHtml(stack.items.length > 1 ? stack.title : activeItem.name)}</div>
            ${swatchesHtml}
            <div class="tile-status tiny-text">${statusShort}</div>
            ${
              !isLockedDirty
                ? `<button
                    class="btn ${isEquippedNow ? 'btn-ghost' : 'btn-secondary'} btn-xs tile-move-btn"
                    data-quick-toggle="${escapeHtml(day.date)}|${this.activeTargetSlot}|${escapeHtml(activeItem.id)}"
                  >${isEquippedNow ? '✓ On' : 'Wear'}</button>`
                : ''
            }
          </div>
        `;
      })
      .join('');

    const activeBadges = simDay[this.activeTargetSlot];
    const warmthPct = Math.min(100, Math.round((health.warmthScore / Math.max(1, health.targetWarmth)) * 100));
    const weatherBadge = wb
      ? `<span class="temp-band-pill band-${wb.band.id}">${wb.band.icon} ${wb.band.label} ${formatTemp(wb.maxC, unit)}/${formatTemp(wb.minC, unit)}</span>`
      : '';

    return `
      <div class="wiz-day-strip">
        <button class="btn btn-step btn-xs" id="wiz-prev-day" ${this.wizardDayIndex === 0 ? 'disabled' : ''}>←</button>
        <div class="wiz-day-pills">${dayPillsHtml}</div>
        <button class="btn btn-step btn-xs" id="wiz-next-day" ${this.wizardDayIndex >= this.data.days.length - 1 ? 'disabled' : ''}>→</button>
      </div>

      <div class="dressup-game-grid side-by-side-always">
        <!-- Left: Stacked Visual Suitcase Wardrobe (5 body-zone tabs) -->
        <aside class="wizard-wardrobe-col">
          <div class="pack-cat-tabs compact">
            ${BODY_ZONE_TABS.map(
              (t) =>
                `<button class="filter-chip ${this.zoneFilter === t.id ? 'is-active' : ''}" data-zone-tab="${t.id}">${t.icon ? `${t.icon} ` : ''}${t.label}</button>`
            ).join('')}
          </div>

          <div class="visual-tile-grid">
            ${stackCardsHtml}
          </div>
        </aside>

        <!-- Right: Compact Top Bar + BIG Visual Traveler + HUD -->
        <section class="character-stage-card ${simDay.washToday ? 'is-wash-day' : ''}">
          <div class="stage-compact-header">
            <div class="stage-day-title">
              <strong class="mono-text">${escapeHtml(formatDayOfWeek(day.date))} ${escapeHtml(formatDateShort(day.date))}</strong>
              <span>📍 ${escapeHtml(loc?.name ?? day.locationId)}</span>
              ${weatherBadge}
            </div>
            <div class="stage-mode-controls">
              <button class="slot-target-btn ${this.activeTargetSlot === 'daytime' ? 'is-active' : ''}" data-select-target="daytime">☀️ Day</button>
              <button class="slot-target-btn ${this.activeTargetSlot === 'sleep' ? 'is-active' : ''}" data-select-target="sleep">🌙 Sleep</button>
              ${
                hasSecondOutfit
                  ? `<button class="slot-target-btn ${this.activeTargetSlot === 'change' ? 'is-active' : ''}" data-select-target="change">🔄 2nd${plan.changeReason ? '★' : ''}</button>`
                  : `<button class="slot-target-btn slot-add-change-btn" id="enable-change-day-btn" data-enable-change="${escapeHtml(day.date)}">+ 2nd</button>`
              }
              <label class="wash-pill-toggle ${simDay.washToday ? 'is-checked' : ''}" title="${escapeHtml(loc ? `${laundryAvailabilityLabel(loc.laundry.status)}: ${loc.laundry.details}` : 'Wash clothes after today')}">
                <input type="checkbox" data-toggle-wash="${escapeHtml(day.date)}" ${simDay.washToday ? 'checked' : ''} />
                <span>🧺 Wash</span>
              </label>
            </div>
          </div>

          <div class="character-arena">
            <div class="doll-drop-stage" data-outfit-drop="${escapeHtml(day.date)}|${this.activeTargetSlot}">
              ${renderCharacterDoll(dollItems, this.activeTargetSlot, wb?.band.id)}
            </div>

            <div class="character-hud">
              <div class="slot-checklist">
                ${health.slots
                  .map(
                    (s) =>
                      `<span class="slot-check-pill ${s.ok ? 'is-ok' : s.required ? 'is-missing' : 'is-opt'}">
                        ${s.ok ? '✓' : '✗'} ${escapeHtml(s.label)}
                      </span>`
                  )
                  .join('')}
              </div>

              ${
                this.activeTargetSlot !== 'sleep'
                  ? `<div class="hud-block">
                      <div class="warmth-head">
                        <span class="cal-gear-heading">Warmth</span>
                        <span class="mono-text tiny-text">${health.warmthScore}/${health.targetWarmth}</span>
                      </div>
                      <div class="warmth-bar-track">
                        <div class="warmth-bar-fill ${health.warnings.some((w) => w.includes('cold') || w.includes('Chilly') || w.includes('warm')) ? 'is-warn' : 'is-good'}" style="width: ${warmthPct}%"></div>
                      </div>
                    </div>`
                  : `<div class="sleep-info-banner tiny-text">🌙 Keeps same daytime underwear.</div>`
              }

              ${
                health.warnings.length > 0
                  ? `<div class="hud-warnings">
                      ${health.warnings.map((w) => `<div class="hud-warning-item">${escapeHtml(w)}</div>`).join('')}
                    </div>`
                  : `<div class="hud-all-good">✓ Dressed right!</div>`
              }

              <div class="wear-chip-list">
                ${
                  activeBadges.length > 0
                    ? activeBadges
                        .map((b) => {
                          const cls =
                            b.status === 'dirty'
                              ? 'wear-dirty'
                              : b.status === 'rewear'
                                ? 'wear-rewear'
                                : 'wear-clean';
                          return `
                            <button
                              class="wear-chip ${cls}"
                              data-remove-wear="${escapeHtml(day.date)}|${this.activeTargetSlot}|${escapeHtml(b.itemId)}"
                              title="Tap to take off"
                            >
                              ${escapeHtml(b.itemName)} &times;
                            </button>
                          `;
                        })
                        .join('')
                    : '<span class="tiny-text muted-text">Drag clothes onto the guy!</span>'
                }
              </div>
            </div>
          </div>
        </section>
      </div>
    `;
  }

  private renderBottomLog(sim: ReturnType<PackingSimulatorView['simulateTrip']>): string {
    const packed = this.packedItems();

    const dayRowsHtml = this.data.days
      .map((day, idx) => {
        const sr = sim.dayResults[idx];
        const loc = this.data.locationMap.get(day.locationId);
        const wb = this.weatherByDate.get(day.date);

        const fmtBadges = (arr: SimulatedWearBadge[]) =>
          arr.length > 0
            ? arr
                .map(
                  (b) =>
                    `<span class="log-item-tag ${b.status === 'dirty' ? 'is-dirty' : ''}">${escapeHtml(b.itemName)}${b.wearNumber > 1 ? ` (${b.wearNumber}x)` : ''}</span>`
                )
                .join(' ')
            : '<span class="muted-text">—</span>';

        return `
          <tr class="log-row ${idx === this.wizardDayIndex ? 'is-active-row' : ''}" data-log-jump="${idx}">
            <td class="mono-text"><strong>D${day.dayNumber}</strong> ${escapeHtml(formatDateShort(day.date))}</td>
            <td>
              <strong>${escapeHtml(loc?.name ?? day.locationId)}</strong>
              ${wb ? `<span class="temp-band-pill band-${wb.band.id}">${wb.band.icon} ${wb.band.label}</span>` : ''}
            </td>
            <td>${fmtBadges(sr.daytime)}</td>
            <td>${fmtBadges(sr.change)}</td>
            <td>${fmtBadges(sr.sleep)}</td>
            <td>${sr.washToday ? '<span class="meta-pill pill-laundry">🧺 WASH</span>' : '<span class="muted-text">—</span>'}</td>
          </tr>
        `;
      })
      .join('');

    const itemRowsHtml = packed
      .map((item) => {
        const total = sim.usageCountByItem.get(item.id) ?? 0;
        const noRewear = this.isNoRewear(item);
        return `
          <tr>
            <td>
              <div class="log-item-cell">
                ${renderGarmentIcon(item)}
                <strong>${escapeHtml(item.name)}</strong>
              </div>
            </td>
            <td class="mono-text"><strong>${total} ${total === 1 ? 'time' : 'times'}</strong></td>
            <td>${noRewear ? '<span class="meta-pill pill-warn">🔒 No Re-wear</span>' : `<span class="meta-pill pill-neutral">Up to ${item.maxWears}x</span>`}</td>
            <td>${total === 0 ? '<span class="meta-pill pill-danger">Unused</span>' : '<span class="meta-pill pill-good">Used ✓</span>'}</td>
          </tr>
        `;
      })
      .join('');

    return `
      <section class="packing-log-section">
        <div class="packing-log-head">
          <h2>📋 Trip Outfit &amp; Wear History</h2>
          <div class="mode-switch">
            <button class="mode-btn ${this.logTab === 'days' ? 'is-active' : ''}" data-log-tab="days">Day-by-Day Log</button>
            <button class="mode-btn ${this.logTab === 'items' ? 'is-active' : ''}" data-log-tab="items">Wear Counts (${packed.length})</button>
          </div>
        </div>

        <div class="log-table-wrap">
          ${
            this.logTab === 'days'
              ? `<table class="log-table">
                  <thead>
                    <tr>
                      <th>Day</th>
                      <th>City &amp; Weather</th>
                      <th>☀️ Daytime</th>
                      <th>🔄 2nd Outfit</th>
                      <th>🌙 Sleep</th>
                      <th>🧺 Wash</th>
                    </tr>
                  </thead>
                  <tbody>${dayRowsHtml}</tbody>
                </table>`
              : `<table class="log-table">
                  <thead>
                    <tr>
                      <th>Article of Clothing</th>
                      <th>Total Times Worn</th>
                      <th>Re-wear Rule</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>${itemRowsHtml}</tbody>
                </table>`
          }
        </div>
      </section>
    `;
  }

  /**
   * Assigns an item to a slot, enforcing:
   * 1. Strict no-rewear rule on Underwear & Socks.
   * 2. Mutual exclusion (e.g., wearing Shorts automatically swaps out Pants, wearing Sandals swaps out Shoes).
   */
  private tryAssignToSlot(
    date: string,
    slot: 'daytime' | 'change' | 'sleep',
    itemId: string,
    sim: ReturnType<PackingSimulatorView['simulateTrip']>
  ): void {
    const item = this.state.items.find((i) => i.id === itemId);
    const plan = this.state.days[date];
    const simDay = sim.dayResults.find((r) => r.date === date);
    if (!item || !plan || !simDay) return;

    if (plan[slot].includes(itemId)) return;

    const priorWears = simDay.wearsBeforeDay.get(itemId) ?? 0;
    const alreadyWornToday =
      plan.daytime.includes(itemId) || plan.change.includes(itemId) || plan.sleep.includes(itemId);

    if (this.isNoRewear(item) && (priorWears >= 1 || alreadyWornToday)) {
      this.showToast(
        `🔒 ${item.name} cannot be re-worn! Pick another color swatch or toggle 🧺 Wash first.`
      );
      return;
    }

    // Automatically swap out any mutually exclusive item in the same slot (e.g., Shorts <-> Pants)
    const group = exclusiveSlotGroup(item.shape);
    if (group) {
      const itemMap = new Map(this.state.items.map((i) => [i.id, i]));
      plan[slot] = plan[slot].filter((existingId) => {
        const existing = itemMap.get(existingId);
        if (!existing) return false;
        return exclusiveSlotGroup(existing.shape) !== group;
      });
    }

    plan[slot].push(itemId);
    this.saveState();
    this.render();
  }

  private bindEvents(sim: ReturnType<PackingSimulatorView['simulateTrip']>): void {
    this.container.querySelector('#game-exit-btn')?.addEventListener('click', () => {
      this.onExitToTrip?.();
    });
    this.container.querySelector('#stage-pack-btn')?.addEventListener('click', () => {
      this.stage = 'pack';
      this.render();
    });
    this.container.querySelector('#stage-wizard-btn')?.addEventListener('click', () => {
      this.stage = 'wizard';
      this.render();
    });
    this.container.querySelector('#stage-log-btn')?.addEventListener('click', () => {
      this.stage = 'log';
      this.render();
    });
    this.container.querySelector('#go-to-wizard-btn')?.addEventListener('click', () => {
      this.stage = 'wizard';
      this.render();
    });

    this.container.querySelectorAll<HTMLElement>('[data-zone-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.zoneFilter = btn.dataset.zoneTab as BodyZoneTab;
        this.render();
      });
    });

    // Color swatch selection inside stacked tiles
    this.container.querySelectorAll<HTMLElement>('[data-pick-variant]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const [stackId, itemId] = btn.dataset.pickVariant!.split('|');
        this.selectedVariantByStack.set(stackId, itemId);
        this.render();
      });
    });

    this.container.querySelector('#pack-autofill-all-btn')?.addEventListener('click', () => {
      this.autoDressAllDays();
      this.stage = 'wizard';
      this.showToast('✨ Auto-dressed all 23 days!');
    });

    this.container.querySelector('#pack-reset-btn')?.addEventListener('click', () => {
      this.state = this.buildDefaultState();
      this.autoDressAllDays();
      this.wizardDayIndex = 0;
      this.render();
    });

    this.container.querySelector('#pack-export-btn')?.addEventListener('click', () => {
      const payload = JSON.stringify(
        { items: this.state.items, changeDayHints: this.changeDayHints, days: this.state.days },
        null,
        2
      );
      const blob = new Blob([payload], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'packing-plan.json';
      a.click();
      URL.revokeObjectURL(url);
    });

    this.container
      .querySelector<HTMLFormElement>('#add-suitcase-item-form')
      ?.addEventListener('submit', (e) => {
        e.preventDefault();
        const fd = new FormData(e.target as HTMLFormElement);
        const name = String(fd.get('name') || '').trim();
        const category = String(fd.get('category') || 'tops') as PackingCategory;
        const color = String(fd.get('color') || '#2B507A');
        const noRewear = category === 'underwear' || category === 'socks';
        if (!name) return;

        const id = `item-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        this.state.items.push({
          id,
          name,
          category,
          shape: defaultShapeForCategory(category),
          color,
          maxWears: noRewear ? 1 : 3,
          noRewear,
          warmth: category === 'outerwear' ? 4 : category === 'thermals' ? 3 : category === 'tops' || category === 'bottoms' ? 2 : 0,
          requiresSocks: category === 'footwear_gear',
          tempHint: 'any',
          packed: true
        });
        this.saveState();
        this.render();
      });

    this.container.querySelectorAll<HTMLElement>('[data-move-item]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const item = this.state.items.find((i) => i.id === btn.dataset.moveItem);
        if (!item) return;
        item.packed = item.packed === false ? true : false;
        this.saveState();
        this.render();
      });
    });

    this.container.querySelectorAll<HTMLElement>('[data-select-target]').forEach((el) => {
      el.addEventListener('click', () => {
        const nextSlot = el.dataset.selectTarget as 'daytime' | 'change' | 'sleep';
        if (nextSlot && nextSlot !== this.activeTargetSlot) {
          this.activeTargetSlot = nextSlot;
          this.render();
        }
      });
    });

    this.container.querySelector<HTMLElement>('#enable-change-day-btn')?.addEventListener('click', (e) => {
      const date = (e.currentTarget as HTMLElement).dataset.enableChange;
      if (!date) return;
      this.enabledChangeDays.add(date);
      this.activeTargetSlot = 'change';
      this.render();
    });

    // Desktop drag + Mobile touch press-and-drag
    this.container.querySelectorAll<HTMLElement>('[data-drag-item]').forEach((card) => {
      const itemId = card.dataset.dragItem || '';

      card.addEventListener('dragstart', (e) => {
        e.dataTransfer?.setData('text/plain', itemId);
        card.classList.add('is-dragging');
      });
      card.addEventListener('dragend', () => card.classList.remove('is-dragging'));

      let touchTimer: number | null = null;
      let ghost: HTMLElement | null = null;
      let dragging = false;
      let lastHoveredZone: HTMLElement | null = null;

      const cleanupTouch = () => {
        if (touchTimer !== null) { window.clearTimeout(touchTimer); touchTimer = null; }
        if (ghost) { ghost.remove(); ghost = null; }
        if (lastHoveredZone) { lastHoveredZone.classList.remove('is-drag-over'); lastHoveredZone = null; }
        card.classList.remove('is-dragging');
        dragging = false;
      };

      card.addEventListener(
        'touchstart',
        (e) => {
          if (card.getAttribute('draggable') === 'false') return;
          if ((e.target as HTMLElement).closest('button, input')) return;
          const touch = e.touches[0];
          const item = this.state.items.find((i) => i.id === itemId);
          if (!touch || !item) return;

          touchTimer = window.setTimeout(() => {
            dragging = true;
            card.classList.add('is-dragging');
            ghost = document.createElement('div');
            ghost.className = 'touch-drag-ghost';
            ghost.innerHTML = `${renderGarmentIcon(item)} <span>${escapeHtml(item.name)}</span>`;
            ghost.style.left = `${touch.clientX}px`;
            ghost.style.top = `${touch.clientY}px`;
            document.body.appendChild(ghost);
          }, 120);
        },
        { passive: true }
      );

      card.addEventListener(
        'touchmove',
        (e) => {
          const touch = e.touches[0];
          if (!touch) return;
          if (!dragging) {
            if (touchTimer !== null) { window.clearTimeout(touchTimer); touchTimer = null; }
            return;
          }
          e.preventDefault();
          if (ghost) {
            ghost.style.left = `${touch.clientX}px`;
            ghost.style.top = `${touch.clientY}px`;
          }
          const elUnder = document.elementFromPoint(touch.clientX, touch.clientY) as HTMLElement | null;
          const zone = elUnder?.closest<HTMLElement>('[data-outfit-drop], [data-drop-zone]') ?? null;
          if (lastHoveredZone && lastHoveredZone !== zone) lastHoveredZone.classList.remove('is-drag-over');
          if (zone) zone.classList.add('is-drag-over');
          lastHoveredZone = zone;
        },
        { passive: false }
      );

      card.addEventListener('touchend', () => {
        if (dragging && lastHoveredZone && itemId) {
          const outfitDrop = lastHoveredZone.dataset.outfitDrop;
          const packDrop = lastHoveredZone.dataset.dropZone;
          cleanupTouch();
          if (outfitDrop) {
            const [date, slot] = outfitDrop.split('|') as [string, 'daytime' | 'change' | 'sleep'];
            this.tryAssignToSlot(date, slot, itemId, sim);
          } else if (packDrop) {
            const item = this.state.items.find((i) => i.id === itemId);
            if (item) {
              item.packed = packDrop === 'suitcase';
              this.saveState();
              this.render();
            }
          }
          return;
        }
        cleanupTouch();
      });

      card.addEventListener('touchcancel', cleanupTouch);
    });

    this.container.querySelectorAll<HTMLElement>('[data-drop-zone]').forEach((zone) => {
      zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('is-drag-over'); });
      zone.addEventListener('dragleave', () => zone.classList.remove('is-drag-over'));
      zone.addEventListener('drop', (e) => {
        e.preventDefault();
        zone.classList.remove('is-drag-over');
        const itemId = e.dataTransfer?.getData('text/plain');
        const item = this.state.items.find((i) => i.id === itemId);
        if (!item) return;
        item.packed = zone.dataset.dropZone === 'suitcase';
        this.saveState();
        this.render();
      });
    });

    this.container.querySelector('#wiz-prev-day')?.addEventListener('click', () => {
      if (this.wizardDayIndex > 0) { this.wizardDayIndex--; this.render(); }
    });
    this.container.querySelector('#wiz-next-day')?.addEventListener('click', () => {
      if (this.wizardDayIndex < this.data.days.length - 1) { this.wizardDayIndex++; this.render(); }
    });
    this.container.querySelectorAll<HTMLElement>('[data-jump-day]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.wizardDayIndex = Number(btn.dataset.jumpDay);
        this.render();
      });
    });

    this.container.querySelectorAll<HTMLElement>('[data-outfit-drop]').forEach((zone) => {
      zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('is-drag-over'); });
      zone.addEventListener('dragleave', () => zone.classList.remove('is-drag-over'));
      zone.addEventListener('drop', (e) => {
        e.preventDefault();
        zone.classList.remove('is-drag-over');
        const itemId = e.dataTransfer?.getData('text/plain');
        if (!itemId) return;
        const [date, slot] = zone.dataset.outfitDrop!.split('|') as [string, 'daytime' | 'change' | 'sleep'];
        this.tryAssignToSlot(date, slot, itemId, sim);
      });
    });

    this.container.querySelectorAll<HTMLElement>('[data-quick-toggle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [date, slot, itemId] = btn.dataset.quickToggle!.split('|') as [
          string,
          'daytime' | 'change' | 'sleep',
          string
        ];
        const plan = this.state.days[date];
        if (!plan) return;
        if (plan[slot].includes(itemId)) {
          plan[slot] = plan[slot].filter((x) => x !== itemId);
          this.saveState();
          this.render();
        } else {
          this.tryAssignToSlot(date, slot, itemId, sim);
        }
      });
    });

    this.container.querySelectorAll<HTMLElement>('[data-remove-wear]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [date, slot, itemId] = btn.dataset.removeWear!.split('|') as [
          string,
          'daytime' | 'change' | 'sleep',
          string
        ];
        const plan = this.state.days[date];
        if (!plan) return;
        plan[slot] = plan[slot].filter((x) => x !== itemId);
        this.saveState();
        this.render();
      });
    });

    this.container.querySelectorAll<HTMLInputElement>('[data-toggle-wash]').forEach((cb) => {
      cb.addEventListener('change', () => {
        const date = cb.dataset.toggleWash!;
        if (this.state.days[date]) {
          this.state.days[date].washToday = cb.checked;
          this.saveState();
          this.render();
        }
      });
    });

    this.container.querySelectorAll<HTMLElement>('[data-log-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.logTab = btn.dataset.logTab as 'days' | 'items';
        this.render();
      });
    });

    this.container.querySelectorAll<HTMLElement>('[data-log-jump]').forEach((row) => {
      row.addEventListener('click', () => {
        this.wizardDayIndex = Number(row.dataset.logJump);
        this.stage = 'wizard';
        this.render();
      });
    });
  }
}
