-- A condominium director's written certification (§ 718.112(2)(d)5.b.(I);
-- D-282): that they have read the declaration, articles, bylaws and current
-- written policies. It is a certificate on the director's entry, posted under
-- item j, beside the education certificate a condominium director also needs.
--
-- On its own, so later migrations can use it: a new enum value can't be used in
-- the transaction that adds it.

alter type public.director_certificate_kind add value 'written_certification' before 'education';
