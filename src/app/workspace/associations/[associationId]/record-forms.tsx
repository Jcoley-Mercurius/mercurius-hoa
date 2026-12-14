"use client";

import { useActionState, useRef, useState } from "react";

import {
  CheckboxField,
  Field,
  FormProblem,
  RadioGroupField,
  SavedStatus,
  SelectField,
  SubmitButton,
  TextAreaField,
} from "@/components/form";
import { defaultTimeZone, FLORIDA_COUNTIES, floridaCounty } from "@/server/associations/florida-counties";
import { MAX_PHOTO_BYTES } from "@/server/files/file-types";
import {
  beginPhotoUploadAction,
  recordBudgetAction,
  removeHomepagePhotoAction,
  saveRecordAction,
  setHomepagePhotoAction,
  type RecordFormState,
  type RecordSection,
} from "./record-actions";
import type { Words } from "@/lib/words";
import { chapterFieldLabels, RECORD_FIELD_LABELS as LABEL, TIME_ZONE_OPTIONS } from "./record-fields";

/**
 * The Association record and homepage forms (D-066, D-069, D-079, D-089, D-094).
 * Each part of the record saves on its own, through the edit-record command, so
 * every save is one audited change.
 *
 * Every input is uncontrolled. React resets a form after its action, which puts
 * each input back to its default; a controlled checkbox would then show unticked
 * while its state said ticked. So state that shows or hides fields is mirrored
 * into each input's default, and the reset restores the person's last choice.
 */

const EMPTY: RecordFormState = { problem: null };

const MONTH_OPTIONS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
].map((name, i) => ({ value: String(i + 1), label: name }));

function useSection(associationId: string, section: RecordSection) {
  const [state, action] = useActionState(saveRecordAction.bind(null, associationId, section), EMPTY);
  /** After a problem, what was typed; otherwise the saved value. */
  const value = (name: string, saved: string | number | null | undefined) =>
    state.values?.[name] ?? (saved == null ? "" : String(saved));
  /** After a problem, whether the box was ticked; otherwise the saved value. */
  const isChecked = (name: string, saved: boolean) => (state.values ? state.values[name] === "on" : saved);
  return { state, action, value, isChecked };
}

function SectionForm({
  state,
  action,
  submit,
  children,
}: {
  state: RecordFormState;
  action: (form: FormData) => void;
  submit: string;
  children: React.ReactNode;
}) {
  return (
    <form action={action} noValidate>
      <FormProblem message={state.problem} />
      {children}
      <SubmitButton>{submit}</SubmitButton>
      <SavedStatus message={state.saved} />
    </form>
  );
}

// ---------------------------------------------------------------------------
// The Association record
// ---------------------------------------------------------------------------

export function NamesForm({ associationId, legalName }: { associationId: string; legalName: string }) {
  const { state, action, value } = useSection(associationId, "names");
  return (
    <SectionForm state={state} action={action} submit="Save legal name">
      <Field
        label={LABEL.legalName}
        hint="As registered with the Florida Division of Corporations. The name on the website is on the Homepage screen."
        name="legalName"
        defaultValue={value("legalName", legalName)}
        required
      />
    </SectionForm>
  );
}

export function PlaceForm({
  associationId,
  county,
  timeZone,
}: {
  associationId: string;
  county: string;
  timeZone: string;
}) {
  const { state, action, value } = useSection(associationId, "place");
  const zoneSelect = useRef<HTMLSelectElement>(null);
  const zone = value("timeZone", timeZone);
  const zones = TIME_ZONE_OPTIONS.some((option) => option.value === zone)
    ? TIME_ZONE_OPTIONS
    : [...TIME_ZONE_OPTIONS, { value: zone, label: zone }];
  return (
    <SectionForm state={state} action={action} submit="Save county and time zone">
      <SelectField
        label={LABEL.county}
        name="county"
        defaultValue={value("county", county)}
        options={FLORIDA_COUNTIES.map((name) => ({ value: name, label: name }))}
        onChange={(event) => {
          // Choosing a county sets its time zone, which can still be changed (D-069).
          const chosen = floridaCounty(event.target.value);
          if (chosen && zoneSelect.current) zoneSelect.current.value = defaultTimeZone(chosen);
        }}
      />
      <SelectField
        ref={zoneSelect}
        label={LABEL.timeZone}
        hint="Every deadline and time in the Workspace uses it. Choosing a county sets that county's zone."
        name="timeZone"
        defaultValue={zone}
        options={zones}
      />
    </SectionForm>
  );
}

export function FiscalYearForm({ associationId, startMonth }: { associationId: string; startMonth: number }) {
  const { state, action, value } = useSection(associationId, "fiscal");
  return (
    <SectionForm state={state} action={action} submit="Save fiscal year">
      <SelectField
        label={LABEL.fiscalYearStartMonth}
        hint="A fiscal year is named by the calendar year it starts in."
        name="fiscalYearStartMonth"
        defaultValue={value("fiscalYearStartMonth", startMonth)}
        options={MONTH_OPTIONS}
      />
    </SectionForm>
  );
}

export function BudgetForm({
  associationId,
  years,
  defaultYear,
}: {
  associationId: string;
  years: { value: string; label: string }[];
  defaultYear: number;
}) {
  const [state, action] = useActionState(recordBudgetAction.bind(null, associationId), EMPTY);
  return (
    <SectionForm state={state} action={action} submit="Record budget">
      <SelectField
        label="Fiscal year"
        name="fiscalYear"
        defaultValue={state.values?.fiscalYear ?? String(defaultYear)}
        options={years}
      />
      <Field
        label="Annual budget, including reserves"
        hint="In dollars, such as 412,000. A new figure for a year keeps the earlier ones."
        name="amount"
        inputMode="decimal"
        autoComplete="off"
        defaultValue={state.values?.amount}
        required
      />
    </SectionForm>
  );
}

export function ParcelsForm({
  associationId,
  declared,
  containsTimeshareUnits,
  words,
}: {
  associationId: string;
  declared: number | null;
  /** Whether the condominium contains timeshare units; left out for a Chapter 720 Association (D-258). */
  containsTimeshareUnits?: boolean;
  words: Words;
}) {
  const { state, action, value } = useSection(associationId, "parcels");
  const parcel = words.parcel.toLowerCase();
  return (
    <SectionForm state={state} action={action} submit={`Save ${parcel} count`}>
      <Field
        label={chapterFieldLabels(words).declaredParcelCount}
        hint={`How many ${words.parcels.toLowerCase()} the Association has, from its governing documents.`}
        name="declaredParcelCount"
        inputMode="numeric"
        autoComplete="off"
        className="[&_input]:max-w-40"
        defaultValue={value("declaredParcelCount", declared)}
      />
      {containsTimeshareUnits !== undefined && (
        <RadioGroupField
          legend={LABEL.containsTimeshareUnits}
          hint="Whether timeshare estates have been created in any unit (§ 718.103(30)). With even one, the website is voluntary at any size."
          name="containsTimeshareUnits"
          options={[
            { value: "no", label: "No" },
            { value: "yes", label: "Yes" },
          ]}
          defaultValue={value("containsTimeshareUnits", containsTimeshareUnits ? "yes" : "no")}
        />
      )}
    </SectionForm>
  );
}

export function NoticeSettingsForm({
  associationId,
  settings,
  words,
}: {
  associationId: string;
  words: Words;
  settings: {
    membersMeetingNoticeDays: number;
    membersMeetingBylawsOwnRule: boolean;
    boardMeetingBylawsOwnRule: boolean;
    boardMeetingBylawsRuleSummary: string | null;
    websiteNoticeRuleAdoptedOn: string | null;
  };
}) {
  const { state, action, value, isChecked } = useSection(associationId, "notices");
  const [boardRule, setBoardRule] = useState(isChecked("boardMeetingBylawsOwnRule", settings.boardMeetingBylawsOwnRule));
  // A condominium's rule is § 718.112(2)(c)2.'s; the stored answer is shared (D-287).
  const condominium = words.chapter === "718";
  const [adopted, setAdopted] = useState(
    state.values ? state.values.websiteNoticeRuleAdopted === "yes" : settings.websiteNoticeRuleAdoptedOn !== null,
  );
  return (
    <SectionForm state={state} action={action} submit="Save notice settings">
      <Field
        label={chapterFieldLabels(words).membersMeetingNoticeDays}
        hint="In days, from the bylaws; 14 if they are silent. The website deadline stays 14 days either way."
        name="membersMeetingNoticeDays"
        inputMode="numeric"
        autoComplete="off"
        className="[&_input]:max-w-40"
        defaultValue={value("membersMeetingNoticeDays", settings.membersMeetingNoticeDays)}
        required
      />
      <CheckboxField
        label={chapterFieldLabels(words).membersMeetingBylawsOwnRule}
        hint={`Tick if the bylaws say how ${words.membersMeeting} notice is given. If they are silent, you'll be prompted to upload the notice affidavit.`}
        name="membersMeetingBylawsOwnRule"
        defaultChecked={isChecked("membersMeetingBylawsOwnRule", settings.membersMeetingBylawsOwnRule)}
      />
      {/* A condominium's Board Meeting duties follow Chapter 718 whatever the bylaws say, so it isn't asked (D-289). */}
      {!condominium && (
        <>
          {/* An unticked box isn't sent, so this tells the action the question was asked. */}
          <input type="hidden" name="boardMeetingBylawsAsked" value="yes" />
          <CheckboxField
            label={LABEL.boardMeetingBylawsOwnRule}
            hint="Tick if the bylaws say how Board Meeting notice is given. Your summary then replaces the statutory lines on each notice's checklist."
            name="boardMeetingBylawsOwnRule"
            defaultChecked={boardRule}
            onChange={(event) => setBoardRule(event.target.checked)}
          />
          {boardRule && (
            <TextAreaField
              label={LABEL.boardMeetingBylawsRuleSummary}
              hint="For example: posted at the clubhouse 72 hours before, and e-mailed to owners who have consented."
              name="boardMeetingBylawsRuleSummary"
              defaultValue={value("boardMeetingBylawsRuleSummary", settings.boardMeetingBylawsRuleSummary)}
              className="ml-9"
              required
            />
          )}
        </>
      )}
      <fieldset className="mb-5">
        <legend className="font-semibold">
          Has the Board adopted the {condominium ? "§ 718.112(2)(c)2." : "§ 720.303(2)(c)1"} website-notice rule?
        </legend>
        <p className="mt-1 max-w-prose text-muted-foreground">
          {condominium
            ? `The rule adds website posting of Board Meeting notices to posting on the condominium property, with an e-mail carrying a link to each ${words.parcelOwner.toLowerCase()} whose e-mail address is in the official records.`
            : "The rule lets Board Meeting notices be posted on the website, with an e-mail carrying a link to each owner whose address is on file."}
        </p>
        <div className="mt-2 flex gap-6">
          {(["no", "yes"] as const).map((answer) => (
            <label key={answer} className="flex items-center gap-2">
              <input
                type="radio"
                name="websiteNoticeRuleAdopted"
                value={answer}
                defaultChecked={adopted === (answer === "yes")}
                onChange={() => setAdopted(answer === "yes")}
                className="size-5 accent-primary"
              />
              {answer === "yes" ? "Yes" : "No"}
            </label>
          ))}
        </div>
      </fieldset>
      {adopted && (
        <Field
          label="Date the Board adopted it"
          name="websiteNoticeRuleAdoptedOn"
          type="date"
          className="ml-9 [&_input]:max-w-56"
          defaultValue={value("websiteNoticeRuleAdoptedOn", settings.websiteNoticeRuleAdoptedOn)}
          required
        />
      )}
    </SectionForm>
  );
}

/** The weekday digest e-mail, on or off for the whole Association (D-137). */
export function DigestEmailForm({ associationId, digestEmail }: { associationId: string; digestEmail: boolean }) {
  const { state, action, isChecked } = useSection(associationId, "digest");
  return (
    <SectionForm state={state} action={action} submit="Save e-mail setting">
      <CheckboxField
        label="E-mail each Manager on weekday mornings when something needs attention"
        hint="At 7:00 a.m., Monday to Friday, only when a Reminder is new, due within 7 days or overdue. It lists what is needed, when, and a link, never the records themselves. This applies to every Manager of the Association."
        name="digestEmail"
        defaultChecked={isChecked("digestEmail", digestEmail)}
      />
    </SectionForm>
  );
}

export function RecordsSettingsForm({
  associationId,
  financialReportBylawsDate,
  longerRetentionYears,
}: {
  associationId: string;
  financialReportBylawsDate: { month: number; day: number } | null;
  longerRetentionYears: number | null;
}) {
  const { state, action, value } = useSection(associationId, "records");
  const [bylawsDate, setBylawsDate] = useState(
    state.values ? state.values.financialReportDate === "bylaws" : financialReportBylawsDate !== null,
  );
  return (
    <SectionForm state={state} action={action} submit="Save records settings">
      <fieldset className="mb-5">
        <legend className="font-semibold">When is the annual financial report due?</legend>
        <div className="mt-2 space-y-2">
          {(
            [
              ["statutory", "90 days after the end of the fiscal year"],
              ["bylaws", "On a date the bylaws set"],
            ] as const
          ).map(([option, label]) => (
            <label key={option} className="flex items-center gap-2">
              <input
                type="radio"
                name="financialReportDate"
                value={option}
                defaultChecked={bylawsDate === (option === "bylaws")}
                onChange={() => setBylawsDate(option === "bylaws")}
                className="size-5 accent-primary"
              />
              {label}
            </label>
          ))}
        </div>
      </fieldset>
      {bylawsDate && (
        <div className="ml-9 flex flex-wrap gap-x-6">
          <SelectField
            label="Month"
            name="financialReportMonth"
            defaultValue={value("financialReportMonth", financialReportBylawsDate?.month ?? 3)}
            options={MONTH_OPTIONS}
          />
          <Field
            label="Day"
            name="financialReportDay"
            inputMode="numeric"
            autoComplete="off"
            className="[&_input]:max-w-24"
            defaultValue={value("financialReportDay", financialReportBylawsDate?.day)}
            required
          />
        </div>
      )}
      <Field
        label="Governing documents require longer retention"
        hint="In years, if the governing documents keep records for more than the statutory 7. Leave blank if not."
        name="longerRetentionYears"
        inputMode="numeric"
        autoComplete="off"
        className="[&_input]:max-w-40"
        defaultValue={value("longerRetentionYears", longerRetentionYears)}
      />
    </SectionForm>
  );
}

// ---------------------------------------------------------------------------
// The homepage
// ---------------------------------------------------------------------------

export function HomepageForm({
  associationId,
  homepage,
}: {
  associationId: string;
  homepage: {
    displayName: string | null;
    homepageDescription: string | null;
    firmName: string | null;
    firmAddress: string | null;
    firmPhone: string | null;
    firmEmail: string | null;
  };
}) {
  const { state, action, value } = useSection(associationId, "homepage");
  return (
    <SectionForm state={state} action={action} submit="Save homepage">
      <Field
        label={LABEL.displayName}
        hint="The name at the top of every page, such as Heron Reach."
        name="displayName"
        defaultValue={value("displayName", homepage.displayName)}
        required
      />
      <TextAreaField
        label={`${LABEL.homepageDescription} (optional)`}
        hint="A sentence or two about the community, shown under the name."
        name="homepageDescription"
        defaultValue={value("homepageDescription", homepage.homepageDescription)}
      />
      <fieldset className="mt-8">
        <legend className="text-xl font-semibold">Management Firm contact</legend>
        <p className="mb-4 mt-1 max-w-prose text-muted-foreground">
          The firm&apos;s business details, shown on the homepage. The site can launch once it has the firm&apos;s name and
          a telephone or e-mail.
        </p>
        <Field
          label="Firm name"
          name="firmName"
          autoComplete="organization"
          defaultValue={value("firmName", homepage.firmName)}
        />
        <TextAreaField
          label="Business address"
          name="firmAddress"
          rows={3}
          autoComplete="street-address"
          defaultValue={value("firmAddress", homepage.firmAddress)}
        />
        <Field
          label="Telephone"
          name="firmPhone"
          type="tel"
          autoComplete="tel"
          defaultValue={value("firmPhone", homepage.firmPhone)}
        />
        <Field
          label="E-mail"
          name="firmEmail"
          type="email"
          autoComplete="email"
          spellCheck={false}
          defaultValue={value("firmEmail", homepage.firmEmail)}
        />
      </fieldset>
    </SectionForm>
  );
}

const PHOTO_ACCEPT = "image/jpeg,image/png,image/webp";

export function PhotoForm({
  associationId,
  photo,
}: {
  associationId: string;
  photo: { src: string; altText: string } | null;
}) {
  const [state, action] = useActionState(async (_previous: RecordFormState, form: FormData): Promise<RecordFormState> => {
    const file = form.get("photo");
    const altText = String(form.get("altText") ?? "");
    const values = { altText };
    const chosen = file instanceof File && file.size > 0 ? file : null;
    if (!chosen && !photo) return { problem: "Choose a photo to upload.", values };
    if (!altText.trim()) return { problem: "Describe the photo for people who can't see it.", values };
    if (chosen && chosen.size > MAX_PHOTO_BYTES) {
      return { problem: `The photo must be at most ${MAX_PHOTO_BYTES / (1024 * 1024)} MB.`, values };
    }

    let uploadId: string | undefined;
    if (chosen) {
      // Straight to Storage through a one-time address; the server then checks it (D-123).
      const upload = await beginPhotoUploadAction(associationId);
      const response = await fetch(upload.url, {
        method: "PUT",
        headers: { "Content-Type": chosen.type || "application/octet-stream" },
        body: chosen,
      }).catch(() => null);
      if (!response?.ok) return { problem: "The photo didn't upload. Check your connection and try again.", values };
      uploadId = upload.uploadId;
    }
    return setHomepagePhotoAction(associationId, { uploadId, altText });
  }, EMPTY);
  const [removal, remove] = useActionState(() => removeHomepagePhotoAction(associationId), EMPTY);

  return (
    <>
      {photo && (
        <figure className="mb-6">
          {/* The Workspace's own copy, served only to this Association's Managers. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={photo.src} alt={photo.altText} className="aspect-[16/9] w-full max-w-xl rounded-md object-cover" />
          <figcaption className="mt-2 max-w-xl text-muted-foreground">
            Read aloud as: &ldquo;{photo.altText}&rdquo;
          </figcaption>
        </figure>
      )}
      <form action={action} noValidate>
        <FormProblem message={state.problem} />
        <Field
          label={photo ? "Replace the photo (optional)" : "Photo"}
          hint={`A JPEG, PNG or WebP image of at most ${MAX_PHOTO_BYTES / (1024 * 1024)} MB. It is shown wide, about twice as wide as it is tall.`}
          name="photo"
          type="file"
          accept={PHOTO_ACCEPT}
          className="[&_input]:text-base"
        />
        <TextAreaField
          label="Describe the photo"
          hint="Read aloud by screen readers in its place. For example: The north lake at sunset, seen from the clubhouse."
          name="altText"
          rows={2}
          defaultValue={state.values?.altText ?? photo?.altText ?? ""}
          required
        />
        <SubmitButton>{photo ? "Save photo" : "Upload photo"}</SubmitButton>
        <SavedStatus message={state.saved} />
      </form>
      {photo && (
        <form action={remove} className="mt-6">
          <FormProblem message={removal.problem} />
          <button type="submit" className="font-semibold text-problem underline underline-offset-4">
            Remove the photo from the homepage
          </button>
        </form>
      )}
      {/* Outside the form, which goes once the photo has. */}
      <SavedStatus message={removal.saved} />
    </>
  );
}
