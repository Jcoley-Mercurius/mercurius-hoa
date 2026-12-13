import type { Metadata } from "next";
import { connection } from "next/server";

import { formatCalendarDate, formatFileSize, formatInstant } from "@/lib/format";
import { meetingWhen } from "@/lib/meetings";
import { PACKET_FOOTER } from "@/server/board-packets/packet";
import { openShareLink } from "@/server/board-packets/sending";
import { peopleServices } from "@/server/people/runtime";

export const metadata: Metadata = {
  title: { absolute: "Board Packet · Mercurius HOA" },
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

type Props = { params: Promise<{ token: string }> };

/**
 * A Board Packet share link (D-055, D-127): one frozen version, read-only, for
 * the directors, with no login. Every open is checked against the database and
 * counted, with nothing about who opened it. The proxy keeps the response out
 * of every cache and index.
 */
export default async function SharedBoardPacket({ params }: Props) {
  await connection();
  const { token } = await params;
  const { database, clock } = peopleServices();
  const opened = await openShareLink(database, token, clock.now());

  switch (opened.status) {
    case "unknown":
      return (
        <Frame title="This link isn't valid">
          <p>Check that you copied the whole link. If it still doesn&apos;t open, ask the Manager for a new one.</p>
        </Frame>
      );
    case "expired":
      return (
        <Frame title="This link has expired">
          <p>Board Packet links stop working after the date the Manager set. Ask the Manager for a new link.</p>
        </Frame>
      );
    case "turned_off":
      return (
        <Frame title="This link has been turned off">
          <p>The Manager turned this link off. Ask the Manager for a new one.</p>
        </Frame>
      );
    case "open":
      break;
  }

  const { packet } = opened;
  // Only a Board Meeting has a Board Packet (D-054), whatever the chapter.
  const meeting = `Board Meeting, ${meetingWhen(packet)}`;
  const size = `PDF, ${packet.pageCount} ${packet.pageCount === 1 ? "page" : "pages"}, ${formatFileSize(packet.sizeBytes)}`;
  return (
    <Frame title="Board Packet">
      <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-2">
        <dt className="font-semibold">Association</dt>
        <dd>{packet.associationName}</dd>
        <dt className="font-semibold">Meeting</dt>
        <dd>{meeting}</dd>
        <dt className="font-semibold">Version</dt>
        <dd>
          {packet.version}, produced {formatInstant(packet.producedAt, packet.timeZone)}
        </dd>
      </dl>

      <p className="mt-6 font-semibold">{PACKET_FOOTER}.</p>

      <ul className="mt-6 space-y-3">
        <li>
          <a href={`/p/${token}/pdf`} className="text-lg font-semibold">
            Open the Board Packet
          </a>{" "}
          ({size})
        </li>
        <li>
          <a href={`/p/${token}/pdf?download`} download className="text-lg font-semibold">
            Download the Board Packet
          </a>
        </li>
      </ul>

      <p className="mt-6 text-muted-foreground">
        This link works until the end of {formatCalendarDate(packet.expiresOn)}. Anyone with it can open the packet, so
        please don&apos;t pass it on.
      </p>
    </Frame>
  );
}

function Frame({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <>
      <header className="border-b border-border">
        <p className="mx-auto max-w-2xl px-6 py-4 text-lg font-semibold">Mercurius HOA</p>
      </header>
      <main className="mx-auto max-w-2xl px-6 py-10">
        <h1 className="mb-6 text-3xl font-semibold">{title}</h1>
        <div className="max-w-prose">{children}</div>
      </main>
    </>
  );
}
