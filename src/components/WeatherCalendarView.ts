import type { DayPlan, LoadedTripData, SequenceNode, UserSettings } from '../types';
import { fetchLocationWeather } from '../services/weatherService';
import {
  classifyTempBand,
  describeWmoCode,
  escapeHtml,
  formatDateRange,
  formatDateShort,
  formatDayOfWeek,
  formatIsoTime,
  formatTemp,
  parseLocalDate,
  TEMP_BANDS,
  type TempBandId
} from '../utils/formatters';

export interface WeatherCalendarCallbacks {
  onShowLocationOnMap: (target: { kind: SequenceNode['kind']; id: string }) => void;
  onOpenTimelineDay: (date: string) => void;
}

function toIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export class WeatherCalendarView {
  private container: HTMLElement;
  private data: LoadedTripData;
  private settings: UserSettings;
  private callbacks: WeatherCalendarCallbacks;
  private renderToken = 0;
  private activeBandFilter: TempBandId | null = null;

  constructor(
    container: HTMLElement,
    data: LoadedTripData,
    settings: UserSettings,
    callbacks: WeatherCalendarCallbacks
  ) {
    this.container = container;
    this.data = data;
    this.settings = settings;
    this.callbacks = callbacks;
  }

  public updateSettings(settings: UserSettings): void {
    this.settings = settings;
    this.render();
  }

  private deriveDaySpan(day: DayPlan): string {
    if (day.dayStartTime && day.dayEndTime) {
      return `${day.dayStartTime} – ${day.dayEndTime}`;
    }
    if (day.dayStartTime) {
      return day.dayStartTime;
    }

    const starts: string[] = [];
    const ends: string[] = [];

    (day.transitIds ?? []).forEach((tid) => {
      const t = this.data.transitMap.get(tid);
      if (t?.departureTime) starts.push(t.departureTime);
      if (t?.arrivalTime) ends.push(t.arrivalTime);
    });

    (day.flightIds ?? []).forEach((fid) => {
      const f = this.data.flightMap.get(fid);
      if (f) {
        if (f.date === day.date) starts.push(formatIsoTime(f.plannedDeparture));
        if (f.plannedArrival.slice(0, 10) === day.date) ends.push(formatIsoTime(f.plannedArrival));
      }
    });

    if (starts.length === 0 && day.activities.length > 0) {
      const timed = day.activities.find((a) => a.time && /\d/.test(a.time));
      if (timed?.time) starts.push(timed.time);
    }

    if (starts.length > 0 && ends.length > 0) {
      return `${starts[0]} – ${ends[ends.length - 1]}`;
    }
    if (starts.length > 0) return `Starts ${starts[0]}`;
    return 'Flexible / Free Day';
  }

  public render(): void {
    const token = ++this.renderToken;
    const dayByDate = new Map<string, DayPlan>();
    this.data.days.forEach((d) => dayByDate.set(d.date, d));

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
            <p class="cal-transit-note">Overnight Pacific flight (NZ 5) from Los Angeles to Auckland — calendar skips this date westbound.</p>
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
    const unit = this.settings.tempUnit;

    const bandCardsHtml = TEMP_BANDS.map(
      (b) => `
      <button
        class="temp-band-card band-${b.id} ${this.activeBandFilter === b.id ? 'is-active' : ''}"
        data-band-filter="${b.id}"
        title="Click to highlight ${b.label} days (${unit === 'F' ? b.rangeF : b.rangeC})"
      >
        <div class="temp-band-top">
          <span class="temp-band-icon">${b.icon}</span>
          <span class="temp-band-count mono-text" data-band-count="${b.id}">—</span>
        </div>
        <div class="temp-band-label">${b.label}</div>
        <div class="temp-band-range mono-text">${unit === 'F' ? b.rangeF : b.rangeC}</div>
      </button>
    `
    ).join('');

    this.container.innerHTML = `
      <div class="cal-shell">
        <header class="cal-header">
          <div>
            <div class="hero-kicker">
              <span class="stop-chip">☀️ Weather &amp; Packing Calendar</span>
              <span class="mono-text">${escapeHtml(formatDateRange(this.data.meta.startDate, this.data.meta.endDate))}</span>
            </div>
            <h1 class="timeline-title">Daily Weather, Daylight &amp; Tour Gear</h1>
            <p class="muted-text">
              City-by-city typical/forecast weather, local sunrise &amp; sunset, known tour hours, and special clothing requirements for every day of the trip.
            </p>
          </div>
          <div class="cal-legend">
            <span class="meta-pill pill-weather">Live Forecast (≤16d) / Typical Avg</span>
            <span class="meta-pill pill-neutral">🌅 Sunrise · 🌇 Sunset (Local)</span>
            <span class="meta-pill pill-laundry">🧺 Laundry Day</span>
          </div>
        </header>

        <section class="temp-band-summary" aria-label="Weather day counts by temperature range">
          <div class="temp-band-summary-head">
            <span class="cal-gear-heading">Packing Breakdown (Days by Daytime High — Click to Highlight)</span>
            <button class="text-action-btn tiny-text ${this.activeBandFilter ? '' : 'is-hidden'}" id="clear-band-filter-btn">
              Show All Days
            </button>
          </div>
          <div class="temp-band-grid">
            ${bandCardsHtml}
          </div>
        </section>

        <div class="cal-weekdays" aria-hidden="true">
          ${weekdays.map((w) => `<div class="cal-weekday-head">${w}</div>`).join('')}
        </div>

        <div class="cal-grid">
          ${cells.join('')}
        </div>
      </div>
    `;

    this.bindEvents();
    this.hydrateCalendarWeather(token);
  }

  private renderTripDayCell(day: DayPlan): string {
    const loc = this.data.locationMap.get(day.locationId);
    const laundry = this.data.laundryByDate.get(day.date);
    const span = this.deriveDaySpan(day);
    const gear = day.clothingRequirements ?? [];

    return `
      <article class="cal-cell cal-cell-trip ${laundry?.isLaundryDay ? 'is-laundry-day' : ''}" data-cal-day-card="${escapeHtml(day.date)}">
        <div class="cal-cell-top">
          <div class="cal-date-group">
            <span class="cal-date-label mono-text">${escapeHtml(formatDateShort(day.date))}</span>
            <span class="cal-dow-mobile">${escapeHtml(formatDayOfWeek(day.date))}</span>
          </div>
          <div class="cal-top-right">
            ${laundry?.isLaundryDay ? '<span class="cal-laundry-icon" title="Expected Laundry Day">🧺</span>' : ''}
            <span class="cal-day-chip">Day ${day.dayNumber}</span>
          </div>
        </div>

        ${
          loc
            ? `<button class="cal-city-btn" data-cal-map-loc="${escapeHtml(loc.id)}" title="View ${escapeHtml(loc.name)} on Map">
                📍 ${escapeHtml(loc.name)}
              </button>`
            : `<div class="cal-city-static">${escapeHtml(day.locationId)}</div>`
        }

        <div class="cal-weather-box" data-cal-weather="${escapeHtml(day.locationId)}|${escapeHtml(day.date)}">
          <span class="tiny-text muted-text">Loading weather &amp; daylight…</span>
        </div>

        <div class="cal-hours-row" title="Known tour/flight schedule window">
          <span class="cal-hours-label">🕒</span>
          <span class="mono-text">${escapeHtml(span)}</span>
        </div>

        ${
          gear.length > 0
            ? `<div class="cal-gear-list">
                <div class="cal-gear-heading">🧥 Tour Clothing / Gear</div>
                <ul>
                  ${gear.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}
                </ul>
              </div>`
            : ''
        }

        <div class="cal-cell-footer">
          <button class="text-action-btn tiny-text" data-cal-timeline-date="${escapeHtml(day.date)}">
            Full Day Details ↗
          </button>
        </div>
      </article>
    `;
  }

  private applyBandHighlight(): void {
    this.container.querySelectorAll<HTMLElement>('[data-band-filter]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.bandFilter === this.activeBandFilter);
    });
    const clearBtn = this.container.querySelector('#clear-band-filter-btn');
    clearBtn?.classList.toggle('is-hidden', !this.activeBandFilter);

    this.container.querySelectorAll<HTMLElement>('[data-cal-day-card]').forEach((card) => {
      const band = card.dataset.tempBand;
      const dimmed = Boolean(this.activeBandFilter && band && band !== this.activeBandFilter);
      card.classList.toggle('is-band-dimmed', dimmed);
    });
  }

  private bindEvents(): void {
    this.container.querySelectorAll<HTMLElement>('[data-band-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const clicked = btn.dataset.bandFilter as TempBandId;
        this.activeBandFilter = this.activeBandFilter === clicked ? null : clicked;
        this.applyBandHighlight();
      });
    });

    this.container.querySelector('#clear-band-filter-btn')?.addEventListener('click', () => {
      this.activeBandFilter = null;
      this.applyBandHighlight();
    });

    this.container.querySelectorAll<HTMLElement>('[data-cal-map-loc]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.callbacks.onShowLocationOnMap({ kind: 'location', id: btn.dataset.calMapLoc! });
      });
    });

    this.container.querySelectorAll<HTMLElement>('[data-cal-timeline-date]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.callbacks.onOpenTimelineDay(btn.dataset.calTimelineDate!);
      });
    });
  }

  private async hydrateCalendarWeather(token: number): Promise<void> {
    const unit = this.settings.tempUnit;
    const bandCounts: Record<TempBandId, number> = {
      warm: 0,
      cool: 0,
      cooler: 0,
      cold: 0
    };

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
        if (token !== this.renderToken) return;

        dates.forEach((date) => {
          const box = this.container.querySelector(`[data-cal-weather="${loc.id}|${date}"]`);
          const card = this.container.querySelector<HTMLElement>(`[data-cal-day-card="${date}"]`);
          if (!box) return;

          const fc = forecastByDate.get(date);
          const typ = typicalByDate.get(date);
          const w = fc || typ;
          if (!w) {
            box.innerHTML = `<span class="tiny-text muted-text">Weather unavailable offline</span>`;
            return;
          }

          const band = classifyTempBand(w.tempMaxC);
          bandCounts[band.id] += 1;
          if (card) {
            card.dataset.tempBand = band.id;
          }

          const wmo = describeWmoCode(w.weatherCode);
          const precipText =
            w.precipProb !== undefined
              ? `💧 ${w.precipProb}%`
              : w.precipMm !== undefined
                ? `💧 ${w.precipMm}mm`
                : '';

          const sunHtml =
            w.sunrise || w.sunset
              ? `<div class="cal-sun-row mono-text">
                  ${w.sunrise ? `<span>🌅 ${escapeHtml(w.sunrise)}</span>` : ''}
                  ${w.sunset ? `<span>🌇 ${escapeHtml(w.sunset)}</span>` : ''}
                </div>`
              : '';

          box.innerHTML = `
            <div class="cal-weather-main">
              <span class="cal-weather-icon" title="${escapeHtml(wmo.label)}">${wmo.icon}</span>
              <div class="cal-weather-temps">
                <div class="cal-temp-line">
                  <span class="mono-text"><strong>${formatTemp(w.tempMaxC, unit)}</strong> / ${formatTemp(w.tempMinC, unit)}</span>
                  <span class="temp-band-pill band-${band.id}">${band.label}</span>
                </div>
                <span class="cal-weather-meta">
                  ${fc ? '<span class="forecast-tag">Forecast</span>' : 'Typical'}
                  ${precipText ? ` · ${precipText}` : ''}
                </span>
              </div>
            </div>
            ${sunHtml}
          `;
        });
      })
    );

    if (token !== this.renderToken) return;

    // Update top temperature-band summary counts
    TEMP_BANDS.forEach((b) => {
      const el = this.container.querySelector(`[data-band-count="${b.id}"]`);
      if (el) {
        const count = bandCounts[b.id];
        el.textContent = `${count} ${count === 1 ? 'day' : 'days'}`;
      }
    });

    this.applyBandHighlight();
  }
}
