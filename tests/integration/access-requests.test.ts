import { afterAll, describe, expect, it, vi } from "vitest";

import { wordsFor } from "@/lib/words";
import { listAuditEntries } from "@/server/associations/queries";
import { localDate } from "@/server/clock/calendar";
import { createCommandRunner } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { createFileStore } from "@/server/files/file-store";
import { listEmailCopies } from "@/server/mail/outbox";
import {
  accessRequestStatement,
  grantAccessRequest,
  holdAccessRequest,
  listAccessRequests,
  recordAccessRequest,
  refuseAccessRequest,
  requestAccessOnline,
  submitAccessRequest,
  viewAccessRequest,
} from "@/server/owner-area/access-requests";
import { ownerAreaAccessForOwner, viewOwnerInvitation } from "@/server/owner-area/invitations";
import { acceptAsNewOwnerLogin } from "@/server/owner-area/sign-in";
import { addOwnerToParcel } from "@/server/roster/commands";
import { fakeHumanCheck, FAKE_HUMAN_CHECK_TOKEN, type HumanCheck } from "@/server/site/human-check";
import { browser, launchedAssociation, P3, signedInOwner, type Setup } from "./owner-support";
import { invitationToken, PASSWORD, uniqueEmail, upload } from "./support";

// Accepting a set-up link hashes a password, so these take longer than most.
vi.setConfig({ testTimeout: 60_000 });

const database = createDatabase();
afterAll(() => database.close());

const STATEMENT = accessRequestStatement("Test Lakes", wordsFor("720"));

/** Asks for access on the public form, as the browser does, passing the fake human check. */
async function askOnline(setup: Setup, details: { name: string; propertyAddress: string; email?: string }, check = fakeHumanCheck()) {
  const email = details.email ?? uniqueEmail("requester");
  const outcome = await requestAccessOnline(setup.services, check, browser(), setup.associationId, {
    ...details,
    words: wordsFor("720"),
    email,
    telephone: "",
    statement: STATEMENT,
    token: FAKE_HUMAN_CHECK_TOKEN,
  });
  expect(outcome).toEqual({ kind: "sent", email });
  const { open } = await listAccessRequests(database, setup.associationId, setup.clock.now());
  return { email, id: open.find((r) => r.name === details.name)!.id };
}

describe("Access Requests", () => {
  it("grants a request that matches the Roster: the receipt, then a set-up link that gives access", async () => {
    const setup = await launchedAssociation(database);
    const { services, associationId, manager, ownerId, clock } = setup;

    const { email, id } = await askOnline(setup, { name: "grace hopper", propertyAddress: "13 Egret Run, Fort Myers FL" });

    // The requester gets a receipt; nothing is granted yet.
    expect(services.mailer.to(email).map((m) => m.subject)).toEqual([
      "We've received your request for Test Lakes Owner Area access",
    ]);
    const { open } = await listAccessRequests(database, associationId, clock.now());
    expect(open).toMatchObject([
      { id, channel: "online", name: "grace hopper", state: { kind: "waiting" }, cleanMatch: true, overdue: false },
    ]);

    // The matching screen suggests Grace, on both name and address; the statement is kept as ticked.
    const view = (await viewAccessRequest(database, associationId, id, clock.now()))!;
    expect(view.statement).toBe(STATEMENT);
    expect(view.email).toBe(email);
    expect(view.suggestions[0]).toMatchObject({
      name: "Grace Hopper",
      nameMatch: "exact",
      parcelMatch: { propertyAddress: "13 Egret Run" },
      clean: true,
      hasLogin: false,
    });

    await services.run(grantAccessRequest, manager, {
      associationId,
      accessRequestId: id,
      person: view.suggestions[0]!.person,
    });

    // The set-up link goes to the login e-mail the request gave.
    const granted = services.mailer.to(email).at(-1)!;
    expect(granted.subject).toBe("Your Test Lakes Owner Area access is ready to set up");
    expect(granted.text).toContain("Your request for access to the Owner Area of Test Lakes's website has been granted.");
    const token = invitationToken(services.mailer, email);
    const invitation = (await viewOwnerInvitation(database, associationId, token, clock.now()))!;
    expect(invitation).toMatchObject({ fromAccessRequest: true, name: "Grace Hopper", email });
    expect(
      await acceptAsNewOwnerLogin(services, browser(), associationId, { token, statement: invitation.statement, password: PASSWORD }),
    ).toEqual({ kind: "accepted", email });
    expect(await ownerAreaAccessForOwner(database, associationId, ownerId("Grace Hopper"), clock.now())).toMatchObject([
      { login: { email, active: true } },
    ]);

    // Decided once: it leaves the waiting list and can't be decided again.
    const after = await listAccessRequests(database, associationId, clock.now());
    expect(after.open).toEqual([]);
    expect(after.decided).toMatchObject([{ id, state: { kind: "granted", grantedTo: "Grace Hopper", decidedBy: manager.name } }]);
    await expect(
      services.run(refuseAccessRequest, manager, { associationId, accessRequestId: id, reason: "duplicate" }),
    ).rejects.toThrow("This request has already been granted.");

    // The audit log names people, never the requester's e-mail (D-061).
    const audit = (await listAuditEntries(database, associationId)).filter((e) => e.command.startsWith("access_request."));
    expect(audit.map((e) => e.command).sort()).toEqual(["access_request.grant", "access_request.submit"]);
    expect(JSON.stringify(audit)).not.toContain(email);
  });

  it("refuses a tenant's request with a reason, e-mailed with the Management Firm's details", async () => {
    const setup = await launchedAssociation(database);
    const { services, associationId, manager, clock } = setup;
    const { email, id } = await askOnline(setup, { name: "Jordan Pike", propertyAddress: "9 Egret Run" });

    // Sandpiper's representative holds that address, but the name doesn't match: not clean.
    const view = (await viewAccessRequest(database, associationId, id, clock.now()))!;
    expect(view.cleanMatch).toBe(false);
    expect(view.suggestions).toMatchObject([
      { name: "Daniel Price", onBehalfOf: { name: "Sandpiper Holdings LLC" }, nameMatch: null, parcelMatch: { parcelId: P3 } },
    ]);

    // "Other" needs the Manager's words.
    await expect(
      services.run(refuseAccessRequest, manager, { associationId, accessRequestId: id, reason: "other", detail: " " }),
    ).rejects.toThrow("Say why the request is refused.");

    await services.run(refuseAccessRequest, manager, {
      associationId,
      accessRequestId: id,
      reason: "tenant_or_resident",
      detail: "Our records show the Parcel is let.",
    });
    const refusal = services.mailer.to(email).at(-1)!;
    expect(refusal.subject).toBe("Your request for Test Lakes Owner Area access");
    expect(refusal.text).toContain("hasn't been granted");
    expect(refusal.text).toContain("Tenants and other residents who don't own a Parcel can't have access.");
    expect(refusal.text).toContain("Our records show the Parcel is let.");
    expect(refusal.text).toContain("contact Lakeside Management, (239) 555-0199.");
    expect(refusal.text).not.toMatch(/https?:\/\//);

    expect((await listAccessRequests(database, associationId, clock.now())).decided).toMatchObject([
      { id, state: { kind: "refused", reason: "tenant_or_resident", detail: "Our records show the Parcel is let." } },
    ]);
    await expect(
      services.run(grantAccessRequest, manager, { associationId, accessRequestId: id, person: view.suggestions[0]!.person }),
    ).rejects.toThrow("This request has already been refused.");
  });

  it("holds a buyer's request until the Roster gains them, then offers it again for granting", async () => {
    const setup = await launchedAssociation(database);
    const { services, associationId, manager, clock, parcelId } = setup;
    const { email, id } = await askOnline(setup, { name: "Rita Buyer", propertyAddress: "17 Egret Run" });

    // The seller is suggested on the address; the Manager holds it for the sale to be recorded.
    expect((await viewAccessRequest(database, associationId, id, clock.now()))!.suggestions).toMatchObject([
      { name: "Lin Existing", clean: false },
    ]);
    await services.run(holdAccessRequest, manager, {
      associationId,
      accessRequestId: id,
      note: "Waiting for the closing documents for 17 Egret Run.",
    });
    expect(services.mailer.to(email)).toHaveLength(1); // the receipt only: a hold e-mails nobody
    expect((await listAccessRequests(database, associationId, clock.now())).open).toMatchObject([
      { id, state: { kind: "held", note: "Waiting for the closing documents for 17 Egret Run.", newMatches: 0 }, cleanMatch: false },
    ]);

    // The sale is recorded: Rita joins the Roster, and the held request is offered again.
    await services.run(addOwnerToParcel, manager, {
      associationId,
      parcelId: parcelId("99-45-24-01-00001.0050"),
      owner: { name: "Rita Buyer", mailingAddress: "17 Egret Run" },
      reason: "Sale recorded",
    });
    expect((await listAccessRequests(database, associationId, clock.now())).open).toMatchObject([
      { id, state: { kind: "held", newMatches: 1 }, cleanMatch: true },
    ]);
    const view = (await viewAccessRequest(database, associationId, id, clock.now()))!;
    const rita = view.suggestions.find((s) => s.name === "Rita Buyer")!;
    expect(rita).toMatchObject({ clean: true, newSinceHold: true });
    expect(view.suggestions.find((s) => s.name === "Lin Existing")).toMatchObject({ newSinceHold: false });

    await services.run(grantAccessRequest, manager, { associationId, accessRequestId: id, person: rita.person });
    expect(services.mailer.to(email).at(-1)!.subject).toBe("Your Test Lakes Owner Area access is ready to set up");
    expect((await viewAccessRequest(database, associationId, id, clock.now()))!.history.map((h) => h.outcome)).toEqual([
      "held",
      "granted",
    ]);
  });

  it("refuses to grant to someone who already has a login, or before the website is live", async () => {
    const setup = await launchedAssociation(database);
    const { services, associationId, manager, ownerId } = setup;
    await signedInOwner(database, setup, { ownerId: ownerId("Grace Hopper") });
    const { id } = await askOnline(setup, { name: "Grace Hopper", propertyAddress: "13 Egret Run" });
    const view = (await viewAccessRequest(database, associationId, id, setup.clock.now()))!;
    expect(view.cleanMatch).toBe(false);
    expect(view.suggestions[0]).toMatchObject({ name: "Grace Hopper", clean: true, hasLogin: true });
    await expect(
      services.run(grantAccessRequest, manager, { associationId, accessRequestId: id, person: view.suggestions[0]!.person }),
    ).rejects.toThrow("Grace Hopper already has an Owner Area login. If this request is theirs, refuse it as a duplicate.");

    const unlaunched = await launchedAssociation(database, { launch: false });
    await expect(
      unlaunched.services.run(
        submitAccessRequest,
        { kind: "person", id: crypto.randomUUID(), name: "Grace Hopper" },
        {
          associationId: unlaunched.associationId,
          name: "Grace Hopper",
          propertyAddress: "13 Egret Run",
          email: uniqueEmail(),
          statement: STATEMENT,
        },
      ),
    ).rejects.toThrow("This website isn't taking requests at the moment.");
  });

  it("records nothing when the human check fails, and checks the details before using it up", async () => {
    const setup = await launchedAssociation(database);
    const { services, associationId, clock } = setup;
    const email = uniqueEmail("requester");
    const details = { name: "Grace Hopper", propertyAddress: "13 Egret Run", email, telephone: "", statement: STATEMENT, words: wordsFor("720") };

    // A failed check is its own outcome: the form then points to the Management Firm (D-165).
    expect(await requestAccessOnline(services, fakeHumanCheck(false), browser(), associationId, { ...details, token: "anything" })).toEqual({
      kind: "human-check-failed",
    });
    // The fake check passes only its own widget's token: no token, no request.
    expect(await requestAccessOnline(services, fakeHumanCheck(), browser(), associationId, { ...details, token: "" })).toEqual({
      kind: "human-check-failed",
    });
    expect((await listAccessRequests(database, associationId, clock.now())).open).toEqual([]);
    expect(services.mailer.to(email)).toEqual([]);

    // A typing problem, or an unticked statement, is reported without asking the check.
    const unasked: HumanCheck = {
      widget: { kind: "fake", token: "" },
      verify: () => Promise.reject(new Error("The check should not be asked.")),
    };
    expect(
      await requestAccessOnline(services, unasked, browser(), associationId, { ...details, email: "not an address", token: "x" }),
    ).toEqual({ kind: "refused", message: '"not an address" is not an e-mail address.' });
    expect(
      await requestAccessOnline(services, unasked, browser(), associationId, { ...details, statement: null, token: "x" }),
    ).toEqual({ kind: "refused", message: "Tick the statement to confirm that you own the Parcel and request access." });
  });

  it("records a paper request only with its original attached, and keeps the original", async () => {
    const setup = await launchedAssociation(database);
    const { services, associationId, manager, clock } = setup;
    const files = createFileStore();
    const run = createCommandRunner({ database, clock, mailer: services.mailer, files });
    const request = {
      associationId,
      channel: "paper" as const,
      receivedOn: localDate(clock.now(), "America/New_York"),
      name: "Ada Lovelace",
      propertyAddress: "5 Egret Run",
      email: uniqueEmail("ada"),
      telephone: "(239) 555-0111",
    };

    await expect(run(recordAccessRequest, manager, { ...request, uploadId: null })).rejects.toThrow(
      "Attach the original request: a scan or photo of the letter, or the e-mail saved as a PDF.",
    );
    await expect(
      run(recordAccessRequest, manager, {
        ...request,
        uploadId: await upload(files, associationId, new TextEncoder().encode("just text"), "text/plain"),
      }),
    ).rejects.toThrow("The original request: The file must be");

    const original = new TextEncoder().encode("%PDF-1.4\nA letter asking for Owner Area access.\n%%EOF");
    const { accessRequestId, fileId } = await run(recordAccessRequest, manager, {
      ...request,
      uploadId: await upload(files, associationId, original, "application/pdf"),
    });
    const view = (await viewAccessRequest(database, associationId, accessRequestId, clock.now()))!;
    expect(view).toMatchObject({
      channel: "paper",
      statement: null,
      recordedBy: manager.name,
      file: { id: fileId, contentType: "application/pdf" },
      cleanMatch: true,
    });
    const kept = await database.inAssociation(associationId, (tx) => files.read(tx, fileId));
    expect(kept?.bytes).toEqual(original);
    // Recording a paper request e-mails nobody.
    expect(services.mailer.to(request.email)).toEqual([]);
    expect((await listEmailCopies(database, associationId)).some((m) => m.kind.startsWith("access_request"))).toBe(false);
  });
});
