export interface TripMeta {
  title: string;
  subtitle: string;
  isSampleData?: boolean;
  startDate: string; // YYYY-MM-DD
  endDate: string;   // YYYY-MM-DD
  laundryTargetDays: number;
  homeTimezone: string;
  travelersCount: number;
  notes?: string;
}

export type LaundryAvailability = 'in_room' | 'on_site' | 'nearby' | 'none' | 'unknown';

export interface HotelInfo {
  name: string;
  address?: string;
  url?: string;
  phone?: string;
  checkIn?: string;
  checkOut?: string;
  roomType?: string;
  breakfastIncluded?: boolean;
  notes?: string;
}

export interface LaundryInfo {
  status: LaundryAvailability;
  details: string;
  url?: string;
}

export interface DiningLink {
  label: string;
  url: string;
}

export interface LocationItem {
  id: string;
  order: number;
  name: string;
  region?: string;
  country: string;
  coords: [number, number]; // [lat, lng]
  arrivalDate: string;      // YYYY-MM-DD
  departureDate: string;    // YYYY-MM-DD
  timezone: string;
  summary: string;
  hotel?: HotelInfo;
  laundry: LaundryInfo;
  prevLegId?: string; // flight:<id> or transit:<id>
  nextLegId?: string; // flight:<id> or transit:<id>
  officialTourismUrl?: string;
  diningLinks?: DiningLink[];
}

export interface AirportEndpoint {
  code: string;
  name: string;
  city: string;
  coords: [number, number];
  terminal?: string;
  gate?: string;
}

export interface ScheduleSnapshot {
  departure: string; // ISO local or offset string
  arrival: string;
  flightNumber?: string;
  note?: string;
}

export interface FlightLinks {
  flightAware?: string;
  flightRadar24?: string;
  airlineStatus?: string;
  onTimePerformance?: string;
}

export interface FlightItem {
  id: string;
  flightNumber: string; // e.g. "NZ 5"
  iataCode: string;     // e.g. "NZ5"
  airline: string;
  operatedBy?: string;
  aircraft?: string;
  date: string;         // YYYY-MM-DD (departure local date)
  origin: AirportEndpoint;
  destination: AirportEndpoint;
  plannedDeparture: string; // ISO string with offset or local YYYY-MM-DDTHH:mm
  plannedArrival: string;
  duration: string;
  cabin?: string;
  seats: string[];
  fromLocationId?: string;
  toLocationId?: string;
  previousSchedule?: ScheduleSnapshot;
  links?: FlightLinks;
  notes?: string;
}

export type TransitType = 'tour_bus' | 'ferry' | 'train' | 'shuttle' | 'drive';

export interface TransitStop {
  name: string;
  time?: string;
  duration?: string;
  coords?: [number, number];
  description: string;
  officialUrl?: string;
  highlight?: boolean;
}

export interface TransitLeg {
  id: string;
  type: TransitType;
  operator: string;
  name: string;
  date: string; // YYYY-MM-DD
  fromLocationId?: string;
  toLocationId?: string;
  departureTime?: string;
  arrivalTime?: string;
  duration?: string;
  routeCoords: [number, number][];
  summary: string;
  stops: TransitStop[];
  officialUrl?: string;
  notes?: string;
}

export type ActivityCategory =
  | 'sightseeing'
  | 'tour'
  | 'food'
  | 'nature'
  | 'culture'
  | 'transit'
  | 'hotel'
  | 'free_time';

export interface ActivityItem {
  time?: string;
  title: string;
  category: ActivityCategory;
  description: string;
  address?: string;
  officialUrl?: string;
  bookingNote?: string;
  included?: boolean;
}

export type MealSource = 'hotel' | 'excursion' | 'flight' | 'on_own';

export interface MealSlot {
  status: MealSource;
  note?: string;
}

export interface DayMealsPlan {
  breakfast: MealSlot;
  lunch: MealSlot;
  dinner: MealSlot;
}

export interface DayPlan {
  date: string; // YYYY-MM-DD
  dayNumber: number;
  locationId: string;
  title: string;
  summary: string;
  dayStartTime?: string;
  dayEndTime?: string;
  clothingRequirements?: string[];
  mealPlan?: DayMealsPlan;
  plannedLaundry?: 'auto' | true | false;
  laundryNote?: string;
  flightIds?: string[];
  transitIds?: string[];
  activities: ActivityItem[];
  meals?: string[];
  notes?: string;
}

export type LaundryDayState = 'planned' | 'suggested' | 'due' | 'overdue' | 'ok';

export interface LaundryDayAssessment {
  date: string;
  dayNumber: number;
  locationId: string;
  locationName: string;
  daysSinceLastLaundry: number;
  isLaundryDay: boolean;
  isManualOverride: boolean;
  state: LaundryDayState;
  availability: LaundryAvailability;
  reason: string;
}

export interface WeatherDaySummary {
  date: string;
  tempMaxC: number;
  tempMinC: number;
  precipProb?: number;
  precipMm?: number;
  weatherCode?: number;
  sunrise?: string; // e.g. "7:32 AM"
  sunset?: string;  // e.g. "5:11 PM"
  source: 'forecast' | 'typical';
}

export interface LiveFlightStatusResult {
  status: 'scheduled' | 'active' | 'landed' | 'delayed' | 'cancelled' | 'unknown';
  statusLabel: string;
  liveDeparture?: string;
  liveArrival?: string;
  departureTerminal?: string;
  departureGate?: string;
  arrivalTerminal?: string;
  arrivalGate?: string;
  aircraft?: string;
  delayMinutes?: number;
  scheduleChanged: boolean;
  changeSummary?: string;
  fetchedAt: string;
  provider: string;
  error?: string;
}

export type SequenceNode =
  | { kind: 'location'; id: string; label: string; date: string }
  | { kind: 'flight'; id: string; label: string; date: string }
  | { kind: 'transit'; id: string; label: string; date: string };

export interface LoadedTripData {
  meta: TripMeta;
  locations: LocationItem[];
  flights: FlightItem[];
  transit: TransitLeg[];
  days: DayPlan[];
  locationMap: Map<string, LocationItem>;
  flightMap: Map<string, FlightItem>;
  transitMap: Map<string, TransitLeg>;
  daysByLocation: Map<string, DayPlan[]>;
  laundryByDate: Map<string, LaundryDayAssessment>;
  laundryDays: LaundryDayAssessment[];
  sequence: SequenceNode[];
}

export interface UserSettings {
  theme: 'light' | 'dark';
  tempUnit: 'F' | 'C';
  flightApiProvider: 'none' | 'aerodatabox' | 'airlabs';
  flightApiKey: string;
}

export type PackingCategory =
  | 'tops'
  | 'bottoms'
  | 'outerwear'
  | 'thermals'
  | 'sleepwear'
  | 'swim_active'
  | 'underwear'
  | 'socks'
  | 'footwear_gear';

export type GarmentShape =
  | 'tee'
  | 'longsleeve'
  | 'dressy'
  | 'pants'
  | 'waterproof_pants'
  | 'shorts'
  | 'sleep_pants'
  | 'swimsuit'
  | 'fleece'
  | 'puffer'
  | 'rain_jacket'
  | 'thermal_top'
  | 'thermal_bottom'
  | 'underwear'
  | 'socks'
  | 'shoes'
  | 'sandals'
  | 'beanie'
  | 'sunhat';

export interface PackingItem {
  id: string;
  name: string;
  category: PackingCategory;
  shape: GarmentShape;
  color: string;
  accentColor?: string;
  maxWears: number;
  noRewear?: boolean;
  warmth?: number;
  waterproof?: boolean;
  requiresSocks?: boolean;
  dressy?: boolean;
  tempHint?: 'warm' | 'cool' | 'cold' | 'any';
  packed?: boolean;
}

export interface DayOutfitPlan {
  daytime: string[];
  change: string[];
  sleep: string[];
  washToday: boolean;
  changeReason?: string;
}

export interface PackingState {
  items: PackingItem[];
  days: Record<string, DayOutfitPlan>;
}

