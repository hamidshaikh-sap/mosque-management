CREATE TABLE "ops"."erased" (
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"record" text NOT NULL,
	"reason" text NOT NULL,
	"erased_by" uuid,
	"erased_at" timestamp with time zone NOT NULL,
	CONSTRAINT "erased_mosque_id_record_pk" PRIMARY KEY("mosque_id","record")
);
--> statement-breakpoint
ALTER TABLE "ops"."erased" ADD CONSTRAINT "erased_site" FOREIGN KEY ("org_id","mosque_id") REFERENCES "registry"."mosque"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
select app.protect_site('ops.erased');
--> statement-breakpoint
select app.append_only('ops.erased');
--> statement-breakpoint
grant select, insert on ops.erased to mosque_api, mosque_worker;
