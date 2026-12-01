import type {
  DayOutfitPlan,
  DayPlan,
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

const STORAGE_KEY = 'downunder_packing_state_v1';

interface StarterPackingFile {
  items: PackingItem[];
  changeDayHints?: Record<string, string>;
}

interface SimulatedWearBadge {
  itemId: string;
  itemName: string;
  wearNumber: number;
  maxWears: number;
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
  { id: 'outerwear', label: 'Outerwear & Layers', icon: '🧥' },
  { id: 'sleepwear', label: 'Sleepwear', icon: '🌙' },
  { id: 'swim_active', label: 'Swim & Active', icon: '🩳' },
  { id: 'underwear_socks', label: 'Underwear & Socks', icon: '🧦' },
  { id: 'footwear_gear', label: 'Footwear & Gear', icon: '🥾' }
];

export class PackingSimulatorView {
  private container: HTMLElement;
  private data: LoadedTripData;
  private settings: UserSettings;

  private starterItems: PackingItem[] = [];
  private changeDayHints: Record<string, string> = {};
  private state: PackingState = { items: [], days: {} };
  private weatherByDate = new Map<
    string,
    { maxC: number; minC: number; band: TempBandInfo }
  >();

  private activePicker: { date: string; slot: 'daytime' | 'change' | 'sleep' } | null = null;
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
        this.starterItems = json.items ?? [];
        this.changeDayHints = json.changeDayHints ?? {};
      }
    } catch {
      // Fallback empty starter
    }

    const saved = this.loadSavedState();
    if (saved && saved.items.length > 0) {
      this.state = saved;
    } else {
      this.state = this.buildDefaultState();
    }

    this.initialized = true;
    await this.loadWeatherBands();

    // If freshly initialized without saved outfits, auto-fill a smart starter layout
    const hasAnyAssigned = Object.values(this.state.days).some(
      (d) => d.daytime.length > 0 || d.sleep.length > 0
    );
    if (!hasAnyAssigned) {
      this.autoFillOutfits();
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
      // ignore quota errors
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

  private autoFillOutfits(): void {
    const wears = new Map<string, number>();
    const pickBest = (
      category: PackingCategory,
      preferredHints: string[],
      excludeIds: Set<string> = new Set()
    ): PackingItem | null => {
      const candidates = this.state.items.filter(
        (i) => i.category === category && !excludeIds.has(i.id)
      );
      if (candidates.length === 0) return null;

      // Sort by: still under maxWears first, matches tempHint, fewest wears so far
      const scored = candidates.map((item) => {
        const w = wears.get(item.id) ?? 0;
        const isFreshOrOk = w < item.maxWears ? 100 : 0;
        const hintMatch = preferredHints.includes(item.tempHint || 'any') ? 20 : 0;
        return { item, score: isFreshOrOk + hintMatch - w * 3 };
      });
      scored.sort((a, b) => b.score - a.score);
      return scored[0].item;
    };

    const recordWear = (id: string) => {
      wears.set(id, (wears.get(id) ?? 0) + 1);
    };

    this.data.days.forEach((day) => {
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

      // Daytime outfit
      if (isSwimDay) {
        const swim = pickBest('swim_active', ['warm', 'any']);
        if (swim) {
          daytime.push(swim.id);
          recordWear(swim.id);
        }
        const tee = pickBest('tops', ['warm', 'any']);
        if (tee) {
          daytime.push(tee.id);
          recordWear(tee.id);
        }
        const shorts = pickBest('bottoms', ['warm', 'any']);
        if (shorts) {
          daytime.push(shorts.id);
          recordWear(shorts.id);
        }
      } else {
        const top = pickBest('tops', topHints);
        if (top) {
          daytime.push(top.id);
          recordWear(top.id);
        }
        const bot = pickBest('bottoms', botHints);
        if (bot) {
          daytime.push(bot.id);
          recordWear(bot.id);
        }
      }

      // Outerwear based on weather/tour needs
      if (isColdDay) {
        const puffer = this.state.items.find((i) => i.category === 'outerwear' && i.tempHint === 'cold');
        const fleece = this.state.items.find((i) => i.category === 'outerwear' && i.tempHint === 'cool');
        if (bandId === 'cold' && puffer) {
          daytime.push(puffer.id);
          recordWear(puffer.id);
        } else if (fleece) {
          daytime.push(fleece.id);
          recordWear(fleece.id);
        }
      }
      if (isRainDay) {
        const rain = this.state.items.find((i) => i.name.toLowerCase().includes('rain') || i.name.toLowerCase().includes('waterproof'));
        if (rain && !daytime.includes(rain.id)) {
          daytime.push(rain.id);
          recordWear(rain.id);
        }
      }

      // Underwear/socks + shoes
      const und = pickBest('underwear_socks', ['any']);
      if (und) {
        daytime.push(und.id);
        recordWear(und.id);
      }
      const shoes = this.state.items.find((i) => i.category === 'footwear_gear' && i.name.toLowerCase().includes('shoe'));
      if (shoes) {
        daytime.push(shoes.id);
        recordWear(shoes.id);
      }

      // 2nd Outfit / Change of clothes on swim or evening-dress days
      if (plan.changeReason || isSwimDay) {
        const niceTop =
          this.state.items.find(
            (i) => i.category === 'tops' && i.name.toLowerCase().includes('smart') && !daytime.includes(i.id)
          ) || pickBest('tops', topHints, new Set(daytime));
        if (niceTop) {
          change.push(niceTop.id);
          recordWear(niceTop.id);
        }
        const changeBot = pickBest('bottoms', ['any', 'cool'], new Set(daytime));
        if (changeBot) {
          change.push(changeBot.id);
          recordWear(changeBot.id);
        }
      }

      // Sleepwear (skip on final return-home day)
      if (day.date !== this.data.meta.endDate) {
        const pj = pickBest('sleepwear', ['any']);
        if (pj) {
          sleep.push(pj.id);
          recordWear(pj.id);
        }
      }

      plan.daytime = daytime;
      plan.change = change;
      plan.sleep = sleep;
      this.state.days[day.date] = plan;

      if (plan.washToday) {
        wears.clear();
      }
    });

    this.saveState();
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

      const evalSlot = (ids: string[]): SimulatedWearBadge[] => {
        const out: SimulatedWearBadge[] = [];
        ids.forEach((id) => {
          const item = itemMap.get(id);
          if (!item) return;
          const nextWear = (wears.get(id) ?? 0) + 1;
          wears.set(id, nextWear);
          usageCountByItem.set(id, (usageCountByItem.get(id) ?? 0) + 1);

          let status: SimulatedWearBadge['status'] = 'clean';
          if (nextWear > item.maxWears) {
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
            maxWears: item.maxWears,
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

  public render(): void {
    const sim = this.simulateTrip();
    const simByDate = new Map(sim.dayResults.map((r) => [r.date, r]));
    const unit = this.settings.tempUnit;

    const suitcaseGroupsHtml = CATEGORY_LABELS.map((cat) => {
      const catItems = this.state.items.filter((i) => i.category === cat.id);
      return `
        <div class="suitcase-group">
          <div class="suitcase-group-head">
            <span>${cat.icon} ${cat.label}</span>
            <span class="mono-text tiny-text muted-text">${catItems.length}</span>
          </div>
          <div class="suitcase-item-list">
            ${
              catItems.length > 0
                ? catItems
                    .map((item) => {
                      const uses = sim.usageCountByItem.get(item.id) ?? 0;
                      return `
                        <div class="suitcase-item-row">
                          <div class="suitcase-item-info">
                            <strong>${escapeHtml(item.name)}</strong>
                            <span class="tiny-text muted-text">Used ${uses}x · Wash after</span>
                          </div>
                          <div class="suitcase-item-controls">
                            <input
                              type="number"
                              min="1"
                              max="30"
                              class="max-wears-input mono-text"
                              data-edit-maxwears="${escapeHtml(item.id)}"
                              value="${item.maxWears}"
                              title="Max wears before washing"
                            />
                            <button
                              class="icon-btn-xs"
                              data-remove-item="${escapeHtml(item.id)}"
                              title="Remove from suitcase"
                              aria-label="Remove ${escapeHtml(item.name)}"
                            >&times;</button>
                          </div>
                        </div>
                      `;
                    })
                    .join('')
                : '<p class="tiny-text muted-text">No items in this category.</p>'
            }
          </div>
        </div>
      `;
    }).join('');

    const daysHtml = this.data.days
      .map((day) => this.renderDaySimCard(day, simByDate.get(day.date)!, unit))
      .join('');

    this.container.innerHTML = `
      <div class="packing-shell">
        <header class="cal-header">
          <div>
            <div class="hero-kicker">
              <span class="stop-chip">🧳 Interactive Packing &amp; Laundry Simulator</span>
              <span class="mono-text">${escapeHtml(formatDateRange(this.data.meta.startDate, this.data.meta.endDate))}</span>
            </div>
            <h1 class="timeline-title">Suitcase Builder &amp; Daily Outfit Planner</h1>
            <p class="muted-text">
              Define what goes in your suitcase, pick what to wear, re-wear, or sleep in each day, plan swim/evening outfit changes, and toggle Wash Days to verify nothing runs dirty.
            </p>
          </div>
          <div class="timeline-stats">
            <div class="stat-box">
              <span class="stat-val mono-text">${this.state.items.length}</span>
              <span class="stat-label">Items</span>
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

        <div class="packing-toolbar">
          <div class="packing-toolbar-left">
            <button class="btn btn-primary btn-sm" id="pack-autofill-btn">✨ Auto-Fill Outfits</button>
            <button class="btn btn-secondary btn-sm" id="pack-export-btn">Export Suitcase JSON</button>
            <button class="btn btn-ghost btn-sm" id="pack-reset-btn">Reset Default</button>
          </div>
          <div class="packing-legend">
            <span class="wear-chip wear-clean">Clean (1st wear)</span>
            <span class="wear-chip wear-rewear">Re-wear OK</span>
            <span class="wear-chip wear-dirty">⚠️ Needs Wash</span>
          </div>
        </div>

        <div class="packing-layout">
          <aside class="suitcase-panel">
            <div class="suitcase-panel-head">
              <h2>Your Suitcase</h2>
              <span class="tiny-text muted-text">Saved in browser</span>
            </div>

            <form id="add-suitcase-item-form" class="add-item-form">
              <input
                type="text"
                name="name"
                placeholder="Add item (e.g. Merino Tee #4)"
                required
              />
              <div class="add-item-row">
                <select name="category">
                  ${CATEGORY_LABELS.map((c) => `<option value="${c.id}">${c.icon} ${c.label}</option>`).join('')}
                </select>
                <input
                  type="number"
                  name="maxWears"
                  min="1"
                  max="30"
                  value="2"
                  title="Max wears before wash"
                  placeholder="Wears"
                />
                <button type="submit" class="btn btn-primary btn-xs">+ Add</button>
              </div>
            </form>

            <div class="suitcase-groups">
              ${suitcaseGroupsHtml}
            </div>
          </aside>

          <section class="packing-days-feed">
            ${daysHtml}
          </section>
        </div>
      </div>
    `;

    this.bindEvents();
  }

  private renderWearChips(
    badges: SimulatedWearBadge[],
    date: string,
    slot: 'daytime' | 'change' | 'sleep'
  ): string {
    if (badges.length === 0) {
      return '<span class="tiny-text muted-text">None selected</span>';
    }
    return badges
      .map((b) => {
        const cls =
          b.status === 'dirty'
            ? 'wear-dirty'
            : b.status === 'rewear'
              ? 'wear-rewear'
              : 'wear-clean';
        const suffix =
          b.status === 'dirty'
            ? ` ⚠️ ${b.wearNumber}/${b.maxWears}`
            : b.wearNumber > 1
              ? ` (${b.wearNumber}/${b.maxWears})`
              : '';
        return `
          <button
            class="wear-chip ${cls}"
            data-toggle-wear="${escapeHtml(date)}|${slot}|${escapeHtml(b.itemId)}"
            title="Click to remove from this slot"
          >
            ${escapeHtml(b.itemName)}${escapeHtml(suffix)} &times;
          </button>
        `;
      })
      .join('');
  }

  private renderPickerPopover(
    date: string,
    slot: 'daytime' | 'change' | 'sleep',
    simDay: DaySimulationResult
  ): string {
    const plan = this.state.days[date];
    const selectedIds = new Set(plan?.[slot] ?? []);

    const itemsHtml = this.state.items
      .map((item) => {
        const isSelected = selectedIds.has(item.id);
        const priorWears = simDay.wearsBeforeDay.get(item.id) ?? 0;
        const wouldBeDirty = priorWears >= item.maxWears;
        const statusHint = wouldBeDirty
          ? `⚠️ ${priorWears}/${item.maxWears} dirty`
          : priorWears > 0
            ? `Re-wear ${priorWears + 1}/${item.maxWears}`
            : `Clean`;

        return `
          <button
            class="picker-item-btn ${isSelected ? 'is-selected' : ''} ${wouldBeDirty && !isSelected ? 'is-dirty-hint' : ''}"
            data-toggle-wear="${escapeHtml(date)}|${slot}|${escapeHtml(item.id)}"
          >
            <span>${isSelected ? '✓ ' : '+ '}${escapeHtml(item.name)}</span>
            <span class="tiny-text mono-text">${escapeHtml(statusHint)}</span>
          </button>
        `;
      })
      .join('');

    return `
      <div class="outfit-picker-box">
        <div class="outfit-picker-head">
          <strong>Pick clothes for ${slot === 'daytime' ? 'Daytime' : slot === 'change' ? '2nd Outfit / Change' : 'Sleepwear'}</strong>
          <button class="btn btn-ghost btn-xs" data-close-picker>Done</button>
        </div>
        <div class="outfit-picker-grid">
          ${itemsHtml}
        </div>
      </div>
    `;
  }

  private renderDaySimCard(
    day: DayPlan,
    simDay: DaySimulationResult,
    unit: 'F' | 'C'
  ): string {
    const loc = this.data.locationMap.get(day.locationId);
    const plan = this.state.days[day.date] ?? {
      daytime: [],
      change: [],
      sleep: [],
      washToday: false
    };
    const wb = this.weatherByDate.get(day.date);
    const gear = day.clothingRequirements ?? [];
    const hasLaundryFacility =
      loc && (loc.laundry.status === 'in_room' || loc.laundry.status === 'on_site');

    const weatherBadge = wb
      ? `<span class="temp-band-pill band-${wb.band.id}">${wb.band.icon} ${wb.band.label} · ${formatTemp(wb.maxC, unit)}/${formatTemp(wb.minC, unit)}</span>`
      : '';

    const isPickerHere = this.activePicker && this.activePicker.date === day.date;

    return `
      <article class="pack-day-card ${simDay.washToday ? 'is-wash-day' : ''} ${simDay.dirtyCount > 0 ? 'has-dirty-alert' : ''}">
        <div class="pack-day-head">
          <div class="pack-day-title-group">
            <span class="mono-text pack-date-pill">${escapeHtml(formatDayOfWeek(day.date))} ${escapeHtml(formatDateShort(day.date))}</span>
            <span class="cal-day-chip">Day ${day.dayNumber}</span>
            <strong>📍 ${escapeHtml(loc?.name ?? day.locationId)}</strong>
            ${weatherBadge}
            ${simDay.dirtyCount > 0 ? `<span class="meta-pill pill-danger">⚠️ ${simDay.dirtyCount} needs wash</span>` : ''}
          </div>
          <label class="wash-toggle-btn ${simDay.washToday ? 'is-checked' : ''}" title="${escapeHtml(loc?.laundry.details || 'Wash clothes on this day')}">
            <input type="checkbox" data-toggle-wash="${escapeHtml(day.date)}" ${simDay.washToday ? 'checked' : ''} />
            <span>🧺 ${simDay.washToday ? 'Washing Today (Resets Wears)' : 'Wash Clothes Today'}</span>
            ${hasLaundryFacility ? `<span class="tiny-text">(${escapeHtml(laundryAvailabilityLabel(loc!.laundry.status))})</span>` : ''}
          </label>
        </div>

        ${
          gear.length > 0
            ? `<div class="pack-day-needs">
                <strong>Tour Needs:</strong> ${escapeHtml(gear.join(' • '))}
              </div>`
            : ''
        }

        <div class="outfit-slots-grid">
          <div class="outfit-slot">
            <div class="outfit-slot-head">
              <span>☀️ Daytime Outfit</span>
              <button class="text-action-btn tiny-text" data-open-picker="${escapeHtml(day.date)}|daytime">+ Pick</button>
            </div>
            <div class="wear-chip-list">
              ${this.renderWearChips(simDay.daytime, day.date, 'daytime')}
            </div>
          </div>

          <div class="outfit-slot ${plan.changeReason ? 'is-change-recommended' : ''}">
            <div class="outfit-slot-head">
              <span>🔄 2nd Outfit / Change</span>
              <button class="text-action-btn tiny-text" data-open-picker="${escapeHtml(day.date)}|change">+ Pick</button>
            </div>
            ${plan.changeReason ? `<div class="change-reason-note">${escapeHtml(plan.changeReason)}</div>` : ''}
            <div class="wear-chip-list">
              ${this.renderWearChips(simDay.change, day.date, 'change')}
            </div>
          </div>

          <div class="outfit-slot">
            <div class="outfit-slot-head">
              <span>🌙 Sleepwear</span>
              <button class="text-action-btn tiny-text" data-open-picker="${escapeHtml(day.date)}|sleep">+ Pick</button>
            </div>
            <div class="wear-chip-list">
              ${this.renderWearChips(simDay.sleep, day.date, 'sleep')}
            </div>
          </div>
        </div>

        ${isPickerHere ? this.renderPickerPopover(day.date, this.activePicker!.slot, simDay) : ''}
      </article>
    `;
  }

  private bindEvents(): void {
    // Add new suitcase item
    this.container
      .querySelector<HTMLFormElement>('#add-suitcase-item-form')
      ?.addEventListener('submit', (e) => {
        e.preventDefault();
        const fd = new FormData(e.target as HTMLFormElement);
        const name = String(fd.get('name') || '').trim();
        const category = String(fd.get('category') || 'tops') as PackingCategory;
        const maxWears = Math.max(1, Number(fd.get('maxWears') || 2));
        if (!name) return;

        const id = `item-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        this.state.items.push({ id, name, category, maxWears, tempHint: 'any' });
        this.saveState();
        this.render();
      });

    // Edit maxWears
    this.container.querySelectorAll<HTMLInputElement>('[data-edit-maxwears]').forEach((input) => {
      input.addEventListener('change', () => {
        const id = input.dataset.editMaxwears!;
        const item = this.state.items.find((i) => i.id === id);
        if (item) {
          item.maxWears = Math.max(1, Math.min(30, Number(input.value) || 1));
          this.saveState();
          this.render();
        }
      });
    });

    // Remove item from suitcase
    this.container.querySelectorAll<HTMLElement>('[data-remove-item]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.removeItem!;
        this.state.items = this.state.items.filter((i) => i.id !== id);
        Object.values(this.state.days).forEach((d) => {
          d.daytime = d.daytime.filter((x) => x !== id);
          d.change = d.change.filter((x) => x !== id);
          d.sleep = d.sleep.filter((x) => x !== id);
        });
        this.saveState();
        this.render();
      });
    });

    // Toggle wash day
    this.container.querySelectorAll<HTMLInputElement>('[data-toggle-wash]').forEach((cb) => {
      cb.addEventListener('change', () => {
        const date = cb.dataset.toggleWash!;
        if (!this.state.days[date]) {
          this.state.days[date] = { daytime: [], change: [], sleep: [], washToday: cb.checked };
        } else {
          this.state.days[date].washToday = cb.checked;
        }
        this.saveState();
        this.render();
      });
    });

    // Open/close slot picker
    this.container.querySelectorAll<HTMLElement>('[data-open-picker]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [date, slot] = btn.dataset.openPicker!.split('|') as [
          string,
          'daytime' | 'change' | 'sleep'
        ];
        if (this.activePicker?.date === date && this.activePicker?.slot === slot) {
          this.activePicker = null;
        } else {
          this.activePicker = { date, slot };
        }
        this.render();
      });
    });

    this.container.querySelector('[data-close-picker]')?.addEventListener('click', () => {
      this.activePicker = null;
      this.render();
    });

    // Toggle item in slot
    this.container.querySelectorAll<HTMLElement>('[data-toggle-wear]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [date, slot, itemId] = btn.dataset.toggleWear!.split('|') as [
          string,
          'daytime' | 'change' | 'sleep',
          string
        ];
        const plan = this.state.days[date];
        if (!plan) return;
        const list = plan[slot];
        const idx = list.indexOf(itemId);
        if (idx >= 0) {
          list.splice(idx, 1);
        } else {
          list.push(itemId);
        }
        this.saveState();
        this.render();
      });
    });

    // Toolbar buttons
    this.container.querySelector('#pack-autofill-btn')?.addEventListener('click', () => {
      this.autoFillOutfits();
      this.render();
    });

    this.container.querySelector('#pack-reset-btn')?.addEventListener('click', () => {
      this.state = this.buildDefaultState();
      this.autoFillOutfits();
      this.activePicker = null;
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
  }
}
