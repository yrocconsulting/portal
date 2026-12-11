-- One-time data fix (requested by Cory): FrigiServe's account manager is Abigail.
-- Only applies when exactly one active staff member named Abigail and exactly one FrigiServe client exist.
do $$
declare
  n_staff int;
  n_client int;
  abby uuid;
  frigi uuid;
begin
  select count(*), min(id::text)::uuid into n_staff, abby from public.staff where active and full_name ilike 'abigail%';
  select count(*), min(id::text)::uuid into n_client, frigi from public.clients where name ilike 'frigiserve%';
  if n_staff = 1 and n_client = 1 then
    update public.clients set account_manager_id = abby where id = frigi;
    raise notice 'FrigiServe account manager set to Abigail';
  else
    raise notice 'Skipped FrigiServe account manager: % Abigail staff, % FrigiServe clients', n_staff, n_client;
  end if;
end $$;
