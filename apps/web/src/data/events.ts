/**
 * Static stand-in for the catalog API. The functions below have the shape the real
 * queries will have, so pages only swap these calls for API calls later.
 */
export type EventSummary = {
  id: string;
  title: string;
  artist: string;
  genre: string;
  venue: string;
  city: string;
  country: string;
  /** IANA zone of the venue; times are shown in it. */
  timeZone: string;
  /** Start time, UTC. */
  startsAt: string;
  /** When the event went on the site; "latest" sorts by this. */
  publishedAt: string;
  /** Hue of the generated cover art. */
  hue: number;
  soldOut?: boolean;
};

export const EVENTS_PAGE_SIZE = 12;

const EVENTS: EventSummary[] = [
  { id: "himalayan-echoes-kathmandu", title: "Himalayan Echoes", artist: "Sajha Sur Collective", genre: "Folk", venue: "Dasharath Stadium", city: "Kathmandu", country: "Nepal", timeZone: "Asia/Kathmandu", startsAt: "2027-03-06T13:45:00Z", publishedAt: "2026-12-12T09:00:00Z", hue: 12 },
  { id: "neon-monsoon-mumbai", title: "Neon Monsoon Tour", artist: "Kavya & The Tides", genre: "Pop", venue: "NSCI Dome", city: "Mumbai", country: "India", timeZone: "Asia/Kolkata", startsAt: "2027-02-20T14:30:00Z", publishedAt: "2026-12-11T15:00:00Z", hue: 320 },
  { id: "midnight-static-london", title: "Midnight Static", artist: "The Paper Lanterns", genre: "Indie Rock", venue: "Roundhouse", city: "London", country: "United Kingdom", timeZone: "Europe/London", startsAt: "2027-01-29T20:00:00Z", publishedAt: "2026-12-10T11:00:00Z", hue: 220 },
  { id: "skyline-sessions-new-york", title: "Skyline Sessions", artist: "Marlowe Quartet", genre: "Jazz", venue: "Harbor Hall", city: "New York", country: "United States", timeZone: "America/New_York", startsAt: "2027-02-12T00:30:00Z", publishedAt: "2026-12-09T18:00:00Z", hue: 200, soldOut: true },
  { id: "pixel-bloom-tokyo", title: "Pixel Bloom", artist: "Aoi Hoshino", genre: "Electronic", venue: "Zepp Shinjuku", city: "Tokyo", country: "Japan", timeZone: "Asia/Tokyo", startsAt: "2027-03-14T10:00:00Z", publishedAt: "2026-12-08T03:00:00Z", hue: 280 },
  { id: "salt-and-sun-sydney", title: "Salt & Sun Festival", artist: "Various Artists", genre: "Festival", venue: "The Domain", city: "Sydney", country: "Australia", timeZone: "Australia/Sydney", startsAt: "2027-01-23T03:00:00Z", publishedAt: "2026-12-07T22:00:00Z", hue: 40 },
  { id: "carnaval-eletrico-sao-paulo", title: "Carnaval Elétrico", artist: "Banda Maré Alta", genre: "Samba", venue: "Arena Paulista", city: "São Paulo", country: "Brazil", timeZone: "America/Sao_Paulo", startsAt: "2027-02-06T23:00:00Z", publishedAt: "2026-12-06T14:00:00Z", hue: 140 },
  { id: "concrete-waves-berlin", title: "Concrete Waves", artist: "Halle Nord", genre: "Techno", venue: "Kraftwerk Halle", city: "Berlin", country: "Germany", timeZone: "Europe/Berlin", startsAt: "2027-03-20T22:00:00Z", publishedAt: "2026-12-05T10:00:00Z", hue: 260 },
  { id: "afro-horizon-lagos", title: "Afro Horizon Live", artist: "Tunde Ayo", genre: "Afrobeats", venue: "Eko Convention Centre", city: "Lagos", country: "Nigeria", timeZone: "Africa/Lagos", startsAt: "2027-04-03T19:00:00Z", publishedAt: "2026-12-04T12:00:00Z", hue: 28 },
  { id: "desert-lights-dubai", title: "Desert Lights", artist: "Layla Noor", genre: "R&B", venue: "Coca-Cola Arena", city: "Dubai", country: "United Arab Emirates", timeZone: "Asia/Dubai", startsAt: "2027-02-27T17:00:00Z", publishedAt: "2026-12-03T08:00:00Z", hue: 35 },
  { id: "northern-hearts-toronto", title: "Northern Hearts", artist: "Maple & Pine", genre: "Country", venue: "Lakeshore Amphitheatre", city: "Toronto", country: "Canada", timeZone: "America/Toronto", startsAt: "2027-05-08T23:30:00Z", publishedAt: "2026-12-02T16:00:00Z", hue: 0 },
  { id: "seoul-signal-seoul", title: "Seoul Signal", artist: "NOVA9", genre: "K-Pop", venue: "Olympic Hall", city: "Seoul", country: "South Korea", timeZone: "Asia/Seoul", startsAt: "2027-03-27T09:00:00Z", publishedAt: "2026-12-01T05:00:00Z", hue: 300 },
  { id: "noche-de-cumbia-mexico-city", title: "Noche de Cumbia", artist: "Los Faroles", genre: "Latin", venue: "Foro Sol", city: "Mexico City", country: "Mexico", timeZone: "America/Mexico_City", startsAt: "2027-04-17T03:00:00Z", publishedAt: "2026-11-29T19:00:00Z", hue: 15 },
  { id: "velvet-avenue-paris", title: "Velvet Avenue", artist: "Céleste Moreau", genre: "Chanson", venue: "Salle Lumière", city: "Paris", country: "France", timeZone: "Europe/Paris", startsAt: "2027-02-14T19:30:00Z", publishedAt: "2026-11-27T10:00:00Z", hue: 340 },
  { id: "garden-city-groove-singapore", title: "Garden City Groove", artist: "The Merlion Funk Band", genre: "Funk", venue: "Marina Bay Arena", city: "Singapore", country: "Singapore", timeZone: "Asia/Singapore", startsAt: "2027-03-13T12:00:00Z", publishedAt: "2026-11-25T07:00:00Z", hue: 165 },
  { id: "table-mountain-live-cape-town", title: "Table Mountain Live", artist: "Zola Mbeki", genre: "Soul", venue: "Grand Arena", city: "Cape Town", country: "South Africa", timeZone: "Africa/Johannesburg", startsAt: "2027-04-24T17:00:00Z", publishedAt: "2026-11-23T13:00:00Z", hue: 190 },
  { id: "sunset-strip-revival-los-angeles", title: "Sunset Strip Revival", artist: "Gold Coast Riot", genre: "Rock", venue: "Palisade Theater", city: "Los Angeles", country: "United States", timeZone: "America/Los_Angeles", startsAt: "2027-05-15T03:30:00Z", publishedAt: "2026-11-21T20:00:00Z", hue: 5, soldOut: true },
  { id: "canal-lights-amsterdam", title: "Canal Lights", artist: "Fenna Visser", genre: "Singer-Songwriter", venue: "Paradiso Noord", city: "Amsterdam", country: "Netherlands", timeZone: "Europe/Amsterdam", startsAt: "2027-01-30T19:00:00Z", publishedAt: "2026-11-19T09:00:00Z", hue: 210 },
  { id: "river-of-lanterns-bangkok", title: "River of Lanterns", artist: "Siam Skyline", genre: "Pop", venue: "Impact Arena", city: "Bangkok", country: "Thailand", timeZone: "Asia/Bangkok", startsAt: "2027-04-10T12:30:00Z", publishedAt: "2026-11-17T04:00:00Z", hue: 50 },
  { id: "savannah-beats-nairobi", title: "Savannah Beats", artist: "Amani Drums", genre: "World", venue: "Kasarani Arena", city: "Nairobi", country: "Kenya", timeZone: "Africa/Nairobi", startsAt: "2027-05-01T16:00:00Z", publishedAt: "2026-11-15T11:00:00Z", hue: 95 },
  { id: "valley-ragas-pokhara", title: "Valley Ragas", artist: "Ustad Bikram Lama", genre: "Classical", venue: "Lakeside Open Stage", city: "Pokhara", country: "Nepal", timeZone: "Asia/Kathmandu", startsAt: "2027-03-21T12:15:00Z", publishedAt: "2026-11-13T06:00:00Z", hue: 175 },
  { id: "electric-fjord-oslo", title: "Electric Fjord", artist: "Nordlys", genre: "Synthwave", venue: "Spektrum", city: "Oslo", country: "Norway", timeZone: "Europe/Oslo", startsAt: "2027-02-05T19:00:00Z", publishedAt: "2026-11-11T15:00:00Z", hue: 230 },
  { id: "tango-under-stars-buenos-aires", title: "Tango Under the Stars", artist: "Orquesta del Sur", genre: "Tango", venue: "Teatro Colón Plaza", city: "Buenos Aires", country: "Argentina", timeZone: "America/Argentina/Buenos_Aires", startsAt: "2027-03-06T23:30:00Z", publishedAt: "2026-11-09T21:00:00Z", hue: 355 },
  { id: "bassline-bridge-dublin", title: "Bassline Bridge", artist: "Liffey Sound System", genre: "Drum & Bass", venue: "3Arena", city: "Dublin", country: "Ireland", timeZone: "Europe/Dublin", startsAt: "2027-04-02T20:00:00Z", publishedAt: "2026-11-07T12:00:00Z", hue: 120 },
  { id: "spice-route-sessions-delhi", title: "Spice Route Sessions", artist: "Arjun Mehra Trio", genre: "Fusion", venue: "Siri Fort Auditorium", city: "New Delhi", country: "India", timeZone: "Asia/Kolkata", startsAt: "2027-02-13T13:30:00Z", publishedAt: "2026-11-05T08:00:00Z", hue: 22 },
  { id: "harbour-lights-auckland", title: "Harbour Lights", artist: "Aroha Wells", genre: "Indie Pop", venue: "Spark Arena", city: "Auckland", country: "New Zealand", timeZone: "Pacific/Auckland", startsAt: "2027-01-16T07:00:00Z", publishedAt: "2026-11-03T23:00:00Z", hue: 185 },
  { id: "flamenco-fuego-madrid", title: "Flamenco Fuego", artist: "Inés Carmona", genre: "Flamenco", venue: "Teatro Real Arena", city: "Madrid", country: "Spain", timeZone: "Europe/Madrid", startsAt: "2027-05-22T19:30:00Z", publishedAt: "2026-11-01T10:00:00Z", hue: 8 },
  { id: "aurora-symphony-reykjavik", title: "Aurora Symphony", artist: "Reykjavík Chamber Orchestra", genre: "Classical", venue: "Harpa Hall", city: "Reykjavík", country: "Iceland", timeZone: "Atlantic/Reykjavik", startsAt: "2027-02-26T20:00:00Z", publishedAt: "2026-10-30T14:00:00Z", hue: 160 },
  { id: "bosphorus-nights-istanbul", title: "Bosphorus Nights", artist: "Deniz Kaya", genre: "Anatolian Rock", venue: "Volkswagen Arena", city: "Istanbul", country: "Türkiye", timeZone: "Europe/Istanbul", startsAt: "2027-04-09T17:30:00Z", publishedAt: "2026-10-28T09:00:00Z", hue: 250 },
  { id: "island-pulse-manila", title: "Island Pulse", artist: "Bituin", genre: "OPM", venue: "Araneta Coliseum", city: "Manila", country: "Philippines", timeZone: "Asia/Manila", startsAt: "2027-03-28T11:00:00Z", publishedAt: "2026-10-26T02:00:00Z", hue: 310 },
];

export type EventsPage = {
  items: EventSummary[];
  total: number;
  page: number;
  pageCount: number;
};

/** Latest events first, filtered by a free-text query over title, artist, venue, city, country and genre. */
export function listEvents({ q, page }: { q?: string; page?: number }): EventsPage {
  const query = q?.trim().toLowerCase() ?? "";
  const matches = EVENTS.filter(
    (event) =>
      !query ||
      [event.title, event.artist, event.venue, event.city, event.country, event.genre].some(
        (field) => field.toLowerCase().includes(query),
      ),
  ).sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));

  const pageCount = Math.max(1, Math.ceil(matches.length / EVENTS_PAGE_SIZE));
  const current = Math.min(Math.max(page ?? 1, 1), pageCount);
  const start = (current - 1) * EVENTS_PAGE_SIZE;
  return {
    items: matches.slice(start, start + EVENTS_PAGE_SIZE),
    total: matches.length,
    page: current,
    pageCount,
  };
}

export function getEvent(id: string): EventSummary | undefined {
  return EVENTS.find((event) => event.id === id);
}
