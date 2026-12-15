#!/usr/bin/env bash
#
# Mercurius HOA launch on mercuriuscommunities.com (#75; D-290 to D-296).
# Read docs/launch/launch-runbook.md first. Run from the repository root, in a
# clean checkout of the commit the founder approved, after `npm ci`:
#
#   bash scripts/launch-wizard.sh --preflight                 read-only checks
#   bash scripts/launch-wizard.sh --dry-run                   walks every stage, changes nothing
#   bash scripts/launch-wizard.sh --approved-sha SHA          the real run
#   bash scripts/launch-wizard.sh --approved-sha SHA --stage 7   resume at stage 7
#
# Exit status: 0 done (or preflight passed, or dry run walked); 1 a check or a
# command failed; 2 refused to start; 3 stopped unfinished (a gate not passed).
#
# Every stage runs only when every earlier stage is recorded done for the same
# approved commit. Every change to a hosted service asks for its own typed
# phrase. Secrets are read hidden and go to Vercel on standard input: none is
# printed, put on a command line, traced or written to disk by this script.
# .env.launch (git-ignored) keeps only public values and the evidence of each
# stage.
#
# Built from the /wizard skill's template, whose library was reviewed for #75:
# the state file is written atomically and never through a link, and the run
# never reports success while anything is unfinished.

set -euo pipefail

# ── constants: the only targets this script ever touches ───────────────────
HOA_DOMAIN_VALUE="mercuriuscommunities.com"
STAGING_DOMAIN="staging.$HOA_DOMAIN_VALUE"                # D-296 (proposed)
STAGING_BRANCH="release"
TEAM_ID="team_zluDhTEetiYkyTDXePcbq3Tj"                   # Mercurius' projects
TEAM_SLUG="mercurius-projects"
PROJECT_ID="prj_dM7Ui47EBd4jzXwKvkHFDKw3AkAq"
PROJECT_NAME="mercurius-hoa"
SUPABASE_ORG="ttxymskhfjvjzqguhodc"                       # Mercurius HOA's own organisation
PRODUCTION_REF="bdxfvyrivtworcqqrqiq"; PRODUCTION_NAME="mercurius-hoa"
STAGING_REF="sgotjfitvwjkgffpyyre";    STAGING_NAME="mercurius-hoa-staging"
EMAIL_DOMAINS="mercuriusmarketplace.com,mercuriuscommunities.com,mercuriushoa.com"
SHARED_ADDRESSES=" help referrals staff sales "            # mailboxes, never logins (D-292)
REPO="Jcoley-Mercurius/mercurius-hoa"
FOUNDER_GITHUB="Jcoley-Mercurius"
VERCEL_VERSION="69.2.0"
TURNSTILE_TEST_SITE_KEY="1x00000000000000000000AA"        # Cloudflare's always-pass test keys
TURNSTILE_TEST_SECRET="1x0000000000000000000000000000000AA"
TOTAL_STAGES=17
STATE="${LAUNCH_STATE:-.env.launch}"
SUPABASE_BIN="./node_modules/.bin/supabase"

# ── options ────────────────────────────────────────────────────────────────
MODE="run"; START_STAGE=1; APPROVED_SHA=""
usage() { sed -n '3,24p' "$0" | sed 's/^# \{0,1\}//'; }
while (( $# )); do
  case "$1" in
    --preflight) MODE="preflight" ;;
    --dry-run) MODE="dry-run" ;;
    --stage) START_STAGE="${2:-}"; shift ;;
    --stage=*) START_STAGE="${1#--stage=}" ;;
    --approved-sha) APPROVED_SHA="${2:-}"; shift ;;
    --approved-sha=*) APPROVED_SHA="${1#--approved-sha=}" ;;
    -h|--help) usage; exit 0 ;;
    *) printf 'Unknown option %s (try --help)\n' "$1"; exit 2 ;;
  esac
  shift
done
if ! [[ "$START_STAGE" =~ ^[0-9]+$ ]] || (( START_STAGE < 1 || START_STAGE > TOTAL_STAGES )); then
  printf 'Give --stage a number from 1 to %s.\n' "$TOTAL_STAGES"; exit 2
fi

# Secrets must never reach a trace or a log.
[[ $- == *x* ]] && { printf 'Refusing to run with shell tracing (set -x) on.\n'; exit 2; }
umask 077

# ── output ────────────────────────────────────────────────────────────────
if [[ -t 1 ]] && command -v tput >/dev/null 2>&1 && [[ "$(tput colors 2>/dev/null || echo 0)" -ge 8 ]]; then
  BOLD=$(tput bold); DIM=$(tput dim); RESET=$(tput sgr0)
  BLUE=$(tput setaf 4); GREEN=$(tput setaf 2); YELLOW=$(tput setaf 3); RED=$(tput setaf 1)
else
  BOLD=""; DIM=""; RESET=""; BLUE=""; GREEN=""; YELLOW=""; RED=""
fi
_STAGE_INDEX=0
STOP_REASON=""
FAILED_CHECKS=0
say()  { printf '  %s\n' "$1"; }
step() { printf '  %s•%s %s\n' "$BLUE" "$RESET" "$1"; }
note() { printf '  %s%s%s\n' "$DIM" "$1" "$RESET"; }
warn() { printf '  %s⚠ %s%s\n' "$YELLOW" "$1" "$RESET"; }
ok()   { printf '  %s✓%s %s\n' "$GREEN" "$RESET" "$1"; }
bad()  { printf '  %s✗ %s%s\n' "$RED" "$1" "$RESET"; FAILED_CHECKS=$((FAILED_CHECKS + 1)); }
stage() {
  [[ -t 1 ]] && { tput clear 2>/dev/null || printf '\033[2J\033[H'; }
  _STAGE_INDEX=$((_STAGE_INDEX + 1))
  printf '\n%s%s▸ Stage %s/%s · %s%s\n' "$BOLD" "$BLUE" "$_STAGE_INDEX" "$TOTAL_STAGES" "$1" "$RESET"
}
dry() { [[ "$MODE" == dry-run ]]; }
real() { [[ "$MODE" == run ]]; }

# die "why": a check or a command failed. The EXIT trap says how to resume.
# It prints at once, as it may run inside a command substitution.
die() { STOP_REASON="$1"; printf '\n  %s✗ %s%s\n' "$RED" "$1" "$RESET" >&2; exit 1; }
# unfinished "why": a gate wasn't passed. Nothing is wrong; nothing more runs.
unfinished() { STOP_REASON="$1"; exit 3; }

# shellcheck disable=SC2329 # run by the EXIT trap
on_exit() {
  local status=$?
  rm -f "${HEADER_FILE:-}" 2>/dev/null || true
  (( status == 0 )) && return 0
  printf '\n  %s✗ Stopped in stage %s: %s%s\n' "$YELLOW" "$_STAGE_INDEX" "${STOP_REASON:-a command failed}" "$RESET"
  printf '  The launch is not complete. Nothing after that point ran.\n'
  if (( _STAGE_INDEX >= 1 )) && real; then
    printf '  Fix the cause, then resume with:\n'
    printf '    bash scripts/launch-wizard.sh --approved-sha %s --stage %s\n' "$APPROVED_SHA" "$_STAGE_INDEX"
  fi
  printf '  Recovery for each stage is in docs/launch/launch-runbook.md.\n'
}
trap on_exit EXIT

# ── prompts: from standard input, secrets hidden ──────────────────────────
pause() { printf '  %s%s%s ' "$DIM" "${1:-Press Enter to continue}" "$RESET"; read -r _ || true; }
yes_no() {
  local reply=""
  printf '  %s? %s [y/N]%s ' "$YELLOW" "$1" "$RESET"
  read -r reply || true
  [[ "$reply" =~ ^[Yy] ]]
}
# check_off "what": the human confirms it, or the stage stops unfinished.
check_off() {
  if dry; then note "(dry run) would ask you to confirm: $1"; return 0; fi
  yes_no "$1" || unfinished "not confirmed: $1"
}
# authorise "phrase" "what changes": the typed phrase, or the stage stops unfinished.
authorise() {
  local phrase="$1" what="$2" typed=""
  warn "This changes: $what"
  if dry; then note "(dry run) would ask you to type: $phrase"; return 0; fi
  printf '  %sType "%s" to go ahead, or Enter to stop here:%s ' "$BOLD" "$phrase" "$RESET"
  read -r typed || true
  [[ "$typed" == "$phrase" ]] || unfinished "not authorised: $what"
}
ask() {
  local var="$1" prompt="$2" pattern="${3:-.+}" value=""
  if dry; then printf -v "$var" '%s' "(dry run)"; note "(dry run) would ask: $prompt"; return 0; fi
  printf '  %s%s%s ' "$BOLD" "$prompt" "$RESET"
  read -r value || true
  [[ "$value" =~ ^$pattern$ ]] || die "\"$value\" isn't what was asked for ($prompt)"
  printf -v "$var" '%s' "$value"
}
ask_secret() {
  local var="$1" prompt="$2" value=""
  if dry; then printf -v "$var" '%s' ""; note "(dry run) would ask, hidden: $prompt"; return 0; fi
  printf '  %s%s%s ' "$BOLD" "$prompt" "$RESET"
  read -rs value || true
  printf '\n'
  [[ -n "$value" ]] || die "nothing was given for: $prompt"
  printf -v "$var" '%s' "$value"
}
open_page() {
  if dry || [[ "$MODE" == preflight ]]; then note "would open $1"; return 0; fi
  printf '  %s↗ opening%s %s\n' "$GREEN" "$RESET" "$1"
  { if   command -v wslview      >/dev/null 2>&1; then wslview "$1"
    elif command -v explorer.exe >/dev/null 2>&1; then explorer.exe "$1"
    elif command -v xdg-open     >/dev/null 2>&1; then xdg-open "$1"
    elif command -v open         >/dev/null 2>&1; then open "$1"
    else false; fi
  } >/dev/null 2>&1 || warn "couldn't open a browser: visit $1"
}

# ── state: public values and evidence only, written atomically ────────────
# Each line is KEY='value'. A value is checked against a narrow pattern, so the
# file never holds anything needing escapes, and never a secret.
state_guard() {
  local dir; dir=$(dirname "$STATE")
  [[ -L "$STATE" ]] && die "$STATE is a symbolic link: refusing to read or write it"
  [[ -L "$dir" ]] && die "$dir is a symbolic link: refusing to write state there"
  if [[ -e "$STATE" ]]; then
    [[ -f "$STATE" ]] || die "$STATE isn't a regular file"
    [[ -O "$STATE" ]] || die "$STATE isn't yours"
  fi
  return 0
}
state_get() {
  state_guard
  [[ -f "$STATE" ]] || return 0
  local line; line=$(grep -E "^$1=" "$STATE" | tail -n1 || true)
  line="${line#*=}"; line="${line#\'}"; printf '%s' "${line%\'}"
}
# state_rewrite KEYS_TO_DROP_REGEX [KEY VALUE]: drops matching keys, adds one.
state_rewrite() {
  local drop="$1" key="${2:-}" value="${3:-}" tmp
  dry && return 0
  [[ "$MODE" == preflight ]] && return 0
  state_guard
  [[ -z "$key" || "$value" =~ ^[A-Za-z0-9._:@|/+-]*$ ]] || die "refusing to store an unexpected value for $key"
  tmp=$(mktemp "$STATE.XXXXXX")
  { [[ -f "$STATE" ]] && grep -vE "^($drop)=" "$STATE"; } > "$tmp" || true
  [[ -n "$key" ]] && printf "%s='%s'\n" "$key" "$value" >> "$tmp"
  mv -f "$tmp" "$STATE"
}
state_set() { state_rewrite "$1" "$1" "$2"; }

# Stage evidence: LAUNCH_STAGE_N_DONE='<UTC time>|<approved commit>|<deployment or ->'.
done_key() { printf 'LAUNCH_STAGE_%s_DONE' "$1"; }
stage_done() {
  local mark sha deployment
  mark=$(state_get "$(done_key "$1")")
  [[ -n "$mark" ]] || return 1
  IFS='|' read -r _ sha deployment <<< "$mark"
  [[ "$sha" == "$APPROVED_SHA" ]] || return 1
  # Evidence about a deployment holds only while that deployment is production's.
  if [[ "$deployment" != "-" && "$deployment" != "$(state_get LAUNCH_PRODUCTION_DEPLOYMENT)" ]]; then return 1; fi
  return 0
}
# Clears stage N's evidence and every later stage's: they rest on it.
invalidate_from() {
  local n="$1" keys="" k
  for (( k = n; k <= TOTAL_STAGES; k++ )); do keys+="${keys:+|}$(done_key "$k")"; done
  state_rewrite "$keys"
}
mark_done() {
  local deployment="${1:--}"
  if dry; then note "(dry run) would record stage $_STAGE_INDEX as done"; return 0; fi
  state_set "$(done_key "$_STAGE_INDEX")" "$(date -u +%Y-%m-%dT%H:%M:%SZ)|$APPROVED_SHA|$deployment"
  ok "Stage $_STAGE_INDEX recorded done for $APPROVED_SHA"
}
# begin "Name": announces the next stage. Returns 1 when it needn't run.
begin() {
  local n k
  stage "$1"; n=$_STAGE_INDEX
  if dry; then (( n > 1 )) && note "(dry run) runs only when stages 1 to $((n - 1)) are done for the approved commit"; return 0; fi
  if (( n < START_STAGE )); then
    stage_done "$n" || die "stage $n isn't recorded done for this commit: resume from an earlier stage"
    note "Done before for this commit: passed over (--stage $START_STAGE)."
    return 1
  fi
  for (( k = 1; k < n; k++ )); do
    stage_done "$k" || die "stage $n needs stage $k done first, for commit $APPROVED_SHA"
  done
  if stage_done "$n"; then
    note "Done before for this commit."
    yes_no "Pass over it?" && return 1
  fi
  invalidate_from "$n"
  return 0
}

# ── outside tools: pinned, already installed, never logged in for you ─────
vercel_cli() { VERCEL_ORG_ID="$TEAM_ID" VERCEL_PROJECT_ID="$PROJECT_ID" vercel --scope "$TEAM_SLUG" "$@"; }
# vercel_get PATH [query…]: a read-only GET to the Vercel API.
vercel_get() {
  local path="$1"; shift
  local query=(-q "teamId=$TEAM_ID")
  for q in "$@"; do query+=(-q "$q"); done
  vercel_cli api "$path" "${query[@]}" --raw 2>/dev/null
}
# json 'expression over o': reads JSON on standard input.
json() {
  node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{let o;try{o=JSON.parse(s)}catch{process.exit(3)}
    const v=(new Function("o","return ("+process.argv[1]+")"))(o);
    process.stdout.write(v==null?"":typeof v==="object"?JSON.stringify(v):String(v))})' "$1"
}
supabase_cli() { "$SUPABASE_BIN" "$@"; }
supabase_token() {
  if [[ -n "${SUPABASE_ACCESS_TOKEN:-}" ]]; then printf '%s' "$SUPABASE_ACCESS_TOKEN"; return 0; fi
  [[ -f "$HOME/.supabase/access-token" ]] && { cat "$HOME/.supabase/access-token"; return 0; }
  return 1
}
# sb_api GET|READ PATH [SQL]: Supabase's Management API. GET reads; READ sends
# SQL to the read-only query endpoint. The token goes in a header file, never argv.
HEADER_FILE=""
sb_api() {
  local kind="$1" path="$2" token
  token=$(supabase_token) || die "the Supabase CLI isn't signed in: run supabase login yourself, then re-run"
  HEADER_FILE=$(mktemp)
  printf 'Authorization: Bearer %s\n' "$token" > "$HEADER_FILE"
  local out status=0
  if [[ "$kind" == READ ]]; then
    out=$(node -e 'process.stdout.write(JSON.stringify({query:process.argv[1]}))' "$3" \
      | curl -sS --fail --max-time 30 -H @"$HEADER_FILE" -H 'Content-Type: application/json' \
          --data-binary @- "https://api.supabase.com/v1/projects/$path/database/query/read-only") || status=$?
  else
    out=$(curl -sS --fail --max-time 30 -H @"$HEADER_FILE" "https://api.supabase.com/v1/$path") || status=$?
  fi
  rm -f "$HEADER_FILE"; HEADER_FILE=""
  (( status == 0 )) || return 1
  printf '%s' "$out"
}

# ── verifications (all read-only) ─────────────────────────────────────────
check_tools() {
  local tool
  for tool in vercel node npm curl git gh openssl; do
    command -v "$tool" >/dev/null 2>&1 || die "$tool isn't installed. Install it yourself; this script installs nothing"
  done
  vercel --version 2>&1 | grep -Eq "(^| )${VERCEL_VERSION//./\\.}\$" \
    || die "Vercel CLI must be exactly $VERCEL_VERSION (npm i -g vercel@$VERCEL_VERSION); found: $(vercel --version 2>&1 | tail -n1)"
  ok "Vercel CLI $VERCEL_VERSION"
  [[ -x "$SUPABASE_BIN" ]] || die "no $SUPABASE_BIN: run npm ci in this checkout first"
  local locked installed
  locked=$(json 'o.packages["node_modules/supabase"].version' < package-lock.json) || die "can't read package-lock.json"
  installed=$("$SUPABASE_BIN" --version 2>/dev/null | tail -n1)
  [[ "$installed" == "$locked" ]] || die "Supabase CLI is $installed, but package-lock.json pins $locked: run npm ci"
  ok "Supabase CLI $locked, from package-lock.json"
  vercel_cli whoami >/dev/null 2>&1 || die "the Vercel CLI isn't signed in: run vercel login yourself, then re-run"
  ok "Vercel signed in as $(vercel_cli whoami 2>/dev/null | tail -n1)"
  gh auth status >/dev/null 2>&1 || die "gh isn't signed in: run gh auth login yourself, then re-run"
  ok "gh signed in"
}

check_checkout() {
  local head; head=$(git rev-parse HEAD)
  [[ -f package.json && -f scripts/add-staff-member.ts ]] || die "run this from the mercurius-hoa repository root"
  if [[ "$STATE" != /* ]]; then git check-ignore -q "$STATE" || die "$STATE isn't git-ignored"; fi
  state_guard
  if [[ -n "$(git status --porcelain)" ]]; then
    if real; then die "the checkout has changes: run from a clean checkout of the approved commit"; fi
    bad "the checkout has uncommitted changes"
  else
    ok "clean checkout at $head"
  fi
  if real; then
    [[ "$APPROVED_SHA" =~ ^[0-9a-f]{40}$ ]] || die "give --approved-sha with the full 40-character commit the founder approved"
    [[ "$head" == "$APPROVED_SHA" ]] || die "HEAD is $head, not the approved $APPROVED_SHA"
    ok "HEAD is the approved commit"
  else
    APPROVED_SHA="${APPROVED_SHA:-$head}"
  fi
}

check_project() {
  local project id name account
  project=$(vercel_get "/v9/projects/$PROJECT_ID") || die "can't read the Vercel project $PROJECT_ID"
  id=$(json 'o.id' <<< "$project"); name=$(json 'o.name' <<< "$project"); account=$(json 'o.accountId' <<< "$project")
  [[ "$id" == "$PROJECT_ID" && "$name" == "$PROJECT_NAME" && "$account" == "$TEAM_ID" ]] \
    || die "the Vercel project is $name ($id) in $account, not $PROJECT_NAME ($PROJECT_ID) in $TEAM_ID"
  ok "Vercel project $PROJECT_NAME ($PROJECT_ID) in $TEAM_SLUG"
}

# The Vercel Authentication setting, read back from Vercel: never taken on trust.
protection() {
  local project; project=$(vercel_get "/v9/projects/$PROJECT_ID") || die "can't read Deployment Protection"
  json 'o.ssoProtection ? o.ssoProtection.deploymentType : "none"' <<< "$project"
}
require_all_deployments() {
  dry && { note "(dry run) would require Vercel Authentication: all (All Deployments)"; return 0; }
  local now; now=$(protection)
  [[ "$now" == "all" ]] || die "Vercel Authentication is \"$now\", not \"all\" (All Deployments): nothing is exposed until it is"
  ok "Vercel Authentication covers All Deployments"
}

check_supabase_project() {
  local ref="$1" name="$2" project
  project=$(sb_api GET "projects/$ref") || die "can't read Supabase project $ref"
  [[ "$(json 'o.organization_id' <<< "$project")" == "$SUPABASE_ORG" && "$(json 'o.name' <<< "$project")" == "$name" ]] \
    || die "Supabase project $ref isn't $name in the Mercurius HOA organisation"
  ok "Supabase $name ($ref) in the Mercurius HOA organisation"
}

local_migrations() { for f in supabase/migrations/*.sql; do basename "$f" | cut -d_ -f1; done | sort; }
remote_migrations() { sb_api GET "projects/$1/database/migrations" | json 'o.map(m => m.version).sort().join("\n")'; }
# migration_inventory REF [exact]: prints what's behind; dies on any version
# only the database has, and with "exact" on any version not yet applied.
migration_inventory() {
  local ref="$1" mode="${2:-}" remote missing extra
  remote=$(remote_migrations "$ref") || die "can't read $ref's applied migrations"
  missing=$(comm -23 <(local_migrations) <(printf '%s\n' "$remote" | sort))
  extra=$(comm -13 <(local_migrations) <(printf '%s\n' "$remote" | sort))
  [[ -z "$extra" ]] || die "$ref has migrations this commit doesn't: $(printf '%s' "$extra" | paste -sd' ' -)"
  if [[ -z "$missing" ]]; then ok "$ref has every migration in this commit"; return 0; fi
  [[ "$mode" == exact ]] && die "$ref is still missing: $(printf '%s' "$missing" | paste -sd' ' -)"
  note "$ref is behind by $(printf '%s\n' "$missing" | wc -l | tr -d ' '): $(printf '%s' "$missing" | paste -sd' ' -)"
}

# env_lines: "KEY<TAB>targets<TAB>branch" for every variable on the project.
env_lines() {
  vercel_get "/v10/projects/$PROJECT_ID/env" | json \
    'o.envs.map(e => [e.key, (e.target||[]).join(","), e.gitBranch||"*"].join("\t")).join("\n")'
}
# Preview may never send e-mail (D-293): no Resend key on any preview branch.
preview_mail_problems() {
  local lines; lines=$(env_lines) || die "can't read the project's variables"
  awk -F'\t' '$1 == "RESEND_API_KEY" && $2 ~ /preview/ { print "RESEND_API_KEY on preview, branch " $3 }
              $1 == "VERCEL_API_TOKEN" { print "VERCEL_API_TOKEN is set (D-290)" }
              ($1 == "HOA_FAKE_HUMAN_CHECK" || $1 == "HOA_FAKE_DOMAIN_HOSTING" || $1 == "HOA_ALLOW_UNSENT_EMAIL") && $2 ~ /production/ { print $1 " is set on production" }' <<< "$lines"
}

# url_for_ref REF URL: the connection string is for that Supabase project.
url_for_ref() { [[ "$2" == *"postgres.$1:"* || "$2" == *"postgres.$1@"* || "$2" == *"@db.$1.supabase.co"* ]]; }

# Public reachability, without following redirects.
status_of() { curl -s -o /dev/null -w '%{http_code}' --max-time 20 "$1" || printf '000'; }
location_of() { curl -s -o /dev/null -w '%{redirect_url}' --max-time 20 "$1" || true; }
robots_of() {
  curl -s -D - -o /dev/null --max-time 20 "$1" | tr -d '\r' | awk -F': ' 'tolower($1) == "x-robots-tag" { print $2; exit }' || true
}
# require_protected HOST…: each answers only Vercel's sign-in, never the app.
require_protected() {
  local host code
  for host in "$@"; do
    if dry; then note "(dry run) would require https://$host/ to answer only Vercel's sign-in"; continue; fi
    code=$(status_of "https://$host/")
    case "$code" in
      401|403) ok "https://$host/ → $code (signed-in team members only)" ;;
      302|303|307|308)
        [[ "$(location_of "https://$host/")" == https://vercel.com/* ]] || die "https://$host/ redirects somewhere other than Vercel's sign-in"
        ok "https://$host/ → Vercel sign-in" ;;
      *) die "https://$host/ answered $code to an unauthenticated request: it isn't protected" ;;
    esac
  done
}

# The newest deployment for a target (and branch): "uid sha state createdAt url".
latest_deployment() {
  local target="$1" branch="${2:-}"
  vercel_get /v6/deployments "projectId=$PROJECT_ID" "target=$target" "limit=20" | json \
    "(o.deployments||[]).filter(d => !'$branch' || (d.meta||{}).githubCommitRef === '$branch')
       .map(d => [d.uid, (d.meta||{}).githubCommitSha||'-', d.readyState||d.state, d.createdAt||d.created, d.url].join(' '))[0] || ''"
}
# require_deployment TARGET [BRANCH]: the newest one is the approved commit,
# ready, and built after the last variable change. Echoes its id.
require_deployment() {
  local uid sha state created changed
  read -r uid sha state created _ <<< "$(latest_deployment "$@")"
  [[ -n "${uid:-}" ]] || die "no $1 deployment found${2:+ for branch $2}"
  [[ "$sha" == "$APPROVED_SHA" ]] || die "the newest $1 deployment ($uid) is commit $sha, not the approved $APPROVED_SHA"
  [[ "$state" == READY ]] || die "deployment $uid is $state, not READY"
  changed=$(state_get LAUNCH_ENV_CHANGED_AT); changed="${changed:-0}"
  (( created / 1000 > changed )) || die "deployment $uid was built before the last variable change: redeploy it"
  printf '%s' "$uid"
}

# ── changes to Vercel's variables: every failure stops the stage ─────────
env_changed() { state_set LAUNCH_ENV_CHANGED_AT "$(date -u +%s)"; }
# vercel_env NAME production|preview VALUE sensitive|plain
vercel_env() {
  local name="$1" target="$2" value="$3" kind="$4" flag="--no-sensitive"
  [[ "$target" == production || "$target" == preview ]] || die "bad target $target"
  [[ "$kind" == sensitive ]] && flag="--sensitive"
  if dry; then note "(dry run) would set $name → $target ($kind)"; return 0; fi
  [[ -n "$value" ]] || die "no value for $name ($target)"
  printf '%s' "$value" | vercel_cli env add "$name" "$target" "$flag" --force --yes >/dev/null 2>&1 \
    || die "Vercel refused to set $name ($target)"
  env_changed
  ok "set $name → $target ($kind)"
}
# vercel_env_remove NAME preview|production [BRANCH]
vercel_env_remove() {
  local name="$1" target="$2" branch="${3:-}"
  if dry; then note "(dry run) would remove $name from $target${branch:+ (branch $branch)}"; return 0; fi
  vercel_cli env rm "$name" "$target" ${branch:+"$branch"} --yes >/dev/null 2>&1 \
    || die "Vercel refused to remove $name from $target${branch:+ (branch $branch)}"
  env_changed
  ok "removed $name from $target${branch:+ (branch $branch)}"
}

# Linked Supabase operations: the link is checked before anything runs.
with_database() {
  local ref="$1"; shift
  local password=""
  ask_secret password "Database password for $ref (hidden, used for this command only):"
  dry && { note "(dry run) would run: supabase $* against $ref"; return 0; }
  SUPABASE_DB_PASSWORD="$password" supabase_cli link --project-ref "$ref" >/dev/null 2>&1 || die "can't link the Supabase CLI to $ref"
  [[ "$(cat supabase/.temp/project-ref 2>/dev/null)" == "$ref" ]] || die "the Supabase CLI isn't linked to $ref"
  local status=0
  SUPABASE_DB_PASSWORD="$password" supabase_cli "$@" || status=$?
  rm -rf supabase/.temp
  (( status == 0 )) || die "supabase $1 $2 failed against $ref"
}

is_shared_address() {
  local local_part; local_part=$(printf '%s' "${1%%@*}" | tr '[:upper:]' '[:lower:]')
  [[ "$SHARED_ADDRESSES" == *" $local_part "* ]]
}

run_wizard() {

printf '\n%s%s  Mercurius HOA launch on %s (#75) · %s%s\n' "$BOLD" "$BLUE" "$HOA_DOMAIN_VALUE" "$MODE" "$RESET"
dry && note "A dry run walks every stage and changes nothing: no variable, file, database or page."

# ── 1 · preflight (read-only) ──────────────────────────────────────────────
stage "Preflight: read-only checks"
say "Nothing in this stage changes anything, here or anywhere."
check_tools
check_checkout
check_project
now_protection=$(protection)
note "Vercel Authentication today: $now_protection (\"all\" is All Deployments)"
problems=$(preview_mail_problems)
if [[ -z "$problems" ]]; then ok "no Resend key on any preview branch; no token, no test switches on production"; fi
while IFS= read -r p; do
  [[ -n "$p" ]] || continue
  # A preview's Resend key is what stage 4 removes, and previews are protected meanwhile.
  if [[ "$p" == RESEND_API_KEY* ]]; then warn "$p: stage 4 removes it"; else bad "$p"; fi
done <<< "$problems"
check_supabase_project "$PRODUCTION_REF" "$PRODUCTION_NAME"
check_supabase_project "$STAGING_REF" "$STAGING_NAME"
say "Migrations: $(local_migrations | wc -l | tr -d ' ') in this commit."
migration_inventory "$STAGING_REF"
migration_inventory "$PRODUCTION_REF"
demo=$(sb_api READ "$PRODUCTION_REF" "select demo from public.association where subdomain = 'heronreach-demo'" | json 'o.length === 1 && o[0].demo === true') \
  || die "can't read production's Associations"
if [[ "$demo" == true ]]; then ok "Heron Reach is in production, marked demo"; else bad "Heron Reach isn't in production as a demo: see runbook § Demo"; fi
staff=$(sb_api READ "$PRODUCTION_REF" "select count(*)::int as n from staff.\"user\" where not sign_in_disabled" | json 'o[0].n') \
  || die "can't count production's staff logins"
note "Real staff logins in production: $staff (stage 14 makes the first only while this is 0)"
note "NS for $HOA_DOMAIN_VALUE: $(curl -s --max-time 15 -H 'accept: application/dns-json' "https://cloudflare-dns.com/dns-query?name=$HOA_DOMAIN_VALUE&type=NS" | json '(o.Answer||[]).map(a => a.data).join(" ")' || true)"
if [[ "$MODE" == preflight ]]; then
  if (( FAILED_CHECKS )); then STOP_REASON="$FAILED_CHECKS check(s) failed"; exit 1; fi
  printf '\n  %s✓ Preflight passed. Nothing was changed.%s\n' "$GREEN" "$RESET"
  return 0
fi
if real; then
  (( FAILED_CHECKS == 0 )) || die "$FAILED_CHECKS preflight check(s) failed"
  # Evidence from another commit proves nothing about this one.
  stale=$(grep -E '^LAUNCH_STAGE_[0-9]+_DONE=' "$STATE" 2>/dev/null | grep -v "|$APPROVED_SHA|" | cut -d= -f1 | paste -sd'|' - || true)
  if [[ -n "$stale" ]]; then warn "Clearing evidence recorded for another commit: ${stale//|/, }"; state_rewrite "$stale"; fi
  state_set LAUNCH_APPROVED_SHA "$APPROVED_SHA"
  mark_done
fi
pause

# ── 2 · exposure gate (D-294) ──────────────────────────────────────────────
if begin "Exposure gate: every deployment answers only to signed-in team members"; then
  say "Vercel Authentication → All Deployments covers production domains too. It costs nothing."
  open_page "https://vercel.com/$TEAM_SLUG/$PROJECT_NAME/settings/deployment-protection"
  authorise "protect all deployments" "$PROJECT_NAME's Deployment Protection only"
  step "Vercel Authentication → on → All Deployments → Save. Leave Password Protection off (paid)."
  pause "Saved? Press Enter and it's read back from Vercel."
  require_all_deployments
  mark_done
fi

# ── 3 · backups (runbook § Recovery) ───────────────────────────────────────
if begin "Backups: both databases, before any migration"; then
  say "A schema and a data dump of each database, read-only, to a folder outside this repository."
  say "The Free plan has no automatic backups. Storage files aren't in a dump: see the runbook."
  ask BACKUP_DIR "Folder for the dumps (absolute, outside this repository, e.g. an encrypted volume):" '/[A-Za-z0-9._/+-]+'
  if real; then
    [[ -d "$BACKUP_DIR" && ! -L "$BACKUP_DIR" ]] || die "$BACKUP_DIR isn't an existing folder"
    [[ "$(cd "$BACKUP_DIR" && pwd -P)/" != "$(pwd -P)/"* ]] || die "the dumps must not go inside this repository"
  fi
  for pair in "staging:$STAGING_REF" "production:$PRODUCTION_REF"; do
    which="${pair%%:*}"; ref="${pair#*:}"; stamp=$(date -u +%Y%m%dT%H%M%SZ)
    with_database "$ref" db dump --linked -f "$BACKUP_DIR/$which-$stamp-schema.sql"
    with_database "$ref" db dump --linked --data-only -f "$BACKUP_DIR/$which-$stamp-data.sql"
    if real; then
      for f in "$BACKUP_DIR/$which-$stamp-schema.sql" "$BACKUP_DIR/$which-$stamp-data.sql"; do
        [[ -s "$f" ]] || die "$f is empty"
        ok "$(basename "$f") sha256 $(openssl dgst -sha256 -r "$f" | cut -c1-16)…"
      done
    fi
  done
  check_off "Both dumps are copied somewhere encrypted, away from this machine"
  mark_done
fi

# ── 4 · Preview and staging settings (D-293, D-296) ────────────────────────
if begin "Preview: staging addresses, staging database, no real e-mail"; then
  say "Previews serve the staging database at app.$STAGING_DOMAIN and friends, only on the"
  say "$STAGING_BRANCH branch, behind Vercel Authentication. They never send e-mail (D-293)."
  say "Needs D-296 approved first."
  require_all_deployments
  authorise "configure preview" "Preview variables and Preview domains of $PROJECT_NAME"
  # E-mail: remove every Resend key on any preview branch, then prove none is left.
  while IFS=$'\t' read -r key targets branch; do
    [[ "$key" == RESEND_API_KEY && "$targets" == *preview* ]] || continue
    if [[ "$branch" == "*" ]]; then vercel_env_remove RESEND_API_KEY preview; else vercel_env_remove RESEND_API_KEY preview "$branch"; fi
  done <<< "$(env_lines)"
  vercel_env HOA_ALLOW_UNSENT_EMAIL preview "1" plain
  if real && [[ -n "$(preview_mail_problems | grep RESEND || true)" ]]; then die "a preview Resend key is still set"; fi
  vercel_env HOA_DOMAIN preview "$STAGING_DOMAIN" plain
  vercel_env MERCURIUS_EMAIL_DOMAINS preview "$EMAIL_DOMAINS" plain
  vercel_env MERCURIUS_HELP_EMAIL preview "help@$HOA_DOMAIN_VALUE" plain
  vercel_env MERCURIUS_STAFF_EMAIL preview "referrals@$HOA_DOMAIN_VALUE" plain
  vercel_env EMAIL_FROM preview "Mercurius HOA preview <no-reply@mail.$HOA_DOMAIN_VALUE>" plain
  # Turnstile's test keys always pass, on any hostname: previews are behind Vercel Authentication.
  vercel_env TURNSTILE_SITE_KEY preview "$TURNSTILE_TEST_SITE_KEY" plain
  vercel_env TURNSTILE_SECRET_KEY preview "$TURNSTILE_TEST_SECRET" plain
  authorise "replace preview secrets" "PEOPLE_AUTH_SECRET and STAFF_AUTH_SECRET for Preview"
  vercel_env PEOPLE_AUTH_SECRET preview "$(dry || openssl rand -base64 32)" sensitive
  vercel_env STAFF_AUTH_SECRET preview "$(dry || openssl rand -base64 32)" sensitive
  authorise "new staging storage key" "a new named Supabase secret key for staging, as Preview's SUPABASE_SERVICE_ROLE_KEY"
  open_page "https://supabase.com/dashboard/project/$STAGING_REF/settings/api-keys"
  step "Secret keys → New secret key → name hoa_storage_staging → copy it."
  ask_secret NEW_KEY "Paste it (hidden):"
  if real; then [[ "$NEW_KEY" == sb_secret_* ]] || die "that isn't a secret key (sb_secret_…)"; fi
  vercel_env SUPABASE_SERVICE_ROLE_KEY preview "$NEW_KEY" sensitive; unset NEW_KEY
  vercel_env SUPABASE_URL preview "https://$STAGING_REF.supabase.co" plain
  open_page "https://supabase.com/dashboard/project/$STAGING_REF?showConnect=true"
  step "Connect → Transaction pooler → copy the URI with staging's current password."
  ask_secret STAGING_URL "Staging DATABASE_URL (hidden):"
  if real; then url_for_ref "$STAGING_REF" "$STAGING_URL" || die "that DATABASE_URL isn't for staging ($STAGING_REF)"; fi
  vercel_env DATABASE_URL preview "$STAGING_URL" sensitive; unset STAGING_URL
  open_page "https://vercel.com/$TEAM_SLUG/$PROJECT_NAME/settings/domains"
  for host in "app.$STAGING_DOMAIN" "staff.$STAGING_DOMAIN" "heronreach-demo.$STAGING_DOMAIN"; do
    step "Add Domain → $host → Preview → Git branch $STAGING_BRANCH. Save."
  done
  pause "All three show Valid Configuration? Press Enter and they're read back from Vercel."
  if real; then
    domains=$(vercel_get "/v9/projects/$PROJECT_ID/domains" | json 'o.domains.map(d => d.name + " " + (d.gitBranch||"-")).join("\n")') || die "can't read the domains"
    for host in "app.$STAGING_DOMAIN" "staff.$STAGING_DOMAIN" "heronreach-demo.$STAGING_DOMAIN"; do
      grep -qx "$host $STAGING_BRANCH" <<< "$domains" || die "$host isn't on branch $STAGING_BRANCH"
    done
    ok "staging addresses serve only branch $STAGING_BRANCH"
  fi
  require_all_deployments
  mark_done
fi

# ── 5 · migrate staging ────────────────────────────────────────────────────
if begin "Migrate staging to this commit's schema"; then
  check_supabase_project "$STAGING_REF" "$STAGING_NAME"
  migration_inventory "$STAGING_REF"
  say "First the plan, changing nothing:"
  with_database "$STAGING_REF" db push --linked --dry-run
  authorise "migrate staging" "the staging database schema (supabase db push)"
  with_database "$STAGING_REF" db push --linked
  dry || migration_inventory "$STAGING_REF" exact
  mark_done
fi

# ── 6 · staging acceptance on this commit ──────────────────────────────────
if begin "Staging acceptance: this commit, staging database, protected"; then
  say "Deploy exactly the approved commit to the $STAGING_BRANCH branch:"
  step "git push origin $APPROVED_SHA:refs/heads/$STAGING_BRANCH"
  authorise "deploy staging" "the $STAGING_BRANCH branch and its Preview deployment"
  pause "Its Preview deployment is Ready? Press Enter."
  require_all_deployments
  deployment="-"
  dry || deployment=$(require_deployment preview "$STAGING_BRANCH")
  require_protected "app.$STAGING_DOMAIN" "staff.$STAGING_DOMAIN" "heronreach-demo.$STAGING_DOMAIN"
  say "Signed in to Vercel, on deployment $deployment, check each (runbook § Staging acceptance):"
  check_off "app.$STAGING_DOMAIN and staff.$STAGING_DOMAIN show their sign-in pages"
  check_off "heronreach-demo.$STAGING_DOMAIN is marked \"Demonstration: not a real association\" and noindex"
  check_off "As a demo Manager, a file uploads, keeps and downloads (Storage with the new secret key)"
  check_off "An invitation is kept as a copy, not sent: the deployment log shows [e-mail]"
  check_off "The Staff Console signs in with an authenticator code"
  if real; then state_set LAUNCH_STAGING_DEPLOYMENT "$deployment"; fi
  mark_done
fi

# ── 7 · migrate production ─────────────────────────────────────────────────
if begin "Migrate production to this commit's schema"; then
  say "Offered only now: staging ran this commit on this schema (stage 6)."
  check_supabase_project "$PRODUCTION_REF" "$PRODUCTION_NAME"
  migration_inventory "$PRODUCTION_REF"
  with_database "$PRODUCTION_REF" db push --linked --dry-run
  authorise "migrate production" "the production database schema (supabase db push)"
  with_database "$PRODUCTION_REF" db push --linked
  dry || migration_inventory "$PRODUCTION_REF" exact
  mark_done
fi

# ── 8 · production domains (D-291) ─────────────────────────────────────────
if begin "Domains: app., staff. and every Association subdomain"; then
  say "Three names on $PROJECT_NAME only. The apex, www and mercuriushoa.com stay unattached."
  require_all_deployments
  authorise "attach domains" "$PROJECT_NAME's production domains, HOA_DOMAIN and MERCURIUS_EMAIL_DOMAINS"
  open_page "https://vercel.com/$TEAM_SLUG/$PROJECT_NAME/settings/domains"
  for host in "app.$HOA_DOMAIN_VALUE" "staff.$HOA_DOMAIN_VALUE" "*.$HOA_DOMAIN_VALUE"; do
    step "Add Domain → $host → Production, no redirect. Save."
  done
  pause "All three valid? Press Enter and they're read back from Vercel."
  if real; then
    domains=$(vercel_get "/v9/projects/$PROJECT_ID/domains" | json 'o.domains.map(d => d.name + " " + (d.gitBranch||"-")).join("\n")') || die "can't read the domains"
    for host in "app.$HOA_DOMAIN_VALUE" "staff.$HOA_DOMAIN_VALUE" "*.$HOA_DOMAIN_VALUE"; do
      grep -qx "$host -" <<< "$domains" || die "$host isn't a production domain of $PROJECT_NAME"
    done
    for host in "$HOA_DOMAIN_VALUE" "www.$HOA_DOMAIN_VALUE" "mercuriushoa.com" "www.mercuriushoa.com"; do
      grep -q "^$host " <<< "$domains" && die "$host is attached: it is reserved (D-291)"
    done
    ok "app., staff. and *. attached; the apex, www and mercuriushoa.com aren't"
  fi
  vercel_env HOA_DOMAIN production "$HOA_DOMAIN_VALUE" plain
  vercel_env MERCURIUS_EMAIL_DOMAINS production "$EMAIL_DOMAINS" plain
  require_all_deployments
  require_protected "app.$HOA_DOMAIN_VALUE" "staff.$HOA_DOMAIN_VALUE" "heronreach-demo.$HOA_DOMAIN_VALUE"
  mark_done
fi

# ── 9 · Google Workspace (D-293) ───────────────────────────────────────────
if begin "Google Workspace: corporate addresses at $HOA_DOMAIN_VALUE"; then
  say "The existing subscription, no new licences: a secondary domain, then free Groups."
  authorise "set up workspace mail" "Google Admin, and DNS records at the $HOA_DOMAIN_VALUE apex"
  open_page "https://admin.google.com/ac/domains/manage"
  step "Add a domain → $HOA_DOMAIN_VALUE → Secondary domain → verify with the TXT record Google shows."
  open_page "https://vercel.com/$TEAM_SLUG/~/domains/$HOA_DOMAIN_VALUE"
  step "Vercel DNS, at the apex: Google's TXT, Google's MX record(s), TXT v=spf1 include:_spf.google.com ~all"
  step "Gmail → Authenticate email → generate DKIM → TXT google._domainkey → Start authentication."
  step "TXT _dmarc → v=DMARC1; p=none; rua=mailto:help@$HOA_DOMAIN_VALUE"
  step "Your user → alternate address jcoley@$HOA_DOMAIN_VALUE. Groups help@, referrals@, staff@, sales@."
  step "help@ and referrals@: who can post → anyone on the web. Send each a test from outside."
  check_off "Domain verified, Gmail active, DKIM started, all four Groups receive outside mail"
  vercel_env MERCURIUS_HELP_EMAIL production "help@$HOA_DOMAIN_VALUE" plain
  vercel_env MERCURIUS_STAFF_EMAIL production "referrals@$HOA_DOMAIN_VALUE" plain
  mark_done
fi

# ── 10 · Resend (D-293) ────────────────────────────────────────────────────
if begin "Resend: production sends from mail.$HOA_DOMAIN_VALUE"; then
  say "Its own free account, separate from the Marketplace's (D-118). Production only."
  authorise "set up resend" "a new Resend account, DNS under mail.$HOA_DOMAIN_VALUE, production e-mail settings"
  open_page "https://resend.com/signup"
  step "Sign up as help@$HOA_DOMAIN_VALUE with two-factor sign-in. Domains → Add → mail.$HOA_DOMAIN_VALUE."
  step "Copy each record into Vercel DNS (names relative to $HOA_DOMAIN_VALUE, e.g. send.mail). Wait for Verified."
  check_off "mail.$HOA_DOMAIN_VALUE shows Verified in Resend"
  step "API Keys → Create → \"mercurius-hoa production\" → Sending access → domain mail.$HOA_DOMAIN_VALUE."
  ask_secret RESEND_KEY "Paste it (hidden):"
  if real; then [[ "$RESEND_KEY" == re_* ]] || die "that isn't a Resend key"; fi
  vercel_env RESEND_API_KEY production "$RESEND_KEY" sensitive; unset RESEND_KEY
  vercel_env EMAIL_FROM production "Mercurius HOA <no-reply@mail.$HOA_DOMAIN_VALUE>" plain
  if real && [[ -n "$(preview_mail_problems | grep RESEND || true)" ]]; then die "a preview Resend key appeared: remove it"; fi
  mark_done
fi

# ── 11 · Turnstile (D-165, #197) ───────────────────────────────────────────
if begin "Cloudflare Turnstile: production's Access Request check"; then
  say "Its own free Cloudflare account (D-118). Previews keep Cloudflare's test keys (stage 4)."
  authorise "set up turnstile" "a new Cloudflare account and one production Turnstile widget"
  open_page "https://dash.cloudflare.com/?to=/:account/turnstile"
  step "Add widget → \"mercurius-hoa production\" → hostname $HOA_DOMAIN_VALUE → Managed → Create."
  note "One hostname covers every subdomain. Own domains are added by hand: #197."
  ask SITE_KEY "Site key (public):" '0x[A-Za-z0-9_-]+'
  ask_secret TURNSTILE_SECRET "Secret key (hidden):"
  vercel_env TURNSTILE_SITE_KEY production "$SITE_KEY" plain
  vercel_env TURNSTILE_SECRET_KEY production "$TURNSTILE_SECRET" sensitive; unset TURNSTILE_SECRET
  mark_done
fi

# ── 12 · production credentials (runbook § Credentials) ────────────────────
if begin "Production credentials: replace every setup value"; then
  say "Before any real login: the auth secrets also encrypt authenticator secrets."
  say "Each operation has its own phrase. Nothing is revoked here: that is stage 16."
  authorise "replace production app secrets" "PEOPLE_AUTH_SECRET, STAFF_AUTH_SECRET, CRON_SECRET on production"
  vercel_env PEOPLE_AUTH_SECRET production "$(dry || openssl rand -base64 32)" sensitive
  vercel_env STAFF_AUTH_SECRET production "$(dry || openssl rand -base64 32)" sensitive
  vercel_env CRON_SECRET production "$(dry || openssl rand -base64 32)" sensitive
  authorise "new production storage key" "a new named Supabase secret key for production, as SUPABASE_SERVICE_ROLE_KEY"
  open_page "https://supabase.com/dashboard/project/$PRODUCTION_REF/settings/api-keys"
  step "Secret keys → New secret key → name hoa_storage_production → copy it."
  ask_secret NEW_KEY "Paste it (hidden):"
  if real; then [[ "$NEW_KEY" == sb_secret_* ]] || die "that isn't a secret key (sb_secret_…)"; fi
  vercel_env SUPABASE_SERVICE_ROLE_KEY production "$NEW_KEY" sensitive; unset NEW_KEY
  authorise "reset production database password" "the production postgres password, then production's DATABASE_URL"
  open_page "https://supabase.com/dashboard/project/$PRODUCTION_REF/database/settings"
  step "Reset database password → Generate → copy → Reset."
  step "Connect → Transaction pooler → copy the URI, with the new password percent-encoded."
  ask_secret PRODUCTION_URL "Production DATABASE_URL (hidden):"
  if real; then url_for_ref "$PRODUCTION_REF" "$PRODUCTION_URL" || die "that DATABASE_URL isn't for production ($PRODUCTION_REF)"; fi
  vercel_env DATABASE_URL production "$PRODUCTION_URL" sensitive; unset PRODUCTION_URL
  mark_done
fi

# ── 13 · production deployment of this commit ──────────────────────────────
if begin "Production deployment: this commit, with these variables"; then
  say "Variables reach only deployments built after they were set."
  authorise "redeploy production" "a new production deployment of the approved commit"
  open_page "https://vercel.com/$TEAM_SLUG/$PROJECT_NAME/deployments"
  step "The Production deployment of $APPROVED_SHA → ⋯ → Redeploy (build cache unticked). Wait for Ready."
  note "If main has moved past the approved commit, stop: the founder approves the new one first."
  pause "Ready? Press Enter and it's read back from Vercel."
  require_all_deployments
  deployment="-"
  dry || deployment=$(require_deployment production)
  if real; then state_set LAUNCH_PRODUCTION_DEPLOYMENT "$deployment"; fi
  require_protected "app.$HOA_DOMAIN_VALUE" "staff.$HOA_DOMAIN_VALUE" "heronreach-demo.$HOA_DOMAIN_VALUE" \
                    "no-such-association.$HOA_DOMAIN_VALUE"
  mark_done "$deployment"
fi

# ── 14 · first staff login, then the presenter (D-247, D-150, D-292) ────────
if begin "First staff login, then the presenter"; then
  say "npm run staff:add makes the first staff login only, and refuses once one exists."
  require_all_deployments
  ask STAFF_NAME "Your name:" "[A-Za-z][A-Za-z .'-]*"
  ask STAFF_EMAIL "Your own staff address (not help@, referrals@, staff@ or sales@):" '[^@[:space:]]+@[^@[:space:]]+'
  if is_shared_address "$STAFF_EMAIL"; then die "$STAFF_EMAIL is a shared mailbox, never a login (D-292)"; fi
  if real; then
    n=$(sb_api READ "$PRODUCTION_REF" "select count(*)::int as n from staff.\"user\" where not sign_in_disabled" | json 'o[0].n') || die "can't count staff logins"
    [[ "$n" == 0 ]] || die "production already has $n staff login(s): invite from the Staff Console instead"
  fi
  authorise "add first staff login" "one staff login in the production database"
  ask_secret STAFF_PASSWORD "A password for it, 12+ characters (hidden):"
  ask_secret PRODUCTION_URL "Production DATABASE_URL (hidden, used once):"
  if dry; then
    note "(dry run) would run npm run staff:add against production, with MERCURIUS_EMAIL_DOMAINS=$EMAIL_DOMAINS"
  else
    url_for_ref "$PRODUCTION_REF" "$PRODUCTION_URL" || die "that DATABASE_URL isn't for production ($PRODUCTION_REF)"
    DATABASE_URL="$PRODUCTION_URL" MERCURIUS_EMAIL_DOMAINS="$EMAIL_DOMAINS" STAFF_NAME="$STAFF_NAME" \
      STAFF_EMAIL="$STAFF_EMAIL" STAFF_PASSWORD="$STAFF_PASSWORD" npm run -s staff:add \
      || die "npm run staff:add refused or failed: its message is above"
    ok "made the staff login for $STAFF_EMAIL"
  fi
  unset STAFF_PASSWORD PRODUCTION_URL
  open_page "https://staff.$HOA_DOMAIN_VALUE/"
  check_off "Signed in to the Staff Console and set up your authenticator"
  step "Heron Reach (demo) → invite the presenter as a Manager, at their own personal Mercurius address."
  check_off "The invitation e-mail arrived (Resend works), and the presenter set up their own authenticator"
  mark_done "$(state_get LAUNCH_PRODUCTION_DEPLOYMENT)"
fi

# ── 15 · security acceptance (D-294) ───────────────────────────────────────
if begin "Security acceptance, signed in, on this deployment"; then
  deployment=$(state_get LAUNCH_PRODUCTION_DEPLOYMENT); deployment="${deployment:-(dry run)}"
  if real; then
    current=$(require_deployment production)
    [[ "$current" == "$deployment" ]] || die "production is now deployment $current, not $deployment: redo stage 13"
  fi
  require_all_deployments
  say "Each line is in runbook § Security acceptance, with what it proves. Deployment $deployment."
  check_off "Sign-in works on app. and staff., and each asks for an authenticator code"
  check_off "Role separation: a staff login doesn't open the Workspace; a Manager can't open the Staff Console"
  check_off "The Owner Area shows an Owner only their own Association's records"
  check_off "An attachment's address opens nothing signed out or for another Association"
  check_off "heronreach-demo. says \"Demonstration: not a real association\", with robots noindex"
  check_off "no-such-association., the apex and www serve nothing"
  check_off "Files upload and download: Storage works with the new secret key"
  check_off "The daily 13:00 UTC /api/cron/reminder-digest call answered 200 (Vercel logs)"
  check_off "No preview sent e-mail: preview logs show [e-mail] copies only"
  mark_done "$deployment"
fi

# ── 16 · retire the setup keys (separate operations) ───────────────────────
if begin "Retire the legacy Supabase keys"; then
  say "Only now that the app runs on the new secret keys. Each project has its own phrase."
  say "Rotating the JWT signing key and deleting keys are not part of this: see the runbook."
  for pair in "staging:$STAGING_REF" "production:$PRODUCTION_REF"; do
    which="${pair%%:*}"; ref="${pair#*:}"
    authorise "disable $which legacy keys" "$which's legacy anon and service_role API keys"
    open_page "https://supabase.com/dashboard/project/$ref/settings/api-keys"
    step "Legacy API Keys → Disable JWT-based API keys → confirm."
    check_off "$which: files still upload and download, signed in"
  done
  mark_done "$(state_get LAUNCH_PRODUCTION_DEPLOYMENT)"
fi

# ── 17 · open production to the public (D-294) ─────────────────────────────
if begin "Open production to the public"; then
  deployment=$(state_get LAUNCH_PRODUCTION_DEPLOYMENT); deployment="${deployment:-(dry run)}"
  say "Only with the founder's acceptance on #75 naming deployment $deployment and commit $APPROVED_SHA."
  ask COMMENT_URL "The founder's acceptance comment on #75 (its URL):" "https://github\\.com/${REPO//./\\.}/issues/75#issuecomment-[0-9]+"
  if real; then
    comment=$(gh api "repos/$REPO/issues/comments/${COMMENT_URL##*-}") || die "can't read that comment"
    [[ "$(json 'o.user.login' <<< "$comment")" == "$FOUNDER_GITHUB" ]] || die "that comment isn't the founder's"
    [[ "$(json 'o.issue_url' <<< "$comment")" == */issues/75 ]] || die "that comment isn't on #75"
    body=$(json 'o.body' <<< "$comment")
    [[ "$body" == *"$deployment"* && "$body" == *"$APPROVED_SHA"* ]] || die "the acceptance doesn't name deployment $deployment and commit $APPROVED_SHA"
    grep -qi "security acceptance" <<< "$body" || die "the comment doesn't record a security acceptance"
    current=$(require_deployment production)
    [[ "$current" == "$deployment" ]] || die "production is now deployment $current, not the accepted $deployment"
    ok "founder's acceptance names this deployment and commit"
  fi
  require_all_deployments
  authorise "open production" "Vercel Authentication back to Standard: production domains become public"
  open_page "https://vercel.com/$TEAM_SLUG/$PROJECT_NAME/settings/deployment-protection"
  step "Vercel Authentication → Standard Protection → Save. Not off: previews stay protected."
  pause "Saved? Press Enter and it's read back from Vercel."
  if real; then
    now_protection=$(protection)
    [[ "$now_protection" == "all_except_custom_domains" ]] \
      || die "Vercel Authentication is \"$now_protection\": set it to Standard (all_except_custom_domains) or back to All Deployments now"
    ok "Standard Protection: previews stay protected"
  fi
  require_protected "app.$STAGING_DOMAIN" "staff.$STAGING_DOMAIN" "heronreach-demo.$STAGING_DOMAIN"
  if real; then
    [[ "$(status_of "https://no-such-association.$HOA_DOMAIN_VALUE/")" == 404 ]] || die "an unknown name serves something"
    [[ "$(status_of "https://heronreach-demo.$HOA_DOMAIN_VALUE/")" == 200 ]] || die "the demo doesn't answer"
    robots_of "https://heronreach-demo.$HOA_DOMAIN_VALUE/" | grep -qi noindex || die "the demo isn't marked noindex"
    ok "unknown names 404; the demo answers, marked noindex"
  fi
  mark_done "$deployment"
fi

if dry; then
  printf '\n  %s✓ Dry run walked all %s stages. Nothing was changed.%s\n' "$GREEN" "$TOTAL_STAGES" "$RESET"
  return 0
fi
for (( k = 1; k <= TOTAL_STAGES; k++ )); do stage_done "$k" || die "stage $k isn't done"; done
printf '\n  %s✓ Launch complete: all %s stages recorded for %s.%s\n' "$GREEN" "$TOTAL_STAGES" "$APPROVED_SHA" "$RESET"
}

run_wizard "$@"; exit
