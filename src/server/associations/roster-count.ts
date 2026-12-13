import type { Tx } from "@/server/db/database";

/** The Parcels on the Roster now, or null while there has never been a Roster (D-070). */
export async function rosterParcelCount(tx: Tx, associationId: string): Promise<number | null> {
  const roster = await tx
    .selectFrom("rosterParcel")
    .select((eb) => [
      eb.fn.countAll<string>().as("ever"),
      eb.fn.count<string>("id").filterWhere("removedAt", "is", null).as("current"),
    ])
    .where("associationId", "=", associationId)
    .executeTakeFirstOrThrow();
  return Number(roster.ever) === 0 ? null : Number(roster.current);
}
