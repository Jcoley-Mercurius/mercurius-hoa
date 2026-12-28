/**
 * The screens a pull request's pictures can show, and which of them a change
 * needs (#235, D-307). See docs/launch/visual-review.md.
 */

export const SURFACES = ["Public Site", "Owner Area", "Workspace", "Board", "Staff Console", "Shared"] as const;
export type Surface = (typeof SURFACES)[number];

/** Who is signed in: people the tests make, or Pat Alvarez from the demo seed. */
export type Person = "Nobody" | "Pat Alvarez" | "A Unit Owner at Mangrove Key only" | "A Manager" | "A staff member";

/** Whose records a screen shows. All of them are fictional. */
const HERON_REACH_DATA = "Heron Reach, the demo seed (Chapter 720)";
const MANGROVE_KEY_DATA = "Mangrove Key, made by the tests (Chapter 718)";
type Data = typeof HERON_REACH_DATA | typeof MANGROVE_KEY_DATA | "Both Associations" | "None";

/** The addresses the pictures use, by the label before `.localhost`. */
export const HERON_REACH = "heronreach-demo";
/** The Chapter 718 Association the pictures make for themselves; no 718 demo exists. */
export const MANGROVE_KEY = "mangrove-key";

export interface Screen {
  /** Names the picture's file, so letters, digits and hyphens only. */
  id: string;
  surface: Surface;
  name: string;
  person: Person;
  data: Data;
  host: string;
  /** Its path, with `:name` for what world.ts made: ids differ between two databases. */
  path: string;
  /** What it answers, when that isn't 200. */
  status?: number;
  /** Its sign-in form is sent with a login nobody has, to show what a refusal looks like. */
  refused?: true;
  /** A page of the PDF at `path`: the first, or the first landscape one, where the Bid Comparison starts. */
  pdfPage?: "first" | "landscape";
  /** Widths it is always taken at, besides those every screen is. */
  alsoAt?: readonly number[];
}

const on =
  (surface: Surface, person: Person, host: string, data: Data) =>
  (id: string, name: string, path: string, more: Pick<Screen, "status" | "refused" | "pdfPage" | "alsoAt"> = {}): Screen => ({
    id,
    surface,
    name,
    person,
    data,
    host,
    path,
    ...more,
  });

const publicSite = on("Public Site", "Nobody", HERON_REACH, HERON_REACH_DATA);
const publicSite718 = on("Public Site", "Nobody", MANGROVE_KEY, MANGROVE_KEY_DATA);
const pat = on("Owner Area", "Pat Alvarez", HERON_REACH, HERON_REACH_DATA);
const owner718 = on("Owner Area", "A Unit Owner at Mangrove Key only", MANGROVE_KEY, MANGROVE_KEY_DATA);
const stranger = on("Owner Area", "A Unit Owner at Mangrove Key only", HERON_REACH, HERON_REACH_DATA);
const manager = on("Workspace", "A Manager", "app", HERON_REACH_DATA);
const manager718 = on("Workspace", "A Manager", "app", MANGROVE_KEY_DATA);
const signedOut = on("Workspace", "Nobody", "app", "None");
const board = on("Board", "Nobody", "app", HERON_REACH_DATA);
const staff = on("Staff Console", "A staff member", "staff", "Both Associations");

/** The smallest phone and a tablet, for the Notice page: it was wider than a phone's window (#226). */
const NOTICE_ALSO_AT = [320, 768];

/** A link that opens nothing. */
const NO_SUCH_LINK = "AAAAAAAAAAAAAAAAAAAAAA";

export const SCREENS: readonly Screen[] = [
  publicSite("public-homepage", "Homepage", "/"),
  publicSite("public-notices", "Notices Page", "/notices"),
  publicSite("public-access-request", "Access request", "/access-request"),
  publicSite("public-accessibility", "Accessibility", "/accessibility"),
  publicSite("public-sign-in", "Sign-in", "/sign-in"),
  publicSite("public-sign-in-code", "Sign-in code", "/sign-in/code"),
  publicSite718("public-718-homepage", "Homepage", "/"),
  publicSite718("public-718-notices", "Notices Page", "/notices"),
  publicSite718("public-718-invitation", "Owner invitation", "/invitation/:ownerInvitation"),

  pat("owner-area", "Owner Area", "/owner-area"),
  pat("owner-documents", "Association documents", "/owner-area/documents"),
  pat("owner-meetings", "Meeting documents", "/owner-area/meetings"),
  pat("owner-contracts", "Current contracts", "/owner-area/contracts"),
  pat("owner-bid-lists", "Bid Lists", "/owner-area/bid-lists"),
  pat("owner-your-details", "Your details", "/owner-area/your-details"),
  pat("owner-your-login", "Your login", "/owner-area/your-login"),
  stranger("owner-no-access", "No Owner Area access", "/owner-area"),
  owner718("owner-718-documents", "Association documents", "/owner-area/documents"),
  owner718("owner-718-contracts", "Current contracts, none yet", "/owner-area/contracts"),

  manager("workspace-needs-attention", "Needs attention", "/associations/:heronReach"),
  manager("workspace-bid-request", "Bid Request", "/associations/:heronReach/bid-requests/:bidRequest"),
  manager("workspace-bid-comparison", "Bid Comparison", "/associations/:heronReach/bid-requests/:bidRequest/comparison"),
  manager("workspace-notice", "Notice with Board Packet", "/associations/:heronReach/notices/:notice", { alsoAt: NOTICE_ALSO_AT }),
  manager("workspace-contracts", "Contracts", "/associations/:heronReach/contracts"),
  manager("workspace-documents", "Association documents", "/associations/:heronReach/documents"),
  manager("workspace-roster", "Roster", "/associations/:heronReach/roster"),
  manager("workspace-record", "Association record", "/associations/:heronReach/record"),
  manager718("workspace-718-needs-attention", "Needs attention", "/associations/:mangroveKey"),
  manager718("workspace-718-notice-draft", "Notice, draft", "/associations/:mangroveKey/notices/:draftNotice", { alsoAt: NOTICE_ALSO_AT }),
  manager718("workspace-718-documents", "Association documents", "/associations/:mangroveKey/documents"),
  manager718("workspace-718-contracts", "Contracts, none yet", "/associations/:mangroveKey/contracts"),
  manager718("workspace-718-record", "Association record", "/associations/:mangroveKey/record"),
  signedOut("workspace-sign-in", "Sign-in", "/sign-in"),
  signedOut("workspace-sign-in-refused", "Sign-in, refused", "/sign-in", { refused: true }),
  signedOut("workspace-sign-in-code", "Sign-in code", "/sign-in/code"),
  on("Workspace", "Nobody", "app", MANGROVE_KEY_DATA)("workspace-invitation", "Manager invitation", "/invitation/:managerInvitation"),
  signedOut("workspace-forgot-password", "Forgotten password", "/forgot-password"),
  signedOut("workspace-reset-password", "Password reset", `/reset-password/${NO_SUCH_LINK}`),

  board("board-packet", "Board Packet share page", "/p/:shareLink"),
  on("Board", "Nobody", "app", "None")("board-packet-not-valid", "Board Packet link that isn't valid", `/p/${NO_SUCH_LINK}`),
  board("board-packet-pdf-first", "Board Packet PDF, first page", "/p/:shareLink/pdf", { pdfPage: "first" }),
  board("board-packet-pdf-comparison", "Board Packet PDF, Bid Comparison", "/p/:shareLink/pdf", { pdfPage: "landscape" }),

  staff("staff-associations", "Associations", "/"),
  staff("staff-referral-requests", "Referral Requests", "/referral-requests"),
  staff("staff-vendors", "Vendors", "/vendors"),
  on("Staff Console", "Nobody", "staff", "None")("staff-sign-in", "Sign-in", "/sign-in"),

  on("Shared", "Nobody", "nobody-here", "None")("no-website", "No website here", "/", { status: 404 }),
];

/** Phone and desktop, in CSS pixels. */
const WIDTHS = [390, 1440];
/** For a change to a shared file. */
const SHARED_WIDTHS = [360, 390, 768, 1280, 1440];

/**
 * Which surfaces a file shows on, by where it is: the first match wins, and a
 * file that matches nothing shows nowhere. Anything the app is built from that
 * isn't one surface's own counts as shared, so a file nobody thought of here
 * gets too many pictures and not too few.
 */
const SHOWS_ON: readonly [RegExp, readonly Surface[] | "shared"][] = [
  [/^src\/app\/site\/\[subdomain\]\/owner-area\//, ["Owner Area"]],
  // The site's own frame, and what its sign-in and invitation pages share with the Owner Area.
  [/^src\/app\/site\/\[subdomain\]\/(layout|load|owner-[\w-]+)\.tsx?$/, ["Public Site", "Owner Area"]],
  [/^src\/app\/site\//, ["Public Site"]],
  [/^src\/app\/workspace\/p\//, ["Board"]],
  [/^src\/app\/workspace\/layout\.tsx$/, ["Workspace", "Board"]],
  [/^src\/app\/workspace\//, ["Workspace"]],
  [/^src\/app\/staff-console\//, ["Staff Console"]],
  // Scheduled jobs: no screen.
  [/^src\/app\/api\/cron\//, []],
  [/^(src|public|supabase\/migrations)\//, "shared"],
  [/^(package(-lock)?\.json|tsconfig\.json|(next|postcss)\.config\.\w+|supabase\/config\.toml)$/, "shared"],
  // How the pictures are taken, and the test helpers that uses: every one could change.
  [/^(tests\/pictures\/|\.github\/workflows\/pictures\.yml$|playwright\.config\.ts$)/, "shared"],
  [/^tests\/(e2e\/(addresses|workspace)|integration\/support|support\/totp)\.ts$/, "shared"],
];

export interface Choice {
  surfaces: Surface[];
  screens: Screen[];
  widths: number[];
}

/** A screen's own widths, narrowest first, when every screen is taken at `widths`. */
export function widthsOf({ alsoAt = [] }: Screen, widths: readonly number[]): number[] {
  return [...new Set([...widths, ...alsoAt])].sort((a, b) => a - b);
}

/** The screens, and the widths, that a change to `files` needs pictures of. */
export function choosePictures(files: readonly string[]): Choice {
  const places = files.map((file) => SHOWS_ON.find(([where]) => where.test(file))?.[1] ?? []);
  const shared = places.includes("shared");
  const touched = new Set(places.flatMap((place) => (place === "shared" ? SURFACES : place)));
  return {
    surfaces: SURFACES.filter((surface) => touched.has(surface)),
    screens: SCREENS.filter((screen) => touched.has(screen.surface)),
    widths: shared ? SHARED_WIDTHS : WIDTHS,
  };
}

/** The address a page ended on when it isn't the `wanted` one: another Association's can have the same path. */
export function elsewhere(wanted: string, got: string): string | null {
  const [from, to] = [new URL(wanted), new URL(got)];
  return from.host === to.host && from.pathname === to.pathname ? null : `${to.host}${to.pathname}`;
}
