-- More than one person on a ticket: the assignee stays the main owner; helpers are "also working on it".
-- Helpers see the ticket under My tickets, get the new-ticket email when added and client-reply emails.
create table public.ticket_helpers (
  ticket_id  uuid not null references public.tickets (id) on delete cascade,
  staff_id   uuid not null references public.staff (id) on delete cascade,
  added_by   uuid references public.staff (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (ticket_id, staff_id)
);
create index ticket_helpers_staff_idx on public.ticket_helpers (staff_id);
alter table public.ticket_helpers enable row level security;
create policy ticket_helpers_staff on public.ticket_helpers for all to authenticated using (public.is_staff()) with check (public.is_staff());

create or replace function public.log_ticket_helpers() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  actor uuid := auth.uid();
begin
  if not exists (select 1 from public.staff where id = actor) then
    actor := null;
  end if;
  if tg_op = 'INSERT' then
    insert into public.ticket_events (ticket_id, actor_id, kind, data) values (new.ticket_id, actor, 'helper_added', jsonb_build_object('staff', new.staff_id));
    if actor is distinct from new.staff_id then
      insert into public.notifications (staff_id, ticket_id, kind, actor_id) values (new.staff_id, new.ticket_id, 'assigned', actor);
    end if;
    return new;
  end if;
  -- Removed (skip when the whole ticket is being deleted).
  if exists (select 1 from public.tickets where id = old.ticket_id) then
    insert into public.ticket_events (ticket_id, actor_id, kind, data) values (old.ticket_id, actor, 'helper_removed', jsonb_build_object('staff', old.staff_id));
  end if;
  return old;
end $$;
create trigger ticket_helpers_log after insert or delete on public.ticket_helpers
  for each row execute function public.log_ticket_helpers();

-- Someone who becomes the assignee is no longer listed as a helper too.
create or replace function public.drop_assignee_from_helpers() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.assignee_id is not null then
    delete from public.ticket_helpers where ticket_id = new.id and staff_id = new.assignee_id;
  end if;
  return new;
end $$;
create trigger tickets_drop_assignee_helper after update of assignee_id on public.tickets
  for each row execute function public.drop_assignee_from_helpers();

-- Client replies email the assignee and every helper.
create or replace function public.queue_client_reply_notice() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.author_kind <> 'email' then
    return new;
  end if;
  insert into public.notifications (staff_id, ticket_id, kind, actor_id, comment_id)
  select p.staff_id, new.ticket_id, 'client_reply', new.author_id, new.id
  from (
    select assignee_id as staff_id from public.tickets where id = new.ticket_id and assignee_id is not null
    union
    select staff_id from public.ticket_helpers where ticket_id = new.ticket_id
  ) p
  where p.staff_id is distinct from new.author_id;
  return new;
end $$;
