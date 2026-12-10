-- Section e (contracts and bids, § 720.303(4)(b)1.e) as an Association document
-- section (D-145). It stays generated from Bid Lists and Contracts; the one
-- document uploaded there is a list of bids brought across from the previous
-- website.
--
-- On its own, so the next migration can use it: a new enum value can't be used
-- in the transaction that adds it.

alter type public.association_document_section add value 'contracts_and_bids' after 'rules';
