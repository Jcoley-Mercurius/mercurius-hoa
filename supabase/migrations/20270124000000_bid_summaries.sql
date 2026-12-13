-- Bid Summaries for a condominium (D-261, D-278; § 718.111(12)(g)2.g).
--
-- * When a condominium's Bid List is Published, a Bid Summary of each Bid on it
--   over $500 is Published with it, as one step. The publication records that it
--   carried Bid Summaries, so a Bid List published while the Association was
--   governed by Chapter 720 never gains them later, and one published as a
--   condominium keeps them.
-- * Which Bids get a Bid Summary, and what it shows, is worked out when it is read
--   from the Bid versions the Bid List lists, which never change. It leaves the
--   Owner Area with its Bid List, 12 months after the close of bidding.
-- * A Chapter 720 Bid List carries none: false, as every earlier publication.

alter table public.bid_list_publication
  add column bid_summaries boolean not null default false;
