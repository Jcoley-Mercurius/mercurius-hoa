-- An own domain can stop working (D-239). The next migration uses this value,
-- which Postgres allows only once the transaction that added it has committed.

alter type public.own_domain_change add value 'unconfigured';
