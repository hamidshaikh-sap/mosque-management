CREATE SCHEMA "participation";
--> statement-breakpoint
CREATE TABLE "content"."event" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"kind" text NOT NULL,
	"audience" text NOT NULL,
	"words" jsonb NOT NULL,
	"venue" text NOT NULL,
	"access" text NOT NULL,
	"start_date" date NOT NULL,
	"time" text NOT NULL,
	"offset" text,
	"minutes" integer NOT NULL,
	"weekly_until" date,
	"skip_dates" date[] DEFAULT '{}' NOT NULL,
	"capacity" integer,
	"max_seats" integer NOT NULL,
	"offer_minutes" integer NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"author_id" uuid NOT NULL,
	"writers" uuid[] NOT NULL,
	"saved_at" timestamp with time zone NOT NULL,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	CONSTRAINT "event_scope" UNIQUE("org_id","mosque_id","id"),
	CONSTRAINT "event_minutes" CHECK ("content"."event"."minutes" between 5 and 1440),
	CONSTRAINT "event_capacity" CHECK ("content"."event"."capacity" is null or "content"."event"."capacity" between 1 and 5000),
	CONSTRAINT "event_seats" CHECK ("content"."event"."max_seats" between 1 and least(20, coalesce("content"."event"."capacity", 20))),
	CONSTRAINT "event_offer" CHECK ("content"."event"."offer_minutes" between 30 and 2880),
	CONSTRAINT "event_english" CHECK ("content"."event"."words" ? 'en'),
	CONSTRAINT "event_approval" CHECK (("content"."event"."status" = 'approved') = ("content"."event"."approved_by" is not null and "content"."event"."approved_at" is not null)),
	CONSTRAINT "event_writers" CHECK ("content"."event"."author_id" = any("content"."event"."writers")),
	CONSTRAINT "event_two_people" CHECK ("content"."event"."approved_by" is null or "content"."event"."approved_by" <> all("content"."event"."writers"))
);
--> statement-breakpoint
CREATE TABLE "content"."occurrence" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"local_date" date NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" uuid,
	CONSTRAINT "occurrence_scope" UNIQUE("org_id","mosque_id","id"),
	CONSTRAINT "occurrence_date" UNIQUE("event_id","local_date"),
	CONSTRAINT "occurrence_window" CHECK ("content"."occurrence"."starts_at" < "content"."occurrence"."ends_at"),
	CONSTRAINT "occurrence_cancelled" CHECK (("content"."occurrence"."cancelled_at" is null) = ("content"."occurrence"."cancelled_by" is null))
);
--> statement-breakpoint
CREATE TABLE "participation"."helper" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"shift_id" uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"during" "tstzrange" NOT NULL,
	"status" text NOT NULL,
	"asked_at" timestamp with time zone NOT NULL,
	"decided_at" timestamp with time zone,
	"decided_by" uuid
);
--> statement-breakpoint
CREATE TABLE "participation"."registration" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"occurrence_id" uuid NOT NULL,
	"person_id" uuid,
	"guest_name" text,
	"guest_phone" text,
	"seats" integer NOT NULL,
	"status" text NOT NULL,
	"joined_at" timestamp with time zone NOT NULL,
	"offer_ends_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"until" timestamp with time zone NOT NULL,
	"helped_by" uuid,
	CONSTRAINT "registration_who" CHECK (("participation"."registration"."person_id" is null) <> ("participation"."registration"."guest_name" is null)),
	CONSTRAINT "registration_guest" CHECK ("participation"."registration"."guest_phone" is null or "participation"."registration"."guest_name" is not null),
	CONSTRAINT "registration_seats" CHECK ("participation"."registration"."seats" between 1 and 20),
	CONSTRAINT "registration_offer" CHECK (("participation"."registration"."status" <> 'offered') or "participation"."registration"."offer_ends_at" is not null),
	CONSTRAINT "registration_closed" CHECK (("participation"."registration"."status" in ('cancelled','lapsed')) = ("participation"."registration"."closed_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "participation"."shift" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"role" text NOT NULL,
	"needs" text,
	"meet" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"people" integer NOT NULL,
	"confirmed" integer DEFAULT 0 NOT NULL,
	"calls" integer DEFAULT 0 NOT NULL,
	"called_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" uuid,
	CONSTRAINT "shift_scope" UNIQUE("org_id","mosque_id","id"),
	CONSTRAINT "shift_window" CHECK ("participation"."shift"."starts_at" < "participation"."shift"."ends_at"),
	CONSTRAINT "shift_length" CHECK ("participation"."shift"."ends_at" - "participation"."shift"."starts_at" <= interval '12 hours'),
	CONSTRAINT "shift_people" CHECK ("participation"."shift"."confirmed" between 0 and "participation"."shift"."people"),
	CONSTRAINT "shift_cancelled" CHECK (("participation"."shift"."cancelled_at" is null) = ("participation"."shift"."cancelled_by" is null))
);
--> statement-breakpoint
CREATE TABLE "pub"."occurrence" (
	"occurrence_id" uuid PRIMARY KEY NOT NULL,
	"event_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"org_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"audience" text NOT NULL,
	"words" jsonb NOT NULL,
	"venue" text NOT NULL,
	"access" text NOT NULL,
	"local_date" date NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"cancelled" boolean DEFAULT false NOT NULL,
	"capacity" integer,
	"taken" integer DEFAULT 0 NOT NULL,
	"waiting" integer DEFAULT 0 NOT NULL,
	"max_seats" integer NOT NULL,
	"offer_minutes" integer NOT NULL,
	CONSTRAINT "occurrence_places" CHECK ("pub"."occurrence"."taken" between 0 and coalesce("pub"."occurrence"."capacity", 0)),
	CONSTRAINT "occurrence_waiting" CHECK ("pub"."occurrence"."waiting" >= 0)
);
--> statement-breakpoint
CREATE TABLE "registry"."consent" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"topic" text NOT NULL,
	"channel" text NOT NULL,
	"wanted" boolean NOT NULL,
	"source" text NOT NULL,
	"changed_at" timestamp with time zone NOT NULL,
	"stop_token" text NOT NULL,
	CONSTRAINT "consent_stop" UNIQUE("stop_token"),
	CONSTRAINT "consent_choice" UNIQUE("org_id","person_id","topic","channel")
);
--> statement-breakpoint
CREATE TABLE "identity"."device" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"person_id" uuid NOT NULL,
	"endpoint" text NOT NULL,
	"p256dh" text NOT NULL,
	"auth" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "device_endpoint" UNIQUE("endpoint")
);
--> statement-breakpoint
ALTER TABLE "pub"."site" ADD COLUMN "services" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "content"."event" ADD CONSTRAINT "event_author_id_person_id_fk" FOREIGN KEY ("author_id") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content"."event" ADD CONSTRAINT "event_approved_by_person_id_fk" FOREIGN KEY ("approved_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content"."event" ADD CONSTRAINT "event_site" FOREIGN KEY ("org_id","mosque_id") REFERENCES "registry"."mosque"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content"."occurrence" ADD CONSTRAINT "occurrence_cancelled_by_person_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content"."occurrence" ADD CONSTRAINT "occurrence_of" FOREIGN KEY ("org_id","mosque_id","event_id") REFERENCES "content"."event"("org_id","mosque_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "participation"."helper" ADD CONSTRAINT "helper_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "participation"."helper" ADD CONSTRAINT "helper_decided_by_person_id_fk" FOREIGN KEY ("decided_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "participation"."helper" ADD CONSTRAINT "helper_of" FOREIGN KEY ("org_id","mosque_id","shift_id") REFERENCES "participation"."shift"("org_id","mosque_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "participation"."registration" ADD CONSTRAINT "registration_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "participation"."registration" ADD CONSTRAINT "registration_helped_by_person_id_fk" FOREIGN KEY ("helped_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "participation"."registration" ADD CONSTRAINT "registration_of" FOREIGN KEY ("org_id","mosque_id","occurrence_id") REFERENCES "content"."occurrence"("org_id","mosque_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "participation"."shift" ADD CONSTRAINT "shift_created_by_person_id_fk" FOREIGN KEY ("created_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "participation"."shift" ADD CONSTRAINT "shift_cancelled_by_person_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "participation"."shift" ADD CONSTRAINT "shift_site" FOREIGN KEY ("org_id","mosque_id") REFERENCES "registry"."mosque"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pub"."occurrence" ADD CONSTRAINT "occurrence_mosque_id_site_mosque_id_fk" FOREIGN KEY ("mosque_id") REFERENCES "pub"."site"("mosque_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "registry"."consent" ADD CONSTRAINT "consent_org_id_organisation_id_fk" FOREIGN KEY ("org_id") REFERENCES "registry"."organisation"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "registry"."consent" ADD CONSTRAINT "consent_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity"."device" ADD CONSTRAINT "device_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "event_list" ON "content"."event" USING btree ("mosque_id","id");--> statement-breakpoint
CREATE INDEX "occurrence_soon" ON "content"."occurrence" USING btree ("mosque_id","starts_at");--> statement-breakpoint
CREATE INDEX "helper_list" ON "participation"."helper" USING btree ("shift_id","status");--> statement-breakpoint
CREATE INDEX "helper_mine" ON "participation"."helper" USING btree ("person_id");--> statement-breakpoint
CREATE UNIQUE INDEX "registration_once" ON "participation"."registration" USING btree ("occurrence_id","person_id") WHERE "participation"."registration"."status" in ('waiting','offered','booked');--> statement-breakpoint
CREATE INDEX "registration_queue" ON "participation"."registration" USING btree ("occurrence_id","status","joined_at");--> statement-breakpoint
CREATE INDEX "registration_mine" ON "participation"."registration" USING btree ("person_id");--> statement-breakpoint
CREATE INDEX "registration_until" ON "participation"."registration" USING btree ("until");--> statement-breakpoint
CREATE INDEX "shift_list" ON "participation"."shift" USING btree ("mosque_id","starts_at");--> statement-breakpoint
CREATE INDEX "pub_occurrence_soon" ON "pub"."occurrence" USING btree ("mosque_id","ends_at","occurrence_id");--> statement-breakpoint
CREATE INDEX "consent_person" ON "registry"."consent" USING btree ("person_id");--> statement-breakpoint
CREATE INDEX "device_person" ON "identity"."device" USING btree ("person_id");