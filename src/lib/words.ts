import type { GoverningChapter } from "@/server/associations/governing-chapter";

/**
 * The words an Association's copy uses for the concepts its governing chapter
 * names differently (D-257). A condominium says Unit, Unit Owner and Unit
 * Owners' Meeting, as Chapter 718 does; a Chapter 720 Association says Parcel,
 * Parcel Owner and Members' Meeting. They name the same concepts, which the
 * glossary keeps as one entry each. Board stays Board in both.
 *
 * Every surface that names these concepts takes its words from here: the Public
 * Site, Owner Area, Workspace, Notices, Board Packets, PDFs, e-mails and the
 * Staff Console. Mid-sentence, copy lowercases them where Chapter 720 copy
 * always has ("the declared parcel count").
 *
 * They carry the chapter too, so copy that cites the statute cites the right
 * one (D-264): a condominium's never cites Chapter 720.
 */
export interface Words {
  chapter: GoverningChapter;
  parcel: "Parcel" | "Unit";
  parcels: "Parcels" | "Units";
  parcelOwner: "Parcel Owner" | "Unit Owner";
  parcelOwners: "Parcel Owners" | "Unit Owners";
  membersMeeting: "Members' Meeting" | "Unit Owners' Meeting";
  membersMeetings: "Members' Meetings" | "Unit Owners' Meetings";
}

const CHAPTER_720: Words = {
  chapter: "720",
  parcel: "Parcel",
  parcels: "Parcels",
  parcelOwner: "Parcel Owner",
  parcelOwners: "Parcel Owners",
  membersMeeting: "Members' Meeting",
  membersMeetings: "Members' Meetings",
};

const CHAPTER_718: Words = {
  chapter: "718",
  parcel: "Unit",
  parcels: "Units",
  parcelOwner: "Unit Owner",
  parcelOwners: "Unit Owners",
  membersMeeting: "Unit Owners' Meeting",
  membersMeetings: "Unit Owners' Meetings",
};

export function wordsFor(chapter: GoverningChapter): Words {
  return chapter === "718" ? CHAPTER_718 : CHAPTER_720;
}

/** "1 Parcel", "120 Parcels" */
export function countParcels(words: Words, count: number): string {
  return `${count} ${count === 1 ? words.parcel : words.parcels}`;
}
