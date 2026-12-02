-- Wording tweak: "new and/or refreshed" articles (sometimes only refreshes). Only rows still on the old
-- default change, so anything edited on the Packages page is left alone.
update public.package_items set client_text = 'We published new and/or refreshed articles that answer the questions your customers ask.'
  where client_text = 'We published new and refreshed articles that answer the questions your customers ask.';
update public.report_items set client_text = 'We published new and/or refreshed articles that answer the questions your customers ask.'
  where client_text = 'We published new and refreshed articles that answer the questions your customers ask.';
