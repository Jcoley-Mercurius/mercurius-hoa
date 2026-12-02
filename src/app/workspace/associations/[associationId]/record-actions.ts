"use server";

import { refresh } from "next/cache";

import { parseDollars } from "@/lib/money";
import {
  editAssociationRecord,
  recordBudget,
  removeHomepagePhoto,
  setHomepagePhoto,
  type AssociationRecordChanges,
} from "@/server/associations/commands";
import { CommandRefused, type Actor } from "@/server/commands/command";
import { getFileStore } from "@/server/files/runtime";
import { peopleServices } from "@/server/people/runtime";
import { requireManagerOf } from "../../session";

/** What a record form shows after its action: a problem, or that it saved. */
export interface RecordFormState {
  problem: string | null;
  saved?: string;
  /** What was typed, to put back after a problem. */
  values?: Record<string, string>;
}

/** The parts of the record, each saved by its own form. */
export type RecordSection = "names" | "place" | "fiscal" | "parcels" | "notices" | "records" | "homepage";

const text = (form: FormData, name: string) => String(form.get(name) ?? "");
const checked = (form: FormData, name: string) => form.get(name) === "on";
const optionalNumber = (value: string) => (value.trim() === "" ? null : Number(value.trim()));

async function managerActor(associationId: string): Promise<Actor> {
  const { person } = await requireManagerOf(associationId);
  return { kind: "manager", id: person.id, name: person.name };
}

/** Runs a command for a form: a refusal becomes the form's problem, anything else is thrown. */
async function attempt(work: () => Promise<unknown>, values?: Record<string, string>): Promise<RecordFormState | null> {
  try {
    await work();
    return null;
  } catch (error) {
    if (error instanceof CommandRefused) return { problem: error.message, values };
    throw error;
  }
}

function changesFor(section: RecordSection, form: FormData): AssociationRecordChanges {
  switch (section) {
    case "names":
      return { legalName: text(form, "legalName") };
    case "place":
      return { county: text(form, "county"), timeZone: text(form, "timeZone") };
    case "fiscal":
      return { fiscalYearStartMonth: Number(text(form, "fiscalYearStartMonth")) };
    case "parcels":
      return { declaredParcelCount: optionalNumber(text(form, "declaredParcelCount")) };
    case "notices": {
      const adopted = text(form, "websiteNoticeRuleAdopted") === "yes";
      return {
        membersMeetingNoticeDays: Number(text(form, "membersMeetingNoticeDays").trim()),
        membersMeetingBylawsOwnRule: checked(form, "membersMeetingBylawsOwnRule"),
        boardMeetingBylawsOwnRule: checked(form, "boardMeetingBylawsOwnRule"),
        boardMeetingBylawsRuleSummary: text(form, "boardMeetingBylawsRuleSummary"),
        websiteNoticeRuleAdoptedOn: adopted ? text(form, "websiteNoticeRuleAdoptedOn") : null,
      };
    }
    case "records": {
      const bylawsDate = text(form, "financialReportDate") === "bylaws";
      return {
        financialReportBylawsDate: bylawsDate
          ? { month: Number(text(form, "financialReportMonth")), day: Number(text(form, "financialReportDay").trim()) }
          : null,
        longerRetentionYears: optionalNumber(text(form, "longerRetentionYears")),
      };
    }
    case "homepage":
      return {
        displayName: text(form, "displayName"),
        homepageDescription: text(form, "homepageDescription"),
        firmName: text(form, "firmName"),
        firmAddress: text(form, "firmAddress"),
        firmPhone: text(form, "firmPhone"),
        firmEmail: text(form, "firmEmail"),
      };
  }
}

export async function saveRecordAction(
  associationId: string,
  section: RecordSection,
  _previous: RecordFormState,
  form: FormData,
): Promise<RecordFormState> {
  const actor = await managerActor(associationId);
  // Put back exactly what was typed after a problem, checkboxes included.
  const values = Object.fromEntries([...form.entries()].filter(([k]) => !k.startsWith("$")).map(([k, v]) => [k, String(v)]));
  const refused = await attempt(
    () => peopleServices().run(editAssociationRecord, actor, { associationId, changes: changesFor(section, form) }),
    { ...values, submitted: "1" },
  );
  if (refused) return refused;
  refresh();
  return { problem: null, saved: "Saved." };
}

export async function recordBudgetAction(
  associationId: string,
  _previous: RecordFormState,
  form: FormData,
): Promise<RecordFormState> {
  const actor = await managerActor(associationId);
  const values = { fiscalYear: text(form, "fiscalYear"), amount: text(form, "amount") };
  const amountCents = parseDollars(values.amount);
  if (amountCents === null) return { problem: "Enter the budget in dollars, such as 412,000.", values };
  const refused = await attempt(
    () => peopleServices().run(recordBudget, actor, { associationId, fiscalYear: Number(values.fiscalYear), amountCents }),
    values,
  );
  if (refused) return refused;
  refresh();
  return { problem: null, saved: `Budget recorded for fiscal year ${values.fiscalYear}.` };
}

/** A one-time address for the browser to upload a photo to, before setHomepagePhotoAction keeps it. */
export async function beginPhotoUploadAction(
  associationId: string,
): Promise<{ uploadId: string; url: string }> {
  await requireManagerOf(associationId);
  return getFileStore().beginUpload(associationId);
}

export async function setHomepagePhotoAction(
  associationId: string,
  input: { uploadId?: string; altText: string },
): Promise<RecordFormState> {
  const actor = await managerActor(associationId);
  const refused = await attempt(
    () => peopleServices().run(setHomepagePhoto, actor, { associationId, ...input }),
    { altText: input.altText },
  );
  if (refused) return refused;
  refresh();
  return { problem: null, saved: input.uploadId ? "Photo saved." : "Description saved." };
}

export async function removeHomepagePhotoAction(associationId: string): Promise<RecordFormState> {
  const actor = await managerActor(associationId);
  const refused = await attempt(() => peopleServices().run(removeHomepagePhoto, actor, { associationId }));
  if (refused) return refused;
  refresh();
  return { problem: null, saved: "Photo removed from the homepage." };
}
