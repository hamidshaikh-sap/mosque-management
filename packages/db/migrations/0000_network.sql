CREATE SCHEMA "ops";
--> statement-breakpoint
CREATE SCHEMA "pub";
--> statement-breakpoint
CREATE SCHEMA "identity";
--> statement-breakpoint
CREATE SCHEMA "registry";
--> statement-breakpoint
CREATE TABLE "ops"."audit" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid,
	"mosque_id" uuid,
	"actor_id" uuid,
	"action" text NOT NULL,
	"subject" text NOT NULL,
	"detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"request_id" text,
	"at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ops"."delivery" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"dedupe_key" text NOT NULL,
	"channel" text NOT NULL,
	"topic" text NOT NULL,
	"person_id" uuid,
	"status" text NOT NULL,
	"reason" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "delivery_dedupe" UNIQUE("dedupe_key")
);
--> statement-breakpoint
CREATE TABLE "ops"."idempotency_key" (
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"key" text NOT NULL,
	"route" text NOT NULL,
	"request_hash" text NOT NULL,
	"status" integer,
	"response" jsonb,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "idempotency_key_mosque_id_actor_id_key_pk" PRIMARY KEY("mosque_id","actor_id","key")
);
--> statement-breakpoint
CREATE TABLE "ops"."outbox" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"topic" text NOT NULL,
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"dispatched_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "pub"."day" (
	"mosque_id" uuid NOT NULL,
	"org_id" uuid NOT NULL,
	"local_date" date NOT NULL,
	"revision" integer NOT NULL,
	"day" jsonb,
	"source_expires_at" timestamp with time zone,
	"published_at" timestamp with time zone NOT NULL,
	CONSTRAINT "day_mosque_id_local_date_pk" PRIMARY KEY("mosque_id","local_date")
);
--> statement-breakpoint
CREATE TABLE "pub"."site" (
	"mosque_id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"operator_name" text NOT NULL,
	"locality" text NOT NULL,
	"outward" text NOT NULL,
	"address" text NOT NULL,
	"phone" text NOT NULL,
	"zone" text NOT NULL,
	"languages" text[] NOT NULL,
	"facilities" jsonb NOT NULL,
	"visit" jsonb NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "pub_site_slug" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "registry"."invitation" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"level" text NOT NULL,
	"org_id" uuid,
	"mosque_id" uuid,
	"role" text NOT NULL,
	"email" text NOT NULL,
	"reason" text NOT NULL,
	"token_hash" text NOT NULL,
	"grant_expires_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"accepted_at" timestamp with time zone,
	"accepted_by" uuid,
	CONSTRAINT "invitation_token" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "identity"."login_attempt" (
	"id_hash" text PRIMARY KEY NOT NULL,
	"state" text NOT NULL,
	"nonce" text NOT NULL,
	"verifier" text NOT NULL,
	"host" text NOT NULL,
	"return_to" text NOT NULL,
	"invitation_hash" text,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "registry"."module_state" (
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"module" text NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"approved_by_name" text,
	"approved_by_role" text,
	"evidence" text,
	"review_due" timestamp with time zone,
	"changed_by" uuid,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "module_state_mosque_id_module_pk" PRIMARY KEY("mosque_id","module"),
	CONSTRAINT "module_state_evidence" CHECK (not "registry"."module_state"."enabled" or ("registry"."module_state"."approved_by_name" is not null and "registry"."module_state"."approved_by_role" is not null and "registry"."module_state"."evidence" is not null and "registry"."module_state"."review_due" is not null))
);
--> statement-breakpoint
CREATE TABLE "registry"."mosque" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"locality" text NOT NULL,
	"outward" text NOT NULL,
	"address" text NOT NULL,
	"phone" text NOT NULL,
	"zone" text DEFAULT 'Europe/London' NOT NULL,
	"languages" text[] DEFAULT '{en}' NOT NULL,
	"facilities" jsonb NOT NULL,
	"visit" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mosque_slug" UNIQUE("slug"),
	CONSTRAINT "mosque_org_id" UNIQUE("org_id","id"),
	CONSTRAINT "mosque_slug_format" CHECK ("registry"."mosque"."slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
	CONSTRAINT "mosque_uk_zone" CHECK ("registry"."mosque"."zone" = 'Europe/London')
);
--> statement-breakpoint
CREATE TABLE "registry"."organisation" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"name" text NOT NULL,
	"legal_name" text NOT NULL,
	"nation" text NOT NULL,
	"register_number" text,
	"privacy_contact" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"verified_by" uuid,
	"verified_at" timestamp with time zone,
	"verification_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organisation_verified_has_evidence" CHECK ("registry"."organisation"."status" <> 'verified' or ("registry"."organisation"."verified_by" is not null and "registry"."organisation"."verified_at" is not null and "registry"."organisation"."verification_note" is not null))
);
--> statement-breakpoint
CREATE TABLE "identity"."person" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"issuer" text NOT NULL,
	"subject" text NOT NULL,
	"display_name" text NOT NULL,
	"email" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"disabled_at" timestamp with time zone,
	CONSTRAINT "person_issuer_subject" UNIQUE("issuer","subject")
);
--> statement-breakpoint
CREATE TABLE "registry"."role_grant" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"person_id" uuid NOT NULL,
	"level" text NOT NULL,
	"org_id" uuid,
	"mosque_id" uuid,
	"role" text NOT NULL,
	"reason" text NOT NULL,
	"granted_by" uuid,
	"granted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoked_by" uuid,
	CONSTRAINT "role_grant_level" CHECK (("registry"."role_grant"."level" = 'network' and "registry"."role_grant"."org_id" is null and "registry"."role_grant"."mosque_id" is null)
      or ("registry"."role_grant"."level" = 'operator' and "registry"."role_grant"."org_id" is not null and "registry"."role_grant"."mosque_id" is null)
      or ("registry"."role_grant"."level" = 'mosque' and "registry"."role_grant"."org_id" is not null and "registry"."role_grant"."mosque_id" is not null)),
	CONSTRAINT "role_grant_not_self" CHECK ("registry"."role_grant"."granted_by" is null or "registry"."role_grant"."granted_by" <> "registry"."role_grant"."person_id")
);
--> statement-breakpoint
CREATE TABLE "identity"."session" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"person_id" uuid NOT NULL,
	"host" text NOT NULL,
	"mfa" boolean NOT NULL,
	"authenticated_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"idle_expires_at" timestamp with time zone NOT NULL,
	"absolute_expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"id_token" text
);
--> statement-breakpoint
ALTER TABLE "ops"."delivery" ADD CONSTRAINT "delivery_site" FOREIGN KEY ("org_id","mosque_id") REFERENCES "registry"."mosque"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ops"."idempotency_key" ADD CONSTRAINT "idempotency_site" FOREIGN KEY ("org_id","mosque_id") REFERENCES "registry"."mosque"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ops"."outbox" ADD CONSTRAINT "outbox_site" FOREIGN KEY ("org_id","mosque_id") REFERENCES "registry"."mosque"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pub"."day" ADD CONSTRAINT "day_mosque_id_site_mosque_id_fk" FOREIGN KEY ("mosque_id") REFERENCES "pub"."site"("mosque_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "registry"."invitation" ADD CONSTRAINT "invitation_org_id_organisation_id_fk" FOREIGN KEY ("org_id") REFERENCES "registry"."organisation"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "registry"."invitation" ADD CONSTRAINT "invitation_created_by_person_id_fk" FOREIGN KEY ("created_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "registry"."invitation" ADD CONSTRAINT "invitation_accepted_by_person_id_fk" FOREIGN KEY ("accepted_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "registry"."invitation" ADD CONSTRAINT "invitation_site" FOREIGN KEY ("org_id","mosque_id") REFERENCES "registry"."mosque"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "registry"."module_state" ADD CONSTRAINT "module_state_changed_by_person_id_fk" FOREIGN KEY ("changed_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "registry"."module_state" ADD CONSTRAINT "module_state_site" FOREIGN KEY ("org_id","mosque_id") REFERENCES "registry"."mosque"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "registry"."mosque" ADD CONSTRAINT "mosque_org_id_organisation_id_fk" FOREIGN KEY ("org_id") REFERENCES "registry"."organisation"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "registry"."organisation" ADD CONSTRAINT "organisation_verified_by_person_id_fk" FOREIGN KEY ("verified_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "registry"."role_grant" ADD CONSTRAINT "role_grant_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "registry"."role_grant" ADD CONSTRAINT "role_grant_org_id_organisation_id_fk" FOREIGN KEY ("org_id") REFERENCES "registry"."organisation"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "registry"."role_grant" ADD CONSTRAINT "role_grant_granted_by_person_id_fk" FOREIGN KEY ("granted_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "registry"."role_grant" ADD CONSTRAINT "role_grant_revoked_by_person_id_fk" FOREIGN KEY ("revoked_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "registry"."role_grant" ADD CONSTRAINT "role_grant_site" FOREIGN KEY ("org_id","mosque_id") REFERENCES "registry"."mosque"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity"."session" ADD CONSTRAINT "session_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "identity"."person"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_site_time" ON "ops"."audit" USING btree ("mosque_id","at");--> statement-breakpoint
CREATE INDEX "outbox_waiting" ON "ops"."outbox" USING btree ("mosque_id","id") WHERE "ops"."outbox"."dispatched_at" is null;--> statement-breakpoint
CREATE INDEX "role_grant_person" ON "registry"."role_grant" USING btree ("person_id","mosque_id");--> statement-breakpoint
CREATE UNIQUE INDEX "role_grant_one_active" ON "registry"."role_grant" USING btree ("person_id","role",coalesce("org_id", '00000000-0000-0000-0000-000000000000'),coalesce("mosque_id", '00000000-0000-0000-0000-000000000000')) WHERE "registry"."role_grant"."revoked_at" is null;--> statement-breakpoint
CREATE INDEX "session_person" ON "identity"."session" USING btree ("person_id");