CREATE SCHEMA "worship";
--> statement-breakpoint
CREATE TABLE "worship"."day_head" (
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"local_date" date NOT NULL,
	"revision" integer NOT NULL,
	"status" text NOT NULL,
	CONSTRAINT "day_head_mosque_id_local_date_pk" PRIMARY KEY("mosque_id","local_date"),
	CONSTRAINT "day_head_revision" CHECK (("worship"."day_head"."status" = 'empty') = ("worship"."day_head"."revision" = 0))
);
--> statement-breakpoint
CREATE TABLE "worship"."day_revision" (
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"local_date" date NOT NULL,
	"revision" integer NOT NULL,
	"action" text NOT NULL,
	"draft_id" uuid NOT NULL,
	"day" jsonb,
	"source_reference" text,
	"source_expires_at" timestamp with time zone,
	"note" text,
	"author_id" uuid NOT NULL,
	"approver_id" uuid NOT NULL,
	"published_at" timestamp with time zone NOT NULL,
	CONSTRAINT "day_revision_mosque_id_local_date_revision_pk" PRIMARY KEY("mosque_id","local_date","revision"),
	CONSTRAINT "day_revision_draft" UNIQUE("draft_id"),
	CONSTRAINT "day_revision_two_people" CHECK ("worship"."day_revision"."author_id" <> "worship"."day_revision"."approver_id"),
	CONSTRAINT "day_revision_positive" CHECK ("worship"."day_revision"."revision" > 0),
	CONSTRAINT "day_revision_content" CHECK (("worship"."day_revision"."action" = 'publish') = ("worship"."day_revision"."day" is not null))
);
--> statement-breakpoint
CREATE TABLE "worship"."draft" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"local_date" date NOT NULL,
	"action" text NOT NULL,
	"status" text DEFAULT 'submitted' NOT NULL,
	"author_id" uuid NOT NULL,
	"base_revision" integer NOT NULL,
	"day" jsonb,
	"issues" jsonb NOT NULL,
	"source_reference" text,
	"source_expires_at" timestamp with time zone,
	"note" text,
	"rejection" text,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "draft_of_day" UNIQUE("mosque_id","local_date","id"),
	CONSTRAINT "draft_content" CHECK (("worship"."draft"."action" = 'publish' and "worship"."draft"."day" is not null and "worship"."draft"."day"->>'date' = "worship"."draft"."local_date"::text and "worship"."draft"."source_reference" is not null)
      or ("worship"."draft"."action" = 'withdraw' and "worship"."draft"."day" is null and "worship"."draft"."note" is not null)),
	CONSTRAINT "draft_decision" CHECK ("worship"."draft"."status" in ('submitted','superseded') or ("worship"."draft"."decided_by" is not null and "worship"."draft"."decided_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "worship"."slot" (
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"local_date" date NOT NULL,
	"revision" integer NOT NULL,
	"kind" text NOT NULL,
	"seq" integer NOT NULL,
	"adhan_at" timestamp with time zone,
	"khutbah_at" timestamp with time zone,
	"congregation_at" timestamp with time zone,
	"venue" text,
	CONSTRAINT "slot_mosque_id_local_date_revision_kind_seq_pk" PRIMARY KEY("mosque_id","local_date","revision","kind","seq"),
	CONSTRAINT "slot_order" CHECK (("worship"."slot"."adhan_at" is null or "worship"."slot"."congregation_at" is null or "worship"."slot"."adhan_at" <= "worship"."slot"."congregation_at")
      and ("worship"."slot"."khutbah_at" is null or "worship"."slot"."congregation_at" is null
        or case when "worship"."slot"."kind" = 'eid' then "worship"."slot"."congregation_at" <= "worship"."slot"."khutbah_at" else "worship"."slot"."khutbah_at" <= "worship"."slot"."congregation_at" end)),
	CONSTRAINT "slot_friday" CHECK ("worship"."slot"."kind" <> 'jumuah' or extract(isodow from "worship"."slot"."local_date") = 5)
);
--> statement-breakpoint
ALTER TABLE "worship"."day_head" ADD CONSTRAINT "day_head_site" FOREIGN KEY ("org_id","mosque_id") REFERENCES "registry"."mosque"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "worship"."day_revision" ADD CONSTRAINT "day_revision_author_id_person_id_fk" FOREIGN KEY ("author_id") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "worship"."day_revision" ADD CONSTRAINT "day_revision_approver_id_person_id_fk" FOREIGN KEY ("approver_id") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "worship"."day_revision" ADD CONSTRAINT "day_revision_site" FOREIGN KEY ("org_id","mosque_id") REFERENCES "registry"."mosque"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "worship"."day_revision" ADD CONSTRAINT "day_revision_of_draft" FOREIGN KEY ("mosque_id","local_date","draft_id") REFERENCES "worship"."draft"("mosque_id","local_date","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "worship"."draft" ADD CONSTRAINT "draft_author_id_person_id_fk" FOREIGN KEY ("author_id") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "worship"."draft" ADD CONSTRAINT "draft_decided_by_person_id_fk" FOREIGN KEY ("decided_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "worship"."draft" ADD CONSTRAINT "draft_site" FOREIGN KEY ("org_id","mosque_id") REFERENCES "registry"."mosque"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "worship"."slot" ADD CONSTRAINT "slot_revision" FOREIGN KEY ("mosque_id","local_date","revision") REFERENCES "worship"."day_revision"("mosque_id","local_date","revision") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "worship"."slot" ADD CONSTRAINT "slot_site" FOREIGN KEY ("org_id","mosque_id") REFERENCES "registry"."mosque"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "draft_queue" ON "worship"."draft" USING btree ("mosque_id","status","id");