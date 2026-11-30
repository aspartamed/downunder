import type {
  ActivityItem,
  DayPlan,
  FlightItem,
  LoadedTripData,
  LocationItem,
  SequenceNode,
  TransitLeg,
  UserSettings,
  WeatherDaySummary
} from '../types';
import {
  buildFlightDeepLinks,
  fetchLiveFlightStatus,
  hasStaticScheduleChange
} from '../services/flightStatusService';
import { fetchLocationWeather } from '../services/weatherService';
import {
  countNights,
  describeWmoCode,
  escapeHtml,
  formatDateFull,
  formatDateRange,
  formatDateShort,
  formatDayOfWeek,
  formatIsoDateAndTime,
  formatIsoTime,
  formatTemp,
  laundryAvailabilityLabel
} from '../utils/formatters';

export interface SideDrawerCallbacks {
  onNavigate: (target: { kind: SequenceNode['kind']; id: string }) => void;
  onClose: () => void;
  onOpenSettings: () => void;
  onOpenTimelineDay: (date: string) => void;
}

export class SideDrawer {
  private container: HTMLElement;
  private data: LoadedTripData;
  private settings: UserSettings;
  private callbacks: SideDrawerCallbacks;
  private current: { kind: SequenceNode['kind']; id: string } | null = null;
  private renderToken = 0;

  constructor(
    container: HTMLElement,
    data: LoadedTripData,
    settings: UserSettings,
    callbacks: SideDrawerCallbacks
  ) {
    this.container = container;
    this.data = data;
    this.settings = settings;
    this.callbacks = callbacks;
  }

  public updateSettings(settings: UserSettings): void {
    this.settings = settings;
    if (this.current) {
      this.open(this.current.kind, this.current.id);
    }
  }

  public close(): void {
    this.current = null;
    this.container.classList.remove('is-open');
    this.container.setAttribute('aria-hidden', 'true');
  }

  public open(kind: SequenceNode['kind'], id: string): void {
    this.current = { kind, id };
    const token = ++this.renderToken;

    const seqIdx = this.data.sequence.findIndex((n) => n.kind === kind && n.id === id);
    const prevNode = seqIdx > 0 ? this.data.sequence[seqIdx - 1] : null;
    const nextNode =
      seqIdx >= 0 && seqIdx < this.data.sequence.length - 1
        ? this.data.sequence[seqIdx + 1]
        : null;

    let bodyHtml = '';
    if (kind === 'location') {
      const loc = this.data.locationMap.get(id);
      if (loc) bodyHtml = this.renderLocationBody(loc);
    } else if (kind === 'flight') {
      const flight = this.data.flightMap.get(id);
      if (flight) bodyHtml = this.renderFlightBody(flight);
    } else if (kind === 'transit') {
      const leg = this.data.transitMap.get(id);
      if (leg) bodyHtml = this.renderTransitBody(leg);
    }

    this.container.innerHTML = `
      <div class="drawer-topbar">
        <div class="drawer-step-controls">
          <button
            class="btn btn-step"
            id="drawer-prev-btn"
            ${prevNode ? '' : 'disabled'}
            title="${prevNode ? escapeHtml(prevNode.label) : 'Start of trip'}"
          >
            ← Prev
          </button>
          <button
            class="btn btn-step"
            id="drawer-next-btn"
            ${nextNode ? '' : 'disabled'}
            title="${nextNode ? escapeHtml(nextNode.label) : 'End of trip'}"
          >
            Next →
          </button>
        </div>
        <button class="icon-btn" id="drawer-close-btn" aria-label="Close detail panel">&times;</button>
      </div>
      <div class="drawer-scroll">
        ${bodyHtml}
      </div>
    `;

    this.container.classList.add('is-open');
    this.container.setAttribute('aria-hidden', 'false');

    // Bind navigation
    this.container.querySelector('#drawer-close-btn')?.addEventListener('click', () => {
      this.close();
      this.callbacks.onClose();
    });
    if (prevNode) {
      this.container.querySelector('#drawer-prev-btn')?.addEventListener('click', () => {
        this.callbacks.onNavigate({ kind: prevNode.kind, id: prevNode.id });
      });
    }
    if (nextNode) {
      this.container.querySelector('#drawer-next-btn')?.addEventListener('click', () => {
        this.callbacks.onNavigate({ kind: nextNode.kind, id: nextNode.id });
      });
    }

    // Bind internal leg/location jump buttons
    this.container.querySelectorAll<HTMLElement>('[data-nav-kind][data-nav-id]').forEach((el) => {
      el.addEventListener('click', () => {
        const navKind = el.dataset.navKind as SequenceNode['kind'];
        const navId = el.dataset.navId!;
        this.callbacks.onNavigate({ kind: navKind, id: navId });
      });
    });

    this.container.querySelectorAll<HTMLElement>('[data-timeline-date]').forEach((el) => {
      el.addEventListener('click', () => {
        this.callbacks.onOpenTimelineDay(el.dataset.timelineDate!);
      });
    });

    // Trigger live client-side async queries
    if (kind === 'location') {
      const loc = this.data.locationMap.get(id);
      if (loc) this.hydrateLocationWeather(loc, token);
    } else if (kind === 'flight') {
      const flight = this.data.flightMap.get(id);
      if (flight) this.bindFlightLiveCheck(flight, token);
    }
  }

  private renderLegButton(legRef: string | undefined, direction: 'before' | 'after'): string {
    if (!legRef) return '';
    const [kind, id] = legRef.split(':');
    if (kind === 'flight') {
      const f = this.data.flightMap.get(id);
      if (!f) return '';
      return `
        <button class="leg-jump-btn" data-nav-kind="flight" data-nav-id="${escapeHtml(f.id)}">
          <span class="leg-jump-dir">${direction === 'before' ? '← Travel Before' : 'Travel After →'}</span>
          <strong>✈️ ${escapeHtml(f.flightNumber)} (${escapeHtml(f.origin.code)} → ${escapeHtml(f.destination.code)})</strong>
          <span class="muted-text">${escapeHtml(formatDayOfWeek(f.date))} ${escapeHtml(formatDateShort(f.date))}</span>
        </button>
      `;
    }
    if (kind === 'transit') {
      const t = this.data.transitMap.get(id);
      if (!t) return '';
      const icon = t.type === 'tour_bus' ? '🚌' : t.type === 'ferry' ? '⛴️' : '🚆';
      return `
        <button class="leg-jump-btn" data-nav-kind="transit" data-nav-id="${escapeHtml(t.id)}">
          <span class="leg-jump-dir">${direction === 'before' ? '← Travel Before' : 'Travel After →'}</span>
          <strong>${icon} ${escapeHtml(t.name)}</strong>
          <span class="muted-text">${escapeHtml(formatDayOfWeek(t.date))} ${escapeHtml(formatDateShort(t.date))} · ${t.stops.length} stops</span>
        </button>
      `;
    }
    return '';
  }

  private renderLocationBody(loc: LocationItem): string {
    const days = this.data.daysByLocation.get(loc.id) ?? [];
    const nights = countNights(loc.arrivalDate, loc.departureDate);
    const laundryDates = days
      .map((d) => this.data.laundryByDate.get(d.date))
      .filter((a): a is NonNullable<typeof a> => Boolean(a?.isLaundryDay));

    const hotelHtml = loc.hotel
      ? `
        <section class="drawer-section">
          <div class="section-heading">
            <h3>Hotel &amp; Stay</h3>
            ${
              loc.hotel.url
                ? `<a class="inline-ext-link" href="${escapeHtml(loc.hotel.url)}" target="_blank" rel="noopener">Official Site ↗</a>`
                : ''
            }
          </div>
          <div class="info-card">
            <div class="info-card-title">${escapeHtml(loc.hotel.name)}</div>
            ${loc.hotel.address ? `<p class="muted-text small-text">${escapeHtml(loc.hotel.address)}</p>` : ''}
            <div class="meta-pills">
              ${loc.hotel.checkIn ? `<span class="meta-pill">Check-in: ${escapeHtml(loc.hotel.checkIn)}</span>` : ''}
              ${loc.hotel.checkOut ? `<span class="meta-pill">Check-out: ${escapeHtml(loc.hotel.checkOut)}</span>` : ''}
              ${loc.hotel.roomType ? `<span class="meta-pill">${escapeHtml(loc.hotel.roomType)}</span>` : ''}
              ${loc.hotel.breakfastIncluded ? `<span class="meta-pill pill-good">Breakfast Included</span>` : ''}
            </div>
            ${loc.hotel.notes ? `<p class="card-note">${escapeHtml(loc.hotel.notes)}</p>` : ''}
          </div>
        </section>
      `
      : '';

    const laundryClass =
      loc.laundry.status === 'in_room' || loc.laundry.status === 'on_site'
        ? 'pill-good'
        : loc.laundry.status === 'nearby'
          ? 'pill-warn'
          : 'pill-neutral';

    const laundryHtml = `
      <section class="drawer-section">
        <div class="section-heading">
          <h3>Laundry</h3>
          <span class="meta-pill ${laundryClass}">${escapeHtml(laundryAvailabilityLabel(loc.laundry.status))}</span>
        </div>
        <div class="info-card">
          <p class="small-text">${escapeHtml(loc.laundry.details)}</p>
          ${
            laundryDates.length > 0
              ? laundryDates
                  .map(
                    (ld) => `
                <div class="laundry-callout">
                  <strong>🧺 ${ld.isManualOverride ? 'Planned' : 'Expected'} Laundry Day:</strong>
                  ${escapeHtml(formatDayOfWeek(ld.date, 'long'))}, ${escapeHtml(formatDateShort(ld.date))}
                  <span class="muted-text">(${escapeHtml(ld.reason)})</span>
                </div>
              `
                  )
                  .join('')
              : ''
          }
          ${
            loc.laundry.url
              ? `<p class="small-text"><a class="inline-ext-link" href="${escapeHtml(loc.laundry.url)}" target="_blank" rel="noopener">Laundry info / map ↗</a></p>`
              : ''
          }
        </div>
      </section>
    `;

    const daysHtml = days
      .map((day) => this.renderDayAccordion(day, loc))
      .join('');

    return `
      <header class="drawer-hero">
        <div class="hero-kicker">
          <span class="stop-chip">Stop ${loc.order}</span>
          <span>${escapeHtml(loc.region ? `${loc.region}, ${loc.country}` : loc.country)}</span>
        </div>
        <h2 class="drawer-title">${escapeHtml(loc.name)}</h2>
        <div class="hero-submeta">
          <span class="mono-text">${escapeHtml(formatDateRange(loc.arrivalDate, loc.departureDate))}</span>
          <span>·</span>
          <span>${nights} ${nights === 1 ? 'night' : 'nights'}</span>
          ${
            loc.officialTourismUrl
              ? `<span>·</span><a class="inline-ext-link" href="${escapeHtml(loc.officialTourismUrl)}" target="_blank" rel="noopener">Tourism Guide ↗</a>`
              : ''
          }
        </div>
        <p class="hero-summary">${escapeHtml(loc.summary)}</p>
      </header>

      <div class="leg-jump-grid">
        ${this.renderLegButton(loc.prevLegId, 'before')}
        ${this.renderLegButton(loc.nextLegId, 'after')}
      </div>

      ${hotelHtml}
      ${laundryHtml}

      <section class="drawer-section">
        <div class="section-heading">
          <h3>Weather (Typical &amp; Forecast)</h3>
          <span class="muted-text tiny-text">Live via Open-Meteo</span>
        </div>
        <div id="drawer-weather-container" class="weather-strip">
          <div class="weather-loading">Loading typical climate &amp; forecast…</div>
        </div>
      </section>

      <section class="drawer-section">
        <div class="section-heading">
          <h3>Day-by-Day Itinerary (${days.length} ${days.length === 1 ? 'day' : 'days'})</h3>
        </div>
        <div class="day-list">
          ${daysHtml || '<p class="muted-text">No daily itinerary entries yet for this location.</p>'}
        </div>
      </section>
    `;
  }

  private renderDayAccordion(day: DayPlan, loc: LocationItem): string {
    const laundry = this.data.laundryByDate.get(day.date);
    const laundryPill = laundry
      ? laundry.isLaundryDay
        ? `<span class="meta-pill pill-laundry">🧺 Laundry Day (Day ${laundry.daysSinceLastLaundry})</span>`
        : laundry.state === 'overdue'
          ? `<span class="meta-pill pill-danger">Laundry Day ${laundry.daysSinceLastLaundry}</span>`
          : laundry.state === 'due'
            ? `<span class="meta-pill pill-warn">Laundry Day ${laundry.daysSinceLastLaundry}</span>`
            : `<span class="meta-pill pill-neutral">Day ${laundry.daysSinceLastLaundry}/${this.data.meta.laundryTargetDays || 7} laundry</span>`
      : '';

    const hasTravel = (day.flightIds?.length ?? 0) > 0 || (day.transitIds?.length ?? 0) > 0;
    const isDepartingHere = hasTravel && day.date === loc.departureDate;
    const isArrivingHere = hasTravel && day.date === loc.arrivalDate && day.locationId === loc.id;
    const travelRolePill = isDepartingHere
      ? '<span class="meta-pill pill-warn">✈️ Departure Day</span>'
      : isArrivingHere
        ? '<span class="meta-pill pill-good">📍 Arrival Day</span>'
        : '';

    const activitiesHtml = day.activities.map((a) => this.renderActivityItem(a)).join('');

    return `
      <details class="day-card" open>
        <summary class="day-card-summary">
          <div class="day-card-date">
            <span class="day-dow">${escapeHtml(formatDayOfWeek(day.date))}</span>
            <span class="day-num mono-text">${escapeHtml(formatDateShort(day.date))}</span>
            <span class="day-index">Day ${day.dayNumber}</span>
          </div>
          <div class="day-card-head-main">
            <div class="day-card-title">${escapeHtml(day.title)}</div>
            <div class="day-card-badges">
              ${travelRolePill}
              ${laundryPill}
              <span class="weather-inline-slot" data-weather-date="${escapeHtml(day.date)}"></span>
            </div>
          </div>
        </summary>
        <div class="day-card-body">
          <p class="day-summary-text">${escapeHtml(day.summary)}</p>
          <div class="activity-list">
            ${activitiesHtml}
          </div>
          ${
            day.meals && day.meals.length > 0
              ? `<div class="meals-row"><strong>Meals:</strong> ${escapeHtml(day.meals.join(' · '))}</div>`
              : ''
          }
          ${day.notes ? `<p class="card-note">${escapeHtml(day.notes)}</p>` : ''}
          <div class="day-card-footer">
            <button class="text-action-btn" data-timeline-date="${escapeHtml(day.date)}">
              Open in Full-Screen Timeline ↗
            </button>
          </div>
        </div>
      </details>
    `;
  }

  private renderActivityItem(a: ActivityItem): string {
    return `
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
                ? `<a class="inline-ext-link tiny-text" href="${escapeHtml(a.officialUrl)}" target="_blank" rel="noopener">Official Info ↗</a>`
                : ''
            }
          </div>
        </div>
      </div>
    `;
  }

  private async hydrateLocationWeather(loc: LocationItem, token: number): Promise<void> {
    const days = this.data.daysByLocation.get(loc.id) ?? [];
    const dates = days.map((d) => d.date);
    const { typicalByDate, forecastByDate } = await fetchLocationWeather(loc.id, loc.coords, dates);
    if (token !== this.renderToken) return;

    const strip = this.container.querySelector('#drawer-weather-container');
    if (!strip) return;

    if (dates.length === 0 || (typicalByDate.size === 0 && forecastByDate.size === 0)) {
      strip.innerHTML = `<div class="muted-text small-text">Weather data unavailable offline. Connect to load Open-Meteo historical &amp; forecast data.</div>`;
      return;
    }

    const unit = this.settings.tempUnit;
    strip.innerHTML = dates
      .map((d) => {
        const fc = forecastByDate.get(d);
        const typ = typicalByDate.get(d);
        const primary: WeatherDaySummary | undefined = fc || typ;
        if (!primary) return '';
        const wmo = describeWmoCode(primary.weatherCode);

        // Also hydrate inline day badge
        const slot = this.container.querySelector(`[data-weather-date="${d}"]`);
        if (slot) {
          slot.innerHTML = `<span class="meta-pill pill-weather" title="${
            fc ? 'Live forecast' : 'Typical historical average'
          }">${wmo.icon} ${formatTemp(primary.tempMaxC, unit)} / ${formatTemp(primary.tempMinC, unit)} ${
            fc ? '(Forecast)' : '(Typical)'
          }</span>`;
        }

        return `
          <div class="weather-tile ${fc ? 'is-forecast' : ''}">
            <div class="weather-tile-day">${escapeHtml(formatDayOfWeek(d))} ${escapeHtml(formatDateShort(d))}</div>
            <div class="weather-tile-icon">${wmo.icon}</div>
            <div class="weather-tile-temps mono-text">
              <strong>${formatTemp(primary.tempMaxC, unit)}</strong> / ${formatTemp(primary.tempMinC, unit)}
            </div>
            <div class="weather-tile-sub">
              ${fc ? '<span class="forecast-tag">Live Forecast</span>' : '<span>Typical Avg</span>'}
              ${
                typ && fc
                  ? `<div class="tiny-text muted-text">Typ: ${formatTemp(typ.tempMaxC, unit)}/${formatTemp(typ.tempMinC, unit)}</div>`
                  : ''
              }
              ${
                primary.precipProb !== undefined
                  ? `<div class="tiny-text muted-text">💧 ${primary.precipProb}%</div>`
                  : primary.precipMm !== undefined
                    ? `<div class="tiny-text muted-text">💧 ~${primary.precipMm}mm</div>`
                    : ''
              }
            </div>
          </div>
        `;
      })
      .join('');
  }

  private renderFlightBody(flight: FlightItem): string {
    const links = buildFlightDeepLinks(flight);
    const staticDiff = hasStaticScheduleChange(flight);

    const fromLoc = flight.fromLocationId ? this.data.locationMap.get(flight.fromLocationId) : null;
    const toLoc = flight.toLocationId ? this.data.locationMap.get(flight.toLocationId) : null;

    return `
      <header class="drawer-hero">
        <div class="hero-kicker">
          <span class="stop-chip chip-flight">✈️ Flight</span>
          <span>${escapeHtml(flight.airline)}</span>
        </div>
        <h2 class="drawer-title mono-text">${escapeHtml(flight.flightNumber)}</h2>
        <div class="hero-submeta">
          <span>${escapeHtml(formatDateFull(flight.date))}</span>
          <span>·</span>
          <span>${escapeHtml(flight.duration)}</span>
          ${flight.aircraft ? `<span>·</span><span>${escapeHtml(flight.aircraft)}</span>` : ''}
        </div>
      </header>

      <div class="flight-route-card">
        <div class="flight-endpoint">
          <div class="airport-code mono-text">${escapeHtml(flight.origin.code)}</div>
          <div class="airport-city">${escapeHtml(flight.origin.city)}</div>
          <div class="airport-time mono-text">${escapeHtml(formatIsoTime(flight.plannedDeparture))}</div>
          <div class="tiny-text muted-text">${escapeHtml(formatDateShort(flight.plannedDeparture.slice(0, 10)))}${
            flight.origin.terminal ? ` · T${escapeHtml(flight.origin.terminal)}` : ''
          }</div>
        </div>
        <div class="flight-route-mid">
          <span class="flight-duration mono-text">${escapeHtml(flight.duration)}</span>
          <div class="flight-route-line"></div>
          <span class="tiny-text muted-text">${escapeHtml(flight.cabin || 'Main Cabin')}</span>
        </div>
        <div class="flight-endpoint endpoint-right">
          <div class="airport-code mono-text">${escapeHtml(flight.destination.code)}</div>
          <div class="airport-city">${escapeHtml(flight.destination.city)}</div>
          <div class="airport-time mono-text">${escapeHtml(formatIsoTime(flight.plannedArrival))}</div>
          <div class="tiny-text muted-text">${escapeHtml(formatDateShort(flight.plannedArrival.slice(0, 10)))}${
            flight.destination.terminal ? ` · T${escapeHtml(flight.destination.terminal)}` : ''
          }</div>
        </div>
      </div>

      <section class="drawer-section">
        <div class="section-heading">
          <h3>Seats &amp; Cabin</h3>
        </div>
        <div class="info-card">
          <div class="seat-list">
            ${
              flight.seats.length > 0
                ? flight.seats
                    .map((s) => `<span class="seat-badge mono-text">Seat ${escapeHtml(s)}</span>`)
                    .join('')
                : '<span class="muted-text small-text">Seat assignments not yet entered.</span>'
            }
          </div>
          ${flight.operatedBy ? `<p class="tiny-text muted-text">Operated by ${escapeHtml(flight.operatedBy)}</p>` : ''}
          ${flight.notes ? `<p class="card-note">${escapeHtml(flight.notes)}</p>` : ''}
        </div>
      </section>

      <section class="drawer-section">
        <div class="section-heading">
          <h3>Schedule Change Check</h3>
          <span class="meta-pill ${staticDiff.changed ? 'pill-danger' : 'pill-good'}">
            ${staticDiff.changed ? 'Changed vs Original' : 'Matches Original Plan'}
          </span>
        </div>
        <div class="info-card ${staticDiff.changed ? 'card-alert' : ''}">
          <p class="small-text">${escapeHtml(staticDiff.summary)}</p>
          ${
            flight.previousSchedule
              ? `<p class="tiny-text muted-text mono-text">Previous: ${escapeHtml(
                  formatIsoDateAndTime(flight.previousSchedule.departure)
                )} → ${escapeHtml(formatIsoDateAndTime(flight.previousSchedule.arrival))}</p>`
              : ''
          }
        </div>
      </section>

      <section class="drawer-section">
        <div class="section-heading">
          <h3>Live Flight Status</h3>
          <button class="btn btn-secondary btn-sm" id="check-live-flight-btn">Query Live Status</button>
        </div>
        <div id="live-flight-status-box" class="info-card">
          <p class="muted-text small-text">
            ${
              this.settings.flightApiProvider !== 'none' && this.settings.flightApiKey
                ? 'Fetching live status via browser JavaScript…'
                : 'Live status queries directly from your browser when an API key is set in Settings, or use the live tracker links below.'
            }
          </p>
        </div>
      </section>

      <section class="drawer-section">
        <div class="section-heading">
          <h3>On-Time Performance &amp; Live Trackers</h3>
        </div>
        <div class="link-grid">
          <a class="ext-card-link" href="${escapeHtml(links.flightAware)}" target="_blank" rel="noopener">
            <strong>FlightAware Live ↗</strong>
            <span>Live map, airborne status &amp; gate</span>
          </a>
          <a class="ext-card-link" href="${escapeHtml(links.flightAwareOnTime)}" target="_blank" rel="noopener">
            <strong>On-Time History ↗</strong>
            <span>Recent arrival reliability &amp; delays</span>
          </a>
          <a class="ext-card-link" href="${escapeHtml(links.flightRadar24)}" target="_blank" rel="noopener">
            <strong>Flightradar24 ↗</strong>
            <span>Live aircraft radar &amp; tail history</span>
          </a>
          <a class="ext-card-link" href="${escapeHtml(links.airlineStatus || links.googleSearch)}" target="_blank" rel="noopener">
            <strong>${links.airlineStatus ? 'Airline Status ↗' : 'Google Flight Status ↗'}</strong>
            <span>Official carrier departure updates</span>
          </a>
        </div>
      </section>

      <div class="leg-jump-grid">
        ${
          fromLoc
            ? `<button class="leg-jump-btn" data-nav-kind="location" data-nav-id="${escapeHtml(fromLoc.id)}">
                <span class="leg-jump-dir">← Departing From</span>
                <strong>${escapeHtml(fromLoc.name)}</strong>
              </button>`
            : ''
        }
        ${
          toLoc
            ? `<button class="leg-jump-btn" data-nav-kind="location" data-nav-id="${escapeHtml(toLoc.id)}">
                <span class="leg-jump-dir">Arriving At →</span>
                <strong>${escapeHtml(toLoc.name)}</strong>
              </button>`
            : ''
        }
      </div>
    `;
  }

  private bindFlightLiveCheck(flight: FlightItem, token: number): void {
    const runQuery = async () => {
      const box = this.container.querySelector('#live-flight-status-box');
      if (!box) return;
      box.innerHTML = `<p class="muted-text small-text">Querying live flight status…</p>`;
      const res = await fetchLiveFlightStatus(flight, this.settings);
      if (token !== this.renderToken) return;

      if (res.error) {
        box.innerHTML = `
          <p class="small-text">${escapeHtml(res.error)}</p>
          ${
            res.provider === 'none'
              ? `<button class="btn btn-secondary btn-sm" id="open-settings-from-flight">Configure Live Flight API</button>`
              : ''
          }
        `;
        box.querySelector('#open-settings-from-flight')?.addEventListener('click', () => {
          this.callbacks.onOpenSettings();
        });
        return;
      }

      const badgeClass =
        res.status === 'active'
          ? 'pill-live'
          : res.status === 'landed' || res.status === 'scheduled'
            ? 'pill-good'
            : 'pill-danger';

      box.innerHTML = `
        <div class="live-status-head">
          <span class="meta-pill ${badgeClass}">${escapeHtml(res.statusLabel)}</span>
          <span class="tiny-text muted-text">Checked ${escapeHtml(res.fetchedAt)} via ${escapeHtml(res.provider)}</span>
        </div>
        <p class="small-text ${res.scheduleChanged ? 'text-danger' : ''}">
          <strong>${res.scheduleChanged ? '⚠️ Schedule Changed:' : '✓ On Planned Schedule:'}</strong>
          ${escapeHtml(res.changeSummary || '')}
        </p>
        <div class="meta-pills">
          ${res.departureTerminal ? `<span class="meta-pill">Dep T${escapeHtml(res.departureTerminal)}</span>` : ''}
          ${res.departureGate ? `<span class="meta-pill">Gate ${escapeHtml(res.departureGate)}</span>` : ''}
          ${res.arrivalTerminal ? `<span class="meta-pill">Arr T${escapeHtml(res.arrivalTerminal)}</span>` : ''}
          ${res.arrivalGate ? `<span class="meta-pill">Arr Gate ${escapeHtml(res.arrivalGate)}</span>` : ''}
          ${res.aircraft ? `<span class="meta-pill">${escapeHtml(res.aircraft)}</span>` : ''}
        </div>
      `;
    };

    this.container.querySelector('#check-live-flight-btn')?.addEventListener('click', runQuery);

    if (this.settings.flightApiProvider !== 'none' && this.settings.flightApiKey) {
      runQuery();
    }
  }

  private renderTransitBody(leg: TransitLeg): string {
    const icon = leg.type === 'tour_bus' ? '🚌' : leg.type === 'ferry' ? '⛴️' : '🚆';
    const typeLabel =
      leg.type === 'tour_bus'
        ? 'Tour Bus Itinerary'
        : leg.type === 'ferry'
          ? 'Ferry Crossing'
          : 'Ground Transfer';

    const fromLoc = leg.fromLocationId ? this.data.locationMap.get(leg.fromLocationId) : null;
    const toLoc = leg.toLocationId ? this.data.locationMap.get(leg.toLocationId) : null;

    const stopsHtml = leg.stops
      .map(
        (stop, idx) => `
        <li class="bus-stop-item ${stop.highlight ? 'is-highlight' : ''}">
          <div class="bus-stop-marker">${idx + 1}</div>
          <div class="bus-stop-content">
            <div class="bus-stop-header">
              <strong>${escapeHtml(stop.name)}</strong>
              ${stop.time ? `<span class="mono-text tiny-text">${escapeHtml(stop.time)}</span>` : ''}
            </div>
            ${stop.duration ? `<div class="tiny-text muted-text">Duration: ${escapeHtml(stop.duration)}</div>` : ''}
            <p class="activity-desc">${escapeHtml(stop.description)}</p>
            ${
              stop.officialUrl
                ? `<a class="inline-ext-link tiny-text" href="${escapeHtml(stop.officialUrl)}" target="_blank" rel="noopener">Official Site / Info ↗</a>`
                : ''
            }
          </div>
        </li>
      `
      )
      .join('');

    return `
      <header class="drawer-hero">
        <div class="hero-kicker">
          <span class="stop-chip chip-bus">${icon} ${escapeHtml(typeLabel)}</span>
          <span>${escapeHtml(leg.operator)}</span>
        </div>
        <h2 class="drawer-title">${escapeHtml(leg.name)}</h2>
        <div class="hero-submeta">
          <span>${escapeHtml(formatDateFull(leg.date))}</span>
          ${leg.departureTime ? `<span>·</span><span class="mono-text">${escapeHtml(leg.departureTime)} – ${escapeHtml(leg.arrivalTime || '')}</span>` : ''}
          ${leg.duration ? `<span>·</span><span>${escapeHtml(leg.duration)}</span>` : ''}
        </div>
        <p class="hero-summary">${escapeHtml(leg.summary)}</p>
        ${
          leg.officialUrl
            ? `<p class="small-text"><a class="inline-ext-link" href="${escapeHtml(leg.officialUrl)}" target="_blank" rel="noopener">Operator / Tour Details ↗</a></p>`
            : ''
        }
      </header>

      <section class="drawer-section">
        <div class="section-heading">
          <h3>Full Stop-by-Stop Itinerary (${leg.stops.length} stops)</h3>
        </div>
        <ol class="bus-stop-timeline">
          ${stopsHtml}
        </ol>
        ${leg.notes ? `<div class="info-card"><p class="card-note">${escapeHtml(leg.notes)}</p></div>` : ''}
      </section>

      <div class="leg-jump-grid">
        ${
          fromLoc
            ? `<button class="leg-jump-btn" data-nav-kind="location" data-nav-id="${escapeHtml(fromLoc.id)}">
                <span class="leg-jump-dir">← Departing From</span>
                <strong>${escapeHtml(fromLoc.name)}</strong>
              </button>`
            : ''
        }
        ${
          toLoc
            ? `<button class="leg-jump-btn" data-nav-kind="location" data-nav-id="${escapeHtml(toLoc.id)}">
                <span class="leg-jump-dir">Arriving At →</span>
                <strong>${escapeHtml(toLoc.name)}</strong>
              </button>`
            : ''
        }
      </div>
    `;
  }
}
