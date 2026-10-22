CREATE TYPE "public"."change_type" AS ENUM('copy', 'color', 'layout', 'feature', 'asset');--> statement-breakpoint
CREATE TYPE "public"."subject_kind" AS ENUM('component', 'pattern', 'text', 'color', 'asset');--> statement-breakpoint
CREATE TYPE "public"."turn_status" AS ENUM('capturing', 'summarizing', 'ready', 'failed');--> statement-breakpoint
CREATE TYPE "public"."version_status" AS ENUM('none', 'picked', 'passed', 'removed');--> statement-breakpoint
CREATE TABLE "fonts" (
	"hash" text PRIMARY KEY NOT NULL,
	"blob_url" text NOT NULL,
	"family" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "projects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"dir" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_captured_at" timestamp with time zone,
	CONSTRAINT "projects_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "subjects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"kind" "subject_kind" NOT NULL,
	"parent_id" uuid,
	"last_changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"change_count" integer DEFAULT 0 NOT NULL,
	"pages" text[] DEFAULT '{}'::text[] NOT NULL
);
--> statement-breakpoint
CREATE TABLE "turns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"prompt" text NOT NULL,
	"summary" text,
	"snapshot_sha" text,
	"status" "turn_status" DEFAULT 'capturing' NOT NULL,
	"diff" text,
	"changed_paths" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"capture_note" text,
	"response" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"turn_id" uuid NOT NULL,
	"blob_url" text,
	"dom_snapshot_url" text,
	"text_content" text,
	"code_snippet" text,
	"file_path" text,
	"image_hash" text,
	"width" integer,
	"height" integer,
	"change_type" "change_type",
	"status" "version_status" DEFAULT 'none' NOT NULL,
	"removed_at" timestamp with time zone,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "subjects" ADD CONSTRAINT "subjects_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "turns" ADD CONSTRAINT "turns_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "versions" ADD CONSTRAINT "versions_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "versions" ADD CONSTRAINT "versions_subject_id_subjects_id_fk" FOREIGN KEY ("subject_id") REFERENCES "public"."subjects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "versions" ADD CONSTRAINT "versions_turn_id_turns_id_fk" FOREIGN KEY ("turn_id") REFERENCES "public"."turns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "subjects_project_id_slug_unique" ON "subjects" USING btree ("project_id","slug");--> statement-breakpoint
CREATE INDEX "subjects_kind_idx" ON "subjects" USING btree ("kind");--> statement-breakpoint
CREATE INDEX "subjects_parent_idx" ON "subjects" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX "turns_created_at_idx" ON "turns" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "turns_project_idx" ON "turns" USING btree ("project_id","created_at");--> statement-breakpoint
CREATE INDEX "versions_subject_idx" ON "versions" USING btree ("subject_id","created_at");--> statement-breakpoint
CREATE INDEX "versions_turn_idx" ON "versions" USING btree ("turn_id");--> statement-breakpoint
CREATE INDEX "versions_status_idx" ON "versions" USING btree ("status");--> statement-breakpoint
CREATE INDEX "versions_project_idx" ON "versions" USING btree ("project_id");