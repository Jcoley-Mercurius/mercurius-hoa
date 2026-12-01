export const E2E_PORT = 3290;

/** The address of a surface in end-to-end tests: `<label>.localhost`. */
export function address(label: string, path = "/"): string {
  return `http://${label}.localhost:${E2E_PORT}${path}`;
}

/** R for end-to-end tests: 16 November 2026, 14:00 US Eastern. */
export const PINNED_R = new Date("2026-11-16T19:00:00Z");

export const NOT_LAUNCHED = "e2e-not-launched";
export const OFFLINE = "e2e-offline";
