-- A list of bids from the previous website (D-145; § 720.303(4)(b)1.e).
--
-- * A list of bids received within the past year, from the old site, is
--   uploaded as a section e document, "Bids received (from the previous
--   website), bidding closed <date>", with the date bidding closed. It is not a
--   Bid List: no Bid Request, Candidate or Bid is re-created.
-- * It leaves the Owner Area 12 months after that date, as a Bid List does
--   (D-046). The date is on the document, so every version keeps it; Replace
--   corrects the file.
-- * Every section e document has the date, and nothing else has one, so a list
--   from the previous website is the only document uploaded there. It can't be
--   an amendment: only a–c take those.

alter table public.association_document
  add column bidding_closed_on date,
  add constraint association_document_bidding_closed_only_in_section_e
    check ((section = 'contracts_and_bids') = (bidding_closed_on is not null));
