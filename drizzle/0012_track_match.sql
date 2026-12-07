CREATE TABLE "track_match" (
	"track_id" integer PRIMARY KEY NOT NULL,
	"searched_for" text NOT NULL,
	"looked_up_at" timestamp DEFAULT now() NOT NULL,
	"source" text,
	"url" text,
	"release" text,
	"cover_url" text,
	"label" text,
	"release_date" text,
	"genre" text
);
--> statement-breakpoint
ALTER TABLE "track_match" ADD CONSTRAINT "track_match_track_id_track_id_fk" FOREIGN KEY ("track_id") REFERENCES "public"."track"("id") ON DELETE cascade ON UPDATE no action;