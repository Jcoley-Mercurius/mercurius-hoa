import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { USABLE_STAFF_LOGIN } from "@/server/staff-console/logins";

// The launch wizard counts usable staff logins through Supabase's read-only
// query endpoint, so it can't import the runtime's test: it carries a copy.
// This keeps the copy identical, so the wizard and npm run staff:add agree on
// when a database already has a staff login (#75 re-review).
describe("the launch wizard's usable-staff test (#75)", () => {
  const wizard = readFileSync("scripts/launch-wizard.sh", "utf8");

  it("is the runtime's own, word for word", () => {
    const copy = wizard.match(/read -r -d '' USABLE_STAFF_LOGIN <<'SQL' \|\| true\n([^\n]*)\nSQL\n/);
    expect(copy?.[1]).toBe(USABLE_STAFF_LOGIN);
  });

  it("counts over the same table, under the same alias", () => {
    expect(wizard).toContain(`USABLE_STAFF_SQL="select count(*)::int as n from staff.\\"user\\" u where $USABLE_STAFF_LOGIN"`);
  });
});
