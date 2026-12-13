"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { safeNext } from "@/lib/routing/next-path";
import { readBidForm } from "@/server/bid-requests/bid-form-data";
import { CommandRefused } from "@/server/commands/command";
import { withCookies } from "@/server/people/accept";
import { currentRequest } from "@/server/people/runtime";
import {
  beginEnrolment,
  completeEnrolment,
  resetPassword,
  signOut,
  verifySecondFactor,
  type Enrolment,
} from "@/server/people/sign-in";
import {
  changeSubdomain,
  checkDeparture,
  checkOwnDomain,
  connectOwnDomain,
  newOwnDomainProblem,
  newSubdomainProblem,
  recordDeparture,
  releaseOwnDomain,
  type Departure,
} from "@/server/staff-console/addresses";
import { getDatabase } from "@/server/db/database";
import { checkNewDemo, resetDemoFromConsole, setUpDemoFromConsole, type NewDemo } from "@/server/demo/reset";
import {
  changeGoverningChapter,
  checkChapterCorrection,
  checkNewAssociation,
  createAssociationWithManager,
  resendManagerInvitationFromConsole,
  type NewAssociation,
} from "@/server/staff-console/associations";
import {
  changeManagementFirm,
  checkFirmChange,
  resetManagerSecondFactor,
  type FirmChange,
} from "@/server/staff-console/managers";
import { recordReferralBid } from "@/server/staff-console/referral-bids";
import { answerNoFit } from "@/server/staff-console/referral-requests";
import { makeReferral } from "@/server/staff-console/referrals";
import { staffServices } from "@/server/staff-console/runtime";
import { requestStaffPasswordReset, signInStaff } from "@/server/staff-console/services";
import {
  acceptStaffInvitation,
  checkNewStaffInvitation,
  inviteStaffMember,
  resendStaffInvitation,
  withdrawStaffInvitation,
} from "@/server/staff-console/staff-invitations";
import { removeStaffMember, resetStaffSecondFactor } from "@/server/staff-console/staff-members";
import { requireStaff } from "./session";

/** What a Staff Console form shows after its action. */
export interface FormState {
  problem: string | null;
  enrolment?: Enrolment;
  /** What was typed, to put back after a problem. Never a password. */
  values?: Record<string, string>;
  /** Problems with single fields, shown beside them. */
  fieldProblems?: Record<string, string>;
  done?: string;
}

const text = (form: FormData, name: string) => String(form.get(name) ?? "");

function withNext(path: string, next: string | null): string {
  return next ? `${path}?next=${encodeURIComponent(next)}` : path;
}

// ---------------------------------------------------------------------------
// Signing in (D-126, D-164)
// ---------------------------------------------------------------------------

export async function signInAction(_previous: FormState, form: FormData): Promise<FormState> {
  const services = staffServices();
  const request = await currentRequest();
  const email = text(form, "email");
  const password = text(form, "password");
  const next = safeNext(text(form, "next"));

  const outcome = await signInStaff(services, request, { email, password });
  if (outcome.kind === "second-factor") redirect(withNext("/sign-in/code", next));
  if (outcome.kind !== "enrol") return { problem: outcome.message, values: { email } };

  // No authenticator yet: staff must enrol one before anything else (D-126).
  const enrolling = await beginEnrolment(services, withCookies(request, outcome.cookies), { password });
  if (enrolling.kind !== "enrolling") return { problem: enrolling.message, values: { email } };
  return { problem: null, enrolment: enrolling.enrolment };
}

export async function secondFactorAction(_previous: FormState, form: FormData): Promise<FormState> {
  const next = safeNext(text(form, "next"));
  const outcome = await verifySecondFactor(staffServices(), await currentRequest(), { code: text(form, "code") });
  if (outcome.kind === "signed-in") redirect(next ?? "/");
  if (outcome.kind === "start-again") redirect(withNext("/sign-in", next));
  return { problem: outcome.message };
}

export async function beginEnrolmentAction(_previous: FormState, form: FormData): Promise<FormState> {
  const outcome = await beginEnrolment(staffServices(), await currentRequest(), { password: text(form, "password") });
  if (outcome.kind !== "enrolling") return { problem: outcome.message };
  return { problem: null, enrolment: outcome.enrolment };
}

export async function completeEnrolmentAction(previous: FormState, form: FormData): Promise<FormState> {
  const next = safeNext(text(form, "next"));
  const outcome = await completeEnrolment(staffServices(), await currentRequest(), { code: text(form, "code") });
  if (outcome.kind === "enrolled") redirect(next ?? "/");
  return { problem: outcome.message, enrolment: previous.enrolment };
}

export async function signOutAction(): Promise<void> {
  const request = await currentRequest();
  await signOut(staffServices(), request.headers);
  redirect("/sign-in");
}

// ---------------------------------------------------------------------------
// A forgotten password (D-246)
// ---------------------------------------------------------------------------

export async function forgotPasswordAction(_previous: FormState, form: FormData): Promise<FormState> {
  const email = text(form, "email");
  const outcome = await requestStaffPasswordReset(staffServices(), await currentRequest(), { email });
  if (outcome.kind === "requested") return { problem: null, done: "requested" };
  return { problem: outcome.message, values: { email } };
}

export async function resetPasswordAction(token: string, _previous: FormState, form: FormData): Promise<FormState> {
  const outcome = await resetPassword(staffServices(), await currentRequest(), {
    token,
    newPassword: text(form, "password"),
  });
  // Signing in still asks for the authenticator code.
  if (outcome.kind === "reset") redirect("/sign-in?reset=1");
  return { problem: outcome.message };
}

// ---------------------------------------------------------------------------
// Setting up an Association (D-063, D-064)
// ---------------------------------------------------------------------------

export async function createAssociationAction(_previous: FormState, form: FormData): Promise<FormState> {
  const staff = await requireStaff();
  const input: NewAssociation = {
    legalName: text(form, "legalName"),
    county: text(form, "county"),
    governingChapter: text(form, "governingChapter"),
    subdomain: text(form, "subdomain"),
    managerEmail: text(form, "managerEmail"),
  };
  const values = { ...input };
  const fieldProblems = checkNewAssociation(input);
  if (Object.keys(fieldProblems).length > 0) {
    return { problem: "Check the details below.", fieldProblems: fieldProblems as Record<string, string>, values };
  }

  let associationId: string;
  try {
    ({ associationId } = await createAssociationWithManager(staffServices(), staff, input));
  } catch (error) {
    if (error instanceof CommandRefused) return { problem: error.message, values };
    throw error;
  }
  revalidatePath("/");
  redirect(`/associations/${associationId}?created=1`);
}

// ---------------------------------------------------------------------------
// Demos: a further one for a prospect, and resets (D-150, D-157)
// ---------------------------------------------------------------------------

/** What a demo's seed runs on, beside the Staff Console's own services. */
function demoServices() {
  const services = staffServices();
  return {
    database: getDatabase(),
    clock: services.clock,
    files: services.files,
    staffDatabase: services.database,
    mailer: services.mailer,
  };
}

export async function setUpDemoAction(_previous: FormState, form: FormData): Promise<FormState> {
  const staff = await requireStaff();
  const input: NewDemo = { subdomain: text(form, "subdomain"), managerEmail: text(form, "managerEmail") };
  const values = { ...input };
  const fieldProblems = checkNewDemo(input);
  if (Object.keys(fieldProblems).length > 0) {
    return { problem: "Check the details below.", fieldProblems: fieldProblems as Record<string, string>, values };
  }

  let associationId: string;
  try {
    ({ associationId } = await setUpDemoFromConsole(demoServices(), staff, input));
  } catch (error) {
    if (error instanceof CommandRefused) return { problem: error.message, values };
    throw error;
  }
  revalidatePath("/");
  redirect(`/associations/${associationId}?created=1`);
}

export async function resetDemoAction(associationId: string, _previous: FormState, form: FormData): Promise<FormState> {
  if (form.get("confirm") !== "yes") return { problem: "Tick the box to confirm the reset." };
  const staff = await requireStaff();
  let fresh: string;
  try {
    ({ associationId: fresh } = await resetDemoFromConsole(demoServices(), staff, associationId));
  } catch (error) {
    if (error instanceof CommandRefused) return { problem: error.message };
    throw error;
  }
  revalidatePath("/");
  redirect(`/associations/${fresh}?done=reset`);
}

// ---------------------------------------------------------------------------
// Resetting another staff member's second factor (D-126)
// ---------------------------------------------------------------------------

export async function resetSecondFactorAction(memberId: string): Promise<FormState> {
  const staff = await requireStaff();
  try {
    await resetStaffSecondFactor(staffServices(), staff, memberId);
  } catch (error) {
    if (error instanceof CommandRefused) return { problem: error.message };
    throw error;
  }
  revalidatePath("/staff");
  return { problem: null, done: "Reset. They will set up a new authenticator app at their next sign-in." };
}

// ---------------------------------------------------------------------------
// Inviting and removing staff (D-247)
// ---------------------------------------------------------------------------

/** What each Staff page action shows once done, keyed by the ?done= it redirects with. */
export type StaffDone = "invited" | "resent" | "withdrawn" | "removed";

async function staffPageAction(values: Record<string, string>, work: () => Promise<unknown>): Promise<FormState> {
  try {
    await work();
  } catch (error) {
    if (error instanceof CommandRefused) return { problem: error.message, values };
    throw error;
  }
  revalidatePath("/staff");
  return { problem: null };
}

export async function inviteStaffAction(_previous: FormState, form: FormData): Promise<FormState> {
  const staff = await requireStaff();
  const input = { name: text(form, "name"), email: text(form, "email") };
  const fieldProblems = checkNewStaffInvitation(input) as Record<string, string>;
  if (Object.keys(fieldProblems).length > 0) return { problem: "Check the details below.", fieldProblems, values: input };
  const outcome = await staffPageAction(input, () => inviteStaffMember(staffServices(), staff, input));
  if (outcome.problem) return outcome;
  redirect("/staff?done=invited");
}

export async function resendStaffInvitationAction(invitationId: string): Promise<FormState> {
  const staff = await requireStaff();
  const outcome = await staffPageAction({}, () => resendStaffInvitation(staffServices(), staff, invitationId));
  if (outcome.problem) return outcome;
  redirect("/staff?done=resent");
}

export async function withdrawStaffInvitationAction(invitationId: string): Promise<FormState> {
  const staff = await requireStaff();
  const outcome = await staffPageAction({}, () => withdrawStaffInvitation(staffServices(), staff, invitationId));
  if (outcome.problem) return outcome;
  redirect("/staff?done=withdrawn");
}

export async function removeStaffAction(memberId: string, _previous: FormState, form: FormData): Promise<FormState> {
  if (form.get("confirm") !== "yes") return { problem: "Tick the box to confirm the removal." };
  const staff = await requireStaff();
  const outcome = await staffPageAction({}, () => removeStaffMember(staffServices(), staff, memberId));
  if (outcome.problem) return outcome;
  redirect("/staff?done=removed");
}

/** Sets a password from a staff invitation's link; the authenticator follows at first sign-in. */
export async function acceptStaffInvitationAction(token: string, _previous: FormState, form: FormData): Promise<FormState> {
  const outcome = await acceptStaffInvitation(staffServices(), await currentRequest(), {
    token,
    password: text(form, "password"),
  });
  if (outcome.kind === "accepted") redirect("/sign-in?invited=1");
  return { problem: outcome.message };
}

// ---------------------------------------------------------------------------
// An Association's addresses and its leaving (D-065, D-071, D-073, D-119)
// ---------------------------------------------------------------------------

/** What each address action shows once done, keyed by the ?done= it redirects with. */
export type AddressDone =
  | "firm-changed"
  | "subdomain"
  | "connected"
  | "configured"
  | "still-configured"
  | "stopped-working"
  | "not-configured"
  | "released"
  | "left"
  | "left-domain-on-hosting"
  | "reset"
  | "invitation-resent"
  | "chapter-changed";

/**
 * What the page adds about the own domain's other form, keyed by the
 * ?otherForm= it redirects with (D-240): connecting couldn't add it, or a check
 * found it working or not.
 */
export type OtherFormNote = "refused" | "working" | "not-working";

async function addressAction(
  associationId: string,
  values: Record<string, string>,
  work: (
    staff: Awaited<ReturnType<typeof requireStaff>>,
  ) => Promise<AddressDone | { done: AddressDone; otherForm: OtherFormNote | null }>,
): Promise<FormState> {
  const staff = await requireStaff();
  let done: AddressDone;
  let otherForm: OtherFormNote | null = null;
  try {
    const outcome = await work(staff);
    if (typeof outcome === "string") done = outcome;
    else ({ done, otherForm } = outcome);
  } catch (error) {
    if (error instanceof CommandRefused) return { problem: error.message, values };
    throw error;
  }
  revalidatePath("/");
  redirect(`/associations/${associationId}?done=${done}${otherForm ? `&otherForm=${otherForm}` : ""}`);
}

export async function changeSubdomainAction(associationId: string, _previous: FormState, form: FormData): Promise<FormState> {
  const subdomain = text(form, "subdomain");
  const problem = newSubdomainProblem(subdomain);
  if (problem) return { problem: "Check the subdomain.", fieldProblems: { subdomain: problem }, values: { subdomain } };
  return addressAction(associationId, { subdomain }, async (staff) => {
    await changeSubdomain(staffServices(), staff, associationId, subdomain);
    return "subdomain";
  });
}

export async function changeChapterAction(associationId: string, _previous: FormState, form: FormData): Promise<FormState> {
  const input = { governingChapter: text(form, "governingChapter"), reason: text(form, "reason") };
  const fieldProblems = checkChapterCorrection(input);
  if (Object.keys(fieldProblems).length > 0) {
    return { problem: "Check the details below.", fieldProblems: fieldProblems as Record<string, string>, values: input };
  }
  return addressAction(associationId, input, async (staff) => {
    await changeGoverningChapter(staffServices(), staff, associationId, input);
    return "chapter-changed";
  });
}

export async function connectDomainAction(associationId: string, _previous: FormState, form: FormData): Promise<FormState> {
  const domain = text(form, "domain");
  const problem = newOwnDomainProblem(domain);
  if (problem) return { problem: "Check the domain.", fieldProblems: { domain: problem }, values: { domain } };
  return addressAction(associationId, { domain }, async (staff) => {
    const { configured, otherForm } = await connectOwnDomain(staffServices(), staff, associationId, domain);
    return { done: configured ? "configured" : "connected", otherForm: otherForm?.refusal ? "refused" : null };
  });
}

export async function checkDomainAction(associationId: string): Promise<FormState> {
  return addressAction(associationId, {}, async (staff) => {
    const { configured, change, otherForm } = await checkOwnDomain(staffServices(), staff, associationId);
    const note: OtherFormNote | null = otherForm ? (otherForm.configured ? "working" : "not-working") : null;
    if (change === "configured") return { done: "configured", otherForm: note };
    if (change === "unconfigured") return { done: "stopped-working", otherForm: note };
    return { done: configured ? "still-configured" : "not-configured", otherForm: note };
  });
}

export async function releaseDomainAction(associationId: string, _previous: FormState, form: FormData): Promise<FormState> {
  if (form.get("confirm") !== "yes") {
    return { problem: "Tick the box to confirm the domain should stop serving the Public Site and Owner Area." };
  }
  return addressAction(associationId, {}, async (staff) => {
    await releaseOwnDomain(staffServices(), staff, associationId);
    return "released";
  });
}

export async function recordDepartureAction(associationId: string, _previous: FormState, form: FormData): Promise<FormState> {
  const input: Departure = {
    authorisingDirector: text(form, "authorisingDirector"),
    writtenInstruction: text(form, "writtenInstruction"),
  };
  const values = { ...input };
  const fieldProblems = checkDeparture(input) as Record<string, string>;
  const confirmed = form.get("confirm") === "yes";
  if (Object.keys(fieldProblems).length > 0) {
    const problem = confirmed ? "Check the details below." : "Check the details below, and tick the box to confirm.";
    return { problem, fieldProblems, values };
  }
  if (!confirmed) return { problem: "Tick the box to confirm. This can't be undone.", values };
  return addressAction(associationId, values, async (staff) => {
    const { hostingFailure } = await recordDeparture(staffServices(), staff, associationId, input);
    return hostingFailure ? "left-domain-on-hosting" : "left";
  });
}

// ---------------------------------------------------------------------------
// An Association's Managers: a change of Management Firm and second-factor
// resets (D-067, D-126)
// ---------------------------------------------------------------------------

/** A one-time address in quarantine for the director's written instruction (D-123). */
export async function beginInstructionUploadAction(associationId: string): Promise<{ uploadId: string; url: string }> {
  await requireStaff();
  return staffServices().files.beginUpload(associationId);
}

export async function changeFirmAction(associationId: string, _previous: FormState, form: FormData): Promise<FormState> {
  const input: FirmChange = {
    authorisingDirector: text(form, "authorisingDirector"),
    instructionUploadId: text(form, "instructionUploadId") || null,
    instructionFileName: text(form, "instructionUploadIdName") || null,
    firmName: text(form, "firmName"),
    firmAddress: text(form, "firmAddress"),
    firmPhone: text(form, "firmPhone"),
    firmEmail: text(form, "firmEmail"),
    managerEmail: text(form, "managerEmail"),
  };
  const values = {
    authorisingDirector: input.authorisingDirector,
    firmName: input.firmName,
    firmAddress: input.firmAddress,
    firmPhone: input.firmPhone,
    firmEmail: input.firmEmail,
    managerEmail: input.managerEmail,
  };
  const fieldProblems = checkFirmChange(input) as Record<string, string>;
  const confirmed = form.get("confirm") === "yes";
  if (Object.keys(fieldProblems).length > 0) {
    const problem = confirmed ? "Check the details below." : "Check the details below, and tick the box to confirm.";
    return { problem, fieldProblems, values };
  }
  if (!confirmed) return { problem: "Tick the box to confirm. The current Managers lose access at once.", values };
  return addressAction(associationId, values, async (staff) => {
    await changeManagementFirm(staffServices(), staff, associationId, input);
    return "firm-changed";
  });
}

export async function resetManagerFactorAction(
  associationId: string,
  personId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const staff = await requireStaff();
  const phoneCheck = text(form, "phoneCheck");
  if (!phoneCheck.trim()) {
    return {
      problem: "Record the phone check first.",
      fieldProblems: { phoneCheck: "Say whom you phoned at the Management Firm, on which number, and what they confirmed." },
    };
  }
  try {
    await resetManagerSecondFactor(staffServices(), staff, personId, phoneCheck);
  } catch (error) {
    if (error instanceof CommandRefused) return { problem: error.message, values: { phoneCheck } };
    throw error;
  }
  revalidatePath(`/associations/${associationId}`);
  return {
    problem: null,
    done: "Reset, and logged as Mercurius activity on each Association they manage. They set up a new authenticator app at their next sign-in.",
  };
}

/** Sends a new link for a Manager invitation while no Manager can sign in (D-238). */
export async function resendInvitationAction(associationId: string, invitationId: string): Promise<FormState> {
  return addressAction(associationId, {}, async (staff) => {
    await resendManagerInvitationFromConsole(staffServices(), staff, associationId, invitationId);
    return "invitation-resent";
  });
}

// ---------------------------------------------------------------------------
// Referral Requests (D-109)
// ---------------------------------------------------------------------------

export async function answerNoFitAction(referralRequestId: string, _previous: FormState, form: FormData): Promise<FormState> {
  const staff = await requireStaff();
  const reason = text(form, "reason");
  try {
    await answerNoFit(staffServices(), staff, referralRequestId, reason);
  } catch (error) {
    if (error instanceof CommandRefused) return { problem: error.message, values: { reason } };
    throw error;
  }
  revalidatePath("/referral-requests");
  redirect(`/referral-requests/${referralRequestId}?done=no-fit`);
}

export async function makeReferralAction(referralRequestId: string, _previous: FormState, form: FormData): Promise<FormState> {
  const staff = await requireStaff();
  const values = {
    vendorId: text(form, "vendorId"),
    marketplaceActive: form.get("marketplaceActive") === "yes" ? "yes" : "",
    checklistCurrent: form.get("checklistCurrent") === "yes" ? "yes" : "",
    licenceExpiresOn: text(form, "licenceExpiresOn"),
    insuranceExpiresOn: text(form, "insuranceExpiresOn"),
  };
  if (!values.vendorId) {
    return { problem: "Check the details below.", fieldProblems: { vendorId: "Choose the Vendor to refer." }, values };
  }
  let warned: boolean;
  try {
    const { warnings } = await makeReferral(staffServices(), staff, referralRequestId, {
      vendorId: values.vendorId,
      marketplaceActive: values.marketplaceActive === "yes",
      checklistCurrent: values.checklistCurrent === "yes",
      licenceExpiresOn: values.licenceExpiresOn,
      insuranceExpiresOn: values.insuranceExpiresOn,
    });
    warned = warnings.length > 0;
  } catch (error) {
    if (error instanceof CommandRefused) return { problem: error.message, values };
    throw error;
  }
  revalidatePath("/referral-requests");
  redirect(`/referral-requests/${referralRequestId}?done=${warned ? "referred-with-warning" : "referred"}`);
}

// ---------------------------------------------------------------------------
// Bids from Referrals (D-052, D-108)
// ---------------------------------------------------------------------------

/** A one-time address in quarantine for a referred Vendor's Bid, kept for its Association (D-123). */
export async function beginReferralBidUploadAction(associationId: string): Promise<{ uploadId: string; url: string }> {
  await requireStaff();
  return staffServices().files.beginUpload(associationId);
}

/** Records a referred Candidate's Bid, or its next version, from the D-052 form. */
export async function recordReferralBidAction(
  referralRequestId: string,
  candidateId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const staff = await requireStaff();
  // What was typed, without the upload: the file is chosen again after a problem.
  const values = Object.fromEntries(
    [...form.entries()]
      .filter(([key]) => !key.startsWith("$") && !key.startsWith("bidUploadId"))
      .map(([key, value]) => [key, String(value)]),
  );
  const read = readBidForm(form, "bidUploadId");
  if ("problem" in read) return { problem: read.problem, values };
  let version: number;
  try {
    ({ version } = await recordReferralBid(staffServices(), staff, referralRequestId, candidateId, read.bid));
  } catch (error) {
    if (error instanceof CommandRefused) return { problem: error.message, values };
    throw error;
  }
  revalidatePath(`/referral-requests/${referralRequestId}`);
  return {
    problem: null,
    done:
      version > 1
        ? `Version ${version} recorded. Every earlier version is kept, and the Manager sees it on the Bid Request.`
        : "Bid recorded. The Manager sees it on the Bid Request, entered by you.",
  };
}
