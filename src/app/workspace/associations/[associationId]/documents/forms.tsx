"use client";

import { useActionState, useState } from "react";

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
import {
  certificateKindsFor,
  hasExpiry,
  hasFiscalYear,
  isDirectorCertifications,
  sectionInfo,
  takesAmendments,
  noneAnswerLabel,
  noneAnswersFor,
  uploadSectionsFor,
  type CertificateKind,
  type UploadSection,
} from "@/lib/association-documents";
import type { GoverningChapter } from "@/server/associations/governing-chapter";
import { MAX_FILE_BYTES } from "@/server/files/file-types";
import type { FormState } from "../act";
import { RedactionChecklist } from "../redaction-checklist";
import { EMPTY, typed, useRoundedAction } from "../rounded-action";
import { withUploadedFile } from "@/components/upload-file";
import {
  addAmendmentAction,
  addCertificateAction,
  addDirectorAction,
  addDocumentAction,
  addPreviousWebsiteBidListAction,
  adoptRetentionDraftAction,
  beginDocumentUploadAction,
  confirmNoneAction,
  directorLeftAction,
  dutyNotDoneAction,
  publishBatchAction,
  publishDocumentAction,
  refileDocumentAction,
  removeDocumentAction,
  replaceDocumentAction,
  saveRetentionDraftAction,
  sortUnsortedAction,
  tickDutyAction,
  uploadSeveralAction,
} from "./actions";

/**
 * Uploading an Association document, Publishing it after the redaction
 * confirmation, keeping it current with Replace, Add amendment and Remove from
 * Owner Area, and confirming "None as of" for an empty section (D-085, D-087,
 * D-088, D-094, D-100), or a condominium's "None exists" or "Not applicable"
 * with a reason (D-266). The sections and checklist follow the chapter. Budgets and financial reports are uploaded for a fiscal
 * year (D-098); director certificates are added from a director's entry
 * (D-093); copy-or-notice duties are ticked done (D-097). The retention rules
 * record the Board's adoption, whether uploaded or made from the app's draft
 * (D-090).
 */

const MEGABYTES = MAX_FILE_BYTES / (1024 * 1024);

/** Sends the posted copy and the original, if chosen, to quarantine, then runs the action with their upload ids. */
function withDocumentFiles(
  associationId: string,
  form: FormData,
  action: (form: FormData) => Promise<FormState>,
): Promise<FormState> {
  const begin = () => beginDocumentUploadAction(associationId);
  return withUploadedFile(form, { fileField: "postedFile", uploadField: "postedUploadId", what: "The posted copy", begin }, (posted) =>
    withUploadedFile(posted, { fileField: "originalFile", uploadField: "originalUploadId", what: "The original", begin }, action),
  );
}

/** The Board's adoption of the retention rules (D-090): the day it adopted them and the typed director. */
function AdoptionFields({ state, dateName }: { state: FormState; dateName: string }) {
  return (
    <>
      <Field
        label="Adopted by the Board on"
        hint="The day the Board adopted these rules. Owners see it."
        name={dateName}
        type="date"
        className="max-w-xs [&_input]:w-56"
        defaultValue={typed(state, dateName, null)}
        required
      />
      <Field
        label="Director confirming the adoption"
        hint="Typed, not a director login: the director who confirms the Board adopted these rules. Recorded here; owners never see it."
        name="adoptionDirector"
        autoComplete="off"
        className="[&_input]:max-w-md"
        defaultValue={typed(state, "adoptionDirector", null)}
        required
      />
    </>
  );
}

/**
 * What every version of a document carries: its title, its own date, an
 * insurance policy's expiry, the retention rules' adoption, the posted copy and
 * the optional original.
 */
function VersionFields({
  state,
  title,
  titleHint,
  expiry,
  adoption = false,
  dateLabel = "Document date",
  dateHint = "When the document took effect, was adopted or was recorded. Owners see it.",
  controlledTitle,
  sortedFile,
  fixed = false,
  recording = false,
}: {
  state: FormState;
  title?: string;
  titleHint: string;
  /** "always": the upload form, where the section is chosen; "policy": an insurance policy; "never". */
  expiry: "always" | "policy" | "never";
  /** The retention rules: the document date is the Board's adoption, with the director confirming it. */
  adoption?: boolean;
  dateLabel?: string;
  dateHint?: string;
  /** A title that follows another choice until it is typed in: controlled by the form. */
  controlledTitle?: { value: string; onChange: (value: string) => void };
  /** Sorting an Unsorted file (D-141): the file is the posted copy, unless a redacted one is chosen. */
  sortedFile?: { isPdf: boolean };
  /** A list of bids from the previous website: the date bidding closed sets the title and date (D-145). */
  fixed?: boolean;
  /** A meeting recording: posted as a link, or a file of any type, with no separate original (D-265). */
  recording?: boolean;
}) {
  return (
    <>
      {!fixed && (
        <Field
          label="Title"
          hint={titleHint}
          name="title"
          autoComplete="off"
          className="[&_input]:max-w-xl"
          {...(controlledTitle
            ? { value: controlledTitle.value, onChange: (event) => controlledTitle.onChange(event.target.value) }
            : { defaultValue: typed(state, "title", title) })}
          required
        />
      )}
      {fixed ? null : adoption ? (
        <AdoptionFields state={state} dateName="documentDate" />
      ) : (
        <Field
          label={dateLabel}
          hint={dateHint}
          name="documentDate"
          type="date"
          className="max-w-xs [&_input]:w-56"
          defaultValue={typed(state, "documentDate", null)}
          required
        />
      )}
      {expiry !== "never" && !adoption && (
        <Field
          label={expiry === "always" ? "Expiry date (insurance policies only)" : "Expiry date"}
          hint={
            expiry === "always"
              ? "For an insurance policy, the last day it covers. The section checklist shows it as out of date after that day. Leave it empty for any other document."
              : "The last day the policy covers. The section checklist shows it as out of date after that day."
          }
          name="expiresOn"
          type="date"
          className="max-w-xs [&_input]:w-56"
          defaultValue={typed(state, "expiresOn", null)}
          required={expiry === "policy"}
        />
      )}
      {recording && !sortedFile ? (
        <>
          <Field
            label="Link to the recording"
            hint="Where owners watch it, such as on a video platform. Or upload its file below instead."
            name="postedLink"
            type="url"
            inputMode="url"
            autoComplete="off"
            className="[&_input]:max-w-xl"
            defaultValue={typed(state, "postedLink", null)}
          />
          <Field
            label="Recording file"
            hint={`Or the recording itself: any file type, at most ${MEGABYTES} MB. Give a link or a file, not both. If anything on the redaction checklist is said aloud in it, edit it out first.`}
            name="postedFile"
            type="file"
          />
        </>
      ) : sortedFile ? (
        <Field
          label={sortedFile.isPdf ? "Redacted posted copy (optional)" : "Posted copy"}
          hint={
            sortedFile.isPdf
              ? `Only if this file holds anything on the (5)(g) list: a redacted PDF of at most ${MEGABYTES} MB, posted in its place. This file then stays in the Workspace as the original. The app never redacts.`
              : `This file isn't a PDF, so choose a PDF of it, at most ${MEGABYTES} MB: what owners will download. Redact anything on the (5)(g) list in it first. This file stays in the Workspace as the original.`
          }
          name="postedFile"
          type="file"
          accept="application/pdf"
          required={!sortedFile.isPdf}
        />
      ) : (
        <>
          <Field
            label="Posted copy"
            hint={`A PDF of at most ${MEGABYTES} MB: what owners will download. If the document holds anything on the (5)(g) list, redact it in this copy first; the app never redacts.`}
            name="postedFile"
            type="file"
            accept="application/pdf"
            required
          />
          <Field
            label="Original (optional)"
            hint={`Only if the posted copy was redacted: the unredacted original, any file type, at most ${MEGABYTES} MB. It stays in the Workspace and is never posted.`}
            name="originalFile"
            type="file"
          />
        </>
      )}
    </>
  );
}

export function UploadDocumentForm({
  associationId,
  chapter,
  section,
  fiscalYears,
  currentFiscalYear,
}: {
  associationId: string;
  chapter: GoverningChapter;
  section?: UploadSection;
  /** The fiscal years a budget or financial report can be for, newest first, labelled with their months. */
  fiscalYears: readonly { value: string; label: string }[];
  currentFiscalYear: number;
}) {
  const [state, action] = useRoundedAction((previous: FormState, form: FormData) =>
    withDocumentFiles(associationId, form, (both) => addDocumentAction(associationId, previous, both)),
  );
  const [chosen, setChosen] = useState(typed(state, "section", section ?? ""));
  const fiscal = hasFiscalYear(chosen as UploadSection) ? (chosen as "budgets" | "financial_reports") : null;
  return (
    <form action={action} aria-labelledby="upload-heading" noValidate>
      <FormProblem message={state.problem} />
      <div key={state.round}>
        <SelectField
          label="Section"
          hint="Each document belongs to exactly one section. To add an amendment to the articles, bylaws or declaration, open the base document and use Add amendment. Director certificates are added from each director's entry."
          name="section"
          defaultValue={typed(state, "section", section ?? "")}
          onChange={(event) => setChosen(event.target.value)}
          options={[
            { value: "", label: "Choose a section" },
            ...uploadSectionsFor(chapter).filter((info) => !isDirectorCertifications(info.section)).map((info) => ({
              value: info.section,
              label: info.citation ? `${info.heading} (${info.citation})` : info.heading,
            })),
          ]}
          required
        />
        {fiscal && (
          <>
            <SelectField
              label="Fiscal year"
              hint={
                fiscal === "budgets"
                  ? "The fiscal year the budget is for. Each year's budget is a document of its own."
                  : "The fiscal year the report covers. Each year's report is a document of its own."
              }
              name="fiscalYear"
              defaultValue={typed(
                state,
                "fiscalYear",
                String(fiscal === "budgets" ? currentFiscalYear : currentFiscalYear - 1),
              )}
              options={fiscalYears}
              required
            />
            {fiscal === "budgets" && (
              <CheckboxField
                label="Proposed budget, not yet adopted"
                hint="Owners see it as “Proposed” with its year until you upload and publish the adopted budget for that year."
                name="proposed"
                value="yes"
                defaultChecked={typed(state, "proposed", null) === "yes"}
              />
            )}
          </>
        )}
        <VersionFields
          state={state}
          titleHint="As owners will see it, such as “Declaration of Covenants, Conditions and Restrictions”."
          expiry="always"
          adoption={chosen === "retention_rules"}
          recording={chosen === "recordings"}
        />
      </div>
      <p className="mb-6 max-w-prose">Uploading doesn&apos;t publish. You&apos;ll publish it on the next screen.</p>
      <SubmitButton>Upload document</SubmitButton>
    </form>
  );
}

/**
 * A list of bids received within the past year, brought across from the previous
 * website, into section e (D-145): the date bidding closed and the files. The app
 * titles it from the date, and it leaves the Owner Area 12 months after it.
 */
export function PreviousWebsiteBidListForm({ associationId, today }: { associationId: string; today: string }) {
  const [state, action] = useRoundedAction((previous: FormState, form: FormData) =>
    withDocumentFiles(associationId, form, (both) => addPreviousWebsiteBidListAction(associationId, previous, both)),
  );
  return (
    <form action={action} aria-labelledby="previous-bid-list-heading" noValidate>
      <FormProblem message={state.problem} />
      <div key={state.round}>
        <Field
          label="Bidding closed on"
          hint="The date bidding closed for the bids on the list. Owners see it as “Bids received (from the previous website), bidding closed <date>” until 12 months after that date."
          name="biddingClosedOn"
          type="date"
          max={today}
          className="max-w-xs [&_input]:w-56"
          defaultValue={typed(state, "biddingClosedOn", null)}
          required
        />
        <VersionFields state={state} titleHint="" expiry="never" fixed />
      </div>
      <p className="mb-6 max-w-prose">Uploading doesn&apos;t publish. You&apos;ll publish it on the next screen.</p>
      <SubmitButton>Upload list of bids</SubmitButton>
    </form>
  );
}

/** Replace (D-087): a new version, for a wrong file, a restated document, new rules or a renewed policy. */
export function ReplaceDocumentForm({
  associationId,
  documentId,
  title,
  policy,
  adoption,
  fixed = false,
  recording = false,
}: {
  associationId: string;
  documentId: string;
  title: string;
  policy: boolean;
  /** The retention rules: each new version records the Board's adoption (D-090). */
  adoption: boolean;
  /** A list of bids from the previous website: its title and date stay as they are (D-145). */
  fixed?: boolean;
  /** A meeting recording: a new version is a link, or a file of any type (D-265). */
  recording?: boolean;
}) {
  const [state, action] = useRoundedAction((previous: FormState, form: FormData) =>
    withDocumentFiles(associationId, form, (both) => replaceDocumentAction(associationId, documentId, previous, both)),
  );
  return (
    <form action={action} aria-labelledby="replace-heading" noValidate>
      <FormProblem message={state.problem} />
      <div key={state.round}>
        <VersionFields
          state={state}
          title={title}
          titleHint="As owners will see it. Change it if the new version is titled differently, such as a restated document."
          expiry={policy ? "policy" : "never"}
          adoption={adoption}
          fixed={fixed}
          recording={recording}
        />
      </div>
      <p className="mb-6 max-w-prose">
        Replacing doesn&apos;t publish. Owners keep seeing the current version until you publish the new one; after
        that they see only the new one, marked &ldquo;Updated&rdquo;.
      </p>
      <SubmitButton>Upload new version</SubmitButton>
    </form>
  );
}

/** Add amendment (D-087): an amendment of its own, filed under this base document. */
export function AddAmendmentForm({ associationId, baseDocumentId }: { associationId: string; baseDocumentId: string }) {
  const [state, action] = useRoundedAction((previous: FormState, form: FormData) =>
    withDocumentFiles(associationId, form, (both) => addAmendmentAction(associationId, baseDocumentId, previous, both)),
  );
  return (
    <form action={action} aria-labelledby="amendment-heading" noValidate>
      <FormProblem message={state.problem} />
      <div key={state.round}>
        <VersionFields
          state={state}
          titleHint="As owners will see it, such as “Second Amendment to the Bylaws”."
          expiry="never"
        />
      </div>
      <p className="mb-6 max-w-prose">Uploading doesn&apos;t publish. You&apos;ll publish the amendment on the next screen.</p>
      <SubmitButton>Add amendment</SubmitButton>
    </form>
  );
}

/** Remove from Owner Area (D-087): with a reason, recorded; the document and its versions stay here. */
export function RemoveFromOwnerAreaForm({ associationId, documentId }: { associationId: string; documentId: string }) {
  const [state, action] = useRoundedAction(removeDocumentAction.bind(null, associationId, documentId));
  return (
    <form action={action} aria-labelledby="remove-heading" noValidate>
      <FormProblem message={state.problem} />
      <div key={state.round}>
        <TextAreaField
          label="Reason"
          hint="Why it is coming out of the Owner Area. It is recorded here and never shown to owners."
          name="reason"
          defaultValue={typed(state, "reason", null)}
          rows={3}
          required
        />
      </div>
      <SubmitButton>Remove from the Owner Area</SubmitButton>
      <SavedStatus message={state.saved} />
    </form>
  );
}

/** Re-files a document filed outside the catalog into one of the sections offered (D-260). */
export function RefileDocumentForm({
  associationId,
  documentId,
  sections,
}: {
  associationId: string;
  documentId: string;
  sections: readonly { value: string; label: string }[];
}) {
  const [state, action] = useRoundedAction(refileDocumentAction.bind(null, associationId, documentId));
  return (
    <form action={action} aria-labelledby="refile-heading" noValidate>
      <FormProblem message={state.problem} />
      <div key={state.round}>
        <SelectField
          label="Section"
          hint="Its versions and publish records stay as they are. If it is published, owners see it under the new heading at once."
          name="section"
          defaultValue={typed(state, "section", "")}
          required
          options={[{ value: "", label: "Choose a section" }, ...sections]}
        />
      </div>
      <SubmitButton>Re-file the document</SubmitButton>
    </form>
  );
}

function AuthorisingDirectorField({ state }: { state: FormState }) {
  return (
    <Field
      label="Authorising director"
      hint="The director who authorised publishing, typed as they sign. It is recorded with the Publish and never shown to owners."
      name="authorisingDirector"
      autoComplete="off"
      defaultValue={typed(state, "authorisingDirector", null)}
      required
    />
  );
}

export function PublishDocumentForm({
  associationId,
  documentId,
  chapter,
}: {
  associationId: string;
  documentId: string;
  chapter: GoverningChapter;
}) {
  const [state, action] = useRoundedAction(publishDocumentAction.bind(null, associationId, documentId));
  return (
    <form action={action} aria-label="Publish to the Owner Area" noValidate>
      <FormProblem message={state.problem} />
      <div key={state.round}>
        <RedactionChecklist state={state} chapter={chapter} />
        <AuthorisingDirectorField state={state} />
      </div>
      <SubmitButton>Publish to the Owner Area</SubmitButton>
      <SavedStatus message={state.saved} />
    </form>
  );
}

export function ConfirmNoneForm({
  associationId,
  chapter,
  section,
  heading,
}: {
  associationId: string;
  chapter: GoverningChapter;
  section: UploadSection;
  heading: string;
}) {
  const [state, action] = useRoundedAction(confirmNoneAction.bind(null, associationId, section));
  if (chapter !== "718") {
    return (
      <form action={action} aria-label={`Confirm none for ${heading}`} noValidate className="mt-3">
        <FormProblem message={state.problem} />
        <p className="mb-3 max-w-prose text-muted-foreground">
          If the Association has nothing to post here, confirm it: owners see “None as of” today&apos;s date instead of
          “Not yet posted”.
        </p>
        <SubmitButton className="px-4 py-2 text-base">Confirm none as of today</SubmitButton>
        <SavedStatus message={state.saved} />
      </form>
    );
  }
  // A condominium answers "None exists" or "Not applicable", with a reason (D-266).
  return (
    <form action={action} aria-label={`Nothing to post in ${heading}`} noValidate className="mt-3">
      <FormProblem message={state.problem} />
      <p className="mb-3 max-w-prose text-muted-foreground">
        If the Association has nothing to post here, say why: owners see your answer and reason, with today&apos;s date,
        instead of “Not yet posted”. Confirm it again every 12 months.
      </p>
      <div key={state.round}>
        <RadioGroupField
          legend="Answer"
          name="answer"
          defaultValue={typed(state, "answer", null)}
          options={noneAnswersFor(chapter).map((answer) => ({ value: answer, label: noneAnswerLabel(answer) }))}
          required
        />
        <TextAreaField
          label="Reason"
          hint="Shown to owners, such as “No construction is ongoing or planned” or “The buildings are under three stories”."
          name="reason"
          defaultValue={typed(state, "reason", null)}
          rows={2}
          required
        />
      </div>
      <SubmitButton className="px-4 py-2 text-base">Confirm as of today</SubmitButton>
      <SavedStatus message={state.saved} />
    </form>
  );
}

/** A director's entry for Director certifications (D-093). */
export function AddDirectorForm({ associationId, chapter }: { associationId: string; chapter: GoverningChapter }) {
  const [state, action] = useRoundedAction(addDirectorAction.bind(null, associationId));
  return (
    <form action={action} aria-labelledby="add-director-heading" noValidate>
      <FormProblem message={state.problem} />
      <div key={state.round}>
        <Field
          label="Director's name"
          name="directorName"
          autoComplete="off"
          className="[&_input]:max-w-md"
          defaultValue={typed(state, "directorName", null)}
          required
        />
        <RadioGroupField
          legend="How did they join the Board?"
          name="tookOfficeBy"
          defaultValue={typed(state, "tookOfficeBy", "elected")}
          options={[
            { value: "elected", label: "Elected" },
            { value: "appointed", label: "Appointed" },
          ]}
          required
        />
        <Field
          label="Date elected or appointed"
          hint={
            chapter === "718"
              ? "Their written certification and education certificate are due 90 days after it (§ 718.112(2)(d)5.b.)."
              : "Their education certificate is due 90 days after it (§ 720.3033(1)(a))."
          }
          name="tookOfficeOn"
          type="date"
          className="max-w-xs [&_input]:w-56"
          defaultValue={typed(state, "tookOfficeOn", null)}
          required
        />
      </div>
      <SubmitButton>Add director</SubmitButton>
    </form>
  );
}

/**
 * A certificate added to a director's entry: the education certificate or a
 * continuing-education one (D-093; L-27), or a condominium director's written
 * certification (D-282).
 */
export function AddCertificateForm({
  associationId,
  directorEntryId,
  directorName,
  chapter,
}: {
  associationId: string;
  directorEntryId: string;
  directorName: string;
  chapter: GoverningChapter;
}) {
  const [state, action] = useRoundedAction((previous: FormState, form: FormData) =>
    withDocumentFiles(associationId, form, (both) => addCertificateAction(associationId, directorEntryId, previous, both)),
  );
  const kinds = certificateKindsFor(chapter);
  const titleFor = (chosen: CertificateKind) =>
    chosen === "education"
      ? `${directorName}: director education certificate`
      : chosen === "written_certification"
        ? `${directorName}: director written certification`
        : `${directorName}: continuing-education certificate`;
  const [kind, setKind] = useState<CertificateKind>(
    kinds.find((option) => option.kind === typed(state, "certificateKind", null))?.kind ?? kinds[0]!.kind,
  );
  // The title follows the kind until the Manager types their own.
  const [title, setTitle] = useState<string | null>(null);
  return (
    <form action={action} aria-labelledby="certificate-heading" noValidate>
      <FormProblem message={state.problem} />
      <div key={state.round}>
        <fieldset className="mb-5">
          <legend className="font-semibold">Which certificate?</legend>
          <div className="mt-2 space-y-3">
            {kinds.map((option) => (
              <label key={option.kind} className="flex items-start gap-3">
                <input
                  type="radio"
                  name="certificateKind"
                  value={option.kind}
                  defaultChecked={kind === option.kind}
                  onChange={() => setKind(option.kind)}
                  className="mt-1 size-6 shrink-0 accent-primary"
                />
                <span>
                  <span className="font-semibold">{option.label}</span>
                  <span className="block text-muted-foreground">{option.hint}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <VersionFields
          state={state}
          titleHint="As owners will see it."
          expiry="never"
          dateLabel={kind === "written_certification" ? "Date signed" : "Completion date"}
          dateHint={
            kind === "written_certification"
              ? "The day the director signed the written certification. Owners see it."
              : "The day the director completed the course, as the certificate shows. Owners see it."
          }
          controlledTitle={{ value: title ?? state.values?.title ?? titleFor(kind), onChange: setTitle }}
        />
      </div>
      <p className="mb-6 max-w-prose">Adding doesn&apos;t publish. You&apos;ll publish the certificate on the next screen.</p>
      <SubmitButton>Add certificate</SubmitButton>
    </form>
  );
}

/** Marks a director "no longer serving" (D-093). */
export function DirectorLeftForm({ associationId, directorEntryId }: { associationId: string; directorEntryId: string }) {
  const [state, action] = useRoundedAction(directorLeftAction.bind(null, associationId, directorEntryId));
  return (
    <form action={action} aria-labelledby="left-heading" noValidate>
      <FormProblem message={state.problem} />
      <div key={state.round}>
        <Field
          label="Last day they served"
          name="leftOn"
          type="date"
          className="max-w-xs [&_input]:w-56"
          defaultValue={typed(state, "leftOn", null)}
          required
        />
      </div>
      <SubmitButton>Mark no longer serving</SubmitButton>
      <SavedStatus message={state.saved} />
    </form>
  );
}

/**
 * Ticks a copy-or-notice duty "done on <date>" (D-097). A condominium's
 * financial report delivery is ticked with its signed affidavit (§ 718.111(13);
 * D-283): Published under Affidavits while the site is live, with the (c)5
 * confirmation and the authorising director, or saved there unpublished before
 * launch.
 */
export function TickDutyForm({
  associationId,
  documentId,
  title,
  today,
  affidavit = null,
}: {
  associationId: string;
  documentId: string;
  title: string;
  /** YYYY-MM-DD, the default date. */
  today: string;
  /** Set when ticking takes the delivery affidavit. */
  affidavit?: { chapter: GoverningChapter; live: boolean; authorisingDirector: string | null } | null;
}) {
  const [state, action] = useRoundedAction((previous: FormState, form: FormData) =>
    withUploadedFile(
      form,
      {
        fileField: "affidavitFile",
        uploadField: "affidavitUploadId",
        what: "The affidavit",
        begin: () => beginDocumentUploadAction(associationId),
      },
      (prepared) => tickDutyAction(associationId, documentId, previous, prepared),
    ),
  );
  if (!affidavit) {
    return (
      <form action={action} aria-label={`Tick done: ${title}`} noValidate className="flex flex-wrap items-end gap-x-4">
        <FormProblem message={state.problem} />
        <div key={state.round}>
          <Field
            label="Done on"
            name="doneOn"
            type="date"
            className="mb-3 max-w-xs [&_input]:w-48"
            defaultValue={typed(state, "doneOn", today)}
            required
          />
        </div>
        <SubmitButton className="mb-3 px-4 py-2 text-base">Tick done</SubmitButton>
        <SavedStatus message={state.saved} />
      </form>
    );
  }
  return (
    <form action={action} aria-label={`Tick done: ${title}`} noValidate>
      <FormProblem message={state.problem} />
      <div key={state.round}>
        <Field
          label="Done on"
          hint="The day the copies or notices went to the Unit Owners."
          name="doneOn"
          type="date"
          className="max-w-xs [&_input]:w-48"
          defaultValue={typed(state, "doneOn", today)}
          required
        />
        <Field
          label="Signed delivery affidavit"
          hint={`A PDF of at most ${MEGABYTES} MB, executed by an officer or director (§ 718.111(13)). ${
            affidavit.live
              ? "Published to the Owner Area under Affidavits as you tick (§ 718.111(12)(g)2.r)."
              : "Saved under Affidavits. Publish it once the site has launched."
          }`}
          name="affidavitFile"
          type="file"
          accept="application/pdf"
          required
        />
        <Field
          label="Date signed"
          hint="The day the affidavit was signed. Owners see it as the document's date."
          name="signedOn"
          type="date"
          max={today}
          className="max-w-xs [&_input]:w-48"
          defaultValue={typed(state, "signedOn", "")}
          required
        />
        {affidavit.live && (
          <>
            <RedactionChecklist state={state} chapter={affidavit.chapter} />
            <Field
              label="Authorising director"
              hint="The director who authorised posting it, typed as they sign. It is recorded with the Publish and never shown to owners."
              name="authorisingDirector"
              autoComplete="off"
              defaultValue={typed(state, "authorisingDirector", affidavit.authorisingDirector)}
              required
            />
          </>
        )}
      </div>
      <SubmitButton>{affidavit.live ? "Tick done and publish affidavit" : "Tick done and save affidavit"}</SubmitButton>
      <SavedStatus message={state.saved} />
    </form>
  );
}

/** Closes an overdue copy-or-notice duty as Not done, with the reason (D-135). Folded away until opened. */
export function DutyNotDoneForm({ associationId, documentId, title }: { associationId: string; documentId: string; title: string }) {
  const [state, action] = useActionState(dutyNotDoneAction.bind(null, associationId, documentId), EMPTY);
  return (
    <details className="mt-2" open={state.problem !== null || undefined}>
      <summary className="cursor-pointer underline underline-offset-4">Not done</summary>
      <form action={action} aria-label={`Not done: ${title}`} className="mt-3" noValidate>
        <FormProblem message={state.problem} />
        <TextAreaField
          label="Why it wasn't done"
          hint="Kept on the document as the record."
          name="reason"
          rows={2}
          defaultValue={typed(state, "reason", null)}
          required
        />
        <SubmitButton>Close as Not done</SubmitButton>
        <SavedStatus message={state.saved} />
      </form>
    </details>
  );
}

/** Edits and saves the retention rules draft (D-090): plain text, paragraphs separated by a blank line. */
export function RetentionDraftForm({ associationId, body }: { associationId: string; body: string }) {
  const [state, action] = useRoundedAction(saveRetentionDraftAction.bind(null, associationId));
  return (
    <form action={action} aria-labelledby="draft-heading" noValidate>
      <FormProblem message={state.problem} />
      <div key={state.round}>
        <TextAreaField
          label="Draft rules"
          hint="Plain text. Leave a blank line between paragraphs. The app adds the title and, once the Board adopts it, the date it did."
          name="body"
          defaultValue={typed(state, "body", body)}
          rows={24}
          required
        />
      </div>
      <SubmitButton>Save draft</SubmitButton>
      <SavedStatus message={state.saved} />
    </form>
  );
}

/** Records the Board's adoption of the saved draft; the app makes the rules from it (D-090). */
export function AdoptRetentionDraftForm({ associationId, draftId }: { associationId: string; draftId: string }) {
  const [state, action] = useRoundedAction(adoptRetentionDraftAction.bind(null, associationId, draftId));
  return (
    <form action={action} aria-labelledby="adopt-heading" noValidate>
      <FormProblem message={state.problem} />
      <div key={state.round}>
        <AdoptionFields state={state} dateName="adoptedOn" />
      </div>
      <p className="mb-6 max-w-prose">
        Recording the adoption doesn&apos;t publish. You&apos;ll publish the rules on the next screen.
      </p>
      <SubmitButton>Record the adoption</SubmitButton>
    </form>
  );
}

/**
 * Upload several (D-141): each chosen file goes from the browser to its own
 * one-time address in quarantine, then the action puts them all in the
 * Unsorted tray.
 */
export function UploadSeveralForm({ associationId, maxFiles }: { associationId: string; maxFiles: number }) {
  const [state, action] = useRoundedAction(async (previous: FormState, form: FormData): Promise<FormState> => {
    const chosen = form.getAll("files").filter((file): file is File => file instanceof File && file.size > 0);
    form.delete("files");
    if (chosen.length === 0) return { problem: "Choose the files to upload." };
    if (chosen.length > maxFiles) return { problem: `Upload at most ${maxFiles} files at a time.` };
    const tooBig = chosen.find((file) => file.size > MAX_FILE_BYTES);
    if (tooBig) return { problem: `“${tooBig.name}” is too big: each file must be at most ${MEGABYTES} MB.` };
    for (const file of chosen) {
      const upload = await beginDocumentUploadAction(associationId);
      const response = await fetch(upload.url, {
        method: "PUT",
        headers: { "Content-Type": file.type || "application/octet-stream" },
        body: file,
      }).catch(() => null);
      if (!response?.ok) return { problem: `“${file.name}” didn't upload. Check your connection and try again.` };
      form.append("uploadId", upload.uploadId);
      form.append("uploadName", file.name);
    }
    return uploadSeveralAction(associationId, previous, form);
  });
  return (
    <form action={action} aria-labelledby="upload-several-heading" noValidate>
      <FormProblem message={state.problem} />
      <div key={state.round}>
        <Field
          label="Files"
          hint={`Up to ${maxFiles} files, any type, each at most ${MEGABYTES} MB. They go into Unsorted, which only Managers see.`}
          name="files"
          type="file"
          multiple
          required
        />
      </div>
      <SubmitButton>Upload to Unsorted</SubmitButton>
      <SavedStatus message={state.saved} />
    </form>
  );
}

/** A base document in a–c that an amendment can be filed under. */
export interface BaseChoice {
  id: string;
  section: UploadSection;
  title: string;
}

/**
 * Sorting an Unsorted file (D-141): one section, as a base document, an
 * amendment, a fiscal year's budget or report, or a director's certificate,
 * with its title and its own date. Nothing is chosen for the Manager.
 */
export function SortUnsortedForm({
  associationId,
  chapter,
  unsortedFileId,
  isPdf,
  bases,
  directors,
  fiscalYears,
  currentFiscalYear,
}: {
  associationId: string;
  chapter: GoverningChapter;
  unsortedFileId: string;
  isPdf: boolean;
  bases: readonly BaseChoice[];
  /** Serving directors' entries. */
  directors: readonly { id: string; directorName: string }[];
  fiscalYears: readonly { value: string; label: string }[];
  currentFiscalYear: number;
}) {
  const [state, action] = useRoundedAction((previous: FormState, form: FormData) =>
    withDocumentFiles(associationId, form, (both) => sortUnsortedAction(associationId, unsortedFileId, previous, both)),
  );
  const [chosen, setChosen] = useState(typed(state, "section", ""));
  const [kind, setKind] = useState(typed(state, "kind", "base"));
  const section = chosen ? (chosen as UploadSection) : null;
  const fiscal = section && hasFiscalYear(section) ? section : null;
  const amendable = section !== null && takesAmendments(section);
  const sectionBases = bases.filter((base) => base.section === section);
  return (
    <form action={action} aria-labelledby="sort-heading" noValidate>
      <FormProblem message={state.problem} />
      <div key={state.round}>
        <SelectField
          label="Section"
          hint="The one section this document belongs in. Choose it yourself: the app never suggests one."
          name="section"
          defaultValue={typed(state, "section", "")}
          onChange={(event) => setChosen(event.target.value)}
          options={[
            { value: "", label: "Choose a section" },
            ...uploadSectionsFor(chapter).map((info) => ({
              value: info.section,
              label: info.citation ? `${info.heading} (${info.citation})` : info.heading,
            })),
          ]}
          required
        />
        {amendable && (
          <>
            <RadioGroupField
              legend="What is it?"
              name="kind"
              defaultValue={typed(state, "kind", "base")}
              onChange={(value) => setKind(value)}
              options={[
                { value: "base", label: `The ${sectionInfo(section, chapter).heading.toLowerCase()} itself` },
                { value: "amendment", label: "An amendment to it" },
              ]}
              required
            />
            {kind === "amendment" &&
              (sectionBases.length === 0 ? (
                <p className="mb-5 max-w-prose font-semibold text-problem">
                  There is no base document in {sectionInfo(section, chapter).heading} yet. Sort or upload it first, then file the
                  amendment under it.
                </p>
              ) : (
                <SelectField
                  label="Amends"
                  hint="The base document this amendment is filed under."
                  name="baseDocumentId"
                  defaultValue={typed(state, "baseDocumentId", sectionBases.length === 1 ? sectionBases[0]!.id : "")}
                  options={[
                    ...(sectionBases.length === 1 ? [] : [{ value: "", label: "Choose the base document" }]),
                    ...sectionBases.map((base) => ({ value: base.id, label: base.title })),
                  ]}
                  required
                />
              ))}
          </>
        )}
        {fiscal && (
          <>
            <SelectField
              label="Fiscal year"
              hint={
                fiscal === "budgets"
                  ? "The fiscal year the budget is for. Each year's budget is a document of its own."
                  : "The fiscal year the report covers. Each year's report is a document of its own."
              }
              name="fiscalYear"
              defaultValue={typed(state, "fiscalYear", String(fiscal === "budgets" ? currentFiscalYear : currentFiscalYear - 1))}
              options={fiscalYears}
              required
            />
            {fiscal === "budgets" && (
              <CheckboxField
                label="Proposed budget, not yet adopted"
                hint="Owners see it as “Proposed” with its year until you upload and publish the adopted budget for that year."
                name="proposed"
                value="yes"
                defaultChecked={typed(state, "proposed", null) === "yes"}
              />
            )}
          </>
        )}
        {section && isDirectorCertifications(section) && (
          <>
            {directors.length === 0 ? (
              <p className="mb-5 max-w-prose font-semibold text-problem">
                No director has an entry yet. Add the director under Director certifications first.
              </p>
            ) : (
              <SelectField
                label="Director"
                hint="The serving director whose certificate this is."
                name="directorEntryId"
                defaultValue={typed(state, "directorEntryId", "")}
                options={[
                  { value: "", label: "Choose the director" },
                  ...directors.map((director) => ({ value: director.id, label: director.directorName })),
                ]}
                required
              />
            )}
            <RadioGroupField
              legend="Which certificate?"
              name="certificateKind"
              defaultValue={typed(state, "certificateKind", "education")}
              options={certificateKindsFor(chapter).map((option) => ({ value: option.kind, label: option.label }))}
              required
            />
          </>
        )}
        <VersionFields
          state={state}
          titleHint="As owners will see it, such as “Declaration of Covenants, Conditions and Restrictions”."
          expiry={section && hasExpiry(section) ? "policy" : "never"}
          adoption={section === "retention_rules"}
          dateLabel={section && isDirectorCertifications(section) ? "Completion date" : undefined}
          sortedFile={{ isPdf }}
        />
      </div>
      <p className="mb-6 max-w-prose">Sorting doesn&apos;t publish. You&apos;ll publish the document on the next screen.</p>
      <SubmitButton>Sort into this section</SubmitButton>
    </form>
  );
}

/** A document the batch Publish screen lists (D-142). */
export interface BatchDocument {
  id: string;
  title: string;
  /** Its section and anything that places it there, as one line. */
  where: string;
  /** "Version 2: owners see version 1 until it is published", or null for a first Publish. */
  versionNote: string | null;
  accessibilityWarning: boolean;
}

/**
 * Batch Publish (D-142): every document waiting, by title and section, each
 * ticked until the Manager unticks it, with one (5)(g) confirmation and the
 * authorising director for all of them.
 */
export function PublishBatchForm({
  associationId,
  chapter,
  documents,
}: {
  associationId: string;
  chapter: GoverningChapter;
  documents: readonly BatchDocument[];
}) {
  const [state, action] = useRoundedAction(publishBatchAction.bind(null, associationId));
  const typedDocuments = state.values?.documentId;
  const ticked = typedDocuments === undefined ? null : new Set(typedDocuments.split("\n"));
  return (
    <form action={action} aria-labelledby="batch-heading" noValidate>
      <FormProblem message={state.problem} />
      <div key={state.round}>
        <fieldset className="mb-8">
          <legend className="text-lg font-semibold">Documents to publish</legend>
          <p className="mt-1 max-w-prose text-muted-foreground">
            Untick any you aren&apos;t publishing now. They stay here, unpublished.
          </p>
          <ul className="mt-3 space-y-3">
            {documents.map((document) => (
              <li key={document.id}>
                <label className="flex items-start gap-3">
                  <input
                    type="checkbox"
                    name="documentId"
                    value={document.id}
                    defaultChecked={ticked === null || ticked.has(document.id)}
                    className="mt-1 size-6 shrink-0 accent-primary"
                  />
                  <span>
                    <span className="font-semibold">{document.title}</span>
                    <span className="block text-muted-foreground">{document.where}</span>
                    {document.versionNote && <span className="block text-sm">{document.versionNote}</span>}
                    {document.accessibilityWarning && (
                      <span className="block text-sm font-semibold text-problem">
                        Accessibility warning: its posted copy may not be readable by everyone. It doesn&apos;t stop
                        publishing.
                      </span>
                    )}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
        <RedactionChecklist state={state} chapter={chapter} batch />
        <AuthorisingDirectorField state={state} />
      </div>
      <SubmitButton>Publish the ticked documents</SubmitButton>
      <SavedStatus message={state.saved} />
    </form>
  );
}
