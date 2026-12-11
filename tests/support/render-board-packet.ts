/**
 * Produces a Board Meeting's next Board Packet version with the app's own
 * command, and writes the packet as its renderer printed it, before the
 * supplied documents and Bids go in (D-161): the PDF veraPDF checks (D-160).
 *
 *   npx tsx tests/support/render-board-packet.ts <associationId> <noticeId> <managerId> <managerName> <out.pdf>
 *
 * A script, because Playwright's test process compiles JSX for its own use, so
 * react-dom can't render the packet there.
 */
import { writeFile } from "node:fs/promises";

import { produceBoardPacket } from "@/server/board-packets/commands";
import { systemClock } from "@/server/clock/clock";
import { createCommandRunner } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { createFileStore } from "@/server/files/file-store";
import { MemoryTransport } from "@/server/mail/transport";
import { chromiumRenderer } from "@/server/pdf/renderer";

const [associationId, noticeId, managerId, managerName, out] = process.argv.slice(2);
if (!associationId || !noticeId || !managerId || !managerName || !out) {
  throw new Error("Give the Association, Notice and Manager ids, the Manager's name and the output file.");
}

const database = createDatabase();
try {
  const renderer = chromiumRenderer();
  let rendered: Uint8Array | null = null;
  await createCommandRunner({ database, clock: systemClock, mailer: new MemoryTransport(), files: createFileStore() })(
    produceBoardPacket({ render: async (html, identity) => (rendered = await renderer.render(html, identity)) }),
    { kind: "manager", id: managerId, name: managerName },
    { associationId, noticeId },
  );
  await writeFile(out, rendered!);
} finally {
  await database.close();
}
