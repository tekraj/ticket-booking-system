CREATE TABLE "booking_items" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"booking_id" uuid NOT NULL,
	"ticket_id" uuid NOT NULL,
	"tier_id" uuid NOT NULL,
	"price_cents" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "bookings" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"reference" text NOT NULL,
	"event_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"buyer_name" text NOT NULL,
	"buyer_email" text NOT NULL,
	"status" text DEFAULT 'HELD' NOT NULL,
	"ticket_count" smallint NOT NULL,
	"amount_cents" integer NOT NULL,
	"currency" char(3) DEFAULT 'USD' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"extension_count" smallint DEFAULT 0 NOT NULL,
	"active_payment_id" uuid,
	"closed_at" timestamp with time zone,
	"tickets_sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "bookings_status_check" CHECK ("bookings"."status" in ('HELD', 'CONFIRMED', 'EXPIRED', 'RELEASED')),
	CONSTRAINT "bookings_ticket_count_check" CHECK ("bookings"."ticket_count" between 1 and 8),
	CONSTRAINT "bookings_extension_count_check" CHECK ("bookings"."extension_count" between 0 and 2)
);
--> statement-breakpoint
CREATE TABLE "cities" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"country_id" uuid NOT NULL,
	"name" text NOT NULL,
	"region" text,
	"time_zone" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "countries" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"iso_code" char(2) NOT NULL,
	"name" text NOT NULL,
	"home_region" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "event_images" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"event_id" uuid NOT NULL,
	"storage_key" text NOT NULL,
	"alt_text" text NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"sort_order" smallint DEFAULT 0 NOT NULL,
	"is_cover" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "event_performers" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"event_id" uuid NOT NULL,
	"performer_id" uuid NOT NULL,
	"billing_order" smallint NOT NULL,
	"role" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "event_performers_role_check" CHECK ("event_performers"."role" in ('HEADLINER', 'SUPPORT'))
);
--> statement-breakpoint
CREATE TABLE "event_tiers" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"event_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"color" text NOT NULL,
	"price_cents" integer NOT NULL,
	"currency" char(3) DEFAULT 'USD' NOT NULL,
	"capacity" integer,
	"sort_order" smallint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "event_tiers_price_check" CHECK ("event_tiers"."price_cents" >= 0)
);
--> statement-breakpoint
CREATE TABLE "events" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"cell" text NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"genre_id" uuid NOT NULL,
	"venue_id" uuid NOT NULL,
	"seat_map_id" uuid,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone,
	"doors_open_at" timestamp with time zone,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"on_sale_at" timestamp with time zone,
	"published_at" timestamp with time zone,
	"max_tickets_per_fan" smallint DEFAULT 8 NOT NULL,
	"hold_minutes" smallint DEFAULT 10 NOT NULL,
	"cover_hue" smallint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "events_status_check" CHECK ("events"."status" in ('DRAFT', 'PUBLISHED', 'PAUSED', 'CANCELLED', 'ENDED'))
);
--> statement-breakpoint
CREATE TABLE "genres" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "greetings" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "greetings_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"message" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "outbox" (
	"job" text NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"subject_id" uuid NOT NULL,
	"payload" jsonb NOT NULL,
	"sent_at" timestamp with time zone,
	"send_attempts" smallint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "outbox_job_check" CHECK ("outbox"."job" in ('SEND_TICKETS', 'REFUND'))
);
--> statement-breakpoint
CREATE TABLE "payment_provider_events" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"provider" text NOT NULL,
	"provider_event_id" text NOT NULL,
	"payment_id" uuid NOT NULL,
	"type" text NOT NULL,
	"payload_sha256" text NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "payments" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"booking_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"attempt_number" smallint NOT NULL,
	"idempotency_key" text NOT NULL,
	"status" text DEFAULT 'INITIATED' NOT NULL,
	"provider" text NOT NULL,
	"provider_payment_id" text,
	"amount_cents" integer NOT NULL,
	"currency" char(3) DEFAULT 'USD' NOT NULL,
	"failure_reason" text,
	"refund_idempotency_key" text,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "payments_status_check" CHECK ("payments"."status" in ('INITIATED', 'PROCESSING', 'SUCCEEDED', 'FAILED', 'REQUIRES_REFUND', 'REFUNDED')),
	CONSTRAINT "payments_attempt_number_check" CHECK ("payments"."attempt_number" between 1 and 3)
);
--> statement-breakpoint
CREATE TABLE "performers" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"bio" text DEFAULT '' NOT NULL,
	"image_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "seat_history" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"event_id" uuid NOT NULL,
	"booking_id" uuid,
	"ticket_id" uuid,
	"action" text NOT NULL,
	"reason" text,
	"actor" text NOT NULL,
	"expires_at" timestamp with time zone,
	"payment_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "seat_history_action_check" CHECK ("seat_history"."action" in ('HELD', 'EXTENDED', 'CONFIRMED', 'EXPIRED', 'RELEASED', 'BLOCKED', 'UNBLOCKED')),
	CONSTRAINT "seat_history_subject_check" CHECK (num_nonnulls("seat_history"."booking_id", "seat_history"."ticket_id") = 1)
);
--> statement-breakpoint
CREATE TABLE "seat_map_seats" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"section_id" uuid NOT NULL,
	"row_label" text NOT NULL,
	"seat_number" smallint NOT NULL,
	"x" real NOT NULL,
	"y" real NOT NULL,
	"is_accessible" boolean DEFAULT false NOT NULL,
	"is_restricted_view" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "seat_map_sections" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"seat_map_id" uuid NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"capacity" integer,
	"outline" jsonb NOT NULL,
	"sort_order" smallint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "seat_map_sections_kind_check" CHECK ("seat_map_sections"."kind" in ('SEATED', 'STANDING', 'FEATURE')),
	CONSTRAINT "seat_map_sections_capacity_check" CHECK (("seat_map_sections"."kind" = 'STANDING') = ("seat_map_sections"."capacity" is not null))
);
--> statement-breakpoint
CREATE TABLE "seat_maps" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"venue_id" uuid NOT NULL,
	"name" text NOT NULL,
	"version" smallint DEFAULT 1 NOT NULL,
	"based_on_id" uuid,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"background_image_key" text,
	"capacity" integer,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "seat_maps_status_check" CHECK ("seat_maps"."status" in ('DRAFT', 'PUBLISHED', 'ARCHIVED'))
);
--> statement-breakpoint
CREATE TABLE "tickets" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"event_id" uuid NOT NULL,
	"tier_id" uuid,
	"section_id" uuid NOT NULL,
	"seat_id" uuid,
	"status" text DEFAULT 'AVAILABLE' NOT NULL,
	"booking_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "tickets_status_check" CHECK ("tickets"."status" in ('AVAILABLE', 'BLOCKED', 'HELD', 'SOLD')),
	CONSTRAINT "tickets_owner_check" CHECK (("tickets"."status" in ('AVAILABLE', 'BLOCKED')) = ("tickets"."booking_id" is null))
);
--> statement-breakpoint
CREATE TABLE "venues" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"city_id" uuid NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"address_line1" text NOT NULL,
	"address_line2" text,
	"postal_code" text,
	"latitude" numeric(9, 6) NOT NULL,
	"longitude" numeric(9, 6) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "venues_latitude_check" CHECK ("venues"."latitude" between -90 and 90),
	CONSTRAINT "venues_longitude_check" CHECK ("venues"."longitude" between -180 and 180)
);
--> statement-breakpoint
ALTER TABLE "booking_items" ADD CONSTRAINT "booking_items_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE "booking_items" ADD CONSTRAINT "booking_items_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."tickets"("id") ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE "booking_items" ADD CONSTRAINT "booking_items_tier_id_event_tiers_id_fk" FOREIGN KEY ("tier_id") REFERENCES "public"."event_tiers"("id") ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_active_payment_id_payments_id_fk" FOREIGN KEY ("active_payment_id") REFERENCES "public"."payments"("id") ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE "cities" ADD CONSTRAINT "cities_country_id_countries_id_fk" FOREIGN KEY ("country_id") REFERENCES "public"."countries"("id") ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE "event_images" ADD CONSTRAINT "event_images_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE "event_performers" ADD CONSTRAINT "event_performers_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE "event_performers" ADD CONSTRAINT "event_performers_performer_id_performers_id_fk" FOREIGN KEY ("performer_id") REFERENCES "public"."performers"("id") ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE "event_tiers" ADD CONSTRAINT "event_tiers_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_genre_id_genres_id_fk" FOREIGN KEY ("genre_id") REFERENCES "public"."genres"("id") ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venues"("id") ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_seat_map_id_seat_maps_id_fk" FOREIGN KEY ("seat_map_id") REFERENCES "public"."seat_maps"("id") ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE "payment_provider_events" ADD CONSTRAINT "payment_provider_events_payment_id_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payments"("id") ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE "seat_history" ADD CONSTRAINT "seat_history_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE "seat_history" ADD CONSTRAINT "seat_history_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE "seat_history" ADD CONSTRAINT "seat_history_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."tickets"("id") ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE "seat_history" ADD CONSTRAINT "seat_history_payment_id_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payments"("id") ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE "seat_map_seats" ADD CONSTRAINT "seat_map_seats_section_id_seat_map_sections_id_fk" FOREIGN KEY ("section_id") REFERENCES "public"."seat_map_sections"("id") ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE "seat_map_sections" ADD CONSTRAINT "seat_map_sections_seat_map_id_seat_maps_id_fk" FOREIGN KEY ("seat_map_id") REFERENCES "public"."seat_maps"("id") ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE "seat_maps" ADD CONSTRAINT "seat_maps_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venues"("id") ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_tier_id_event_tiers_id_fk" FOREIGN KEY ("tier_id") REFERENCES "public"."event_tiers"("id") ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_section_id_seat_map_sections_id_fk" FOREIGN KEY ("section_id") REFERENCES "public"."seat_map_sections"("id") ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_seat_id_seat_map_seats_id_fk" FOREIGN KEY ("seat_id") REFERENCES "public"."seat_map_seats"("id") ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE "venues" ADD CONSTRAINT "venues_city_id_cities_id_fk" FOREIGN KEY ("city_id") REFERENCES "public"."cities"("id") ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
CREATE UNIQUE INDEX "booking_items_booking_ticket_uq" ON "booking_items" USING btree ("booking_id","ticket_id");--> statement-breakpoint
CREATE INDEX "booking_items_ticket_idx" ON "booking_items" USING btree ("ticket_id");--> statement-breakpoint
CREATE UNIQUE INDEX "bookings_reference_uq" ON "bookings" USING btree ("reference");--> statement-breakpoint
CREATE UNIQUE INDEX "bookings_one_held_per_fan_uq" ON "bookings" USING btree ("event_id","user_id") WHERE "bookings"."status" = 'HELD';--> statement-breakpoint
CREATE INDEX "bookings_held_expiry_idx" ON "bookings" USING btree ("expires_at") WHERE "bookings"."status" = 'HELD';--> statement-breakpoint
CREATE INDEX "bookings_my_bookings_idx" ON "bookings" USING btree ("user_id","created_at" DESC NULLS LAST) WHERE "bookings"."status" = 'CONFIRMED';--> statement-breakpoint
CREATE UNIQUE INDEX "cities_country_region_name_uq" ON "cities" USING btree ("country_id",coalesce("region", ''),"name") WHERE "cities"."deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "countries_iso_code_uq" ON "countries" USING btree ("iso_code");--> statement-breakpoint
CREATE INDEX "event_images_event_idx" ON "event_images" USING btree ("event_id");--> statement-breakpoint
CREATE UNIQUE INDEX "event_images_one_cover_uq" ON "event_images" USING btree ("event_id") WHERE "event_images"."is_cover" and "event_images"."deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "event_performers_event_performer_uq" ON "event_performers" USING btree ("event_id","performer_id") WHERE "event_performers"."deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "event_tiers_event_name_uq" ON "event_tiers" USING btree ("event_id","name") WHERE "event_tiers"."deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "events_slug_uq" ON "events" USING btree ("slug") WHERE "events"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "events_status_published_idx" ON "events" USING btree ("status","published_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "events_starts_at_idx" ON "events" USING btree ("starts_at");--> statement-breakpoint
CREATE INDEX "events_venue_idx" ON "events" USING btree ("venue_id");--> statement-breakpoint
CREATE INDEX "events_genre_idx" ON "events" USING btree ("genre_id");--> statement-breakpoint
CREATE UNIQUE INDEX "genres_slug_uq" ON "genres" USING btree ("slug") WHERE "genres"."deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "outbox_job_subject_uq" ON "outbox" USING btree ("job","subject_id");--> statement-breakpoint
CREATE INDEX "outbox_unsent_idx" ON "outbox" USING btree ("created_at") WHERE "outbox"."sent_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "payment_provider_events_provider_event_uq" ON "payment_provider_events" USING btree ("provider","provider_event_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payments_booking_attempt_uq" ON "payments" USING btree ("booking_id","attempt_number");--> statement-breakpoint
CREATE UNIQUE INDEX "payments_idempotency_key_uq" ON "payments" USING btree ("idempotency_key");--> statement-breakpoint
CREATE UNIQUE INDEX "payments_provider_payment_uq" ON "payments" USING btree ("provider","provider_payment_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payments_refund_idempotency_key_uq" ON "payments" USING btree ("refund_idempotency_key");--> statement-breakpoint
CREATE UNIQUE INDEX "payments_one_in_progress_uq" ON "payments" USING btree ("booking_id") WHERE "payments"."status" in ('INITIATED', 'PROCESSING');--> statement-breakpoint
CREATE UNIQUE INDEX "payments_one_success_uq" ON "payments" USING btree ("booking_id") WHERE "payments"."status" = 'SUCCEEDED';--> statement-breakpoint
CREATE INDEX "payments_initiated_idx" ON "payments" USING btree ("created_at") WHERE "payments"."status" = 'INITIATED';--> statement-breakpoint
CREATE INDEX "payments_provider_created_idx" ON "payments" USING btree ("provider","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "performers_slug_uq" ON "performers" USING btree ("slug") WHERE "performers"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "seat_history_event_created_idx" ON "seat_history" USING btree ("event_id","created_at");--> statement-breakpoint
CREATE INDEX "seat_history_booking_idx" ON "seat_history" USING btree ("booking_id");--> statement-breakpoint
CREATE UNIQUE INDEX "seat_map_seats_section_row_number_uq" ON "seat_map_seats" USING btree ("section_id","row_label","seat_number") WHERE "seat_map_seats"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "seat_map_seats_section_idx" ON "seat_map_seats" USING btree ("section_id");--> statement-breakpoint
CREATE UNIQUE INDEX "seat_map_sections_map_name_uq" ON "seat_map_sections" USING btree ("seat_map_id","name") WHERE "seat_map_sections"."deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "seat_maps_venue_name_version_uq" ON "seat_maps" USING btree ("venue_id","name","version");--> statement-breakpoint
CREATE UNIQUE INDEX "tickets_event_seat_uq" ON "tickets" USING btree ("event_id","seat_id") WHERE "tickets"."seat_id" is not null and "tickets"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "tickets_event_tier_status_idx" ON "tickets" USING btree ("event_id","tier_id","status");--> statement-breakpoint
CREATE INDEX "tickets_ga_pool_idx" ON "tickets" USING btree ("tier_id","id") WHERE "tickets"."status" = 'AVAILABLE' and "tickets"."seat_id" is null;--> statement-breakpoint
CREATE INDEX "tickets_booking_idx" ON "tickets" USING btree ("booking_id") WHERE "tickets"."booking_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "venues_slug_uq" ON "venues" USING btree ("slug") WHERE "venues"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "venues_city_idx" ON "venues" USING btree ("city_id");