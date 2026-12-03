import { localDate } from "@/server/clock/calendar";
import { CommandRefused, defineCommand, type CommandContext } from "@/server/commands/command";
import { revokeConsent } from "@/server/roster/commands";
import { loadRoster } from "@/server/roster/store";
import { activeAccess, type OwnerAreaIdentity } from "./access";

/**
 * What a Parcel Owner does for themselves in the Owner Area. Each command checks
 * that the acting login has access now, as every Owner Area request does (D-060).
 */

async function requireAccess(context: CommandContext, command: string): Promise<OwnerAreaIdentity[]> {
  const identities = await activeAccess(context.tx, context.associationId, context.actor.id);
  if (identities.length === 0) throw new CommandRefused(command, "This login has no Owner Area access here.");
  return identities;
}

/** Records that the owner has read the one-time "don't share your login" banner (D-062). */
export const acknowledgeBanner = defineCommand<{ associationId: string }, void>({
  name: "owner_area.acknowledge_banner",
  actors: ["person"],
  associationId: (input) => input.associationId,
  async execute(context) {
    const identities = await requireAccess(context, this.name);
    await context.tx
      .updateTable("ownerAccess")
      .set({ bannerAcknowledgedAt: context.now })
      .where("id", "in", identities.map((identity) => identity.accessId))
      .where("bannerAcknowledgedAt", "is", null)
      .execute();
    return { output: undefined, audit: {} };
  },
});

/**
 * The owner revokes their consent to e-mail notice from Your details. It is
 * their written revocation: the notice e-mail is deleted from the Roster and the
 * dates kept, as when a Manager records one (D-061, § 720.303(4)(a)7). A
 * representative revokes for the entity they act for.
 */
export const revokeOwnEmailConsent = defineCommand<{ associationId: string; ownerId: string }, void>({
  name: "roster.revoke_email_consent_in_owner_area",
  actors: ["person"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const identities = await requireAccess(context, this.name);
    const identity = identities.find((i) => i.ownerId === input.ownerId);
    if (!identity) throw new CommandRefused(this.name, "You can revoke consent only for yourself.");

    const stored = await loadRoster(context.tx, context.associationId);
    const owner = stored.owners.find((o) => o.id === input.ownerId)!;
    const { timeZone } = await context.tx
      .selectFrom("association")
      .select("timeZone")
      .where("id", "=", context.associationId)
      .executeTakeFirstOrThrow();
    const source = identity.onBehalfOf
      ? `Revoked in the Owner Area by ${identity.name}, ${identity.onBehalfOf.basis}`
      : "Revoked by the owner in the Owner Area";
    const audit = await revokeConsent(context, this.name, owner, {
      revokedOn: localDate(context.now, timeZone),
      source,
    });
    return { output: undefined, audit };
  },
});
