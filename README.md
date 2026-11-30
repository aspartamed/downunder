# Down Under — NZ & Australia Trip Planner

A 100% data-driven GitHub Pages travel planner with an interactive map, slide-over detail drawer, full-screen chronological timeline, live Open-Meteo weather (historical typical + 16-day forecast), live client-side flight status & schedule-change checking, stop-by-stop tour bus itineraries, and an automated ~7-day laundry planner.

## Updating Trip Data (No Code Changes Required)

Edit any of the modular JSON files under `public/data/` directly on GitHub or locally and push to `main` — GitHub Actions automatically rebuilds and publishes the site:

- `public/data/trip.json` — Trip title, date span, and laundry target interval (`laundryTargetDays`, default `7`)
- `public/data/locations.json` — Destinations, coordinates, stay dates, hotel details/links, laundry facilities, and links to travel before/after
- `public/data/flights.json` — Flight numbers, terminals, planned times, seats, optional `previousSchedule` for schedule-change diffing, and airline links
- `public/data/transit.json` — Tour buses, ferries, and transfers with full stop-by-stop itineraries, times, descriptions, and official links
- `public/data/days.json` — Day-by-day activities, official links, meals, notes, and optional `plannedLaundry` overrides (`"auto"`, `true`, or `false`)

## Local Development

```bash
npm install
npm run dev
```

## Production Build

```bash
npm run build
```
