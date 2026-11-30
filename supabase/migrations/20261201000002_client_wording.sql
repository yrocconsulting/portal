-- Client reports describe finished work in plain, past-tense sentences instead of our internal checklist
-- wording. client_text is shown when the item is done; client_text_no_notes (optional) replaces it when the
-- month's item has no notes (e.g. "No issues needed fixing"). Notes themselves are never shown to clients.
alter table public.package_items add column client_text text, add column client_text_no_notes text;
alter table public.report_items add column client_text text, add column client_text_no_notes text;

create temporary table wording (name text primary key, t text, t_none text) on commit drop;
insert into wording values
  ('Create or improve priority commercial pages', 'We created or improved the key service pages that bring in business.', null),
  ('Create or refresh supporting content', 'We published new and refreshed articles that answer the questions your customers ask.', null),
  ('Improve AI readability & on-page signals', 'We made your pages easier for Google and AI tools to understand, with clearer headings, direct answers and stronger trust signals.', null),
  ('Maintain schema & entity signals', 'We kept your structured data up to date, so search engines and AI know exactly who you are and what you do.', null),
  ('Build external authority', 'We earned new mentions and listings on trusted sites that point back to your business.', null),
  ('Create / distribute PR when included', 'We wrote and distributed a press release to news and media sites.', null),
  ('Create major authority asset when required', 'We created an in-depth authority resource for your website.', null),
  ('Complete reputation & local consistency updates', 'We kept your business details consistent across online directories and supported your online reputation.', null),
  ('Publish GBP content & media', 'We published new posts and photos on your Google Business Profile.', null),
  ('Perform 90-day strategy reset', 'We completed a 90-day strategy review and set the plan for the next quarter.', null),
  ('Check technical health & resolve meaningful issues', 'We checked your website''s technical health and fixed the issues we found.', 'We checked your website''s technical health. No issues needed fixing.');

update public.package_items p set client_text = w.t, client_text_no_notes = w.t_none from wording w where p.name = w.name;
update public.report_items r set client_text = w.t, client_text_no_notes = w.t_none from wording w where r.name = w.name;

-- Month-end reporting is for our records only.
update public.package_items set client_facing = false where name = 'Compile monthly deliverables & wins';
update public.report_items set client_facing = false where name = 'Compile monthly deliverables & wins';

create or replace function public.start_monthly_report(p_client uuid, p_month date)
returns uuid
language plpgsql security invoker set search_path = public as $$
declare
  m date := date_trunc('month', p_month)::date;
  rid uuid;
  pkg uuid;
begin
  if not public.is_staff() then raise exception 'not allowed'; end if;
  select id into rid from public.monthly_reports where client_id = p_client and month = m;
  if found then return rid; end if;
  select package_id into pkg from public.clients where id = p_client;
  insert into public.monthly_reports (client_id, month, package_id, package_name, created_by)
  values (p_client, m, pkg, (select name from public.packages where id = pkg), auth.uid())
  returning id into rid;
  insert into public.report_items (report_id, section, name, frequency, kind, target, target_label, level, optional, guidance, done_when, client_facing, client_text, client_text_no_notes, position)
  select rid, section, name, frequency, kind, target, target_label, level, optional, notes, done_when, client_facing, client_text, client_text_no_notes, position
  from public.package_items where package_id = pkg order by position;
  return rid;
end $$;
revoke execute on function public.start_monthly_report(uuid, date) from anon;
