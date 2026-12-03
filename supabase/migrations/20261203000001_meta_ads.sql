-- Facebook / Instagram ads (Meta Marketing API), read only. One connection: a Business Manager system user
-- token pasted by an admin, stored encrypted with CREDENTIALS_KEY in app_settings 'meta_ads' and refreshed by
-- the daily cron when it can (60-day tokens). Synced daily: daily account totals, monthly reach and monthly
-- campaign totals. Ad accounts are matched to clients by name or picked by an admin.

create table public.meta_accounts (
  id              text primary key,            -- "act_123"
  name            text not null,
  currency        text,
  status          int,                         -- 1 active, 2 disabled, ...
  business_name   text,
  client_id       uuid references public.clients (id) on delete set null,
  matched_by      text check (matched_by in ('name', 'admin')),
  hidden          boolean not null default false,
  last_synced_at  timestamptz,
  last_error      text,
  created_at      timestamptz not null default now()
);
create index meta_accounts_client_idx on public.meta_accounts (client_id);

create table public.meta_daily (
  account         text not null references public.meta_accounts (id) on delete cascade,
  date            date not null,
  spend           numeric not null default 0,
  impressions     bigint not null default 0,
  clicks          int not null default 0,       -- all clicks
  link_clicks     int not null default 0,
  leads           int not null default 0,       -- action "lead" (all leads, grouped)
  messages        int not null default 0,       -- messaging conversations started
  purchases       int not null default 0,       -- omni_purchase
  purchase_value  numeric not null default 0,
  calls           int not null default 0,       -- calls placed
  primary key (account, date)
);

-- Reach can't be added up across days, so it's stored per month.
create table public.meta_months (
  account      text not null references public.meta_accounts (id) on delete cascade,
  month        date not null check (extract(day from month) = 1),
  reach        bigint not null default 0,
  frequency    numeric,
  primary key (account, month)
);

create table public.meta_campaign_months (
  account        text not null references public.meta_accounts (id) on delete cascade,
  month          date not null check (extract(day from month) = 1),
  campaign_id    text not null,
  campaign_name  text not null,
  spend          numeric not null default 0,
  impressions    bigint not null default 0,
  link_clicks    int not null default 0,
  leads          int not null default 0,
  messages       int not null default 0,
  purchases      int not null default 0,
  calls          int not null default 0,
  primary key (account, month, campaign_id)
);

alter table public.meta_accounts enable row level security;
alter table public.meta_daily enable row level security;
alter table public.meta_months enable row level security;
alter table public.meta_campaign_months enable row level security;
create policy meta_accounts_read on public.meta_accounts for select to authenticated using (public.is_staff());
create policy meta_accounts_admin on public.meta_accounts for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy meta_daily_read on public.meta_daily for select to authenticated using (public.is_staff());
create policy meta_months_read on public.meta_months for select to authenticated using (public.is_staff());
create policy meta_campaigns_read on public.meta_campaign_months for select to authenticated using (public.is_staff());

create policy settings_admin_write_meta on public.app_settings for all to authenticated
  using (public.is_admin() and key = 'meta_ads') with check (public.is_admin() and key = 'meta_ads');

-- Client report section. Auto = shown whenever the account spent money that month.
alter table public.monthly_reports
  add column ads_display text not null default 'auto' check (ads_display in ('auto', 'show', 'hide'));
