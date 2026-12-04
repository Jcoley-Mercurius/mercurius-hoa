import type { HumanCheckWidget } from "@/lib/human-check";
import { turnstileKeys } from "@/server/env";

/**
 * The human check on the public Access Request form (D-057, D-165): Cloudflare
 * Turnstile when deployed, a fake locally and in tests. The browser's widget puts
 * a one-use token in the form; the server asks the check whether it passes. When
 * it doesn't, the form points to the Management Firm instead. Nothing gets around
 * the check: there is no other way in.
 */

export { HUMAN_CHECK_FIELD, type HumanCheckWidget } from "@/lib/human-check";

export interface HumanCheck {
  widget: HumanCheckWidget;
  /** Whether the token passes. Never throws: a check that can't be made fails. */
  verify(token: string, remoteIp: string): Promise<boolean>;
}

/** The token the fake widget puts in the form, and the fake check passes. */
export const FAKE_HUMAN_CHECK_TOKEN = "fake-human-check-passed";

/** A fake that passes its own widget's token, or, given a fixed answer, always says that. */
export function fakeHumanCheck(answer?: boolean): HumanCheck {
  return {
    widget: { kind: "fake", token: FAKE_HUMAN_CHECK_TOKEN },
    verify: async (token) => answer ?? token === FAKE_HUMAN_CHECK_TOKEN,
  };
}

const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export function turnstileHumanCheck(siteKey: string, secretKey: string, fetcher: typeof fetch = fetch): HumanCheck {
  return {
    widget: { kind: "turnstile", siteKey },
    async verify(token, remoteIp) {
      if (!token) return false;
      const body = new URLSearchParams({ secret: secretKey, response: token });
      if (remoteIp && remoteIp !== "unknown") body.set("remoteip", remoteIp);
      try {
        const response = await fetcher(SITEVERIFY, { method: "POST", body, signal: AbortSignal.timeout(10_000) });
        if (!response.ok) return false;
        const result = (await response.json()) as { success?: unknown };
        return result.success === true;
      } catch (error) {
        console.error(`Turnstile couldn't be asked: ${error instanceof Error ? error.message : String(error)}`);
        return false;
      }
    },
  };
}

/** The configured check: Turnstile when its keys are set, otherwise the fake (see turnstileKeys). */
export function defaultHumanCheck(): HumanCheck {
  const keys = turnstileKeys();
  return keys ? turnstileHumanCheck(keys.siteKey, keys.secretKey) : fakeHumanCheck();
}
