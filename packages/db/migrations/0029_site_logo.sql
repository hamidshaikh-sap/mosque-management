CREATE TABLE "pub"."site_logo" (
	"mosque_id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"media_type" text NOT NULL,
	"image" "bytea" NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "site_logo_type" CHECK ("pub"."site_logo"."media_type" in ('image/png', 'image/jpeg', 'image/webp')),
	CONSTRAINT "site_logo_size" CHECK (octet_length("pub"."site_logo"."image") between 1 and 204800),
	CONSTRAINT "site_logo_version" CHECK ("pub"."site_logo"."version" > 0)
);
--> statement-breakpoint
ALTER TABLE "pub"."site_logo" ADD CONSTRAINT "site_logo_mosque_id_site_mosque_id_fk" FOREIGN KEY ("mosque_id") REFERENCES "pub"."site"("mosque_id") ON DELETE cascade ON UPDATE no action;