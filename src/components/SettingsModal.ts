import type { UserSettings } from '../types';
import { escapeHtml } from '../utils/formatters';

export interface SettingsModalCallbacks {
  onSave: (settings: UserSettings) => void;
  onClearCache: () => void;
}

export class SettingsModal {
  private overlay: HTMLElement;
  private callbacks: SettingsModalCallbacks;

  constructor(callbacks: SettingsModalCallbacks) {
    this.callbacks = callbacks;
    this.overlay = document.createElement('div');
    this.overlay.className = 'modal-overlay';
    this.overlay.setAttribute('aria-hidden', 'true');
    this.overlay.addEventListener('click', (e) => {
      if (e.target === this.overlay) this.close();
    });
    document.body.appendChild(this.overlay);
  }

  public open(current: UserSettings): void {
    this.overlay.innerHTML = `
      <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="settings-title">
        <div class="modal-header">
          <div>
            <h2 id="settings-title">Trip Planner Settings</h2>
            <p class="muted-text">Preferences are saved locally in your browser — never committed to GitHub.</p>
          </div>
          <button class="icon-btn" id="close-settings-btn" aria-label="Close settings">&times;</button>
        </div>

        <form id="settings-form" class="modal-body">
          <div class="form-row">
            <label for="setting-theme">Appearance</label>
            <select id="setting-theme" name="theme">
              <option value="light" ${current.theme === 'light' ? 'selected' : ''}>Light (Editorial)</option>
              <option value="dark" ${current.theme === 'dark' ? 'selected' : ''}>Dark (Midnight Ocean)</option>
            </select>
          </div>

          <div class="form-row">
            <label for="setting-temp">Temperature Unit</label>
            <select id="setting-temp" name="tempUnit">
              <option value="F" ${current.tempUnit === 'F' ? 'selected' : ''}>Fahrenheit (°F)</option>
              <option value="C" ${current.tempUnit === 'C' ? 'selected' : ''}>Celsius (°C)</option>
            </select>
          </div>

          <hr class="divider" />

          <div class="form-section-title">Live Flight Status API (Optional)</div>
          <p class="muted-text small-text">
            Weather works automatically with zero setup via Open-Meteo. To check live in-air flight status, gates, and schedule changes directly on this page, add a free API key from
            <a href="https://rapidapi.com/aedbx-aedbx/api/aerodatabox" target="_blank" rel="noopener">AeroDataBox (RapidAPI)</a>
            or
            <a href="https://airlabs.co/" target="_blank" rel="noopener">AirLabs</a>.
          </p>

          <div class="form-row">
            <label for="setting-provider">Flight API Provider</label>
            <select id="setting-provider" name="flightApiProvider">
              <option value="none" ${current.flightApiProvider === 'none' ? 'selected' : ''}>Direct links only (no live API key)</option>
              <option value="aerodatabox" ${current.flightApiProvider === 'aerodatabox' ? 'selected' : ''}>AeroDataBox (RapidAPI)</option>
              <option value="airlabs" ${current.flightApiProvider === 'airlabs' ? 'selected' : ''}>AirLabs</option>
            </select>
          </div>

          <div class="form-row">
            <label for="setting-apikey">API Key (stored in localStorage only)</label>
            <input
              id="setting-apikey"
              name="flightApiKey"
              type="password"
              placeholder="Paste your API key here..."
              value="${escapeHtml(current.flightApiKey)}"
              autocomplete="off"
            />
          </div>

          <div class="modal-footer">
            <button type="button" class="btn btn-ghost" id="clear-cache-btn">Clear Cached Weather</button>
            <div class="modal-footer-right">
              <button type="button" class="btn btn-secondary" id="cancel-settings-btn">Cancel</button>
              <button type="submit" class="btn btn-primary">Save Settings</button>
            </div>
          </div>
        </form>
      </div>
    `;

    this.overlay.classList.add('is-open');
    this.overlay.setAttribute('aria-hidden', 'false');

    this.overlay.querySelector('#close-settings-btn')?.addEventListener('click', () => this.close());
    this.overlay.querySelector('#cancel-settings-btn')?.addEventListener('click', () => this.close());
    this.overlay.querySelector('#clear-cache-btn')?.addEventListener('click', () => {
      this.callbacks.onClearCache();
      const btn = this.overlay.querySelector('#clear-cache-btn');
      if (btn) btn.textContent = 'Cache Cleared ✓';
    });

    this.overlay.querySelector('#settings-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const form = e.target as HTMLFormElement;
      const fd = new FormData(form);
      const updated: UserSettings = {
        theme: fd.get('theme') === 'dark' ? 'dark' : 'light',
        tempUnit: fd.get('tempUnit') === 'C' ? 'C' : 'F',
        flightApiProvider:
          fd.get('flightApiProvider') === 'aerodatabox' || fd.get('flightApiProvider') === 'airlabs'
            ? (fd.get('flightApiProvider') as 'aerodatabox' | 'airlabs')
            : 'none',
        flightApiKey: String(fd.get('flightApiKey') || '').trim()
      };
      this.callbacks.onSave(updated);
      this.close();
    });
  }

  public close(): void {
    this.overlay.classList.remove('is-open');
    this.overlay.setAttribute('aria-hidden', 'true');
  }
}
