-- Local Falcon locations an admin removed from the list (used for other things). The sync keeps them
-- hidden, stops storing their scans and never matches them to a client.
alter table public.lf_locations add column hidden boolean not null default false;
