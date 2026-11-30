import type {
  DayPlan,
  FlightItem,
  LoadedTripData,
  LocationItem,
  SequenceNode,
  TransitLeg,
  UserSettings
} from '../types';
import { buildFlightDeepLinks, hasStaticScheduleChange } from '../services/flightStatusService';
import { fetchLocationWeather } from '../services/weatherService';
import {
  describeWmoCode,
  escapeHtml,
  formatDateRange,
  formatDateShort,
  formatDayOfWeek,
  formatIsoTime,
  formatTemp,
  laundryAvailabilityLabel
} from '../utils/formatters';

export type TimelineFilter = 'all' | 'flights' | 'transit' | 'hotels' | 'laundry' | 'activities';

export interface TimelineCallbacks {
  onShowOnMap: (target: { kind: SequenceNode['kind']; id: string }) => void;
}

export class TimelineView {
  private container: HTMLElement;
  private data: LoadedTripData;
  private settings: UserSettings;
  private callbacks: TimelineCallbacks;

  private activeFilter: TimelineFilter = 'all';
  private searchQuery = '';
  private allExpanded = true;
  private weatherHydrated = false;

  constructor(
    container: HTMLElement,
    data: LoadedTripData,
    settings: UserSettings,
    callbacks: TimelineCallbacks
  ) {
    this.container = container;
    this.data = data;
    this.settings = settings;
    this.callbacks = callbacks;
  }

  public updateSettings(settings: UserSettings): void {
    this.settings = settings;
    this.weatherHydrated = false;
    this.render();
  }

  public setFilter(filter: TimelineFilter): void {
    this.activeFilter = filter;
    this.render();
  }

  public scrollToDate(date: string): void {
    this.activeFilter = 'all';
    this.searchQuery = '';
    this.allExpanded = true;
    this.render();
    setTimeout(() => {
      const target = this.container.querySelector(`[data-day-date="${date}"]`);
      target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  }

  public render(): void {
    const q = this.searchQuery.trim().toLowerCase();
    const filteredDays = this.data.days.filter((day) => this.matchesFilter(day, q));

    const filters: { id: TimelineFilter; label: string }[] = [
      { id: 'all', label: 'All Details' },
      { id: 'flights', label: `Flights (${this.data.flights.length})` },
      { id: 'transit', label: `Tour Bus & Transit (${this.data.transit.length})` },
      { id: 'hotels', label: 'Hotels' },
      { id: 'laundry', label: `Laundry Plan (${this.data.laundryDays.length})` },
      { id: 'activities', label: 'Activities' }
    ];

    const laundrySummaryHtml =
      this.activeFilter === 'laundry' ? this.renderLaundryCadenceSummary() : '';

    const cardsHtml =
      filteredDays.length > 0
        ? filteredDays.map((day) => this.renderDayCard(day)).join('')
        : `<div class="empty-state">
            <h3>No itinerary items match your filter</h3>
            <p class="muted-text">Try clearing your search or switching back to "All Details".</p>
          </div>`;

    this.container.innerHTML = `
      <div class="timeline-shell">
        <header class="timeline-header">
          <div>
            <div class="hero-kicker">
              <span class="stop-chip">Full-Screen Itinerary</span>
              <span class="mono-text">${escapeHtml(formatDateRange(this.data.meta.startDate, this.data.meta.endDate))}</span>
            </div>
            <h1 class="timeline-title">${escapeHtml(this.data.meta.title)}</h1>
            <p class="muted-text">${escapeHtml(this.data.meta.subtitle)}</p>
          </div>
          <div class="timeline-stats">
            <div class="stat-box">
              <span class="stat-val mono-text">${this.data.days.length}</span>
              <span class="stat-label">Days</span>
            </div>
            <div class="stat-box">
              <span class="stat-val mono-text">${this.data.locations.length}</span>
              <span class="stat-label">Stops</span>
            </div>
            <div class="stat-box">
              <span class="stat-val mono-text">${this.data.flights.length}</span>
              <span class="stat-label">Flights</span>
            </div>
            <div class="stat-box">
              <span class="stat-val mono-text">${this.data.laundryDays.length}</span>
              <span class="stat-label">Laundry Days</span>
            </div>
          </div>
        </header>

        <div class="timeline-toolbar">
          <div class="filter-chips" role="tablist" aria-label="Timeline filters">
            ${filters
              .map(
                (f) => `
              <button
                class="filter-chip ${this.activeFilter === f.id ? 'is-active' : ''}"
                data-filter="${f.id}"
                role="tab"
                aria-selected="${this.activeFilter === f.id}"
              >
                ${escapeHtml(f.label)}
              </button>
            `
              )
              .join('')}
          </div>
          <div class="toolbar-right">
            <input
              type="search"
              id="timeline-search-input"
              class="search-input"
              placeholder="Search cities, flights, hotels, stops..."
              value="${escapeHtml(this.searchQuery)}"
              aria-label="Search itinerary"
            />
            <button class="btn btn-secondary btn-sm" id="toggle-expand-btn">
              ${this.allExpanded ? 'Collapse All' : 'Expand All'}
            </button>
          </div>
        </div>

        ${laundrySummaryHtml}

        <div class="timeline-feed">
          ${cardsHtml}
        </div>
      </div>
    `;

    this.bindEvents();
    this.hydrateAllWeather();
  }

  private bindEvents(): void {
    this.container.querySelectorAll<HTMLElement>('[data-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.activeFilter = btn.dataset.filter as TimelineFilter;
        this.render();
      });
    });

    const searchInput = this.container.querySelector<HTMLInputElement>('#timeline-search-input');
    searchInput?.addEventListener('input', () => {
      this.searchQuery = searchInput.value;
      const pos = searchInput.selectionStart;
      this.render();
      const nextInput = this.container.querySelector<HTMLInputElement>('#timeline-search-input');
      if (nextInput) {
        nextInput.focus();
        if (pos !== null) nextInput.setSelectionRange(pos, pos);
      }
    });

    this.container.querySelector('#toggle-expand-btn')?.addEventListener('click', () => {
      this.allExpanded = !this.allExpanded;
      this.container.querySelectorAll<HTMLDetailsElement>('.tl-day-card').forEach((d) => {
        d.open = this.allExpanded;
      });
      const btn = this.container.querySelector('#toggle-expand-btn');
      if (btn) btn.textContent = this.allExpanded ? 'Collapse All' : 'Expand All';
    });

    this.container.querySelectorAll<HTMLElement>('[data-map-kind][data-map-id]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.callbacks.onShowOnMap({
          kind: btn.dataset.mapKind as SequenceNode['kind'],
          id: btn.dataset.mapId!
        });
      });
    });
  }

  private matchesFilter(day: DayPlan, q: string): boolean {
    const loc = this.data.locationMap.get(day.locationId);
    const flights = (day.flightIds ?? [])
      .map((id) => this.data.flightMap.get(id))
      .filter((f): f is FlightItem => Boolean(f));
    const transits = (day.transitIds ?? [])
      .map((id) => this.data.transitMap.get(id))
      .filter((t): t is TransitLeg => Boolean(t));
    const laundry = this.data.laundryByDate.get(day.date);

    if (this.activeFilter === 'flights' && flights.length === 0) return false;
    if (this.activeFilter === 'transit' && transits.length === 0) return false;
    if (this.activeFilter === 'hotels' && !loc?.hotel) return false;
    if (
      this.activeFilter === 'laundry' &&
      !laundry?.isLaundryDay &&
      laundry?.state !== 'due' &&
      laundry?.state !== 'overdue'
    ) {
      return false;
    }
    if (this.activeFilter === 'activities' && day.activities.length === 0) return false;

    if (!q) return true;

    const haystack = [
      day.title,
      day.summary,
      day.date,
      formatDayOfWeek(day.date, 'long'),
      loc?.name,
      loc?.country,
      loc?.hotel?.name,
      loc?.laundry.details,
      ...flights.map((f) => `${f.flightNumber} ${f.airline} ${f.origin.code} ${f.destination.code} ${f.seats.join(' ')}`),
      ...transits.map((t) => `${t.name} ${t.operator} ${t.stops.map((s) => `${s.name} ${s.description}`).join(' ')}`),
      ...day.activities.map((a) => `${a.title} ${a.description} ${a.address || ''}`)
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();

    return haystack.includes(q);
  }

  private renderLaundryCadenceSummary(): string {
    const target = this.data.meta.laundryTargetDays || 7;
    const rows = this.data.laundryDays
      .map((ld) => {
        const loc = this.data.locationMap.get(ld.locationId);
        return `
          <div class="laundry-summary-row">
            <div>
              <strong>${escapeHtml(formatDayOfWeek(ld.date, 'long'))}, ${escapeHtml(formatDateShort(ld.date))}</strong>
              <span class="muted-text"> (Day ${ld.dayNumber} · ${ld.daysSinceLastLaundry} days since last wash)</span>
            </div>
            <div class="laundry-summary-loc">
              <span>${escapeHtml(ld.locationName)}</span>
              <span class="meta-pill pill-good">${escapeHtml(laundryAvailabilityLabel(ld.availability))}</span>
              ${
                loc
                  ? `<button class="text-action-btn" data-map-kind="location" data-map-id="${escapeHtml(loc.id)}">Map ↗</button>`
                  : ''
              }
            </div>
          </div>
        `;
      })
      .join('');

    return `
      <section class="laundry-overview-banner">
        <div class="section-heading">
          <h2>🧺 Laundry Cadence Plan (Target: Every ~${target} Days)</h2>
          <span class="muted-text small-text">Auto-calculated from hotel laundry availability; override any day in data/days.json</span>
        </div>
        <div class="laundry-summary-list">
          ${rows || '<p class="muted-text">No laundry days scheduled yet.</p>'}
        </div>
      </section>
    `;
  }

  private renderDayCard(day: DayPlan): string {
    const loc = this.data.locationMap.get(day.locationId);
    const laundry = this.data.laundryByDate.get(day.date);
    const flights = (day.flightIds ?? [])
      .map((id) => this.data.flightMap.get(id))
      .filter((f): f is FlightItem => Boolean(f));
    const transits = (day.transitIds ?? [])
      .map((id) => this.data.transitMap.get(id))
      .filter((t): t is TransitLeg => Boolean(t));

    const isCheckInDay = loc && loc.arrivalDate === day.date;
    const showHotel = Boolean(loc?.hotel && (isCheckInDay || this.activeFilter === 'hotels'));

    const laundryPill = laundry
      ? laundry.isLaundryDay
        ? `<span class="meta-pill pill-laundry">🧺 ${laundry.isManualOverride ? 'Planned' : 'Expected'} Laundry (Day ${laundry.daysSinceLastLaundry})</span>`
        : laundry.state === 'overdue'
          ? `<span class="meta-pill pill-danger">⚠️ Laundry Day ${laundry.daysSinceLastLaundry}</span>`
          : laundry.state === 'due'
            ? `<span class="meta-pill pill-warn">Laundry Day ${laundry.daysSinceLastLaundry}</span>`
            : `<span class="meta-pill pill-neutral">Laundry Day ${laundry.daysSinceLastLaundry}/${this.data.meta.laundryTargetDays || 7}</span>`
      : '';

    return `
      <details class="tl-day-card" data-day-date="${escapeHtml(day.date)}" ${this.allExpanded ? 'open' : ''}>
        <summary class="tl-day-summary">
          <div class="tl-date-col">
            <span class="tl-dow">${escapeHtml(formatDayOfWeek(day.date, 'long'))}</span>
            <span class="tl-date mono-text">${escapeHtml(formatDateShort(day.date))}</span>
            <span class="day-index">Day ${day.dayNumber}</span>
          </div>
          <div class="tl-head-main">
            <div class="tl-title-row">
              <h2 class="tl-day-title">${escapeHtml(day.title)}</h2>
              ${
                loc
                  ? `<button class="btn btn-ghost btn-xs" data-map-kind="location" data-map-id="${escapeHtml(loc.id)}">📍 ${escapeHtml(loc.name)} on Map</button>`
                  : ''
              }
            </div>
            <div class="tl-badges-row">
              ${laundryPill}
              <span class="tl-weather-slot" data-tl-weather="${escapeHtml(day.locationId)}|${escapeHtml(day.date)}"></span>
              ${
                loc
                  ? `<span class="meta-pill pill-neutral">${escapeHtml(laundryAvailabilityLabel(loc.laundry.status))}</span>`
                  : ''
              }
            </div>
          </div>
        </summary>

        <div class="tl-day-body">
          <p class="day-summary-text">${escapeHtml(day.summary)}</p>

          ${flights.map((f) => this.renderInlineFlight(f)).join('')}
          ${transits.map((t) => this.renderInlineTransit(t)).join('')}
          ${showHotel && loc ? this.renderInlineHotel(loc) : ''}

          ${
            day.activities.length > 0 && this.activeFilter !== 'flights' && this.activeFilter !== 'hotels'
              ? `
                <div class="tl-subsection">
                  <h3>Activities &amp; Schedule</h3>
                  <div class="activity-list">
                    ${day.activities
                      .map(
                        (a) => `
                      <div class="activity-row">
                        <div class="activity-time mono-text">${escapeHtml(a.time || 'Flex')}</div>
                        <div class="activity-content">
                          <div class="activity-title-line">
                            <strong>${escapeHtml(a.title)}</strong>
                            ${a.included ? '<span class="tiny-tag">Included</span>' : ''}
                          </div>
                          <p class="activity-desc">${escapeHtml(a.description)}</p>
                          <div class="activity-meta-links">
                            ${a.address ? `<span class="muted-text tiny-text">📍 ${escapeHtml(a.address)}</span>` : ''}
                            ${a.bookingNote ? `<span class="muted-text tiny-text">ℹ️ ${escapeHtml(a.bookingNote)}</span>` : ''}
                            ${
                              a.officialUrl
                                ? `<a class="inline-ext-link tiny-text" href="${escapeHtml(a.officialUrl)}" target="_blank" rel="noopener">Official Site ↗</a>`
                                : ''
                            }
                          </div>
                        </div>
                      </div>
                    `
                      )
                      .join('')}
                  </div>
                </div>
              `
              : ''
          }

          ${
            day.meals && day.meals.length > 0
              ? `<div class="meals-row"><strong>Meals:</strong> ${escapeHtml(day.meals.join(' · '))}</div>`
              : ''
          }
          ${day.notes ? `<p class="card-note">${escapeHtml(day.notes)}</p>` : ''}
        </div>
      </details>
    `;
  }

  private renderInlineFlight(f: FlightItem): string {
    const links = buildFlightDeepLinks(f);
    const diff = hasStaticScheduleChange(f);
    return `
      <div class="tl-feature-card card-flight">
        <div class="tl-feature-head">
          <div>
            <span class="stop-chip chip-flight">✈️ ${escapeHtml(f.airline)} ${escapeHtml(f.flightNumber)}</span>
            <strong class="mono-text">${escapeHtml(f.origin.code)} → ${escapeHtml(f.destination.code)}</strong>
            <span class="mono-text muted-text">${escapeHtml(formatIsoTime(f.plannedDeparture))} – ${escapeHtml(formatIsoTime(f.plannedArrival))} (${escapeHtml(f.duration)})</span>
          </div>
          <button class="btn btn-secondary btn-xs" data-map-kind="flight" data-map-id="${escapeHtml(f.id)}">Inspect Flight on Map</button>
        </div>
        <div class="tl-flight-details">
          <div class="seat-list">
            ${f.seats.map((s) => `<span class="seat-badge mono-text">Seat ${escapeHtml(s)}</span>`).join('')}
            ${f.aircraft ? `<span class="meta-pill">${escapeHtml(f.aircraft)}</span>` : ''}
            <span class="meta-pill ${diff.changed ? 'pill-danger' : 'pill-good'}">
              ${diff.changed ? '⚠️ Schedule Changed' : '✓ Matches Original Plan'}
            </span>
          </div>
          <div class="inline-links-row">
            <a class="inline-ext-link" href="${escapeHtml(links.flightAware)}" target="_blank" rel="noopener">FlightAware Live ↗</a>
            <a class="inline-ext-link" href="${escapeHtml(links.flightAwareOnTime)}" target="_blank" rel="noopener">On-Time Stats ↗</a>
            <a class="inline-ext-link" href="${escapeHtml(links.flightRadar24)}" target="_blank" rel="noopener">Flightradar24 ↗</a>
          </div>
        </div>
      </div>
    `;
  }

  private renderInlineTransit(t: TransitLeg): string {
    const icon = t.type === 'tour_bus' ? '🚌' : t.type === 'ferry' ? '⛴️' : '🚆';
    return `
      <div class="tl-feature-card card-bus">
        <div class="tl-feature-head">
          <div>
            <span class="stop-chip chip-bus">${icon} ${escapeHtml(t.operator)}</span>
            <strong>${escapeHtml(t.name)}</strong>
            ${t.departureTime ? `<span class="mono-text muted-text">${escapeHtml(t.departureTime)} – ${escapeHtml(t.arrivalTime || '')}</span>` : ''}
          </div>
          <button class="btn btn-secondary btn-xs" data-map-kind="transit" data-map-id="${escapeHtml(t.id)}">Show Route on Map</button>
        </div>
        <p class="small-text">${escapeHtml(t.summary)}</p>
        <ol class="bus-stop-timeline compact">
          ${t.stops
            .map(
              (s, idx) => `
            <li class="bus-stop-item">
              <div class="bus-stop-marker">${idx + 1}</div>
              <div class="bus-stop-content">
                <div class="bus-stop-header">
                  <strong>${escapeHtml(s.name)}</strong>
                  ${s.time ? `<span class="mono-text tiny-text">${escapeHtml(s.time)}</span>` : ''}
                </div>
                <p class="activity-desc">${escapeHtml(s.description)}</p>
                ${
                  s.officialUrl
                    ? `<a class="inline-ext-link tiny-text" href="${escapeHtml(s.officialUrl)}" target="_blank" rel="noopener">Official Info ↗</a>`
                    : ''
                }
              </div>
            </li>
          `
            )
            .join('')}
        </ol>
      </div>
    `;
  }

  private renderInlineHotel(loc: LocationItem): string {
    if (!loc.hotel) return '';
    return `
      <div class="tl-feature-card card-hotel">
        <div class="tl-feature-head">
          <div>
            <span class="stop-chip">🏨 Hotel</span>
            <strong>${escapeHtml(loc.hotel.name)}</strong>
            ${loc.hotel.address ? `<span class="muted-text small-text">· ${escapeHtml(loc.hotel.address)}</span>` : ''}
          </div>
          ${
            loc.hotel.url
              ? `<a class="inline-ext-link" href="${escapeHtml(loc.hotel.url)}" target="_blank" rel="noopener">Hotel Website ↗</a>`
              : ''
          }
        </div>
        <div class="meta-pills">
          ${loc.hotel.checkIn ? `<span class="meta-pill">Check-in ${escapeHtml(loc.hotel.checkIn)}</span>` : ''}
          ${loc.hotel.checkOut ? `<span class="meta-pill">Check-out ${escapeHtml(loc.hotel.checkOut)}</span>` : ''}
          ${loc.hotel.breakfastIncluded ? `<span class="meta-pill pill-good">Breakfast Included</span>` : ''}
          <span class="meta-pill">${escapeHtml(laundryAvailabilityLabel(loc.laundry.status))}: ${escapeHtml(loc.laundry.details)}</span>
        </div>
      </div>
    `;
  }

  private async hydrateAllWeather(): Promise<void> {
    if (this.weatherHydrated) {
      // Re-apply cached weather to freshly rendered DOM
    }
    this.weatherHydrated = true;
    const unit = this.settings.tempUnit;

    await Promise.all(
      this.data.locations.map(async (loc) => {
        const locDays = this.data.daysByLocation.get(loc.id) ?? [];
        const dates = locDays.map((d) => d.date);
        if (dates.length === 0) return;

        const { typicalByDate, forecastByDate } = await fetchLocationWeather(
          loc.id,
          loc.coords,
          dates
        );

        dates.forEach((d) => {
          const slot = this.container.querySelector(`[data-tl-weather="${loc.id}|${d}"]`);
          if (!slot) return;
          const fc = forecastByDate.get(d);
          const typ = typicalByDate.get(d);
          const w = fc || typ;
          if (!w) return;
          const wmo = describeWmoCode(w.weatherCode);
          slot.innerHTML = `<span class="meta-pill pill-weather">${wmo.icon} ${formatTemp(
            w.tempMaxC,
            unit
          )} / ${formatTemp(w.tempMinC, unit)} ${fc ? '(Forecast)' : '(Typical)'}</span>`;
        });
      })
    );
  }
}
