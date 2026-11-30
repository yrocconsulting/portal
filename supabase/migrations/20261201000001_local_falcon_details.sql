-- Local Falcon scan details from the full report (read only, no credits): the rank at every grid point
-- and a summary of the businesses that show up across the grid. Filled by the sync for new scans.
alter table public.lf_scans
  add column center_lat         double precision,
  add column center_lng         double precision,
  add column unique_competitors int,
  add column grid               jsonb,   -- [{ "lat": 32.7, "lng": -97.3, "rank": 3 | null }] (null = not in the top 20)
  add column competitors        jsonb,   -- top 12: [{ place_id, name, top3, found, avg_rank, self }]
  add column details_at         timestamptz;
