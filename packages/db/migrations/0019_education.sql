CREATE SCHEMA "education";
--> statement-breakpoint
CREATE TABLE "education"."attendance" (
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"lesson_id" uuid NOT NULL,
	"child_id" uuid NOT NULL,
	"mark" text NOT NULL,
	"marked_by" uuid NOT NULL,
	"marked_at" timestamp with time zone NOT NULL,
	CONSTRAINT "attendance_once" PRIMARY KEY("lesson_id","child_id")
);
--> statement-breakpoint
CREATE TABLE "education"."child" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"name" text NOT NULL,
	"pickup" text NOT NULL,
	"added_by" uuid NOT NULL,
	"added_at" timestamp with time zone NOT NULL,
	"left_at" timestamp with time zone,
	CONSTRAINT "child_scope" UNIQUE("org_id","mosque_id","id")
);
--> statement-breakpoint
CREATE TABLE "education"."course" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"name" text NOT NULL,
	"place" text NOT NULL,
	"first_date" date NOT NULL,
	"last_date" date NOT NULL,
	"weekdays" integer[] NOT NULL,
	"clock" text NOT NULL,
	"minutes" integer NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "course_scope" UNIQUE("org_id","mosque_id","id"),
	CONSTRAINT "course_dates" CHECK ("education"."course"."first_date" <= "education"."course"."last_date")
);
--> statement-breakpoint
CREATE TABLE "education"."enrolment" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"child_id" uuid NOT NULL,
	"joined_at" timestamp with time zone NOT NULL,
	"added_by" uuid NOT NULL,
	"ended_at" timestamp with time zone,
	"ended_by" uuid,
	CONSTRAINT "enrolment_ended" CHECK (("education"."enrolment"."ended_at" is null) = ("education"."enrolment"."ended_by" is null))
);
--> statement-breakpoint
CREATE TABLE "education"."guardian_link" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"child_id" uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"relation" text NOT NULL,
	"proof" text NOT NULL,
	"phone" text,
	"verified_by" uuid NOT NULL,
	"verified_at" timestamp with time zone NOT NULL,
	"until" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"ended_by" uuid,
	CONSTRAINT "guardian_link_other_person" CHECK ("education"."guardian_link"."verified_by" <> "education"."guardian_link"."person_id"),
	CONSTRAINT "guardian_link_ends" CHECK ("education"."guardian_link"."until" > "education"."guardian_link"."verified_at"),
	CONSTRAINT "guardian_link_length" CHECK ("education"."guardian_link"."until" <= "education"."guardian_link"."verified_at" + interval '366 days'),
	CONSTRAINT "guardian_link_ended" CHECK (("education"."guardian_link"."ended_at" is null) = ("education"."guardian_link"."ended_by" is null))
);
--> statement-breakpoint
CREATE TABLE "education"."introduction" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"code" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "introduction_person" UNIQUE("mosque_id","person_id"),
	CONSTRAINT "introduction_code" UNIQUE("mosque_id","code")
);
--> statement-breakpoint
CREATE TABLE "education"."lesson" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"local_date" date NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" uuid,
	CONSTRAINT "lesson_scope" UNIQUE("org_id","mosque_id","course_id","id"),
	CONSTRAINT "lesson_once" UNIQUE("course_id","local_date"),
	CONSTRAINT "lesson_window" CHECK ("education"."lesson"."starts_at" < "education"."lesson"."ends_at"),
	CONSTRAINT "lesson_cancelled" CHECK (("education"."lesson"."cancelled_at" is null) = ("education"."lesson"."cancelled_by" is null))
);
--> statement-breakpoint
CREATE TABLE "education"."note" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"child_id" uuid NOT NULL,
	"audience" text NOT NULL,
	"body" text NOT NULL,
	"written_by" uuid NOT NULL,
	"written_at" timestamp with time zone NOT NULL,
	"withdrawn_at" timestamp with time zone,
	"withdrawn_by" uuid,
	CONSTRAINT "note_length" CHECK (char_length("education"."note"."body") between 1 and 2000),
	CONSTRAINT "note_withdrawn" CHECK (("education"."note"."withdrawn_at" is null) = ("education"."note"."withdrawn_by" is null))
);
--> statement-breakpoint
CREATE TABLE "education"."teaching" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"mosque_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"until" timestamp with time zone NOT NULL,
	"assigned_by" uuid NOT NULL,
	"assigned_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"ended_by" uuid,
	CONSTRAINT "teaching_ends" CHECK ("education"."teaching"."until" > "education"."teaching"."assigned_at"),
	CONSTRAINT "teaching_length" CHECK ("education"."teaching"."until" <= "education"."teaching"."assigned_at" + interval '366 days'),
	CONSTRAINT "teaching_ended" CHECK (("education"."teaching"."ended_at" is null) = ("education"."teaching"."ended_by" is null))
);
--> statement-breakpoint
ALTER TABLE "education"."attendance" ADD CONSTRAINT "attendance_marked_by_person_id_fk" FOREIGN KEY ("marked_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "education"."attendance" ADD CONSTRAINT "attendance_at" FOREIGN KEY ("org_id","mosque_id","course_id","lesson_id") REFERENCES "education"."lesson"("org_id","mosque_id","course_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "education"."attendance" ADD CONSTRAINT "attendance_of" FOREIGN KEY ("org_id","mosque_id","child_id") REFERENCES "education"."child"("org_id","mosque_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "education"."child" ADD CONSTRAINT "child_added_by_person_id_fk" FOREIGN KEY ("added_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "education"."child" ADD CONSTRAINT "child_site" FOREIGN KEY ("org_id","mosque_id") REFERENCES "registry"."mosque"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "education"."course" ADD CONSTRAINT "course_created_by_person_id_fk" FOREIGN KEY ("created_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "education"."course" ADD CONSTRAINT "course_site" FOREIGN KEY ("org_id","mosque_id") REFERENCES "registry"."mosque"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "education"."enrolment" ADD CONSTRAINT "enrolment_added_by_person_id_fk" FOREIGN KEY ("added_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "education"."enrolment" ADD CONSTRAINT "enrolment_ended_by_person_id_fk" FOREIGN KEY ("ended_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "education"."enrolment" ADD CONSTRAINT "enrolment_in" FOREIGN KEY ("org_id","mosque_id","course_id") REFERENCES "education"."course"("org_id","mosque_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "education"."enrolment" ADD CONSTRAINT "enrolment_of" FOREIGN KEY ("org_id","mosque_id","child_id") REFERENCES "education"."child"("org_id","mosque_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "education"."guardian_link" ADD CONSTRAINT "guardian_link_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "education"."guardian_link" ADD CONSTRAINT "guardian_link_verified_by_person_id_fk" FOREIGN KEY ("verified_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "education"."guardian_link" ADD CONSTRAINT "guardian_link_ended_by_person_id_fk" FOREIGN KEY ("ended_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "education"."guardian_link" ADD CONSTRAINT "guardian_link_of" FOREIGN KEY ("org_id","mosque_id","child_id") REFERENCES "education"."child"("org_id","mosque_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "education"."introduction" ADD CONSTRAINT "introduction_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "education"."introduction" ADD CONSTRAINT "introduction_site" FOREIGN KEY ("org_id","mosque_id") REFERENCES "registry"."mosque"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "education"."lesson" ADD CONSTRAINT "lesson_cancelled_by_person_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "education"."lesson" ADD CONSTRAINT "lesson_of" FOREIGN KEY ("org_id","mosque_id","course_id") REFERENCES "education"."course"("org_id","mosque_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "education"."note" ADD CONSTRAINT "note_written_by_person_id_fk" FOREIGN KEY ("written_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "education"."note" ADD CONSTRAINT "note_withdrawn_by_person_id_fk" FOREIGN KEY ("withdrawn_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "education"."note" ADD CONSTRAINT "note_in" FOREIGN KEY ("org_id","mosque_id","course_id") REFERENCES "education"."course"("org_id","mosque_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "education"."note" ADD CONSTRAINT "note_of" FOREIGN KEY ("org_id","mosque_id","child_id") REFERENCES "education"."child"("org_id","mosque_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "education"."teaching" ADD CONSTRAINT "teaching_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "education"."teaching" ADD CONSTRAINT "teaching_assigned_by_person_id_fk" FOREIGN KEY ("assigned_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "education"."teaching" ADD CONSTRAINT "teaching_ended_by_person_id_fk" FOREIGN KEY ("ended_by") REFERENCES "identity"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "education"."teaching" ADD CONSTRAINT "teaching_of" FOREIGN KEY ("org_id","mosque_id","course_id") REFERENCES "education"."course"("org_id","mosque_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "attendance_child" ON "education"."attendance" USING btree ("child_id","lesson_id");--> statement-breakpoint
CREATE INDEX "child_left" ON "education"."child" USING btree ("left_at");--> statement-breakpoint
CREATE INDEX "course_list" ON "education"."course" USING btree ("mosque_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "enrolment_once" ON "education"."enrolment" USING btree ("course_id","child_id") WHERE "education"."enrolment"."ended_at" is null;--> statement-breakpoint
CREATE INDEX "enrolment_child" ON "education"."enrolment" USING btree ("child_id");--> statement-breakpoint
CREATE UNIQUE INDEX "guardian_link_once" ON "education"."guardian_link" USING btree ("child_id","person_id") WHERE "education"."guardian_link"."ended_at" is null;--> statement-breakpoint
CREATE INDEX "guardian_link_mine" ON "education"."guardian_link" USING btree ("person_id");--> statement-breakpoint
CREATE INDEX "introduction_expiry" ON "education"."introduction" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "note_list" ON "education"."note" USING btree ("child_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "teaching_once" ON "education"."teaching" USING btree ("course_id","person_id") WHERE "education"."teaching"."ended_at" is null;--> statement-breakpoint
CREATE INDEX "teaching_mine" ON "education"."teaching" USING btree ("person_id");