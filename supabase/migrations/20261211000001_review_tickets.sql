-- Client review decisions open a ticket for the client's lead (or account manager when there is no lead).
alter type public.ticket_source add value if not exists 'client_review';
alter table public.review_items add column ticket_id uuid references public.tickets (id) on delete set null;
