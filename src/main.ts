import './styles.css';
import { MapView } from './components/MapView';
import { MealsCalendarView } from './components/MealsCalendarView';
import { PackingSimulatorView } from './components/PackingSimulatorView';
import { SettingsModal } from './components/SettingsModal';
import { SideDrawer } from './components/SideDrawer';
import { TimelineView } from './components/TimelineView';
import { WeatherCalendarView } from './components/WeatherCalendarView';
import { loadTripData } from './services/dataLoader';
import { clearAppCaches, loadSettings, saveSettings } from './services/settingsService';
import type { LoadedTripData, SequenceNode, UserSettings } from './types';
import { escapeHtml } from './utils/formatters';

type ActiveMode = 'map' | 'timeline' | 'weather' | 'meals' | 'packing';

class DownUnderApp {
  private root: HTMLElement;
  private data!: LoadedTripData;
  private settings: UserSettings;
  private mode: ActiveMode = 'map';

  private mapView!: MapView;
  private drawer!: SideDrawer;
  private timelineView!: TimelineView;
  private weatherCalendarView!: WeatherCalendarView;
  private mealsCalendarView!: MealsCalendarView;
  private packingSimulatorView!: PackingSimulatorView;
  private settingsModal!: SettingsModal;

  constructor(root: HTMLElement) {
    this.root = root;
    this.settings = loadSettings();
    this.applyTheme(this.settings.theme);
  }

  public async init(): Promise<void> {
    this.root.innerHTML = `
      <div class="boot-screen">
        <div class="boot-spinner"></div>
        <p>Loading New Zealand &amp; Australia itinerary…</p>
      </div>
    `;

    try {
      this.data = await loadTripData();
    } catch (err) {
      this.root.innerHTML = `
        <div class="boot-screen">
          <h1>Unable to load trip data</h1>
          <p class="muted-text">${escapeHtml(err instanceof Error ? err.message : String(err))}</p>
        </div>
      `;
      return;
    }

    document.title = `${this.data.meta.title} — Trip Planner`;
    this.renderShell();
    this.mountComponents();
    this.bindGlobalEvents();
    this.handleHashRoute();
  }

  private applyTheme(theme: 'light' | 'dark'): void {
    document.documentElement.dataset.theme = theme;
  }

  private renderShell(): void {
    const sampleBanner = this.data.meta.isSampleData
      ? `<div class="sample-banner" role="status">
           <span><strong>Preview Dataset Active:</strong> Upload <code>NZ_Aus trip flight info.txt</code> and <code>booking-document-direct-client (1).pdf</code> to populate your exact itinerary in <code>public/data/*.json</code>.</span>
         </div>`
      : '';

    this.root.innerHTML = `
      <div class="app-layout">
        <header class="top-nav">
          <div class="nav-brand">
            <img src="./favicon.svg" alt="" class="brand-icon" width="28" height="28" />
            <div class="brand-text">
              <span class="brand-title">${escapeHtml(this.data.meta.title)}</span>
              <span class="brand-sub mono-text">${escapeHtml(this.data.meta.startDate)} → ${escapeHtml(this.data.meta.endDate)}</span>
            </div>
          </div>

          <nav class="mode-switch" aria-label="Primary views">
            <button class="mode-btn is-active" id="nav-map-btn" data-mode="map">Map View</button>
            <button class="mode-btn" id="nav-timeline-btn" data-mode="timeline">Timeline</button>
            <button class="mode-btn" id="nav-weather-btn" data-mode="weather">☀️ Weather</button>
            <button class="mode-btn" id="nav-meals-btn" data-mode="meals">🍽️ Meals</button>
            <button class="mode-btn" id="nav-packing-btn" data-mode="packing">🧳 Packing</button>
            <button class="mode-btn" id="nav-laundry-btn" data-mode="laundry">🧺 Laundry</button>
          </nav>

          <div class="nav-actions">
            <button class="icon-btn" id="theme-toggle-btn" title="Toggle Light/Dark theme" aria-label="Toggle theme">
              ${this.settings.theme === 'dark' ? '☀️' : '🌙'}
            </button>
            <button class="btn btn-secondary btn-sm" id="open-settings-btn" title="Settings & Live Flight API">
              Settings
            </button>
          </div>
        </header>

        ${sampleBanner}

        <main class="main-stage">
          <section class="map-workspace is-active" id="map-workspace" aria-label="Interactive trip map">
            <div id="map-canvas" class="map-canvas"></div>

            <div class="map-floating-controls" aria-label="Map layers">
              <label class="map-toggle">
                <input type="checkbox" id="toggle-flights-layer" checked />
                <span class="legend-swatch swatch-flight"></span>
                <span>Flights</span>
              </label>
              <label class="map-toggle">
                <input type="checkbox" id="toggle-transit-layer" checked />
                <span class="legend-swatch swatch-bus"></span>
                <span>Tour Bus / Ground</span>
              </label>
              <button class="btn btn-ghost btn-xs" id="fit-route-btn" title="Zoom to full trip">Fit Route</button>
            </div>

            <aside class="side-drawer" id="side-drawer" aria-hidden="true" aria-label="Item details"></aside>
          </section>

          <section class="timeline-workspace" id="timeline-workspace" aria-label="Full-screen trip itinerary"></section>
          <section class="weather-workspace" id="weather-workspace" aria-label="Weather and packing calendar"></section>
          <section class="meals-workspace" id="meals-workspace" aria-label="Meals, tours, and dining calendar"></section>
          <section class="packing-workspace" id="packing-workspace" aria-label="Suitcase packing and laundry simulator"></section>
        </main>
      </div>
    `;
  }

  private mountComponents(): void {
    const mapCanvas = this.root.querySelector<HTMLElement>('#map-canvas')!;
    const drawerEl = this.root.querySelector<HTMLElement>('#side-drawer')!;
    const timelineEl = this.root.querySelector<HTMLElement>('#timeline-workspace')!;
    const weatherEl = this.root.querySelector<HTMLElement>('#weather-workspace')!;
    const mealsEl = this.root.querySelector<HTMLElement>('#meals-workspace')!;
    const packingEl = this.root.querySelector<HTMLElement>('#packing-workspace')!;

    this.mapView = new MapView(mapCanvas, this.data, this.settings.theme, (selection) => {
      this.selectOnMap(selection.kind, selection.id, true);
    });

    this.drawer = new SideDrawer(drawerEl, this.data, this.settings, {
      onNavigate: (target) => this.selectOnMap(target.kind, target.id, true),
      onClose: () => {
        this.mapView.clearSelection();
        if (window.location.hash.startsWith('#/map/')) {
          history.replaceState(null, '', '#/map');
        }
      },
      onOpenSettings: () => this.settingsModal.open(this.settings),
      onOpenTimelineDay: (date) => {
        this.switchMode('timeline', true);
        this.timelineView.scrollToDate(date);
      }
    });

    this.timelineView = new TimelineView(timelineEl, this.data, this.settings, {
      onShowOnMap: (target) => {
        this.switchMode('map', false);
        this.selectOnMap(target.kind, target.id, true);
      }
    });
    this.timelineView.render();

    this.weatherCalendarView = new WeatherCalendarView(weatherEl, this.data, this.settings, {
      onShowLocationOnMap: (target) => {
        this.switchMode('map', false);
        this.selectOnMap(target.kind, target.id, true);
      },
      onOpenTimelineDay: (date) => {
        this.switchMode('timeline', true);
        this.timelineView.scrollToDate(date);
      }
    });
    this.weatherCalendarView.render();

    this.mealsCalendarView = new MealsCalendarView(mealsEl, this.data, {
      onShowLocationOnMap: (target) => {
        this.switchMode('map', false);
        this.selectOnMap(target.kind, target.id, true);
      },
      onOpenTimelineDay: (date) => {
        this.switchMode('timeline', true);
        this.timelineView.scrollToDate(date);
      }
    });
    this.mealsCalendarView.render();

    this.packingSimulatorView = new PackingSimulatorView(packingEl, this.data, this.settings);

    this.settingsModal = new SettingsModal({
      onSave: (updated) => {
        this.settings = updated;
        saveSettings(updated);
        this.applyTheme(updated.theme);
        this.mapView.setTheme(updated.theme);
        this.drawer.updateSettings(updated);
        this.timelineView.updateSettings(updated);
        this.weatherCalendarView.updateSettings(updated);
        this.packingSimulatorView.updateSettings(updated);
        const themeBtn = this.root.querySelector('#theme-toggle-btn');
        if (themeBtn) themeBtn.textContent = updated.theme === 'dark' ? '☀️' : '🌙';
      },
      onClearCache: () => {
        clearAppCaches();
        this.timelineView.updateSettings(this.settings);
        this.weatherCalendarView.updateSettings(this.settings);
      }
    });
  }

  private bindGlobalEvents(): void {
    this.root.querySelector('#nav-map-btn')?.addEventListener('click', () => {
      this.switchMode('map', true);
    });

    this.root.querySelector('#nav-timeline-btn')?.addEventListener('click', () => {
      this.switchMode('timeline', true);
      this.timelineView.setFilter('all');
    });

    this.root.querySelector('#nav-weather-btn')?.addEventListener('click', () => {
      this.switchMode('weather', true);
    });

    this.root.querySelector('#nav-meals-btn')?.addEventListener('click', () => {
      this.switchMode('meals', true);
    });

    this.root.querySelector('#nav-packing-btn')?.addEventListener('click', () => {
      this.switchMode('packing', true);
    });

    this.root.querySelector('#nav-laundry-btn')?.addEventListener('click', () => {
      this.switchMode('timeline', false);
      this.timelineView.setFilter('laundry');
      this.updateNavActive('laundry');
      history.replaceState(null, '', '#/timeline/laundry');
    });

    this.root.querySelector('#theme-toggle-btn')?.addEventListener('click', () => {
      const nextTheme = this.settings.theme === 'dark' ? 'light' : 'dark';
      this.settings = { ...this.settings, theme: nextTheme };
      saveSettings(this.settings);
      this.applyTheme(nextTheme);
      this.mapView.setTheme(nextTheme);
      const btn = this.root.querySelector('#theme-toggle-btn');
      if (btn) btn.textContent = nextTheme === 'dark' ? '☀️' : '🌙';
    });

    this.root.querySelector('#open-settings-btn')?.addEventListener('click', () => {
      this.settingsModal.open(this.settings);
    });

    this.root
      .querySelector<HTMLInputElement>('#toggle-flights-layer')
      ?.addEventListener('change', (e) => {
        this.mapView.setLayerVisibility('flights', (e.target as HTMLInputElement).checked);
      });

    this.root
      .querySelector<HTMLInputElement>('#toggle-transit-layer')
      ?.addEventListener('change', (e) => {
        this.mapView.setLayerVisibility('transit', (e.target as HTMLInputElement).checked);
      });

    this.root.querySelector('#fit-route-btn')?.addEventListener('click', () => {
      this.mapView.fitTripBounds();
    });

    window.addEventListener('hashchange', () => this.handleHashRoute());
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        this.settingsModal.close();
        this.drawer.close();
        this.mapView.clearSelection();
      }
    });
  }

  private updateNavActive(
    which: 'map' | 'timeline' | 'weather' | 'meals' | 'packing' | 'laundry'
  ): void {
    this.root.querySelector('#nav-map-btn')?.classList.toggle('is-active', which === 'map');
    this.root
      .querySelector('#nav-timeline-btn')
      ?.classList.toggle('is-active', which === 'timeline');
    this.root.querySelector('#nav-weather-btn')?.classList.toggle('is-active', which === 'weather');
    this.root.querySelector('#nav-meals-btn')?.classList.toggle('is-active', which === 'meals');
    this.root.querySelector('#nav-packing-btn')?.classList.toggle('is-active', which === 'packing');
    this.root.querySelector('#nav-laundry-btn')?.classList.toggle('is-active', which === 'laundry');
  }

  private switchMode(mode: ActiveMode, updateHash: boolean): void {
    this.mode = mode;
    const mapWs = this.root.querySelector('#map-workspace')!;
    const tlWs = this.root.querySelector('#timeline-workspace')!;
    const wxWs = this.root.querySelector('#weather-workspace')!;
    const mealsWs = this.root.querySelector('#meals-workspace')!;
    const packWs = this.root.querySelector('#packing-workspace')!;

    mapWs.classList.toggle('is-active', mode === 'map');
    tlWs.classList.toggle('is-active', mode === 'timeline');
    wxWs.classList.toggle('is-active', mode === 'weather');
    mealsWs.classList.toggle('is-active', mode === 'meals');
    packWs.classList.toggle('is-active', mode === 'packing');
    this.updateNavActive(mode);

    if (mode === 'map') {
      this.mapView.invalidateSize();
    } else if (mode === 'packing') {
      this.packingSimulatorView.init();
    }

    if (updateHash) {
      const targetHash =
        mode === 'map'
          ? '#/map'
          : mode === 'weather'
            ? '#/weather'
            : mode === 'meals'
              ? '#/meals'
              : mode === 'packing'
                ? '#/packing'
                : '#/timeline';
      history.replaceState(null, '', targetHash);
    }
  }

  private selectOnMap(kind: SequenceNode['kind'], id: string, updateHash: boolean): void {
    if (this.mode !== 'map') {
      this.switchMode('map', false);
    }
    this.mapView.focusSelection(kind, id);
    this.drawer.open(kind, id);
    if (updateHash) {
      history.replaceState(null, '', `#/map/${kind}/${encodeURIComponent(id)}`);
    }
  }

  private handleHashRoute(): void {
    const hash = window.location.hash || '#/map';
    if (hash.startsWith('#/packing')) {
      this.switchMode('packing', false);
      return;
    }
    if (hash.startsWith('#/meals')) {
      this.switchMode('meals', false);
      return;
    }
    if (hash.startsWith('#/weather')) {
      this.switchMode('weather', false);
      return;
    }
    if (hash.startsWith('#/timeline/laundry')) {
      this.switchMode('timeline', false);
      this.timelineView.setFilter('laundry');
      this.updateNavActive('laundry');
      return;
    }
    if (hash.startsWith('#/timeline')) {
      this.switchMode('timeline', false);
      return;
    }
    const match = hash.match(/^#\/map\/(location|flight|transit)\/(.+)$/);
    if (match) {
      const kind = match[1] as SequenceNode['kind'];
      const id = decodeURIComponent(match[2]);
      this.selectOnMap(kind, id, false);
    } else {
      this.switchMode('map', false);
    }
  }
}

const rootEl = document.getElementById('app');
if (rootEl) {
  const app = new DownUnderApp(rootEl);
  app.init();
}
