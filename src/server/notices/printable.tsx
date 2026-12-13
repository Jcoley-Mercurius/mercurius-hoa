import { agendaStatements } from "@/lib/agenda";
import { formatInstant } from "@/lib/format";
import { meetingName, meetingWhen } from "@/lib/meetings";
import type { Words } from "@/lib/words";
import { printStylesheet } from "@/server/board-packets/document";
import type { NoticeContent } from "./content";

/**
 * The printable Notice and the mailing list (D-079, D-129, D-160): each one
 * self-contained HTML page for the renderer, which prints it to a tagged PDF
 * with a title, a language and a bookmark outline from its headings.
 *
 * The printable Notice is the latest published version as owners read it on
 * the Notices Page, laid out for posting in the community and for mailing:
 * never who published or authorised it, nor an emergency's reason (D-010,
 * D-078). The mailing list is Roster data for the Manager (D-061): names and
 * mailing addresses, with consented notice e-mails only when asked for.
 */

export const PRINT_LANGUAGE = "en-US";

export interface PrintableNoticeInput {
  associationName: string;
  /** The Association's words for Parcel and Members' Meeting (D-257). */
  words: Words;
  timeZone: string;
  content: NoticeContent;
  version: number;
  firstPublishedAt: Date;
  publishedAt: Date;
}

export interface PrintableDocument {
  title: string;
  language: string;
  html: string;
}

export async function printableNotice(input: PrintableNoticeInput): Promise<PrintableDocument> {
  const name = meetingName(input.content, input.words);
  const title = `Notice of ${name}: ${meetingWhen(input.content)}`;
  const footer = `${input.associationName}: Notice of ${name}, ${meetingWhen(input.content)}`;
  return { title, language: PRINT_LANGUAGE, html: await page(title, footer, <NoticeBody {...input} />) };
}

function NoticeBody({ associationName, words, timeZone, content, version, firstPublishedAt, publishedAt }: PrintableNoticeInput) {
  return (
    <>
      <p className="kicker">{associationName}</p>
      <h1>Notice of {meetingName(content, words)}</h1>
      <p className="meeting">{meetingWhen(content)}</p>
      {content.videoConference && <p>This meeting will be held by video conference.</p>}
      <dl className="facts">
        <dt>{content.videoConference ? "Attend in person at" : "Place"}</dt>
        <dd>{content.place}</dd>
        {content.videoConference && content.meetingLink && (
          <>
            <dt>Join by video</dt>
            <dd>{content.meetingLink}</dd>
          </>
        )}
        {content.videoConference && content.conferencePhone && (
          <>
            <dt>Join by telephone</dt>
            <dd>{content.conferencePhone}</dd>
          </>
        )}
        {content.remoteJoining && (
          <>
            <dt>Joining remotely</dt>
            <dd>{content.remoteJoining}</dd>
          </>
        )}
      </dl>
      {content.announcedBeforeAdjournment && (
        <p>The date, time and place of this adjourned meeting were announced before the meeting adjourned.</p>
      )}
      {content.purposes && (
        <>
          <h2>Purposes of the special meeting</h2>
          <p className="pre">{content.purposes}</p>
        </>
      )}
      <h2>Agenda</h2>
      <ol className="agenda">
        {content.agenda.map((item) => (
          // Only inline content in a list item: PDF/UA lets a list item hold a label and a body, no blocks.
          <li key={item.position}>
            <span className="item-title">{item.title}</span>
            {item.description && <span className="line pre">{item.description}</span>}
            {agendaStatements({ ...item, ownerPetition: item.petitionReceivedOn !== null }, words).map((statement) => (
              <span key={statement.label} className="line pre">
                <strong>{statement.label}:</strong> {statement.text}
              </span>
            ))}
          </li>
        ))}
      </ol>
      {content.otherInformation && (
        <>
          <h2>Other information</h2>
          <p className="pre">{content.otherInformation}</p>
        </>
      )}
      <p className="published">
        {version > 1
          ? `First published on the Association's website ${formatInstant(firstPublishedAt, timeZone)}; corrected ${formatInstant(publishedAt, timeZone)}.`
          : `Published on the Association's website ${formatInstant(publishedAt, timeZone)}.`}
      </p>
    </>
  );
}

export interface MailingListEntry {
  name: string;
  mailingAddress: string;
  /** The Parcels they hold, by parcel ID. */
  parcels: string[];
  /** Their consented notice e-mail, when the list includes them; null otherwise. */
  noticeEmail: string | null;
}

export interface MailingListInput {
  associationName: string;
  /** The Association's word for Parcels, heading their column (D-257). */
  words: Words;
  /** The meeting the list is for. */
  meeting: string;
  /** Today, as the Association's calendar reads it, written out. */
  preparedOn: string;
  includeEmails: boolean;
  entries: readonly MailingListEntry[];
}

/** Every page of a mailing list is footed with what it holds (D-061). */
export const MAILING_LIST_FOOTER = "Roster data: for sending this notice only, not for posting";

export async function mailingList(input: MailingListInput): Promise<PrintableDocument> {
  const title = `Mailing list: ${input.meeting}`;
  return { title, language: PRINT_LANGUAGE, html: await page(title, MAILING_LIST_FOOTER, <MailingListBody {...input} />) };
}

function MailingListBody({ associationName, words, meeting, preparedOn, includeEmails, entries }: MailingListInput) {
  return (
    <>
      <p className="kicker">{associationName}</p>
      <h1>Mailing list</h1>
      <p className="meeting">For the notice of the {meeting}</p>
      <p>
        Every owner on the Roster on {preparedOn}, with the mailing address on record
        {includeEmails ? ", and the notice e-mail of each owner who consented in writing to notice by e-mail." : "."}{" "}
        {entries.length} {entries.length === 1 ? "owner" : "owners"}.
      </p>
      <table>
        <caption>Owners by name</caption>
        <thead>
          <tr>
            <th scope="col">Owner</th>
            <th scope="col">Mailing address</th>
            <th scope="col">{words.parcels}</th>
            {includeEmails && <th scope="col">Notice e-mail (consented)</th>}
          </tr>
        </thead>
        <tbody>
          {entries.map((entry) => (
            <tr key={entry.name}>
              <th scope="row">{entry.name}</th>
              <td className="pre">{entry.mailingAddress}</td>
              <td>{entry.parcels.join(", ")}</td>
              {includeEmails && <td>{entry.noticeEmail ?? "None"}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

async function page(title: string, footer: string, body: React.ReactNode): Promise<string> {
  // Loaded when called: Next keeps react-dom/server out of the server-component graph's static imports.
  const { renderToStaticMarkup } = await import("react-dom/server");
  const html = renderToStaticMarkup(
    <html lang={PRINT_LANGUAGE}>
      {/* A standalone document printed by Chromium, never a Next page, so it has its own head. */}
      {/* eslint-disable-next-line @next/next/no-head-element */}
      <head>
        <meta charSet="utf-8" />
        <title>{title}</title>
        <style dangerouslySetInnerHTML={{ __html: `${printStylesheet(footer)}${EXTRA_STYLES}` }} />
      </head>
      <body>
        <main>{body}</main>
      </body>
    </html>,
  );
  return `<!DOCTYPE html>${html}`;
}

const EXTRA_STYLES = `
.kicker { margin-top: 0.2in; }
h2 { margin-top: 0.25in; }
.published { margin-top: 0.3in; }
tbody tr { break-inside: avoid; }
tbody th { font-weight: 400; }
`;
