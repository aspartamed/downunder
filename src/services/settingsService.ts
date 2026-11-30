import type { UserSettings } from '../types';

const STORAGE_KEY = 'downunder_user_settings_v1';

const DEFAULT_SETTINGS: UserSettings = {
  theme: 'light',
  tempUnit: 'F',
  flightApiProvider: 'none',
  flightApiKey: ''
};

export function loadSettings(): UserSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<UserSettings>;
    return {
      theme: parsed.theme === 'dark' ? 'dark' : 'light',
      tempUnit: parsed.tempUnit === 'C' ? 'C' : 'F',
      flightApiProvider:
        parsed.flightApiProvider === 'aerodatabox' || parsed.flightApiProvider === 'airlabs'
          ? parsed.flightApiProvider
          : 'none',
      flightApiKey: typeof parsed.flightApiKey === 'string' ? parsed.flightApiKey : ''
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: UserSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage quota errors
  }
}

export function clearAppCaches(): void {
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && (k.startsWith('downunder_weather_') || k.startsWith('downunder_flight_'))) {
        keysToRemove.push(k);
      }
    }
    keysToRemove.forEach((k) => localStorage.removeItem(k));
  } catch {
    // ignore
  }
}
