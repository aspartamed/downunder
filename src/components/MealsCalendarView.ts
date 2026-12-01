import type {
  DayPlan,
  DiningLink,
  LoadedTripData,
  LocationItem,
  MealSlot,
  MealSource,
  SequenceNode
} from '../types';
import {
  escapeHtml,
  formatDateRange,
  formatDateShort,
  formatDayOfWeek,
  parseLocalDate
} from '../utils/formatters';

export interface MealsCalendarCallbacks {
  onShowLocationOnMap: (target: { kind: SequenceNode['kind']; id: string }) => void;
  onOpenTimelineDay: (date: string) => void;
}

function toIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function mealBadgeMeta(status: MealSource): { label: string; cls: string } {
  switch (status) {
    case 'hotel':
      return { label: '🏨 Hotel', cls: 'meal-badge-hotel' };
    case 'excursion':
      return { label: '🎟️ Tour', cls: 'meal-badge-tour' };
    case 'flight':
      return { label: '✈️ Flight', cls: 'meal-badge-flight' };
    default:
      return { label: '🔍 Find Food', cls: 'meal-badge-own' };
  }
}

export class MealsCalendarView {
  private container: HTMLElement;
  private data: LoadedTripData;
  private callbacks: MealsCalendarCallbacks;
  private focusOnOwnOnly = false;

  constructor(
    container: HTMLElement,
    data: LoadedTripData,
    callbacks: MealsCalendarCallbacks
  ) {
    this.container = container;
    this.data = data;
    this.callbacks = callbacks;
  }

  private getMealsForDay(day: DayPlan): { breakfast: MealSlot; lunch: MealSlot; dinner: MealSlot } {
    if (day.mealPlan) return day.mealPlan;
    const loc = this.data.locationMap.get(day.locationId);
    return {
      breakfast: loc?.hotel?.breakfastIncluded
        ? { status: 'hotel', note: `${loc.hotel.name} breakfast` }
        : { status: 'on_own', note: loc?.name },
      lunch: { status: 'on_own', note: loc?.name },
      dinner: { status: 'on_own', note: loc?.name }
    };
  }

  private getTransportAndTourBadges(day: DayPlan): { label: string; cls: string }[] {
    const badges: { label: string; cls: string }[] = [];

    const flights = (day.flightIds ?? [])
      .map((id) => this.data.flightMap.get(id))
      .filter((f): f is NonNullable<typeof f> => Boolean(f));
    if (flights.length > 0) {
      badges.push({
        label: `✈️ ${flights.map((f) => f.flightNumber).join(' + ')}`,
        cls: 'cov-flight'
      });
    }

    const transits = (day.transitIds ?? [])
      .map((id) => this.data.transitMap.get(id))
      .filter((t): t is NonNullable<typeof t> => Boolean(t));
    if (transits.length > 0) {
      badges.push({
        label: `🚌 Guided Coach Incl.`,
        cls: 'cov-tour'
      });
    }

    const hasIncludedTransfer = day.activities.some(
      (a) => a.category === 'transit' && a.included
    );
    if (hasIncludedTransfer) {
      badges.push({ label: '🚐 Private Transfer Incl.', cls: 'cov-transfer' });
    }

    const includedTours = day.activities.filter(
      (a) => a.included && a.category !== 'transit' && a.category !== 'free_time'
    );
    if (includedTours.length > 0 && transits.length === 0) {
      badges.push({
        label:
          includedTours.length === 1
            ? '🎟️ 1 Tour Included'
            : `🎟️ ${includedTours.length} Tours Included`,
        cls: 'cov-tour'
      });
    }

    if (badges.length === 0) {
      badges.push({ label: '🚶 Free Day / Own Transport', cls: 'cov-own' });
    }

    return badges;
  }

  private getDiningLinks(loc: LocationItem | undefined): DiningLink[] {
    if (!loc) return [];
    if (loc.diningLinks && loc.diningLinks.length > 0) return loc.diningLinks;
    return [
      {
        label: `Restaurants in ${loc.name} (Maps)`,
        url: `https://www.google.com/maps/search/best+restaurants+in+${encodeURIComponent(
          `${loc.name} ${loc.country}`
        )}/`
      }
    ];
  }

  public render(): void {
    const dayByDate = new Map<string, DayPlan>();
    this.data.days.forEach((d) => dayByDate.set(d.date, d));

    // Compute trip-wide meal counts
    let hotelCount = 0;
    let tourCount = 0;
    let flightCount = 0;
    let ownCount = 0;

    this.data.days.forEach((d) => {
      const m = this.getMealsForDay(d);
      [m.breakfast, m.lunch, m.dinner].forEach((slot) => {
        if (slot.status === 'hotel') hotelCount++;
        else if (slot.status === 'excursion') tourCount++;
        else if (slot.status === 'flight') flightCount++;
        else ownCount++;
      });
    });

    const startDt = parseLocalDate(this.data.meta.startDate);
    const endDt = parseLocalDate(this.data.meta.endDate);

    const gridStart = new Date(startDt);
    gridStart.setDate(gridStart.getDate() - gridStart.getDay());

    const gridEnd = new Date(endDt);
    gridEnd.setDate(gridEnd.getDate() + (6 - gridEnd.getDay()));

    const cells: string[] = [];
    const cursor = new Date(gridStart);

    while (cursor <= gridEnd) {
      const iso = toIsoDate(cursor);
      const dayPlan = dayByDate.get(iso);
      const inTripRange = iso >= this.data.meta.startDate && iso <= this.data.meta.endDate;

      if (dayPlan) {
        cells.push(this.renderTripDayCell(dayPlan));
      } else if (inTripRange) {
        cells.push(`
          <article class="cal-cell cal-cell-transit">
            <div class="cal-cell-top">
              <span class="cal-date-label mono-text">${escapeHtml(formatDateShort(iso))}</span>
              <span class="cal-dow-mobile">${escapeHtml(formatDayOfWeek(iso))}</span>
              <span class="cal-day-chip">In Transit</span>
            </div>
            <div class="cal-city-static">✈️ Crossing Date Line</div>
            <p class="cal-transit-note">In-flight meals provided on Air New Zealand NZ 5 (LAX → AKL).</p>
          </article>
        `);
      } else {
        cells.push(`
          <div class="cal-cell cal-cell-pad" aria-hidden="true">
            <div class="cal-cell-top">
              <span class="cal-date-label mono-text muted-text">${escapeHtml(formatDateShort(iso))}</span>
            </div>
          </div>
        `);
      }

      cursor.setDate(cursor.getDate() + 1);
    }

    const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

    this.container.innerHTML = `
      <div class="cal-shell">
        <header class="cal-header">
          <div>
            <div class="hero-kicker">
              <span class="stop-chip">🍽️ Meals, Tours &amp; Transport Calendar</span>
              <span class="mono-text">${escapeHtml(formatDateRange(this.data.meta.startDate, this.data.meta.endDate))}</span>
            </div>
            <h1 class="timeline-title">Included Meals &amp; Where to Eat</h1>
            <p class="muted-text">
              See at a glance which breakfasts, lunches, dinners, tours, and transfers are already included — and jump straight to curated dining guides for meals on your own.
            </p>
          </div>
          <div class="timeline-stats">
            <div class="stat-box">
              <span class="stat-val mono-text">${hotelCount + tourCount}</span>
              <span class="stat-label">Incl. Meals</span>
            </div>
            <div class="stat-box">
              <span class="stat-val mono-text">${flightCount}</span>
              <span class="stat-label">In-Flight</span>
            </div>
            <div class="stat-box">
              <span class="stat-val mono-text stat-warn">${ownCount}</span>
              <span class="stat-label">Find Food</span>
            </div>
          </div>
        </header>

        <div class="meals-toolbar">
          <div class="cal-legend">
            <span class="meal-badge meal-badge-hotel">🏨 Hotel Incl. (${hotelCount})</span>
            <span class="meal-badge meal-badge-tour">🎟️ Tour Incl. (${tourCount})</span>
            <span class="meal-badge meal-badge-flight">✈️ Flight (${flightCount})</span>
            <span class="meal-badge meal-badge-own">🔍 Find Food (${ownCount})</span>
          </div>
          <label class="map-toggle meals-focus-toggle">
            <input type="checkbox" id="meals-highlight-own-toggle" ${this.focusOnOwnOnly ? 'checked' : ''} />
            <span>Dim included meals (focus on Find Food)</span>
          </label>
        </div>

        <div class="cal-weekdays" aria-hidden="true">
          ${weekdays.map((w) => `<div class="cal-weekday-head">${w}</div>`).join('')}
        </div>

        <div class="cal-grid ${this.focusOnOwnOnly ? 'is-focus-own' : ''}">
          ${cells.join('')}
        </div>
      </div>
    `;

    this.bindEvents();
  }

  private renderMealRow(shortCode: 'B' | 'L' | 'D', label: string, slot: MealSlot): string {
    const meta = mealBadgeMeta(slot.status);
    return `
      <div class="meal-row meal-status-${slot.status}">
        <div class="meal-row-top">
          <span class="meal-letter mono-text" title="${label}">${shortCode}</span>
          <span class="meal-badge ${meta.cls}">${meta.label}</span>
        </div>
        ${slot.note ? `<div class="meal-note">${escapeHtml(slot.note)}</div>` : ''}
      </div>
    `;
  }

  private renderTripDayCell(day: DayPlan): string {
    const loc = this.data.locationMap.get(day.locationId);
    const meals = this.getMealsForDay(day);
    const covBadges = this.getTransportAndTourBadges(day);

    const ownMealsCount = [meals.breakfast, meals.lunch, meals.dinner].filter(
      (m) => m.status === 'on_own'
    ).length;
    const diningLinks = ownMealsCount > 0 ? this.getDiningLinks(loc) : [];

    return `
      <article class="cal-cell cal-cell-trip cal-cell-meals">
        <div class="cal-cell-top">
          <div class="cal-date-group">
            <span class="cal-date-label mono-text">${escapeHtml(formatDateShort(day.date))}</span>
            <span class="cal-dow-mobile">${escapeHtml(formatDayOfWeek(day.date))}</span>
          </div>
          <span class="cal-day-chip">Day ${day.dayNumber}</span>
        </div>

        ${
          loc
            ? `<button class="cal-city-btn" data-meals-map-loc="${escapeHtml(loc.id)}" title="View ${escapeHtml(loc.name)} on Map">
                📍 ${escapeHtml(loc.name)}
              </button>`
            : `<div class="cal-city-static">${escapeHtml(day.locationId)}</div>`
        }

        <div class="meal-rows-box">
          ${this.renderMealRow('B', 'Breakfast', meals.breakfast)}
          ${this.renderMealRow('L', 'Lunch', meals.lunch)}
          ${this.renderMealRow('D', 'Dinner', meals.dinner)}
        </div>

        <div class="cov-badges">
          ${covBadges
            .map((b) => `<span class="cov-pill ${b.cls}">${escapeHtml(b.label)}</span>`)
            .join('')}
        </div>

        ${
          diningLinks.length > 0
            ? `<div class="dining-links-box">
                <div class="cal-gear-heading">🍴 Find Food (${ownMealsCount} ${ownMealsCount === 1 ? 'meal' : 'meals'})</div>
                <div class="dining-links-list">
                  ${diningLinks
                    .map(
                      (dl) =>
                        `<a class="dining-ext-link" href="${escapeHtml(dl.url)}" target="_blank" rel="noopener">${escapeHtml(dl.label)} ↗</a>`
                    )
                    .join('')}
                </div>
              </div>`
            : ''
        }

        <div class="cal-cell-footer">
          <button class="text-action-btn tiny-text" data-meals-timeline-date="${escapeHtml(day.date)}">
            Full Day Details ↗
          </button>
        </div>
      </article>
    `;
  }

  private bindEvents(): void {
    this.container
      .querySelector<HTMLInputElement>('#meals-highlight-own-toggle')
      ?.addEventListener('change', (e) => {
        this.focusOnOwnOnly = (e.target as HTMLInputElement).checked;
        this.render();
      });

    this.container.querySelectorAll<HTMLElement>('[data-meals-map-loc]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.callbacks.onShowLocationOnMap({ kind: 'location', id: btn.dataset.mealsMapLoc! });
      });
    });

    this.container.querySelectorAll<HTMLElement>('[data-meals-timeline-date]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.callbacks.onOpenTimelineDay(btn.dataset.mealsTimelineDate!);
      });
    });
  }
}
