import type { Words } from "@/lib/words";

/**
 * What the full records export holds (D-073), table by table. Each exported
 * table becomes one CSV with every row the Association has, every version
 * included, in the order given. Every table in the public schema is named
 * either here or in NOT_EXPORTED, with why; a test holds the two lists to the
 * database, so a new table can't be left out of the export unnoticed.
 */

/** What a table's CSV is, for the export's README, in the Association's words. */
export function aboutTable(table: Pick<ExportedTable, "about">, words: Words): string {
  return typeof table.about === "string" ? table.about : table.about(words);
}

export interface ExportedTable {
  /** The table in the public schema. */
  table: string;
  /** Where its CSV sits in the export. */
  path: string;
  /** What the CSV is, for the export's README, in the Association's words (D-257). */
  about: string | ((words: Words) => string);
  /** Columns the rows are sorted by, oldest first where there is a time. */
  orderBy: readonly string[];
  /**
   * Columns holding an owner's e-mail address or telephone number, left out
   * unless the Manager includes contacts (D-061).
   */
  contactColumns?: readonly string[];
  /**
   * A condominium's table only (D-269). A Chapter 720 Association's export
   * leaves it out while it has no rows, so its files stay as they were (D-255);
   * any rows it holds, as after a chapter correction, are still exported.
   */
  condominiumOnly?: true;
}

/** The column naming a row's Association; the association table itself is keyed on id. */
export function associationColumn(table: string): string {
  return table === "association" ? "id" : "association_id";
}

/**
 * Never exported: a one-time token's hash, of no use outside the app, and where
 * a file is kept in storage, which the export replaces with the file's path in it.
 */
export const NEVER_EXPORTED_COLUMNS: ReadonlySet<string> = new Set(["token_hash", "storage_key"]);

/** The index of the export's files, from stored_file. */
export const FILES_TABLE: ExportedTable = {
  table: "stored_file",
  path: "files/index.csv",
  about: "Every file kept for the Association, with where it sits in files/ and its SHA-256",
  orderBy: ["stored_at", "id"],
};

export const EXPORTED_TABLES: readonly ExportedTable[] = [
  // The Association record
  { table: "association", path: "association/association.csv", about: "The Association record", orderBy: ["id"] },
  { table: "association_budget", path: "association/budgets.csv", about: "Annual budgets, every amount recorded", orderBy: ["sequence"] },
  { table: "director_entry", path: "association/directors.csv", about: "Directors and when they took office", orderBy: ["created_at", "id"] },
  { table: "director_departure", path: "association/director-departures.csv", about: "Directors who left office", orderBy: ["recorded_at", "director_entry_id"] },
  { table: "manager_role", path: "association/managers.csv", about: "Managers and when they were given the role", orderBy: ["granted_at", "id"] },
  { table: "manager_removal", path: "association/manager-removals.csv", about: "Managers removed, and why", orderBy: ["removed_at", "manager_role_id"] },
  { table: "management_firm_change", path: "association/management-firm-changes.csv", about: "Changes of Management Firm", orderBy: ["changed_at", "id"] },
  { table: "site_status_event", path: "association/website-status.csv", about: "Launches of the Public Site and Owner Area, and times offline", orderBy: ["sequence"] },
  { table: "previous_website_retired", path: "association/previous-website-retired.csv", about: "When the previous website was retired", orderBy: ["recorded_at", "site_status_event_id"] },
  { table: "launch_contracts_ticked", path: "association/launch-contracts-checked.csv", about: "The Contracts check before launch", orderBy: ["recorded_at"] },
  {
    table: "launch_condominium_line_ticked",
    path: "association/launch-condominium-lines-checked.csv",
    about: "The Division online account and notice-location checks before launch",
    orderBy: ["recorded_at", "line"],
    condominiumOnly: true,
  },
  { table: "association_departure", path: "association/departure.csv", about: "When the Association left Mercurius HOA, if it has", orderBy: ["left_at"] },

  // Notices
  { table: "notice", path: "notices/notices.csv", about: "Notices, with the working copy of each", orderBy: ["created_at", "id"] },
  { table: "notice_version", path: "notices/notice-versions.csv", about: "Every Published version of every Notice", orderBy: ["notice_id", "version"] },
  { table: "notice_version_agenda_item", path: "notices/notice-version-agenda-items.csv", about: "The agenda of each Published version", orderBy: ["notice_version_id", "position"] },
  { table: "agenda_item", path: "notices/agenda-items.csv", about: "Agenda items as they stand on each Notice", orderBy: ["notice_id", "position", "id"] },
  { table: "agenda_item_document", path: "notices/agenda-item-documents.csv", about: "Documents attached to agenda items", orderBy: ["attached_at", "id"] },
  { table: "agenda_item_document_version", path: "notices/agenda-item-document-versions.csv", about: "Every version of each agenda item document", orderBy: ["document_id", "version"] },
  { table: "agenda_item_document_publication", path: "notices/agenda-item-document-publications.csv", about: "Each agenda item document version Published", orderBy: ["published_at", "document_version_id"] },
  { table: "notice_withdrawal", path: "notices/withdrawals.csv", about: "Notices withdrawn, and why", orderBy: ["withdrawn_at", "notice_id"] },
  { table: "notice_affidavit", path: "notices/affidavits.csv", about: (words) => `Every version of each ${words.membersMeeting} affidavit of notice`, orderBy: ["notice_id", "version"] },
  { table: "notice_previous_posting", path: "notices/previous-website-postings.csv", about: "When a Notice was first posted on the previous website", orderBy: ["notice_id", "version"] },
  { table: "notice_duty_record", path: "notices/duties.csv", about: "Notice duties outside the app: posting, mailing and e-mail", orderBy: ["recorded_at", "notice_id", "duty"] },

  // Association documents
  { table: "association_document", path: "documents/documents.csv", about: "Association documents", orderBy: ["created_at", "id"] },
  { table: "association_document_version", path: "documents/document-versions.csv", about: "Every version of every Association document", orderBy: ["document_id", "version"] },
  { table: "association_document_publication", path: "documents/publications.csv", about: "Each document version Published", orderBy: ["published_at", "document_version_id"] },
  { table: "association_document_removal", path: "documents/removals.csv", about: "Document versions taken down, and why", orderBy: ["removed_at", "document_version_id"] },
  { table: "association_document_none", path: "documents/none-confirmed.csv", about: "Sections confirmed to have no document", orderBy: ["confirmed_at", "id"] },
  { table: "copy_or_notice_done", path: "documents/copy-or-notice-done.csv", about: "Copies or notices of documents given to owners", orderBy: ["recorded_at", "document_id"] },
  { table: "unsorted_file", path: "documents/unsorted.csv", about: "Files uploaded and not yet sorted into a section", orderBy: ["uploaded_at", "id"] },

  // Contracts
  { table: "contract", path: "contracts/contracts.csv", about: "Contracts", orderBy: ["created_at", "id"] },
  { table: "contract_version", path: "contracts/contract-versions.csv", about: "Every version of every Contract", orderBy: ["contract_id", "version"] },
  { table: "contract_publication", path: "contracts/publications.csv", about: "Each Contract Published", orderBy: ["published_at", "id"] },

  // Bid Requests and Bids
  { table: "bid_request", path: "bid-requests/bid-requests.csv", about: "Bid Requests", orderBy: ["created_at", "id"] },
  { table: "bid_request_document", path: "bid-requests/documents.csv", about: "Documents attached to Bid Requests", orderBy: ["attached_at", "id"] },
  { table: "scope_line", path: "bid-requests/scope-lines.csv", about: "Each Bid Request's scope lines", orderBy: ["bid_request_id", "position", "id"] },
  { table: "candidate", path: "bid-requests/candidates.csv", about: "Candidates asked to bid", orderBy: ["sequence"] },
  { table: "referral_request", path: "bid-requests/referral-requests.csv", about: "Requests to Mercurius for Candidates", orderBy: ["requested_at", "id"] },
  { table: "referral_request_document", path: "bid-requests/referral-request-documents.csv", about: "The documents shared with each Referral Request", orderBy: ["referral_request_id", "bid_request_document_id"] },
  { table: "referral_request_withdrawal", path: "bid-requests/referral-request-withdrawals.csv", about: "Referral Requests withdrawn", orderBy: ["withdrawn_at", "referral_request_id"] },
  { table: "referral", path: "bid-requests/referrals.csv", about: "Candidates referred by Mercurius", orderBy: ["made_at", "candidate_id"] },
  { table: "referral_no_fit", path: "bid-requests/referral-no-fit.csv", about: "Referral Requests Mercurius had no fit for", orderBy: ["answered_at", "referral_request_id"] },
  { table: "bid_version", path: "bid-requests/bids.csv", about: "Every version of every Bid", orderBy: ["bid_request_id", "candidate_id", "version"] },
  { table: "bid_scope_line_mark", path: "bid-requests/bid-scope-line-marks.csv", about: "How each Bid version covers each scope line", orderBy: ["bid_version_id", "scope_line_id"] },
  { table: "bid_comparison_note", path: "bid-requests/comparison-notes.csv", about: "Notes on the Bid Comparison", orderBy: ["sequence"] },
  { table: "bidding_event", path: "bid-requests/bidding-events.csv", about: "Bidding opened, closed and reopened", orderBy: ["sequence"] },
  { table: "selection", path: "bid-requests/selections.csv", about: "Selections the Board made", orderBy: ["sequence"] },
  { table: "selection_undo", path: "bid-requests/selection-undos.csv", about: "Selections undone, and why", orderBy: ["undone_at", "selection_id"] },
  { table: "bid_list_version", path: "bid-requests/bid-list-versions.csv", about: "Every version of every Bid List", orderBy: ["bid_request_id", "version"] },
  { table: "bid_list_entry", path: "bid-requests/bid-list-entries.csv", about: "The Bids on each Bid List version", orderBy: ["bid_list_version_id", "position"] },
  { table: "bid_list_publication", path: "bid-requests/bid-list-publications.csv", about: "Each Bid List version Published", orderBy: ["published_at", "bid_list_version_id"] },

  // Board Packets
  { table: "board_packet_version", path: "board-packets/board-packets.csv", about: "Every version of every Board Packet", orderBy: ["notice_id", "version"] },
  { table: "board_packet_download", path: "board-packets/downloads.csv", about: "Board Packet downloads", orderBy: ["downloaded_at", "id"] },
  { table: "board_packet_share_link", path: "board-packets/share-links.csv", about: "Board Packet share links", orderBy: ["created_at", "id"] },
  { table: "board_packet_share_link_off", path: "board-packets/share-links-turned-off.csv", about: "Share links turned off", orderBy: ["turned_off_at", "share_link_id"] },
  { table: "board_packet_share_open", path: "board-packets/share-link-opens.csv", about: "Each time a share link was opened", orderBy: ["opened_at", "id"] },

  // The Roster
  { table: "roster_parcel", path: "roster/parcels.csv", about: (words) => `${words.parcels}, including removed ones`, orderBy: ["created_at", "id"] },
  {
    table: "roster_owner",
    path: "roster/owners.csv",
    about: "Owners, with consent and revocation dates",
    orderBy: ["created_at", "id"],
    contactColumns: ["notice_email", "telephone"],
  },
  { table: "roster_holding", path: "roster/holdings.csv", about: (words) => `Who held each ${words.parcel}, and when`, orderBy: ["sequence"] },
  { table: "roster_representative", path: "roster/representatives.csv", about: "Entity owners' representatives, and when", orderBy: ["sequence"] },

  // The access history (D-060)
  {
    table: "access_request",
    path: "access-history/access-requests.csv",
    about: "Access Requests",
    orderBy: ["sequence"],
    contactColumns: ["email", "telephone"],
  },
  { table: "access_request_decision", path: "access-history/access-request-decisions.csv", about: "Decisions on Access Requests", orderBy: ["sequence"] },
  // The address may be the owner's Roster notice e-mail (D-146).
  {
    table: "owner_invitation",
    path: "access-history/owner-invitations.csv",
    about: "Invitations to the Owner Area",
    orderBy: ["sequence"],
    contactColumns: ["email"],
  },
  { table: "owner_access", path: "access-history/owner-logins.csv", about: "Owner Area logins given", orderBy: ["granted_at", "id"] },
  { table: "owner_login_suspension", path: "access-history/owner-login-suspensions.csv", about: "Owner Area logins suspended and lifted", orderBy: ["suspended_at", "id"] },

  // The audit log
  { table: "audit_log", path: "audit-log.csv", about: "Every change, who made it and when, and every export", orderBy: ["id"] },
];

/** The tables left out of the export, and why. */
export const NOT_EXPORTED: Readonly<Record<string, string>> = {
  email_message: "Copies of e-mail the app sent; the records each was about are exported",
  email_delivery: "Delivery attempts for the app's e-mail",
  former_subdomain: "The Association's former subdomains, which Mercurius Staff manage",
  own_domain_event: "The Association's own-domain settings, which Mercurius Staff manage",
  manager_invitation: "Login invitations; the audit log records each, and managers.csv each Manager",
  login_email_change: "Owner Area login housekeeping; the audit log records each change",
  reminder_action: "The Workspace's Reminders, not a record of the Association",
  reminder_digest_run: "The weekday e-mail's runs, not a record of the Association",
  retention_rules_draft: "Drafts; adopted retention rules are exported as a document",
  demo_archive: "A demo's archiving by a reset (D-157); a demo keeps no Official Records, and the audit log records each reset",
};
