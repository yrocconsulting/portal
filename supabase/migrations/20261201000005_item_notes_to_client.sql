-- Notes and links on client-facing checklist items now show on the client report under that item.
-- note_private hides a note that's for the team only.
alter table public.report_items add column note_private boolean not null default false;
