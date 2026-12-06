ALTER TABLE "track" ADD COLUMN "tag_bpm" real;--> statement-breakpoint
ALTER TABLE "track" ADD COLUMN "tag_key" text;--> statement-breakpoint
ALTER TABLE "track_waveform" ADD COLUMN "bpm" real;