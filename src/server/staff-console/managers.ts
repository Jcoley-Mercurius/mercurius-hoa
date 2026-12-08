
import { sql } from "kysely";

import { CommandRefused, READ_ONLY } from "@/server/commands/command";
import { FileRefused } from "@/server/files/file-store";
import { MAX_FILE_BYTES, type FileType } from "@/server/files/file-types";
import { normaliseEmail } from "@/server/people/addresses";
import { deliverFromConsole, prepareConsoleInvitation } from "./associations";
import { isPostgresError } from "./database";
import type { SignedInStaff, StaffServices } from "./services";

/**
 * Mercurius Staff's part in an Association's Manager team (D-067, D-126): a
 * change of Management Firm on a director's written instruction, and resetting
 * a Manager's lost second factor after a phone check. Each goes through a
 * staff_console function that writes its Mercurius activity in the same
 * transaction (D-114, D-121).
 */

export const CHANGE_FIRM = "association.change_firm";
export const RESET_MANAGER_FACTOR = "manager.reset_second_factor";

/** A written instruction may be a scanned letter, a PDF or a saved e-mail: any file. */
const INSTRUCTION_TYPES: readonly FileType[] = ["pdf", "jpeg", "png", "webp", "other"];

// ---------------------------------------------------------------------------
// A change of Management Firm
// ---------------------------------------------------------------------------

export interface FirmChange {
  /** The director whose written instruction it is. */
  authorisingDirector: string;
  /** The written instruction, uploaded to quarantine; null when none was chosen. */
  instructionUploadId: string | null;
  instructionFileName: string | null;
  /** The incoming Management Firm's name and business contact (D-066, D-069). */
  firmName: string;
  firmAddress: string;
  firmPhone: string;
  firmEmail: string;
  /** The incoming Manager, who is invited. */
  managerEmail: string;
}

export type FirmChangeProblems = Partial<Record<keyof FirmChange, string>>;

export function checkFirmChange(input: FirmChange): FirmChangeProblems {
  const problems: FirmChangeProblems = {};
  if (!input.authorisingDirector.trim()) problems.authorisingDirector = "Enter the director's name.";
  if (!input.instructionUploadId) problems.instructionUploadId = "Choose the director's written instruction.";
  if (!input.firmName.trim()) problems.firmName = "Enter the incoming Management Firm's name.";
  const firmEmail = input.firmEmail.trim();
  if (firmEmail && !normaliseEmail(firmEmail)) problems.firmEmail = "Enter the firm's e-mail address, or leave it blank.";
  const email = normaliseEmail(input.managerEmail);
  if (!email) problems.managerEmail = "Enter the incoming Manager's e-mail address.";
  return problems;
}

/**
 * Records a change of Management Firm on a director's written instruction
 * (D-067). The instruction is kept as a file of the Association. Every current
 * Manager is removed and loses access at once, the firm's name and business
 * contact are replaced, invitations the outgoing firm sent are withdrawn, and
 * the incoming Manager is invited with 02's link and e-mail.
 */
export async function changeManagementFirm(
  services: StaffServices,
  staff: SignedInStaff,
  associationId: string,
  input: FirmChange,
): Promise<{ invitationId: string; removed: number }> {
  const problems = Object.values(checkFirmChange(input));
  if (problems.length > 0) throw new CommandRefused(CHANGE_FIRM, problems.join(" "));
  const email = normaliseEmail(input.managerEmail)!;
  const now = services.clock.now();

  try {
    const { invitationId, removed, pending } = await services.database.transaction(async (tx) => {
      const setup = await tx
        .selectFrom("staffConsole.associationSetup")
        .select(["demo", "leftAt"])
        .where("id", "=", associationId)
        .executeTakeFirst();
      if (!setup) throw new CommandRefused(CHANGE_FIRM, "There is no such Association.");
      if (setup.leftAt) throw new CommandRefused(CHANGE_FIRM, READ_ONLY);
      const removing = await tx
        .selectFrom("staffConsole.associationManager")
        .select("personId")
        .where("associationId", "=", associationId)
        .execute();

      const invitation = await prepareConsoleInvitation(tx, CHANGE_FIRM, { now, associationId, email });
      const file = await keepInstruction(services, associationId, now, input);
      const { rows } = await sql<{ invitationId: string; messageId: string | null }>`
        select invitation_id as "invitationId", message_id as "messageId"
        from staff_console.change_management_firm(
          ${staff.id}::uuid, ${now}, ${associationId}::uuid, ${input.authorisingDirector.trim()},
          ${file.id}::uuid, ${file.storageKey}, ${file.contentType}, ${file.sizeBytes}, ${file.sha256}, ${file.fileName ?? null},
          ${input.firmName.trim()}, ${input.firmAddress.trim()}, ${input.firmPhone.trim()}, ${input.firmEmail.trim()},
          ${email}, ${invitation.tokenHash}, ${invitation.expiresAt},
          ${invitation.subject}, ${invitation.keptBody}, ${invitation.withheld}
        )
      `.execute(tx);
      const { invitationId, messageId } = rows[0]!;
      return {
        invitationId,
        removed: removing.length,
        pending: messageId ? { messageId, associationId, email: invitation.send } : null,
      };
    });
    await deliverFromConsole(services, pending);
    return { invitationId, removed };
  } catch (error) {
    if (isPostgresError(error, "23505")) {
      throw new CommandRefused(CHANGE_FIRM, `${email} has just become a Manager of this Association. Reload the page.`);
    }
    if (isPostgresError(error, "23514") || isPostgresError(error, "P0002")) {
      throw new CommandRefused(CHANGE_FIRM, "Someone else has just changed this Association. Reload the page and try again.");
    }
    throw error;
  }
}

/** Checks the uploaded instruction and moves it into records, for the function to record. */
async function keepInstruction(services: StaffServices, associationId: string, now: Date, input: FirmChange) {
  try {
    return await services.files.keepUnrecorded({
      associationId,
      uploadId: input.instructionUploadId!,
      types: INSTRUCTION_TYPES,
      maxBytes: MAX_FILE_BYTES,
      now,
      fileName: input.instructionFileName,
    });
  } catch (error) {
    if (error instanceof FileRefused) throw new CommandRefused(CHANGE_FIRM, `The written instruction: ${error.message}`);
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Resetting a Manager's lost second factor
// ---------------------------------------------------------------------------

/**
 * Resets a Manager's second factor (D-126) once staff have phoned the
 * Management Firm's contact on file to confirm the request. Their authenticator
 * and backup codes are removed and they are signed out everywhere; they set up a
 * new authenticator at their next sign-in. The reset, with the phone check, is
 * Mercurius activity on every Association they manage.
 */
export async function resetManagerSecondFactor(
  services: Pick<StaffServices, "database" | "clock">,
  staff: SignedInStaff,
  personId: string,
  phoneCheck: string,
): Promise<{ associations: number }> {
  const check = phoneCheck.trim();
  if (!check) {
    throw new CommandRefused(
      RESET_MANAGER_FACTOR,
      "Say whom you phoned at the Management Firm, on which number, and what they confirmed.",
    );
  }
  try {
    const { rows } = await services.database.transaction((tx) =>
      sql<{ count: number }>`
        select staff_console.reset_manager_second_factor(
          ${staff.id}::uuid, ${services.clock.now()}, ${personId}::uuid, ${check}
        ) as count
      `.execute(tx),
    );
    return { associations: rows[0]!.count };
  } catch (error) {
    if (isPostgresError(error, "P0002")) throw new CommandRefused(RESET_MANAGER_FACTOR, "They aren't a Manager now.");
    if (isPostgresError(error, "23514")) {
      throw new CommandRefused(RESET_MANAGER_FACTOR, "That is a fictional demo Manager, who can't sign in.");
    }
    throw error;
  }
}

