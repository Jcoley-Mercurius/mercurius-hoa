/**
 * A condominium's own launch checklist lines (D-269), both product choices. A
 * Chapter 720 Association has neither. Shared by the server and the Workspace's
 * forms.
 */

export const CONDOMINIUM_LAUNCH_LINES = ["division_account", "notice_location_rule"] as const;

export type CondominiumLaunchLine = (typeof CONDOMINIUM_LAUNCH_LINES)[number];

export function isCondominiumLaunchLine(value: unknown): value is CondominiumLaunchLine {
  return (CONDOMINIUM_LAUNCH_LINES as readonly unknown[]).includes(value);
}

/** Each line as the checklist names it, the statute it comes from, and what its tick says. */
export const CONDOMINIUM_LAUNCH_LINE_INFO: Record<CondominiumLaunchLine, { label: string; citation: string; tick: string }> = {
  division_account: {
    label: "Website address entered in the association's online account with the Division",
    citation: "§ 718.501(2)(d), (3)(a)7.",
    tick: "the website address is entered in the Division online account",
  },
  notice_location_rule: {
    label: "Board rule designates where notices are posted on the condominium property, and the website posting procedure",
    citation: "§ 718.112(2)(c)2.",
    tick: "the Board's rule designates where notices are posted, and the website posting procedure",
  },
};
