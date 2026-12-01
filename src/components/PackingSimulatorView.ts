import type {
  DayOutfitPlan,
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
  formatDateRange,
  formatDateShort,
  formatDayOfWeek,
  formatTemp,
  laundryAvailabilityLabel,
  type TempBandInfo
} from '../utils/formatters';

const STORAGE_KEY = 'downunder_packing_state_v2';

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

const CATEGORY_LABELS: { id: PackingCategory; label: string; icon: string }[] = [
  { id: 'tops', label: 'Tops', icon: '👕' },
  { id: 'bottoms', label: 'Bottoms', icon: '👖' },
  { id: 'outerwear', label: 'Outerwear', icon: '🧥' },
  { id: 'sleepwear', label: 'Sleepwear', icon: '🌙' },
  { id: 'swim_active', label: 'Swim', icon: '🩳' },
  { id: 'underwear_socks', label: 'Underwear & Socks', icon: '🧦' },
  { id: 'footwear_gear', label: 'Shoes & Gear', icon: '🥾' }
];

export class PackingSimulatorView {
  private container: HTMLElement;
  private data: LoadedTripData;
  private settings: UserSettings;

  private starterItems: PackingItem[] = [];
  private changeDayHints: Record<string, string> = {};
  private state: PackingState = { items: [], days: {} };
  private weatherByDate = new Map<string, { maxC: number; minC: number; band: TempBandInfo }>();

  private stage: 'pack' | 'wizard' = 'pack';
  private wizardDayIndex = 0;
  private activeTargetSlot: 'daytime' | 'change' | 'sleep' = 'daytime';
  private categoryFilter: PackingCategory | 'all' = 'all';
  private logTab: 'days' | 'items' = 'days';
  private toastMessage: string | null = null;
  private initialized = false;

  constructor(container: HTMLElement, data: LoadedTripData, settings: UserSettings) {
    this.container = container;
    this.data = data;
    this.settings = settings;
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
        this.starterItems = (json.items ?? []).map((i) => ({
          ...i,
          packed: i.packed !== false,
          noRewear: i.noRewear || i.category === 'underwear_socks',
          maxWears: i.noRewear || i.category === 'underwear_socks' ? 1 : i.maxWears
        }));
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
    return Boolean(item.noRewear || item.category === 'underwear_socks');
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

  private autoDressSingleDay(
    dayIdx: number,
    wearsBefore: Map<string, number>
  ): void {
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
      if (candidates.length === 0) return null;

      const valid = candidates.filter((item) => {
        const w = wears.get(item.id) ?? 0;
        // Strictly block re-wearing underwear & socks!
        if (this.isNoRewear(item) && w >= 1) return false;
        return true;
      });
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
    const isColdDay = bandId === 'cold' || bandId === 'cooler';
    const isWarmDay = bandId === 'warm';

    const topHints = isWarmDay ? ['warm', 'any'] : isColdDay ? ['cold', 'cool', 'any'] : ['cool', 'any'];
    const botHints = isWarmDay ? ['warm', 'any'] : bandId === 'cold' ? ['cold', 'any'] : ['any', 'cool'];

    const daytime: string[] = [];
    const change: string[] = [];
    const sleep: string[] = [];

    if (isSwimDay) {
      const swim = pickBest((i) => i.category === 'swim_active', ['warm', 'any']);
      if (swim) { daytime.push(swim.id); recordWear(swim.id); }
      const tee = pickBest((i) => i.category === 'tops', ['warm', 'any']);
      if (tee) { daytime.push(tee.id); recordWear(tee.id); }
      const shorts = pickBest((i) => i.category === 'bottoms', ['warm', 'any']);
      if (shorts) { daytime.push(shorts.id); recordWear(shorts.id); }
    } else {
      const top = pickBest((i) => i.category === 'tops', topHints);
      if (top) { daytime.push(top.id); recordWear(top.id); }
      const bot = pickBest((i) => i.category === 'bottoms', botHints);
      if (bot) { daytime.push(bot.id); recordWear(bot.id); }
    }

    if (isColdDay) {
      const out = pickBest(
        (i) => i.category === 'outerwear' && (bandId === 'cold' ? i.tempHint === 'cold' : i.tempHint === 'cool'),
        ['cold', 'cool']
      );
      if (out) { daytime.push(out.id); recordWear(out.id); }
    }
    if (isRainDay) {
      const rain = packed.find(
        (i) => i.category === 'outerwear' && (i.name.toLowerCase().includes('rain') || i.name.toLowerCase().includes('waterproof'))
      );
      if (rain && !daytime.includes(rain.id)) { daytime.push(rain.id); recordWear(rain.id); }
    }

    // Fresh Underwear + Fresh Socks (strictly no re-wear!)
    const und = pickBest(
      (i) => i.category === 'underwear_socks' && i.name.toLowerCase().includes('underwear'),
      ['any']
    );
    if (und) { daytime.push(und.id); recordWear(und.id); }

    const sock = pickBest(
      (i) => i.category === 'underwear_socks' && i.name.toLowerCase().includes('sock'),
      isColdDay ? ['cold', 'any'] : ['any']
    );
    if (sock) { daytime.push(sock.id); recordWear(sock.id); }

    const shoes = packed.find(
      (i) => i.category === 'footwear_gear' && i.name.toLowerCase().includes('shoe')
    );
    if (shoes) { daytime.push(shoes.id); recordWear(shoes.id); }

    if (plan.changeReason || isSwimDay) {
      const niceTop =
        packed.find(
          (i) =>
            i.category === 'tops' &&
            i.name.toLowerCase().includes('smart') &&
            !daytime.includes(i.id) &&
            (wears.get(i.id) ?? 0) < i.maxWears
        ) || pickBest((i) => i.category === 'tops', topHints, new Set(daytime));
      if (niceTop) { change.push(niceTop.id); recordWear(niceTop.id); }

      const changeBot = pickBest((i) => i.category === 'bottoms', ['any', 'cool'], new Set(daytime));
      if (changeBot) { change.push(changeBot.id); recordWear(changeBot.id); }
    }

    if (day.date !== this.data.meta.endDate) {
      const pj = pickBest((i) => i.category === 'sleepwear', ['any']);
      if (pj) { sleep.push(pj.id); recordWear(pj.id); }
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
      [...plan.daytime, ...plan.change, ...plan.sleep].forEach((id) => {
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
  } {
    const itemMap = new Map<string, PackingItem>();
    this.state.items.forEach((i) => itemMap.set(i.id, i));

    const wears = new Map<string, number>();
    const usageCountByItem = new Map<string, number>();
    const dayResults: DaySimulationResult[] = [];
    let totalDirtyAlerts = 0;
    let totalWashDays = 0;
    let dressedDaysCount = 0;

    this.data.days.forEach((day) => {
      const plan = this.state.days[day.date] ?? {
        daytime: [],
        change: [],
        sleep: [],
        washToday: false
      };

      const wearsBeforeDay = new Map(wears);
      let dirtyCount = 0;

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
          const nextWear = (wears.get(id) ?? 0) + 1;
          wears.set(id, nextWear);
          usageCountByItem.set(id, (usageCountByItem.get(id) ?? 0) + 1);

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

    return { dayResults, totalDirtyAlerts, totalWashDays, dressedDaysCount, usageCountByItem };
  }

  public render(): void {
    const sim = this.simulateTrip();
    const packed = this.packedItems();

    const toastHtml = this.toastMessage
      ? `<div class="pack-toast" role="alert">${escapeHtml(this.toastMessage)}</div>`
      : '';

    this.container.innerHTML = `
      <div class="packing-shell">
        <header class="cal-header">
          <div>
            <div class="hero-kicker">
              <span class="stop-chip">🧳 Packing Game &amp; Outfit Wizard</span>
              <span class="mono-text">${escapeHtml(formatDateRange(this.data.meta.startDate, this.data.meta.endDate))}</span>
            </div>
            <h1 class="timeline-title">Pack Your Suitcase &amp; Dress Each Day</h1>
            <p class="muted-text">
              Step 1: Drag clothes from the Closet into your Suitcase. Step 2: Walk day-by-day dragging outfits, sleepwear &amp; swim changes — underwear &amp; socks cannot be re-worn until washed!
            </p>
          </div>
          <div class="timeline-stats">
            <div class="stat-box">
              <span class="stat-val mono-text">${packed.length}</span>
              <span class="stat-label">Packed</span>
            </div>
            <div class="stat-box">
              <span class="stat-val mono-text">${sim.dressedDaysCount}/${this.data.days.length}</span>
              <span class="stat-label">Days Dressed</span>
            </div>
            <div class="stat-box">
              <span class="stat-val mono-text">${sim.totalWashDays}</span>
              <span class="stat-label">Wash Days</span>
            </div>
            <div class="stat-box">
              <span class="stat-val mono-text ${sim.totalDirtyAlerts > 0 ? 'stat-danger' : 'stat-good'}">${sim.totalDirtyAlerts}</span>
              <span class="stat-label">Needs Wash</span>
            </div>
          </div>
        </header>

        <div class="wizard-stage-bar">
          <div class="wizard-steps">
            <button class="wizard-step-btn ${this.stage === 'pack' ? 'is-active' : ''}" id="stage-pack-btn">
              <span class="step-num">1</span> Pack Suitcase (${packed.length} items)
            </button>
            <span class="wizard-arrow">→</span>
            <button class="wizard-step-btn ${this.stage === 'wizard' ? 'is-active' : ''}" id="stage-wizard-btn">
              <span class="step-num">2</span> Day-by-Day Outfit Wizard (Day ${this.wizardDayIndex + 1}/${this.data.days.length})
            </button>
          </div>
          <div class="packing-toolbar-left">
            <button class="btn btn-secondary btn-sm" id="pack-autofill-all-btn">✨ Auto-Dress All 23 Days</button>
            <button class="btn btn-secondary btn-sm" id="pack-export-btn">Export JSON</button>
            <button class="btn btn-ghost btn-sm" id="pack-reset-btn">Reset</button>
          </div>
        </div>

        ${toastHtml}

        ${this.stage === 'pack' ? this.renderPackStage(sim.usageCountByItem) : this.renderWizardStage(sim)}

        ${this.renderBottomLog(sim)}
      </div>
    `;

    this.bindEvents(sim);
  }

  private renderPackStage(usageCountByItem: Map<string, number>): string {
    const closetItems = this.state.items.filter((i) => i.packed === false);
    const suitcaseItems = this.state.items.filter((i) => i.packed !== false);

    const undCount = suitcaseItems.filter(
      (i) => i.category === 'underwear_socks' && i.name.toLowerCase().includes('underwear')
    ).length;
    const sockCount = suitcaseItems.filter(
      (i) => i.category === 'underwear_socks' && i.name.toLowerCase().includes('sock')
    ).length;

    const filterFn = (i: PackingItem) =>
      this.categoryFilter === 'all' || i.category === this.categoryFilter;

    const renderDraggableCard = (item: PackingItem, inSuitcase: boolean) => {
      const noRewear = this.isNoRewear(item);
      const totalUses = usageCountByItem.get(item.id) ?? 0;
      const catMeta = CATEGORY_LABELS.find((c) => c.id === item.category);
      return `
        <div
          class="drag-cloth-card ${inSuitcase ? 'is-packed' : ''}"
          draggable="true"
          data-drag-item="${escapeHtml(item.id)}"
          data-drag-source="${inSuitcase ? 'suitcase' : 'closet'}"
        >
          <div class="drag-card-main">
            <span class="drag-handle" aria-hidden="true">⋮⋮</span>
            <div class="drag-card-text">
              <strong>${catMeta?.icon ?? '👕'} ${escapeHtml(item.name)}</strong>
              <span class="tiny-text muted-text">
                ${noRewear ? '🔒 No re-wear (1x)' : `Max ${item.maxWears}x before wash`}
                ${inSuitcase ? ` · Worn ${totalUses}x on trip` : ''}
              </span>
            </div>
          </div>
          <div class="drag-card-actions">
            ${
              inSuitcase && !noRewear
                ? `<input
                    type="number"
                    min="1"
                    max="30"
                    class="max-wears-input mono-text"
                    data-edit-maxwears="${escapeHtml(item.id)}"
                    value="${item.maxWears}"
                    title="Max wears before washing"
                  />`
                : ''
            }
            <button
              class="btn btn-ghost btn-xs"
              data-move-item="${escapeHtml(item.id)}"
              title="${inSuitcase ? 'Move back to closet' : 'Pack into suitcase'}"
            >
              ${inSuitcase ? '← Unpack' : 'Pack →'}
            </button>
          </div>
        </div>
      `;
    };

    return `
      <div class="pack-cat-tabs">
        <button class="filter-chip ${this.categoryFilter === 'all' ? 'is-active' : ''}" data-cat-tab="all">All Categories</button>
        ${CATEGORY_LABELS.map(
          (c) =>
            `<button class="filter-chip ${this.categoryFilter === c.id ? 'is-active' : ''}" data-cat-tab="${c.id}">${c.icon} ${c.label}</button>`
        ).join('')}
      </div>

      <div class="pack-stage-grid">
        <section class="drop-column closet-zone" data-drop-zone="closet">
          <div class="drop-col-head">
            <div>
              <h2>🏠 Closet &amp; Extra Gear</h2>
              <p class="tiny-text muted-text">Drag items right into your Suitcase (or click Pack →)</p>
            </div>
            <span class="cal-day-chip mono-text">${closetItems.length}</span>
          </div>

          <form id="add-suitcase-item-form" class="add-item-form">
            <input type="text" name="name" placeholder="Add custom clothing item..." required />
            <div class="add-item-row">
              <select name="category">
                ${CATEGORY_LABELS.map((c) => `<option value="${c.id}">${c.icon} ${c.label}</option>`).join('')}
              </select>
              <input type="number" name="maxWears" min="1" max="30" value="2" title="Max wears before wash" />
              <button type="submit" class="btn btn-primary btn-xs">+ Pack</button>
            </div>
          </form>

          <div class="drag-card-list">
            ${
              closetItems.filter(filterFn).length > 0
                ? closetItems.filter(filterFn).map((i) => renderDraggableCard(i, false)).join('')
                : '<div class="drop-empty-hint">Drag items here to unpack them from your suitcase.</div>'
            }
          </div>
        </section>

        <section class="drop-column suitcase-zone" data-drop-zone="suitcase">
          <div class="drop-col-head">
            <div>
              <h2>🧳 Your Suitcase (Starting Loadout)</h2>
              <p class="tiny-text muted-text">
                ${undCount} Underwear · ${sockCount} Socks (strictly 1 wear each before wash)
              </p>
            </div>
            <button class="btn btn-primary btn-sm" id="go-to-wizard-btn">Start Day Wizard →</button>
          </div>

          <div class="drag-card-list">
            ${
              suitcaseItems.filter(filterFn).length > 0
                ? suitcaseItems.filter(filterFn).map((i) => renderDraggableCard(i, true)).join('')
                : '<div class="drop-empty-hint">Drop clothes here to pack your suitcase!</div>'
            }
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
    const gear = day.clothingRequirements ?? [];

    // Day jumper pills (1..23)
    const dayPillsHtml = this.data.days
      .map((d, idx) => {
        const sr = sim.dayResults[idx];
        const isDressed = sr.daytime.length > 0 || sr.sleep.length > 0;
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

    const packed = this.packedItems().filter(
      (i) => this.categoryFilter === 'all' || i.category === this.categoryFilter
    );

    const wardrobeCardsHtml = packed
      .map((item) => {
        const noRewear = this.isNoRewear(item);
        const maxWears = noRewear ? 1 : item.maxWears;
        const priorWears = simDay.wearsBeforeDay.get(item.id) ?? 0;
        const totalTripWears = sim.usageCountByItem.get(item.id) ?? 0;
        const isLockedDirty = noRewear && priorWears >= 1;
        const isOverLimit = !noRewear && priorWears >= maxWears;
        const isUsedToday =
          plan.daytime.includes(item.id) ||
          plan.change.includes(item.id) ||
          plan.sleep.includes(item.id);

        const statusLabel = isLockedDirty
          ? '🔒 Worn 1/1 (Wash Required)'
          : isOverLimit
            ? `⚠️ Dirty (${priorWears}/${maxWears})`
            : priorWears > 0
              ? `Re-wear (${priorWears}/${maxWears})`
              : `Clean (0/${maxWears})`;

        const statusCls = isLockedDirty
          ? 'ward-locked'
          : isOverLimit
            ? 'ward-dirty'
            : priorWears > 0
              ? 'ward-rewear'
              : 'ward-clean';

        const catMeta = CATEGORY_LABELS.find((c) => c.id === item.category);
        const targetSlot = this.activeTargetSlot;
        const targetLabel =
          targetSlot === 'daytime' ? 'Daytime' : targetSlot === 'change' ? '2nd Outfit' : 'Sleep';

        return `
          <div
            class="wardrobe-card ${statusCls} ${isUsedToday ? 'is-worn-today' : ''}"
            draggable="${isLockedDirty ? 'false' : 'true'}"
            data-drag-item="${escapeHtml(item.id)}"
            data-drag-source="wardrobe"
          >
            <div class="ward-card-top">
              <strong>${catMeta?.icon ?? '👕'} ${escapeHtml(item.name)}</strong>
              <span class="mono-text tiny-text ward-total-badge" title="Total times worn on entire trip">
                ${totalTripWears}x total
              </span>
            </div>
            <div class="ward-card-bottom">
              <span class="tiny-text">${statusLabel}</span>
              ${
                !isLockedDirty
                  ? `<button
                      class="btn btn-secondary btn-xs"
                      data-quick-add="${escapeHtml(day.date)}|${targetSlot}|${escapeHtml(item.id)}"
                      title="Tap to add to ${targetLabel}"
                    >+ ${targetLabel}</button>`
                  : ''
              }
            </div>
          </div>
        `;
      })
      .join('');

    const renderSlotChips = (
      badges: SimulatedWearBadge[],
      slot: 'daytime' | 'change' | 'sleep'
    ) => {
      if (badges.length === 0) {
        return `<div class="slot-drop-placeholder">Drag clothes here (or tap a slot &amp; tap + buttons on mobile)</div>`;
      }
      return `
        <div class="wear-chip-list">
          ${badges
            .map((b) => {
              const cls =
                b.status === 'dirty'
                  ? 'wear-dirty'
                  : b.status === 'rewear'
                    ? 'wear-rewear'
                    : 'wear-clean';
              const totalWears = sim.usageCountByItem.get(b.itemId) ?? b.wearNumber;
              return `
                <button
                  class="wear-chip ${cls}"
                  data-remove-wear="${escapeHtml(day.date)}|${slot}|${escapeHtml(b.itemId)}"
                  title="Click to remove from this slot"
                >
                  ${escapeHtml(b.itemName)}
                  <span class="mono-text tiny-text">(${b.wearNumber}/${b.maxWears} · ${totalWears}x)</span>
                  &times;
                </button>
              `;
            })
            .join('')}
        </div>
      `;
    };

    const weatherBadge = wb
      ? `<span class="temp-band-pill band-${wb.band.id}">${wb.band.icon} ${wb.band.label} · ${formatTemp(wb.maxC, unit)} / ${formatTemp(wb.minC, unit)}</span>`
      : '';

    return `
      <div class="wiz-day-strip">
        <button class="btn btn-step" id="wiz-prev-day" ${this.wizardDayIndex === 0 ? 'disabled' : ''}>← Prev Day</button>
        <div class="wiz-day-pills">${dayPillsHtml}</div>
        <button class="btn btn-step" id="wiz-next-day" ${this.wizardDayIndex >= this.data.days.length - 1 ? 'disabled' : ''}>Next Day →</button>
      </div>

      <div class="wizard-workspace-grid">
        <aside class="wizard-wardrobe-col">
          <div class="drop-col-head">
            <div>
              <h2>🧳 Suitcase Wardrobe</h2>
              <p class="tiny-text muted-text">Drag onto a slot — or pick a target below &amp; tap</p>
            </div>
          </div>

          <div class="mobile-slot-selector" role="group" aria-label="Tap-to-add target slot">
            <button class="slot-target-btn ${this.activeTargetSlot === 'daytime' ? 'is-active' : ''}" data-select-target="daytime">☀️ Daytime</button>
            <button class="slot-target-btn ${this.activeTargetSlot === 'change' ? 'is-active' : ''}" data-select-target="change">🔄 2nd Outfit</button>
            <button class="slot-target-btn ${this.activeTargetSlot === 'sleep' ? 'is-active' : ''}" data-select-target="sleep">🌙 Sleep</button>
          </div>

          <div class="pack-cat-tabs compact">
            <button class="filter-chip ${this.categoryFilter === 'all' ? 'is-active' : ''}" data-cat-tab="all">All</button>
            ${CATEGORY_LABELS.map(
              (c) =>
                `<button class="filter-chip ${this.categoryFilter === c.id ? 'is-active' : ''}" data-cat-tab="${c.id}" title="${c.label}">${c.icon}</button>`
            ).join('')}
          </div>

          <div class="wardrobe-card-list">
            ${wardrobeCardsHtml}
          </div>
        </aside>

        <section class="wizard-day-stage">
          <div class="pack-day-card ${simDay.washToday ? 'is-wash-day' : ''} ${simDay.dirtyCount > 0 ? 'has-dirty-alert' : ''}">
            <div class="pack-day-head">
              <div class="pack-day-title-group">
                <span class="mono-text pack-date-pill">${escapeHtml(formatDayOfWeek(day.date, 'long'))}, ${escapeHtml(formatDateShort(day.date))}</span>
                <span class="cal-day-chip">Day ${day.dayNumber} of ${this.data.days.length}</span>
                <strong>📍 ${escapeHtml(loc?.name ?? day.locationId)}</strong>
                ${weatherBadge}
              </div>
              <div class="wiz-day-actions">
                <button class="btn btn-secondary btn-xs" id="wiz-autodress-today">✨ Auto-Dress Today</button>
              </div>
            </div>

            <p class="small-text muted-text" style="margin: 0;"><strong>${escapeHtml(day.title)}</strong> — ${escapeHtml(day.summary)}</p>

            ${
              gear.length > 0
                ? `<div class="pack-day-needs"><strong>🧥 Tour Clothing Needs:</strong> ${escapeHtml(gear.join(' • '))}</div>`
                : ''
            }

            <div class="wizard-drop-slots">
              <div class="outfit-drop-zone ${this.activeTargetSlot === 'daytime' ? 'is-target-active' : ''}" data-outfit-drop="${escapeHtml(day.date)}|daytime" data-select-target="daytime">
                <div class="outfit-slot-head">
                  <span>☀️ Daytime Outfit</span>
                  <span class="tiny-text muted-text">${simDay.daytime.length} items</span>
                </div>
                ${renderSlotChips(simDay.daytime, 'daytime')}
              </div>

              <div class="outfit-drop-zone ${plan.changeReason ? 'is-change-recommended' : ''} ${this.activeTargetSlot === 'change' ? 'is-target-active' : ''}" data-outfit-drop="${escapeHtml(day.date)}|change" data-select-target="change">
                <div class="outfit-slot-head">
                  <span>🔄 2nd Outfit / Change (Swim / Evening)</span>
                  <span class="tiny-text muted-text">${simDay.change.length} items</span>
                </div>
                ${plan.changeReason ? `<div class="change-reason-note">Recommended today: ${escapeHtml(plan.changeReason)}</div>` : ''}
                ${renderSlotChips(simDay.change, 'change')}
              </div>

              <div class="outfit-drop-zone ${this.activeTargetSlot === 'sleep' ? 'is-target-active' : ''}" data-outfit-drop="${escapeHtml(day.date)}|sleep" data-select-target="sleep">
                <div class="outfit-slot-head">
                  <span>🌙 Sleepwear</span>
                  <span class="tiny-text muted-text">${simDay.sleep.length} items</span>
                </div>
                ${renderSlotChips(simDay.sleep, 'sleep')}
              </div>
            </div>

            <div class="wiz-wash-bar">
              <label class="wash-toggle-btn ${simDay.washToday ? 'is-checked' : ''}">
                <input type="checkbox" data-toggle-wash="${escapeHtml(day.date)}" ${simDay.washToday ? 'checked' : ''} />
                <span>🧺 ${simDay.washToday ? 'Washing Clothes After Today (All Dirty Items Reset to 0 Wears!)' : 'Wash Clothes After Today'}</span>
              </label>
              <span class="tiny-text muted-text">
                ${loc ? `${laundryAvailabilityLabel(loc.laundry.status)} — ${escapeHtml(loc.laundry.details)}` : ''}
              </span>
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
          <tr class="log-row ${idx === this.wizardDayIndex && this.stage === 'wizard' ? 'is-active-row' : ''}" data-log-jump="${idx}">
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
        const catMeta = CATEGORY_LABELS.find((c) => c.id === item.category);
        return `
          <tr>
            <td><strong>${catMeta?.icon ?? '👕'} ${escapeHtml(item.name)}</strong></td>
            <td>${escapeHtml(catMeta?.label ?? item.category)}</td>
            <td class="mono-text"><strong>${total} ${total === 1 ? 'time' : 'times'}</strong></td>
            <td>${noRewear ? '<span class="meta-pill pill-warn">🔒 No Re-wear (1x)</span>' : `<span class="meta-pill pill-neutral">Up to ${item.maxWears}x / wash</span>`}</td>
            <td>${total === 0 ? '<span class="meta-pill pill-danger">Unused — leave at home?</span>' : '<span class="meta-pill pill-good">Packed &amp; Used ✓</span>'}</td>
          </tr>
        `;
      })
      .join('');

    return `
      <section class="packing-log-section">
        <div class="packing-log-head">
          <h2>📋 Trip Packing &amp; Wear Log</h2>
          <div class="mode-switch">
            <button class="mode-btn ${this.logTab === 'days' ? 'is-active' : ''}" data-log-tab="days">Day-by-Day Outfit Log</button>
            <button class="mode-btn ${this.logTab === 'items' ? 'is-active' : ''}" data-log-tab="items">Clothing Wear Counts (${packed.length})</button>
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
                      <th>☀️ Daytime Outfit</th>
                      <th>🔄 2nd Outfit / Change</th>
                      <th>🌙 Sleepwear</th>
                      <th>🧺 Wash</th>
                    </tr>
                  </thead>
                  <tbody>${dayRowsHtml}</tbody>
                </table>`
              : `<table class="log-table">
                  <thead>
                    <tr>
                      <th>Article of Clothing</th>
                      <th>Category</th>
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

    // Enforce strict no-rewear rule for Underwear & Socks
    const priorWears = simDay.wearsBeforeDay.get(itemId) ?? 0;
    const alreadyWornToday =
      plan.daytime.includes(itemId) || plan.change.includes(itemId) || plan.sleep.includes(itemId);

    if (this.isNoRewear(item) && (priorWears >= 1 || alreadyWornToday)) {
      this.showToast(
        `🔒 ${item.name} cannot be re-worn! Pick a clean pair or toggle a Wash Day first.`
      );
      return;
    }

    plan[slot].push(itemId);
    this.saveState();
    this.render();
  }

  private bindEvents(sim: ReturnType<PackingSimulatorView['simulateTrip']>): void {
    // Stage switching
    this.container.querySelector('#stage-pack-btn')?.addEventListener('click', () => {
      this.stage = 'pack';
      this.render();
    });
    this.container.querySelector('#stage-wizard-btn')?.addEventListener('click', () => {
      this.stage = 'wizard';
      this.render();
    });
    this.container.querySelector('#go-to-wizard-btn')?.addEventListener('click', () => {
      this.stage = 'wizard';
      this.render();
    });

    // Category tabs
    this.container.querySelectorAll<HTMLElement>('[data-cat-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.categoryFilter = btn.dataset.catTab as PackingCategory | 'all';
        this.render();
      });
    });

    // Global toolbar actions
    this.container.querySelector('#pack-autofill-all-btn')?.addEventListener('click', () => {
      this.autoDressAllDays();
      this.stage = 'wizard';
      this.showToast('✨ Auto-dressed all 23 days based on weather, tours, and wash days!');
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

    // Add custom item form (Stage 1)
    this.container
      .querySelector<HTMLFormElement>('#add-suitcase-item-form')
      ?.addEventListener('submit', (e) => {
        e.preventDefault();
        const fd = new FormData(e.target as HTMLFormElement);
        const name = String(fd.get('name') || '').trim();
        const category = String(fd.get('category') || 'tops') as PackingCategory;
        const noRewear = category === 'underwear_socks';
        const maxWears = noRewear ? 1 : Math.max(1, Number(fd.get('maxWears') || 2));
        if (!name) return;

        const id = `item-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        this.state.items.push({ id, name, category, maxWears, noRewear, tempHint: 'any', packed: true });
        this.saveState();
        this.render();
      });

    // Edit maxWears
    this.container.querySelectorAll<HTMLInputElement>('[data-edit-maxwears]').forEach((input) => {
      input.addEventListener('change', () => {
        const item = this.state.items.find((i) => i.id === input.dataset.editMaxwears);
        if (item && !this.isNoRewear(item)) {
          item.maxWears = Math.max(1, Math.min(30, Number(input.value) || 1));
          this.saveState();
          this.render();
        }
      });
    });

    // Click Pack/Unpack fallback (Stage 1)
    this.container.querySelectorAll<HTMLElement>('[data-move-item]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const item = this.state.items.find((i) => i.id === btn.dataset.moveItem);
        if (!item) return;
        item.packed = item.packed === false ? true : false;
        this.saveState();
        this.render();
      });
    });

    // Select active tap-to-add target slot (Daytime / 2nd Outfit / Sleep)
    this.container.querySelectorAll<HTMLElement>('[data-select-target]').forEach((el) => {
      el.addEventListener('click', (e) => {
        if ((e.target as HTMLElement).closest('button[data-remove-wear]')) return;
        const nextSlot = el.dataset.selectTarget as 'daytime' | 'change' | 'sleep';
        if (nextSlot && nextSlot !== this.activeTargetSlot) {
          this.activeTargetSlot = nextSlot;
          this.render();
        }
      });
    });

    // Drag start on any clothing card (desktop HTML5 drag + mobile touch drag)
    this.container.querySelectorAll<HTMLElement>('[data-drag-item]').forEach((card) => {
      card.addEventListener('dragstart', (e) => {
        e.dataTransfer?.setData('text/plain', card.dataset.dragItem || '');
        card.classList.add('is-dragging');
      });
      card.addEventListener('dragend', () => {
        card.classList.remove('is-dragging');
      });

      // Touch drag-and-drop (press & hold 200ms then drag onto any drop zone)
      let touchTimer: number | null = null;
      let ghost: HTMLElement | null = null;
      let dragging = false;
      let lastHoveredZone: HTMLElement | null = null;
      const itemId = card.dataset.dragItem || '';

      const cleanupTouch = () => {
        if (touchTimer !== null) {
          window.clearTimeout(touchTimer);
          touchTimer = null;
        }
        if (ghost) {
          ghost.remove();
          ghost = null;
        }
        if (lastHoveredZone) {
          lastHoveredZone.classList.remove('is-drag-over');
          lastHoveredZone = null;
        }
        card.classList.remove('is-dragging');
        dragging = false;
      };

      card.addEventListener(
        'touchstart',
        (e) => {
          if (card.getAttribute('draggable') === 'false') return;
          if ((e.target as HTMLElement).closest('button, input')) return;
          const touch = e.touches[0];
          if (!touch) return;
          const item = this.state.items.find((i) => i.id === itemId);
          if (!item) return;

          touchTimer = window.setTimeout(() => {
            dragging = true;
            card.classList.add('is-dragging');
            ghost = document.createElement('div');
            ghost.className = 'touch-drag-ghost';
            ghost.textContent = item.name;
            ghost.style.left = `${touch.clientX}px`;
            ghost.style.top = `${touch.clientY}px`;
            document.body.appendChild(ghost);
          }, 220);
        },
        { passive: true }
      );

      card.addEventListener(
        'touchmove',
        (e) => {
          const touch = e.touches[0];
          if (!touch) return;
          if (!dragging) {
            // User is scrolling normally — cancel drag timer
            if (touchTimer !== null) {
              window.clearTimeout(touchTimer);
              touchTimer = null;
            }
            return;
          }
          e.preventDefault();
          if (ghost) {
            ghost.style.left = `${touch.clientX}px`;
            ghost.style.top = `${touch.clientY}px`;
          }
          const elUnder = document.elementFromPoint(touch.clientX, touch.clientY) as HTMLElement | null;
          const zone = elUnder?.closest<HTMLElement>('[data-outfit-drop], [data-drop-zone]') ?? null;
          if (lastHoveredZone && lastHoveredZone !== zone) {
            lastHoveredZone.classList.remove('is-drag-over');
          }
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

    // Stage 1 drop zones (closet <-> suitcase)
    this.container.querySelectorAll<HTMLElement>('[data-drop-zone]').forEach((zone) => {
      zone.addEventListener('dragover', (e) => {
        e.preventDefault();
        zone.classList.add('is-drag-over');
      });
      zone.addEventListener('dragleave', () => zone.classList.remove('is-drag-over'));
      zone.addEventListener('drop', (e) => {
        e.preventDefault();
        zone.classList.remove('is-drag-over');
        const itemId = e.dataTransfer?.getData('text/plain');
        if (!itemId) return;
        const item = this.state.items.find((i) => i.id === itemId);
        if (!item) return;
        item.packed = zone.dataset.dropZone === 'suitcase';
        this.saveState();
        this.render();
      });
    });

    // Stage 2 wizard navigation
    this.container.querySelector('#wiz-prev-day')?.addEventListener('click', () => {
      if (this.wizardDayIndex > 0) {
        this.wizardDayIndex--;
        this.render();
      }
    });
    this.container.querySelector('#wiz-next-day')?.addEventListener('click', () => {
      if (this.wizardDayIndex < this.data.days.length - 1) {
        this.wizardDayIndex++;
        this.render();
      }
    });
    this.container.querySelectorAll<HTMLElement>('[data-jump-day]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.wizardDayIndex = Number(btn.dataset.jumpDay);
        this.render();
      });
    });

    // Auto-dress today
    this.container.querySelector('#wiz-autodress-today')?.addEventListener('click', () => {
      const simDay = sim.dayResults[this.wizardDayIndex];
      this.autoDressSingleDay(this.wizardDayIndex, simDay.wearsBeforeDay);
      this.saveState();
      this.render();
    });

    // Stage 2 outfit drop zones
    this.container.querySelectorAll<HTMLElement>('[data-outfit-drop]').forEach((zone) => {
      zone.addEventListener('dragover', (e) => {
        e.preventDefault();
        zone.classList.add('is-drag-over');
      });
      zone.addEventListener('dragleave', () => zone.classList.remove('is-drag-over'));
      zone.addEventListener('drop', (e) => {
        e.preventDefault();
        zone.classList.remove('is-drag-over');
        const itemId = e.dataTransfer?.getData('text/plain');
        if (!itemId) return;
        const [date, slot] = zone.dataset.outfitDrop!.split('|') as [
          string,
          'daytime' | 'change' | 'sleep'
        ];
        this.tryAssignToSlot(date, slot, itemId, sim);
      });
    });

    // Quick click "+ Wear" fallback
    this.container.querySelectorAll<HTMLElement>('[data-quick-add]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [date, slot, itemId] = btn.dataset.quickAdd!.split('|') as [
          string,
          'daytime' | 'change' | 'sleep',
          string
        ];
        this.tryAssignToSlot(date, slot, itemId, sim);
      });
    });

    // Remove worn chip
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

    // Wash day toggle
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

    // Bottom Log tabs & row clicks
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
        this.container.querySelector('.wizard-stage-bar')?.scrollIntoView({ behavior: 'smooth' });
      });
    });
  }
}
