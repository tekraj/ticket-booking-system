import { relations } from "drizzle-orm";
import { cities } from "../tables/cities";
import { countries } from "../tables/countries";
import { seatMapSeats } from "../tables/seat-map-seats";
import { seatMapSections } from "../tables/seat-map-sections";
import { seatMaps } from "../tables/seat-maps";
import { userCredentials } from "../tables/user-credentials";
import { users } from "../tables/users";
import { venueImages } from "../tables/venue-images";
import { venues } from "../tables/venues";

export const countriesRelations = relations(countries, ({ many }) => ({
  cities: many(cities),
}));

export const citiesRelations = relations(cities, ({ one, many }) => ({
  country: one(countries, { fields: [cities.countryId], references: [countries.id] }),
  venues: many(venues),
}));

export const venuesRelations = relations(venues, ({ one, many }) => ({
  city: one(cities, { fields: [venues.cityId], references: [cities.id] }),
  images: many(venueImages),
  seatMaps: many(seatMaps),
}));

export const venueImagesRelations = relations(venueImages, ({ one }) => ({
  venue: one(venues, { fields: [venueImages.venueId], references: [venues.id] }),
}));

export const seatMapsRelations = relations(seatMaps, ({ one, many }) => ({
  venue: one(venues, { fields: [seatMaps.venueId], references: [venues.id] }),
  sections: many(seatMapSections),
}));

export const seatMapSectionsRelations = relations(seatMapSections, ({ one, many }) => ({
  seatMap: one(seatMaps, { fields: [seatMapSections.seatMapId], references: [seatMaps.id] }),
  seats: many(seatMapSeats),
}));

export const seatMapSeatsRelations = relations(seatMapSeats, ({ one }) => ({
  section: one(seatMapSections, {
    fields: [seatMapSeats.sectionId],
    references: [seatMapSections.id],
  }),
}));

export const usersRelations = relations(users, ({ one }) => ({
  credentials: one(userCredentials),
}));

export const userCredentialsRelations = relations(userCredentials, ({ one }) => ({
  user: one(users, { fields: [userCredentials.userId], references: [users.id] }),
}));
