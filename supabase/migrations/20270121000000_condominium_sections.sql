-- The condominium document catalog's own sections (D-262, D-266): the items of
-- § 718.111(12)(g)2. that Chapter 720 has no section for. A condominium shares
-- the rest with Chapter 720: the declaration, bylaws and articles (a–c), rules
-- (d), contracts and bids (g), budgets (h), financial reports (i), director
-- certifications (j), director and officer contracts (k), conflict-of-interest
-- documents (l) and other documents.
--
-- On its own, so the next migration can use them: a new enum value can't be
-- used in the transaction that adds it.

alter type public.association_document_section add value 'minutes' after 'rules';                        -- (e)
alter type public.association_document_section add value 'recordings' after 'minutes';                   -- (f)
alter type public.association_document_section add value 'other_bid_summaries' after 'contracts_and_bids'; -- (g), D-262
alter type public.association_document_section add value 'inspection_reports' after 'conflict_documents'; -- (o)
alter type public.association_document_section add value 'reserve_study' after 'inspection_reports';      -- (p)
alter type public.association_document_section add value 'building_permits' after 'reserve_study';        -- (q)
alter type public.association_document_section add value 'affidavits' after 'building_permits';           -- (r)
