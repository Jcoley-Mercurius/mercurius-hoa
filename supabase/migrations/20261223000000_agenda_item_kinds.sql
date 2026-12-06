-- Two more Agenda Item kinds (D-076):
--
-- * A Bid Request item stands for one Bid Request on the agenda, which is what
--   makes the Board Packet contribute that Bid Request's section (D-054).
-- * A Governing-document amendment item, on a Members' Meeting, requires the
--   full-text document attached (§ 720.306(1)(e)).
--
-- On their own, so the next migration can use them: a new enum value can't be
-- used in the transaction that adds it.

alter type public.agenda_item_kind add value 'bid_request';
alter type public.agenda_item_kind add value 'governing_document_amendment';
