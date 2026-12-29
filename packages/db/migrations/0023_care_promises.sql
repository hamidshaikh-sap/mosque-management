ALTER TABLE "care"."entry" ADD COLUMN "call_by" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "care"."request" ADD COLUMN "spoke_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "care"."request" ADD COLUMN "told" boolean;--> statement-breakpoint
ALTER TABLE "care"."review" ADD COLUMN "asked_by" uuid;--> statement-breakpoint
ALTER TABLE "care"."review" ADD COLUMN "told" boolean;--> statement-breakpoint
ALTER TABLE "care"."review" ADD CONSTRAINT "review_asked_by_person_id_fk" FOREIGN KEY ("asked_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "care"."entry" ADD CONSTRAINT "entry_again" CHECK ("care"."entry"."call_by" is null or ("care"."entry"."kind" = 'no_answer' and "care"."entry"."call_by" > "care"."entry"."written_at"));--> statement-breakpoint
ALTER TABLE "care"."request" ADD CONSTRAINT "request_told" CHECK ("care"."request"."told" is null or "care"."request"."stage" = 'closed');--> statement-breakpoint
ALTER TABLE "care"."review" ADD CONSTRAINT "review_told" CHECK ("care"."review"."told" is null or "care"."review"."result" = 'stands');