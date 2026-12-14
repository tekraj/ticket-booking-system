import { relations } from "drizzle-orm";
import { bookingItems } from "./tables/booking-items.js";
import { bookings } from "./tables/bookings.js";
import { cities } from "./tables/cities.js";
import { countries } from "./tables/countries.js";
import { eventImages } from "./tables/event-images.js";
import { eventPerformers } from "./tables/event-performers.js";
import { eventTiers } from "./tables/event-tiers.js";
import { events } from "./tables/events.js";
import { genres } from "./tables/genres.js";
import { greetings } from "./tables/greetings.js";
import { outbox } from "./tables/outbox.js";
import { paymentProviderEvents } from "./tables/payment-provider-events.js";
import { payments } from "./tables/payments.js";
import { performers } from "./tables/performers.js";
import { seatHistory } from "./tables/seat-history.js";
import { seatMapSeats } from "./tables/seat-map-seats.js";
import { seatMapSections } from "./tables/seat-map-sections.js";
import { seatMaps } from "./tables/seat-maps.js";
import { tickets } from "./tables/tickets.js";
import { venues } from "./tables/venues.js";

export {
  bookingItems,
  bookings,
  cities,
  countries,
  eventImages,
  eventPerformers,
  events,
  eventTiers,
  genres,
  greetings,
  outbox,
  paymentProviderEvents,
  payments,
  performers,
  seatHistory,
  seatMapSeats,
  seatMapSections,
  seatMaps,
  tickets,
  venues,
};

export const countriesRelations = relations(countries, ({ many }) => ({
  cities: many(cities),
}));

export const citiesRelations = relations(cities, ({ one, many }) => ({
  country: one(countries, { fields: [cities.countryId], references: [countries.id] }),
  venues: many(venues),
}));

export const venuesRelations = relations(venues, ({ one, many }) => ({
  city: one(cities, { fields: [venues.cityId], references: [cities.id] }),
  seatMaps: many(seatMaps),
  events: many(events),
}));

export const seatMapsRelations = relations(seatMaps, ({ one, many }) => ({
  venue: one(venues, { fields: [seatMaps.venueId], references: [venues.id] }),
  sections: many(seatMapSections),
  events: many(events),
}));

export const seatMapSectionsRelations = relations(seatMapSections, ({ one, many }) => ({
  seatMap: one(seatMaps, { fields: [seatMapSections.seatMapId], references: [seatMaps.id] }),
  seats: many(seatMapSeats),
  tickets: many(tickets),
}));

export const seatMapSeatsRelations = relations(seatMapSeats, ({ one, many }) => ({
  section: one(seatMapSections, {
    fields: [seatMapSeats.sectionId],
    references: [seatMapSections.id],
  }),
  tickets: many(tickets),
}));

export const genresRelations = relations(genres, ({ many }) => ({
  events: many(events),
}));

export const performersRelations = relations(performers, ({ many }) => ({
  events: many(eventPerformers),
}));

export const eventsRelations = relations(events, ({ one, many }) => ({
  venue: one(venues, { fields: [events.venueId], references: [venues.id] }),
  seatMap: one(seatMaps, { fields: [events.seatMapId], references: [seatMaps.id] }),
  genre: one(genres, { fields: [events.genreId], references: [genres.id] }),
  performers: many(eventPerformers),
  images: many(eventImages),
  tiers: many(eventTiers),
  tickets: many(tickets),
  bookings: many(bookings),
}));

export const eventPerformersRelations = relations(eventPerformers, ({ one }) => ({
  event: one(events, { fields: [eventPerformers.eventId], references: [events.id] }),
  performer: one(performers, {
    fields: [eventPerformers.performerId],
    references: [performers.id],
  }),
}));

export const eventImagesRelations = relations(eventImages, ({ one }) => ({
  event: one(events, { fields: [eventImages.eventId], references: [events.id] }),
}));

export const eventTiersRelations = relations(eventTiers, ({ one, many }) => ({
  event: one(events, { fields: [eventTiers.eventId], references: [events.id] }),
  tickets: many(tickets),
}));

export const ticketsRelations = relations(tickets, ({ one, many }) => ({
  event: one(events, { fields: [tickets.eventId], references: [events.id] }),
  tier: one(eventTiers, { fields: [tickets.tierId], references: [eventTiers.id] }),
  section: one(seatMapSections, {
    fields: [tickets.sectionId],
    references: [seatMapSections.id],
  }),
  seat: one(seatMapSeats, { fields: [tickets.seatId], references: [seatMapSeats.id] }),
  booking: one(bookings, { fields: [tickets.bookingId], references: [bookings.id] }),
  bookingItems: many(bookingItems),
  history: many(seatHistory),
}));

export const bookingsRelations = relations(bookings, ({ one, many }) => ({
  event: one(events, { fields: [bookings.eventId], references: [events.id] }),
  items: many(bookingItems),
  tickets: many(tickets),
  payments: many(payments, { relationName: "booking_payments" }),
  activePayment: one(payments, {
    fields: [bookings.activePaymentId],
    references: [payments.id],
    relationName: "booking_active_payment",
  }),
  history: many(seatHistory),
}));

export const bookingItemsRelations = relations(bookingItems, ({ one }) => ({
  booking: one(bookings, { fields: [bookingItems.bookingId], references: [bookings.id] }),
  ticket: one(tickets, { fields: [bookingItems.ticketId], references: [tickets.id] }),
  tier: one(eventTiers, { fields: [bookingItems.tierId], references: [eventTiers.id] }),
}));

export const paymentsRelations = relations(payments, ({ one, many }) => ({
  booking: one(bookings, {
    fields: [payments.bookingId],
    references: [bookings.id],
    relationName: "booking_payments",
  }),
  providerEvents: many(paymentProviderEvents),
}));

export const paymentProviderEventsRelations = relations(paymentProviderEvents, ({ one }) => ({
  payment: one(payments, {
    fields: [paymentProviderEvents.paymentId],
    references: [payments.id],
  }),
}));

export const seatHistoryRelations = relations(seatHistory, ({ one }) => ({
  event: one(events, { fields: [seatHistory.eventId], references: [events.id] }),
  booking: one(bookings, { fields: [seatHistory.bookingId], references: [bookings.id] }),
  ticket: one(tickets, { fields: [seatHistory.ticketId], references: [tickets.id] }),
  payment: one(payments, { fields: [seatHistory.paymentId], references: [payments.id] }),
}));
