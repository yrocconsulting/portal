-- Client review portal (clients.yrocconsulting.com): clients sign in with a contact's email and their
-- client's password, open each item (a Google Doc link or an uploaded file), leave notes and mark it
-- "Needs review" or "Approved". Staff add items in the portal and email the client only when they choose to.
-- The client side runs server-side with the secret key, always scoped to the signed-in client
-- (src/lib/client-portal/); staff use normal RLS.

-- One password per client (scrypt hash). version bumps on every change so old sessions stop working.
create table public.client_portal_access (
  client_id      uuid primary key references public.clients (id) on delete cascade,
  password_hash  text not null,
  version        int not null default 1,
  enabled        boolean not null default true,
  updated_at     timestamptz not null default now(),
  updated_by     uuid references public.staff (id) on delete set null
);

create table public.review_items (
  id            uuid primary key default gen_random_uuid(),
  client_id     uuid not null references public.clients (id) on delete cascade,
  title         text not null,
  kind          text not null default 'other' check (kind in ('press_release', 'article', 'strategy', 'image', 'social', 'website', 'other')),
  url           text,                      -- usually a Google Doc
  file_path     text,                      -- or an uploaded file in the private review-files bucket
  file_name     text,
  file_type     text,
  note          text,                      -- from us to the client
  status        text not null default 'pending' check (status in ('pending', 'needs_review', 'approved')),
  decided_at    timestamptz,
  decided_by    text,                      -- the contact's name or email
  emailed_at    timestamptz,               -- last time this item was included in an email
  archived      boolean not null default false,
  created_by    uuid references public.staff (id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check (url is not null or file_path is not null)
);
create index review_items_client_idx on public.review_items (client_id, created_at desc);

create table public.review_comments (
  id           uuid primary key default gen_random_uuid(),
  item_id      uuid not null references public.review_items (id) on delete cascade,
  author_kind  text not null check (author_kind in ('client', 'staff')),
  author_name  text,
  staff_id     uuid references public.staff (id) on delete set null,
  decision     text check (decision in ('needs_review', 'approved')),   -- set when the note came with a button
  body         text,
  created_at   timestamptz not null default now()
);
create index review_comments_item_idx on public.review_comments (item_id, created_at);

create table public.review_emails (
  id          uuid primary key default gen_random_uuid(),
  client_id   uuid not null references public.clients (id) on delete cascade,
  item_ids    uuid[] not null,
  recipients  text[] not null,
  message     text,
  sent_by     uuid references public.staff (id) on delete set null,
  sent_at     timestamptz not null default now(),
  error       text
);

-- Sign-in attempts (by email and by IP) to slow down password guessing.
create table public.client_portal_attempts (
  id          bigint generated always as identity primary key,
  email       text,
  ip          text,
  ok          boolean not null,
  created_at  timestamptz not null default now()
);
create index client_portal_attempts_idx on public.client_portal_attempts (created_at desc);

alter table public.client_portal_access enable row level security;
alter table public.review_items enable row level security;
alter table public.review_comments enable row level security;
alter table public.review_emails enable row level security;
alter table public.client_portal_attempts enable row level security;
-- Staff: everything about reviews; the password hash is never selected into the browser.
create policy cpa_staff on public.client_portal_access for all to authenticated using (public.is_staff()) with check (public.is_staff());
create policy review_items_staff on public.review_items for all to authenticated using (public.is_staff()) with check (public.is_staff());
create policy review_comments_staff on public.review_comments for all to authenticated using (public.is_staff()) with check (public.is_staff());
create policy review_emails_staff on public.review_emails for select to authenticated using (public.is_staff());
create policy review_emails_staff_insert on public.review_emails for insert to authenticated with check (public.is_staff());
-- client_portal_attempts: secret key only.

-- Private files (downloaded by clients through short-lived signed links).
insert into storage.buckets (id, name, public, file_size_limit)
values ('review-files', 'review-files', false, 52428800)
on conflict (id) do nothing;
create policy review_files_staff on storage.objects for all to authenticated
  using (bucket_id = 'review-files' and public.is_staff())
  with check (bucket_id = 'review-files' and public.is_staff());

-- Staff emails when a client responds (account manager and lead, their own switch, on by default).
alter table public.staff add column notify_review_response boolean not null default true;
alter table public.notifications add column review_item_id uuid references public.review_items (id) on delete cascade;
alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in ('assigned', 'client_reply', 'new_review', 'review_response'));

create or replace function public.set_my_notification(p_kind text, p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_kind = 'assigned' then
    update public.staff set notify_assigned = p_on where id = auth.uid() and active;
  elsif p_kind = 'client_reply' then
    update public.staff set notify_client_reply = p_on where id = auth.uid() and active;
  elsif p_kind = 'new_review' then
    update public.staff set notify_new_review = p_on where id = auth.uid() and active;
  elsif p_kind = 'review_response' then
    update public.staff set notify_review_response = p_on where id = auth.uid() and active;
  else
    raise exception 'unknown notification kind';
  end if;
end $$;
