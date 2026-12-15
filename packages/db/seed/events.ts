import { eq } from "drizzle-orm";
import { catalogPrimary, createCatalogEvent, events, primary } from "../src/index.js";
import { HomeRegion } from "@dhoomdhaam/types";
import type { CreateEventInput } from "../src/event-write.types.js";
import { runSeedOnce } from "./run-once.js";

const demoEvents: { slug: string; input: CreateEventInput }[] = [
  {
    slug: "demo-seattle-summer-music-festival-2027",
    input: {
      title: "Seattle Summer Music Festival",
      description: "An outdoor evening of live music on Seattle's waterfront.",
      genre: "Indie",
      performer: "The Northern Lights",
      startsAt: "2027-06-15T19:00:00.000Z",
      endsAt: "2027-06-15T22:30:00.000Z",
      country: { code: "US", name: "United States", homeRegion: HomeRegion.Us },
      city: { name: "Seattle", region: "Washington", timeZone: "America/Los_Angeles" },
      venue: {
        name: "Harborfront Amphitheater",
        addressLine1: "100 Alaskan Way",
        addressLine2: "",
        postalCode: "98104",
        latitude: 47.6026,
        longitude: -122.3382,
      },
      tiers: {
        vip: { price: 125, capacity: 40 },
        frontRow: { price: 75, capacity: 80 },
        ga: { price: 35, capacity: 300 },
      },
    },
  },
  {
    slug: "demo-tokyo-lights-live-2027",
    input: {
      title: "Tokyo Lights Live",
      description: "A high-energy pop show in the heart of Tokyo.",
      genre: "Pop",
      performer: "Neon Sakura",
      startsAt: "2027-07-12T11:00:00.000Z",
      endsAt: "2027-07-12T14:00:00.000Z",
      country: { code: "JP", name: "Japan", homeRegion: HomeRegion.Ap },
      city: { name: "Tokyo", region: "Tokyo", timeZone: "Asia/Tokyo" },
      venue: {
        name: "Tokyo Dome",
        addressLine1: "1-3-61 Koraku",
        addressLine2: "",
        postalCode: "112-0004",
        latitude: 35.7056,
        longitude: 139.7519,
      },
      tiers: {
        vip: { price: 180, capacity: 50 },
        frontRow: { price: 110, capacity: 100 },
        ga: { price: 55, capacity: 400 },
      },
    },
  },
  {
    slug: "demo-london-classical-nights-2027",
    input: {
      title: "London Classical Nights",
      description: "A live orchestral performance in central London.",
      genre: "Classical",
      performer: "London Symphony Collective",
      startsAt: "2027-08-20T18:30:00.000Z",
      endsAt: "2027-08-20T21:00:00.000Z",
      country: { code: "GB", name: "United Kingdom", homeRegion: HomeRegion.Eu },
      city: { name: "London", region: "England", timeZone: "Europe/London" },
      venue: {
        name: "Royal Festival Hall",
        addressLine1: "Belvedere Road",
        addressLine2: "",
        postalCode: "SE1 8XX",
        latitude: 51.5059,
        longitude: -0.1167,
      },
      tiers: {
        vip: { price: 150, capacity: 35 },
        frontRow: { price: 90, capacity: 70 },
        ga: { price: 40, capacity: 250 },
      },
    },
  },
];

/**
 * Inserts the demo events whose slug is not in the shard yet. The slug check keeps a
 * retry after a failed run, and databases seeded before the seed ledger existed,
 * from getting duplicate events.
 */
async function seedDemoEvents(): Promise<void> {
  for (const demoEvent of demoEvents) {
    const [existing] = await primary
      .select({ id: events.id })
      .from(events)
      .where(eq(events.slug, demoEvent.slug))
      .limit(1);
    if (existing) {
      console.info(`Skipping existing demo event: ${demoEvent.slug}`);
      continue;
    }

    const created = await createCatalogEvent(demoEvent.input, demoEvent.slug);
    console.info(`Seeded demo event: ${created.title} (${created.slug})`);
  }
}

try {
  // Bump the name only to seed a changed demo set into databases that already have one.
  await runSeedOnce("0001_demo_events", seedDemoEvents);
} catch (error) {
  console.error("Failed to seed demo events", error);
  process.exitCode = 1;
} finally {
  await Promise.all([catalogPrimary.$client.end(), primary.$client.end()]);
}
