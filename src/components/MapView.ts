import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { FlightItem, LoadedTripData, LocationItem, SequenceNode, TransitLeg } from '../types';
import { escapeHtml, formatDateRange } from '../utils/formatters';

export interface MapSelectionHandler {
  (selection: { kind: SequenceNode['kind']; id: string }): void;
}

const OSM_TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const TILE_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

/**
 * Normalizes coordinates into a continuous Pacific-centered [0..360] longitude frame
 * so Australia/NZ (130°..176°), Los Angeles (241.6°), and Orlando (278.7°) all render
 * on one unbroken map with connected flight arcs (MCO → LAX → AKL → ... → MEL → LAX → MCO).
 */
function normalizeCoord(coord: [number, number]): [number, number] {
  const [lat, lng] = coord;
  return [lat, lng < 0 ? lng + 360 : lng];
}

/**
 * Generates a smooth curved arc between two [lat, lng] coordinates
 * in the Pacific-centered coordinate frame.
 */
function buildCurvedArc(
  start: [number, number],
  end: [number, number],
  steps = 48
): [number, number][] {
  const [lat1, lng1] = normalizeCoord(start);
  const [lat2, lng2] = normalizeCoord(end);

  const dLat = lat2 - lat1;
  const dLng = lng2 - lng1;
  const dist = Math.hypot(dLat, dLng);
  const curveHeight = Math.min(Math.max(dist * 0.16, 2.5), 11);

  // Perpendicular offset (outbound vs return naturally curve on opposite sides)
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
    _theme: 'light' | 'dark',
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

    L.tileLayer(OSM_TILES, {
      attribution: TILE_ATTRIBUTION,
      maxZoom: 19
    }).addTo(this.map);

    this.flightLayer.addTo(this.map);
    this.transitLayer.addTo(this.map);
    this.locationLayer.addTo(this.map);
    this.highlightLayer.addTo(this.map);

    this.renderAll();
    this.fitTripBounds();
  }

  public setTheme(_theme: 'light' | 'dark'): void {
    // Dark mode map styling is handled cleanly via CSS filter on .leaflet-tile-pane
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
    const pts: L.LatLngExpression[] = [
      ...this.data.locations.map((l) => normalizeCoord(l.coords)),
      ...this.data.flights.flatMap((f) => [
        normalizeCoord(f.origin.coords),
        normalizeCoord(f.destination.coords)
      ])
    ];
    if (pts.length === 0) {
      this.map.setView([-36.85, 174.76], 5);
      return;
    }
    const bounds = L.latLngBounds(pts);
    this.map.fitBounds(bounds.pad(0.16), { maxZoom: 10, animate: true });
  }

  public focusSelection(kind: SequenceNode['kind'], id: string): void {
    this.activeKey = `${kind}:${id}`;
    this.highlightLayer.clearLayers();
    this.updateMarkerActiveStates();

    if (kind === 'location') {
      const loc = this.data.locationMap.get(id);
      if (loc) {
        this.map.flyTo(normalizeCoord(loc.coords), Math.max(this.map.getZoom(), 8), {
          duration: 0.7
        });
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
        const normRoute = leg.routeCoords.map(normalizeCoord);
        L.polyline(normRoute, {
          color: '#C85A32',
          weight: 5,
          opacity: 0.95
        }).addTo(this.highlightLayer);

        // Render intermediate bus stops as small numbered dots
        leg.stops.forEach((stop, idx) => {
          if (!stop.coords) return;
          L.circleMarker(normalizeCoord(stop.coords), {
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

        this.map.fitBounds(L.latLngBounds(normRoute).pad(0.25), {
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
    this.renderHomeAirports();
  }

  /**
   * Renders anchor pins for home/origin airports (e.g., Orlando MCO)
   * that are flight endpoints without a full destination entry.
   */
  private renderHomeAirports(): void {
    const rendered = new Set<string>();
    this.data.flights.forEach((flight) => {
      const candidates = [
        { endpoint: flight.origin, linkedLoc: flight.fromLocationId },
        { endpoint: flight.destination, linkedLoc: flight.toLocationId }
      ];
      candidates.forEach(({ endpoint, linkedLoc }) => {
        if (linkedLoc || rendered.has(endpoint.code)) return;
        rendered.add(endpoint.code);

        const html = `
          <div class="trip-pin">
            <div class="trip-pin-badge">
              <span class="trip-pin-num">✈</span>
              <span class="trip-pin-name">${escapeHtml(endpoint.city)} (${escapeHtml(endpoint.code)})</span>
            </div>
            <div class="trip-pin-dates">Home Airport</div>
          </div>
        `;

        const icon = L.divIcon({
          className: 'trip-pin-wrapper',
          html,
          iconSize: [148, 44],
          iconAnchor: [74, 22]
        });

        const marker = L.marker(normalizeCoord(endpoint.coords), { icon, riseOnHover: true });
        marker.on('click', () => this.onSelect({ kind: 'flight', id: flight.id }));
        marker.addTo(this.locationLayer);
      });
    });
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
    const normCoords = leg.routeCoords.map(normalizeCoord);

    const hitLine = L.polyline(normCoords, {
      color,
      weight: 16,
      opacity: 0,
      interactive: true
    });

    const visibleLine = L.polyline(normCoords, {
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

    const marker = L.marker(normalizeCoord(loc.coords), { icon, riseOnHover: true });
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
