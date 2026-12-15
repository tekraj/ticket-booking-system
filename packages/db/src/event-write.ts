import { randomBytes } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import {
  type City,
  type Country,
  type Genre,
  type Performer,
  type SeatMap,
  type NewSeatMapSeat,
  type NewTicket,
  type NewEvent,
  type SeatMapSeat,
  type SeatMapSection,
  type Venue,
  cities,
  countries,
  eventPerformers,
  eventTiers,
  events,
  genres,
  performers,
  seatMapSeats,
  seatMapSections,
  seatMaps,
  tickets,
  venues,
} from "./schema/tables.js";
import { catalogPrimary, primary } from "./client.js";
import { EventStatus, PerformerRole, SeatMapSectionKind, SeatMapStatus } from "@dhoomdhaam/types";
import type { CreateEventInput, CreatedEvent } from "./event-write.types.js";
import {
  EVENT_ID_RANDOM_BYTES,
  EVENT_INSERT_BATCH_SIZE,
  EVENT_SEATS_PER_ROW,
} from "./constants/events.js";

type CatalogRows = {
  country: Country;
  city: City;
  venue: Venue;
  genre: Genre;
  performer: Performer;
  seatMap: SeatMap;
  sections: SeatMapSection[];
  seats: SeatMapSeat[];
};

function slugify(value: string): string {
  const slug = value
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 100);
  return slug || "event";
}

function rowLabel(index: number): string {
  let value = index + 1;
  let label = "";
  while (value > 0) {
    value -= 1;
    label = String.fromCharCode(65 + (value % 26)) + label;
    value = Math.floor(value / 26);
  }
  return label;
}

function buildSeats(sectionId: string, capacity: number, yOffset: number): NewSeatMapSeat[] {
  return Array.from({ length: capacity }, (_, index) => {
    const rowIndex = Math.floor(index / EVENT_SEATS_PER_ROW);
    const seatNumber = (index % EVENT_SEATS_PER_ROW) + 1;
    return {
      sectionId,
      rowLabel: rowLabel(rowIndex),
      seatNumber,
      x: 100 + (seatNumber - 1) * 80,
      y: yOffset + rowIndex * 28,
    };
  });
}

function chunks<T>(values: T[], size: number): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < values.length; index += size) {
    result.push(values.slice(index, index + size));
  }
  return result;
}

async function createCatalogRows(input: CreateEventInput): Promise<CatalogRows> {
  const shortId = randomBytes(EVENT_ID_RANDOM_BYTES).toString("hex");
  return catalogPrimary.transaction(async (tx) => {
    const [existingCountry] = await tx
      .select()
      .from(countries)
      .where(eq(countries.isoCode, input.country.code))
      .limit(1);
    const [country] = existingCountry
      ? [existingCountry]
      : await tx
          .insert(countries)
          .values({
            isoCode: input.country.code,
            name: input.country.name,
            homeRegion: input.country.homeRegion,
          })
          .returning();
    if (!country) throw new Error("Unable to create the event country");

    const region = input.city.region || null;
    const cityFilters = [
      eq(cities.countryId, country.id),
      eq(cities.name, input.city.name),
      isNull(cities.deletedAt),
      region === null ? isNull(cities.region) : eq(cities.region, region),
    ];
    const [existingCity] = await tx
      .select()
      .from(cities)
      .where(and(...cityFilters))
      .limit(1);
    const [city] = existingCity
      ? [existingCity]
      : await tx
          .insert(cities)
          .values({
            countryId: country.id,
            name: input.city.name,
            region,
            timeZone: input.city.timeZone,
          })
          .returning();
    if (!city) throw new Error("Unable to create the event city");

    const venueFilters = and(
      eq(venues.cityId, city.id),
      eq(venues.name, input.venue.name),
      eq(venues.addressLine1, input.venue.addressLine1),
      isNull(venues.deletedAt),
    );
    const [existingVenue] = await tx.select().from(venues).where(venueFilters).limit(1);
    const [venue] = existingVenue
      ? [existingVenue]
      : await tx
          .insert(venues)
          .values({
            cityId: city.id,
            name: input.venue.name,
            slug: `${slugify(`${input.venue.name}-${input.city.name}`)}-${shortId}`,
            addressLine1: input.venue.addressLine1,
            addressLine2: input.venue.addressLine2 || null,
            postalCode: input.venue.postalCode || null,
            latitude: input.venue.latitude,
            longitude: input.venue.longitude,
          })
          .returning();
    if (!venue) throw new Error("Unable to create the event venue");

    const genreSlug = slugify(input.genre);
    const [existingGenre] = await tx
      .select()
      .from(genres)
      .where(and(eq(genres.slug, genreSlug), isNull(genres.deletedAt)))
      .limit(1);
    const [genre] = existingGenre
      ? [existingGenre]
      : await tx.insert(genres).values({ name: input.genre, slug: genreSlug }).returning();
    if (!genre) throw new Error("Unable to create the event genre");

    const performerSlug = slugify(input.performer);
    const [existingPerformer] = await tx
      .select()
      .from(performers)
      .where(and(eq(performers.slug, performerSlug), isNull(performers.deletedAt)))
      .limit(1);
    const [performer] = existingPerformer
      ? [existingPerformer]
      : await tx
          .insert(performers)
          .values({ name: input.performer, slug: performerSlug })
          .returning();
    if (!performer) throw new Error("Unable to create the event performer");

    const totalCapacity =
      input.tiers.vip.capacity + input.tiers.frontRow.capacity + input.tiers.ga.capacity;
    const [seatMap] = await tx
      .insert(seatMaps)
      .values({
        venueId: venue.id,
        name: `${input.title} (${shortId})`,
        status: SeatMapStatus.Published,
        width: 1000,
        height: 800,
        capacity: totalCapacity,
        publishedAt: new Date(),
      })
      .returning();
    if (!seatMap) throw new Error("Unable to create the event seat map");

    const sectionDefinitions = [
      {
        name: "VIP",
        kind: SeatMapSectionKind.Seated,
        capacity: null,
        sortOrder: 1,
        outline: [
          { x: 80, y: 80 },
          { x: 920, y: 80 },
          { x: 920, y: 280 },
          { x: 80, y: 280 },
        ],
      },
      {
        name: "Front Row",
        kind: SeatMapSectionKind.Seated,
        capacity: null,
        sortOrder: 2,
        outline: [
          { x: 80, y: 320 },
          { x: 920, y: 320 },
          { x: 920, y: 520 },
          { x: 80, y: 520 },
        ],
      },
      {
        name: "General Admission",
        kind: SeatMapSectionKind.Standing,
        capacity: input.tiers.ga.capacity,
        sortOrder: 3,
        outline: [
          { x: 80, y: 560 },
          { x: 920, y: 560 },
          { x: 920, y: 760 },
          { x: 80, y: 760 },
        ],
      },
    ];
    const sections = await tx
      .insert(seatMapSections)
      .values(
        sectionDefinitions.map((section) => ({
          seatMapId: seatMap.id,
          ...section,
        })),
      )
      .returning();
    const vipSection = sections.find((section) => section.name === "VIP");
    const frontRowSection = sections.find((section) => section.name === "Front Row");
    if (!vipSection || !frontRowSection) {
      throw new Error("Unable to create seated event sections");
    }

    const seatRows = [
      ...buildSeats(vipSection.id, input.tiers.vip.capacity, 110),
      ...buildSeats(frontRowSection.id, input.tiers.frontRow.capacity, 350),
    ];
    const seats: SeatMapSeat[] = [];
    for (const batch of chunks(seatRows, EVENT_INSERT_BATCH_SIZE)) {
      seats.push(...(await tx.insert(seatMapSeats).values(batch).returning()));
    }

    return { country, city, venue, genre, performer, seatMap, sections, seats };
  });
}

export async function createCatalogEvent(
  input: CreateEventInput,
  slugOverride?: string,
): Promise<CreatedEvent> {
  const catalog = await createCatalogRows(input);
  const slug =
    slugOverride ??
    `${slugify(`${input.title}-${input.city.name}`)}-${randomBytes(EVENT_ID_RANDOM_BYTES).toString("hex")}`;
  const startsAt = new Date(input.startsAt);
  const totalCapacity =
    input.tiers.vip.capacity + input.tiers.frontRow.capacity + input.tiers.ga.capacity;

  const created = await primary.transaction(async (tx) => {
    await tx.insert(countries).values(catalog.country).onConflictDoNothing();
    await tx.insert(cities).values(catalog.city).onConflictDoNothing();
    await tx.insert(venues).values(catalog.venue).onConflictDoNothing();
    await tx.insert(genres).values(catalog.genre).onConflictDoNothing();
    await tx.insert(performers).values(catalog.performer).onConflictDoNothing();
    await tx.insert(seatMaps).values(catalog.seatMap).onConflictDoNothing();
    for (const batch of chunks(catalog.sections, EVENT_INSERT_BATCH_SIZE)) {
      await tx.insert(seatMapSections).values(batch).onConflictDoNothing();
    }
    for (const batch of chunks(catalog.seats, EVENT_INSERT_BATCH_SIZE)) {
      await tx.insert(seatMapSeats).values(batch).onConflictDoNothing();
    }

    const eventValues: NewEvent = {
      cell: `${catalog.country.homeRegion}-1`,
      slug,
      title: input.title,
      description: input.description,
      genreId: catalog.genre.id,
      venueId: catalog.venue.id,
      seatMapId: catalog.seatMap.id,
      startsAt,
      ...(input.endsAt === undefined ? {} : { endsAt: new Date(input.endsAt) }),
      status: EventStatus.Published,
      onSaleAt: new Date(),
      publishedAt: new Date(),
    };
    const [event] = await tx.insert(events).values(eventValues).returning();
    if (!event) throw new Error("Unable to create the event");

    const tierRows = await tx
      .insert(eventTiers)
      .values([
        {
          eventId: event.id,
          name: "VIP",
          description: "Premium reserved seating",
          color: "#f59e0b",
          priceCents: Math.round(input.tiers.vip.price * 100),
          capacity: input.tiers.vip.capacity,
          sortOrder: 1,
        },
        {
          eventId: event.id,
          name: "Front Row",
          description: "Reserved seating close to the stage",
          color: "#8b5cf6",
          priceCents: Math.round(input.tiers.frontRow.price * 100),
          capacity: input.tiers.frontRow.capacity,
          sortOrder: 2,
        },
        {
          eventId: event.id,
          name: "General Admission",
          description: "Standing admission",
          color: "#06b6d4",
          priceCents: Math.round(input.tiers.ga.price * 100),
          capacity: input.tiers.ga.capacity,
          sortOrder: 3,
        },
      ])
      .returning();

    const vipTier = tierRows.find((tier) => tier.name === "VIP");
    const frontRowTier = tierRows.find((tier) => tier.name === "Front Row");
    const gaTier = tierRows.find((tier) => tier.name === "General Admission");
    const vipSection = catalog.sections.find((section) => section.name === "VIP");
    const frontRowSection = catalog.sections.find((section) => section.name === "Front Row");
    const gaSection = catalog.sections.find((section) => section.name === "General Admission");
    if (!vipTier || !frontRowTier || !gaTier || !vipSection || !frontRowSection || !gaSection) {
      throw new Error("Event inventory setup is incomplete");
    }

    await tx.insert(eventPerformers).values({
      eventId: event.id,
      performerId: catalog.performer.id,
      billingOrder: 1,
      role: PerformerRole.Headliner,
    });

    const ticketRows: NewTicket[] = [
      ...catalog.seats
        .filter((seat) => seat.sectionId === vipSection.id)
        .map((seat) => ({
          eventId: event.id,
          tierId: vipTier.id,
          sectionId: vipSection.id,
          seatId: seat.id,
        })),
      ...catalog.seats
        .filter((seat) => seat.sectionId === frontRowSection.id)
        .map((seat) => ({
          eventId: event.id,
          tierId: frontRowTier.id,
          sectionId: frontRowSection.id,
          seatId: seat.id,
        })),
      ...Array.from({ length: input.tiers.ga.capacity }, () => ({
        eventId: event.id,
        tierId: gaTier.id,
        sectionId: gaSection.id,
      })),
    ];
    for (const batch of chunks(ticketRows, EVENT_INSERT_BATCH_SIZE)) {
      await tx.insert(tickets).values(batch);
    }

    return event;
  });

  return {
    id: created.id,
    title: created.title,
    slug: created.slug,
    startsAt: created.startsAt.toISOString(),
    capacity: totalCapacity,
  };
}
