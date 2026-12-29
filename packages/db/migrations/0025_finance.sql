CREATE SCHEMA "finance";
--> statement-breakpoint
CREATE TABLE "finance"."campaign" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"fund_id" uuid NOT NULL,
	"title" text NOT NULL,
	"about" text NOT NULL,
	"opens_at" timestamp with time zone NOT NULL,
	"closes_at" timestamp with time zone NOT NULL,
	"least_pence" integer NOT NULL,
	"most_pence" integer NOT NULL,
	"prepared_by" uuid NOT NULL,
	"prepared_at" timestamp with time zone NOT NULL,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"result" text,
	"reason" text,
	"stopped_at" timestamp with time zone,
	"stopped_by" uuid,
	CONSTRAINT "campaign_scope" UNIQUE("org_id","mosque_id","id"),
	CONSTRAINT "campaign_two_people" CHECK ("finance"."campaign"."reviewed_by" <> "finance"."campaign"."prepared_by"),
	CONSTRAINT "campaign_review" CHECK (num_nonnulls("finance"."campaign"."reviewed_by", "finance"."campaign"."reviewed_at", "finance"."campaign"."result") in (0, 3)
      and ("finance"."campaign"."result" = 'refused') is not distinct from (case when "finance"."campaign"."reason" is null then "finance"."campaign"."result" is null and null else true end)),
	CONSTRAINT "campaign_time" CHECK ("finance"."campaign"."closes_at" > "finance"."campaign"."opens_at" and "finance"."campaign"."closes_at" <= "finance"."campaign"."opens_at" + interval '367 days'),
	CONSTRAINT "campaign_limits" CHECK ("finance"."campaign"."least_pence" >= 100 and "finance"."campaign"."most_pence" between "finance"."campaign"."least_pence" and 1000000),
	CONSTRAINT "campaign_stop" CHECK ("finance"."campaign"."stopped_by" is null or "finance"."campaign"."stopped_at" is not null),
	CONSTRAINT "campaign_text" CHECK (char_length("finance"."campaign"."title") between 3 and 80 and char_length("finance"."campaign"."about") between 10 and 1000)
);
--> statement-breakpoint
CREATE TABLE "finance"."claim" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"hmrc_ref" text NOT NULL,
	"prepared_by" uuid NOT NULL,
	"prepared_at" timestamp with time zone NOT NULL,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"result" text,
	"reason" text,
	"sent_on" date,
	"held" boolean DEFAULT false NOT NULL,
	CONSTRAINT "claim_scope" UNIQUE("org_id","mosque_id","id"),
	CONSTRAINT "claim_two_people" CHECK ("finance"."claim"."reviewed_by" <> "finance"."claim"."prepared_by"),
	CONSTRAINT "claim_review" CHECK (num_nonnulls("finance"."claim"."reviewed_by", "finance"."claim"."reviewed_at", "finance"."claim"."result") in (0, 3)
      and ("finance"."claim"."result" = 'refused') is not distinct from (case when "finance"."claim"."reason" is null then "finance"."claim"."result" is null and null else true end))
);
--> statement-breakpoint
CREATE TABLE "finance"."claim_item" (
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"claim_id" uuid NOT NULL,
	"gift_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"pence" integer NOT NULL,
	"released_at" timestamp with time zone,
	CONSTRAINT "claim_item_pk" PRIMARY KEY("claim_id","gift_id"),
	CONSTRAINT "claim_item_kind" CHECK ("finance"."claim_item"."kind" in ('gift','give_back')),
	CONSTRAINT "claim_item_pence" CHECK ("finance"."claim_item"."pence" > 0)
);
--> statement-breakpoint
CREATE TABLE "finance"."declaration" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"title" text,
	"first_name" text NOT NULL,
	"last_name" text NOT NULL,
	"house" text NOT NULL,
	"postcode" text NOT NULL,
	"wording" text NOT NULL,
	"given_at" timestamp with time zone NOT NULL,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" uuid,
	CONSTRAINT "declaration_cancel" CHECK (num_nonnulls("finance"."declaration"."cancelled_at", "finance"."declaration"."cancelled_by") in (0, 2)),
	CONSTRAINT "declaration_text" CHECK (char_length("finance"."declaration"."title") between 1 and 4 and char_length("finance"."declaration"."first_name") between 1 and 35
        and char_length("finance"."declaration"."last_name") between 1 and 35 and char_length("finance"."declaration"."house") between 1 and 40
        and "finance"."declaration"."postcode" ~ '^[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2}$'),
	CONSTRAINT "declaration_plain" CHECK (concat_ws(E'
', "finance"."declaration"."title", "finance"."declaration"."first_name", "finance"."declaration"."last_name", "finance"."declaration"."house") !~ '(^|
)[-=+@	]')
);
--> statement-breakpoint
CREATE TABLE "finance"."deposit" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"pence" bigint NOT NULL,
	"arrives_on" date NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"problem" text,
	"seen_at" timestamp with time zone NOT NULL,
	CONSTRAINT "deposit_scope" UNIQUE("org_id","mosque_id","id"),
	CONSTRAINT "deposit_status" CHECK ("finance"."deposit"."status" in ('open','posted','failed'))
);
--> statement-breakpoint
CREATE TABLE "finance"."deposit_item" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"deposit_id" text NOT NULL,
	"kind" text NOT NULL,
	"pence" bigint NOT NULL,
	"fee_pence" bigint NOT NULL,
	"source" text NOT NULL,
	"journal_id" uuid,
	CONSTRAINT "deposit_item_scope" UNIQUE("org_id","mosque_id","id")
);
--> statement-breakpoint
CREATE TABLE "finance"."entry" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"pence" bigint NOT NULL,
	"payee" text,
	"purpose" text NOT NULL,
	"item_id" text,
	"item_account" text,
	"claim_id" uuid,
	"corrects" uuid,
	"prepared_by" uuid NOT NULL,
	"prepared_at" timestamp with time zone NOT NULL,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"result" text,
	"reason" text,
	"independent" boolean,
	CONSTRAINT "entry_scope" UNIQUE("org_id","mosque_id","id"),
	CONSTRAINT "entry_two_people" CHECK ("finance"."entry"."reviewed_by" <> "finance"."entry"."prepared_by"),
	CONSTRAINT "entry_review" CHECK (num_nonnulls("finance"."entry"."reviewed_by", "finance"."entry"."reviewed_at", "finance"."entry"."result") in (0, 3)
      and ("finance"."entry"."result" = 'refused') is not distinct from (case when "finance"."entry"."reason" is null then "finance"."entry"."result" is null and null else true end)),
	CONSTRAINT "entry_kind" CHECK ("finance"."entry"."kind" in ('payment_out','provider_item','gift_aid','correction')),
	CONSTRAINT "entry_shape" CHECK (case "finance"."entry"."kind"
        when 'payment_out' then "finance"."entry"."payee" is not null and num_nonnulls("finance"."entry"."item_id", "finance"."entry"."item_account", "finance"."entry"."claim_id", "finance"."entry"."corrects") = 0
        when 'provider_item' then num_nulls("finance"."entry"."item_id", "finance"."entry"."item_account") = 0 and num_nonnulls("finance"."entry"."payee", "finance"."entry"."claim_id", "finance"."entry"."corrects") = 0
        when 'gift_aid' then "finance"."entry"."claim_id" is not null and num_nonnulls("finance"."entry"."payee", "finance"."entry"."item_id", "finance"."entry"."item_account", "finance"."entry"."corrects") = 0
        else "finance"."entry"."corrects" is not null and num_nonnulls("finance"."entry"."payee", "finance"."entry"."item_id", "finance"."entry"."item_account", "finance"."entry"."claim_id") = 0 end),
	CONSTRAINT "entry_pence" CHECK ("finance"."entry"."pence" between 1 and 1000000000),
	CONSTRAINT "entry_item_account" CHECK ("finance"."entry"."item_account" in ('donations','fees','refunds','disputes')),
	CONSTRAINT "entry_independent" CHECK (("finance"."entry"."kind" = 'payment_out' and "finance"."entry"."result" is not distinct from 'approved') = coalesce("finance"."entry"."independent", false)),
	CONSTRAINT "entry_text" CHECK (char_length("finance"."entry"."payee") between 2 and 120 and char_length("finance"."entry"."purpose") between 3 and 500)
);
--> statement-breakpoint
CREATE TABLE "finance"."entry_part" (
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"entry_id" uuid NOT NULL,
	"fund_id" uuid NOT NULL,
	"pence" bigint NOT NULL,
	CONSTRAINT "entry_part_pk" PRIMARY KEY("entry_id","fund_id"),
	CONSTRAINT "entry_part_pence" CHECK ("finance"."entry_part"."pence" > 0)
);
--> statement-breakpoint
CREATE TABLE "finance"."event" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"account" text NOT NULL,
	"type" text NOT NULL,
	"facts" jsonb NOT NULL,
	"happened_at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	"state" text DEFAULT 'waiting' NOT NULL,
	"problem" text,
	"handled_at" timestamp with time zone,
	"explanation" text,
	"explained_by" uuid,
	CONSTRAINT "event_state" CHECK ("finance"."event"."state" in ('waiting','done','set_aside','explained')),
	CONSTRAINT "event_explained" CHECK (num_nonnulls("finance"."event"."explanation", "finance"."event"."explained_by") = case when "finance"."event"."state" = 'explained' then 2 else 0 end
        and char_length("finance"."event"."explanation") between 3 and 500)
);
--> statement-breakpoint
CREATE TABLE "finance"."fund" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"rules" text NOT NULL,
	"decided_by" text,
	"decision" text,
	"fees_from" uuid NOT NULL,
	"gift_aid_to" uuid,
	"prepared_by" uuid NOT NULL,
	"prepared_at" timestamp with time zone NOT NULL,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"result" text,
	"reason" text,
	"closed_at" timestamp with time zone,
	CONSTRAINT "fund_scope" UNIQUE("org_id","mosque_id","id"),
	CONSTRAINT "fund_two_people" CHECK ("finance"."fund"."reviewed_by" <> "finance"."fund"."prepared_by"),
	CONSTRAINT "fund_review" CHECK (num_nonnulls("finance"."fund"."reviewed_by", "finance"."fund"."reviewed_at", "finance"."fund"."result") in (0, 3)
      and ("finance"."fund"."result" = 'refused') is not distinct from (case when "finance"."fund"."reason" is null then "finance"."fund"."result" is null and null else true end)),
	CONSTRAINT "fund_kind" CHECK ("finance"."fund"."kind" in ('general','restricted','zakat')),
	CONSTRAINT "fund_decision" CHECK ("finance"."fund"."kind" = 'general' or num_nulls("finance"."fund"."decided_by", "finance"."fund"."decision") = 0),
	CONSTRAINT "fund_text" CHECK (char_length("finance"."fund"."name") between 3 and 80 and char_length("finance"."fund"."rules") between 10 and 600
        and char_length("finance"."fund"."decided_by") between 3 and 120 and char_length("finance"."fund"."decision") between 3 and 300)
);
--> statement-breakpoint
CREATE TABLE "finance"."gift" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"campaign_id" uuid NOT NULL,
	"fund_id" uuid NOT NULL,
	"recipient_id" uuid NOT NULL,
	"reference_hash" text NOT NULL,
	"pence" integer NOT NULL,
	"status" text DEFAULT 'started' NOT NULL,
	"session_ref" text,
	"payment_ref" text,
	"created_at" timestamp with time zone NOT NULL,
	"paid_at" timestamp with time zone,
	"returned_pence" integer DEFAULT 0 NOT NULL,
	"receipt_no" integer,
	CONSTRAINT "gift_scope" UNIQUE("org_id","mosque_id","id"),
	CONSTRAINT "gift_status" CHECK ("finance"."gift"."status" in ('started','paid','expired','failed')),
	CONSTRAINT "gift_hash" CHECK ("finance"."gift"."reference_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "gift_paid" CHECK (num_nonnulls("finance"."gift"."payment_ref", "finance"."gift"."paid_at", "finance"."gift"."receipt_no") = case when "finance"."gift"."status" = 'paid' then 3 else 0 end),
	CONSTRAINT "gift_returned" CHECK ("finance"."gift"."returned_pence" between 0 and case when "finance"."gift"."status" = 'paid' then "finance"."gift"."pence" else 0 end)
);
--> statement-breakpoint
CREATE TABLE "finance"."journal" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"source" text NOT NULL,
	"gift_id" uuid,
	"booked_on" date NOT NULL,
	"posted_at" timestamp with time zone NOT NULL,
	"made_in" text DEFAULT pg_current_xact_id()::text NOT NULL,
	CONSTRAINT "journal_scope" UNIQUE("org_id","mosque_id","id"),
	CONSTRAINT "journal_kind" CHECK ("finance"."journal"."kind" in ('gift','refund','refund_failed','dispute','dispute_won','deposit','deposit_failed','entry')),
	CONSTRAINT "journal_gift_is" CHECK (("finance"."journal"."kind" in ('gift','refund','refund_failed','dispute','dispute_won')) = ("finance"."journal"."gift_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "finance"."line" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"journal_id" uuid NOT NULL,
	"fund_id" uuid NOT NULL,
	"account" text NOT NULL,
	"pence" bigint NOT NULL,
	CONSTRAINT "line_account" CHECK ("finance"."line"."account" in ('provider','bank','donations','fees','refunds','disputes','gift_aid','spending')),
	CONSTRAINT "line_pence" CHECK ("finance"."line"."pence" <> 0)
);
--> statement-breakpoint
CREATE TABLE "finance"."open_item" (
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"statement_id" uuid NOT NULL,
	"journal_id" uuid NOT NULL,
	"explanation" text NOT NULL,
	CONSTRAINT "open_item_pk" PRIMARY KEY("statement_id","journal_id"),
	CONSTRAINT "open_item_text" CHECK (char_length("finance"."open_item"."explanation") between 3 and 300)
);
--> statement-breakpoint
CREATE TABLE "finance"."recipient" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"legal_name" text NOT NULL,
	"register" text NOT NULL,
	"register_number" text NOT NULL,
	"hmrc_ref" text,
	"gift_aid" boolean GENERATED ALWAYS AS (hmrc_ref is not null) STORED,
	"provider_account" text NOT NULL,
	"bank_ending" text NOT NULL,
	"authority" text NOT NULL,
	"prepared_by" uuid NOT NULL,
	"prepared_at" timestamp with time zone NOT NULL,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"result" text,
	"reason" text,
	"ended_at" timestamp with time zone,
	CONSTRAINT "recipient_scope" UNIQUE("org_id","mosque_id","id"),
	CONSTRAINT "recipient_two_people" CHECK ("finance"."recipient"."reviewed_by" <> "finance"."recipient"."prepared_by"),
	CONSTRAINT "recipient_review" CHECK (num_nonnulls("finance"."recipient"."reviewed_by", "finance"."recipient"."reviewed_at", "finance"."recipient"."result") in (0, 3)
      and ("finance"."recipient"."result" = 'refused') is not distinct from (case when "finance"."recipient"."reason" is null then "finance"."recipient"."result" is null and null else true end)),
	CONSTRAINT "recipient_register" CHECK ("finance"."recipient"."register" in ('england_wales','scotland','northern_ireland','hmrc_only')),
	CONSTRAINT "recipient_provider" CHECK ("finance"."recipient"."provider_account" ~ '^acct_[A-Za-z0-9]{8,64}$'),
	CONSTRAINT "recipient_bank" CHECK ("finance"."recipient"."bank_ending" ~ '^[0-9]{4}$'),
	CONSTRAINT "recipient_text" CHECK (char_length("finance"."recipient"."legal_name") between 3 and 120 and char_length("finance"."recipient"."register_number") between 3 and 20
        and char_length("finance"."recipient"."hmrc_ref") between 3 and 20 and char_length("finance"."recipient"."authority") between 3 and 300)
);
--> statement-breakpoint
CREATE TABLE "finance"."statement" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"from_on" date NOT NULL,
	"to_on" date NOT NULL,
	"opening_pence" bigint NOT NULL,
	"closing_pence" bigint NOT NULL,
	"prepared_by" uuid NOT NULL,
	"prepared_at" timestamp with time zone NOT NULL,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"result" text,
	"reason" text,
	"ready_at" timestamp with time zone,
	"note" text,
	"dropped_at" timestamp with time zone,
	CONSTRAINT "statement_scope" UNIQUE("org_id","mosque_id","id"),
	CONSTRAINT "statement_two_people" CHECK ("finance"."statement"."reviewed_by" <> "finance"."statement"."prepared_by"),
	CONSTRAINT "statement_review" CHECK (num_nonnulls("finance"."statement"."reviewed_by", "finance"."statement"."reviewed_at", "finance"."statement"."result") in (0, 3)
      and ("finance"."statement"."result" = 'refused') is not distinct from (case when "finance"."statement"."reason" is null then "finance"."statement"."result" is null and null else true end)),
	CONSTRAINT "statement_state" CHECK (("finance"."statement"."result" is null or ("finance"."statement"."result" = 'approved' and "finance"."statement"."ready_at" is not null and "finance"."statement"."dropped_at" is null)) and char_length("finance"."statement"."note") between 3 and 500),
	CONSTRAINT "statement_days" CHECK ("finance"."statement"."to_on" between "finance"."statement"."from_on" and "finance"."statement"."from_on" + 99)
);
--> statement-breakpoint
CREATE TABLE "finance"."statement_line" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"statement_id" uuid NOT NULL,
	"on_day" date NOT NULL,
	"text" text NOT NULL,
	"pence" bigint NOT NULL,
	"journal_id" uuid,
	"explanation" text,
	CONSTRAINT "statement_line_pence" CHECK ("finance"."statement_line"."pence" <> 0),
	CONSTRAINT "statement_line_one" CHECK (num_nonnulls("finance"."statement_line"."journal_id", "finance"."statement_line"."explanation") <= 1),
	CONSTRAINT "statement_line_text" CHECK (char_length("finance"."statement_line"."text") between 1 and 100 and char_length("finance"."statement_line"."explanation") between 3 and 300)
);
--> statement-breakpoint
ALTER TABLE "finance"."campaign" ADD CONSTRAINT "campaign_prepared_by_person_id_fk" FOREIGN KEY ("prepared_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance"."campaign" ADD CONSTRAINT "campaign_reviewed_by_person_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance"."campaign" ADD CONSTRAINT "campaign_stopped_by_person_id_fk" FOREIGN KEY ("stopped_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance"."campaign" ADD CONSTRAINT "campaign_fund" FOREIGN KEY ("org_id","mosque_id","fund_id") REFERENCES "finance"."fund"("org_id","mosque_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance"."claim" ADD CONSTRAINT "claim_prepared_by_person_id_fk" FOREIGN KEY ("prepared_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance"."claim" ADD CONSTRAINT "claim_reviewed_by_person_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance"."claim" ADD CONSTRAINT "claim_site" FOREIGN KEY ("org_id","mosque_id") REFERENCES "registry"."mosque"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance"."claim_item" ADD CONSTRAINT "claim_item_claim" FOREIGN KEY ("org_id","mosque_id","claim_id") REFERENCES "finance"."claim"("org_id","mosque_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance"."claim_item" ADD CONSTRAINT "claim_item_gift" FOREIGN KEY ("org_id","mosque_id","gift_id") REFERENCES "finance"."gift"("org_id","mosque_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance"."declaration" ADD CONSTRAINT "declaration_cancelled_by_person_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance"."declaration" ADD CONSTRAINT "declaration_gift" FOREIGN KEY ("org_id","mosque_id","id") REFERENCES "finance"."gift"("org_id","mosque_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance"."deposit" ADD CONSTRAINT "deposit_site" FOREIGN KEY ("org_id","mosque_id") REFERENCES "registry"."mosque"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance"."deposit_item" ADD CONSTRAINT "deposit_item_deposit" FOREIGN KEY ("org_id","mosque_id","deposit_id") REFERENCES "finance"."deposit"("org_id","mosque_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance"."deposit_item" ADD CONSTRAINT "deposit_item_journal" FOREIGN KEY ("org_id","mosque_id","journal_id") REFERENCES "finance"."journal"("org_id","mosque_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance"."entry" ADD CONSTRAINT "entry_prepared_by_person_id_fk" FOREIGN KEY ("prepared_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance"."entry" ADD CONSTRAINT "entry_reviewed_by_person_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance"."entry" ADD CONSTRAINT "entry_site" FOREIGN KEY ("org_id","mosque_id") REFERENCES "registry"."mosque"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance"."entry" ADD CONSTRAINT "entry_item" FOREIGN KEY ("org_id","mosque_id","item_id") REFERENCES "finance"."deposit_item"("org_id","mosque_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance"."entry" ADD CONSTRAINT "entry_claim" FOREIGN KEY ("org_id","mosque_id","claim_id") REFERENCES "finance"."claim"("org_id","mosque_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance"."entry" ADD CONSTRAINT "entry_corrects" FOREIGN KEY ("org_id","mosque_id","corrects") REFERENCES "finance"."journal"("org_id","mosque_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance"."entry_part" ADD CONSTRAINT "entry_part_entry" FOREIGN KEY ("org_id","mosque_id","entry_id") REFERENCES "finance"."entry"("org_id","mosque_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance"."entry_part" ADD CONSTRAINT "entry_part_fund" FOREIGN KEY ("org_id","mosque_id","fund_id") REFERENCES "finance"."fund"("org_id","mosque_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance"."event" ADD CONSTRAINT "event_explained_by_person_id_fk" FOREIGN KEY ("explained_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance"."event" ADD CONSTRAINT "event_site" FOREIGN KEY ("org_id","mosque_id") REFERENCES "registry"."mosque"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance"."fund" ADD CONSTRAINT "fund_prepared_by_person_id_fk" FOREIGN KEY ("prepared_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance"."fund" ADD CONSTRAINT "fund_reviewed_by_person_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance"."fund" ADD CONSTRAINT "fund_site" FOREIGN KEY ("org_id","mosque_id") REFERENCES "registry"."mosque"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance"."fund" ADD CONSTRAINT "fund_fees" FOREIGN KEY ("org_id","mosque_id","fees_from") REFERENCES "finance"."fund"("org_id","mosque_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance"."fund" ADD CONSTRAINT "fund_gift_aid" FOREIGN KEY ("org_id","mosque_id","gift_aid_to") REFERENCES "finance"."fund"("org_id","mosque_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance"."gift" ADD CONSTRAINT "gift_campaign" FOREIGN KEY ("org_id","mosque_id","campaign_id") REFERENCES "finance"."campaign"("org_id","mosque_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance"."gift" ADD CONSTRAINT "gift_fund" FOREIGN KEY ("org_id","mosque_id","fund_id") REFERENCES "finance"."fund"("org_id","mosque_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance"."gift" ADD CONSTRAINT "gift_recipient" FOREIGN KEY ("org_id","mosque_id","recipient_id") REFERENCES "finance"."recipient"("org_id","mosque_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance"."journal" ADD CONSTRAINT "journal_site" FOREIGN KEY ("org_id","mosque_id") REFERENCES "registry"."mosque"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance"."journal" ADD CONSTRAINT "journal_gift" FOREIGN KEY ("org_id","mosque_id","gift_id") REFERENCES "finance"."gift"("org_id","mosque_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance"."line" ADD CONSTRAINT "line_journal" FOREIGN KEY ("org_id","mosque_id","journal_id") REFERENCES "finance"."journal"("org_id","mosque_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance"."line" ADD CONSTRAINT "line_fund" FOREIGN KEY ("org_id","mosque_id","fund_id") REFERENCES "finance"."fund"("org_id","mosque_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance"."open_item" ADD CONSTRAINT "open_item_statement" FOREIGN KEY ("org_id","mosque_id","statement_id") REFERENCES "finance"."statement"("org_id","mosque_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance"."open_item" ADD CONSTRAINT "open_item_journal" FOREIGN KEY ("org_id","mosque_id","journal_id") REFERENCES "finance"."journal"("org_id","mosque_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance"."recipient" ADD CONSTRAINT "recipient_prepared_by_person_id_fk" FOREIGN KEY ("prepared_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance"."recipient" ADD CONSTRAINT "recipient_reviewed_by_person_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance"."recipient" ADD CONSTRAINT "recipient_site" FOREIGN KEY ("org_id","mosque_id") REFERENCES "registry"."mosque"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance"."statement" ADD CONSTRAINT "statement_prepared_by_person_id_fk" FOREIGN KEY ("prepared_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance"."statement" ADD CONSTRAINT "statement_reviewed_by_person_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance"."statement" ADD CONSTRAINT "statement_site" FOREIGN KEY ("org_id","mosque_id") REFERENCES "registry"."mosque"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance"."statement_line" ADD CONSTRAINT "statement_line_statement" FOREIGN KEY ("org_id","mosque_id","statement_id") REFERENCES "finance"."statement"("org_id","mosque_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance"."statement_line" ADD CONSTRAINT "statement_line_journal" FOREIGN KEY ("org_id","mosque_id","journal_id") REFERENCES "finance"."journal"("org_id","mosque_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "claim_waiting" ON "finance"."claim" USING btree ("mosque_id") WHERE "finance"."claim"."result" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "claim_item_once" ON "finance"."claim_item" USING btree ("gift_id") WHERE "finance"."claim_item"."kind" = 'gift' and "finance"."claim_item"."released_at" is null;--> statement-breakpoint
CREATE INDEX "claim_item_gift_is" ON "finance"."claim_item" USING btree ("gift_id");--> statement-breakpoint
CREATE INDEX "deposit_open" ON "finance"."deposit" USING btree ("mosque_id") WHERE "finance"."deposit"."status" = 'open';--> statement-breakpoint
CREATE UNIQUE INDEX "deposit_item_once" ON "finance"."deposit_item" USING btree ("journal_id");--> statement-breakpoint
CREATE INDEX "deposit_item_of" ON "finance"."deposit_item" USING btree ("deposit_id");--> statement-breakpoint
CREATE INDEX "entry_prepared" ON "finance"."entry" USING btree ("mosque_id","prepared_at");--> statement-breakpoint
CREATE INDEX "event_waiting" ON "finance"."event" USING btree ("mosque_id","received_at") WHERE "finance"."event"."state" = 'waiting';--> statement-breakpoint
CREATE INDEX "event_problem" ON "finance"."event" USING btree ("mosque_id") WHERE "finance"."event"."state" = 'set_aside';--> statement-breakpoint
CREATE UNIQUE INDEX "gift_reference" ON "finance"."gift" USING btree ("reference_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "gift_session" ON "finance"."gift" USING btree ("session_ref");--> statement-breakpoint
CREATE UNIQUE INDEX "gift_payment" ON "finance"."gift" USING btree ("payment_ref");--> statement-breakpoint
CREATE UNIQUE INDEX "gift_receipt" ON "finance"."gift" USING btree ("mosque_id","receipt_no");--> statement-breakpoint
CREATE INDEX "gift_started" ON "finance"."gift" USING btree ("mosque_id","created_at") WHERE "finance"."gift"."status" = 'started';--> statement-breakpoint
CREATE UNIQUE INDEX "journal_source" ON "finance"."journal" USING btree ("mosque_id","source");--> statement-breakpoint
CREATE INDEX "journal_booked" ON "finance"."journal" USING btree ("mosque_id","booked_on");--> statement-breakpoint
CREATE UNIQUE INDEX "line_once" ON "finance"."line" USING btree ("journal_id","fund_id","account");--> statement-breakpoint
CREATE INDEX "line_balance" ON "finance"."line" USING btree ("mosque_id","fund_id","account");--> statement-breakpoint
CREATE UNIQUE INDEX "recipient_current" ON "finance"."recipient" USING btree ("mosque_id") WHERE "finance"."recipient"."result" = 'approved' and "finance"."recipient"."ended_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "recipient_waiting" ON "finance"."recipient" USING btree ("mosque_id") WHERE "finance"."recipient"."result" is null;--> statement-breakpoint
CREATE INDEX "recipient_account" ON "finance"."recipient" USING btree ("provider_account");--> statement-breakpoint
CREATE UNIQUE INDEX "statement_open" ON "finance"."statement" USING btree ("mosque_id") WHERE "finance"."statement"."result" is null and "finance"."statement"."dropped_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "statement_from" ON "finance"."statement" USING btree ("mosque_id","from_on") WHERE "finance"."statement"."result" = 'approved';--> statement-breakpoint
CREATE UNIQUE INDEX "statement_line_once" ON "finance"."statement_line" USING btree ("journal_id");--> statement-breakpoint
CREATE INDEX "statement_line_of" ON "finance"."statement_line" USING btree ("statement_id");