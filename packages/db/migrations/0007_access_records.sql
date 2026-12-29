ALTER TABLE "ops"."delivery" DROP CONSTRAINT "delivery_dedupe";--> statement-breakpoint
ALTER TABLE "registry"."invitation" ADD COLUMN "cancelled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "registry"."invitation" ADD COLUMN "cancelled_by" uuid;--> statement-breakpoint
ALTER TABLE "registry"."mosque" ADD COLUMN "status_note" text;--> statement-breakpoint
ALTER TABLE "registry"."organisation" ADD COLUMN "status_note" text;--> statement-breakpoint
ALTER TABLE "registry"."invitation" ADD CONSTRAINT "invitation_cancelled_by_person_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ops"."delivery" ADD CONSTRAINT "delivery_dedupe" UNIQUE("mosque_id","dedupe_key");--> statement-breakpoint
ALTER TABLE "registry"."invitation" ADD CONSTRAINT "invitation_one_end" CHECK ("registry"."invitation"."accepted_at" is null or "registry"."invitation"."cancelled_at" is null);