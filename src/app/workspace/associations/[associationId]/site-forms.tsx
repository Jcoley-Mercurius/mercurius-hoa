"use client";

import { useActionState, useState } from "react";

import { CheckboxField, Field, FormProblem, RadioGroupField, SubmitButton } from "@/components/form";
import { EMPTY, useRoundedAction } from "./rounded-action";
import { launchSiteAction, takeSiteOfflineAction, tickLaunchContractsAction } from "./site-actions";

/**
 * Launches the Public Site and Owner Area with a typed authorising director,
 * recording the Previous website (D-071, D-147). Gaps on the checklist never
 * stop it.
 */
export function LaunchSiteForm({ associationId, relaunch }: { associationId: string; relaunch: boolean }) {
  const [state, action] = useRoundedAction(launchSiteAction.bind(null, associationId));
  return (
    <form action={action} noValidate>
      <FormProblem message={state.problem} />
      {/* Remounted each round, so the Previous website choice survives a problem. */}
      <LaunchFields key={state.round} values={state.values} />
      <SubmitButton>{relaunch ? "Bring the site back online" : "Launch the Public Site and Owner Area"}</SubmitButton>
    </form>
  );
}

function LaunchFields({ values }: { values: Record<string, string> | undefined }) {
  const [previous, setPrevious] = useState(values?.previousWebsite ?? "");
  return (
    <>
      <Field
        label="Authorising director"
        hint="The director who authorised the launch, as with every Publish."
        name="authorisingDirector"
        autoComplete="off"
        defaultValue={values?.authorisingDirector}
        required
      />
      <RadioGroupField
        legend="Previous website"
        hint="Where the Association's website was before, if it had one. It should be retired or redirected on launch day: the app never touches it."
        name="previousWebsite"
        options={[
          { value: "none", label: "There was no previous website" },
          { value: "address", label: "It was at an address" },
        ]}
        defaultValue={values?.previousWebsite}
        onChange={setPrevious}
      />
      {previous === "address" && (
        <Field
          label="Previous website's address"
          hint="Such as www.example-hoa.org."
          name="previousWebsiteAddress"
          autoComplete="off"
          defaultValue={values?.previousWebsiteAddress}
          required
        />
      )}
    </>
  );
}

/** Takes the live site offline with a reason and a typed director, after a warning (D-071). */
export function TakeSiteOfflineForm({ associationId }: { associationId: string }) {
  const [state, action] = useRoundedAction(takeSiteOfflineAction.bind(null, associationId));
  return (
    <form action={action} noValidate>
      <FormProblem message={state.problem} />
      {/* Remounted each round, so what was typed survives a problem. */}
      <div key={state.round}>
        <Field
          label="Why the site is going offline"
          hint="Logged with the change, such as “A document was posted by mistake”."
          name="reason"
          autoComplete="off"
          defaultValue={state.values?.reason}
          required
        />
        <Field
          label="Authorising director"
          hint="The director who authorised taking it offline."
          name="authorisingDirector"
          autoComplete="off"
          defaultValue={state.values?.authorisingDirector}
          required
        />
        <CheckboxField
          label="Take the Public Site and Owner Area offline"
          hint="Owners and the public see nothing of the Association until a Manager launches it again, and nothing can be published meanwhile."
          name="confirm"
          value="yes"
        />
      </div>
      <SubmitButton>Take the site offline now</SubmitButton>
    </form>
  );
}

/** Ticks the contracts line (L1) on the launch checklist (D-099). */
export function TickLaunchContractsForm({ associationId }: { associationId: string }) {
  const [state, action] = useActionState(tickLaunchContractsAction.bind(null, associationId), EMPTY);
  return (
    <form action={action}>
      <FormProblem message={state.problem} />
      <SubmitButton className="px-4 py-2 text-base">Tick: the current contracts are entered</SubmitButton>
    </form>
  );
}
