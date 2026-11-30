-- Wording tweak: "created and/or improved" key service pages. Only rows still on the old default change,
-- so anything edited on the Packages page is left alone.
update public.package_items set client_text = 'We created and/or improved the key service pages that bring in business.'
  where client_text = 'We created or improved the key service pages that bring in business.';
update public.report_items set client_text = 'We created and/or improved the key service pages that bring in business.'
  where client_text = 'We created or improved the key service pages that bring in business.';
