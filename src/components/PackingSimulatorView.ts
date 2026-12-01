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
  formatTemp,
  laundryAvailabilityLabel,
  type TempBandId,
  type TempBandInfo
} from '../utils/formatters';
import { renderCharacterDoll, renderGarmentIcon, type CharacterMood } from './CharacterSvg';
import {
  classifyLuggageSize,
  DEFAULT_COMFORT_PROFILE,
  formatAutoSimChecklistText,
  groupChecklistItems,
  itemVolumePoints,
  runPackingAutoSim,
  type AutoLaundryPolicy,
  type AutoSimReport,
  type ComfortBottomPref,
  type ComfortFootwearPref,
  type ComfortHeadgearPref,
  type ComfortProfile,
  type ComfortTopPref
} from '../utils/packingAutoSim';

const STORAGE_KEY = 'downunder_packing_state_v4';
const AUTOSIM_RULES_KEY = 'downunder_autosim_rules_v1';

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
      return shape;
  }
}

function stackGroupMeta(item: PackingItem): { key: string; title: string } {
  switch (item.shape) {
    case 'tee': return { key: 'tee', title: 'T-Shirts' };
    case 'longsleeve': return { key: 'longsleeve', title: 'Long-Sleeves' };
    case 'dressy': return { key: 'dressy', title: 'Dressy Shirt' };
    case 'pants': return { key: 'pants', title: 'Khaki Pants' };
    case 'waterproof_pants': return { key: 'waterproof_pants', title: 'Waterproof Pants' };
    case 'shorts': return { key: 'shorts', title: 'Shorts' };
    case 'sleep_pants': return { key: 'sleep_pants', title: 'Sleep Pants' };
    case 'swimsuit': return { key: 'swimsuit', title: 'Swim Trunks' };
    case 'puffer': return { key: 'puffer', title: 'Puffer Jacket' };
    case 'rain_jacket': return { key: 'rain_jacket', title: 'Rain Jacket' };
    case 'fleece': return { key: 'fleece', title: 'Fleece' };
    case 'thermal_top': return { key: 'thermal_top', title: 'Thermal Top' };
    case 'thermal_bottom': return { key: 'thermal_bottom', title: 'Thermal Pants' };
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

  private stage: 'pack' | 'wizard' | 'autosim' | 'log' = 'wizard';
  private wizardDayIndex = 0;
  private activeTargetSlot: 'daytime' | 'change' | 'sleep' = 'daytime';
  private enabledChangeDays = new Set<string>();
  private zoneFilter: BodyZoneTab = 'all';
  private selectedVariantByStack = new Map<string, string>();
  private logTab: 'days' | 'items' = 'days';
  private toastMessage: string | null = null;
  private lastEquippedItemId: string | null = null;
  private removingAnim = false;
  private initialized = false;
  private onExitToTrip?: () => void;

  // Auto-Sim Mode state
  private comfortProfile: ComfortProfile = JSON.parse(JSON.stringify(DEFAULT_COMFORT_PROFILE));
  private autoLaundryPolicy: AutoLaundryPolicy = 'every_available';
  private autoSimPhase: 'setup' | 'running' | 'report' = 'setup';
  private autoSimReport: AutoSimReport | null = null;
  private autoSimPlayIndex = 0;
  private autoSimPaused = false;
  private autoSimSpeedMs = 900;
  private autoSimTimer: number | null = null;
  private autoSimReportTab: 'summary' | 'history' | 'checklist' = 'summary';
  private checkedChecklistIds = new Set<string>();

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
    this.loadAutoSimRules();
  }

  private loadAutoSimRules(): void {
    try {
      const raw = localStorage.getItem(AUTOSIM_RULES_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as {
        comfortProfile?: ComfortProfile;
        autoLaundryPolicy?: AutoLaundryPolicy;
      };
      if (parsed.comfortProfile) {
        this.comfortProfile = {
          warm: { ...DEFAULT_COMFORT_PROFILE.warm, ...parsed.comfortProfile.warm },
          cool: { ...DEFAULT_COMFORT_PROFILE.cool, ...parsed.comfortProfile.cool },
          cooler: { ...DEFAULT_COMFORT_PROFILE.cooler, ...parsed.comfortProfile.cooler },
          cold: { ...DEFAULT_COMFORT_PROFILE.cold, ...parsed.comfortProfile.cold }
        };
      }
      if (parsed.autoLaundryPolicy) {
        this.autoLaundryPolicy = parsed.autoLaundryPolicy;
      }
    } catch {
      // ignore invalid saved rules
    }
  }

  private saveAutoSimRules(): void {
    try {
      localStorage.setItem(
        AUTOSIM_RULES_KEY,
        JSON.stringify({
          comfortProfile: this.comfortProfile,
          autoLaundryPolicy: this.autoLaundryPolicy
        })
      );
    } catch {
      // ignore storage errors
    }
  }

  private stopAutoSimTimer(): void {
    if (this.autoSimTimer !== null) {
      window.clearTimeout(this.autoSimTimer);
      this.autoSimTimer = null;
    }
  }

  private startAutoSim(): void {
    this.stopAutoSimTimer();
    const packed = this.packedItems();
    this.autoSimReport = runPackingAutoSim(
      this.data,
      this.weatherByDate,
      packed,
      this.comfortProfile,
      this.autoLaundryPolicy
    );
    this.autoSimPlayIndex = 0;
    this.autoSimPaused = false;
    this.autoSimPhase = 'running';
    this.render();
    this.scheduleAutoSimTick();
  }

  private scheduleAutoSimTick(): void {
    this.stopAutoSimTimer();
    if (this.stage !== 'autosim' || this.autoSimPhase !== 'running' || this.autoSimPaused || !this.autoSimReport) {
      return;
    }
    const report = this.autoSimReport;
    const currentStep = report.steps[this.autoSimPlayIndex];
    if (!currentStep) return;

    // If current day failed, pause on the failure frame so the player sees why it failed
    if (currentStep.failed) {
      this.autoSimPaused = true;
      return;
    }

    // If we reached the last day and passed, transition to the Report Card after a brief beat
    if (this.autoSimPlayIndex >= report.steps.length - 1) {
      this.autoSimTimer = window.setTimeout(() => {
        if (this.stage === 'autosim' && this.autoSimPhase === 'running' && !this.autoSimPaused) {
          this.autoSimPhase = 'report';
          this.render();
        }
      }, Math.max(600, this.autoSimSpeedMs));
      return;
    }

    this.autoSimTimer = window.setTimeout(() => {
      if (this.stage === 'autosim' && this.autoSimPhase === 'running' && !this.autoSimPaused) {
        this.autoSimPlayIndex++;
        this.render();
        this.scheduleAutoSimTick();
      }
    }, this.autoSimSpeedMs);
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
      // Start fresh — NOT pre-filled — so you dress each day like a game level!
      this.state = this.buildDefaultState();
    }

    this.initialized = true;
    await this.loadWeatherBands();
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
    }, 3000);
  }

  private evaluateOutfitHealth(
    day: DayPlan,
    wornItems: PackingItem[],
    mode: 'daytime' | 'change' | 'sleep',
    weatherBandId?: TempBandId
  ): {
    warmthScore: number;
    targetWarmth: number;
    mood: CharacterMood;
    warnings: { text: string; zone: BodyZoneTab }[];
    slots: { icon: string; label: string; ok: boolean; required: boolean; zone: BodyZoneTab }[];
  } {
    const warnings: { text: string; zone: BodyZoneTab }[] = [];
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
      const hasSleepTop = wornItems.some(
        (i) => i.shape === 'tee' || i.shape === 'thermal_top' || i.shape === 'longsleeve'
      );
      if (!hasSleepTop) warnings.push({ text: '👕 Pick a T-shirt to sleep in', zone: 'top' });
      if (!hasSleepBottom) warnings.push({ text: '🌙 Pick Sleep Pants', zone: 'legs' });
      return {
        warmthScore,
        targetWarmth: 3,
        mood: warnings.length > 0 ? 'frown' : 'happy',
        warnings,
        slots: [
          { icon: '👕', label: 'Tee', ok: hasSleepTop, required: true, zone: 'top' },
          { icon: '🌙', label: 'PJs', ok: hasSleepBottom, required: true, zone: 'legs' }
        ]
      };
    }

    if (!hasUnderwear) warnings.push({ text: '🩲 Pick Underwear', zone: 'base' });
    if (!hasTop) warnings.push({ text: '👕 Pick a Shirt', zone: 'top' });
    if (!hasBottom) warnings.push({ text: '👖 Pick Pants or Shorts', zone: 'legs' });
    if (!shoes) warnings.push({ text: '🥾 Pick Shoes', zone: 'gear' });
    if (needsSocks && !hasSocks) warnings.push({ text: '🧦 Pick Socks for these shoes', zone: 'base' });

    let targetWarmth = 4;
    if (weatherBandId === 'warm') targetWarmth = 2;
    else if (weatherBandId === 'cool') targetWarmth = 4;
    else if (weatherBandId === 'cooler') targetWarmth = 6;
    else if (weatherBandId === 'cold') targetWarmth = 9;

    let tempMood: 'cold' | 'hot' | null = null;
    if (hasTop && hasBottom) {
      if (weatherBandId === 'cold' && warmthScore < 8) {
        tempMood = 'cold';
        warnings.push({ text: '🥶 Too cold! Add Puffer, Fleece, or Thermals', zone: 'top' });
      } else if (weatherBandId === 'cooler' && warmthScore < 5) {
        tempMood = 'cold';
        warnings.push({ text: '🌬️ Chilly! Add Long-Sleeve or Jacket', zone: 'top' });
      } else if (weatherBandId === 'warm' && warmthScore >= 6) {
        tempMood = 'hot';
        warnings.push({ text: '🥵 Too hot! Swap to Tee & Shorts', zone: 'top' });
      }
    }

    if (mode === 'daytime') {
      const gearText = (day.clothingRequirements ?? []).join(' ').toLowerCase();
      const hasRainJacket = wornItems.some((i) => i.waterproof && i.category === 'outerwear');
      const hasSwim = wornItems.some((i) => i.category === 'swim_active');
      if (gearText.includes('waterproof') && !hasRainJacket) {
        warnings.push({ text: '🌧️ Add Rain Jacket for today\'s tour', zone: 'top' });
      }
      if (gearText.includes('swim') && !hasSwim) {
        warnings.push({ text: '🏊 Swim day — pick Swim Trunks', zone: 'legs' });
      }
    }

    const mood: CharacterMood =
      tempMood ?? (warnings.length > 0 ? 'frown' : 'happy');

    return {
      warmthScore,
      targetWarmth,
      mood,
      warnings,
      slots: [
        { icon: '🩲', label: 'Und', ok: hasUnderwear, required: true, zone: 'base' },
        { icon: '👕', label: 'Top', ok: hasTop, required: true, zone: 'top' },
        { icon: '👖', label: 'Legs', ok: hasBottom, required: true, zone: 'legs' },
        { icon: '🥾', label: 'Shoes', ok: Boolean(shoes), required: true, zone: 'gear' },
        { icon: '🧦', label: 'Socks', ok: !needsSocks || hasSocks, required: needsSocks, zone: 'base' }
      ]
    };
  }

  private getDayCompletion(day: DayPlan): {
    daytimeOk: boolean;
    sleepOk: boolean;
    canAdvance: boolean;
    missingReason: string;
  } {
    const plan = this.state.days[day.date] ?? { daytime: [], change: [], sleep: [], washToday: false };
    const wb = this.weatherByDate.get(day.date);
    const itemMap = new Map(this.state.items.map((i) => [i.id, i]));

    const dayItems = plan.daytime.map((id) => itemMap.get(id)).filter((i): i is PackingItem => Boolean(i));
    const dayHealth = this.evaluateOutfitHealth(day, dayItems, 'daytime', wb?.band.id);
    const daytimeOk = dayHealth.warnings.length === 0;

    const isFinalDay = day.date === this.data.meta.endDate;
    let sleepOk = true;
    let sleepWarning = '';
    if (!isFinalDay) {
      const sleepItems = plan.sleep.map((id) => itemMap.get(id)).filter((i): i is PackingItem => Boolean(i));
      const sleepHealth = this.evaluateOutfitHealth(day, sleepItems, 'sleep', wb?.band.id);
      sleepOk = sleepHealth.warnings.length === 0;
      sleepWarning = sleepHealth.warnings[0]?.text ?? '';
    }

    const canAdvance = daytimeOk && sleepOk;
    const missingReason = !daytimeOk
      ? `Daytime outfit incomplete: ${dayHealth.warnings[0]?.text ?? 'missing required items'}`
      : !sleepOk
        ? `Sleep outfit incomplete: ${sleepWarning}`
        : '';

    return { daytimeOk, sleepOk, canAdvance, missingReason };
  }

  private simulateTrip(): {
    dayResults: DaySimulationResult[];
    totalDirtyAlerts: number;
    totalWashDays: number;
    usageCountByItem: Map<string, number>;
  } {
    const itemMap = new Map<string, PackingItem>();
    this.state.items.forEach((i) => itemMap.set(i.id, i));

    const wears = new Map<string, number>();
    const usageCountByItem = new Map<string, number>();
    const dayResults: DaySimulationResult[] = [];
    let totalDirtyAlerts = 0;
    let totalWashDays = 0;

    this.data.days.forEach((day) => {
      const plan = this.state.days[day.date] ?? {
        daytime: [],
        change: [],
        sleep: [],
        washToday: false
      };

      const wearsBeforeDay = new Map(wears);
      let dirtyCount = 0;
      const seenNonConsumableToday = new Set<string>();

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

    return { dayResults, totalDirtyAlerts, totalWashDays, usageCountByItem };
  }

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

  public render(): void {
    const sim = this.simulateTrip();
    const packed = this.packedItems();
    const day = this.data.days[this.wizardDayIndex];
    const simDay = sim.dayResults[this.wizardDayIndex];
    const loc = this.data.locationMap.get(day.locationId);
    const wb = this.weatherByDate.get(day.date);
    const unit = this.settings.tempUnit;

    const toastHtml = this.toastMessage
      ? `<div class="pack-toast" role="alert">${escapeHtml(this.toastMessage)}</div>`
      : '';

    const weatherBadge = wb
      ? `<span class="temp-band-pill band-${wb.band.id}">${wb.band.icon} ${wb.band.label} ${formatTemp(wb.maxC, unit)}/${formatTemp(wb.minC, unit)}</span>`
      : '';
    const completion = this.getDayCompletion(day);

    let bodyHtml = '';
    if (this.stage === 'pack') {
      bodyHtml = this.renderPackStage(sim.usageCountByItem);
    } else if (this.stage === 'wizard') {
      bodyHtml = this.renderLevelStage(sim);
    } else if (this.stage === 'autosim') {
      bodyHtml = this.renderAutoSimStage();
    } else {
      bodyHtml = this.renderHistoryStage(sim);
    }

    this.container.innerHTML = `
      <div class="packing-game-viewport stage-${this.stage}">
        <header class="game-top-bar">
          <div class="game-top-left">
            <button class="btn btn-step btn-xs" id="game-exit-btn">← Trip</button>
            <div class="game-stage-tabs" role="tablist">
              <button class="game-tab-btn ${this.stage === 'pack' ? 'is-active' : ''}" id="stage-pack-btn">🧳 Pack (${packed.length})</button>
              <button class="game-tab-btn ${this.stage === 'wizard' ? 'is-active' : ''}" id="stage-wizard-btn">🎮 Play</button>
              <button class="game-tab-btn ${this.stage === 'autosim' ? 'is-active' : ''}" id="stage-autosim-btn">🤖 Auto-Sim</button>
              <button class="game-tab-btn ${this.stage === 'log' ? 'is-active' : ''}" id="stage-log-btn">📋 History</button>
            </div>
          </div>

          ${
            this.stage === 'wizard'
              ? `<div class="level-nav-center">
                  <button class="level-arrow-btn" id="wiz-prev-day" ${this.wizardDayIndex === 0 ? 'disabled' : ''} aria-label="Previous Day">◀</button>
                  <div class="level-title-pill">
                    <span class="mono-text level-badge">Day ${day.dayNumber}/${this.data.days.length}</span>
                    <strong>${escapeHtml(formatDateShort(day.date))} · ${escapeHtml(loc?.name ?? day.locationId)}</strong>
                    ${weatherBadge}
                  </div>
                  <button
                    class="level-arrow-btn ${!completion.canAdvance && this.wizardDayIndex < this.data.days.length - 1 ? 'is-locked' : ''}"
                    id="wiz-next-day"
                    ${this.wizardDayIndex >= this.data.days.length - 1 ? 'disabled' : ''}
                    title="${escapeHtml(completion.canAdvance ? 'Next Day' : completion.missingReason)}"
                    aria-label="Next Day"
                  >${!completion.canAdvance && this.wizardDayIndex < this.data.days.length - 1 ? '🔒' : '▶'}</button>
                </div>
                <div class="game-top-right">
                  <label class="wash-pill-toggle ${simDay.washToday ? 'is-checked' : ''}" title="${escapeHtml(loc ? `${laundryAvailabilityLabel(loc.laundry.status)}: ${loc.laundry.details}` : 'Wash clothes after today')}">
                    <input type="checkbox" data-toggle-wash="${escapeHtml(day.date)}" ${simDay.washToday ? 'checked' : ''} />
                    <span>🧺 Wash</span>
                  </label>
                </div>`
              : `<div class="game-top-right">
                  <button class="btn btn-ghost btn-xs" id="pack-export-btn">Export</button>
                  <button class="btn btn-ghost btn-xs" id="pack-reset-btn">Reset</button>
                </div>`
          }
        </header>

        ${toastHtml}

        <div class="game-stage-body">
          ${bodyHtml}
        </div>
      </div>
    `;

    this.bindEvents(sim);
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
                  (v) =>
                    `<button
                      type="button"
                      class="color-swatch-dot ${v.id === activeItem.id ? 'is-selected' : ''}"
                      style="background: ${escapeHtml(v.color)}"
                      data-pick-variant="${escapeHtml(stackId)}|${escapeHtml(v.id)}"
                      title="${escapeHtml(v.name)}"
                    ></button>`
                )
                .join('')}
            </div>`
          : '';

      const controlsHtml = inSuitcase
        ? `<div class="tile-qty-bar">
            <button type="button" class="tile-qty-btn" data-unpack-one="${escapeHtml(activeItem.id)}" title="Unpack 1">−</button>
            <span class="mono-text tiny-text" title="Used ${totalUses}x">${stack.items.length}</span>
            <button type="button" class="tile-qty-btn is-plus" data-pack-more="${escapeHtml(stack.key)}|${escapeHtml(activeItem.id)}" title="Pack 1 more (from closet or add copy)">+</button>
          </div>`
        : `<div class="tile-qty-bar">
            <button type="button" class="tile-qty-btn is-plus" data-pack-one="${escapeHtml(activeItem.id)}" title="Pack 1">+1</button>
            <button type="button" class="tile-qty-btn" data-clone-to-suitcase="${escapeHtml(stack.key)}|${escapeHtml(activeItem.id)}" title="Pack a new color-variant copy into Suitcase">+🎨</button>
            ${
              stack.items.length > 1
                ? `<button type="button" class="tile-qty-btn is-all" data-pack-stack="${escapeHtml(stack.key)}" title="Pack all ${stack.items.length} ${escapeHtml(stack.title)}">All</button>`
                : ''
            }
          </div>`;

      return `
        <div
          class="clean-cloth-tile ${inSuitcase ? 'is-packed' : ''}"
          draggable="true"
          data-drag-item="${escapeHtml(activeItem.id)}"
          data-move-item="${escapeHtml(activeItem.id)}"
          title="Tap or drag to ${inSuitcase ? 'unpack' : 'pack'}"
        >
          <div class="tile-icon-wrap">
            ${renderGarmentIcon(activeItem)}
            <span class="tile-wear-badge mono-text">×${stack.items.length}</span>
          </div>
          <div class="tile-name">${escapeHtml(stack.items.length > 1 ? stack.title : activeItem.name)}</div>
          ${swatchesHtml}
          ${controlsHtml}
        </div>
      `;
    };

    const closetFiltered = closetItems.filter(filterFn);
    const suitcaseFiltered = suitcaseItems.filter(filterFn);
    const closetStacks = this.groupIntoStacks(closetFiltered);
    const suitcaseStacks = this.groupIntoStacks(suitcaseFiltered);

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
            <div class="drop-col-title-row">
              <h2>🏠 Closet (${closetItems.length})</h2>
              ${
                closetFiltered.length > 0
                  ? `<button type="button" class="btn btn-step btn-xs" id="pack-all-visible-btn" title="Move all ${closetFiltered.length} shown items to Suitcase">Pack All (${closetFiltered.length}) →</button>`
                  : ''
              }
            </div>
            <form id="add-suitcase-item-form" class="inline-add-form">
              <input type="text" name="name" placeholder="+ Add..." required />
              <select name="category">
                ${ADD_CATEGORIES.map((c) => `<option value="${c.id}">${c.icon}</option>`).join('')}
              </select>
              <input type="number" name="qty" min="1" max="20" value="1" class="inline-qty-input" title="Quantity" />
              <input type="color" name="color" value="#2B507A" />
              <button type="submit" class="btn btn-primary btn-xs">+</button>
            </form>
          </div>
          <div class="visual-tile-grid clean-tiles">
            ${closetStacks.length > 0 ? closetStacks.map((s) => renderStackTile(s, false)).join('') : '<div class="drop-empty-hint">All items packed! Use + on Suitcase tiles to add extra copies.</div>'}
          </div>
        </section>

        <section class="drop-column suitcase-zone" data-drop-zone="suitcase">
          <div class="drop-col-head">
            <div class="drop-col-title-row">
              <h2>🧳 Suitcase (${suitcaseItems.length})</h2>
              ${
                suitcaseFiltered.length > 0
                  ? `<button type="button" class="btn btn-ghost btn-xs" id="unpack-all-visible-btn" title="Move all ${suitcaseFiltered.length} shown items back to Closet">← Unpack All</button>`
                  : ''
              }
            </div>
            <div class="drop-col-actions">
              <button type="button" class="btn btn-step btn-xs" id="go-to-autosim-btn">🤖 Auto-Sim</button>
              <button type="button" class="btn btn-primary btn-xs" id="go-to-wizard-btn">Play ▶</button>
            </div>
          </div>
          <div class="visual-tile-grid clean-tiles">
            ${suitcaseStacks.length > 0 ? suitcaseStacks.map((s) => renderStackTile(s, true)).join('') : '<div class="drop-empty-hint">Tap +1, All, or Pack All from Closet!</div>'}
          </div>
        </section>
      </div>
    `;
  }

  private renderLevelStage(sim: ReturnType<PackingSimulatorView['simulateTrip']>): string {
    const day = this.data.days[this.wizardDayIndex];
    const simDay = sim.dayResults[this.wizardDayIndex];
    const plan = this.state.days[day.date] ?? {
      daytime: [],
      change: [],
      sleep: [],
      washToday: false
    };
    const wb = this.weatherByDate.get(day.date);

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

    const packedFiltered = this.packedItems().filter(
      (i) => this.zoneFilter === 'all' || itemBodyZone(i) === this.zoneFilter
    );
    const stacks = this.groupIntoStacks(packedFiltered);

    const stackCardsHtml = stacks
      .map((stack) => {
        const stackId = `w:${stack.key}`;
        const noRewear = this.isNoRewear(stack.items[0]);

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
              ? `${priorWears}/${maxWears}`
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
                      title="${escapeHtml(v.name)}"
                    ></button>`;
                  })
                  .join('')}
              </div>`
            : '';

        return `
          <div
            class="clean-cloth-tile ${statusCls} ${isEquippedNow ? 'is-worn-today' : ''}"
            draggable="${isLockedDirty ? 'false' : 'true'}"
            data-drag-item="${escapeHtml(activeItem.id)}"
            ${!isLockedDirty ? `data-quick-toggle="${escapeHtml(day.date)}|${this.activeTargetSlot}|${escapeHtml(activeItem.id)}"` : ''}
            title="Tap or drag ${escapeHtml(activeItem.name)} (${totalWears}x total)"
          >
            <div class="tile-icon-wrap">
              ${renderGarmentIcon(activeItem)}
              <span class="tile-total-pill mono-text">
                ${stack.items.length > 1 ? `${cleanCount}/${stack.items.length}` : `${totalWears}x`}
              </span>
            </div>
            <div class="tile-name">${escapeHtml(stack.items.length > 1 ? stack.title : activeItem.name)}</div>
            ${swatchesHtml}
            <div class="tile-status tiny-text">${isEquippedNow ? '✓ Wearing' : statusShort}</div>
          </div>
        `;
      })
      .join('');

    const activeBadges = simDay[this.activeTargetSlot];
    const warmthPct = Math.min(100, Math.round((health.warmthScore / Math.max(1, health.targetWarmth)) * 100));
    const levelReady = health.warnings.length === 0;
    const completion = this.getDayCompletion(day);
    const isLastDay = this.wizardDayIndex >= this.data.days.length - 1;
    const isTempWarn = health.warnings.some(
      (w) => w.text.includes('cold') || w.text.includes('Chilly') || w.text.includes('hot')
    );

    let hudStatusHtml = '';
    if (!levelReady) {
      hudStatusHtml = `<div class="hud-warnings">
        ${health.warnings
          .slice(0, 3)
          .map(
            (w) =>
              `<button type="button" class="hud-warning-item is-clickable" data-jump-zone="${w.zone}">
                <span>${escapeHtml(w.text)}</span>
                <span class="warn-jump-arrow">→</span>
              </button>`
          )
          .join('')}
      </div>`;
    } else if (this.activeTargetSlot === 'daytime' && completion.daytimeOk && !completion.sleepOk) {
      hudStatusHtml = `<div class="level-clear-box">
        <span class="level-clear-text">✓ Day Ready!</span>
        <button type="button" class="btn btn-primary btn-xs" id="level-goto-sleep-cta">🌙 Dress for Sleep →</button>
      </div>`;
    } else if (this.activeTargetSlot === 'sleep' && completion.sleepOk && !completion.daytimeOk) {
      hudStatusHtml = `<div class="level-clear-box">
        <span class="level-clear-text">✓ Sleep Ready!</span>
        <button type="button" class="btn btn-primary btn-xs" id="level-goto-day-cta">☀️ Finish Day →</button>
      </div>`;
    } else if (completion.canAdvance) {
      hudStatusHtml = `<div class="level-clear-box">
        <span class="level-clear-text">✓ Day Complete!</span>
        ${
          !isLastDay
            ? `<button type="button" class="btn btn-primary btn-xs" id="level-next-cta">Next Day ▶</button>`
            : `<button type="button" class="btn btn-primary btn-xs" id="level-finish-cta">View Log 📋</button>`
        }
      </div>`;
    } else {
      hudStatusHtml = `<div class="level-clear-box">
        <span class="level-clear-text">✓ Outfit Ready!</span>
      </div>`;
    }

    return `
      <div class="dressup-game-grid side-by-side-always level-board">
        <!-- Left: Clean Tactile Wardrobe (Tap or Drag) -->
        <aside class="wizard-wardrobe-col">
          <div class="pack-cat-tabs compact">
            ${BODY_ZONE_TABS.map(
              (t) =>
                `<button class="filter-chip ${this.zoneFilter === t.id ? 'is-active' : ''}" data-zone-tab="${t.id}">${t.icon ? `${t.icon} ` : ''}${t.label}</button>`
            ).join('')}
          </div>

          <div class="visual-tile-grid clean-tiles">
            ${stackCardsHtml}
          </div>
        </aside>

        <!-- Right: Spacious Character Level Stage -->
        <section class="character-stage-card ${simDay.washToday ? 'is-wash-day' : ''}">
          <div class="level-mode-row">
            <div class="stage-mode-controls">
              <button class="slot-target-btn ${this.activeTargetSlot === 'daytime' ? 'is-active' : ''}" data-select-target="daytime">☀️ Day${completion.daytimeOk ? ' ✓' : ''}</button>
              <button class="slot-target-btn ${this.activeTargetSlot === 'sleep' ? 'is-active' : ''}" data-select-target="sleep">🌙 Sleep${completion.sleepOk ? ' ✓' : ''}</button>
              ${
                hasSecondOutfit
                  ? `<button class="slot-target-btn ${this.activeTargetSlot === 'change' ? 'is-active' : ''}" data-select-target="change">🔄 2nd${plan.changeReason ? '★' : ''}</button>`
                  : `<button class="slot-target-btn slot-add-change-btn" id="enable-change-day-btn" data-enable-change="${escapeHtml(day.date)}">+ 2nd</button>`
              }
            </div>
            <div class="slot-icon-bar">
              ${health.slots
                .map(
                  (s) =>
                    `<button type="button" class="slot-icon-chip ${s.ok ? 'is-ok' : s.required ? 'is-missing' : 'is-opt'}" data-jump-zone="${s.zone}" title="Show ${escapeHtml(s.label)}">
                      ${s.icon}
                    </button>`
                )
                .join('')}
            </div>
          </div>

          <div class="character-arena spacious-arena">
            <div class="doll-drop-stage ${this.removingAnim ? 'is-removing-anim' : ''}" data-outfit-drop="${escapeHtml(day.date)}|${this.activeTargetSlot}">
              ${renderCharacterDoll(dollItems, this.activeTargetSlot, wb?.band.id, health.mood, this.lastEquippedItemId)}
            </div>

            <div class="character-hud clean-hud">
              ${
                this.activeTargetSlot !== 'sleep'
                  ? `<div class="hud-block">
                      <div class="warmth-head">
                        <span class="tiny-text muted-text">Warmth</span>
                        <span class="mono-text tiny-text">${health.warmthScore}/${health.targetWarmth}</span>
                      </div>
                      <div class="warmth-bar-track">
                        <div class="warmth-bar-fill ${isTempWarn ? 'is-warn' : 'is-good'}" style="width: ${warmthPct}%"></div>
                      </div>
                    </div>`
                  : `<div class="sleep-info-banner tiny-text">🌙 Same daytime underwear</div>`
              }

              ${hudStatusHtml}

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
                            >
                              ${escapeHtml(b.itemName)} &times;
                            </button>
                          `;
                        })
                        .join('')
                    : '<span class="tiny-text muted-text">Tap or drag clothes from your Suitcase →</span>'
                }
              </div>
            </div>
          </div>
        </section>
      </div>
    `;
  }

  private renderAutoSimStage(): string {
    if (this.autoSimPhase === 'running' && this.autoSimReport) {
      return this.renderAutoSimRunning(this.autoSimReport);
    }
    if (this.autoSimPhase === 'report' && this.autoSimReport) {
      return this.renderAutoSimReport(this.autoSimReport);
    }
    return this.renderAutoSimSetup();
  }

  private renderAutoSimSetup(): string {
    const packed = this.packedItems();
    const volumePts = Math.round(packed.reduce((s, i) => s + itemVolumePoints(i), 0) * 10) / 10;
    const tier = classifyLuggageSize(volumePts);
    const fillPct = Math.min(100, Math.round((volumePts / 140) * 100));

    // Count trip days per weather band
    const bandCounts: Record<TempBandId, number> = { warm: 0, cool: 0, cooler: 0, cold: 0 };
    this.data.days.forEach((d) => {
      const b = this.weatherByDate.get(d.date)?.band.id ?? 'cool';
      bandCounts[b]++;
    });

    const bands: { id: TempBandId; title: string; range: string; icon: string }[] = [
      { id: 'warm', title: 'Warm', range: '70s°F+', icon: '☀️' },
      { id: 'cool', title: 'Cool', range: '50s–60s°F', icon: '🌤️' },
      { id: 'cooler', title: 'Cooler', range: '40s–50s°F', icon: '🌥️' },
      { id: 'cold', title: 'Cold', range: '30s–40s°F', icon: '❄️' }
    ];

    const renderPill = (active: boolean, label: string, attr: string) =>
      `<button type="button" class="autosim-pill ${active ? 'is-on' : ''}" ${attr}>${label}</button>`;

    const ruleCardsHtml = bands
      .map((b) => {
        const r = this.comfortProfile[b.id];
        return `
          <div class="autosim-rule-card band-border-${b.id}">
            <div class="autosim-rule-head">
              <span class="temp-band-pill band-${b.id}">${b.icon} ${b.title} (${b.range})</span>
              <span class="mono-text tiny-text muted-text">${bandCounts[b.id]} ${bandCounts[b.id] === 1 ? 'day' : 'days'}</span>
            </div>
            <div class="autosim-rule-rows">
              <div class="autosim-rule-row">
                <span class="autosim-row-lbl">Top</span>
                <div class="autosim-pill-group">
                  ${renderPill(r.top === 'tee', '👕 Tee', `data-rule-top="${b.id}|tee"`)}
                  ${renderPill(r.top === 'longsleeve', '👔 Long-Slv', `data-rule-top="${b.id}|longsleeve"`)}
                  ${renderPill(r.top === 'dressy', '✨ Dressy', `data-rule-top="${b.id}|dressy"`)}
                </div>
              </div>
              <div class="autosim-rule-row">
                <span class="autosim-row-lbl">Legs</span>
                <div class="autosim-pill-group">
                  ${renderPill(r.bottom === 'shorts', '🩳 Shorts', `data-rule-bottom="${b.id}|shorts"`)}
                  ${renderPill(r.bottom === 'pants', '👖 Pants', `data-rule-bottom="${b.id}|pants"`)}
                  ${renderPill(r.bottom === 'waterproof_pants', '🌧️ WP Pants', `data-rule-bottom="${b.id}|waterproof_pants"`)}
                </div>
              </div>
              <div class="autosim-rule-row">
                <span class="autosim-row-lbl">Layers</span>
                <div class="autosim-pill-group">
                  ${renderPill(r.outerwear.includes('fleece'), '🧶 Fleece', `data-rule-layer="${b.id}|fleece"`)}
                  ${renderPill(r.outerwear.includes('rain_jacket'), '☔ Rain', `data-rule-layer="${b.id}|rain_jacket"`)}
                  ${renderPill(r.outerwear.includes('puffer'), '🧥 Puffer', `data-rule-layer="${b.id}|puffer"`)}
                  ${renderPill(r.thermals, '❄️ Thermals', `data-rule-thermals="${b.id}"`)}
                </div>
              </div>
              <div class="autosim-rule-row">
                <span class="autosim-row-lbl">Feet &amp; Hat</span>
                <div class="autosim-pill-group">
                  ${renderPill(r.footwear === 'shoes', '🥾 Shoes', `data-rule-foot="${b.id}|shoes"`)}
                  ${renderPill(r.footwear === 'sandals', '🩴 Sandals', `data-rule-foot="${b.id}|sandals"`)}
                  ${renderPill(r.headgear === 'none', 'No Hat', `data-rule-hat="${b.id}|none"`)}
                  ${renderPill(r.headgear === 'sunhat', '👒 Sun Hat', `data-rule-hat="${b.id}|sunhat"`)}
                  ${renderPill(r.headgear === 'beanie', '🧶 Beanie', `data-rule-hat="${b.id}|beanie"`)}
                </div>
              </div>
            </div>
          </div>
        `;
      })
      .join('');

    return `
      <div class="autosim-setup-grid">
        <section class="autosim-rules-col">
          <div class="autosim-col-head">
            <h2>1. Define Comfort Guidance by Weather</h2>
            <button type="button" class="btn btn-ghost btn-xs" id="autosim-reset-rules">Reset Defaults</button>
          </div>
          <div class="autosim-rules-grid">
            ${ruleCardsHtml}
          </div>
        </section>

        <aside class="autosim-launch-col">
          <div class="autosim-panel-card">
            <h2>2. Your Suitcase</h2>
            <div class="luggage-tier-banner tier-${tier.id}">
              <span class="luggage-tier-icon">${tier.icon}</span>
              <div>
                <strong>${escapeHtml(tier.label)}</strong>
                <div class="tiny-text muted-text">${packed.length} items · ${volumePts} vol pts</div>
              </div>
            </div>
            <div class="warmth-bar-track">
              <div class="warmth-bar-fill ${tier.id === 'oversized' || tier.id === 'checked_lg' ? 'is-warn' : 'is-good'}" style="width: ${fillPct}%"></div>
            </div>
            <p class="tiny-text muted-text">${escapeHtml(tier.summary)}</p>
            <button type="button" class="btn btn-step btn-xs" id="autosim-edit-bag-btn">🧳 Edit Suitcase Contents</button>
          </div>

          <div class="autosim-panel-card">
            <h2>3. Laundry Strategy</h2>
            <div class="autosim-policy-list">
              <button type="button" class="autosim-policy-btn ${this.autoLaundryPolicy === 'every_available' ? 'is-active' : ''}" data-laundry-policy="every_available">
                <strong>🏨 Smart Hotel Wash</strong>
                <span class="tiny-text muted-text">Auto-wash at hotels with laundry when low on clean basics</span>
              </button>
              <button type="button" class="autosim-policy-btn ${this.autoLaundryPolicy === 'planned_hotels' ? 'is-active' : ''}" data-laundry-policy="planned_hotels">
                <strong>📅 Planned Stops Only</strong>
                <span class="tiny-text muted-text">Wash only on pre-scheduled laundry days</span>
              </button>
              <button type="button" class="autosim-policy-btn ${this.autoLaundryPolicy === 'none' ? 'is-active' : ''}" data-laundry-policy="none">
                <strong>🔥 No Laundry (Hard Mode)</strong>
                <span class="tiny-text muted-text">Zero washes for all 24 days</span>
              </button>
            </div>
          </div>

          <button type="button" class="btn btn-primary autosim-run-cta" id="autosim-start-btn" ${packed.length === 0 ? 'disabled' : ''}>
            ▶ Run 24-Day Auto-Simulation
          </button>
        </aside>
      </div>
    `;
  }

  private renderAutoSimRunning(report: AutoSimReport): string {
    const step = report.steps[Math.min(this.autoSimPlayIndex, report.steps.length - 1)];
    const pct = Math.round(((step.dayIndex + 1) / report.totalDays) * 100);
    const animItemId = step.daytimeItems[step.daytimeItems.length - 1]?.id ?? null;

    const pickedDayHtml = step.daytimeItems
      .map(
        (item) => `
          <div class="autosim-picked-chip">
            ${renderGarmentIcon(item)}
            <span>${escapeHtml(item.name)}</span>
          </div>
        `
      )
      .join('');

    const pickedSleepHtml = step.sleepItems
      .map(
        (item) => `
          <div class="autosim-picked-chip is-sleep">
            ${renderGarmentIcon(item)}
            <span>${escapeHtml(item.name)}</span>
          </div>
        `
      )
      .join('');

    return `
      <div class="autosim-playback-grid">
        <section class="autosim-stage-panel ${step.failed ? 'is-failed-stage' : step.washToday ? 'is-wash-day' : ''}">
          <div class="autosim-progress-bar">
            <div class="autosim-progress-fill ${step.failed ? 'is-fail' : ''}" style="width: ${pct}%"></div>
          </div>

          <div class="autosim-day-banner">
            <span class="mono-text level-badge">Day ${step.day.dayNumber}/${report.totalDays}</span>
            <strong>${escapeHtml(formatDateShort(step.day.date))} · ${escapeHtml(step.locationName)}</strong>
            <span class="temp-band-pill band-${step.bandId}">${step.bandIcon} ${step.bandLabel}</span>
            ${step.washToday ? '<span class="meta-pill pill-laundry">🧺 WASH TONIGHT</span>' : ''}
          </div>

          <div class="autosim-doll-wrap">
            ${renderCharacterDoll(step.daytimeItems, 'daytime', step.bandId, step.mood, animItemId)}
          </div>

          ${
            step.failed
              ? `<div class="autosim-fail-banner">
                  <strong>❌ OUT OF CLOTHES — FAILED!</strong>
                  <span>${escapeHtml(step.failureReason ?? 'Missing required garment.')}</span>
                </div>`
              : ''
          }
        </section>

        <aside class="autosim-feed-panel">
          <div class="autosim-controls-bar">
            <button type="button" class="btn btn-step btn-xs" id="autosim-back-setup">← Rules</button>
            ${
              !step.failed
                ? `<button type="button" class="btn btn-primary btn-xs" id="autosim-toggle-pause">${this.autoSimPaused ? '▶ Resume' : '⏸ Pause'}</button>`
                : ''
            }
            <div class="autosim-speed-group">
              <button type="button" class="filter-chip ${this.autoSimSpeedMs === 900 ? 'is-active' : ''}" data-sim-speed="900">1x</button>
              <button type="button" class="filter-chip ${this.autoSimSpeedMs === 450 ? 'is-active' : ''}" data-sim-speed="450">2x</button>
              <button type="button" class="filter-chip ${this.autoSimSpeedMs === 180 ? 'is-active' : ''}" data-sim-speed="180">4x</button>
            </div>
            <button type="button" class="btn btn-primary btn-xs" id="autosim-skip-report">
              ${step.failed ? '📊 Report Card' : '⏭ Skip to Report'}
            </button>
          </div>

          <div class="autosim-picked-section">
            <h3>☀️ Auto-Picked Daytime Outfit</h3>
            <div class="autosim-picked-grid">
              ${pickedDayHtml || '<span class="tiny-text muted-text">No clothes equipped</span>'}
            </div>
          </div>

          ${
            step.sleepItems.length > 0
              ? `<div class="autosim-picked-section">
                  <h3>🌙 Sleepwear</h3>
                  <div class="autosim-picked-grid">${pickedSleepHtml}</div>
                </div>`
              : ''
          }

          ${
            step.notes.length > 0
              ? `<div class="autosim-notes-list">
                  ${step.notes.map((n) => `<div class="tiny-text">${escapeHtml(n)}</div>`).join('')}
                </div>`
              : ''
          }

          ${
            step.failed
              ? `<div class="autosim-fail-actions">
                  <button type="button" class="btn btn-primary btn-xs" id="autosim-fail-edit-bag">🧳 Pack More Clothes</button>
                  <button type="button" class="btn btn-step btn-xs" id="autosim-fail-edit-rules">🔧 Adjust Comfort Rules</button>
                </div>`
              : ''
          }
        </aside>
      </div>
    `;
  }

  private renderAutoSimReport(report: AutoSimReport): string {
    const fillPct = Math.min(100, Math.round((report.volumePoints / 140) * 100));

    let tabBodyHtml = '';

    if (this.autoSimReportTab === 'summary') {
      const unusedHtml =
        report.unusedItems.length > 0
          ? report.unusedItems
              .map(
                (item) => `
                  <div class="autosim-picked-chip is-unused">
                    ${renderGarmentIcon(item)}
                    <span>${escapeHtml(item.name)}</span>
                  </div>
                `
              )
              .join('')
          : '<div class="autosim-zero-waste">🎉 Zero unused clothes! Every single item in your suitcase pulled its weight.</div>';

      const mvpHtml = report.usedItems
        .slice(0, 8)
        .map(
          ({ item, wears }) => `
            <div class="autosim-mvp-row">
              <div class="autosim-mvp-left">
                ${renderGarmentIcon(item)}
                <span>${escapeHtml(item.name)}</span>
              </div>
              <span class="mono-text tiny-text"><strong>${wears}x</strong></span>
            </div>
          `
        )
        .join('');

      const tipsHtml = report.optimizationTips
        .map((tip) => `<div class="autosim-tip-item">${escapeHtml(tip)}</div>`)
        .join('');

      tabBodyHtml = `
        <div class="autosim-report-grid">
          <section class="autosim-report-card">
            <h3>🧳 Luggage Size Report</h3>
            <div class="luggage-tier-banner tier-${report.luggageTier.id}">
              <span class="luggage-tier-icon">${report.luggageTier.icon}</span>
              <div>
                <strong>${escapeHtml(report.luggageTier.label)}</strong>
                <div class="tiny-text muted-text">${report.totalPacked} items · ${report.volumePoints} vol pts · ${report.washDaysUsed} wash ${report.washDaysUsed === 1 ? 'day' : 'days'} (max ${report.maxDaysBetweenWashes}d streak)</div>
              </div>
            </div>
            <div class="warmth-bar-track">
              <div class="warmth-bar-fill ${report.luggageTier.id === 'oversized' || report.luggageTier.id === 'checked_lg' ? 'is-warn' : 'is-good'}" style="width: ${fillPct}%"></div>
            </div>
            <p class="tiny-text muted-text">${escapeHtml(report.luggageTier.summary)}</p>

            <h3>💡 Is Your Loadout Optimal?</h3>
            <div class="autosim-tips-list">
              ${tipsHtml}
            </div>

            <h3>🏆 Most-Worn MVPs</h3>
            <div class="autosim-mvp-list">
              ${mvpHtml || '<span class="tiny-text muted-text">No items worn yet.</span>'}
            </div>
          </section>

          <section class="autosim-report-card">
            <div class="autosim-col-head">
              <h3>📦 Extra / Unused Clothes (${report.unusedItems.length})</h3>
              ${
                report.unusedItems.length > 0
                  ? `<button type="button" class="btn btn-primary btn-xs" id="autosim-unpack-unused-btn">🗑️ Unpack All Unused (${report.unusedItems.length})</button>`
                  : ''
              }
            </div>
            <p class="tiny-text muted-text">
              ${
                report.passed
                  ? 'These packed items were never worn during the 24-day simulation — unpack them to shrink your suitcase!'
                  : 'Items left untouched before the simulation failed.'
              }
            </p>
            <div class="autosim-picked-grid">
              ${unusedHtml}
            </div>
          </section>
        </div>
      `;
    } else if (this.autoSimReportTab === 'history') {
      const historyRowsHtml = report.steps
        .map((s) => {
          const dayTags =
            s.daytimeItems.length > 0
              ? s.daytimeItems.map((i) => `<span class="log-item-tag">${escapeHtml(i.name)}</span>`).join(' ')
              : '<span class="muted-text">—</span>';
          const sleepTags =
            s.sleepItems.length > 0
              ? s.sleepItems.map((i) => `<span class="log-item-tag">${escapeHtml(i.name)}</span>`).join(' ')
              : '<span class="muted-text">—</span>';
          const laundryCell = s.failed
            ? `<span class="meta-pill pill-danger">❌ ${escapeHtml(s.missingSlotLabel ?? 'Failed')}</span>`
            : s.washToday
              ? '<span class="meta-pill pill-laundry">🧺 WASH DONE</span>'
              : '<span class="muted-text">—</span>';
          return `
            <tr class="${s.washToday ? 'is-wash-row' : ''} ${s.failed ? 'is-fail-row' : ''}">
              <td class="mono-text"><strong>D${s.day.dayNumber}</strong> ${escapeHtml(formatDateShort(s.day.date))}</td>
              <td>
                <strong>${escapeHtml(s.locationName)}</strong>
                <span class="temp-band-pill band-${s.bandId}">${s.bandIcon} ${s.bandLabel}</span>
              </td>
              <td>${dayTags}</td>
              <td>${sleepTags}</td>
              <td>${laundryCell}</td>
            </tr>
          `;
        })
        .join('');

      tabBodyHtml = `
        <section class="autosim-report-card autosim-full-card">
          <div class="autosim-col-head">
            <h3>📅 Simulated Day-by-Day Outfit &amp; Laundry History</h3>
            <span class="tiny-text muted-text">${report.washDaysUsed} laundry ${report.washDaysUsed === 1 ? 'day' : 'days'} · Longest stretch: ${report.maxDaysBetweenWashes} days</span>
          </div>
          <div class="log-table-wrap">
            <table class="log-table">
              <thead>
                <tr>
                  <th>Day</th>
                  <th>City &amp; Weather</th>
                  <th>☀️ Daytime Worn</th>
                  <th>🌙 Sleepwear</th>
                  <th>🧺 Laundry</th>
                </tr>
              </thead>
              <tbody>${historyRowsHtml}</tbody>
            </table>
          </div>
        </section>
      `;
    } else {
      const groups = groupChecklistItems(report);
      const plainText = formatAutoSimChecklistText(report);
      const washDays = report.steps.filter((s) => s.washToday);

      const checklistGroupsHtml = groups
        .map(
          (g) => `
            <div class="checklist-group">
              <h4>${escapeHtml(g.categoryLabel)} (${g.totalItems})</h4>
              <ul class="checklist-ul">
                ${g.entries
                  .map((e) => {
                    const checked = this.checkedChecklistIds.has(e.key);
                    const metaText =
                      e.usedCount === 0
                        ? 'Unused'
                        : e.unusedCount > 0
                          ? `${e.usedCount} used · ${e.unusedCount} extra`
                          : `worn ${e.totalWears}x`;
                    return `
                      <li class="checklist-li ${checked ? 'is-checked' : ''} ${e.usedCount === 0 ? 'is-unused-line' : ''}">
                        <label>
                          <input type="checkbox" data-check-item="${escapeHtml(e.key)}" ${checked ? 'checked' : ''} />
                          <span><strong>${e.count}</strong> ${escapeHtml(e.label)}</span>
                        </label>
                        <span class="mono-text tiny-text ${e.unusedCount > 0 ? 'stat-warn' : 'muted-text'}">
                          ${metaText}
                        </span>
                      </li>
                    `;
                  })
                  .join('')}
              </ul>
            </div>
          `
        )
        .join('');

      tabBodyHtml = `
        <div class="autosim-report-grid">
          <section class="autosim-report-card">
            <div class="autosim-col-head">
              <h3>✅ Interactive Packing Checklist (${report.totalPacked} items)</h3>
              <button type="button" class="btn btn-primary btn-xs" id="autosim-copy-checklist-btn">📋 Copy Text List</button>
            </div>
            <div class="checklist-groups-wrap">
              ${checklistGroupsHtml}
            </div>
          </section>

          <section class="autosim-report-card">
            <div class="autosim-col-head">
              <h3>📝 Plain-Text Export &amp; Wash Schedule</h3>
              <span class="tiny-text muted-text">${washDays.length} wash ${washDays.length === 1 ? 'night' : 'nights'}</span>
            </div>
            <pre class="checklist-plaintext-box">${escapeHtml(plainText)}</pre>
          </section>
        </div>
      `;
    }

    return `
      <div class="autosim-report-wrap">
        <div class="autosim-report-hero ${report.passed ? 'is-pass' : 'is-fail'}">
          <div class="autosim-grade-stamp grade-${report.grade.toLowerCase()}">${report.grade}</div>
          <div class="autosim-hero-copy">
            <h2>${report.passed ? `✅ Survived All ${report.totalDays} Days!` : `❌ Failed on Day ${report.failedStep?.day.dayNumber} of ${report.totalDays}`}</h2>
            <p>${escapeHtml(report.gradeSummary)}</p>
          </div>
          <div class="autosim-hero-actions">
            <div class="game-stage-tabs">
              <button type="button" class="game-tab-btn ${this.autoSimReportTab === 'summary' ? 'is-active' : ''}" data-report-tab="summary">📊 Summary</button>
              <button type="button" class="game-tab-btn ${this.autoSimReportTab === 'history' ? 'is-active' : ''}" data-report-tab="history">📅 Day History</button>
              <button type="button" class="game-tab-btn ${this.autoSimReportTab === 'checklist' ? 'is-active' : ''}" data-report-tab="checklist">✅ Checklist</button>
            </div>
            <button type="button" class="btn btn-primary btn-xs" id="autosim-rerun-btn">🔄 Re-Run</button>
            <button type="button" class="btn btn-step btn-xs" id="autosim-back-setup">🔧 Rules</button>
            <button type="button" class="btn btn-step btn-xs" id="autosim-edit-bag-btn">🧳 Bag</button>
          </div>
        </div>

        ${tabBodyHtml}
      </div>
    `;
  }

  private renderHistoryStage(sim: ReturnType<PackingSimulatorView['simulateTrip']>): string {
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
            <button class="mode-btn ${this.logTab === 'days' ? 'is-active' : ''}" data-log-tab="days">Day-by-Day</button>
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
                      <th>🔄 2nd</th>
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
      this.showToast(`🔒 ${item.name} cannot be re-worn! Pick another swatch or toggle 🧺 Wash.`);
      return;
    }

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
    this.lastEquippedItemId = itemId;
    this.removingAnim = false;
    this.saveState();
    this.render();
    window.setTimeout(() => {
      if (this.lastEquippedItemId === itemId) {
        this.lastEquippedItemId = null;
      }
    }, 420);
  }

  private bindEvents(sim: ReturnType<PackingSimulatorView['simulateTrip']>): void {
    this.container.querySelector('#game-exit-btn')?.addEventListener('click', () => {
      this.stopAutoSimTimer();
      this.onExitToTrip?.();
    });
    this.container.querySelector('#stage-pack-btn')?.addEventListener('click', () => {
      this.stopAutoSimTimer();
      this.stage = 'pack';
      this.render();
    });
    this.container.querySelector('#stage-wizard-btn')?.addEventListener('click', () => {
      this.stopAutoSimTimer();
      this.stage = 'wizard';
      this.render();
    });
    this.container.querySelector('#stage-autosim-btn')?.addEventListener('click', () => {
      this.stopAutoSimTimer();
      this.stage = 'autosim';
      if (this.autoSimPhase === 'running') {
        this.autoSimPhase = 'setup';
      }
      this.render();
    });
    this.container.querySelector('#stage-log-btn')?.addEventListener('click', () => {
      this.stopAutoSimTimer();
      this.stage = 'log';
      this.render();
    });
    this.container.querySelector('#go-to-wizard-btn')?.addEventListener('click', () => {
      this.stopAutoSimTimer();
      this.stage = 'wizard';
      this.render();
    });
    this.container.querySelector('#go-to-autosim-btn')?.addEventListener('click', () => {
      this.stopAutoSimTimer();
      this.stage = 'autosim';
      this.autoSimPhase = 'setup';
      this.render();
    });

    this.container.querySelectorAll<HTMLElement>('[data-zone-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.zoneFilter = btn.dataset.zoneTab as BodyZoneTab;
        this.render();
      });
    });

    this.container.querySelectorAll<HTMLElement>('[data-jump-zone]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const zone = btn.dataset.jumpZone as BodyZoneTab;
        if (zone) {
          this.zoneFilter = zone;
          this.render();
        }
      });
    });

    this.container.querySelectorAll<HTMLElement>('[data-pick-variant]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const [stackId, itemId] = btn.dataset.pickVariant!.split('|');
        this.selectedVariantByStack.set(stackId, itemId);
        this.render();
      });
    });

    this.container.querySelector('#pack-reset-btn')?.addEventListener('click', () => {
      this.state = this.buildDefaultState();
      this.saveState();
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

    const CLONE_PALETTE = [
      '#264653',
      '#2A9D8F',
      '#457B9D',
      '#588157',
      '#6B7280',
      '#7F2A3C',
      '#C85A32',
      '#374151',
      '#1D3557',
      '#4A5568',
      '#9B2C2C',
      '#0F766E'
    ];

    this.container
      .querySelector<HTMLFormElement>('#add-suitcase-item-form')
      ?.addEventListener('submit', (e) => {
        e.preventDefault();
        const fd = new FormData(e.target as HTMLFormElement);
        const name = String(fd.get('name') || '').trim();
        const category = String(fd.get('category') || 'tops') as PackingCategory;
        const color = String(fd.get('color') || '#2B507A');
        const qty = Math.max(1, Math.min(20, Number(fd.get('qty')) || 1));
        const noRewear = category === 'underwear' || category === 'socks';
        if (!name) return;

        for (let k = 0; k < qty; k++) {
          const id = `item-${Date.now()}-${k}-${Math.random().toString(36).slice(2, 6)}`;
          const variantColor = k === 0 ? color : CLONE_PALETTE[(k - 1) % CLONE_PALETTE.length];
          this.state.items.push({
            id,
            name: qty > 1 ? `${name} #${k + 1}` : name,
            category,
            shape: defaultShapeForCategory(category),
            color: variantColor,
            maxWears: noRewear ? 1 : 3,
            noRewear,
            warmth: category === 'outerwear' ? 4 : category === 'thermals' ? 3 : category === 'tops' || category === 'bottoms' ? 2 : 0,
            requiresSocks: category === 'footwear_gear',
            tempHint: 'any',
            packed: true
          });
        }
        this.saveState();
        this.render();
      });

    // Bulk Pack All / Unpack All visible in current zone tab
    this.container.querySelector('#pack-all-visible-btn')?.addEventListener('click', () => {
      this.state.items.forEach((item) => {
        if (item.packed === false && (this.zoneFilter === 'all' || itemBodyZone(item) === this.zoneFilter)) {
          item.packed = true;
        }
      });
      this.saveState();
      this.render();
    });

    this.container.querySelector('#unpack-all-visible-btn')?.addEventListener('click', () => {
      this.state.items.forEach((item) => {
        if (item.packed !== false && (this.zoneFilter === 'all' || itemBodyZone(item) === this.zoneFilter)) {
          item.packed = false;
        }
      });
      this.saveState();
      this.render();
    });

    // Pack 1 / Pack entire stack from Closet
    this.container.querySelectorAll<HTMLElement>('[data-pack-one]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const item = this.state.items.find((i) => i.id === btn.dataset.packOne);
        if (!item) return;
        item.packed = true;
        this.saveState();
        this.render();
      });
    });

    this.container.querySelectorAll<HTMLElement>('[data-pack-stack]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const stackKey = btn.dataset.packStack!;
        this.state.items.forEach((item) => {
          if (item.packed === false && stackGroupMeta(item).key === stackKey) {
            item.packed = true;
          }
        });
        this.saveState();
        this.render();
      });
    });

    // Clone a fresh color-variant copy directly from Closet into Suitcase
    const cloneVariantIntoSuitcase = (stackKey: string, templateId: string) => {
      const tpl = this.state.items.find((i) => i.id === templateId);
      if (!tpl) return;
      const sameCount = this.state.items.filter((i) => stackGroupMeta(i).key === stackKey).length;
      const nextColor = CLONE_PALETTE[sameCount % CLONE_PALETTE.length];
      const meta = stackGroupMeta(tpl);
      this.state.items.push({
        ...tpl,
        id: `${tpl.shape}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        name: `${meta.title} #${sameCount + 1}`,
        color: nextColor,
        packed: true
      });
    };

    this.container.querySelectorAll<HTMLElement>('[data-clone-to-suitcase]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const [stackKey, templateId] = btn.dataset.cloneToSuitcase!.split('|');
        cloneVariantIntoSuitcase(stackKey, templateId);
        this.saveState();
        this.render();
      });
    });

    // Unpack 1 from Suitcase
    this.container.querySelectorAll<HTMLElement>('[data-unpack-one]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const item = this.state.items.find((i) => i.id === btn.dataset.unpackOne);
        if (!item) return;
        item.packed = false;
        this.saveState();
        this.render();
      });
    });

    // Pack 1 more into Suitcase (pulls from Closet if available, or clones a fresh color variant)
    this.container.querySelectorAll<HTMLElement>('[data-pack-more]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const [stackKey, templateId] = btn.dataset.packMore!.split('|');
        const fromCloset = this.state.items.find(
          (i) => i.packed === false && stackGroupMeta(i).key === stackKey
        );
        if (fromCloset) {
          fromCloset.packed = true;
        } else {
          cloneVariantIntoSuitcase(stackKey, templateId);
        }
        this.saveState();
        this.render();
      });
    });

    // Tap tile to pack/unpack in Stage 1
    this.container.querySelectorAll<HTMLElement>('[data-move-item]').forEach((tile) => {
      tile.addEventListener('click', (e) => {
        if ((e.target as HTMLElement).closest('[data-pick-variant], .tile-qty-bar')) return;
        const item = this.state.items.find((i) => i.id === tile.dataset.moveItem);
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

    // Tap tile to equip/unequip in Stage 2
    this.container.querySelectorAll<HTMLElement>('[data-quick-toggle]').forEach((tile) => {
      tile.addEventListener('click', (e) => {
        if ((e.target as HTMLElement).closest('[data-pick-variant]')) return;
        const [date, slot, itemId] = tile.dataset.quickToggle!.split('|') as [
          string,
          'daytime' | 'change' | 'sleep',
          string
        ];
        const plan = this.state.days[date];
        if (!plan) return;
        if (plan[slot].includes(itemId)) {
          plan[slot] = plan[slot].filter((x) => x !== itemId);
          this.lastEquippedItemId = null;
          this.removingAnim = true;
          this.saveState();
          this.render();
          window.setTimeout(() => {
            this.removingAnim = false;
          }, 320);
        } else {
          this.tryAssignToSlot(date, slot, itemId, sim);
        }
      });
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
          if ((e.target as HTMLElement).closest('[data-pick-variant], input, select')) return;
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
          }, 140);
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

      card.addEventListener('touchend', (e) => {
        if (dragging && lastHoveredZone && itemId) {
          e.preventDefault();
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

    // Forward / Back level navigation
    const goPrev = () => {
      if (this.wizardDayIndex > 0) {
        this.wizardDayIndex--;
        this.activeTargetSlot = 'daytime';
        this.lastEquippedItemId = null;
        this.removingAnim = false;
        this.render();
      }
    };
    const goNext = () => {
      if (this.wizardDayIndex < this.data.days.length - 1) {
        const currentDay = this.data.days[this.wizardDayIndex];
        const completion = this.getDayCompletion(currentDay);
        if (!completion.canAdvance) {
          if (completion.daytimeOk && !completion.sleepOk && this.activeTargetSlot !== 'sleep') {
            this.activeTargetSlot = 'sleep';
            this.zoneFilter = 'top';
          } else if (!completion.daytimeOk && this.activeTargetSlot !== 'daytime') {
            this.activeTargetSlot = 'daytime';
          }
          this.showToast(`🔒 ${completion.missingReason}`);
          return;
        }
        this.wizardDayIndex++;
        this.activeTargetSlot = 'daytime';
        this.lastEquippedItemId = null;
        this.removingAnim = false;
        this.render();
      }
    };

    this.container.querySelector('#wiz-prev-day')?.addEventListener('click', goPrev);
    this.container.querySelector('#wiz-next-day')?.addEventListener('click', goNext);
    this.container.querySelector('#level-next-cta')?.addEventListener('click', goNext);
    this.container.querySelector('#level-goto-sleep-cta')?.addEventListener('click', () => {
      this.activeTargetSlot = 'sleep';
      this.zoneFilter = 'top';
      this.render();
    });
    this.container.querySelector('#level-goto-day-cta')?.addEventListener('click', () => {
      this.activeTargetSlot = 'daytime';
      this.render();
    });
    this.container.querySelector('#level-finish-cta')?.addEventListener('click', () => {
      this.stage = 'log';
      this.render();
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
        this.lastEquippedItemId = null;
        this.removingAnim = true;
        this.saveState();
        this.render();
        window.setTimeout(() => {
          this.removingAnim = false;
        }, 320);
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

    // Auto-Sim Mode Event Bindings
    this.container.querySelectorAll<HTMLElement>('[data-rule-top]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [band, val] = btn.dataset.ruleTop!.split('|') as [TempBandId, ComfortTopPref];
        this.comfortProfile[band].top = val;
        this.saveAutoSimRules();
        this.render();
      });
    });
    this.container.querySelectorAll<HTMLElement>('[data-rule-bottom]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [band, val] = btn.dataset.ruleBottom!.split('|') as [TempBandId, ComfortBottomPref];
        this.comfortProfile[band].bottom = val;
        this.saveAutoSimRules();
        this.render();
      });
    });
    this.container.querySelectorAll<HTMLElement>('[data-rule-layer]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [band, layer] = btn.dataset.ruleLayer!.split('|') as [
          TempBandId,
          'fleece' | 'rain_jacket' | 'puffer'
        ];
        const list = this.comfortProfile[band].outerwear;
        if (list.includes(layer)) {
          this.comfortProfile[band].outerwear = list.filter((l) => l !== layer);
        } else {
          this.comfortProfile[band].outerwear = [...list, layer];
        }
        this.saveAutoSimRules();
        this.render();
      });
    });
    this.container.querySelectorAll<HTMLElement>('[data-rule-thermals]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const band = btn.dataset.ruleThermals as TempBandId;
        this.comfortProfile[band].thermals = !this.comfortProfile[band].thermals;
        this.saveAutoSimRules();
        this.render();
      });
    });
    this.container.querySelectorAll<HTMLElement>('[data-rule-foot]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [band, val] = btn.dataset.ruleFoot!.split('|') as [TempBandId, ComfortFootwearPref];
        this.comfortProfile[band].footwear = val;
        this.saveAutoSimRules();
        this.render();
      });
    });
    this.container.querySelectorAll<HTMLElement>('[data-rule-hat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [band, val] = btn.dataset.ruleHat!.split('|') as [TempBandId, ComfortHeadgearPref];
        this.comfortProfile[band].headgear = val;
        this.saveAutoSimRules();
        this.render();
      });
    });
    this.container.querySelectorAll<HTMLElement>('[data-laundry-policy]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.autoLaundryPolicy = btn.dataset.laundryPolicy as AutoLaundryPolicy;
        this.saveAutoSimRules();
        this.render();
      });
    });

    this.container.querySelector('#autosim-reset-rules')?.addEventListener('click', () => {
      this.comfortProfile = JSON.parse(JSON.stringify(DEFAULT_COMFORT_PROFILE));
      this.autoLaundryPolicy = 'every_available';
      this.saveAutoSimRules();
      this.render();
    });

    this.container.querySelector('#autosim-start-btn')?.addEventListener('click', () => {
      this.startAutoSim();
    });
    this.container.querySelector('#autosim-rerun-btn')?.addEventListener('click', () => {
      this.startAutoSim();
    });
    this.container.querySelector('#autosim-back-setup')?.addEventListener('click', () => {
      this.stopAutoSimTimer();
      this.autoSimPhase = 'setup';
      this.render();
    });
    this.container.querySelector('#autosim-fail-edit-rules')?.addEventListener('click', () => {
      this.stopAutoSimTimer();
      this.autoSimPhase = 'setup';
      this.render();
    });
    const goEditBag = () => {
      this.stopAutoSimTimer();
      this.autoSimPhase = 'setup';
      this.stage = 'pack';
      this.render();
    };
    this.container.querySelector('#autosim-edit-bag-btn')?.addEventListener('click', goEditBag);
    this.container.querySelector('#autosim-fail-edit-bag')?.addEventListener('click', goEditBag);

    this.container.querySelector('#autosim-toggle-pause')?.addEventListener('click', () => {
      this.autoSimPaused = !this.autoSimPaused;
      if (this.autoSimPaused) {
        this.stopAutoSimTimer();
      } else {
        this.scheduleAutoSimTick();
      }
      this.render();
    });

    this.container.querySelectorAll<HTMLElement>('[data-sim-speed]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.autoSimSpeedMs = Number(btn.dataset.simSpeed) || 900;
        this.render();
        if (!this.autoSimPaused) {
          this.scheduleAutoSimTick();
        }
      });
    });

    this.container.querySelector('#autosim-skip-report')?.addEventListener('click', () => {
      this.stopAutoSimTimer();
      this.autoSimPhase = 'report';
      this.render();
    });

    this.container.querySelector('#autosim-unpack-unused-btn')?.addEventListener('click', () => {
      if (!this.autoSimReport) return;
      const unusedIds = new Set(this.autoSimReport.unusedItems.map((i) => i.id));
      this.state.items.forEach((item) => {
        if (unusedIds.has(item.id)) {
          item.packed = false;
        }
      });
      this.saveState();
      this.showToast(`🧳 Unpacked ${unusedIds.size} unused items! Re-running simulation...`);
      this.startAutoSim();
    });

    this.container.querySelectorAll<HTMLElement>('[data-report-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.autoSimReportTab = btn.dataset.reportTab as 'summary' | 'history' | 'checklist';
        this.render();
      });
    });

    this.container.querySelectorAll<HTMLInputElement>('[data-check-item]').forEach((cb) => {
      cb.addEventListener('change', () => {
        const id = cb.dataset.checkItem!;
        if (cb.checked) {
          this.checkedChecklistIds.add(id);
        } else {
          this.checkedChecklistIds.delete(id);
        }
        this.render();
      });
    });

    this.container.querySelector('#autosim-copy-checklist-btn')?.addEventListener('click', async () => {
      if (!this.autoSimReport) return;
      const text = formatAutoSimChecklistText(this.autoSimReport);
      try {
        await navigator.clipboard.writeText(text);
        this.showToast('📋 Packing checklist copied to clipboard!');
      } catch {
        this.showToast('Select and copy the text list on the right.');
      }
    });
  }
}
