#!/usr/bin/env bash
# shellcheck disable=SC2016,SC2015,SC2012
# SC2016: each stub's body is single-quoted on purpose, to expand when it runs.
# SC2015: pass and fail always succeed, so "test && pass || fail" is if/else.
# SC2012: ls lists migration files this harness named itself.
#
# Checks scripts/launch-wizard.sh without touching any service or this
# checkout. Each case runs the wizard in a throwaway git repository, with every
# outside tool (vercel, supabase, curl, gh, npm, browsers) a stub that logs its
# calls and answers as Vercel, Supabase, GitHub and the network would.
#
#   bash scripts/launch-wizard.test.sh
#
# Every case asserts the exit status, what was recorded, and calls that must
# never happen. CI runs it (.github/workflows/ci.yml).

set -euo pipefail

[[ -f scripts/launch-wizard.sh ]] || { echo "Run from the repository root."; exit 2; }
WIZARD="$(pwd)/scripts/launch-wizard.sh"

W=$(mktemp -d)
trap 'rm -rf "$W"' EXIT
export W
STUBS="$W/stubs"; mkdir -p "$STUBS" "$W/home/.supabase" "$W/backups"
printf 'TOKENLEAK' > "$W/home/.supabase/access-token"
LOG="$W/calls.log"; export LOG

PROD=bdxfvyrivtworcqqrqiq; STAGING=sgotjfitvwjkgffpyyre
TEAM=team_zluDhTEetiYkyTDXePcbq3Tj; PROJECT=prj_dM7Ui47EBd4jzXwKvkHFDKw3AkAq
export PROD STAGING TEAM PROJECT

# ── a throwaway repository holding the wizard ─────────────────────────────
make_repo() {
  rm -rf "$W/repo"; mkdir -p "$W/repo/scripts" "$W/repo/supabase/migrations" "$W/repo/node_modules/.bin"
  cd "$W/repo"
  cp "$WIZARD" scripts/launch-wizard.sh
  printf '// stub\n' > scripts/add-staff-member.ts
  printf '{"name":"t","scripts":{"staff:add":"true"}}\n' > package.json
  printf '{"packages":{"node_modules/supabase":{"version":"2.116.0"}}}\n' > package-lock.json
  printf '.env*\nnode_modules/\nsupabase/.temp/\n' > .gitignore
  for v in 20270101000000 20270102000000 20270103000000; do printf 'select 1;\n' > "supabase/migrations/${v}_m.sql"; done
  stub_supabase > node_modules/.bin/supabase; chmod +x node_modules/.bin/supabase
  git init -q && git add -A && git -c user.email=t@t -c user.name=t commit -qm init
  SHA=$(git rev-parse HEAD); export SHA
}

# ── stubs ─────────────────────────────────────────────────────────────────
stub() { printf '#!/usr/bin/env bash\n%s\n' "$2" > "$STUBS/$1"; chmod +x "$STUBS/$1"; }

stub vercel '
echo "vercel $* project=${VERCEL_PROJECT_ID:-}" >> "$LOG"
args=("$@"); [[ "${args[0]}" == --scope ]] && args=("${args[@]:2}")
case "${args[0]}" in
  --version) printf "Vercel CLI %s\n%s\n" "${STUB_VERCEL_VERSION:-69.2.0}" "${STUB_VERCEL_VERSION:-69.2.0}" ;;
  whoami) echo tester ;;
  env)
    cat > /dev/null
    if [[ "${args[1]}" == add && "${args[2]}" == "${STUB_ENV_ADD_FAIL:-}" ]]; then exit 1; fi
    if [[ "${args[1]}" == rm && -n "${STUB_ENV_RM_FAIL:-}" ]]; then exit 1; fi
    if [[ "${args[1]}" == rm && "${args[2]}" == RESEND_API_KEY ]]; then echo "{\"envs\":[]}" > "$W/envs.json"; fi ;;
  api)
    path="${args[1]}"; target=""
    for a in "${args[@]}"; do [[ "$a" == target=* ]] && target="${a#target=}"; done
    case "$path" in
      */env) cat "$W/envs.json" ;;
      */domains) cat "$W/domains.json" ;;
      /v6/deployments) cat "$W/deploy-$target.json" ;;
      /v9/projects/*)
        p=$(cat "$W/protection")
        printf "{\"id\":\"%s\",\"name\":\"%s\",\"accountId\":\"%s\",\"ssoProtection\":%s}" \
          "$PROJECT" "${STUB_PROJECT_NAME:-mercurius-hoa}" "${STUB_ACCOUNT:-$TEAM}" \
          "$([[ $p == none ]] && echo null || echo "{\"deploymentType\":\"$p\"}")" ;;
    esac ;;
esac'

stub_supabase() { cat <<'EOF'
#!/usr/bin/env bash
echo "supabase $* pw=${SUPABASE_DB_PASSWORD:+set}" >> "$LOG"
case "$1" in
  --version) echo "${STUB_SUPABASE_VERSION:-2.116.0}" ;;
  link) mkdir -p supabase/.temp; echo "$3" > supabase/.temp/project-ref ;;
  db)
    ref=$(cat supabase/.temp/project-ref)
    if [[ "$2" == dump ]]; then
      for (( i = 1; i <= $#; i++ )); do [[ "${!i}" == -f ]] && { j=$((i + 1)); echo "-- dump" > "${!j}"; }; done
    elif [[ "$2" == push && "$*" != *--dry-run* ]]; then
      [[ "${STUB_PUSH_FAIL:-}" == "$ref" ]] && { echo "ERROR: migration failed" >&2; exit 1; }
      if [[ "${STUB_PUSH_PARTIAL:-}" == "$ref" ]]; then ls supabase/migrations | cut -d_ -f1 | head -n2 > "$W/remote-$ref"
      else ls supabase/migrations | cut -d_ -f1 > "$W/remote-$ref"; fi
    fi ;;
esac
exit 0
EOF
}

stub curl '
url=""; mode=get; body=""
for a in "$@"; do
  case "$a" in http*) url="$a" ;; "%{http_code}") mode=code ;; "%{redirect_url}") mode=redirect ;; -D) mode=headers ;; @-) body=$(cat) ;; esac
done
echo "curl $url $mode" >> "$LOG"
host="${url#https://}"; host="${host%%/*}"
case "$url" in
  https://api.supabase.com/v1/projects/*/database/migrations)
    ref="${url#*/projects/}"; ref="${ref%%/*}"
    node -e "process.stdout.write(JSON.stringify(require(\"fs\").readFileSync(process.argv[1],\"utf8\").split(\"\n\").filter(Boolean).map(v=>({version:v}))))" "$W/remote-$ref" ;;
  */database/query/read-only)
    if [[ "$body" == *association* ]]; then echo "[{\"demo\":${STUB_DEMO:-true}}]"; else echo "[{\"n\":${STUB_STAFF_COUNT:-0}}]"; fi ;;
  https://api.supabase.com/v1/projects/*)
    ref="${url##*/}"; name=mercurius-hoa; [[ $ref == "$STAGING" ]] && name=mercurius-hoa-staging
    echo "{\"id\":\"$ref\",\"organization_id\":\"${STUB_ORG:-ttxymskhfjvjzqguhodc}\",\"name\":\"$name\"}" ;;
  *dns-query*) echo "{\"Answer\":[{\"data\":\"ns1.vercel-dns.com.\"}]}" ;;
  *)
    p=$(cat "$W/protection")
    if [[ $p == all || $host == *.staging.* ]]; then code=401
    elif [[ $host == no-such-association.* ]]; then code=404
    else code=200; fi
    [[ -n "${STUB_HTTP:-}" ]] && code="$STUB_HTTP"
    case "$mode" in
      code) printf %s "$code" ;;
      redirect) printf "" ;;
      headers) printf "HTTP/2 %s\r\n" "$code"; [[ $host == heronreach-demo.* ]] && printf "x-robots-tag: noindex, nofollow\r\n"; printf "\r\n" ;;
    esac ;;
esac'

stub gh '
echo "gh $*" >> "$LOG"
case "$1" in
  auth) exit 0 ;;
  api) cat "$W/comment.json" ;;
esac'

stub npm '
ref=$(printf %s "${DATABASE_URL:-}" | grep -o "postgres\.[a-z]*" || true)
echo "npm $* domains=${MERCURIUS_EMAIL_DOMAINS:-unset} db=$ref email=${STAFF_EMAIL:-}" >> "$LOG"
exit "${STUB_NPM_FAIL:-0}"'

for opener in wslview explorer.exe xdg-open open; do
  stub "$opener" '
echo "OPENED $*" >> "$LOG"
if [[ "$1" == *deployment-protection* && -s "$W/protection-next" ]]; then
  head -n1 "$W/protection-next" > "$W/protection"; sed -i 1d "$W/protection-next"
fi'
done

# ── the hosted world each case starts from ────────────────────────────────
world() {
  : > "$LOG"
  echo "all_except_custom_domains" > "$W/protection"
  printf 'all\nall_except_custom_domains\n' > "$W/protection-next"
  printf '{"envs":[{"key":"RESEND_API_KEY","target":["preview"],"gitBranch":"feature-x"},{"key":"DATABASE_URL","target":["production"]}]}' > "$W/envs.json"
  ls "$W/repo/supabase/migrations" | cut -d_ -f1 | head -n1 > "$W/remote-$PROD"
  cp "$W/remote-$PROD" "$W/remote-$STAGING"
  local later=$(( ($(date +%s) + 3600) * 1000 ))
  printf '{"deployments":[{"uid":"dpl_stage1","readyState":"READY","createdAt":%s,"meta":{"githubCommitSha":"%s","githubCommitRef":"release"}}]}' "$later" "$SHA" > "$W/deploy-preview.json"
  printf '{"deployments":[{"uid":"dpl_prod1","readyState":"READY","createdAt":%s,"meta":{"githubCommitSha":"%s","githubCommitRef":"main"}}]}' "$later" "$SHA" > "$W/deploy-production.json"
  printf '{"domains":[%s]}' '{"name":"app.staging.mercuriuscommunities.com","gitBranch":"release"},{"name":"staff.staging.mercuriuscommunities.com","gitBranch":"release"},{"name":"heronreach-demo.staging.mercuriuscommunities.com","gitBranch":"release"},{"name":"app.mercuriuscommunities.com"},{"name":"staff.mercuriuscommunities.com"},{"name":"*.mercuriuscommunities.com"}' > "$W/domains.json"
  comment "Security acceptance recorded for deployment dpl_prod1 at commit $SHA."
}
# As after stage 2: every deployment protected.
protected_world() { world; echo all > "$W/protection"; printf 'all_except_custom_domains\n' > "$W/protection-next"; }
comment() {
  node -e 'process.stdout.write(JSON.stringify({user:{login:process.argv[2]||"Jcoley-Mercurius"},issue_url:"https://api.github.com/repos/Jcoley-Mercurius/mercurius-hoa/issues/75",body:process.argv[1]}))' "$1" "${2:-}" > "$W/comment.json"
}

# ── answers, stage by stage, on the path where everything is authorised ──
PW="DBPWLEAK"
STAGING_URL="postgresql://postgres.$STAGING:PWLEAKSTAGING@aws-0-us-east-1.pooler.supabase.com:6543/postgres"
PROD_URL="postgresql://postgres.$PROD:PWLEAKPROD@aws-0-us-east-1.pooler.supabase.com:6543/postgres"
answers() {
  local n="$1" s
  for (( s = 1; s <= n; s++ )); do
    case $s in
      1) printf '\n' ;;
      2) printf 'protect all deployments\n\n' ;;
      3) printf '%s\n' "$W/backups" "$PW" "$PW" "$PW" "$PW" y ;;
      4) printf '%s\n' "configure preview" "replace preview secrets" "new staging storage key" sb_secret_LEAKSTAGING "$STAGING_URL" "" ;;
      5) printf '%s\n' "$PW" "migrate staging" "$PW" ;;
      6) printf '%s\n' "deploy staging" "" y y y y y ;;
      7) printf '%s\n' "$PW" "migrate production" "$PW" ;;
      8) printf '%s\n' "attach domains" "" ;;
      9) printf '%s\n' "set up workspace mail" y ;;
      10) printf '%s\n' "set up resend" y re_LEAKRESEND ;;
      11) printf '%s\n' "set up turnstile" 0x4AAAAAAATEST TURNSTILELEAK ;;
      12) printf '%s\n' "replace production app secrets" "new production storage key" sb_secret_LEAKPROD \
                        "reset production database password" "$PROD_URL" ;;
      13) printf '%s\n' "redeploy production" "" ;;
      14) printf '%s\n' "Josh Founder" josh@mercuriuscommunities.com "add first staff login" STAFFPWLEAK "$PROD_URL" y y ;;
      15) printf 'y\n%.0s' 1 2 3 4 5 6 7 8 9 ;;
      16) printf '%s\n' "disable staging legacy keys" y "disable production legacy keys" y ;;
      17) printf '%s\n' "https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/75#issuecomment-123" "open production" "" ;;
    esac
  done
}

# run NAME INPUT_FILE ARGS…: runs the wizard; sets STATUS and OUT.
run() {
  local name="$1" input="$2"; shift 2
  OUT="$W/$name.out"; STATUS=0
  (cd "$W/repo" && HOME="$W/home" PATH="$STUBS:$PATH" bash scripts/launch-wizard.sh "$@" < "$input" > "$OUT" 2>&1) || STATUS=$?
}
input() { local f="$W/input.$RANDOM"; cat > "$f"; printf '%s' "$f"; }

failures=0
pass() { echo "  ok   $1"; }
fail() { echo "  FAIL $1"; failures=$((failures + 1)); }
status_is() { if [[ "$STATUS" == "$1" ]]; then pass "exits $1"; else fail "exits $1 (got $STATUS)"; tail -n 8 "$OUT" | sed 's/^/       | /'; fi; }
has()    { if grep -qE -- "$2" "$3"; then pass "$1"; else fail "$1"; fi; }
hasnt()  { if grep -qE -- "$2" "$3"; then fail "$1"; grep -E -- "$2" "$3" | head -3 | sed 's/^/       | /'; else pass "$1"; fi; }
state()  { printf '%s' "$W/repo/.env.launch"; }
done_marks() { grep -c '^LAUNCH_STAGE_[0-9]*_DONE=' "$(state)" 2>/dev/null || true; }
MUTATIONS='env add|env rm|db push|db dump|supabase link|staff:add|OPENED|issues/comments|deployment-protection'
NEVER='npx|vercel .*login|supabase login|npm (ci|install|i )|VERCEL_API_TOKEN| -X | --method |--input'
LEAKS='TOKENLEAK|DBPWLEAK|PWLEAK|sb_secret_LEAK|re_LEAK|TURNSTILELEAK|STAFFPWLEAK'
no_leaks() {
  hasnt "prints no secret" "$LEAKS" "$OUT"
  hasnt "logs no secret in any call" "$LEAKS" "$LOG"
  if [[ -f "$(state)" ]]; then hasnt "stores no secret" "$LEAKS" "$(state)"; fi
}

make_repo

echo "preflight:"
world; printf '{"envs":[]}' > "$W/envs.json"; run preflight "$(input < /dev/null)" --preflight
status_is 0
has "reads the project by id, in the team" "api /v9/projects/$PROJECT -q teamId=$TEAM" "$LOG"
has "reports the protection setting" 'Vercel Authentication today: all_except_custom_domains' "$OUT"
has "inventories each database's migrations" "behind by 2" "$OUT"
hasnt "changes nothing" "$MUTATIONS" "$LOG"
hasnt "calls nothing forbidden" "$NEVER" "$LOG"
[[ -e "$(state)" ]] && fail "writes no state" || pass "writes no state"
no_leaks

echo "preflight fails closed:"
world; run preflight-resend "$(input < /dev/null)" --preflight
status_is 0; has "finds a preview branch's Resend key for stage 4 (D-293)" 'RESEND_API_KEY on preview, branch feature-x: stage 4 removes it' "$OUT"
world; printf '{"envs":[{"key":"VERCEL_API_TOKEN","target":["production"]}]}' > "$W/envs.json"; run token "$(input < /dev/null)" --preflight
status_is 1; has "refuses a Vercel token (D-290)" 'VERCEL_API_TOKEN is set' "$OUT"
world; STUB_VERCEL_VERSION=69.1.0 run cli "$(input < /dev/null)" --preflight
status_is 1; has "names the wrong Vercel CLI" "must be exactly 69.2.0" "$OUT"
world; printf '{"envs":[]}' > "$W/envs.json"; STUB_SUPABASE_VERSION=2.111.0 run cli2 "$(input < /dev/null)" --preflight
status_is 1; has "names the wrong Supabase CLI" "pins 2.116.0" "$OUT"
world; STUB_ACCOUNT=team_other run project "$(input < /dev/null)" --preflight
status_is 1; has "refuses another team's project" "not mercurius-hoa" "$OUT"
world; STUB_ORG=other-org run org "$(input < /dev/null)" --preflight
status_is 1; has "refuses a Supabase project outside the HOA organisation" "isn't mercurius-hoa" "$OUT"
hasnt "changed nothing" "$MUTATIONS" "$LOG"

echo "dry run:"
world; printf '{"envs":[]}' > "$W/envs.json"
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
hasnt "changes nothing" "$MUTATIONS" "$LOG"
hasnt "calls nothing forbidden" "$NEVER" "$LOG"
[[ -e "$(state)" ]] && fail "writes no state" || pass "writes no state"

echo "refuses to start:"
world; run nosha "$(answers 2 | input)"
status_is 1; has "without the approved commit" "approved-sha" "$OUT"
world; run wrongsha "$(answers 2 | input)" --approved-sha "$(printf 'a%.0s' {1..40})"
status_is 1; has "on another commit" "not the approved" "$OUT"
world; echo x >> "$W/repo/package.json"; run dirty "$(answers 2 | input)" --approved-sha "$SHA"
status_is 1; has "on a changed checkout" "the checkout has changes" "$OUT"
(cd "$W/repo" && git checkout -q package.json)
world; (cd "$W/repo" && HOME="$W/home" PATH="$STUBS:$PATH" bash -x scripts/launch-wizard.sh --preflight < /dev/null > "$W/trace.out" 2>&1) && STATUS=0 || STATUS=$?
OUT="$W/trace.out"; status_is 2; has "when traced" "Refusing to run with shell tracing" "$OUT"
world; ln -s "$W/elsewhere" "$W/repo/.env.launch"; run symlink "$(answers 2 | input)" --approved-sha "$SHA"
status_is 1; has "through a symlinked state file" "symbolic link" "$OUT"
[[ -e "$W/elsewhere" ]] && fail "leaves the link's target untouched" || pass "leaves the link's target untouched"
rm -f "$W/repo/.env.launch"
hasnt "changed nothing" "$MUTATIONS" "$LOG"

echo "a declined gate stops the run unfinished:"
world; printf '{"envs":[]}' > "$W/envs.json"; run decline "$( (answers 1; printf '\n') | input)" --approved-sha "$SHA"
status_is 3
has "says it isn't complete" "launch is not complete" "$OUT"
hasnt "never claims success" "Launch complete" "$OUT"
[[ "$(done_marks)" == 1 ]] && pass "records only stage 1" || fail "records only stage 1 (got $(done_marks))"
hasnt "sets nothing" "env add" "$LOG"

echo "protection is read back, never assumed:"
rm -f "$(state)"; world; printf '{"envs":[]}' > "$W/envs.json"; printf 'all_except_custom_domains\n' > "$W/protection-next"
run declined-protection "$(answers 2 | input)" --approved-sha "$SHA"
status_is 1; has "names what Vercel reports" 'is "all_except_custom_domains", not "all"' "$OUT"
grep -q LAUNCH_STAGE_2_DONE "$(state)" && fail "doesn't record stage 2" || pass "doesn't record stage 2"

echo "a stage needs every earlier one:"
rm -f "$(state)"; world; run skipped "$(answers 5 | input)" --approved-sha "$SHA" --stage 5
status_is 1; has "refuses stage 5 without stage 2" "stage 2 isn't recorded done" "$OUT"
hasnt "migrates nothing" "db push" "$LOG"

echo "the whole launch:"
rm -f "$(state)"; world
run full "$(answers 17 | input)" --approved-sha "$SHA"
status_is 0
has "says it's complete" "Launch complete: all 17 stages" "$OUT"
[[ "$(done_marks)" == 17 ]] && pass "records all 17 stages" || fail "records all 17 stages (got $(done_marks))"
has "removes the branch's preview Resend key" "env rm RESEND_API_KEY preview feature-x" "$LOG"
hasnt "never adds a preview Resend key" "env add RESEND_API_KEY preview" "$LOG"
has "sets production's Resend key, sensitive" "env add RESEND_API_KEY production --sensitive" "$LOG"
has "gives previews Turnstile's test keys" "env add TURNSTILE_SECRET_KEY preview --no-sensitive" "$LOG"
has "targets only the HOA project" "env add HOA_DOMAIN production --no-sensitive --force --yes project=$PROJECT" "$LOG"
hasnt "targets no other project" "env (add|rm) .*project=(\$|[^p])" "$LOG"
has "dumps both databases first" "db dump --linked --data-only" "$LOG"
has "plans before migrating" "db push --linked --dry-run" "$LOG"
has "bootstraps staff with the approved domains, against production" \
  "staff:add domains=mercuriusmarketplace.com,mercuriuscommunities.com,mercuriushoa.com db=postgres.$PROD" "$LOG"
has "checks the founder's comment" "gh api repos/Jcoley-Mercurius/mercurius-hoa/issues/comments/123" "$LOG"
hasnt "calls nothing forbidden" "$NEVER" "$LOG"
no_leaks
[[ "$(stat -c %a "$(state)")" == 600 ]] && pass "keeps state at mode 600" || fail "keeps state at mode 600"
[[ ! -d "$W/repo/supabase/.temp" ]] && pass "leaves no Supabase link behind" || fail "leaves no Supabase link behind"
cp "$(state)" "$W/state.full"

echo "interrupted, then resumed:"
rm -f "$(state)"; world
run interrupted "$(answers 4 | input)" --approved-sha "$SHA"
status_is 1; has "stops where the answers ran out" "Stopped in stage 5" "$OUT"
has "says how to resume" "--stage 5" "$OUT"
protected_world; : > "$LOG"
run resumed "$( (answers 1; answers 7 | tail -n +"$(( $(answers 4 | wc -l) + 1 ))") | input)" --approved-sha "$SHA" --stage 5
status_is 3
has "passes over stages 2 to 4" "Done before for this commit: passed over" "$OUT"
hasnt "redoes none of their work" "env add HOA_ALLOW_UNSENT_EMAIL" "$LOG"
has "migrates both databases" "db push --linked pw=set" "$LOG"

echo "evidence is invalidated:"
cp "$W/state.full" "$(state)"; protected_world
run redo "$( (answers 1; printf 'n\n\n') | input)" --approved-sha "$SHA" --stage 4
status_is 3
[[ "$(done_marks)" == 3 ]] && pass "redoing stage 4 clears stages 4 to 17" || fail "redoing stage 4 clears stages 4 to 17 (got $(done_marks))"
sed "s/|$SHA|/|$(printf 'b%.0s' {1..40})|/" "$W/state.full" > "$(state)"; world
run stale "$(answers 3 | input)" --approved-sha "$SHA" --stage 3
status_is 1
has "clears another commit's evidence" "Clearing evidence recorded for another commit" "$OUT"
has "and won't trust it" "stage 2 isn't recorded done for this commit" "$OUT"

echo "failures stop the stage:"
for case in "STUB_ENV_ADD_FAIL=HOA_ALLOW_UNSENT_EMAIL:refused to set HOA_ALLOW_UNSENT_EMAIL" \
            "STUB_ENV_RM_FAIL=1:refused to remove RESEND_API_KEY"; do
  rm -f "$(state)"; world
  ( export "${case%%:*}"; run cred "$(answers 4 | input)" --approved-sha "$SHA"; echo "$STATUS" > "$W/st" )
  STATUS=$(cat "$W/st"); OUT="$W/cred.out"
  status_is 1; has "stops: ${case#*:}" "${case#*:}" "$OUT"
  grep -q LAUNCH_STAGE_4_DONE "$(state)" && fail "doesn't record stage 4" || pass "doesn't record stage 4"
done
rm -f "$(state)"; world
( export STUB_PUSH_FAIL=$STAGING; run push "$(answers 7 | input)" --approved-sha "$SHA"; echo "$STATUS" > "$W/st" )
STATUS=$(cat "$W/st"); OUT="$W/push.out"
status_is 1; has "a failed staging migration stops" "db push failed against $STAGING" "$OUT"
hasnt "and production is never migrated" "migrate production" "$OUT"
[[ ! -d "$W/repo/supabase/.temp" ]] && pass "and unlinks" || fail "and unlinks"
rm -f "$(state)"; world
( export STUB_PUSH_PARTIAL=$STAGING; run partial "$(answers 7 | input)" --approved-sha "$SHA"; echo "$STATUS" > "$W/st" )
STATUS=$(cat "$W/st"); OUT="$W/partial.out"
status_is 1; has "a partial migration stops" "is still missing: 20270103000000" "$OUT"
cp "$W/state.full" "$(state)"; protected_world
( export STUB_NPM_FAIL=1; run staff "$( (answers 1; printf 'n\n'; answers 14 | tail -n 7) | input)" --approved-sha "$SHA" --stage 14
  echo "$STATUS" > "$W/st" )
STATUS=$(cat "$W/st"); OUT="$W/staff.out"
status_is 1; has "a failed staff bootstrap stops" "staff:add refused or failed" "$OUT"
cp "$W/state.full" "$(state)"; protected_world
run shared "$( (answers 1; printf 'n\n%s\n%s\n' 'Team' 'referrals@mercuriuscommunities.com') | input)" --approved-sha "$SHA" --stage 14
status_is 1; has "a shared mailbox is never a login" "shared mailbox, never a login" "$OUT"
hasnt "and staff:add never runs" "staff:add" "$LOG"
cp "$W/state.full" "$(state)"; protected_world
( export STUB_STAFF_COUNT=1; run second "$( (answers 1; printf 'n\n'; answers 14 | tail -n 7) | input)" --approved-sha "$SHA" --stage 14
  echo "$STATUS" > "$W/st" )
STATUS=$(cat "$W/st"); OUT="$W/second.out"
status_is 1; has "a second staff login is refused" "already has 1 staff login" "$OUT"

echo "opening to the public is never unsafe:"
open17() { (answers 1; printf 'n\n'; answers 17 | tail -n 3) | input; }
reset17() { cp "$W/state.full" "$(state)"; protected_world; }
reset17; comment "Security acceptance for dpl_prod1 at $SHA." "someone-else"
run other "$(open17)" --approved-sha "$SHA" --stage 17
status_is 1; has "refuses anyone's acceptance but the founder's" "isn't the founder's" "$OUT"
reset17; comment "Security acceptance at $SHA."
run nodeploy "$(open17)" --approved-sha "$SHA" --stage 17
status_is 1; has "refuses an acceptance not naming the deployment" "doesn't name deployment dpl_prod1" "$OUT"
hasnt "and never asks to open" "would ask you to type: open production|Type \"open production\"" "$OUT"
reset17; sed -i 's/dpl_prod1/dpl_prod2/' "$W/deploy-production.json"
run redeployed "$(open17)" --approved-sha "$SHA" --stage 17
status_is 1; has "refuses once production has been redeployed" "isn't recorded done for this commit|not the accepted" "$OUT"
reset17; printf 'none\n' > "$W/protection-next"
run off "$(open17)" --approved-sha "$SHA" --stage 17
status_is 1; has "refuses protection switched off entirely" 'is "none": set it to Standard' "$OUT"
grep -q LAUNCH_STAGE_17_DONE "$(state)" && fail "doesn't record stage 17" || pass "doesn't record stage 17"
reset17; ( export STUB_HTTP=200; run exposed "$(open17)" --approved-sha "$SHA" --stage 17; echo "$STATUS" > "$W/st" )
STATUS=$(cat "$W/st"); OUT="$W/exposed.out"
status_is 1; has "refuses when staging answers unauthenticated" "isn't protected" "$OUT"
reset17; run opened "$(open17)" --approved-sha "$SHA" --stage 17
status_is 0; has "opens with Standard Protection, previews still protected" "previews stay protected" "$OUT"

echo
if (( failures )); then echo "$failures failed"; exit 1; fi
echo "all passed"
