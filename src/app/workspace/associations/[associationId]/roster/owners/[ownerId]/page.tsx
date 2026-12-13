import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import type { Words } from "@/lib/words";
import { formatCalendarDate, formatInstant } from "@/lib/format";
import { ownerAreaAccessForOwner, type RosterPersonAccess } from "@/server/owner-area/invitations";
import { peopleServices } from "@/server/people/runtime";
import { getRosterOwner } from "@/server/roster/queries";
import { requireManagerOf, wordsOf } from "../../../../../session";
import {
  AddRepresentativeForm,
  EditOwnerForm,
  InviteOwnerForm,
  OwnerLoginForm,
  RecordConsentForm,
  RemoveRepresentativeForm,
  RevokeConsentForm,
} from "../../forms";

type Props = {
  params: Promise<{ associationId: string; ownerId: string }>;
  searchParams: Promise<{ consent?: string; access?: string }>;
};

const CONSENT_STATUS: Record<string, string> = {
  recorded: "E-mail consent recorded.",
  revoked: "Revocation recorded. The notice e-mail was deleted from the Roster.",
};

const ACCESS_STATUS: Record<string, string> = {
  invited: "Invitation sent.",
  suspended: "Login suspended. It has no Owner Area access until the suspension is lifted.",
  lifted: "Suspension lifted.",
  reset: "Two-step sign-in reset. The owner has been e-mailed.",
};

export const metadata: Metadata = { title: "Owner" };

/**
 * One owner on the Roster: their details, the Parcels they hold and, for an
 * entity, its representatives (D-056, D-059, D-061).
 */
export default async function OwnerPage({ params, searchParams }: Props) {
  const { associationId, ownerId } = await params;
  const { consent: done, access: accessDone } = await searchParams;
  await requireManagerOf(associationId);
  const words = await wordsOf(associationId);
  const { database, clock } = peopleServices();
  const owner = await getRosterOwner(database, associationId, ownerId);
  if (!owner) notFound();
  const access = await ownerAreaAccessForOwner(database, associationId, ownerId, clock.now());
  const timeZone = await associationTimeZone(associationId);

  return (
    <main className="mx-auto max-w-5xl px-6 py-10">
      <p>
        <Link href={`/associations/${associationId}/roster`}>Back to the Roster</Link>
      </p>
      <h1 className="mt-4 text-3xl font-semibold">{owner.name}</h1>
      <p role="status" className="mt-4 min-h-6 font-semibold text-success">
        {(done && CONSENT_STATUS[done]) ?? (accessDone && ACCESS_STATUS[accessDone]) ?? null}
      </p>

      <section aria-labelledby="parcels-heading" className="mt-10 border-t border-border pt-8">
        <h2 id="parcels-heading" className="mb-4 text-2xl font-semibold">
          {words.parcels}
        </h2>
        {owner.parcels.length === 0 ? (
          <p>Holds no {words.parcel} on the Roster, so has no Owner Area access. Their record is kept.</p>
        ) : (
          <ul className="space-y-1">
            {owner.parcels.map((parcel) => (
              <li key={parcel.id}>
                <Link href={`/associations/${associationId}/roster/parcels/${parcel.id}`}>{parcel.parcelId}</Link>,{" "}
                {parcel.propertyAddress}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="access-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="access-heading" className="mb-4 text-2xl font-semibold">
          Owner Area access
        </h2>
        <p className="mb-6 max-w-prose">
          One login per person (D-059). Access lasts while the Roster shows them holding a {words.parcel}. Accepting
          an invitation records their written request for access.
        </p>
        {access.length === 0 ? (
          <p>This entity has no representatives yet. Add one below; each gets their own login.</p>
        ) : (
          <ul className="space-y-8">
            {access.map((person) => (
              <li key={person.name} className="border-l-4 border-border pl-4">
                <h3 className="text-xl font-semibold">
                  {person.name}
                  {person.basis && `, ${person.basis}`}
                </h3>
                <AccessState person={person} timeZone={timeZone} words={words} />
                {person.login && (
                  <>
                    <OwnerLoginForm
                      associationId={associationId}
                      ownerId={owner.id}
                      personId={person.login.personId}
                      name={person.name}
                      what={person.login.suspension ? "lift" : "suspend"}
                      words={words}
                    />
                    {person.login.twoFactorEnabled && (
                      <OwnerLoginForm
                        associationId={associationId}
                        ownerId={owner.id}
                        personId={person.login.personId}
                        name={person.name}
                        what="reset"
                        words={words}
                      />
                    )}
                  </>
                )}
                {!person.login && person.ineligible === null && (
                  <InviteOwnerForm
                    associationId={associationId}
                    ownerId={owner.id}
                    representativeId={"representativeId" in person.person ? person.person.representativeId : null}
                    name={person.name}
                    suggestedEmail={
                      "ownerId" in person.person && owner.emailConsent.state === "given" ? owner.emailConsent.address : null
                    }
                    again={person.invitation !== null}
                  />
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="details-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="details-heading" className="mb-4 text-2xl font-semibold">
          Details
        </h2>
        <EditOwnerForm associationId={associationId} owner={owner} />
      </section>

      <section aria-labelledby="consent-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="consent-heading" className="mb-4 text-2xl font-semibold">
          E-mail notice consent
        </h2>
        <p className="mb-6 max-w-prose">
          A notice e-mail is held only with the owner&apos;s signed consent form, recorded here by a Manager. Their
          Owner Area login e-mail never counts as consent. Never shown to other owners.
        </p>
        {owner.emailConsent.state === "given" ? (
          <>
            <dl className="mb-6 grid max-w-2xl grid-cols-[auto_1fr] gap-x-6 gap-y-2">
              <dt className="font-semibold">Notice e-mail</dt>
              <dd>{owner.emailConsent.address}</dd>
              <dt className="font-semibold">Consent given</dt>
              <dd>
                {formatCalendarDate(owner.emailConsent.consentedOn)}, {owner.emailConsent.consentSource}
              </dd>
            </dl>
            <details>
              <summary className="cursor-pointer underline underline-offset-4">Correct the consent on file</summary>
              <div className="mt-4">
                <RecordConsentForm
                  associationId={associationId}
                  ownerId={owner.id}
                  consent={owner.emailConsent}
                  submitLabel="Save the correction"
                />
              </div>
            </details>
            <RevokeConsentForm associationId={associationId} ownerId={owner.id} />
          </>
        ) : (
          <>
            {owner.emailConsent.state === "revoked" ? (
              <dl className="mb-6 grid max-w-2xl grid-cols-[auto_1fr] gap-x-6 gap-y-2">
                <dt className="font-semibold">Consent given</dt>
                <dd>
                  {formatCalendarDate(owner.emailConsent.consentedOn)}, {owner.emailConsent.consentSource}
                </dd>
                <dt className="font-semibold">Revoked</dt>
                <dd>
                  {formatCalendarDate(owner.emailConsent.revokedOn)}, {owner.emailConsent.revocationSource}. The e-mail was
                  deleted.
                </dd>
              </dl>
            ) : (
              <p className="mb-6">No consent on file.</p>
            )}
            <h3 className="mb-4 text-xl font-semibold">Record consent from a signed form</h3>
            <RecordConsentForm
              associationId={associationId}
              ownerId={owner.id}
              consent={null}
              submitLabel="Record the consent"
            />
          </>
        )}
      </section>

      <section aria-labelledby="representatives-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="representatives-heading" className="mb-4 text-2xl font-semibold">
          Representatives
        </h2>
        <p className="mb-4 max-w-prose">
          For an entity owner, such as an LLC, trust or estate: the named people who act for it, each with their basis.
          Each gets Owner Area access through the entity&apos;s {words.parcels}.
        </p>
        {owner.representatives.length === 0 ? (
          <p className="mb-6">None. This owner is a person.</p>
        ) : (
          <ul className="mb-8 space-y-4">
            {owner.representatives.map((rep) => (
              <li key={rep.id} className="border-l-4 border-border pl-4">
                <p className="font-semibold">
                  {rep.name}, {rep.basis}
                </p>
                <RemoveRepresentativeForm associationId={associationId} ownerId={owner.id} representative={rep} words={words} />
              </li>
            ))}
          </ul>
        )}
        <h3 className="mb-4 text-xl font-semibold">Add a representative</h3>
        <AddRepresentativeForm associationId={associationId} ownerId={owner.id} />
      </section>
    </main>
  );
}

async function associationTimeZone(associationId: string): Promise<string> {
  const { database } = peopleServices();
  return database.inAssociation(associationId, async (tx) => {
    const row = await tx.selectFrom("association").select("timeZone").where("id", "=", associationId).executeTakeFirstOrThrow();
    return row.timeZone;
  });
}

/** Their login and latest invitation, in words; the login e-mail beside the Roster's notice e-mail (D-059). */
function AccessState({ person, timeZone, words }: { person: RosterPersonAccess; timeZone: string; words: Words }) {
  const { login, invitation } = person;
  if (login) {
    return (
      <>
        <p className="mt-2 max-w-prose">
          Login <strong>{login.email}</strong>, since {formatInstant(login.grantedAt, timeZone)}.{" "}
          {login.active
            ? "Has access."
            : person.ineligible !== null
              ? `No access now: the Roster shows no ${words.parcel} giving it.`
              : "No access now: suspended."}{" "}
          {login.twoFactorEnabled ? "Signs in with an authenticator app." : "Signs in with a password alone."}
        </p>
        {login.suspension && (
          <p className="mt-2 max-w-prose rounded-md border-2 border-problem bg-problem-background p-3">
            <strong>Suspended</strong> on {formatInstant(login.suspension.suspendedAt, timeZone)}: {login.suspension.reason}
          </p>
        )}
      </>
    );
  }
  if (person.ineligible === "no_parcel") {
    return <p className="mt-2">Holds no {words.parcel} on the Roster, so can&apos;t have access.</p>;
  }
  if (!invitation) return <p className="mt-2">Not invited.</p>;
  switch (invitation.status) {
    case "open":
      return (
        <p className="mt-2 max-w-prose">
          Invited at <strong>{invitation.email}</strong> on {formatInstant(invitation.invitedAt, timeZone)}. The link
          expires on {formatInstant(invitation.expiresAt, timeZone)}.
        </p>
      );
    case "expired":
      return (
        <p className="mt-2 max-w-prose">
          The invitation to <strong>{invitation.email}</strong> expired on {formatInstant(invitation.expiresAt, timeZone)}.
        </p>
      );
    default:
      return null;
  }
}
