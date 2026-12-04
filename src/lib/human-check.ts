/** The human check's parts the browser needs (D-165). The check itself is server code: src/server/site/human-check.ts. */

/** The form field the widget fills, as Turnstile names it. */
export const HUMAN_CHECK_FIELD = "cf-turnstile-response";

/** What the page needs to show the widget: Turnstile's site key, or the fake and the token it puts in the form. */
export type HumanCheckWidget = { kind: "turnstile"; siteKey: string } | { kind: "fake"; token: string };
