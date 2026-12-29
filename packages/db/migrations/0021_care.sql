CREATE SCHEMA "care";
--> statement-breakpoint
CREATE TABLE "care"."assignment" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"assigned_by" uuid NOT NULL,
	"assigned_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "care"."contact" (
	"request_id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"phone" text NOT NULL,
	CONSTRAINT "contact_scope" UNIQUE("org_id","mosque_id","request_id")
);
--> statement-breakpoint
CREATE TABLE "care"."decision" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"round" integer DEFAULT 0 NOT NULL,
	"outcome" text NOT NULL,
	"reason" text NOT NULL,
	"told" boolean NOT NULL,
	"decided_by" uuid NOT NULL,
	"decided_at" timestamp with time zone NOT NULL,
	CONSTRAINT "decision_round" UNIQUE("request_id","round"),
	CONSTRAINT "decision_scope" UNIQUE("org_id","mosque_id","request_id","id"),
	CONSTRAINT "decision_reason" CHECK (char_length("care"."decision"."reason") between 1 and 2000)
);
--> statement-breakpoint
CREATE TABLE "care"."entry" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"body" text,
	"written_by" uuid NOT NULL,
	"written_at" timestamp with time zone NOT NULL,
	CONSTRAINT "entry_body" CHECK (char_length("care"."entry"."body") between 1 and 2000),
	CONSTRAINT "entry_note" CHECK ("care"."entry"."kind" <> 'note' or "care"."entry"."body" is not null)
);
--> statement-breakpoint
CREATE TABLE "care"."request" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"reference_hash" text NOT NULL,
	"call_name" text,
	"language" text NOT NULL,
	"voice" text NOT NULL,
	"safe_days" integer[] NOT NULL,
	"safe_from" text NOT NULL,
	"safe_to" text NOT NULL,
	"by_phone" boolean NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"call_by" timestamp with time zone NOT NULL,
	"stage" text DEFAULT 'waiting' NOT NULL,
	"called_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"final" boolean DEFAULT false NOT NULL,
	"withdrawn_at" timestamp with time zone,
	CONSTRAINT "request_scope" UNIQUE("org_id","mosque_id","id"),
	CONSTRAINT "request_reference" UNIQUE("mosque_id","reference_hash"),
	CONSTRAINT "request_name" CHECK (("care"."request"."call_name" is null) = ("care"."request"."withdrawn_at" is not null)),
	CONSTRAINT "request_name_length" CHECK (char_length("care"."request"."call_name") between 1 and 40),
	CONSTRAINT "request_days" CHECK (cardinality("care"."request"."safe_days") between 1 and 7 and "care"."request"."safe_days" <@ '{1,2,3,4,5,6,7}'::int[]),
	CONSTRAINT "request_times" CHECK ("care"."request"."safe_from" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and "care"."request"."safe_to" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and "care"."request"."safe_from" < "care"."request"."safe_to"),
	CONSTRAINT "request_later" CHECK ("care"."request"."call_by" > "care"."request"."created_at"),
	CONSTRAINT "request_closed" CHECK (("care"."request"."stage" = 'closed') = ("care"."request"."closed_at" is not null)),
	CONSTRAINT "request_withdrawn" CHECK (("care"."request"."stage" = 'withdrawn') = ("care"."request"."withdrawn_at" is not null)),
	CONSTRAINT "request_final" CHECK (not "care"."request"."final" or "care"."request"."stage" = 'closed')
);
--> statement-breakpoint
CREATE TABLE "care"."review" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"decision_id" uuid NOT NULL,
	"by_phone" boolean NOT NULL,
	"asked_at" timestamp with time zone NOT NULL,
	"taken_by" uuid,
	"taken_at" timestamp with time zone,
	"result" text,
	"reason" text,
	"decided_at" timestamp with time zone,
	"call_by" timestamp with time zone,
	CONSTRAINT "review_once" UNIQUE("decision_id"),
	CONSTRAINT "review_taken" CHECK (("care"."review"."taken_by" is null) = ("care"."review"."taken_at" is null)),
	CONSTRAINT "review_decided" CHECK (num_nonnulls("care"."review"."result", "care"."review"."reason", "care"."review"."decided_at") in (0, 3) and ("care"."review"."result" is null or "care"."review"."taken_by" is not null)),
	CONSTRAINT "review_reason" CHECK (char_length("care"."review"."reason") between 1 and 2000),
	CONSTRAINT "review_again" CHECK (("care"."review"."call_by" is not null) = coalesce("care"."review"."result" = 'again', false))
);
--> statement-breakpoint
CREATE TABLE "care"."service" (
	"org_id" uuid NOT NULL,
	"mosque_id" uuid PRIMARY KEY NOT NULL,
	"phone" text NOT NULL,
	"weekdays" integer[] NOT NULL,
	"opens" text NOT NULL,
	"closes" text NOT NULL,
	"reply_days" integer NOT NULL,
	"accepting" boolean NOT NULL,
	"changed_by" uuid NOT NULL,
	"changed_at" timestamp with time zone NOT NULL,
	CONSTRAINT "service_days" CHECK (cardinality("care"."service"."weekdays") between 1 and 7 and "care"."service"."weekdays" <@ '{1,2,3,4,5,6,7}'::int[]),
	CONSTRAINT "service_hours" CHECK ("care"."service"."opens" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and "care"."service"."closes" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and "care"."service"."opens" < "care"."service"."closes"),
	CONSTRAINT "service_reply" CHECK ("care"."service"."reply_days" between 1 and 5)
);
--> statement-breakpoint
ALTER TABLE "care"."assignment" ADD CONSTRAINT "assignment_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "care"."assignment" ADD CONSTRAINT "assignment_assigned_by_person_id_fk" FOREIGN KEY ("assigned_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "care"."assignment" ADD CONSTRAINT "assignment_of" FOREIGN KEY ("org_id","mosque_id","request_id") REFERENCES "care"."request"("org_id","mosque_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "care"."contact" ADD CONSTRAINT "contact_of" FOREIGN KEY ("org_id","mosque_id","request_id") REFERENCES "care"."request"("org_id","mosque_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "care"."decision" ADD CONSTRAINT "decision_decided_by_person_id_fk" FOREIGN KEY ("decided_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "care"."decision" ADD CONSTRAINT "decision_of" FOREIGN KEY ("org_id","mosque_id","request_id") REFERENCES "care"."request"("org_id","mosque_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "care"."entry" ADD CONSTRAINT "entry_written_by_person_id_fk" FOREIGN KEY ("written_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "care"."entry" ADD CONSTRAINT "entry_of" FOREIGN KEY ("org_id","mosque_id","request_id") REFERENCES "care"."request"("org_id","mosque_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "care"."request" ADD CONSTRAINT "request_site" FOREIGN KEY ("org_id","mosque_id") REFERENCES "registry"."mosque"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "care"."review" ADD CONSTRAINT "review_taken_by_person_id_fk" FOREIGN KEY ("taken_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "care"."review" ADD CONSTRAINT "review_of" FOREIGN KEY ("org_id","mosque_id","request_id") REFERENCES "care"."request"("org_id","mosque_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "care"."review" ADD CONSTRAINT "review_decision" FOREIGN KEY ("org_id","mosque_id","request_id","decision_id") REFERENCES "care"."decision"("org_id","mosque_id","request_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "care"."service" ADD CONSTRAINT "service_changed_by_person_id_fk" FOREIGN KEY ("changed_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "care"."service" ADD CONSTRAINT "service_site" FOREIGN KEY ("org_id","mosque_id") REFERENCES "registry"."mosque"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "assignment_once" ON "care"."assignment" USING btree ("request_id") WHERE "care"."assignment"."ended_at" is null;--> statement-breakpoint
CREATE INDEX "assignment_mine" ON "care"."assignment" USING btree ("person_id");--> statement-breakpoint
CREATE INDEX "entry_list" ON "care"."entry" USING btree ("request_id","id");--> statement-breakpoint
CREATE INDEX "request_queue" ON "care"."request" USING btree ("mosque_id","stage","call_by");--> statement-breakpoint
CREATE INDEX "review_mine" ON "care"."review" USING btree ("taken_by");