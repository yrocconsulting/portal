-- Local Falcon: map rank grid scans (heat maps) for client Google Business Profiles. Read only: the
-- portal never runs scans (that would spend credits). API key in the LOCALFALCON_API_KEY env var.
-- Synced daily by the cron and on demand by admins. Locations match clients by website domain or the
-- linked Business Profile, or an admin picks the client.

create table public.lf_locations (
  place_id        text primary key,
  name            text not null,
  address         text,
  website         text,
  domain          text,
  gbp_location    text,                         -- "locations/123" when Local Falcon has the GBP linked
  client_id       uuid references public.clients (id) on delete set null,
  matched_by      text check (matched_by in ('domain', 'gbp', 'admin')),
  last_synced_at  timestamptz,
  created_at      timestamptz not null default now()
);
create index lf_locations_client_idx on public.lf_locations (client_id);

create table public.lf_scans (
  report_key    text primary key,
  place_id      text not null,
  keyword       text not null,
  scanned_at    timestamptz not null,
  platform      text not null default 'google',
  scan_type     text,                           -- manual, campaign, ...
  grid_size     int,
  radius        numeric,
  measurement   text,
  points        int,
  found_in      int,
  arp           numeric,                        -- average rank where found in the top 20
  atrp          numeric,                        -- average rank across the whole grid (not found = 21)
  solv          numeric,                        -- share of local voice, percent
  image         text,
  heatmap       text,
  public_url    text,
  created_at    timestamptz not null default now()
);
create index lf_scans_place_idx on public.lf_scans (place_id, keyword, scanned_at desc);

alter table public.lf_locations enable row level security;
alter table public.lf_scans enable row level security;
create policy lf_locations_read on public.lf_locations for select to authenticated using (public.is_staff());
create policy lf_locations_admin on public.lf_locations for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy lf_scans_read on public.lf_scans for select to authenticated using (public.is_staff());

-- Monthly reports: show the map rankings section (auto = only when share of local voice went up).
alter table public.monthly_reports
  add column lf_display text not null default 'auto' check (lf_display in ('auto', 'show', 'hide'));
