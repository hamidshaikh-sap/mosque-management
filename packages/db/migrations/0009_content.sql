CREATE SCHEMA "content";
--> statement-breakpoint
CREATE TABLE "content"."notice" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"urgent" boolean NOT NULL,
	"valid_from" timestamp with time zone NOT NULL,
	"valid_until" timestamp with time zone NOT NULL,
	"owner" text NOT NULL,
	"author_id" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"withdrawn_at" timestamp with time zone,
	"withdrawn_by" uuid,
	CONSTRAINT "notice_scope" UNIQUE("org_id","mosque_id","id"),
	CONSTRAINT "notice_window" CHECK ("content"."notice"."valid_from" < "content"."notice"."valid_until"),
	CONSTRAINT "notice_withdrawal" CHECK (("content"."notice"."withdrawn_at" is null) = ("content"."notice"."withdrawn_by" is null))
);
--> statement-breakpoint
CREATE TABLE "content"."notice_text" (
	"notice_id" uuid NOT NULL,
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"language" text NOT NULL,
	"version" integer NOT NULL,
	"basis" integer,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"author_id" uuid NOT NULL,
	"writers" uuid[] NOT NULL,
	"saved_at" timestamp with time zone NOT NULL,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	CONSTRAINT "notice_text_notice_id_language_pk" PRIMARY KEY("notice_id","language"),
	CONSTRAINT "notice_text_basis" CHECK (("content"."notice_text"."language" = 'en') = ("content"."notice_text"."basis" is null)),
	CONSTRAINT "notice_text_approval" CHECK (("content"."notice_text"."status" = 'approved') = ("content"."notice_text"."approved_by" is not null and "content"."notice_text"."approved_at" is not null)),
	CONSTRAINT "notice_text_writers" CHECK ("content"."notice_text"."author_id" = any("content"."notice_text"."writers")),
	CONSTRAINT "notice_text_two_people" CHECK ("content"."notice_text"."approved_by" is null or "content"."notice_text"."approved_by" <> all("content"."notice_text"."writers"))
);
--> statement-breakpoint
CREATE TABLE "pub"."notice" (
	"notice_id" uuid NOT NULL,
	"language" text NOT NULL,
	"mosque_id" uuid NOT NULL,
	"org_id" uuid NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"urgent" boolean NOT NULL,
	"valid_from" timestamp with time zone NOT NULL,
	"valid_until" timestamp with time zone NOT NULL,
	"published_at" timestamp with time zone NOT NULL,
	CONSTRAINT "notice_notice_id_language_pk" PRIMARY KEY("notice_id","language")
);
--> statement-breakpoint
ALTER TABLE "content"."notice" ADD CONSTRAINT "notice_author_id_person_id_fk" FOREIGN KEY ("author_id") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content"."notice" ADD CONSTRAINT "notice_withdrawn_by_person_id_fk" FOREIGN KEY ("withdrawn_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content"."notice" ADD CONSTRAINT "notice_site" FOREIGN KEY ("org_id","mosque_id") REFERENCES "registry"."mosque"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content"."notice_text" ADD CONSTRAINT "notice_text_author_id_person_id_fk" FOREIGN KEY ("author_id") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content"."notice_text" ADD CONSTRAINT "notice_text_approved_by_person_id_fk" FOREIGN KEY ("approved_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content"."notice_text" ADD CONSTRAINT "notice_text_of" FOREIGN KEY ("org_id","mosque_id","notice_id") REFERENCES "content"."notice"("org_id","mosque_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pub"."notice" ADD CONSTRAINT "notice_mosque_id_site_mosque_id_fk" FOREIGN KEY ("mosque_id") REFERENCES "pub"."site"("mosque_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "notice_list" ON "content"."notice" USING btree ("mosque_id","id");--> statement-breakpoint
CREATE INDEX "pub_notice_current" ON "pub"."notice" USING btree ("mosque_id","valid_until");