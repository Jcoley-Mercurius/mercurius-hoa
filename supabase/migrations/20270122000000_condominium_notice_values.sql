-- The enum values a condominium's Notices use (D-264, D-267, D-273, D-274). On
-- their own, so the next migration can use them: a new enum value can't be used
-- in the transaction that adds it.
--
-- * 'owner_questions': an Agenda Item giving Unit Owners the opportunity to ask
--   questions of the Board (§ 718.112(2)(c), D-274).
-- * 'budget_notice': the checklist line asking for the notice and the proposed
--   annual budget to be delivered to every Unit Owner 14 days ahead
--   (§ 718.112(2)(e)1., D-273).

alter type public.agenda_item_kind add value 'owner_questions';
alter type public.notice_duty add value 'budget_notice' before 'affidavit';
