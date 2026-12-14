import { catalogOutbox } from "./tables/catalog-outbox";
import { cities } from "./tables/cities";
import { countries } from "./tables/countries";
import { genres } from "./tables/genres";
import { performers } from "./tables/performers";
import { seatMapSeats } from "./tables/seat-map-seats";
import { seatMapSections } from "./tables/seat-map-sections";
import { seatMaps } from "./tables/seat-maps";
import { userCredentials } from "./tables/user-credentials";
import { users } from "./tables/users";
import { venueImages } from "./tables/venue-images";
import { venues } from "./tables/venues";

export {
  catalogOutbox,
  cities,
  countries,
  genres,
  performers,
  seatMapSeats,
  seatMapSections,
  seatMaps,
  userCredentials,
  users,
  venueImages,
  venues,
};

export * from "./relations/catalog";
