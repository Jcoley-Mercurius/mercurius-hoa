"use client";

import Script from "next/script";
import { useActionState, useEffect, useRef, useState } from "react";

import { CheckboxField, Field, FormProblem, SubmitButton } from "@/components/form";
import { HUMAN_CHECK_FIELD, type HumanCheckWidget } from "@/lib/human-check";
import { requestAccessAction, type AccessRequestFormState } from "./access-request-actions";

/**
 * The public Access Request form (D-057), behind the human check (D-165). The
 * fields remount after every action, so what was typed comes back after a
 * problem and the check starts again: its token works once.
 */
export function AccessRequestForm({
  subdomain,
  statement,
  parcel,
  widget,
  fallback,
}: {
  subdomain: string;
  statement: string;
  /** The chapter's word for a Parcel (D-257). */
  parcel: string;
  widget: HumanCheckWidget;
  /** "Can't complete this check? Contact <Management Firm> instead", with their details. */
  fallback: React.ReactNode;
}) {
  const [state, action] = useActionState(requestAccessAction.bind(null, subdomain), {
    problem: null,
    round: 0,
  } satisfies AccessRequestFormState);
  const typed = (name: string) => state.values?.[name] ?? "";
  return (
    <form action={action} noValidate aria-label="Ask for Owner Area access">
      <FormProblem message={state.problem} />
      <div key={state.round}>
        <Field label="Your full name" name="name" autoComplete="name" defaultValue={typed("name")} required />
        <Field
          label={`The property address of your ${parcel}`}
          hint="The address of the home or lot you own here, not your mailing address if it's different."
          name="propertyAddress"
          defaultValue={typed("propertyAddress")}
          required
        />
        <Field
          label="E-mail address for your login"
          hint="We'll e-mail a receipt here now, and later either a link to set up your login or why we couldn't. This doesn't sign you up for notices by e-mail."
          name="email"
          type="email"
          autoComplete="email"
          spellCheck={false}
          defaultValue={typed("email")}
          required
        />
        <Field
          label="Telephone (optional)"
          hint="In case the management office needs to check something with you."
          name="telephone"
          type="tel"
          autoComplete="tel"
          defaultValue={typed("telephone")}
        />
        <CheckboxField
          label={statement}
          hint="This is your written request for Owner Area access. It is kept with the Association's records."
          name="statement"
          value={statement}
          defaultChecked={typed("statement") === "on"}
          required
        />
        <fieldset className="mb-6">
          <legend className="font-semibold">Check that you&apos;re a person</legend>
          <HumanCheckField widget={widget} />
          <p className={state.humanCheckFailed ? "mt-2 max-w-prose font-semibold" : "mt-2 max-w-prose"}>
            Can&apos;t complete this check? Contact {fallback} instead.
          </p>
        </fieldset>
      </div>
      <SubmitButton>Send my request</SubmitButton>
    </form>
  );
}

type TurnstileApi = {
  render(element: HTMLElement, options: Record<string, unknown>): string;
  remove(widgetId: string): void;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

/** Turnstile's widget, which adds its token to the form; or the fake's token, locally and in tests. */
function HumanCheckField({ widget }: { widget: HumanCheckWidget }) {
  if (widget.kind === "fake") {
    return (
      <>
        <input type="hidden" name={HUMAN_CHECK_FIELD} value={widget.token} />
        <p className="mt-2 text-muted-foreground">This test server uses a stand-in check that every visitor passes.</p>
      </>
    );
  }
  return <Turnstile siteKey={widget.siteKey} />;
}

function Turnstile({ siteKey }: { siteKey: string }) {
  const container = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const turnstile = window.turnstile;
    if (!ready || !turnstile || !container.current) return;
    const widgetId = turnstile.render(container.current, {
      sitekey: siteKey,
      "response-field-name": HUMAN_CHECK_FIELD,
      language: "en",
    });
    return () => turnstile.remove(widgetId);
  }, [ready, siteKey]);
  return (
    <>
      <Script
        src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
        strategy="afterInteractive"
        onReady={() => setReady(true)}
      />
      <div ref={container} className="mt-2 min-h-[65px]" />
    </>
  );
}
