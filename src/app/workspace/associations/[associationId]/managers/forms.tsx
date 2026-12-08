"use client";

import { useActionState } from "react";

import { CheckboxField, Field, FormProblem, SubmitButton } from "@/components/form";
import { EMPTY } from "../rounded-action";
import { inviteManagerAction, removeManagerAction, resendManagerInvitationAction } from "./actions";

/** The Manager team's forms (D-067, D-068). */

export function InviteManagerForm({ associationId }: { associationId: string }) {
  const [state, action] = useActionState(inviteManagerAction.bind(null, associationId), EMPTY);
  return (
    <form action={action} noValidate>
      <FormProblem message={state.problem} />
      <Field
        label="Colleague's e-mail address"
        hint="They are e-mailed an invitation that lasts 7 days. Once they accept, they are a Manager equal to you."
        name="email"
        type="email"
        autoComplete="off"
        spellCheck={false}
        defaultValue={state.values?.email}
        required
      />
      <SubmitButton>Send the invitation</SubmitButton>
    </form>
  );
}

export function ResendManagerInvitationForm({ associationId, invitationId }: { associationId: string; invitationId: string }) {
  const [state, action] = useActionState(resendManagerInvitationAction.bind(null, associationId, invitationId), EMPTY);
  return (
    <form action={action}>
      <FormProblem message={state.problem} />
      <SubmitButton className="px-4 py-2 text-base">Send a new link</SubmitButton>
    </form>
  );
}

export function RemoveManagerForm({
  associationId,
  personId,
  name,
}: {
  associationId: string;
  personId: string;
  name: string;
}) {
  const [state, action] = useActionState(removeManagerAction.bind(null, associationId, personId), EMPTY);
  return (
    <form action={action} noValidate>
      <FormProblem message={state.problem} />
      <Field
        label={`Why ${name} is being removed`}
        hint="Logged with the removal, such as “Left Bayline Community Management on 30 November”."
        name="reason"
        autoComplete="off"
        defaultValue={state.values?.reason}
        required
      />
      <CheckboxField
        label={`Remove ${name} as a Manager`}
        hint="They lose access to this Association at once. Their name stays on what they did."
        name="confirm"
        value="yes"
      />
      <SubmitButton className="px-4 py-2 text-base">Remove {name} now</SubmitButton>
    </form>
  );
}
