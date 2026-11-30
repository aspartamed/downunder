import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { FlightItem, LoadedTripData, LocationItem, SequenceNode, TransitLeg } from '../types';
import { escapeHtml, formatDateRange } from '../utils/formatters';

export interface MapSelectionHandler {
  (selection: { kind: SequenceNode['kind']; id: string }): void;
}

const LIGHT_TILES = 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png';
const DARK_TILES = 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png';
const TILE_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a>';

/**
 * Generates a smooth curved arc between two [lat, lng] coordinates,
 * properly unwrapping longitude across the Pacific antimeridian (180°).
 */
function buildCurvedArc(
  start: [number, number],
  end: [number, number],
  steps = 48
): [number, number][] {
  const [lat1, rawLng1] = start;
  let [lat2, rawLng2] = end;

  // Unwrap longitudes so Pacific flights arc eastward/westward cleanly
  let lng1 = rawLng1;
  let lng2 = rawLng2;
  if (lng1 < 0 && lng2 > 0 && lng2 - lng1 > 180) {
    lng1 += 360;
  } else if (lng2 < 0 && lng1 > 0 && lng1 - lng2 > 180) {
    lng2 += 360;
  }

  const dLat = lat2 - lat1;
  const dLng = lng2 - lng1;
  const dist = Math.hypot(dLat, dLng);
  const curveHeight = Math.min(dist * 0.16, 10);

  // Perpendicular normal for graceful arc
  const midLat = (lat1 + lat2) / 2 + (dLng >= 0 ? curveHeight * 0.55 : -curveHeight * 0.55);
  const midLng = (lng1 + lng2) / 2;

  const points: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const inv = 1 - t;
    const lat = inv * inv * lat1 + 2 * inv * t * midLat + t * t * lat2;
    const lng = inv * inv * lng1 + 2 * inv * t * midLng + t * t * lng2;
    points.push([lat, lng]);
  }
  return points;
}

export class MapView {
  private map: L.Map;
  private tileLayer: L.TileLayer;
  private flightLayer = L.layerGroup();
  private transitLayer = L.layerGroup();
  private locationLayer = L.layerGroup();
  private highlightLayer = L.layerGroup();

  private data: LoadedTripData;
  private onSelect: MapSelectionHandler;
  private markerById = new Map<string, L.Marker>();
  private activeKey: string | null = null;

  constructor(
    container: HTMLElement,
    data: LoadedTripData,
    theme: 'light' | 'dark',
    onSelect: MapSelectionHandler
  ) {
    this.data = data;
    this.onSelect = onSelect;

    this.map = L.map(container, {
      zoomControl: false,
      worldCopyJump: false,
      minZoom: 2,
      maxZoom: 17
    });

    L.control.zoom({ position: 'bottomleft' }).addTo(this.map);

    this.tileLayer = L.tileLayer(theme === 'dark' ? DARK_TILES : LIGHT_TILES, {
      attribution: TILE_ATTRIBUTION,
      subdomains: 'abcd',
      maxZoom: 19
    }).addTo(this.map);

    this.flightLayer.addTo(this.map);
    this.transitLayer.addTo(this.map);
    this.locationLayer.addTo(this.map);
    this.highlightLayer.addTo(this.map);

    this.renderAll();
    this.fitTripBounds();
  }

  public setTheme(theme: 'light' | 'dark'): void {
    this.tileLayer.setUrl(theme === 'dark' ? DARK_TILES : LIGHT_TILES);
  }

  public invalidateSize(): void {
    setTimeout(() => this.map.invalidateSize(), 120);
  }

  public setLayerVisibility(layer: 'flights' | 'transit', visible: boolean): void {
    const target = layer === 'flights' ? this.flightLayer : this.transitLayer;
    if (visible) {
      if (!this.map.hasLayer(target)) target.addTo(this.map);
    } else {
      if (this.map.hasLayer(target)) this.map.removeLayer(target);
    }
  }

  public fitTripBounds(): void {
    const pts: L.LatLngExpression[] = this.data.locations.map((l) => l.coords);
    if (pts.length === 0) {
      this.map.setView([-36.85, 174.76], 5);
      return;
    }
    const bounds = L.latLngBounds(pts);
    this.map.fitBounds(bounds.pad(0.22), { maxZoom: 10, animate: true });
  }

  public focusSelection(kind: SequenceNode['kind'], id: string): void {
    this.activeKey = `${kind}:${id}`;
    this.highlightLayer.clearLayers();
    this.updateMarkerActiveStates();

    if (kind === 'location') {
      const loc = this.data.locationMap.get(id);
      if (loc) {
        this.map.flyTo(loc.coords, Math.max(this.map.getZoom(), 9), { duration: 0.7 });
      }
    } else if (kind === 'flight') {
      const flight = this.data.flightMap.get(id);
      if (flight) {
        const arc = buildCurvedArc(flight.origin.coords, flight.destination.coords);
        L.polyline(arc, {
          color: '#0F6B75',
          weight: 4,
          opacity: 0.95,
          dashArray: '8 6'
        }).addTo(this.highlightLayer);
        this.map.fitBounds(L.latLngBounds(arc).pad(0.25), { maxZoom: 7, animate: true });
      }
    } else if (kind === 'transit') {
      const leg = this.data.transitMap.get(id);
      if (leg && leg.routeCoords.length > 0) {
        L.polyline(leg.routeCoords, {
          color: '#C85A32',
          weight: 5,
          opacity: 0.95
        }).addTo(this.highlightLayer);

        // Render intermediate bus stops as small numbered dots
        leg.stops.forEach((stop, idx) => {
          if (!stop.coords) return;
          L.circleMarker(stop.coords, {
            radius: 6,
            fillColor: '#C85A32',
            color: '#FFFFFF',
            weight: 2,
            fillOpacity: 1
          })
            .bindTooltip(
              `<strong>Stop ${idx + 1}: ${escapeHtml(stop.name)}</strong>${
                stop.time ? `<br/>${escapeHtml(stop.time)}` : ''
              }`,
              { direction: 'top', offset: [0, -6] }
            )
            .addTo(this.highlightLayer);
        });

        this.map.fitBounds(L.latLngBounds(leg.routeCoords).pad(0.25), {
          maxZoom: 10,
          animate: true
        });
      }
    }
  }

  public clearSelection(): void {
    this.activeKey = null;
    this.highlightLayer.clearLayers();
    this.updateMarkerActiveStates();
  }

  private renderAll(): void {
    this.flightLayer.clearLayers();
    this.transitLayer.clearLayers();
    this.locationLayer.clearLayers();
    this.markerById.clear();

    this.data.flights.forEach((flight) => this.renderFlight(flight));
    this.data.transit.forEach((leg) => this.renderTransit(leg));
    this.data.locations.forEach((loc) => this.renderLocation(loc));
  }

  private renderFlight(flight: FlightItem): void {
    const arc = buildCurvedArc(flight.origin.coords, flight.destination.coords);

    // Wider invisible hit target for easy clicking
    const hitLine = L.polyline(arc, {
      color: '#0F6B75',
      weight: 16,
      opacity: 0,
      interactive: true
    });

    const visibleLine = L.polyline(arc, {
      color: '#0F6B75',
      weight: 2.5,
      opacity: 0.72,
      dashArray: '7 7',
      interactive: false
    });

    const tooltipHtml = `
      <div class="map-tooltip">
        <span class="map-tooltip-kicker">✈️ Flight ${escapeHtml(flight.flightNumber)}</span>
        <strong>${escapeHtml(flight.origin.code)} → ${escapeHtml(flight.destination.code)}</strong>
        <span>${escapeHtml(flight.date)} · ${escapeHtml(flight.duration)}</span>
      </div>
    `;

    hitLine.bindTooltip(tooltipHtml, { sticky: true, className: 'custom-leaflet-tooltip' });
    hitLine.on('mouseover', () => visibleLine.setStyle({ weight: 4, opacity: 1 }));
    hitLine.on('mouseout', () => visibleLine.setStyle({ weight: 2.5, opacity: 0.72 }));
    hitLine.on('click', () => this.onSelect({ kind: 'flight', id: flight.id }));

    visibleLine.addTo(this.flightLayer);
    hitLine.addTo(this.flightLayer);
  }

  private renderTransit(leg: TransitLeg): void {
    if (!leg.routeCoords || leg.routeCoords.length < 2) return;
    const isBus = leg.type === 'tour_bus';
    const color = isBus ? '#C85A32' : '#2E7D5B';
    const icon = isBus ? '🚌' : leg.type === 'ferry' ? '⛴️' : '🚆';

    const hitLine = L.polyline(leg.routeCoords, {
      color,
      weight: 16,
      opacity: 0,
      interactive: true
    });

    const visibleLine = L.polyline(leg.routeCoords, {
      color,
      weight: 3.5,
      opacity: 0.85,
      interactive: false
    });

    const tooltipHtml = `
      <div class="map-tooltip">
        <span class="map-tooltip-kicker">${icon} ${escapeHtml(leg.operator)}</span>
        <strong>${escapeHtml(leg.name)}</strong>
        <span>${escapeHtml(leg.date)} · ${leg.stops.length} stops</span>
      </div>
    `;

    hitLine.bindTooltip(tooltipHtml, { sticky: true, className: 'custom-leaflet-tooltip' });
    hitLine.on('mouseover', () => visibleLine.setStyle({ weight: 5, opacity: 1 }));
    hitLine.on('mouseout', () => visibleLine.setStyle({ weight: 3.5, opacity: 0.85 }));
    hitLine.on('click', () => this.onSelect({ kind: 'transit', id: leg.id }));

    visibleLine.addTo(this.transitLayer);
    hitLine.addTo(this.transitLayer);
  }

  private renderLocation(loc: LocationItem): void {
    const locDays = this.data.daysByLocation.get(loc.id) ?? [];
    const hasPlannedLaundry = locDays.some((d) => this.data.laundryByDate.get(d.date)?.isLaundryDay);
    const hasLaundryFacility =
      loc.laundry.status === 'in_room' || loc.laundry.status === 'on_site';

    const dateBadge = formatDateRange(loc.arrivalDate, loc.departureDate);
    const laundryTag = hasPlannedLaundry
      ? '<span class="pin-laundry planned" title="Expected Laundry Stop">🧺</span>'
      : hasLaundryFacility
        ? '<span class="pin-laundry avail" title="Laundry Available">•</span>'
        : '';

    const html = `
      <div class="trip-pin" data-loc-id="${escapeHtml(loc.id)}">
        <div class="trip-pin-badge">
          <span class="trip-pin-num">${loc.order}</span>
          <span class="trip-pin-name">${escapeHtml(loc.name)}</span>
          ${laundryTag}
        </div>
        <div class="trip-pin-dates">${escapeHtml(dateBadge)}</div>
      </div>
    `;

    const icon = L.divIcon({
      className: 'trip-pin-wrapper',
      html,
      iconSize: [140, 44],
      iconAnchor: [70, 22]
    });

    const marker = L.marker(loc.coords, { icon, riseOnHover: true });
    marker.on('click', () => this.onSelect({ kind: 'location', id: loc.id }));
    marker.addTo(this.locationLayer);
    this.markerById.set(loc.id, marker);
  }

  private updateMarkerActiveStates(): void {
    this.markerById.forEach((marker, id) => {
      const el = marker.getElement();
      if (!el) return;
      const pin = el.querySelector('.trip-pin');
      if (!pin) return;
      const isSelected = this.activeKey === `location:${id}`;
      pin.classList.toggle('is-active', isSelected);
    });
  }
}
