CREATE SCHEMA "facilities";
--> statement-breakpoint
CREATE TABLE "facilities"."appointment" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"slot_id" uuid NOT NULL,
	"person_id" uuid,
	"guest_name" text,
	"phone" text,
	"people" integer NOT NULL,
	"status" text NOT NULL,
	"booked_at" timestamp with time zone NOT NULL,
	"closed_at" timestamp with time zone,
	"until" timestamp with time zone NOT NULL,
	"helped_by" uuid,
	CONSTRAINT "appointment_who" CHECK (("facilities"."appointment"."person_id" is null) <> ("facilities"."appointment"."guest_name" is null)),
	CONSTRAINT "appointment_people" CHECK ("facilities"."appointment"."people" between 1 and 200),
	CONSTRAINT "appointment_closed" CHECK (("facilities"."appointment"."status" = 'booked') = ("facilities"."appointment"."closed_at" is null))
);
--> statement-breakpoint
CREATE TABLE "facilities"."closure" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"room_id" uuid NOT NULL,
	"during" "tstzrange" NOT NULL,
	"reason" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"ended_by" uuid,
	"ended_at" timestamp with time zone,
	CONSTRAINT "closure_ended" CHECK (("facilities"."closure"."ended_at" is null) = ("facilities"."closure"."ended_by" is null))
);
--> statement-breakpoint
CREATE TABLE "facilities"."issue" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"room_id" uuid,
	"item_id" uuid,
	"title" text NOT NULL,
	"detail" text,
	"danger" boolean NOT NULL,
	"barrier" boolean NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"reported_by" uuid NOT NULL,
	"reported_at" timestamp with time zone NOT NULL,
	"assigned_to" text,
	"outcome" text,
	"closed_by" uuid,
	"closed_at" timestamp with time zone,
	CONSTRAINT "issue_one_place" CHECK ("facilities"."issue"."room_id" is null or "facilities"."issue"."item_id" is null),
	CONSTRAINT "issue_assigned" CHECK ("facilities"."issue"."status" <> 'assigned' or "facilities"."issue"."assigned_to" is not null),
	CONSTRAINT "issue_closed" CHECK (("facilities"."issue"."status" = 'closed') = ("facilities"."issue"."closed_at" is not null and "facilities"."issue"."closed_by" is not null and "facilities"."issue"."outcome" is not null))
);
--> statement-breakpoint
CREATE TABLE "facilities"."item" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"name" text NOT NULL,
	"kept_at" text NOT NULL,
	"in_use" boolean DEFAULT true NOT NULL,
	CONSTRAINT "item_scope" UNIQUE("org_id","mosque_id","id")
);
--> statement-breakpoint
CREATE TABLE "facilities"."loan" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"borrower" text NOT NULL,
	"phone" text,
	"due_on" date NOT NULL,
	"lent_by" uuid NOT NULL,
	"lent_at" timestamp with time zone NOT NULL,
	"returned_to" uuid,
	"returned_at" timestamp with time zone,
	CONSTRAINT "loan_returned_to" CHECK (("facilities"."loan"."returned_at" is null) = ("facilities"."loan"."returned_to" is null))
);
--> statement-breakpoint
CREATE TABLE "facilities"."reservation" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"room_id" uuid NOT NULL,
	"purpose" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"status" text NOT NULL,
	"asked_by" uuid NOT NULL,
	"asked_at" timestamp with time zone NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	CONSTRAINT "reservation_window" CHECK ("facilities"."reservation"."starts_at" < "facilities"."reservation"."ends_at"),
	CONSTRAINT "reservation_length" CHECK ("facilities"."reservation"."ends_at" - "facilities"."reservation"."starts_at" <= interval '14 days'),
	CONSTRAINT "reservation_decided" CHECK (("facilities"."reservation"."status" = 'asked') = ("facilities"."reservation"."decided_at" is null)),
	CONSTRAINT "reservation_decider" CHECK (("facilities"."reservation"."decided_at" is null) = ("facilities"."reservation"."decided_by" is null))
);
--> statement-breakpoint
CREATE TABLE "facilities"."room" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"name" text NOT NULL,
	"holds" integer,
	"notes" text,
	"in_use" boolean DEFAULT true NOT NULL,
	CONSTRAINT "room_scope" UNIQUE("org_id","mosque_id","id"),
	CONSTRAINT "room_holds" CHECK ("facilities"."room"."holds" is null or "facilities"."room"."holds" between 1 and 20000)
);
--> statement-breakpoint
CREATE TABLE "facilities"."slot" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"place" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"taken" boolean DEFAULT false NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"cancelled_by" uuid,
	"cancelled_at" timestamp with time zone,
	CONSTRAINT "slot_scope" UNIQUE("org_id","mosque_id","id"),
	CONSTRAINT "slot_window" CHECK ("facilities"."slot"."starts_at" < "facilities"."slot"."ends_at"),
	CONSTRAINT "slot_length" CHECK ("facilities"."slot"."ends_at" - "facilities"."slot"."starts_at" <= interval '12 hours'),
	CONSTRAINT "slot_cancelled" CHECK (("facilities"."slot"."cancelled_at" is null) = ("facilities"."slot"."cancelled_by" is null))
);
--> statement-breakpoint
ALTER TABLE "facilities"."appointment" ADD CONSTRAINT "appointment_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facilities"."appointment" ADD CONSTRAINT "appointment_helped_by_person_id_fk" FOREIGN KEY ("helped_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facilities"."appointment" ADD CONSTRAINT "appointment_of" FOREIGN KEY ("org_id","mosque_id","slot_id") REFERENCES "facilities"."slot"("org_id","mosque_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facilities"."closure" ADD CONSTRAINT "closure_created_by_person_id_fk" FOREIGN KEY ("created_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facilities"."closure" ADD CONSTRAINT "closure_ended_by_person_id_fk" FOREIGN KEY ("ended_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facilities"."closure" ADD CONSTRAINT "closure_of" FOREIGN KEY ("org_id","mosque_id","room_id") REFERENCES "facilities"."room"("org_id","mosque_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facilities"."issue" ADD CONSTRAINT "issue_reported_by_person_id_fk" FOREIGN KEY ("reported_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facilities"."issue" ADD CONSTRAINT "issue_closed_by_person_id_fk" FOREIGN KEY ("closed_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facilities"."issue" ADD CONSTRAINT "issue_site" FOREIGN KEY ("org_id","mosque_id") REFERENCES "registry"."mosque"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facilities"."issue" ADD CONSTRAINT "issue_room" FOREIGN KEY ("org_id","mosque_id","room_id") REFERENCES "facilities"."room"("org_id","mosque_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facilities"."issue" ADD CONSTRAINT "issue_item" FOREIGN KEY ("org_id","mosque_id","item_id") REFERENCES "facilities"."item"("org_id","mosque_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facilities"."item" ADD CONSTRAINT "item_site" FOREIGN KEY ("org_id","mosque_id") REFERENCES "registry"."mosque"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facilities"."loan" ADD CONSTRAINT "loan_lent_by_person_id_fk" FOREIGN KEY ("lent_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facilities"."loan" ADD CONSTRAINT "loan_returned_to_person_id_fk" FOREIGN KEY ("returned_to") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facilities"."loan" ADD CONSTRAINT "loan_of" FOREIGN KEY ("org_id","mosque_id","item_id") REFERENCES "facilities"."item"("org_id","mosque_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facilities"."reservation" ADD CONSTRAINT "reservation_asked_by_person_id_fk" FOREIGN KEY ("asked_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facilities"."reservation" ADD CONSTRAINT "reservation_decided_by_person_id_fk" FOREIGN KEY ("decided_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facilities"."reservation" ADD CONSTRAINT "reservation_of" FOREIGN KEY ("org_id","mosque_id","room_id") REFERENCES "facilities"."room"("org_id","mosque_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facilities"."room" ADD CONSTRAINT "room_site" FOREIGN KEY ("org_id","mosque_id") REFERENCES "registry"."mosque"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facilities"."slot" ADD CONSTRAINT "slot_created_by_person_id_fk" FOREIGN KEY ("created_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facilities"."slot" ADD CONSTRAINT "slot_cancelled_by_person_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facilities"."slot" ADD CONSTRAINT "slot_site" FOREIGN KEY ("org_id","mosque_id") REFERENCES "registry"."mosque"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "appointment_once" ON "facilities"."appointment" USING btree ("slot_id") WHERE "facilities"."appointment"."status" = 'booked';--> statement-breakpoint
CREATE INDEX "appointment_mine" ON "facilities"."appointment" USING btree ("person_id");--> statement-breakpoint
CREATE INDEX "appointment_until" ON "facilities"."appointment" USING btree ("until");--> statement-breakpoint
CREATE INDEX "closure_when" ON "facilities"."closure" USING gist ("room_id","during");--> statement-breakpoint
CREATE INDEX "issue_list" ON "facilities"."issue" USING btree ("mosque_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "item_name" ON "facilities"."item" USING btree ("mosque_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "loan_once" ON "facilities"."loan" USING btree ("item_id") WHERE "facilities"."loan"."returned_at" is null;--> statement-breakpoint
CREATE INDEX "loan_returned" ON "facilities"."loan" USING btree ("returned_at");--> statement-breakpoint
CREATE INDEX "reservation_list" ON "facilities"."reservation" USING btree ("mosque_id","starts_at");--> statement-breakpoint
CREATE UNIQUE INDEX "room_name" ON "facilities"."room" USING btree ("mosque_id",lower("name"));--> statement-breakpoint
CREATE INDEX "slot_list" ON "facilities"."slot" USING btree ("mosque_id","starts_at");