#!/usr/bin/env bash
# shellcheck disable=SC2016,SC2015,SC2012
# SC2016: each stub's body is single-quoted on purpose, to expand when it runs.
# SC2015: pass and fail always succeed, so "test && pass || fail" is if/else.
# SC2012: ls lists migration files this harness named itself.
#
# Checks scripts/launch-wizard.sh without touching any service or this
# checkout. Each case runs the wizard in a throwaway git repository, with every
# outside tool (vercel, supabase, curl, gh, npm, date, browsers) a stub that
# answers as Vercel, Supabase, GitHub and the network would, and logs each call.
# git itself is real, except git push and git remote get-url, which are stubs.
# Vercel's Domains page refuses a branch's domain until that branch exists, as
# Vercel did on 2026-12-15 (git_branch_not_found).
#
# The stubs are strict: they accept only the command forms the pinned CLIs
# document (Vercel CLI 69.2.0's own help, Supabase CLI 2.116.0, gh, curl as the
# wizard uses it), and log anything else as UNKNOWN, which every case rejects.
#
#   bash scripts/launch-wizard.test.sh
#
# CI runs it (.github/workflows/ci.yml).

set -euo pipefail

[[ -f scripts/launch-wizard.sh ]] || { echo "Run from the repository root."; exit 2; }
WIZARD="$(pwd)/scripts/launch-wizard.sh"

W=$(mktemp -d)
trap 'rm -rf "$W"' EXIT
STUBS="$W/stubs"; mkdir -p "$STUBS" "$W/home/.supabase" "$W/tmp" "$W/dpl"
chmod 755 "$W/home"
printf 'TOKENLEAK' > "$W/home/.supabase/access-token"
LOG="$W/calls.log"
LH="$W/home/.mercurius-hoa-launch"; STATE_FILE="$LH/state"
REAL_DATE=$(command -v date); REAL_GIT=$(command -v git)
PROD=bdxfvyrivtworcqqrqiq; STAGING=sgotjfitvwjkgffpyyre
TEAM=team_zluDhTEetiYkyTDXePcbq3Tj; PROJECT=prj_dM7Ui47EBd4jzXwKvkHFDKw3AkAq
D=mercuriuscommunities.com
export W STUBS LOG LH STATE_FILE REAL_DATE REAL_GIT PROD STAGING TEAM PROJECT D

# ── a throwaway repository holding the wizard ─────────────────────────────
# make_repo [UNAPPROVED_DECISION]: D-296 and D-297 approved unless named.
make_repo() {
  rm -rf "$W/repo"; mkdir -p "$W/repo/scripts" "$W/repo/supabase/migrations" "$W/repo/node_modules/.bin" "$W/repo/docs/product"
  cd "$W/repo"
  cp "$WIZARD" scripts/launch-wizard.sh
  printf '// stub\n' > scripts/add-staff-member.ts
  printf '{"name":"t","scripts":{"staff:add":"true"}}\n' > package.json
  printf '{"packages":{"node_modules/supabase":{"version":"2.116.0"}}}\n' > package-lock.json
  printf '.env*\nnode_modules/\nsupabase/.temp/\n' > .gitignore
  printf 'project_id = "t"\n' > supabase/config.toml
  for v in 20270101000000 20270102000000 20270103000000; do printf 'select 1;\n' > "supabase/migrations/${v}_m.sql"; done
  { printf '# Decisions\n\n## Approved\n\n| ID | Date | Decision |\n|---|---|---|\n'
    for d in D-296 D-297; do [[ "$d" == "${1:-}" ]] || printf '| %s | 2026-12-14 | approved |\n' "$d"; done
    printf '\n## Proposed / Open\n\n'
    [[ -n "${1:-}" ]] && printf '| %s | (proposed) | not yet |\n' "$1"
  } > docs/product/decisions.md
  stub_supabase > node_modules/.bin/supabase; chmod +x node_modules/.bin/supabase
  git init -q && git add -A && git -c user.email=t@t -c user.name=t commit -qm init
  # The repository's own Supabase link: the wizard must never touch it.
  mkdir -p supabase/.temp; echo sentinel > supabase/.temp/project-ref
  SHA=$(git rev-parse HEAD); export SHA
}

# ── stubs ─────────────────────────────────────────────────────────────────
stub() { printf '#!/usr/bin/env bash\n%s\n' "$2" > "$STUBS/$1"; chmod +x "$STUBS/$1"; }

stub vercel '
log() { echo "$*" >> "$LOG"; }
unknown() { log "UNKNOWN vercel $*"; exit 64; }
if [[ "$*" == --version ]]; then printf "Vercel CLI %s\n%s\n" "${STUB_VERCEL_VERSION:-69.2.0}" "${STUB_VERCEL_VERSION:-69.2.0}"; exit 0; fi
[[ "${1:-}" == --scope && "${2:-}" == "$TEAM" ]] || unknown "$@"
[[ "${VERCEL_ORG_ID:-}" == "$TEAM" && "${VERCEL_PROJECT_ID:-}" == "$PROJECT" ]] || unknown "(no VERCEL_ORG_ID/VERCEL_PROJECT_ID)" "$@"
shift 2
case "$1" in
  whoami) [[ $# == 1 ]] || unknown "$@"; echo tester ;;
  api)
    path="$2"; shift 2
    [[ "${1:-} ${2:-}" == "-X GET" ]] || unknown api "$path" "$@"
    shift 2; query=""
    while [[ "${1:-}" == -q ]]; do query+=" $2"; shift 2; done
    [[ "$*" == --raw && "$query" == *" teamId=$TEAM"* ]] || unknown api "$path$query" "$@"
    log "vercel api GET $path$query"
    node "$STUBS/vercel-api.js" "$path" "$query" ;;
  env)
    sub="$2"; name="$3"; shift 3
    case "$sub" in
      add)
        [[ $# == 7 && "$1" == --environment && "$2" =~ ^(production|preview)$ && "$3" =~ ^--(no-)?sensitive$ \
           && "$4 $5 $6 $7" == "--force --yes --project $PROJECT" ]] || unknown env add "$name" "$@"
        value=$(cat); log "vercel env add $name $2 $3"
        [[ "$name" == "${STUB_ENV_ADD_FAIL:-}" ]] && exit 1
        [[ "$name" == "${STUB_ENV_ADD_NOOP:-}" ]] && exit 0
        [[ -n "$value" ]] || { log "EMPTY VALUE for $name"; exit 1; }
        node "$STUBS/env.js" add "$name" "$2" "${3#--}" ;;
      remove)
        [[ "${1:-}" == --environment ]] || unknown env remove "$name" "$@"
        target="$2"; branch=""; shift 2
        if [[ "${1:-}" == --git-branch ]]; then branch="$2"; shift 2; fi
        [[ "$*" == "--confirm-name $name --project $PROJECT" ]] || unknown env remove "$name" "$@"
        log "vercel env remove $name $target ${branch:-*}"
        [[ -n "${STUB_ENV_RM_FAIL:-}" ]] && exit 1
        node "$STUBS/env.js" remove "$name" "$target" "$branch" ;;
      *) unknown env "$sub" "$name" "$@" ;;
    esac ;;
  project)
    [[ "$*" == "project protection enable mercurius-hoa --vercel-authentication --deployment-type all --yes" ]] || unknown "$@"
    log "vercel project protection enable all"
    [[ -n "${STUB_PROTECT_FAIL:-}" ]] && exit 1
    echo all > "$W/protection" ;;
  *) unknown "$@" ;;
esac
exit 0'

cat > "$STUBS/vercel-api.js" <<'JS'
const fs = require("fs"), e = process.env, W = e.W, P = e.PROJECT, path = process.argv[2];
const query = Object.fromEntries((process.argv[3] || "").trim().split(/\s+/).filter(Boolean).map((kv) => kv.split("=")));
const read = (f) => fs.readFileSync(W + "/" + f, "utf8");
const out = (o) => process.stdout.write(JSON.stringify(o));
let m;
if (path === `/v9/projects/${P}`) {
  const p = read("protection").trim();
  out({ id: P, name: e.STUB_PROJECT_NAME || "mercurius-hoa", accountId: e.STUB_ACCOUNT || e.TEAM,
        link: { type: "github", org: "Jcoley-Mercurius", repo: e.STUB_REPO || "mercurius-hoa", productionBranch: "main" },
        ssoProtection: p === "none" ? null : { deploymentType: p },
        protectionBypass: JSON.parse(read("bypass.json")), optionsAllowlist: null });
} else if (path === `/v10/projects/${P}/env`) {
  if (e.STUB_ENV_BROKEN) out({ error: { code: "forbidden" } });
  else { const o = JSON.parse(read("envs.json")); if (e.STUB_ENV_PAGED) o.pagination = { next: 123 }; out(o); }
} else if (path === `/v9/projects/${P}/domains`) {
  out(JSON.parse(read("domains.json")));
} else if ((m = path.match(/^\/v4\/aliases\/(.+)$/))) {
  // As Vercel does: the alias is matched as written, so "%2A.domain" isn't "*.domain" (404, 2026-12-18).
  const host = m[1], aliases = JSON.parse(read("aliases.json"));
  if (!aliases[host]) process.exit(1);
  out({ alias: host, deploymentId: aliases[host], projectId: P });
} else if (path === "/v7/deployments") {
  // Only the documented filters, all three. Vercel builds a branch only once it exists.
  if (query.projectId !== P || !query.branch || !/^[0-9a-f]{40}$/.test(query.sha || "")) {
    fs.appendFileSync(e.LOG, `UNKNOWN vercel deployments query ${process.argv[3]}\n`); process.exit(64);
  }
  const pushed = fs.existsSync(W + "/release-ref") ? read("release-ref").trim() : "";
  const list = fs.readdirSync(W + "/dpl").map((f) => JSON.parse(read("dpl/" + f)))
    .filter((d) => d.projectId === P && d.meta.githubCommitRef === query.branch && d.meta.githubCommitSha === query.sha
                   && (query.branch !== "release" || pushed === query.sha))
    .map((d) => ({ uid: d.id, target: d.target, created: d.createdAt, state: d.readyState }));
  out({ deployments: list, pagination: { count: list.length, next: null } });
} else if ((m = path.match(/^\/v13\/deployments\/(dpl_[A-Za-z0-9]+)$/))) {
  if (!fs.existsSync(`${W}/dpl/${m[1]}.json`)) process.exit(1);
  process.stdout.write(read(`dpl/${m[1]}.json`));
} else {
  fs.appendFileSync(e.LOG, `UNKNOWN vercel api path ${path}\n`); process.exit(64);
}
JS

cat > "$STUBS/env.js" <<'JS'
const fs = require("fs"), f = process.env.W + "/envs.json";
const [op, key, target, arg] = process.argv.slice(2);
const o = JSON.parse(fs.readFileSync(f, "utf8"));
if (op === "add") {
  o.envs = o.envs.filter((e) => !(e.key === key && e.target.includes(target) && !e.gitBranch));
  o.envs.push({ id: "env_" + Math.random().toString(36).slice(2, 10), key, target: [target],
                type: arg === "sensitive" ? "sensitive" : "encrypted", updatedAt: Date.now() });
} else {
  o.envs = o.envs.filter((e) => !(e.key === key && e.target.includes(target) && (e.gitBranch || "") === (arg || "")));
}
fs.writeFileSync(f, JSON.stringify(o));
JS

stub_supabase() { cat <<'EOF'
#!/usr/bin/env bash
unknown() { echo "UNKNOWN supabase $*" >> "$LOG"; exit 64; }
if [[ "$*" == --version ]]; then echo "${STUB_SUPABASE_VERSION:-2.116.0}"; exit 0; fi
[[ "${1:-}" == --workdir ]] || unknown "$@"
wd="$2"; shift 2
case "$wd" in "$LH"/supabase.*) ;; *) unknown "--workdir $wd $*" ;; esac
[[ -d "$wd/supabase/migrations" && -f "$wd/supabase/config.toml" ]] || unknown "nothing copied to $wd"
echo "supabase $* pw=${SUPABASE_DB_PASSWORD:+set} workdir=private" >> "$LOG"
case "$1 ${2:-}" in
  "link --project-ref")
    [[ $# == 3 ]] || unknown "$@"
    mkdir -p "$wd/supabase/.temp"; echo "${STUB_LINK_REF:-$3}" > "$wd/supabase/.temp/project-ref" ;;
  "db dump")
    ref=$(cat "$wd/supabase/.temp/project-ref"); shift 2
    [[ "${1:-}" == --linked ]] || unknown db dump "$@"; shift
    [[ "${1:-}" == --role-only || "${1:-}" == --data-only ]] && shift
    [[ "${1:-}" == -f && $# == 2 ]] || unknown db dump "$@"
    echo "-- dump of $ref $RANDOM" > "$2" ;;
  "db push")
    ref=$(cat "$wd/supabase/.temp/project-ref"); shift 2
    [[ "$*" == --linked || "$*" == "--linked --dry-run" ]] || unknown db push "$@"
    if [[ "$*" != *--dry-run* ]]; then
      [[ "${STUB_PUSH_FAIL:-}" == "$ref" ]] && { echo "ERROR: migration failed" >&2; exit 1; }
      if [[ "${STUB_PUSH_PARTIAL:-}" == "$ref" ]]; then ls "$wd/supabase/migrations" | cut -d_ -f1 | head -n2 > "$W/remote-$ref"
      else ls "$wd/supabase/migrations" | cut -d_ -f1 > "$W/remote-$ref"; fi
    fi ;;
  *) unknown "$@" ;;
esac
exit 0
EOF
}

stub curl '
unknown() { echo "UNKNOWN curl $*" >> "$LOG"; exit 64; }
url=""; mode=get; body=""; bearer=none
while (( $# )); do
  case "$1" in
    -s|-sS|--fail) ;;
    --max-time) shift ;;
    -o) [[ "$2" == /dev/null ]] || unknown "-o $2"; shift ;;
    -D) [[ "$2" == - ]] || unknown "-D $2"; mode=headers; shift ;;
    -H) case "$2" in
          @*) f="${2#@}"
              if [[ "$f" == /dev/fd/* ]] && grep -qx "Authorization: Bearer TOKENLEAK" "$f"; then bearer=fd; else bearer=FILE; fi ;;
          "Content-Type: application/json"|"accept: application/dns-json") ;;
          *) unknown "-H $2" ;;
        esac; shift ;;
    --data-binary) [[ "$2" == @- ]] || unknown "--data-binary $2"; body=$(cat); shift ;;
    https://*) url="$1" ;;
    *) unknown "$1" ;;
  esac
  shift
done
echo "curl $url $mode bearer=$bearer" >> "$LOG"
host="${url#https://}"; host="${host%%/*}"
[[ "$host" == api.supabase.com && "$bearer" != fd ]] && unknown "Supabase call without a piped token: $url"
[[ -n "$body" && "$url" != */database/query/read-only ]] && unknown "a body sent to $url"
case "$url" in
  https://api.supabase.com/v1/projects/*/database/migrations)
    ref="${url#*/projects/}"; ref="${ref%%/*}"
    node -e "process.stdout.write(JSON.stringify(require(\"fs\").readFileSync(process.argv[1],\"utf8\").split(\"\n\").filter(Boolean).map(v=>({version:v}))))" "$W/remote-$ref" ;;
  https://api.supabase.com/v1/projects/*/database/query/read-only) node "$STUBS/query.js" "$body" ;;
  https://api.supabase.com/v1/projects/*)
    ref="${url##*/}"; name=mercurius-hoa; [[ $ref == "$STAGING" ]] && name=mercurius-hoa-staging
    echo "{\"id\":\"$ref\",\"organization_id\":\"${STUB_ORG:-ttxymskhfjvjzqguhodc}\",\"name\":\"$name\"}" ;;
  *dns-query*) echo "{\"Answer\":[{\"data\":\"ns1.vercel-dns.com.\"}]}" ;;
  *)
    [[ "$mode" == headers ]] || unknown "a page fetched without -D -: $url"
    p=$(cat "$W/protection"); protected=0
    case "$host" in
      *.staging.$D|*.vercel.app) [[ $p != none ]] && protected=1 ;;
      *) [[ $p == all ]] && protected=1 ;;
    esac
    [[ " ${STUB_PUBLIC_HOSTS:-} " == *" $host "* ]] && protected=0
    if (( protected )); then code=401; elif [[ $host == no-such-association.* ]]; then code=404; else code=200; fi
    [[ -n "${STUB_HTTP:-}" ]] && code="$STUB_HTTP"
    printf "HTTP/2 %s\r\nserver: %s\r\n" "$code" "${STUB_SERVER:-Vercel}"
    [[ -n "${STUB_MITIGATED:-}" ]] && printf "x-vercel-mitigated: %s\r\n" "$STUB_MITIGATED"
    [[ -n "${STUB_LOCATION:-}" ]] && printf "location: %s\r\n" "$STUB_LOCATION"
    [[ $host == heronreach-demo.$D && $code == 200 ]] && printf "x-robots-tag: noindex, nofollow\r\n"
    printf "\r\n" ;;
esac
exit 0'

cat > "$STUBS/query.js" <<'JS'
const e = process.env, q = JSON.parse(process.argv[2]).query;
const log = (s) => require("fs").appendFileSync(e.LOG, s + "\n");
const out = (o) => process.stdout.write(JSON.stringify(o));
if (/live_associations/.test(q)) {
  log("query fixtures");
  out([{ live_associations: +(e.STUB_LIVE || 0), real_people: +(e.STUB_PEOPLE || 0), staff_logins: +(e.STUB_FIXTURE_STAFF || 0), stored_files: 3 }]);
} else if (/heronreach-demo/.test(q)) out([{ n: +(e.STUB_DEMO_N ?? 1) }]);
else if (/membership_change/.test(q) && /u\.email = '[a-z0-9._%+-]+@[a-z0-9.-]+'$/.test(q)) { log("query usable staff at address"); out([{ n: +(e.STUB_MINE || 0) }]); }
else if (/membership_change/.test(q)) { log("query usable staff"); out([{ n: +(e.STUB_STAFF_COUNT || 0) }]); }
else { log("UNKNOWN query " + q); process.exit(64); }
JS

stub gh '
echo "gh $*" >> "$LOG"
case "$*" in
  "auth status") exit 0 ;;
  "api repos/Jcoley-Mercurius/mercurius-hoa/issues/comments/"[0-9]*) node "$STUBS/receipt.js" comment "${2##*/}" ;;
  "api --paginate --slurp repos/Jcoley-Mercurius/mercurius-hoa/issues/75/comments") node "$STUBS/receipt.js" thread ;;
  "api repos/Jcoley-Mercurius/mercurius-hoa/git/matching-refs/heads/release")
    [[ -n "${STUB_GH_BROKEN:-}" ]] && { echo "{\"message\":\"Bad credentials\"}"; exit 0; }
    printf "[{\"ref\":\"refs/heads/release-candidate\",\"object\":{\"sha\":\"%s\"}}" "$(printf "d%.0s" {1..40})"
    [[ -s "$W/release-ref" ]] && printf ",{\"ref\":\"refs/heads/release\",\"object\":{\"sha\":\"%s\"}}" "$(cat "$W/release-ref")"
    printf "]\n" ;;
  *) echo "UNKNOWN gh $*" >> "$LOG"; exit 64 ;;
esac'

# The founder's comment on #75, built from what the wizard recorded at stage
# 15, then spoiled as STUB_RECEIPT says.
cat > "$STUBS/receipt.js" <<'JS'
const fs = require("fs"), e = process.env, mode = e.STUB_RECEIPT || "ok";
const st = Object.fromEntries(fs.readFileSync(e.STATE_FILE, "utf8").split("\n").filter(Boolean)
  .map((l) => { const i = l.indexOf("="); return [l.slice(0, i), l.slice(i + 2, -1)]; }));
const acc = st.LAUNCH_ACCEPTED_AT, dep = st.LAUNCH_PRODUCTION_DEPLOYMENT;
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
const created = iso(Date.parse(acc) + (mode === "before" ? -60000 : 60000));
const line = `LAUNCH-ACCEPT v1 project=${mode === "wrong-project" ? "prj_other" : e.PROJECT} sha=${e.SHA}` +
  ` deployment=${mode === "wrong-deployment" ? "dpl_other" : dep}` +
  ` aliases=app.${e.D},staff.${e.D},*.${e.D} acceptance=${acc} decision=${mode === "reject" ? "reject" : "approve"}`;
const founder = { login: "Jcoley-Mercurius", id: 284688086 };
const c = { id: 123, user: mode === "other-user" ? { login: "someone-else", id: 5 } : mode === "wrong-id" ? { login: "Jcoley-Mercurius", id: 999 } : founder,
  author_association: mode === "other-user" ? "CONTRIBUTOR" : "OWNER",
  issue_url: "https://api.github.com/repos/Jcoley-Mercurius/mercurius-hoa/issues/75",
  created_at: created, updated_at: mode === "edited" ? iso(Date.parse(created) + 5000) : created,
  body: "Reviewed.\r\n\r\n" + line + (mode === "extra-line" ? "\r\nLAUNCH-ACCEPT v1 decision=approve" : "") };
if (process.argv[2] === "comment") {
  if (process.argv[3] !== "123") process.exit(1);
  process.stdout.write(JSON.stringify(c));
} else {
  const page = [{ id: 1, user: founder, created_at: "2026-01-01T00:00:00Z", body: "LAUNCH-REVOKE an older one" }, c,
                { id: 2, user: { login: "someone-else", id: 5 }, created_at: iso(Date.parse(created) + 1000), body: "LAUNCH-REVOKE (not the founder)" }];
  if (mode === "revoked") page.push({ id: 124, user: founder, created_at: iso(Date.parse(created) + 60000), body: "LAUNCH-REVOKE v1 deployment=" + dep });
  process.stdout.write(JSON.stringify([page]));
}
JS

# git: real, except a push (only the approved commit to release, never forced)
# and origin's push addresses (STUB_PUSH_URLS, space-separated; by default the
# fetch address, STUB_ORIGIN).
stub git '
case "$1" in
  push)
    echo "git $*" >> "$LOG"
    [[ $# == 3 && "$2" == origin && "$3" =~ ^[0-9a-f]{40}:refs/heads/release$ ]] || { echo "UNKNOWN git $*" >> "$LOG"; exit 64; }
    [[ -n "${STUB_GIT_PUSH_FAIL:-}" ]] && { echo "! [rejected] (non-fast-forward)" >&2; exit 1; }
    [[ -n "${STUB_GIT_PUSH_NOOP:-}" ]] && exit 0
    echo "${3%%:*}" > "$W/release-ref" ;;
  remote)
    [[ "$2" == get-url ]] || exec "$REAL_GIT" "$@"
    [[ "$*" == "remote get-url --push --all origin" ]] || { echo "UNKNOWN git $*" >> "$LOG"; exit 64; }
    echo "git remote get-url --push --all origin" >> "$LOG"
    fetch="${STUB_ORIGIN:-https://github.com/Jcoley-Mercurius/mercurius-hoa.git}"
    for url in ${STUB_PUSH_URLS:-$fetch}; do echo "$url"; done ;;
  *) exec "$REAL_GIT" "$@" ;;
esac'

# What the operator does on Vercel's pages, as Vercel would take it.
cat > "$STUBS/dashboard.js" <<'JS'
const fs = require("fs"), e = process.env, W = e.W;
const read = (f) => JSON.parse(fs.readFileSync(W + "/" + f, "utf8"));
const write = (f, o) => fs.writeFileSync(W + "/" + f, JSON.stringify(o));
const log = (s) => fs.appendFileSync(e.LOG, s + "\n");
const pushed = fs.existsSync(W + "/release-ref") ? fs.readFileSync(W + "/release-ref", "utf8").trim() : "";
const hosts = ["app", "staff", "heronreach-demo"].map((h) => `${h}.staging.${e.D}`);
const dom = read("domains.json"), aliases = fs.existsSync(W + "/aliases.json") ? read("aliases.json") : {};
const builds = () => fs.readdirSync(W + "/dpl").map((f) => read("dpl/" + f))
  .filter((d) => d.meta.githubCommitRef === "release" && d.meta.githubCommitSha === pushed && d.readyState === "READY")
  .sort((a, b) => b.createdAt - a.createdAt);
if (process.argv[2] === "domains") {
  // Add Domain → staging host → Preview → Git branch release.
  for (const h of hosts) {
    if (dom.domains.some((d) => d.name === h)) continue;
    if (!pushed) { log(`REFUSED git_branch_not_found ${h}`); continue; }
    dom.domains.push({ name: h, gitBranch: e.STUB_DOMAIN_BRANCH || "release" });
    if (!e.STUB_NO_ASSIGN && builds().length) aliases[h] = builds()[0].id;
  }
  write("domains.json", dom); write("aliases.json", aliases);
} else if (process.argv[2] === "redeploy") {
  const from = builds()[0]; if (!from) process.exit(0);
  const again = { ...from, id: from.id + "r", createdAt: from.createdAt + 1000, url: from.url.replace(".vercel.app", "r.vercel.app") };
  fs.writeFileSync(`${W}/dpl/${again.id}.json`, JSON.stringify(again));
  for (const h of hosts) if (dom.domains.some((d) => d.name === h && d.gitBranch === "release")) aliases[h] = again.id;
  write("aliases.json", aliases);
} else if (process.argv[2] === "deployments") {
  // The Deployments page: opened again only to say "Create Deployment → release",
  // which Vercel builds from the branch as it stands (unless STUB_NO_CREATE).
  const n = (fs.existsSync(W + "/deployments-opened") ? +fs.readFileSync(W + "/deployments-opened", "utf8") : 0) + 1;
  fs.writeFileSync(W + "/deployments-opened", String(n));
  const any = fs.readdirSync(W + "/dpl").map((f) => read("dpl/" + f))
    .some((d) => d.meta.githubCommitRef === "release" && d.meta.githubCommitSha === pushed);
  if (n >= 2 && pushed && !any && !e.STUB_NO_CREATE) {
    log("CREATED deployment from release");
    write("dpl/dpl_stage1.json", { id: "dpl_stage1", projectId: e.PROJECT, target: null, readyState: "READY",
      createdAt: Date.now() + 3600000, url: "mercurius-hoa-stage1.vercel.app",
      meta: { githubCommitSha: pushed, githubCommitRef: "release" } });
  }
}
JS

stub npm '
[[ "$*" == "run -s staff:add" ]] || { echo "UNKNOWN npm $*" >> "$LOG"; exit 64; }
ref=$(printf %s "${DATABASE_URL:-}" | grep -o "postgres\.[a-z]*" || true)
echo "npm staff:add domains=${MERCURIUS_EMAIL_DOMAINS:-unset} db=$ref email=${STAFF_EMAIL:-}" >> "$LOG"
exit "${STUB_NPM_FAIL:-0}"'

stub date '
for a in "$@"; do [[ "$a" == "+%H%M" ]] && { echo "${STUB_HM:-0900}"; exit 0; }; done
exec "$REAL_DATE" "$@"'

for opener in wslview explorer.exe xdg-open open; do
  stub "$opener" '
echo "OPENED $*" >> "$LOG"
case "$1" in
  *deployment-protection*)
    if [[ -s "$W/protection-next" ]]; then head -n1 "$W/protection-next" > "$W/protection"; sed -i 1d "$W/protection-next"; fi ;;
  */settings/domains) node "$STUBS/dashboard.js" domains ;;
  */deployments) node "$STUBS/dashboard.js" deployments ;;
  https://vercel.com/mercurius-projects/mercurius-hoa/stage*) node "$STUBS/dashboard.js" redeploy ;;
esac'
done

# ── the hosted world each case starts from ────────────────────────────────
# deployment ID TARGET BRANCH [SHA] [STATE]: a deployment of this project, built in an hour.
deployment() {
  local later=$(( ($("$REAL_DATE" +%s) + 3600) * 1000 ))
  node -e 'const [id,t,b,sha,state,at]=process.argv.slice(1);
    process.stdout.write(JSON.stringify({id, projectId: process.env.PROJECT, target: t === "preview" ? null : t,
      readyState: state, createdAt: +at, url: "mercurius-hoa-" + id.slice(4) + ".vercel.app",
      meta: {githubCommitSha: sha, githubCommitRef: b}}))' "$1" "$2" "$3" "${4:-$SHA}" "${5:-READY}" "$later" > "$W/dpl/$1.json"
}
# alias HOST DEPLOYMENT
alias_to() { node -e 'const f=process.env.W+"/aliases.json",fs=require("fs");const o=fs.existsSync(f)?JSON.parse(fs.readFileSync(f)):{};o[process.argv[1]]=process.argv[2];fs.writeFileSync(f,JSON.stringify(o))' "$1" "$2"; }
world() {
  : > "$LOG"
  echo all_except_custom_domains > "$W/protection"          # before stage 2
  printf 'all\nall_except_custom_domains\n' > "$W/protection-next"
  echo '{}' > "$W/bypass.json"
  local old=$(( ($("$REAL_DATE" +%s) - 86400) * 1000 ))
  printf '{"envs":[%s]}' \
    "{\"id\":\"env_r\",\"key\":\"RESEND_API_KEY\",\"target\":[\"preview\"],\"gitBranch\":\"feature-x\",\"type\":\"sensitive\",\"updatedAt\":$old},{\"id\":\"env_d\",\"key\":\"DATABASE_URL\",\"target\":[\"preview\"],\"gitBranch\":\"feature-y\",\"type\":\"sensitive\",\"updatedAt\":$old},{\"id\":\"env_p\",\"key\":\"DATABASE_URL\",\"target\":[\"production\"],\"type\":\"sensitive\",\"updatedAt\":$old}" \
    > "$W/envs.json"
  ls "$W/repo/supabase/migrations" | cut -d_ -f1 | head -n1 > "$W/remote-$PROD"
  cp "$W/remote-$PROD" "$W/remote-$STAGING"
  # No release branch yet, so no staging addresses: Vercel builds dpl_stage1 once it's pushed.
  rm -rf "$W/dpl" "$W/aliases.json" "$W/release-ref" "$W/deployments-opened"; mkdir "$W/dpl"
  deployment dpl_stage1 preview release; deployment dpl_prod1 production main
  for h in app staff '*'; do alias_to "$h.$D" dpl_prod1; done
  printf '{"domains":[%s]}' "{\"name\":\"app.$D\"},{\"name\":\"staff.$D\"},{\"name\":\"*.$D\"}" > "$W/domains.json"
}
NB=0
# fresh: no state, the starting world, an empty private folder for the dumps.
fresh() { rm -f "$STATE_FILE"; world; NB=$((NB + 1)); BACKUPS="$W/backups.$NB"; mkdir -m 700 "$BACKUPS"; }
# launched: the world and state right after the whole launch, protection back at All Deployments.
snapshot() { rm -rf "$W/snap"; mkdir "$W/snap"; cp "$W/envs.json" "$W"/remote-* "$W/release-ref" "$W/domains.json" "$W/aliases.json" "$STATE_FILE" "$W/snap/"; }
launched() {
  world; cp "$W/snap/envs.json" "$W/snap"/remote-* "$W/snap/release-ref" "$W/snap/domains.json" "$W/snap/aliases.json" "$W/"
  cp "$W/snap/state" "$STATE_FILE"; chmod 600 "$STATE_FILE"
  echo all > "$W/protection"; printf 'all_except_custom_domains\n' > "$W/protection-next"
}

# ── answers, stage by stage, on the path where everything is authorised ──
PW="DBPWLEAK"
STAGING_URL="postgresql://postgres.$STAGING:PWLEAKSTAGING@aws-0-us-east-1.pooler.supabase.com:6543/postgres"
PROD_URL="postgresql://postgres.$PROD:PWLEAKPROD@aws-0-us-east-1.pooler.supabase.com:6543/postgres"
COMMENT="https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/75#issuecomment-123"
ans() {
  case $1 in
    1) printf '\n' ;;
    2) printf '%s\n' "protect all deployments" "" y ;;
    3) printf '%s\n' "$BACKUPS" "$PW" "$PW" y ;;
    4) printf '%s\n' "configure preview" "replace preview secrets" "new staging storage key" y sb_secret_LEAKSTAGING "${A_STAGING_URL:-$STAGING_URL}" ;;
    5) printf '%s\n' "$PW" "migrate staging" ;;
    6) printf '%s\n' "push release" "" "attach staging domains" "" "Josh Founder" josh@$D "add staging staff login" STAFFPWLEAK "$STAGING_URL" y y y y y ;;
    7) printf '%s\n' "$PW" "migrate production" ;;
    8) printf '%s\n' "attach domains" "" ;;
    9) printf '%s\n' "set up workspace mail" y ;;
    10) printf '%s\n' "set up resend" y re_LEAKRESEND ;;
    11) printf '%s\n' "set up turnstile" 0x4AAAAAAATEST TURNSTILELEAK ;;
    12) printf '%s\n' "replace production app secrets" "new production storage key" sb_secret_LEAKPROD \
                      "reset production database password" "$PROD_URL" ;;
    13) printf '%s\n' "redeploy production" "" ;;
    14) printf '%s\n' "Josh Founder" josh@$D "add production staff login" STAFFPWLEAK "$PROD_URL" y y ;;
    15) printf 'y\n%.0s' 1 2 3 4 5 6 7 8 9 ;;
    16) printf '%s\n' "disable staging legacy keys" y "disable production legacy keys" y ;;
    17) printf '%s\n' "$COMMENT" y "open production" "" ;;
  esac
}
answers() { local s; for (( s = 1; s <= $1; s++ )); do ans "$s"; done; }
# redo N: answers to resume at a stage already done: preflight, "don't pass over", its answers.
redo() { ans 1; printf 'n\n'; ans "$1"; }

# run NAME INPUT_FILE ARGS…: runs the wizard; sets STATUS and OUT.
run() {
  local name="$1" input="$2"; shift 2
  OUT="$W/$name.out"; STATUS=0
  # A case that waits on input it never gets times out (124), never hangs the harness.
  (cd "$W/repo" && HOME="$W/home" TMPDIR="$W/tmp" PATH="$STUBS:$PATH" timeout -k 5 60 bash scripts/launch-wizard.sh "$@" < "$input" > "$OUT" 2>&1) || STATUS=$?
}
input() { local f="$W/input.$RANDOM$RANDOM"; cat > "$f"; printf '%s' "$f"; }

failures=0
pass() { echo "  ok   $1"; }
fail() { echo "  FAIL $1"; failures=$((failures + 1)); }
status_is() { if [[ "$STATUS" == "$1" ]]; then pass "exits $1"; else fail "exits $1 (got $STATUS)"; tail -n 8 "$OUT" | sed 's/^/       | /'; fi; }
has()    { if grep -qE -- "$2" "$3"; then pass "$1"; else fail "$1"; tail -n 4 "$3" | sed 's/^/       | /'; fi; }
hasnt()  { if grep -qE -- "$2" "$3"; then fail "$1"; grep -E -- "$2" "$3" | head -3 | sed 's/^/       | /'; else pass "$1"; fi; }
done_marks() { grep -c '^LAUNCH_STAGE_[0-9]*_DONE=' "$STATE_FILE" 2>/dev/null || true; }
MUTATIONS='env add|env remove|db push|db dump|supabase link|staff:add|OPENED|protection enable|git push'
NEVER='UNKNOWN|EMPTY VALUE|npx|login|npm (ci|install|i )|VERCEL_API_TOKEN|bearer=FILE'
LEAKS='TOKENLEAK|DBPWLEAK|PWLEAK|sb_secret_LEAK|re_LEAK|TURNSTILELEAK|STAFFPWLEAK'
strict() { hasnt "uses only documented command forms, never anything forbidden" "$NEVER" "$LOG"; }
no_leaks() {
  hasnt "prints no secret" "$LEAKS" "$OUT"
  hasnt "passes no secret on a command line" "$LEAKS" "$LOG"
  if grep -rlE "$LEAKS" "$W/tmp" "$W/repo" "$W"/backups.* "$LH" >/dev/null 2>&1; then fail "writes no secret to disk"; else pass "writes no secret to disk"; fi
}
untouched_link() { [[ "$(cat "$W/repo/supabase/.temp/project-ref")" == sentinel ]] && pass "leaves the repository's Supabase link alone" || fail "leaves the repository's Supabase link alone"; }
no_private_copies() { compgen -G "$LH/supabase.*" >/dev/null && fail "deletes its private Supabase copies" || pass "deletes its private Supabase copies"; }
unchanged_protection() { [[ "$(cat "$W/protection")" == all ]] && pass "leaves every deployment protected" || fail "leaves every deployment protected (got $(cat "$W/protection"))"; }

make_repo

echo "preflight:"
fresh; run preflight "$(input < /dev/null)" --preflight
status_is 0
has "reads the project by id, in the team, with GET" "vercel api GET /v9/projects/$PROJECT teamId=$TEAM" "$LOG"
has "reports the protection setting" 'Vercel Authentication today: all_except_custom_domains' "$OUT"
has "inventories each database's migrations" "behind by 2" "$OUT"
has "classifies each database's data" "mercurius-hoa-staging: 0 live Association\(s\), 0 non-fictional login\(s\), 0 staff login\(s\), 3 stored file" "$OUT"
has "finds a preview branch's Resend key for stage 4 (D-293)" 'RESEND_API_KEY on preview, branch feature-x: stage 4 removes it' "$OUT"
has "finds a preview branch's own database (#204 re-review)" 'DATABASE_URL has a preview override for branch feature-y: stage 4 removes it' "$OUT"
has "says D-296 and D-297 are approved" "D-297 approved in this commit" "$OUT"
has "passes the Supabase token through a pipe only" "bearer=fd" "$LOG"
hasnt "changes nothing" "$MUTATIONS" "$LOG"
strict
[[ -e "$LH" ]] && fail "creates no state folder" || pass "creates no state folder"
no_leaks

echo "preflight fails closed:"
fresh; STUB_ENV_BROKEN=1 run broken "$(input < /dev/null)" --preflight
status_is 1; has "an unreadable variable list is a failure, not an empty one" "can't read the project's variables" "$OUT"
fresh; STUB_ENV_PAGED=1 run paged "$(input < /dev/null)" --preflight
status_is 1; has "a paged variable list is a failure, not a short one" "can't read the project's variables" "$OUT"
fresh; printf '{"envs":[{"id":"e1","key":"VERCEL_API_TOKEN","target":["production"],"type":"sensitive","updatedAt":1}]}' > "$W/envs.json"
run token "$(input < /dev/null)" --preflight
status_is 1; has "refuses a Vercel token (D-290)" 'VERCEL_API_TOKEN is set' "$OUT"
fresh; printf '{"envs":[{"id":"e1","key":"HOA_DOMAIN","target":["production","preview"],"type":"plain","updatedAt":1}]}' > "$W/envs.json"
run sharedenv "$(input < /dev/null)" --preflight
status_is 0; has "warns of one entry shared by production and preview" 'HOA_DOMAIN is one entry shared by production and preview: split it' "$OUT"
fresh; node -e 'const f=process.env.W+"/envs.json",fs=require("fs"),o=JSON.parse(fs.readFileSync(f));o.envs.push({id:"env_s",key:"MERCURIUS_STAFF_EMAIL",target:["production","preview"],type:"plain",updatedAt:1});fs.writeFileSync(f,JSON.stringify(o))'
run sharedstage4 "$(answers 4 | input)" --approved-sha "$SHA"
status_is 1; has "and stage 4 stops on it before changing anything" "MERCURIUS_STAFF_EMAIL is one entry shared by production and preview: split it by hand first" "$OUT"
hasnt "nothing set or removed" "env add|env remove" "$LOG"
fresh; printf '{"envs":[{"id":"e1","key":"HOA_FAKE_HUMAN_CHECK","target":["production"],"type":"plain","updatedAt":1}]}' > "$W/envs.json"
run testswitch "$(input < /dev/null)" --preflight
status_is 1; has "refuses a test switch on production" 'HOA_FAKE_HUMAN_CHECK is set on production' "$OUT"
fresh; echo '{"abc":{"scope":"automation-bypass"}}' > "$W/bypass.json"; run bypass "$(input < /dev/null)" --preflight
status_is 1; has "refuses a protection bypass" "protection bypass or shareable link is set" "$OUT"
fresh; STUB_VERCEL_VERSION=69.1.0 run cli "$(input < /dev/null)" --preflight
status_is 1; has "names the wrong Vercel CLI" "must be exactly 69.2.0" "$OUT"
fresh; STUB_SUPABASE_VERSION=2.111.0 run cli2 "$(input < /dev/null)" --preflight
status_is 1; has "names the wrong Supabase CLI" "pins 2.116.0" "$OUT"
fresh; STUB_ACCOUNT=team_other run project "$(input < /dev/null)" --preflight
status_is 1; has "refuses another team's project" "the Vercel project reads" "$OUT"
fresh; STUB_REPO=other-repo run repo "$(input < /dev/null)" --preflight
status_is 1; has "refuses a project deploying another repository" "other-repo" "$OUT"
fresh; STUB_ORG=other-org run org "$(input < /dev/null)" --preflight
status_is 1; has "refuses a Supabase project outside the HOA organisation" "isn't mercurius-hoa" "$OUT"
hasnt "changed nothing" "$MUTATIONS" "$LOG"

echo "dry run:"
rm -rf "$LH"; fresh
run dry "$(yes y | head -n 400 | input)" --dry-run
status_is 0
has "walks all seventeen stages" "Stage 17/17" "$OUT"
has "says nothing changed" "Nothing was changed" "$OUT"
for planned in "HOA_ALLOW_UNSENT_EMAIL → preview" "TURNSTILE_SECRET_KEY → preview \(plain\)" \
               "SUPABASE_SERVICE_ROLE_KEY → production \(sensitive\)" "RESEND_API_KEY → production \(sensitive\)" \
               "DATABASE_URL → preview \(sensitive\)" "HOA_DOMAIN → preview"; do
  has "plans $planned" "would set $planned" "$OUT"
done
hasnt "never plans a preview Resend key" "would set RESEND_API_KEY → preview" "$OUT"
has "plans each database command from a private copy" "against $STAGING, from a private copy" "$OUT"
hasnt "changes nothing" "$MUTATIONS" "$LOG"
strict
[[ -e "$LH" ]] && fail "creates no state folder" || pass "creates no state folder"

echo "refuses to start:"
fresh; run nosha "$(answers 2 | input)"
status_is 1; has "without the approved commit" "approved-sha" "$OUT"
fresh; run wrongsha "$(answers 2 | input)" --approved-sha "$(printf 'a%.0s' {1..40})"
status_is 1; has "on another commit" "not the approved" "$OUT"
fresh; echo x >> "$W/repo/package.json"; run dirty "$(answers 2 | input)" --approved-sha "$SHA"
status_is 1; has "on a changed checkout" "the checkout has changes" "$OUT"
(cd "$W/repo" && git checkout -q package.json)
fresh; (cd "$W/repo" && HOME="$W/home" PATH="$STUBS:$PATH" bash -x scripts/launch-wizard.sh --preflight < /dev/null > "$W/trace.out" 2>&1) && STATUS=0 || STATUS=$?
OUT="$W/trace.out"; status_is 2; has "when traced" "Refusing to run with shell tracing" "$OUT"
fresh; (cd "$W/repo" && LAUNCH_HOME="$W/repo/.launch" HOME="$W/home" PATH="$STUBS:$PATH" bash scripts/launch-wizard.sh --approved-sha "$SHA" < "$(answers 1 | input)" > "$W/inside.out" 2>&1) && STATUS=0 || STATUS=$?
OUT="$W/inside.out"; status_is 1; has "with its state inside the repository" "LAUNCH_HOME must be outside this repository" "$OUT"
[[ -e "$W/repo/.launch" ]] && fail "and creates nothing there" || pass "and creates nothing there"
mkdir -p "$LH"; chmod 700 "$LH"
fresh; ln -s "$W/elsewhere" "$STATE_FILE"; run symlink "$(answers 2 | input)" --approved-sha "$SHA"
status_is 1; has "through a symlinked state file" "symbolic link" "$OUT"
[[ -e "$W/elsewhere" ]] && fail "leaves the link's target untouched" || pass "leaves the link's target untouched"
rm -f "$STATE_FILE"
fresh; echo "x='1'" > "$STATE_FILE"; chmod 644 "$STATE_FILE"; run statemode "$(answers 2 | input)" --approved-sha "$SHA"
status_is 1; has "with a state file others can read" "must be mode 600" "$OUT"
rm -f "$STATE_FILE"
fresh; chmod 755 "$LH"; run homemode "$(answers 2 | input)" --approved-sha "$SHA"
status_is 1; has "with a state folder others can open" "mode 700" "$OUT"
chmod 700 "$LH"
fresh; chmod 775 "$W/home"; run parentmode "$(answers 2 | input)" --approved-sha "$SHA"
status_is 1; has "inside a folder others can write to" "others can write to" "$OUT"
chmod 755 "$W/home"
fresh; mkdir "$LH/lock"; echo 4242 > "$LH/lock/pid"; run locked "$(answers 2 | input)" --approved-sha "$SHA"
status_is 1; has "while another run holds the lock" "another run holds .* \(pid 4242\)" "$OUT"
[[ -d "$LH/lock" ]] && pass "and leaves that run's lock alone" || fail "and leaves that run's lock alone"
rm -rf "$LH/lock"
hasnt "changed nothing" "$MUTATIONS" "$LOG"

echo "a declined gate stops the run unfinished:"
fresh; run decline "$( (answers 1; printf '\n') | input)" --approved-sha "$SHA"
status_is 3
has "says it isn't complete" "launch is not complete" "$OUT"
hasnt "never claims success" "Launch complete" "$OUT"
[[ "$(done_marks)" == 1 ]] && pass "records only stage 1" || fail "records only stage 1 (got $(done_marks))"
[[ ! -e "$LH/lock" ]] && pass "releases its lock" || fail "releases its lock"
hasnt "sets nothing" "env add" "$LOG"

echo "protection is read back, never assumed:"
fresh; printf 'all_except_custom_domains\n' > "$W/protection-next"
run declined-protection "$(answers 2 | input)" --approved-sha "$SHA"
status_is 1; has "names what Vercel reports" 'is "all_except_custom_domains", not "all"' "$OUT"
grep -q LAUNCH_STAGE_2_DONE "$STATE_FILE" && fail "doesn't record stage 2" || pass "doesn't record stage 2"

echo "a stage needs every earlier one:"
fresh; run skipped "$(answers 5 | input)" --approved-sha "$SHA" --stage 5
status_is 1; has "refuses stage 5 without stage 2" "stage 2 isn't recorded done" "$OUT"
hasnt "migrates nothing" "db push" "$LOG"

echo "data that isn't fixtures stops the backups (D-297):"
fresh; STUB_LIVE=1 run live "$(answers 3 | input)" --approved-sha "$SHA"
status_is 1; has "names what it found" "holds more than fixtures \(1 live Association" "$OUT"
hasnt "and dumps nothing" "db dump" "$LOG"

echo "the whole launch:"
fresh
run full "$(answers 17 | input)" --approved-sha "$SHA"
status_is 0
has "says it's complete" "Launch complete: all 17 stages" "$OUT"
[[ "$(done_marks)" == 17 ]] && pass "records all 17 stages" || fail "records all 17 stages (got $(done_marks))"
has "removes the branch's preview Resend key" "vercel env remove RESEND_API_KEY preview feature-x" "$LOG"
has "removes the branch's own preview database" "vercel env remove DATABASE_URL preview feature-y" "$LOG"
hasnt "never adds a preview Resend key" "env add RESEND_API_KEY preview" "$LOG"
has "sets production's Resend key, sensitive" "vercel env add RESEND_API_KEY production --sensitive" "$LOG"
has "gives previews Turnstile's test keys, readable" "vercel env add TURNSTILE_SECRET_KEY preview --no-sensitive" "$LOG"
has "dumps roles, schema and data" "db dump --linked --role-only" "$LOG"
has "dumps data" "db dump --linked --data-only" "$LOG"
has "plans before migrating" "db push --linked --dry-run pw=set workdir=private" "$LOG"
has "makes staging's staff login against staging" "staff:add domains=mercuriusmarketplace.com,mercuriuscommunities.com,mercuriushoa.com db=postgres.$STAGING" "$LOG"
has "makes production's first staff login against production" "staff:add domains=mercuriusmarketplace.com,mercuriuscommunities.com,mercuriushoa.com db=postgres.$PROD" "$LOG"
has "counts usable staff with the runtime's own test" "query usable staff" "$LOG"
has "resolves the wildcard address to its deployment" "vercel api GET /v4/aliases/\\*\\.$D" "$LOG"
has "reads the serving deployment" "vercel api GET /v13/deployments/dpl_prod1" "$LOG"
has "reads the founder's receipt" "gh api repos/Jcoley-Mercurius/mercurius-hoa/issues/comments/123" "$LOG"
has "and every later comment on #75" "gh api --paginate --slurp repos/Jcoley-Mercurius/mercurius-hoa/issues/75/comments" "$LOG"
has "gives the exact receipt line" "LAUNCH-ACCEPT v1 project=$PROJECT sha=$SHA deployment=dpl_prod1 aliases=app.$D,staff.$D,\*.$D acceptance=20" "$OUT"
has "opens with Standard Protection, read back" "open: production domains public, previews and generated addresses still protected" "$OUT"
[[ "$(cat "$W/protection")" == all_except_custom_domains ]] && pass "leaves Standard Protection on" || fail "leaves Standard Protection on"
hasnt "never rolls back a good opening" "protection enable" "$LOG"
strict
no_leaks
untouched_link
no_private_copies
[[ "$(stat -c %a "$STATE_FILE")" == 600 && "$(stat -c %a "$LH")" == 700 ]] && pass "keeps state at 600 in a 700 folder" || fail "keeps state at 600 in a 700 folder"
[[ ! -e "$LH/lock" ]] && pass "releases its lock" || fail "releases its lock"
(cd "$BACKUPS" && [[ "$(wc -l < SHA256SUMS)" == 6 ]] && sha256sum -c --quiet SHA256SUMS) && pass "writes six dumps with full checksums" || fail "writes six dumps with full checksums"
[[ -z "$(cd "$W/repo" && git status --porcelain)" ]] && pass "writes nothing into the checkout" || fail "writes nothing into the checkout"
snapshot

echo "staging, in the order Vercel allows (git_branch_not_found, 2026-12-15):"
fresh; (cd "$W/repo" && PATH="$STUBS:$PATH" xdg-open "https://vercel.com/mercurius-projects/mercurius-hoa/settings/domains")
has "the stub's Vercel refuses a branch's domain before the branch exists, as Vercel did" "REFUSED git_branch_not_found app.staging.$D" "$LOG"
fresh; run before6 "$(answers 4 | input)" --approved-sha "$SHA"
status_is 1
grep -q LAUNCH_STAGE_4_DONE "$STATE_FILE" && pass "stage 4 completes while release doesn't exist" || fail "stage 4 completes while release doesn't exist"
hasnt "stage 4 never opens the Domains page" "OPENED .*/settings/domains" "$LOG"
hasnt "and never pushes" "git push" "$LOG"
grep -q "staging.$D" "$W/domains.json" && fail "and attaches no staging address" || pass "and attaches no staging address"
fresh; run five "$(answers 5 | input)" --approved-sha "$SHA"
status_is 3; has "stage 6 asks before pushing release" 'Type "push release"' "$OUT"
has "after staging's migrations are confirmed exact" "$STAGING has every migration in this commit" "$OUT"
hasnt "and pushes nothing unasked" "git push" "$LOG"
hasnt "or attaches anything" "OPENED .*/settings/domains" "$LOG"
rm -rf "$W/snap5"; mkdir "$W/snap5"; cp "$W/envs.json" "$W"/remote-* "$STATE_FILE" "$W/snap5/"
# after5: the world and state once stages 1 to 5 are done, release not yet pushed.
after5() { world; cp "$W/snap5/envs.json" "$W/snap5"/remote-* "$W/"; cp "$W/snap5/state" "$STATE_FILE"; chmod 600 "$STATE_FILE"; echo all > "$W/protection"; }
staff6() { printf '%s\n' "Josh Founder" "josh@$D" "add staging staff login" STAFFPWLEAK "$STAGING_URL" y y y y y; }
after5; run order6 "$( (ans 1; ans 6) | input)" --approved-sha "$SHA" --stage 6
grep -q LAUNCH_STAGE_6_DONE "$STATE_FILE" && pass "stage 6 completes" || fail "stage 6 completes"
has "pushes exactly the approved commit to release" "git push origin $SHA:refs/heads/release" "$LOG"
has "reads release back from GitHub, by its exact name" "gh api repos/Jcoley-Mercurius/mercurius-hoa/git/matching-refs/heads/release" "$LOG"
has "lists Preview builds of the approved commit from release" "vercel api GET /v7/deployments teamId=$TEAM projectId=$PROJECT branch=release sha=$SHA" "$LOG"
push_at=$(grep -n 'git push' "$LOG" | head -n1 | cut -d: -f1); list_at=$(grep -n 'GET /v7/deployments' "$LOG" | head -n1 | cut -d: -f1)
domains_at=$(grep -n 'OPENED .*/settings/domains' "$LOG" | head -n1 | cut -d: -f1)
(( push_at < list_at && list_at < domains_at )) && pass "push, then a READY build, then the addresses" || fail "push, then a READY build, then the addresses ($push_at, $list_at, $domains_at)"
hasnt "so Vercel never refuses an address" "REFUSED" "$LOG"
has "all three addresses on one approved deployment" "app.staging.$D staff.staging.$D heronreach-demo.staging.$D → dpl_stage1" "$OUT"
has "the generated URL refuses signed-out visitors too" "mercurius-hoa-stage1.vercel.app/ → 401 from Vercel" "$OUT"
grep -q "^LAUNCH_STAGING_DEPLOYMENT='dpl_stage1'" "$STATE_FILE" && pass "records the accepted deployment" || fail "records the accepted deployment"
strict; no_leaks
after5; STUB_GIT_PUSH_FAIL=1 run pushfail "$( (ans 1; ans 6) | input)" --approved-sha "$SHA" --stage 6
status_is 1; has "a refused push stops, never forced" "git refused to move release to the approved commit \(it is never forced\)" "$OUT"
hasnt "before any address is attached" "OPENED .*/settings/domains" "$LOG"
after5; STUB_GIT_PUSH_NOOP=1 run pushnoop "$( (ans 1; ans 6) | input)" --approved-sha "$SHA" --stage 6
status_is 1; has "a push GitHub doesn't show stops" "release reads missing on GitHub, not the approved" "$OUT"
after5; STUB_ORIGIN=https://github.com/someone-else/mercurius-hoa.git run fork "$( (ans 1; ans 6) | input)" --approved-sha "$SHA" --stage 6
status_is 1; has "never pushes to another repository" "origin pushes somewhere other than Jcoley-Mercurius/mercurius-hoa on GitHub" "$OUT"
hasnt "and pushes nothing" "git push origin" "$LOG"
after5; STUB_PUSH_URLS=https://github.com/someone-else/mercurius-hoa.git run pushurl "$( (ans 1; ans 6) | input)" --approved-sha "$SHA" --stage 6
status_is 1; has "reads where git push goes, not where fetch comes from" "git remote get-url --push --all origin" "$LOG"
has "a right fetch address with a push address elsewhere stops" "origin pushes somewhere other than Jcoley-Mercurius/mercurius-hoa on GitHub" "$OUT"
hasnt "and pushes nothing" "git push origin" "$LOG"
[[ -e "$W/release-ref" ]] && fail "and release isn't created" || pass "and release isn't created"
hasnt "without printing the push address" "someone-else" "$OUT"
after5; STUB_PUSH_URLS="https://github.com/Jcoley-Mercurius/mercurius-hoa.git https://github.com/someone-else/mercurius-hoa.git" \
  run twopush "$( (ans 1; ans 6) | input)" --approved-sha "$SHA" --stage 6
status_is 1; has "a second push address stops, even beside the right one" "origin pushes to 2 addresses, not exactly one" "$OUT"
hasnt "and pushes nothing" "git push origin" "$LOG"
after5; STUB_GH_BROKEN=1 run ghbroken "$( (ans 1; ans 6) | input)" --approved-sha "$SHA" --stage 6
status_is 1; has "an unreadable branch list is a failure, not \"no branch\"" "can't read the release branch from GitHub" "$OUT"
hasnt "and nothing is pushed" "git push" "$LOG"
after5; deployment dpl_stage1 preview release "$SHA" BUILDING
run building6 "$( (ans 1; ans 6) | input)" --approved-sha "$SHA" --stage 6
status_is 1; has "addresses wait for a READY build" "no READY Preview deployment of the approved commit from release" "$OUT"
hasnt "and none is attached before it" "OPENED .*/settings/domains" "$LOG"
after5; deployment dpl_stage1 preview release "$SHA" ERROR
run failed6 "$( (ans 1; ans 6) | input)" --approved-sha "$SHA" --stage 6
status_is 1; has "a failed build stops at once" "dpl_stage1, the Preview build of the approved commit from release, is ERROR" "$OUT"
hasnt "before any address is attached" "OPENED .*/settings/domains" "$LOG"
# Vercel built 52e5a5b from main, then started nothing when release was pushed at it (2026-12-15).
after5; rm "$W/dpl/dpl_stage1.json"
run nobuild6 "$( (ans 1; printf '%s\n' "push release" "" "" "attach staging domains" ""; staff6) | input)" --approved-sha "$SHA" --stage 6
grep -q LAUNCH_STAGE_6_DONE "$STATE_FILE" && pass "a push Vercel didn't build still completes stage 6" || fail "a push Vercel didn't build still completes stage 6"
has "says Vercel hasn't started a build" "no Preview deployment of the approved commit from release: Vercel hasn't started one" "$OUT"
has "asks for one from the branch" "Create Deployment → Git reference: release" "$OUT"
has "which the dashboard makes" "CREATED deployment from release" "$LOG"
[[ "$(grep -c 'git push' "$LOG")" == 1 ]] && pass "and never pushes a second time" || fail "and never pushes a second time"
grep -q "^LAUNCH_STAGING_DEPLOYMENT='dpl_stage1'" "$STATE_FILE" && pass "and accepts that build" || fail "and accepts that build"
strict; no_leaks
# The founder's state now: release at the approved commit, no build of it.
after5; echo "$SHA" > "$W/release-ref"; rm "$W/dpl/dpl_stage1.json"
run nobuildresume "$( (ans 1; printf '%s\n' "" "" "attach staging domains" ""; staff6) | input)" --approved-sha "$SHA" --stage 6
grep -q LAUNCH_STAGE_6_DONE "$STATE_FILE" && pass "resumes with release pushed and never built" || fail "resumes with release pushed and never built"
hasnt "without asking to push again" 'Type "push release"' "$OUT"
hasnt "or pushing" "git push" "$LOG"
has "asks for the build from the branch" "Create Deployment → Git reference: release" "$OUT"
after5; echo "$SHA" > "$W/release-ref"; rm "$W/dpl/dpl_stage1.json"
STUB_NO_CREATE=1 run nocreate "$( (ans 1; printf '\n%.0s' {1..10}) | input)" --approved-sha "$SHA" --stage 6
status_is 1; has "no build after ten reads stops" "no READY Preview deployment of the approved commit from release: look at its build log" "$OUT"
[[ "$(grep -c 'Create Deployment → Git reference' "$OUT")" == 1 ]] && pass "having said how to ask for one once" || fail "having said how to ask for one once"
hasnt "and attaches nothing" "OPENED .*/settings/domains" "$LOG"
after5; sed -i '$d' "$W/remote-$STAGING"
run behind6 "$( (ans 1; ans 6) | input)" --approved-sha "$SHA" --stage 6
status_is 1; has "staging off this commit's schema stops before the push" "$STAGING is still missing" "$OUT"
hasnt "and nothing is pushed" "git push" "$LOG"
after5; echo "$SHA" > "$W/release-ref"
run resume6 "$( (ans 1; printf '\n%s\n\n' "attach staging domains"; staff6) | input)" --approved-sha "$SHA" --stage 6
grep -q LAUNCH_STAGE_6_DONE "$STATE_FILE" && pass "resumes with release already at the approved commit" || fail "resumes with release already at the approved commit"
has "says so" "release is already at the approved commit" "$OUT"
hasnt "without pushing again" "git push" "$LOG"
after5; echo "$SHA" > "$W/release-ref"; node "$STUBS/dashboard.js" domains
run attached6 "$( (ans 1; printf '\n'; staff6) | input)" --approved-sha "$SHA" --stage 6
grep -q LAUNCH_STAGE_6_DONE "$STATE_FILE" && pass "resumes with the addresses already attached" || fail "resumes with the addresses already attached"
hasnt "without asking to attach them again" 'Type "attach staging domains"' "$OUT"
after5; echo "$SHA" > "$W/release-ref"
node -e 'const f=process.env.W+"/domains.json",fs=require("fs"),o=JSON.parse(fs.readFileSync(f));o.domains.push({name:"app.staging."+process.env.D});fs.writeFileSync(f,JSON.stringify(o))'
run prodstaging "$( (ans 1; ans 6) | input)" --approved-sha "$SHA" --stage 6
status_is 1; has "a staging address attached for production stops" "app.staging.$D is attached for production, not Preview's release" "$OUT"
after5; STUB_NO_ASSIGN=1 run assign "$( (ans 1; printf '%s\n' "push release" "" "attach staging domains" "" ""; staff6) | input)" --approved-sha "$SHA" --stage 6
has "addresses Vercel didn't point at the build ask for a redeploy" "OPENED https://vercel.com/mercurius-projects/mercurius-hoa/stage1" "$LOG"
grep -q "^LAUNCH_STAGING_DEPLOYMENT='dpl_stage1r'" "$STATE_FILE" && pass "and accept the redeploy they serve" || fail "and accept the redeploy they serve"
after5; STUB_PUBLIC_HOSTS="staff.staging.$D" run public6 "$( (ans 1; ans 6) | input)" --approved-sha "$SHA" --stage 6
status_is 1; has "a staging address open to signed-out visitors stops" "staff.staging.$D/ answered 200 to an unauthenticated request" "$OUT"
hasnt "before any staging login is made" 'Type "add staging staff login"' "$OUT"
after5; STUB_PUBLIC_HOSTS="mercurius-hoa-stage1.vercel.app" run generated6 "$( (ans 1; ans 6) | input)" --approved-sha "$SHA" --stage 6
status_is 1; has "so does its generated URL" "mercurius-hoa-stage1.vercel.app/ answered 200" "$OUT"
grep -q LAUNCH_STAGE_6_DONE "$STATE_FILE" && fail "and staging isn't accepted" || pass "and staging isn't accepted"
after5; run gated7 "$( (ans 1; ans 7) | input)" --approved-sha "$SHA" --stage 7
status_is 1; has "production's migration still needs staging accepted" "stage 6 isn't recorded done for this commit" "$OUT"
hasnt "and production isn't touched" "db push" "$LOG"

echo "a partial stage 4, resumed:"
fresh; run part4 "$( (answers 3; printf '%s\n' "configure preview" "replace preview secrets" "new staging storage key" y sb_secret_LEAKSTAGING) | input)" --approved-sha "$SHA"
status_is 1; grep -q LAUNCH_STAGE_4_DONE "$STATE_FILE" && fail "stage 4 isn't recorded" || pass "stage 4 isn't recorded"
grep -q '^LAUNCH_PREVIEW_STAFF_AUTH_SECRET=' "$STATE_FILE" && pass "the secrets it set are" || fail "the secrets it set are"
cp "$W/envs.json" "$W/envs.part4"; cp "$STATE_FILE" "$W/state.part4"
: > "$LOG"; run part4b "$( (ans 1; printf '%s\n' "configure preview" "$STAGING_URL") | input)" --approved-sha "$SHA" --stage 4
grep -q LAUNCH_STAGE_4_DONE "$STATE_FILE" && pass "a resumed stage 4 completes" || fail "a resumed stage 4 completes"
has "keeps the secrets this launch set" "PEOPLE_AUTH_SECRET \(Preview\): kept, as this launch set it" "$OUT"
hasnt "without rotating them again" "env add (PEOPLE_AUTH_SECRET|STAFF_AUTH_SECRET)" "$LOG"
hasnt "or asking to" 'Type "replace preview secrets"' "$OUT"
hasnt "or making a second Storage key" 'Type "new staging storage key"' "$OUT"
hasnt "or storing one" "env add SUPABASE_SERVICE_ROLE_KEY" "$LOG"
has "and asks only for what it hadn't set" "env add DATABASE_URL preview --sensitive" "$LOG"
cp "$W/envs.part4" "$W/envs.json"; cp "$W/state.part4" "$STATE_FILE"
node -e 'const f=process.env.W+"/envs.json",fs=require("fs"),o=JSON.parse(fs.readFileSync(f));o.envs.find(e=>e.key==="PEOPLE_AUTH_SECRET").id="env_swapped";fs.writeFileSync(f,JSON.stringify(o))'
: > "$LOG"; run part4c "$( (ans 1; printf '%s\n' "configure preview" "replace preview secrets" "$STAGING_URL") | input)" --approved-sha "$SHA" --stage 4
has "a secret changed out of band is set again" "PEOPLE_AUTH_SECRET \(Preview\) changed after this launch set it" "$OUT"
has "under its phrase" "vercel env add PEOPLE_AUTH_SECRET preview --sensitive" "$LOG"
hasnt "and only that one" "env add STAFF_AUTH_SECRET" "$LOG"

echo "interrupted, then resumed:"
fresh
run interrupted "$(answers 4 | input)" --approved-sha "$SHA"
status_is 1; has "stops where the answers ran out" "Stopped in stage 5" "$OUT"
has "says how to resume" "--stage 5" "$OUT"
: > "$LOG"
run resumed "$( (ans 1; ans 5; ans 6; ans 7) | input)" --approved-sha "$SHA" --stage 5
status_is 3
has "passes over stages 2 to 4" "Done before for this commit: passed over" "$OUT"
has "rechecks protection from Vercel at each stage" "Vercel Authentication covers All Deployments" "$OUT"
hasnt "redoes none of their work" "env add HOA_ALLOW_UNSENT_EMAIL" "$LOG"
has "migrates both databases" "db push --linked pw=set" "$LOG"
[[ "$(done_marks)" == 7 ]] && pass "records stages 1 to 7" || fail "records stages 1 to 7 (got $(done_marks))"
echo all_except_custom_domains > "$W/protection"; : > "$LOG"
run unprotected "$( (ans 1; ans 8) | input)" --approved-sha "$SHA" --stage 8
status_is 1; has "won't resume once protection was loosened" 'is "all_except_custom_domains", not "all"' "$OUT"
hasnt "and changes nothing" "$MUTATIONS" "$LOG"

echo "redoing a stage clears what rests on it:"
launched
run redo "$( (ans 1; printf 'n\n\n') | input)" --approved-sha "$SHA" --stage 4
status_is 3
[[ "$(done_marks)" == 3 ]] && pass "redoing stage 4 clears stages 4 to 17" || fail "redoing stage 4 clears stages 4 to 17 (got $(done_marks))"
for key in LAUNCH_STAGING_DEPLOYMENT LAUNCH_STAGING_CONFIG LAUNCH_PRODUCTION_DEPLOYMENT LAUNCH_PRODUCTION_CONFIG LAUNCH_ACCEPTED_AT; do
  grep -q "^$key=" "$STATE_FILE" && fail "and $key" || pass "and $key"
done
grep -q '^LAUNCH_BACKUP_DIR=' "$STATE_FILE" && pass "but keeps stage 3's backups" || fail "but keeps stage 3's backups"
launched; sed -i "s/|$SHA|/|$(printf 'b%.0s' {1..40})|/" "$STATE_FILE"
run stale "$(answers 3 | input)" --approved-sha "$SHA" --stage 3
status_is 1
has "clears another commit's evidence" "Clearing evidence recorded for another commit" "$OUT"
has "and won't trust it" "stage 2 isn't recorded done for this commit" "$OUT"

echo "failures stop the stage:"
fresh; STUB_ENV_ADD_FAIL=HOA_ALLOW_UNSENT_EMAIL run envfail "$(answers 4 | input)" --approved-sha "$SHA"
status_is 1; has "a refused variable stops" "refused to set HOA_ALLOW_UNSENT_EMAIL" "$OUT"
grep -q LAUNCH_STAGE_4_DONE "$STATE_FILE" && fail "and stage 4 isn't recorded" || pass "and stage 4 isn't recorded"
fresh; STUB_ENV_ADD_NOOP=HOA_DOMAIN run envnoop "$(answers 4 | input)" --approved-sha "$SHA"
status_is 1; has "a variable Vercel didn't keep is caught on read-back" "lists 0 preview-wide entries for it, not one" "$OUT"
fresh; STUB_ENV_RM_FAIL=1 run rmfail "$(answers 4 | input)" --approved-sha "$SHA"
status_is 1; has "a refused removal stops" "refused to remove RESEND_API_KEY" "$OUT"
fresh; A_STAGING_URL="postgresql://postgres.$STAGING:PWLEAKX@aws-0-us-east-1.pooler.supabase.com.evil.example:6543/postgres"
run badurl "$(answers 4 | input)" --approved-sha "$SHA"
status_is 1; has "a look-alike database address is refused" "that DATABASE_URL isn't staging's" "$OUT"
hasnt "without repeating it" "evil.example|PWLEAK" "$OUT"
fresh; A_STAGING_URL="postgresql://postgres.$PROD:PWLEAKX@aws-0-us-east-1.pooler.supabase.com:6543/postgres"
run produrl "$(answers 4 | input)" --approved-sha "$SHA"; A_STAGING_URL=""
status_is 1; has "production's database is refused for previews" "that DATABASE_URL isn't staging's" "$OUT"
fresh; STUB_PUSH_FAIL=$STAGING run push "$(answers 7 | input)" --approved-sha "$SHA"
status_is 1; has "a failed staging migration stops" "supabase db push failed against $STAGING" "$OUT"
hasnt "and production is never migrated" "migrate production" "$OUT"
untouched_link; no_private_copies
fresh; STUB_PUSH_PARTIAL=$STAGING run partial "$(answers 7 | input)" --approved-sha "$SHA"
status_is 1; has "a partial migration stops" "is still missing: 20270103000000" "$OUT"
fresh; STUB_LINK_REF=$PROD run wronglink "$(answers 5 | input)" --approved-sha "$SHA"
status_is 1; has "a link to the wrong project stops" "isn't linked to $STAGING" "$OUT"
hasnt "before any dump" "db dump" "$LOG"
launched; STUB_HM=1356 run cron "$(redo 7 | input)" --approved-sha "$SHA" --stage 7
status_is 1; has "production isn't migrated while the 13:00 UTC digest may run" "the 13:00 UTC reminder digest may be running" "$OUT"
hasnt "and isn't touched" "db push" "$LOG"
launched; dump=$(ls "$(grep '^LAUNCH_BACKUP_DIR=' "$STATE_FILE" | cut -d"'" -f2)"/production-*-data.sql)
cp "$dump" "$W/dump.keep"; echo tampered >> "$dump"
run tampered "$(redo 7 | input)" --approved-sha "$SHA" --stage 7
status_is 1; has "a changed dump stops production's migration" "missing or changed since stage 3" "$OUT"
cp "$W/dump.keep" "$dump"

echo "probes accept only Vercel's own sign-in:"
probe_case() { local name="$1" want="$2" msg="$3"; shift 3
  launched
  ( for kv in "$@"; do export "${kv?}"; done; run "$name" "$(redo 8 | input)" --approved-sha "$SHA" --stage 8; echo "$STATUS" > "$W/st" )
  STATUS=$(cat "$W/st"); OUT="$W/$name.out"; status_is "$want"; has "$msg" "$msg" "$OUT"; }
probe_case p403 1 "answered 403 to an unauthenticated request" STUB_HTTP=403
probe_case pserver 1 "answered 401, but not from Vercel" STUB_SERVER=nginx
probe_case pfirewall 1 "answered with Vercel's firewall" STUB_MITIGATED=challenge
probe_case predirect 1 "redirects to https://example.com/, not to Vercel's sign-in" STUB_HTTP=307 STUB_LOCATION=https://example.com/
probe_case psso 3 "→ Vercel's sign-in" STUB_HTTP=307 "STUB_LOCATION=https://vercel.com/sso-api?url=x"

echo "staff logins:"
launched; STUB_NPM_FAIL=1 run staff "$(redo 14 | input)" --approved-sha "$SHA" --stage 14
status_is 1; has "a failed staff bootstrap stops" "staff:add refused or failed" "$OUT"
launched; run shared "$( (ans 1; printf 'n\n%s\n%s\n' 'Team' "referrals@$D") | input)" --approved-sha "$SHA" --stage 14
status_is 1; has "a shared mailbox is never a login (D-292)" "shared mailbox, never a login" "$OUT"
hasnt "and staff:add never runs" "staff:add" "$LOG"
launched; run gmail "$( (ans 1; printf 'n\n%s\n%s\n' 'Team' 'someone@gmail.com') | input)" --approved-sha "$SHA" --stage 14
status_is 1; has "an outside address is refused" "isn't at a Mercurius domain" "$OUT"
launched; STUB_STAFF_COUNT=1 run second "$(redo 14 | input)" --approved-sha "$SHA" --stage 14
status_is 1; has "a second staff login is refused" "already has 1 usable staff login" "$OUT"
launched; STUB_STAFF_COUNT=1 STUB_MINE=1 run resume14 "$( (ans 1; printf 'n\n%s\n%s\ny\ny\n' 'Josh Founder' "josh@$D") | input)" --approved-sha "$SHA" --stage 14
status_is 3; has "resumes after its own login was made" "made by this launch: carrying on" "$OUT"
hasnt "without making another" "staff:add" "$LOG"
grep -q LAUNCH_STAGE_14_DONE "$STATE_FILE" && pass "and records stage 14" || fail "and records stage 14"
launched; sed -i '/^LAUNCH_FIRST_STAFF=/d' "$STATE_FILE"
STUB_STAFF_COUNT=1 STUB_MINE=1 run notmine "$(redo 14 | input)" --approved-sha "$SHA" --stage 14
status_is 1; has "but not someone else's" "already has 1 usable staff login" "$OUT"

echo "the serving deployment is resolved from each address, every time:"
launched; deployment dpl_stage2 preview release; alias_to "heronreach-demo.staging.$D" dpl_stage2
run split7 "$(redo 7 | input)" --approved-sha "$SHA" --stage 7
status_is 1; has "staging addresses split across deployments stop stage 7" "heronreach-demo.staging.$D serves dpl_stage2, while the others serve dpl_stage1" "$OUT"
hasnt "before production is migrated" "db push" "$LOG"
launched; deployment dpl_prod2 production main; alias_to "staff.$D" dpl_prod2
run split15 "$(redo 15 | input)" --approved-sha "$SHA" --stage 15
status_is 1; has "production addresses split across deployments stop acceptance" "staff.$D serves dpl_prod2, while the others serve dpl_prod1" "$OUT"
launched
run wildcard15 "$(redo 15 | input)" --approved-sha "$SHA" --stage 15
status_is 3; has "the wildcard check gets through stage 15" "Stage 15 recorded done" "$OUT"
has "asks Vercel for the wildcard alias as written" "vercel api GET /v4/aliases/\\*\\.$D" "$LOG"
hasnt "never percent-encodes the wildcard, which Vercel can't find" "aliases/%2A" "$LOG"
hasnt "finds the wildcard serving the deployment" "isn't serving a deployment" "$OUT"
launched; deployment dpl_prod2 production main; for h in app staff '*'; do alias_to "$h.$D" dpl_prod2; done
run moved16 "$(redo 16 | input)" --approved-sha "$SHA" --stage 16
status_is 1; has "a redeployed production stops key retirement" "not the accepted dpl_prod1" "$OUT"
hasnt "before any key is touched" "disable .* legacy keys" "$OUT"
launched; deployment dpl_prod1 production main "$(printf 'c%.0s' {1..40})"
run othersha "$(redo 15 | input)" --approved-sha "$SHA" --stage 15
status_is 1; has "a deployment of another commit is refused" "is commit c+, not the approved" "$OUT"
launched; deployment dpl_prod1 production main "$SHA" BUILDING
run building "$(redo 15 | input)" --approved-sha "$SHA" --stage 15
status_is 1; has "a deployment still building is refused" "dpl_prod1 is BUILDING, not READY" "$OUT"
launched; node -e 'const f=process.env.W+"/envs.json",fs=require("fs"),o=JSON.parse(fs.readFileSync(f));const e=o.envs.find(e=>e.key==="CRON_SECRET");e.updatedAt=Date.now()+7200000;fs.writeFileSync(f,JSON.stringify(o))'
run later "$(redo 16 | input)" --approved-sha "$SHA" --stage 16
status_is 1; has "a variable changed after the build stops" "built before the last change to production's variables" "$OUT"
launched; node -e 'const f=process.env.W+"/envs.json",fs=require("fs"),o=JSON.parse(fs.readFileSync(f));o.envs.find(e=>e.key==="CRON_SECRET").id="env_swapped";fs.writeFileSync(f,JSON.stringify(o))'
run swapped "$(redo 16 | input)" --approved-sha "$SHA" --stage 16
status_is 1; has "a variable replaced out of band stops" "production's variables changed after dpl_prod1 was accepted" "$OUT"

echo "opening needs the founder's structured receipt:"
open17() { redo 17 | input; }
receipt_case() { local mode="$1" msg="$2"
  launched; STUB_RECEIPT="$mode" run "r-$mode" "$(open17)" --approved-sha "$SHA" --stage 17
  status_is 1; has "$mode: $msg" "$msg" "$OUT"
  hasnt "$mode: never asks to open" 'Type "open production"' "$OUT"
  unchanged_protection; }
receipt_case reject "doesn't carry exactly the receipt line"
receipt_case wrong-project "doesn't carry exactly the receipt line"
receipt_case wrong-deployment "doesn't carry exactly the receipt line"
receipt_case extra-line "doesn't carry exactly the receipt line"
receipt_case other-user "isn't the founder's"
receipt_case wrong-id "isn't the founder's"
receipt_case edited "edited after it was posted"
receipt_case before "older than the acceptance"
receipt_case revoked "withdrawn or replaced on #75"
launched; sed -i "s/^LAUNCH_ACCEPTED_EPOCH=.*/LAUNCH_ACCEPTED_EPOCH='$(( $("$REAL_DATE" +%s) - 73 * 3600 ))'/" "$STATE_FILE"
run oldaccept "$(open17)" --approved-sha "$SHA" --stage 17
status_is 1; has "a stale acceptance is refused" "older than 72 hours" "$OUT"; unchanged_protection
launched; echo '{"abc":{"scope":"automation-bypass"}}' > "$W/bypass.json"
run bypass17 "$(open17)" --approved-sha "$SHA" --stage 17
status_is 1; has "a protection bypass blocks opening" "protection bypass or shareable link is set" "$OUT"; unchanged_protection
launched; echo all_except_custom_domains > "$W/protection"
run notall "$(open17)" --approved-sha "$SHA" --stage 17
status_is 1; has "opening starts only from All Deployments" 'is "all_except_custom_domains", not "all"' "$OUT"

echo "a failed check after opening closes it again:"
rollback_case() { local name="$1" msg="$2"; shift 2
  launched; "$@"
  run "$name" "$(open17)" --approved-sha "$SHA" --stage 17
  status_is 1; has "$name: $msg" "$msg" "$OUT"
  has "$name: switches back to All Deployments" "vercel project protection enable all" "$LOG"
  has "$name: says nothing is public" "rolled back to All Deployments: nothing is public" "$OUT"
  unchanged_protection
  grep -q LAUNCH_STAGE_17_DONE "$STATE_FILE" && fail "$name: doesn't record stage 17" || pass "$name: doesn't record stage 17"; }
rollback_case off 'is "none", not Standard Protection' eval 'printf "none\n" > "$W/protection-next"'
rollback_case legacy 'is "prod_deployment_urls_and_all_previews", not Standard Protection' eval 'printf "prod_deployment_urls_and_all_previews\n" > "$W/protection-next"'
rollback_case apex "$D is attached: it is reserved" eval 'node -e "const f=process.env.W+\"/domains.json\",fs=require(\"fs\"),o=JSON.parse(fs.readFileSync(f));o.domains.push({name:process.env.D});fs.writeFileSync(f,JSON.stringify(o))"'
launched; STUB_PUBLIC_HOSTS="app.staging.$D" run stagingopen "$(open17)" --approved-sha "$SHA" --stage 17
status_is 1; has "staging answering signed-out rolls back" "app.staging.$D/ answered 200 to an unauthenticated request" "$OUT"
has "back to All Deployments" "vercel project protection enable all" "$LOG"; unchanged_protection
launched; STUB_PUBLIC_HOSTS="mercurius-hoa-prod1.vercel.app" run generatedopen "$(open17)" --approved-sha "$SHA" --stage 17
status_is 1; has "production's generated address answering signed-out rolls back" "mercurius-hoa-prod1.vercel.app/ answered 200" "$OUT"; unchanged_protection
launched; printf 'none\nall\n' > "$W/protection-next"
STUB_PROTECT_FAIL=1 run dashboard "$( (redo 17; printf '\n') | input)" --approved-sha "$SHA" --stage 17
status_is 1; has "when the CLI can't, the operator is sent to the dashboard" "couldn't restore it: do it by hand" "$OUT"
has "and it's read back" "All Deployments restored and read back" "$OUT"; unchanged_protection

echo "the 2026-12-15 partial stage 4, carried to a new approved commit:"
fresh; run old3 "$(answers 3 | input)" --approved-sha "$SHA"
first=$(grep '^LAUNCH_STAGE_3_DONE=' "$STATE_FILE" | cut -d"'" -f2 | cut -d'|' -f1); old_backups="$BACKUPS"
# What the old stage 4 left: four Preview secrets, no record of them, no LAUNCH_FIRST_BACKUP_AT.
sed -i '/^LAUNCH_FIRST_BACKUP_AT=/d; /^LAUNCH_PREVIEW_/d' "$STATE_FILE"
node -e 'const f=process.env.W+"/envs.json",fs=require("fs"),o=JSON.parse(fs.readFileSync(f));
  for (const k of ["PEOPLE_AUTH_SECRET","STAFF_AUTH_SECRET","SUPABASE_SERVICE_ROLE_KEY","DATABASE_URL"])
    o.envs.push({id:"env_old_"+k.toLowerCase(),key:k,target:["preview"],type:"sensitive",updatedAt:Date.now()+1000});
  fs.writeFileSync(f,JSON.stringify(o))'
(cd "$W/repo" && echo fixed > CHANGE && git add CHANGE && git -c user.email=t@t -c user.name=t commit -qm fix)
SHA2=$(cd "$W/repo" && git rev-parse HEAD)
NB=$((NB + 1)); BACKUPS="$W/backups.$NB"; mkdir -m 700 "$BACKUPS"; printf 'all\n' > "$W/protection-next"; : > "$LOG"
run newsha "$( (ans 1; ans 2; ans 3; printf '%s\n' "configure preview" y y y y) | input)" --approved-sha "$SHA2"
has "clears the old commit's evidence" "Clearing evidence recorded for another commit" "$OUT"
grep -q "^LAUNCH_STAGE_4_DONE='[^|]*|$SHA2|" "$STATE_FILE" && pass "stage 4 completes for the new commit" || fail "stage 4 completes for the new commit"
grep -q "^LAUNCH_FIRST_BACKUP_AT='$first'" "$STATE_FILE" && pass "keeps when the launch first backed up" || fail "keeps when the launch first backed up"
has "offers what the old run set" "by a run that kept no record of it" "$OUT"
hasnt "and rotates nothing, makes no second Storage key, asks no database address" "env add (PEOPLE_AUTH_SECRET|STAFF_AUTH_SECRET|SUPABASE_SERVICE_ROLE_KEY|DATABASE_URL)" "$LOG"
[[ -f "$old_backups/SHA256SUMS" && -f "$BACKUPS/SHA256SUMS" ]] && pass "backs up again, beside the first backups" || fail "backs up again, beside the first backups"
grep -q "^LAUNCH_BACKUP_DIR='$BACKUPS'" "$STATE_FILE" && pass "and checks the new ones from then on" || fail "and checks the new ones from then on"

echo "decisions must be approved in the commit (D-296, D-297):"
make_repo D-297; fresh
run d297 "$(answers 3 | input)" --approved-sha "$SHA"
status_is 1; has "backups need D-297 approved" "D-297 isn't approved" "$OUT"
hasnt "and dump nothing" "db dump" "$LOG"
make_repo D-296; fresh
run d296pre "$(input < /dev/null)" --preflight
has "preflight says so" "D-296 isn't approved in this commit" "$OUT"
fresh; run d296 "$(answers 4 | input)" --approved-sha "$SHA"
status_is 1; has "preview settings need D-296 approved" "D-296 isn't approved" "$OUT"
hasnt "and set nothing" "env add" "$LOG"

echo
if (( failures )); then echo "$failures failed"; exit 1; fi
echo "all passed"
