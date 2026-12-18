#!/usr/bin/env bash
#
# Mercurius HOA launch on mercuriuscommunities.com (#75; D-290 to D-297).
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
# approved commit, and every stage after the exposure gate first reads back from
# Vercel that every deployment is still protected. Every change to a hosted
# service asks for its own typed phrase and is read back afterwards. A Preview
# secret this launch set is kept on a resumed stage 4, not rotated again.
#
# Secrets are read hidden and handed to the tool that needs them on standard
# input or in its environment: this script never prints one, puts one on a
# command line or writes one to disk. Vercel's own output is silenced where a
# secret is in play; the Supabase CLI's is shown, as its plans and errors are
# needed (runbook § Secrets). Its state, a run lock and each run's private
# Supabase link live in ~/.mercurius-hoa-launch (LAUNCH_HOME), mode 700.
#
# Built from the /wizard skill's template, whose library was reviewed for #75.

set -euo pipefail

# ── constants: the only targets this script ever touches ───────────────────
HOA_DOMAIN_VALUE="mercuriuscommunities.com"
STAGING_DOMAIN="staging.$HOA_DOMAIN_VALUE"                # D-296
STAGING_BRANCH="release"
STAGING_STORAGE_KEY="hoa_storage_staging"                 # its named Supabase secret key
PRODUCTION_BRANCH="main"
TEAM_ID="team_zluDhTEetiYkyTDXePcbq3Tj"                   # Mercurius' projects
TEAM_SLUG="mercurius-projects"
PROJECT_ID="prj_dM7Ui47EBd4jzXwKvkHFDKw3AkAq"
PROJECT_NAME="mercurius-hoa"
GITHUB_ORG="Jcoley-Mercurius"; GITHUB_REPO="mercurius-hoa"
REPO="$GITHUB_ORG/$GITHUB_REPO"
FOUNDER_GITHUB="Jcoley-Mercurius"; FOUNDER_GITHUB_ID="284688086"
SUPABASE_ORG="ttxymskhfjvjzqguhodc"                       # Mercurius HOA's own organisation
PRODUCTION_REF="bdxfvyrivtworcqqrqiq"; PRODUCTION_NAME="mercurius-hoa"
STAGING_REF="sgotjfitvwjkgffpyyre";    STAGING_NAME="mercurius-hoa-staging"
EMAIL_DOMAINS="mercuriusmarketplace.com,mercuriuscommunities.com,mercuriushoa.com"
SHARED_ADDRESSES=" help referrals staff sales "            # mailboxes, never logins (D-292)
VERCEL_VERSION="69.2.0"
# Vercel's Authentication guide: all_except_custom_domains is Standard Protection;
# prod_deployment_urls_and_all_previews is the legacy Standard. Only the first opens.
STANDARD_PROTECTION="all_except_custom_domains"
ACCEPTANCE_MAX_HOURS=72
TURNSTILE_TEST_SITE_KEY="1x00000000000000000000AA"        # Cloudflare's always-pass test keys
TURNSTILE_TEST_SECRET="1x0000000000000000000000000000000AA"
TOTAL_STAGES=17
LAUNCH_HOME="${LAUNCH_HOME:-$HOME/.mercurius-hoa-launch}"
STATE="$LAUNCH_HOME/state"
SUPABASE_BIN="./node_modules/.bin/supabase"
PRODUCTION_ALIASES=("app.$HOA_DOMAIN_VALUE" "staff.$HOA_DOMAIN_VALUE" "*.$HOA_DOMAIN_VALUE")
STAGING_HOSTS=("app.$STAGING_DOMAIN" "staff.$STAGING_DOMAIN" "heronreach-demo.$STAGING_DOMAIN")
RESERVED_HOSTS=("$HOA_DOMAIN_VALUE" "www.$HOA_DOMAIN_VALUE" "mercuriushoa.com" "www.mercuriushoa.com")
# Preview may take these from one preview-wide entry only: never a branch's own,
# never one entry shared with production.
GUARDED_KEYS=" DATABASE_URL SUPABASE_URL SUPABASE_SERVICE_ROLE_KEY HOA_DOMAIN HOA_ALLOW_UNSENT_EMAIL PEOPLE_AUTH_SECRET STAFF_AUTH_SECRET TURNSTILE_SITE_KEY TURNSTILE_SECRET_KEY EMAIL_FROM MERCURIUS_EMAIL_DOMAINS MERCURIUS_HELP_EMAIL MERCURIUS_STAFF_EMAIL CRON_SECRET "

# Whether staff login u can sign in: the text of USABLE_STAFF_LOGIN in
# src/server/staff-console/logins.ts, which a unit test keeps identical.
read -r -d '' USABLE_STAFF_LOGIN <<'SQL' || true
not u.sign_in_disabled and coalesce((select c.change from staff.membership_change c where c.staff_id = u.id order by c.sequence desc limit 1), '') <> 'removed'
SQL
USABLE_STAFF_SQL="select count(*)::int as n from staff.\"user\" u where $USABLE_STAFF_LOGIN"
# Whether a database holds only fixtures: counts, never rows.
FIXTURE_SQL="select (select count(*)::int from public.association where not demo) as live_associations, (select count(*)::int from people.\"user\" where lower(split_part(email, '@', 2)) <> 'example.com' and lower(split_part(email, '@', 2)) not like '%.example.com') as real_people, (select count(*)::int from staff.\"user\" where not sign_in_disabled) as staff_logins, (select count(*)::int from storage.objects) as stored_files"

# ── options ────────────────────────────────────────────────────────────────
MODE="run"; START_STAGE=1; APPROVED_SHA=""
usage() { sed -n '3,27p' "$0" | sed 's/^# \{0,1\}//'; }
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
LOCK_HELD=0
CLEANUP=()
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
# It prints at once, as it may run inside a command substitution or a subshell.
die() { STOP_REASON="$1"; printf '\n  %s✗ %s%s\n' "$RED" "$1" "$RESET" >&2; exit 1; }
# unfinished "why": a gate wasn't passed. Nothing is wrong; nothing more runs.
unfinished() { STOP_REASON="$1"; exit 3; }

# shellcheck disable=SC2329 # run by the EXIT trap
on_exit() {
  local status=$? path
  for path in "${CLEANUP[@]}"; do rm -rf "$path" 2>/dev/null || true; done
  if (( LOCK_HELD )); then rm -rf "$LAUNCH_HOME/lock" 2>/dev/null || true; fi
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
# ask VAR "prompt" PATTERN: a visible value. A wrong one isn't repeated back.
ask() {
  local var="$1" prompt="$2" pattern="${3:-.+}" value=""
  if dry; then printf -v "$var" '%s' "(dry run)"; note "(dry run) would ask: $prompt"; return 0; fi
  printf '  %s%s%s ' "$BOLD" "$prompt" "$RESET"
  read -r value || true
  [[ "$value" =~ ^$pattern$ ]] || die "that isn't what was asked for: $prompt"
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

# ── a private home: state, lock and each run's Supabase link ──────────────
mode_of() { stat -c %a "$1" 2>/dev/null || stat -f %Lp "$1"; }
owner_of() { stat -c %u "$1" 2>/dev/null || stat -f %u "$1"; }
private_dir() { [[ -d "$1" && ! -L "$1" && -O "$1" ]] && (( (8#$(mode_of "$1") & 8#077) == 0 )); }
prepare_home() {
  local parent; parent=$(dirname "$LAUNCH_HOME")
  [[ -d "$parent" && ! -L "$parent" ]] || die "$parent isn't a folder"
  case "$(cd "$parent" && pwd -P)/" in
    "$(pwd -P)/"*) die "LAUNCH_HOME must be outside this repository" ;;
  esac
  [[ -O "$parent" || "$(owner_of "$parent")" == 0 ]] || die "$parent isn't yours"
  (( (8#$(mode_of "$parent") & 8#022) == 0 )) || die "others can write to $parent: put LAUNCH_HOME in a folder only you can"
  if [[ ! -e "$LAUNCH_HOME" ]]; then
    real || return 0
    mkdir -m 700 "$LAUNCH_HOME"
  fi
  private_dir "$LAUNCH_HOME" || die "$LAUNCH_HOME must be a folder of yours that only you can open (mode 700), not a link"
}
take_lock() {
  mkdir "$LAUNCH_HOME/lock" 2>/dev/null \
    || die "another run holds $LAUNCH_HOME/lock (pid $(cat "$LAUNCH_HOME/lock/pid" 2>/dev/null || echo unknown)). If none is running, remove that folder yourself"
  LOCK_HELD=1
  printf '%s\n' "$$" > "$LAUNCH_HOME/lock/pid"
}

# ── state: public values and evidence only, written atomically ────────────
# Each line is KEY='value'. A value is checked against a narrow pattern, so the
# file never holds anything needing escapes, and never a secret.
state_guard() {
  [[ -L "$STATE" ]] && die "$STATE is a symbolic link: refusing to read or write it"
  if [[ -e "$STATE" ]]; then
    [[ -f "$STATE" ]] || die "$STATE isn't a regular file"
    [[ -O "$STATE" ]] || die "$STATE isn't yours"
    (( (8#$(mode_of "$STATE") & 8#077) == 0 )) || die "others can open $STATE: it must be mode 600"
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
  real || return 0
  state_guard
  private_dir "$LAUNCH_HOME" || die "$LAUNCH_HOME isn't private any more"
  [[ -z "$key" || "$value" =~ ^[A-Za-z0-9._:@|/+,=-]*$ ]] || die "refusing to store an unexpected value for $key"
  tmp=$(mktemp "$LAUNCH_HOME/.state.XXXXXX")
  chmod 600 "$tmp"
  { [[ -f "$STATE" ]] && grep -vE "^($drop)=" "$STATE"; } > "$tmp" || true
  [[ -n "$key" ]] && printf "%s='%s'\n" "$key" "$value" >> "$tmp"
  mv -f "$tmp" "$STATE"
}
state_set() { state_rewrite "$1" "$1" "$2"; }

# Stage evidence: LAUNCH_STAGE_N_DONE='<UTC time>|<approved commit>|<deployment or ->'.
done_key() { printf 'LAUNCH_STAGE_%s_DONE' "$1"; }
# What each stage records besides its mark; redoing it clears these too.
# Facts about hosted services are not evidence, and are kept through a redo and
# a new approved commit, as they stay true: the staff logins made in stages 6
# and 14, the Preview secrets this launch set (LAUNCH_PREVIEW_<NAME>), and when
# this launch first backed up (LAUNCH_FIRST_BACKUP_AT).
evidence_of() {
  case "$1" in
    3) printf 'LAUNCH_BACKUP_DIR' ;;
    6) printf 'LAUNCH_STAGING_DEPLOYMENT LAUNCH_STAGING_CONFIG' ;;
    13) printf 'LAUNCH_PRODUCTION_DEPLOYMENT LAUNCH_PRODUCTION_CONFIG' ;;
    15) printf 'LAUNCH_ACCEPTED_AT LAUNCH_ACCEPTED_EPOCH' ;;
  esac
}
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
# Clears the evidence of stage N and every later stage: they rest on it.
invalidate_from() {
  local n="$1" keys="" k key
  for (( k = n; k <= TOTAL_STAGES; k++ )); do
    keys+="${keys:+|}$(done_key "$k")"
    for key in $(evidence_of "$k"); do keys+="|$key"; done
  done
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
  DB_PASSWORD_STAGING=""; DB_PASSWORD_PRODUCTION=""   # asked again in each stage that needs one
  if dry; then (( n > 1 )) && note "(dry run) runs only when stages 1 to $((n - 1)) are done for the approved commit"; return 0; fi
  if (( n < START_STAGE )); then
    stage_done "$n" || die "stage $n isn't recorded done for this commit: resume from an earlier stage"
    note "Done before for this commit: passed over (--stage $START_STAGE)."
    return 1
  fi
  for (( k = 1; k < n; k++ )); do
    stage_done "$k" || die "stage $n needs stage $k done first, for commit $APPROVED_SHA"
  done
  # Protection is read from Vercel now, never taken from a record of stage 2.
  # (Stage 17 reads it itself, as it is the stage that changes it.)
  if (( n >= 3 && n < TOTAL_STAGES )); then require_all_deployments; fi
  if stage_done "$n"; then
    note "Done before for this commit."
    yes_no "Pass over it?" && return 1
  fi
  invalidate_from "$n"
  return 0
}

# ── outside tools: pinned, already installed, never logged in for you ─────
vercel_cli() { VERCEL_ORG_ID="$TEAM_ID" VERCEL_PROJECT_ID="$PROJECT_ID" vercel --scope "$TEAM_ID" "$@"; }
# vercel_get PATH [KEY=VALUE…]: a GET to the Vercel API, and nothing else.
vercel_get() {
  local path="$1" q; shift
  local query=(-q "teamId=$TEAM_ID")
  for q in "$@"; do query+=(-q "$q"); done
  vercel_cli api "$path" -X GET "${query[@]}" --raw 2>/dev/null
}
# json 'expression over o': reads JSON on standard input; fails on anything else, or when the expression throws.
json() {
  node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{let o;try{o=JSON.parse(s)}catch{process.exit(3)}
    let v;try{v=(new Function("o","return ("+process.argv[1]+")"))(o)}catch{process.exit(4)}
    process.stdout.write(v==null?"":typeof v==="object"?JSON.stringify(v):String(v))})' "$1"
}
supabase_cli() { "$SUPABASE_BIN" "$@"; }
supabase_token() {
  if [[ -n "${SUPABASE_ACCESS_TOKEN:-}" ]]; then printf '%s' "$SUPABASE_ACCESS_TOKEN"; return 0; fi
  [[ -f "$HOME/.supabase/access-token" ]] && { cat "$HOME/.supabase/access-token"; return 0; }
  return 1
}
# sb_api GET|READ PATH [SQL]: Supabase's Management API. GET reads; READ sends
# fixed, aggregate-only SQL to the read-only query endpoint. The token reaches
# curl through a pipe, never a file or the command line.
sb_api() {
  local kind="$1" path="$2" token out status=0
  token=$(supabase_token) || die "the Supabase CLI isn't signed in: run supabase login yourself, then re-run"
  [[ "$token" =~ ^[A-Za-z0-9_.-]+$ ]] || die "the Supabase access token isn't in the expected form"
  if [[ "$kind" == READ ]]; then
    out=$(node -e 'process.stdout.write(JSON.stringify({query:process.argv[1]}))' "$3" \
      | curl -sS --fail --max-time 30 -H @<(printf 'Authorization: Bearer %s\n' "$token") \
          -H 'Content-Type: application/json' --data-binary @- \
          "https://api.supabase.com/v1/projects/$path/database/query/read-only") || status=$?
  else
    out=$(curl -sS --fail --max-time 30 -H @<(printf 'Authorization: Bearer %s\n' "$token") \
          "https://api.supabase.com/v1/$path") || status=$?
  fi
  (( status == 0 )) || return 1
  printf '%s' "$out"
}

# ── verifications (all read-only) ─────────────────────────────────────────
check_tools() {
  local tool
  for tool in vercel node npm curl git gh openssl; do
    command -v "$tool" >/dev/null 2>&1 || die "$tool isn't installed. Install it yourself; this script installs nothing"
  done
  grep -Eq "(^| )${VERCEL_VERSION//./\\.}\$" <<< "$(vercel --version 2>&1)" \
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
  [[ -f package.json && -f scripts/add-staff-member.ts && -f docs/product/decisions.md ]] || die "run this from the mercurius-hoa repository root"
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

# decision_approved D-NNN: the decision is in the Approved section of this
# commit's decision log, with a date: proposals don't count.
decision_approved() {
  grep -Eq "^\| $1 \| [0-9]{4}-[0-9]{2}-[0-9]{2} \|" < <(awk '/^## Proposed \/ Open/ { exit } { print }' docs/product/decisions.md)
}
require_decision() {
  dry && { note "(dry run) would require $1 approved in docs/product/decisions.md"; return 0; }
  decision_approved "$1" || die "$1 isn't approved in this commit's docs/product/decisions.md: $2"
  ok "$1 approved: $2"
}

project_json() { vercel_get "/v9/projects/$PROJECT_ID" || die "can't read the Vercel project $PROJECT_ID"; }
check_project() {
  local project facts expected
  project=$(project_json)
  facts=$(json '[o.id, o.name, o.accountId, (o.link||{}).type, (o.link||{}).org, (o.link||{}).repo, (o.link||{}).productionBranch].join(" ")' <<< "$project") \
    || die "Vercel's answer about the project isn't JSON"
  expected="$PROJECT_ID $PROJECT_NAME $TEAM_ID github $GITHUB_ORG $GITHUB_REPO $PRODUCTION_BRANCH"
  [[ "$facts" == "$expected" ]] || die "the Vercel project reads \"$facts\", not \"$expected\""
  ok "Vercel project $PROJECT_NAME ($PROJECT_ID) in $TEAM_SLUG, from $REPO, production branch $PRODUCTION_BRANCH"
}

# The Vercel Authentication setting, read back from Vercel: never taken on trust.
protection() {
  local project; project=$(project_json)
  json 'o.ssoProtection ? o.ssoProtection.deploymentType : "none"' <<< "$project"
}
require_all_deployments() {
  dry && { note "(dry run) would require Vercel Authentication: all (All Deployments)"; return 0; }
  local now; now=$(protection)
  [[ "$now" == "all" ]] || die "Vercel Authentication is \"$now\", not \"all\" (All Deployments): nothing goes further until it is"
  ok "Vercel Authentication covers All Deployments"
}
# Anything that lets a request past Vercel Authentication without signing in.
bypass_problems() {
  local project; project=$(project_json)
  json '[Object.keys(o.protectionBypass||{}).length ? "a protection bypass or shareable link is set (" + Object.keys(o.protectionBypass).length + ")" : "",
         o.optionsAllowlist ? "an OPTIONS allowlist is set" : ""].filter(Boolean).join("\n")' <<< "$project"
}

check_supabase_project() {
  local ref="$1" name="$2" project
  project=$(sb_api GET "projects/$ref") || die "can't read Supabase project $ref"
  [[ "$(json 'o.organization_id' <<< "$project")" == "$SUPABASE_ORG" && "$(json 'o.name' <<< "$project")" == "$name" ]] \
    || die "Supabase project $ref isn't $name in the Mercurius HOA organisation"
  ok "Supabase $name ($ref) in the Mercurius HOA organisation"
}
name_of() { if [[ "$1" == "$PRODUCTION_REF" ]]; then printf '%s' "$PRODUCTION_NAME"; else printf '%s' "$STAGING_NAME"; fi; }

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

# fixtures REF: "live real staff files" counts, or fails.
fixtures() {
  sb_api READ "$1" "$FIXTURE_SQL" \
    | json 'o.length === 1 ? [o[0].live_associations, o[0].real_people, o[0].staff_logins, o[0].stored_files].join(" ") : ""'
}
# require_fixture_only REF: dumps can stand in for recovery only while a
# database holds nothing but fixtures (D-297). Otherwise, stop.
require_fixture_only() {
  local ref="$1" counts live people staff files
  counts=$(fixtures "$ref") || die "can't classify $ref's data"
  read -r live people staff files <<< "$counts"
  [[ "${live:-x}" == 0 && "${people:-x}" == 0 && "${staff:-x}" == 0 ]] \
    || die "$ref holds more than fixtures ($live live Association(s), $people non-fictional login(s), $staff staff login(s)): lossless recovery is needed first (runbook § Recovery)"
  ok "$ref holds fixtures only: no live Association, no real login ($files stored file(s), all fixtures)"
}

# ── Vercel's variables, read and written ──────────────────────────────────
# env_json: the project's variables, or failure. An unreadable or paged answer
# is a failure, never an empty list.
env_json() {
  local out
  out=$(vercel_get "/v10/projects/$PROJECT_ID/env") || return 1
  [[ "$(json 'Array.isArray(o.envs) && !(o.pagination && o.pagination.next) && o.envs.every(e => e.id && e.key && e.type && e.updatedAt && Array.isArray(e.target)) ? "ok" : "no"' <<< "$out")" == ok ]] || return 1
  printf '%s' "$out"
}
# env_lines: "KEY<TAB>targets<TAB>branch<TAB>type" per entry, names only, never values.
env_lines() {
  local out; out=$(env_json) || return 1
  json 'o.envs.map(e => [e.key, e.target.slice().sort().join(","), e.gitBranch||"*", e.type].join("\t")).join("\n")' <<< "$out"
}
# config_problems LINES: what makes previews unsafe, or production wrong.
config_problems() {
  awk -F'\t' -v guarded="$GUARDED_KEYS" '
    $1 == "RESEND_API_KEY" && $2 ~ /preview/ { print "RESEND_API_KEY on preview, branch " $3 }
    $1 == "VERCEL_API_TOKEN" { print "VERCEL_API_TOKEN is set (D-290)" }
    ($1 == "HOA_FAKE_HUMAN_CHECK" || $1 == "HOA_FAKE_DOMAIN_HOSTING" || $1 == "HOA_ALLOW_UNSENT_EMAIL") && $2 ~ /production/ { print $1 " is set on production" }
    (index(guarded, " " $1 " ") || $1 == "RESEND_API_KEY") && $2 ~ /preview/ && $2 ~ /production/ { print $1 " is one entry shared by production and preview" }
    index(guarded, " " $1 " ") && $2 ~ /preview/ && $3 != "*" { print $1 " has a preview override for branch " $3 }
  ' <<< "$1"
}
# config_of TARGET [BRANCH]: "fingerprint newest-change" over every entry that
# reaches TARGET (and BRANCH), from Vercel's ids and change times, not values.
config_of() {
  local out lines fingerprint newest
  out=$(env_json) || return 1
  lines=$(TARGET="$1" BRANCH="${2:-}" json 'o.envs.filter(e => e.target.includes(process.env.TARGET) && (!e.gitBranch || e.gitBranch === process.env.BRANCH))
    .map(e => [e.id, e.key, e.target.slice().sort().join(","), e.gitBranch||"*", e.type, e.updatedAt].join("|")).sort().join("\n")' <<< "$out") || return 1
  fingerprint=$(printf '%s' "$lines" | openssl dgst -sha256 -r | cut -c1-32)
  newest=$(printf '%s\n' "$lines" | awk -F'|' 'BEGIN { m = 0 } $6 + 0 > m { m = $6 + 0 } END { printf "%.0f", m }')
  printf '%s %s' "$fingerprint" "$newest"
}
# vercel_env NAME production|preview VALUE sensitive|plain: sets it on the whole
# environment, then reads back exactly one such entry, of that kind.
vercel_env() {
  local name="$1" target="$2" value="$3" kind="$4" flag="--no-sensitive" lines count type
  [[ "$target" == production || "$target" == preview ]] || die "bad target $target"
  [[ "$kind" == sensitive ]] && flag="--sensitive"
  if dry; then note "(dry run) would set $name → $target ($kind)"; return 0; fi
  [[ -n "$value" ]] || die "no value for $name ($target)"
  printf '%s' "$value" | vercel_cli env add "$name" --environment "$target" "$flag" --force --yes --project "$PROJECT_ID" >/dev/null 2>&1 \
    || die "Vercel refused to set $name ($target)"
  lines=$(env_lines) || die "can't read $name back from Vercel"
  count=$(awk -F'\t' -v k="$name" -v t="$target" '$1 == k && ("," $2 ",") ~ ("," t ",") && $3 == "*" { n++ } END { print n + 0 }' <<< "$lines")
  type=$(awk -F'\t' -v k="$name" -v t="$target" '$1 == k && ("," $2 ",") ~ ("," t ",") && $3 == "*" { print $4; exit }' <<< "$lines")
  [[ "$count" == 1 ]] || die "after setting $name, Vercel lists $count $target-wide entries for it, not one"
  if [[ "$kind" == sensitive ]]; then [[ "$type" == sensitive ]] || die "$name ($target) isn't stored as sensitive"
  else [[ "$type" != sensitive ]] || die "$name ($target) is stored as sensitive, so it can't be read back"; fi
  ok "set $name → $target ($kind), read back"
}
# vercel_env_remove NAME preview|production [BRANCH]: removes it, then reads back
# that it's gone.
vercel_env_remove() {
  local name="$1" target="$2" branch="${3:-}" lines left
  if dry; then note "(dry run) would remove $name from $target${branch:+ (branch $branch)}"; return 0; fi
  local scope=(--environment "$target")
  [[ -n "$branch" ]] && scope+=(--git-branch "$branch")
  vercel_cli env remove "$name" "${scope[@]}" --confirm-name "$name" --project "$PROJECT_ID" >/dev/null 2>&1 \
    || die "Vercel refused to remove $name from $target${branch:+ (branch $branch)}"
  lines=$(env_lines) || die "can't read the variables back from Vercel"
  left=$(awk -F'\t' -v k="$name" -v t="$target" -v b="${branch:-*}" '$1 == k && ("," $2 ",") ~ ("," t ",") && $3 == b { n++ } END { print n + 0 }' <<< "$lines")
  [[ "$left" == 0 ]] || die "$name is still listed on $target${branch:+ (branch $branch)} after removing it"
  ok "removed $name from $target${branch:+ (branch $branch)}, read back"
}

# ── Preview's secrets: set once per launch ────────────────────────────────
# When this launch sets a Preview secret, it records Vercel's entry for it as
# LAUNCH_PREVIEW_<NAME>='<entry id>|<updatedAt>'. While Vercel still holds that
# exact entry, a repeated or resumed stage 4 keeps it, under this commit or a
# later one: no second rotation, and no second Supabase key.
# preview_entry NAME: "id|updatedAt|type|targets" of the one Preview-wide entry,
# nothing when there is none, "many" when there are several.
preview_entry() {
  local out; out=$(env_json) || return 1
  NAME="$1" json '(() => { const m = o.envs.filter(e => e.key === process.env.NAME && e.target.includes("preview") && !e.gitBranch);
    return m.length > 1 ? "many" : m.length ? [m[0].id, m[0].updatedAt, m[0].type, m[0].target.slice().sort().join(",")].join("|") : "" })()' <<< "$out"
}
# remember_preview NAME: records the entry this launch has just set and read back.
remember_preview() {
  local entry id updated
  dry && return 0
  entry=$(preview_entry "$1") || die "can't read $1 back from Vercel"
  IFS='|' read -r id updated _ <<< "$entry"
  [[ "$id" =~ ^[A-Za-z0-9_]+$ && "$updated" =~ ^[0-9]+$ ]] || die "Vercel's entry for $1 (Preview) has no id or change time"
  state_set "LAUNCH_PREVIEW_$1" "$id|$updated"
}
# first_backup_ms: when this launch first recorded its backups, in ms; 0 if never.
first_backup_ms() {
  local at; at=$(state_get LAUNCH_FIRST_BACKUP_AT)
  [[ -n "$at" ]] || { printf 0; return 0; }
  printf '"%s"' "$at" | json 'Date.parse(o) || 0'
}
# kept_preview NAME: succeeds when Preview's NAME is a secret this launch set and
# no one has changed since, so it needn't be set again. A run from before these
# records were kept (stage 4 of 2026-12-15) left none: an entry set after this
# launch's first backups is offered to the operator to keep, once.
kept_preview() {
  local name="$1" entry id updated type targets record since
  dry && return 1
  entry=$(preview_entry "$name") || die "can't read $name (Preview) from Vercel"
  [[ "$entry" != many ]] || die "Vercel lists more than one Preview-wide $name"
  [[ -n "$entry" ]] || return 1
  IFS='|' read -r id updated type targets <<< "$entry"
  [[ "$type" == sensitive && "$targets" == preview && "$updated" =~ ^[0-9]+$ ]] || return 1
  record=$(state_get "LAUNCH_PREVIEW_$name")
  if [[ -n "$record" ]]; then
    if [[ "$record" == "$id|$updated" ]]; then
      ok "$name (Preview): kept, as this launch set it and nothing has changed it since"
      return 0
    fi
    warn "$name (Preview) changed after this launch set it, so it is set again"
    return 1
  fi
  since=$(first_backup_ms) || since=0
  (( since > 0 && updated > since )) || return 1
  note "$name (Preview) was set at $(printf '%s' "$updated" | json 'new Date(o).toISOString()'), after this launch's first backups, by a run that kept no record of it."
  yes_no "Did this launch's stage 4 set it, and should it be kept" || return 1
  state_set "LAUNCH_PREVIEW_$name" "$id|$updated"
  ok "$name (Preview): kept"
}

# ── which deployment serves an address ────────────────────────────────────
# alias_target HOST: the deployment this project's alias HOST serves now.
# The wildcard goes as written: Vercel answers 404 for "%2A.domain" (2026-12-18).
alias_target() {
  local out project deployment
  out=$(vercel_get "/v4/aliases/$1") || return 1
  project=$(json 'o.projectId || ""' <<< "$out") || return 1
  deployment=$(json 'o.deploymentId || ""' <<< "$out") || return 1
  [[ "$project" == "$PROJECT_ID" && "$deployment" =~ ^dpl_[A-Za-z0-9]+$ ]] || return 1
  printf '%s' "$deployment"
}
# deployment_facts ID: "id project target state commit branch created url".
deployment_facts() {
  local out; out=$(vercel_get "/v13/deployments/$1") || return 1
  json '[o.id, o.projectId, o.target || "preview", o.readyState,
         (o.meta||{}).githubCommitSha || (o.gitSource||{}).sha || "-",
         (o.meta||{}).githubCommitRef || (o.gitSource||{}).ref || "-",
         o.createdAt || 0, o.url || "-"].join(" ")' <<< "$out"
}
# require_serving TARGET BRANCH HOST…: every host serves one and the same READY
# deployment of this project and the approved commit, from BRANCH, built after
# the last change to the variables that reach it. Prints "id url config".
require_serving() {
  local target="$1" branch="$2" host one="" id="" facts config
  shift 2
  for host in "$@"; do
    one=$(alias_target "$host") || die "$host isn't serving a deployment of $PROJECT_NAME"
    [[ -z "$id" || "$one" == "$id" ]] || die "$host serves $one, while the others serve $id"
    id="$one"
  done
  facts=$(deployment_facts "$id") || die "can't read deployment $id"
  local f_id f_project f_target f_state f_sha f_branch f_created f_url
  read -r f_id f_project f_target f_state f_sha f_branch f_created f_url <<< "$facts"
  [[ "$f_id" == "$id" && "$f_project" == "$PROJECT_ID" ]] || die "deployment $id isn't $PROJECT_NAME's"
  [[ "$f_target" == "$target" ]] || die "$id is a $f_target deployment, not $target"
  [[ "$f_state" == READY ]] || die "$id is $f_state, not READY"
  [[ "$f_sha" == "$APPROVED_SHA" ]] || die "$id is commit $f_sha, not the approved $APPROVED_SHA"
  [[ "$f_branch" == "$branch" ]] || die "$id was built from $f_branch, not $branch"
  config=$(config_of "$target" "$branch") || die "can't read the variables that reach $target"
  (( f_created > ${config#* } )) || die "$id was built before the last change to $target's variables: redeploy it"
  ok "$* → $id: commit ${APPROVED_SHA:0:12}, READY, built after every variable change" >&2
  printf '%s %s %s' "$id" "$f_url" "${config%% *}"
}
# require_still_serving TARGET BRANCH ID CONFIG HOST…: nothing has moved since
# the deployment and its variables were accepted.
require_still_serving() {
  local target="$1" branch="$2" id="$3" config="$4" served
  shift 4
  served=$(require_serving "$target" "$branch" "$@") || die "$target isn't serving what was accepted"
  [[ "${served%% *}" == "$id" ]] || die "$1 now serves ${served%% *}, not the accepted $id"
  [[ "${served##* }" == "$config" ]] || die "$target's variables changed after $id was accepted: redeploy and accept again"
  ok "still the accepted $id, with the accepted variables"
}

# ── staging: the release branch, its build, its addresses ──────────────────
# Vercel attaches a branch's domain only once the branch exists in Git
# (git_branch_not_found, 2026-12-15), so the branch comes first, then its
# READY Preview build, then the addresses.
# release_sha: the commit GitHub's release branch points at; nothing if it doesn't exist.
release_sha() {
  local refs
  refs=$(gh api "repos/$REPO/git/matching-refs/heads/$STAGING_BRANCH") || return 1
  REF="refs/heads/$STAGING_BRANCH" json '(() => { if (!Array.isArray(o)) throw new Error("not a list");
    return ((o.find(r => r.ref === process.env.REF) || {}).object || {}).sha || "" })()' <<< "$refs"
}
# require_push_destination: git push origin would push to exactly one address,
# and it is this repository on GitHub. Read as git push resolves it: the push
# URLs (pushurl, else url), with insteadOf and pushInsteadOf applied, so a
# fetch URL that looks right can't hide a push elsewhere. An address is never
# printed: it may carry a credential.
require_push_destination() {
  local urls n
  urls=$(git remote get-url --push --all origin 2>/dev/null) || die "this checkout has no origin to push to"
  n=$(grep -c . <<< "$urls" || true)
  [[ "$n" == 1 ]] || die "origin pushes to $n addresses, not exactly one: git push would go to each"
  [[ "$urls" =~ ^(https://github\.com/|git@github\.com:|ssh://git@github\.com/)${GITHUB_ORG}/${GITHUB_REPO}(\.git)?$ ]] \
    || die "origin pushes somewhere other than $REPO on GitHub"
  ok "origin pushes to one address: $REPO on GitHub"
}
# release_build: the approved commit's Preview builds from release, as "READY id"
# (the newest READY one), "PENDING id STATE" (one still on its way), "FAILED id
# STATE" (only failed ones) or "NONE" (Vercel never started one). Listed with
# Vercel's own filters, then each read.
release_build() {
  local out ids id facts f_id f_project f_target f_state f_sha f_branch pending="" failed=""
  out=$(vercel_get /v7/deployments "projectId=$PROJECT_ID" "branch=$STAGING_BRANCH" "sha=$APPROVED_SHA") || return 1
  ids=$(json '(() => { if (!Array.isArray(o.deployments)) throw new Error("not a list");
    return o.deployments.filter(d => d.target == null).sort((a, b) => (b.created || 0) - (a.created || 0)).map(d => d.uid).join(" ") })()' <<< "$out") || return 1
  for id in $ids; do
    facts=$(deployment_facts "$id") || return 1
    read -r f_id f_project f_target f_state f_sha f_branch _ <<< "$facts"
    [[ "$f_id" == "$id" && "$f_project" == "$PROJECT_ID" && "$f_target" == preview \
       && "$f_sha" == "$APPROVED_SHA" && "$f_branch" == "$STAGING_BRANCH" ]] || continue
    case "$f_state" in
      READY) printf 'READY %s' "$id"; return 0 ;;
      ERROR|CANCELED) [[ -n "$failed" ]] || failed="$id $f_state" ;;
      *) [[ -n "$pending" ]] || pending="$id $f_state" ;;
    esac
  done
  if [[ -n "$pending" ]]; then printf 'PENDING %s' "$pending"
  elif [[ -n "$failed" ]]; then printf 'FAILED %s' "$failed"
  else printf NONE; fi
}
# staging_domains: "attached" when all three staging addresses are on Preview for
# release only, "missing" while any isn't attached. Dies on one attached any
# other way: with no branch it would serve production.
staging_domains() {
  local domains host branch missing=0
  domains=$(vercel_get "/v9/projects/$PROJECT_ID/domains" | json 'o.domains.map(d => d.name + " " + (d.gitBranch || "-")).join("\n")') \
    || die "can't read the project's domains"
  for host in "${STAGING_HOSTS[@]}"; do
    branch=$(awk -v h="$host" '$1 == h { print $2; exit }' <<< "$domains")
    if [[ -z "$branch" ]]; then missing=1
    elif [[ "$branch" != "$STAGING_BRANCH" ]]; then
      die "$host is attached for ${branch/#-/production}, not Preview's $STAGING_BRANCH: remove it in the dashboard, then resume"
    fi
  done
  if (( missing )); then printf missing; else printf attached; fi
}
# staging_assigned: every staging address resolves to one and the same deployment.
staging_assigned() {
  local host one id=""
  for host in "${STAGING_HOSTS[@]}"; do
    one=$(alias_target "$host") || return 1
    [[ -z "$id" || "$one" == "$id" ]] || return 1
    id="$one"
  done
}

# ── what an unauthenticated visitor gets ──────────────────────────────────
# probe URL: "status|server|mitigated|location|robots" of one request, no redirects.
probe() {
  curl -s -o /dev/null -D - --max-time 20 "$1" 2>/dev/null | tr -d '\r' | awk '
    BEGIN { s = "000"; v = "-"; m = "-"; l = "-"; r = "-" }
    /^HTTP\// { s = $2 }
    tolower($1) == "server:" { v = tolower($2) }
    tolower($1) == "x-vercel-mitigated:" { m = $2 }
    tolower($1) == "location:" { l = $2 }
    tolower($1) == "x-robots-tag:" { $1 = ""; r = substr($0, 2) }
    END { printf "%s|%s|%s|%s|%s", s, v, m, l, r }' || true
}
# require_protected HOST_OR_URL…: each answers only Vercel's own sign-in.
require_protected() {
  local url status server mitigated location
  for url in "$@"; do
    [[ "$url" == https://* ]] || url="https://$url/"
    if dry; then note "(dry run) would require $url to answer only Vercel's sign-in"; continue; fi
    IFS='|' read -r status server mitigated location _ <<< "$(probe "$url")"
    [[ "$mitigated" == "-" ]] || die "$url answered with Vercel's firewall ($mitigated), which proves nothing about sign-in"
    case "$status" in
      401) [[ "$server" == vercel ]] || die "$url answered 401, but not from Vercel (server: $server)"
           ok "$url → 401 from Vercel: sign-in required" ;;
      302|303|307|308)
        [[ "$location" == https://vercel.com/sso-api* || "$location" == https://vercel.com/login* ]] \
          || die "$url redirects to $location, not to Vercel's sign-in"
        ok "$url → Vercel's sign-in" ;;
      *) die "$url answered $status to an unauthenticated request: it isn't protected" ;;
    esac
  done
}
# require_public URL STATUS [noindex]: answers STATUS from the app, signed out.
require_public() {
  local url="$1" want="$2" status server mitigated location robots
  IFS='|' read -r status server mitigated location robots <<< "$(probe "$url")"
  [[ "$status" == "$want" && "$server" == vercel && "$mitigated" == "-" ]] || die "$url answered $status (server $server), not $want"
  if [[ "${3:-}" == noindex ]]; then [[ "$robots" == *noindex* ]] || die "$url isn't marked noindex"; fi
  ok "$url → $want${3:+, noindex}"
}

# ── changes to databases ──────────────────────────────────────────────────
# url_for REF URL: the connection string parses, and its host and user are that
# Supabase project's own: never a substring match.
url_for() {
  DB_URL_TO_CHECK="$2" node -e '
    const ref = process.argv[1]; let u;
    try { u = new URL(process.env.DB_URL_TO_CHECK) } catch { process.exit(1) }
    const host = u.hostname.toLowerCase(), user = decodeURIComponent(u.username);
    const pooler = /^aws-[0-9]+-[a-z0-9-]+\.pooler\.supabase\.com$/.test(host) && user === "postgres." + ref;
    const direct = host === "db." + ref + ".supabase.co" && user === "postgres";
    const ok = /^postgres(ql)?:$/.test(u.protocol) && (pooler || direct) && u.pathname === "/postgres" && u.password !== "";
    process.exit(ok ? 0 : 1)' "$1"
}
# A database password is asked once per run, and kept in memory only.
# shellcheck disable=SC2034 # read through ${!var} in with_database
DB_PASSWORD_STAGING=""; DB_PASSWORD_PRODUCTION=""
password_var() { if [[ "$1" == "$PRODUCTION_REF" ]]; then printf DB_PASSWORD_PRODUCTION; else printf DB_PASSWORD_STAGING; fi; }
# with_database REF COMMAND…: links a private copy of this commit's supabase
# folder to REF, checks the link, runs the command, and deletes the copy. The
# repository's own supabase/.temp is never touched.
with_database() {
  local ref="$1"; shift
  local password="" work status=0
  if dry; then note "(dry run) would run: supabase $* against $ref, from a private copy"; return 0; fi
  local var; var=$(password_var "$ref")
  [[ -n "${!var}" ]] || ask_secret "$var" "Database password for $(name_of "$ref") (hidden, kept in memory for this run only):"
  password="${!var}"
  check_supabase_project "$ref" "$(name_of "$ref")"
  work=$(mktemp -d "$LAUNCH_HOME/supabase.XXXXXX"); CLEANUP+=("$work")
  mkdir -p "$work/supabase"
  cp -R supabase/migrations "$work/supabase/migrations"
  [[ -f supabase/config.toml ]] && cp supabase/config.toml "$work/supabase/config.toml"
  SUPABASE_DB_PASSWORD="$password" supabase_cli --workdir "$work" link --project-ref "$ref" >/dev/null 2>&1 \
    || die "can't link the Supabase CLI to $ref"
  [[ "$(cat "$work/supabase/.temp/project-ref" 2>/dev/null)" == "$ref" ]] || die "the Supabase CLI isn't linked to $ref"
  SUPABASE_DB_PASSWORD="$password" supabase_cli --workdir "$work" "$@" || status=$?
  rm -rf "$work"
  (( status == 0 )) || die "supabase $1 $2 failed against $ref"
}

# ── staff logins ──────────────────────────────────────────────────────────
is_shared_address() {
  local local_part; local_part=$(printf '%s' "${1%%@*}" | tr '[:upper:]' '[:lower:]')
  [[ "$SHARED_ADDRESSES" == *" $local_part "* ]]
}
is_mercurius_address() {
  local domain="${1##*@}" parent
  for parent in ${EMAIL_DOMAINS//,/ }; do [[ "$domain" == "$parent" || "$domain" == *".$parent" ]] && return 0; done
  return 1
}
# staff_count REF [EMAIL]: usable staff logins, or those at EMAIL.
staff_count() {
  local sql="$USABLE_STAFF_SQL"
  [[ -n "${2:-}" ]] && sql="$sql and u.email = '$2'"
  sb_api READ "$1" "$sql" | json 'o.length === 1 ? o[0].n : ""'
}
# bootstrap_staff REF LABEL KEY: the first staff login of a database, made by
# the operator's script (D-247). Resumes when this run already made it.
bootstrap_staff() {
  local ref="$1" label="$2" key="$3" n mine
  ask STAFF_NAME "Your name:" "[A-Za-z][A-Za-z .'-]*"
  ask STAFF_EMAIL "Your own Mercurius address, in lower case (not help@, referrals@, staff@ or sales@):" '[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]+'
  if dry; then
    authorise "add $label staff login" "one staff login in the $label database"
    note "(dry run) would run npm run staff:add against $label, with MERCURIUS_EMAIL_DOMAINS=$EMAIL_DOMAINS"
    return 0
  fi
  is_shared_address "$STAFF_EMAIL" && die "$STAFF_EMAIL is a shared mailbox, never a login (D-292)"
  is_mercurius_address "$STAFF_EMAIL" || die "$STAFF_EMAIL isn't at a Mercurius domain ($EMAIL_DOMAINS)"
  n=$(staff_count "$ref") || die "can't count $label's staff logins"
  [[ "$n" =~ ^[0-9]+$ ]] || die "can't count $label's staff logins"
  if (( n > 0 )); then
    mine=$(staff_count "$ref" "$STAFF_EMAIL") || die "can't count $label's staff logins"
    if [[ "$n" == 1 && "$mine" == 1 && "$(state_get "$key")" == "$STAFF_EMAIL" ]]; then
      ok "$STAFF_EMAIL is $label's only staff login, made by this launch: carrying on"
      return 0
    fi
    die "$label already has $n usable staff login(s): invite from its Staff Console instead"
  fi
  authorise "add $label staff login" "one staff login in the $label database"
  local password="" url=""
  ask_secret password "A password for it, 12+ characters (hidden):"
  ask_secret url "$label DATABASE_URL (hidden, used once):"
  url_for "$ref" "$url" || die "that DATABASE_URL isn't $label's ($ref)"
  DATABASE_URL="$url" MERCURIUS_EMAIL_DOMAINS="$EMAIL_DOMAINS" STAFF_NAME="$STAFF_NAME" \
    STAFF_EMAIL="$STAFF_EMAIL" STAFF_PASSWORD="$password" npm run -s staff:add \
    || die "npm run staff:add refused or failed: its message is above"
  state_set "$key" "$STAFF_EMAIL"
  ok "made $label's staff login for $STAFF_EMAIL"
}

# ── backups ───────────────────────────────────────────────────────────────
sha256_of() { openssl dgst -sha256 -r "$1" | cut -d' ' -f1; }
# verify_backups: every dump listed in SHA256SUMS is there, unchanged.
verify_backups() {
  dry && { note "(dry run) would check the dumps against their SHA256SUMS"; return 0; }
  local dir; dir=$(state_get LAUNCH_BACKUP_DIR)
  [[ -n "$dir" && -f "$dir/SHA256SUMS" ]] || die "no backup manifest recorded: redo stage 3"
  local sum file n=0
  while read -r sum file; do
    [[ -n "$sum" ]] || continue
    [[ -f "$dir/$file" && "$(sha256_of "$dir/$file")" == "$sum" ]] || die "$dir/$file is missing or changed since stage 3"
    n=$((n + 1))
  done < "$dir/SHA256SUMS"
  (( n == 6 )) || die "$dir/SHA256SUMS lists $n dumps, not 6"
  ok "the six dumps in $dir match their checksums"
}

# ── the founder's receipt on #75 ──────────────────────────────────────────
receipt_line() {
  printf 'LAUNCH-ACCEPT v1 project=%s sha=%s deployment=%s aliases=%s acceptance=%s decision=approve' \
    "$PROJECT_ID" "$APPROVED_SHA" "$1" "app.$HOA_DOMAIN_VALUE,staff.$HOA_DOMAIN_VALUE,*.$HOA_DOMAIN_VALUE" "$2"
}
# check_receipt COMMENT_ID DEPLOYMENT ACCEPTED_AT: the founder posted exactly the
# receipt line on #75 after the acceptance, never edited it, and nothing the
# founder posted later withdraws or replaces it.
check_receipt() {
  local id="$1" deployment="$2" accepted="$3" comment facts login uid association issue created updated body lines thread later
  comment=$(gh api "repos/$REPO/issues/comments/$id") || die "can't read that comment"
  facts=$(json '[(o.user||{}).login, (o.user||{}).id, o.author_association, o.issue_url, o.created_at, o.updated_at].join(" ")' <<< "$comment") \
    || die "GitHub's answer isn't JSON"
  read -r login uid association issue created updated <<< "$facts"
  [[ "$login" == "$FOUNDER_GITHUB" && "$uid" == "$FOUNDER_GITHUB_ID" && "$association" == OWNER ]] || die "that comment isn't the founder's"
  [[ "$issue" == "https://api.github.com/repos/$REPO/issues/75" ]] || die "that comment isn't on #75"
  [[ "$updated" == "$created" ]] || die "that comment was edited after it was posted: post a new one"
  [[ "$created" > "$accepted" ]] || die "that comment is older than the acceptance it must name ($accepted)"
  body=$(json 'o.body || ""' <<< "$comment")
  lines=$(printf '%s\n' "$body" | tr -d '\r' | grep -E '^LAUNCH-' || true)
  [[ "$lines" == "$(receipt_line "$deployment" "$accepted")" ]] \
    || die "the comment doesn't carry exactly the receipt line stage 15 gave, and nothing else starting LAUNCH-"
  thread=$(gh api --paginate --slurp "repos/$REPO/issues/75/comments") || die "can't read #75's comments"
  later=$(ID="$id" FOUNDER="$FOUNDER_GITHUB_ID" json '(() => { const all = o.flat();
      const mine = all.find(c => String(c.id) === process.env.ID);
      if (!mine) return "missing";
      return all.filter(c => String((c.user||{}).id) === process.env.FOUNDER && c.created_at >= mine.created_at
        && String(c.id) !== process.env.ID && /^LAUNCH-(REVOKE|ACCEPT)/m.test(c.body || "")).length })()' <<< "$thread") \
    || die "can't read #75's comments"
  [[ "$later" == 0 ]] || die "the receipt is withdrawn or replaced on #75 ($later later LAUNCH- comment(s), or it's gone)"
  ok "the founder's receipt names project, commit, deployment, addresses and acceptance; nothing withdraws it"
}

# ── opening, and closing again ────────────────────────────────────────────
restore_all_deployments() {
  local i
  warn "Switching Vercel Authentication back to All Deployments now."
  if vercel_cli project protection enable "$PROJECT_NAME" --vercel-authentication --deployment-type all --yes >/dev/null 2>&1 \
     && [[ "$(protection 2>/dev/null || true)" == all ]]; then
    ok "All Deployments restored and read back"
    return 0
  fi
  warn "The Vercel CLI couldn't restore it: do it by hand, now."
  open_page "https://vercel.com/$TEAM_SLUG/$PROJECT_NAME/settings/deployment-protection"
  for (( i = 1; i <= 10; i++ )); do
    step "Vercel Authentication → All Deployments → Save."
    pause "Saved? Press Enter and it's read back."
    [[ "$(protection 2>/dev/null || true)" == all ]] && { ok "All Deployments restored and read back"; return 0; }
  done
  die "PRODUCTION MAY BE PUBLIC: Vercel Authentication still isn't All Deployments. Set it now (runbook § Rollback)"
}
# post_open_checks DEPLOYMENT CONFIG STAGING_URL PRODUCTION_URL: run in a
# subshell, so a failure returns here to roll back.
post_open_checks() {
  local now problems domains host
  now=$(protection)
  [[ "$now" == "$STANDARD_PROTECTION" ]] || die "Vercel Authentication is \"$now\", not Standard Protection ($STANDARD_PROTECTION)"
  require_still_serving production "$PRODUCTION_BRANCH" "$1" "$2" "${PRODUCTION_ALIASES[@]}"
  problems=$(bypass_problems)
  [[ -z "$problems" ]] || die "$problems"
  domains=$(vercel_get "/v9/projects/$PROJECT_ID/domains" | json 'o.domains.map(d => d.name).join("\n")') || die "can't read the domains"
  for host in "${RESERVED_HOSTS[@]}"; do
    grep -qxF "$host" <<< "$domains" && die "$host is attached: it is reserved (D-291)"
  done
  require_protected "${STAGING_HOSTS[@]}" "https://$3/" "https://$4/"
  require_public "https://app.$HOA_DOMAIN_VALUE/" 200
  require_public "https://staff.$HOA_DOMAIN_VALUE/" 200
  require_public "https://heronreach-demo.$HOA_DOMAIN_VALUE/" 200 noindex
  require_public "https://no-such-association.$HOA_DOMAIN_VALUE/" 404
}

# The daily reminder digest is scheduled for 13:00 UTC (vercel.json), and
# Vercel may run it any time in that hour (it ran at 13:56 on 2026-12-14): no
# schema change or redeploy while it may be running against the old code.
require_quiet_hour() {
  dry && return 0
  local hm; hm=$(date -u +%H%M); hm=$((10#$hm))
  (( hm < 1230 || hm >= 1430 )) || die "the 13:00 UTC reminder digest may be running (Vercel runs it within that hour): come back outside 12:30 to 14:30 UTC"
}

run_wizard() {

printf '\n%s%s  Mercurius HOA launch on %s (#75) · %s%s\n' "$BOLD" "$BLUE" "$HOA_DOMAIN_VALUE" "$MODE" "$RESET"
dry && note "A dry run walks every stage and changes nothing: no variable, file, database or page."

# ── 1 · preflight (read-only) ──────────────────────────────────────────────
stage "Preflight: read-only checks"
say "Nothing in this stage changes anything, here or anywhere."
prepare_home
real && take_lock
check_tools
check_checkout
state_guard
check_project
now_protection=$(protection)
note "Vercel Authentication today: $now_protection (\"all\" is All Deployments)"
bypass=$(bypass_problems)
if [[ -z "$bypass" ]]; then ok "no protection bypass, shareable link or OPTIONS allowlist"; else while IFS= read -r p; do bad "$p"; done <<< "$bypass"; fi
lines=$(env_lines) || die "can't read the project's variables, or Vercel's answer lacks the fields this script reads"
problems=$(config_problems "$lines")
if [[ -z "$problems" ]]; then ok "previews: no Resend key, no branch override, nothing shared with production; no token, no test switch on production"; fi
while IFS= read -r p; do
  [[ -n "$p" ]] || continue
  # Stage 4 removes preview keys and branch overrides; previews stay protected meanwhile.
  if [[ "$p" == "RESEND_API_KEY on preview"* || "$p" == *"has a preview override"* ]]; then warn "$p: stage 4 removes it"
  elif [[ "$p" == *"shared by production and preview" ]]; then warn "$p: split it in the dashboard before stage 4 (untick Preview on it), or stage 4 stops"
  else bad "$p"; fi
done <<< "$problems"
for d in D-296 D-297; do
  if decision_approved "$d"; then ok "$d approved in this commit"; else warn "$d isn't approved in this commit: stages 3 and 4 need it"; fi
done
check_supabase_project "$PRODUCTION_REF" "$PRODUCTION_NAME"
check_supabase_project "$STAGING_REF" "$STAGING_NAME"
say "Migrations: $(local_migrations | wc -l | tr -d ' ') in this commit."
migration_inventory "$STAGING_REF"
migration_inventory "$PRODUCTION_REF"
for ref in "$PRODUCTION_REF" "$STAGING_REF"; do
  counts=$(fixtures "$ref") || die "can't classify $ref's data"
  read -r live people staff files <<< "$counts"
  note "$(name_of "$ref"): $live live Association(s), $people non-fictional login(s), $staff staff login(s), $files stored file(s)"
done
demo=$(sb_api READ "$PRODUCTION_REF" "select count(*)::int as n from public.association where subdomain = 'heronreach-demo' and demo" | json 'o[0].n') \
  || die "can't read production's Associations"
if [[ "$demo" == 1 ]]; then ok "Heron Reach is in production, marked demo"; else bad "Heron Reach isn't in production as a demo: see runbook § Demo"; fi
note "NS for $HOA_DOMAIN_VALUE: $(curl -s --max-time 15 -H 'accept: application/dns-json' "https://cloudflare-dns.com/dns-query?name=$HOA_DOMAIN_VALUE&type=NS" | json '(o.Answer||[]).map(a => a.data).join(" ")' || true)"
if [[ "$MODE" == preflight ]]; then
  if (( FAILED_CHECKS )); then STOP_REASON="$FAILED_CHECKS check(s) failed"; exit 1; fi
  printf '\n  %s✓ Preflight passed. Nothing was changed.%s\n' "$GREEN" "$RESET"
  return 0
fi
if real; then
  (( FAILED_CHECKS == 0 )) || die "$FAILED_CHECKS preflight check(s) failed"
  # When this launch first backed up is a fact about the launch, not evidence for
  # a commit: carried over before another commit's evidence is cleared, so a
  # Preview secret set since then can still be recognised (kept_preview).
  if [[ -z "$(state_get LAUNCH_FIRST_BACKUP_AT)" ]]; then
    first=$(state_get LAUNCH_STAGE_3_DONE); first="${first%%|*}"
    [[ -n "$first" ]] && state_set LAUNCH_FIRST_BACKUP_AT "$first"
  fi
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
  step "Deployment Protection Exceptions: none. Shareable links: none active."
  pause "Saved? Press Enter and it's read back from Vercel."
  require_all_deployments
  if real; then
    bypass=$(bypass_problems)
    [[ -z "$bypass" ]] || die "$bypass"
  fi
  check_off "Deployment Protection Exceptions list no domain"
  mark_done
fi

# ── 3 · backups (runbook § Recovery, D-297) ────────────────────────────────
if begin "Backups: both databases, before any migration"; then
  say "Roles, schema and data of each database, read-only, to a private folder outside this repository."
  say "They stand in for recovery only while both hold fixtures alone (D-297). Storage files aren't in them."
  require_decision D-297 "recovery by reconstruction while both databases hold fixtures only"
  if real; then
    require_fixture_only "$PRODUCTION_REF"
    require_fixture_only "$STAGING_REF"
  fi
  ask BACKUP_DIR "Folder for the dumps (absolute, outside this repository, e.g. an encrypted volume):" '/[A-Za-z0-9._/+-]+'
  if real; then
    [[ -d "$BACKUP_DIR" && ! -L "$BACKUP_DIR" && -O "$BACKUP_DIR" ]] || die "$BACKUP_DIR isn't an existing folder of yours"
    (( (8#$(mode_of "$BACKUP_DIR") & 8#077) == 0 )) || die "others can open $BACKUP_DIR: make it mode 700"
    [[ "$(cd "$BACKUP_DIR" && pwd -P)/" != "$(pwd -P)/"* ]] || die "the dumps must not go inside this repository"
    [[ ! -e "$BACKUP_DIR/SHA256SUMS" ]] || die "$BACKUP_DIR already holds a backup: use an empty folder"
  fi
  stamp=$(date -u +%Y%m%dT%H%M%SZ)
  for pair in "staging:$STAGING_REF" "production:$PRODUCTION_REF"; do
    which="${pair%%:*}"; ref="${pair#*:}"
    with_database "$ref" db dump --linked --role-only -f "$BACKUP_DIR/$which-$stamp-roles.sql"
    with_database "$ref" db dump --linked -f "$BACKUP_DIR/$which-$stamp-schema.sql"
    with_database "$ref" db dump --linked --data-only -f "$BACKUP_DIR/$which-$stamp-data.sql"
  done
  if real; then
    for f in "$BACKUP_DIR"/*-"$stamp"-*.sql; do
      [[ -s "$f" ]] || die "$f is empty"
      printf '%s  %s\n' "$(sha256_of "$f")" "$(basename "$f")" >> "$BACKUP_DIR/SHA256SUMS"
      ok "$(basename "$f") sha256 $(sha256_of "$f")"
    done
    state_set LAUNCH_BACKUP_DIR "$BACKUP_DIR"
    verify_backups
    [[ -n "$(state_get LAUNCH_FIRST_BACKUP_AT)" ]] || state_set LAUNCH_FIRST_BACKUP_AT "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  fi
  check_off "The folder is copied off this machine, encrypted, and the copy passes: shasum -a 256 -c SHA256SUMS"
  mark_done
fi

# ── 4 · Preview's settings (D-293, D-296) ──────────────────────────────────
# Variables only. The staging addresses are attached in stage 6, once release
# exists and has a READY build: Vercel refuses a branch's domain before that.
if begin "Preview: staging database, staging secrets, no real e-mail"; then
  say "Previews will serve the staging database, behind Vercel Authentication, and never send"
  say "e-mail (D-293). Their addresses come in stage 6, after the $STAGING_BRANCH branch exists."
  require_decision D-296 "protected staging addresses"
  if real; then
    lines=$(env_lines) || die "can't read the project's variables"
    shared=$(config_problems "$lines" | grep 'shared by production and preview' || true)
    [[ -z "$shared" ]] || die "$shared: split it by hand first, as this stage would change production's value too"
  fi
  authorise "configure preview" "Preview variables of $PROJECT_NAME, removing every preview Resend key and branch override of a guarded variable"
  if real; then
    while IFS=$'\t' read -r key targets branch _; do
      [[ -n "$key" && "$targets" == *preview* ]] || continue
      if [[ "$key" == RESEND_API_KEY ]]; then
        if [[ "$branch" == "*" ]]; then vercel_env_remove RESEND_API_KEY preview; else vercel_env_remove RESEND_API_KEY preview "$branch"; fi
      elif [[ "$GUARDED_KEYS" == *" $key "* && "$branch" != "*" ]]; then
        vercel_env_remove "$key" preview "$branch"
      fi
    done <<< "$lines"
  fi
  vercel_env HOA_ALLOW_UNSENT_EMAIL preview "1" plain
  vercel_env HOA_DOMAIN preview "$STAGING_DOMAIN" plain
  vercel_env MERCURIUS_EMAIL_DOMAINS preview "$EMAIL_DOMAINS" plain
  vercel_env MERCURIUS_HELP_EMAIL preview "help@$HOA_DOMAIN_VALUE" plain
  vercel_env MERCURIUS_STAFF_EMAIL preview "referrals@$HOA_DOMAIN_VALUE" plain
  vercel_env EMAIL_FROM preview "Mercurius HOA preview <no-reply@mail.$HOA_DOMAIN_VALUE>" plain
  # Turnstile's test keys always pass, on any hostname: previews are behind Vercel Authentication.
  vercel_env TURNSTILE_SITE_KEY preview "$TURNSTILE_TEST_SITE_KEY" plain
  vercel_env TURNSTILE_SECRET_KEY preview "$TURNSTILE_TEST_SECRET" plain
  vercel_env SUPABASE_URL preview "https://$STAGING_REF.supabase.co" plain
  # The secrets are set once per launch: what this launch already set is kept.
  rotate=""
  for name in PEOPLE_AUTH_SECRET STAFF_AUTH_SECRET; do kept_preview "$name" || rotate+="${rotate:+ }$name"; done
  if [[ -n "$rotate" ]]; then
    authorise "replace preview secrets" "${rotate// / and } for Preview"
    for name in $rotate; do
      vercel_env "$name" preview "$(dry || openssl rand -base64 32)" sensitive
      remember_preview "$name"
    done
  fi
  if ! kept_preview SUPABASE_SERVICE_ROLE_KEY; then
    authorise "new staging storage key" "a new named Supabase secret key for staging, as Preview's SUPABASE_SERVICE_ROLE_KEY"
    open_page "https://supabase.com/dashboard/project/$STAGING_REF/settings/api-keys"
    check_off "Staging's Secret keys list no $STAGING_STORAGE_KEY (if an earlier attempt left one, delete it first: it is being replaced)"
    step "Secret keys → New secret key → name $STAGING_STORAGE_KEY → copy it."
    ask_secret NEW_KEY "Paste it (hidden):"
    if real; then [[ "$NEW_KEY" == sb_secret_* ]] || die "that isn't a secret key (sb_secret_…)"; fi
    vercel_env SUPABASE_SERVICE_ROLE_KEY preview "$NEW_KEY" sensitive; unset NEW_KEY
    remember_preview SUPABASE_SERVICE_ROLE_KEY
  fi
  if ! kept_preview DATABASE_URL; then
    open_page "https://supabase.com/dashboard/project/$STAGING_REF?showConnect=true"
    step "Connect → Transaction pooler → copy the URI with staging's current password."
    ask_secret STAGING_URL "Staging DATABASE_URL (hidden):"
    if real; then url_for "$STAGING_REF" "$STAGING_URL" || die "that DATABASE_URL isn't staging's ($STAGING_REF)"; fi
    vercel_env DATABASE_URL preview "$STAGING_URL" sensitive; unset STAGING_URL
    remember_preview DATABASE_URL
  fi
  if real; then
    lines=$(env_lines) || die "can't read the project's variables"
    problems=$(config_problems "$lines")
    [[ -z "$problems" ]] || die "previews still aren't safe: $(printf '%s' "$problems" | paste -sd';' -)"
    ok "previews: one preview-wide entry per guarded variable, no Resend key, no branch override"
  fi
  require_all_deployments
  mark_done
fi

# ── 5 · migrate staging ────────────────────────────────────────────────────
if begin "Migrate staging to this commit's schema"; then
  verify_backups
  if real; then require_fixture_only "$STAGING_REF"; fi
  check_supabase_project "$STAGING_REF" "$STAGING_NAME"
  migration_inventory "$STAGING_REF"
  say "First the plan, changing nothing:"
  with_database "$STAGING_REF" db push --linked --dry-run
  authorise "migrate staging" "the staging database schema (supabase db push)"
  with_database "$STAGING_REF" db push --linked
  dry || migration_inventory "$STAGING_REF" exact
  mark_done
fi

# ── 6 · staging: release, its build, its addresses, acceptance (D-296) ──────
if begin "Staging: the approved commit on $STAGING_BRANCH, its addresses, acceptance"; then
  require_decision D-296 "protected staging addresses"
  # Stage 5's result still holds: staging has exactly this commit's schema.
  if real; then migration_inventory "$STAGING_REF" exact; fi
  # 1. The branch, at exactly the approved commit, under its own phrase.
  at=""
  if real; then at=$(release_sha) || die "can't read the $STAGING_BRANCH branch from GitHub"; fi
  if [[ -n "$at" && "$at" == "$APPROVED_SHA" ]]; then
    ok "$STAGING_BRANCH is already at the approved commit"
  else
    if real; then
      if [[ -z "$at" ]]; then note "$STAGING_BRANCH doesn't exist on GitHub yet"; else note "$STAGING_BRANCH is at $at"; fi
      require_push_destination
    fi
    say "Vercel builds a Preview of whatever $STAGING_BRANCH holds, behind Vercel Authentication."
    authorise "push release" "GitHub's $STAGING_BRANCH branch, set to the approved commit (never forced), and its Preview build"
    if dry; then note "(dry run) would run: git push origin $APPROVED_SHA:refs/heads/$STAGING_BRANCH"
    else
      git push origin "$APPROVED_SHA:refs/heads/$STAGING_BRANCH" \
        || die "git refused to move $STAGING_BRANCH to the approved commit (it is never forced): ask before changing $STAGING_BRANCH by hand"
      at=$(release_sha) || die "can't read the $STAGING_BRANCH branch back from GitHub"
      [[ "$at" == "$APPROVED_SHA" ]] || die "$STAGING_BRANCH reads ${at:-missing} on GitHub, not the approved $APPROVED_SHA"
      ok "$STAGING_BRANCH is at the approved commit, read back from GitHub"
    fi
  fi
  # 2. Its Preview build, READY, before any address points at it. Vercel may not
  # start one: it didn't when release first held a commit main had already built
  # (2026-12-15). Then it's asked for from the branch, never by a new commit.
  open_page "https://vercel.com/$TEAM_SLUG/$PROJECT_NAME/deployments"
  built=""; told=""
  for (( i = 1; i <= 10; i++ )); do
    pause "Its Preview deployment of ${APPROVED_SHA:0:12} from $STAGING_BRANCH is Ready? Press Enter and it's read back."
    dry && break
    build=$(release_build) || die "can't list $PROJECT_NAME's deployments"
    read -r kind id st <<< "$build"
    case "$kind" in
      READY) built="$id"; break ;;
      PENDING) note "no READY Preview deployment of the approved commit from $STAGING_BRANCH yet: $id is $st" ;;
      FAILED) die "$id, the Preview build of the approved commit from $STAGING_BRANCH, is $st: look at its build log in Vercel, then resume" ;;
      *)
        note "no Preview deployment of the approved commit from $STAGING_BRANCH: Vercel hasn't started one"
        if [[ -z "$told" ]]; then
          say "Vercel may not build a commit again for a new branch once main has built it. Ask it to, from the branch:"
          open_page "https://vercel.com/$TEAM_SLUG/$PROJECT_NAME/deployments"
          step "Deployments → Create Deployment → Git reference: $STAGING_BRANCH → Create Deployment. Wait for Ready."
          step "Not a new commit on $STAGING_BRANCH: it wouldn't be the approved one."
          told=1
        fi ;;
    esac
  done
  if real; then
    [[ -n "$built" ]] || die "no READY Preview deployment of the approved commit from $STAGING_BRANCH: look at its build log in Vercel, then resume"
    ok "$built: a READY Preview deployment of the approved commit from $STAGING_BRANCH"
  fi
  # 3. The three addresses, on Preview for release only.
  attached=missing
  if real; then attached=$(staging_domains) || die "a staging address is attached the wrong way"; fi
  if [[ "$attached" == attached ]]; then
    ok "the three staging addresses are already on Preview for $STAGING_BRANCH only"
  else
    authorise "attach staging domains" "three domains on $PROJECT_NAME: ${STAGING_HOSTS[*]}, on Preview for $STAGING_BRANCH only"
    open_page "https://vercel.com/$TEAM_SLUG/$PROJECT_NAME/settings/domains"
    for host in "${STAGING_HOSTS[@]}"; do
      step "Add Domain → $host → Preview → Git branch $STAGING_BRANCH. Save."
    done
    pause "All three show Valid Configuration? Press Enter and they're read back from Vercel."
    if real; then
      attached=$(staging_domains) || die "a staging address is attached the wrong way"
      [[ "$attached" == attached ]] || die "not all three staging addresses are attached on Preview for $STAGING_BRANCH"
      ok "the three staging addresses are on Preview for $STAGING_BRANCH only, read back"
    fi
  fi
  # 4. One deployment behind all three, the approved one, refusing signed-out visitors.
  deployment="-"; config="-"; url="-"
  if real; then
    for (( i = 1; ; i++ )); do
      staging_assigned && break
      (( i <= 10 )) || die "the staging addresses still don't all serve one deployment"
      note "Vercel hasn't pointed every staging address at one deployment yet."
      open_page "https://vercel.com/$TEAM_SLUG/$PROJECT_NAME/${built#dpl_}"
      step "On $built: ⋯ → Redeploy (build cache unticked). Wait for Ready."
      pause "Ready? Press Enter and the addresses are read back."
    done
    served=$(require_serving preview "$STAGING_BRANCH" "${STAGING_HOSTS[@]}") || die "staging doesn't serve the approved commit"
    read -r deployment url config <<< "$served"
    require_protected "${STAGING_HOSTS[@]}" "https://$url/"
    demo=$(sb_api READ "$STAGING_REF" "select count(*)::int as n from public.association where subdomain = 'heronreach-demo' and demo" | json 'o[0].n') \
      || die "can't read staging's Associations"
    [[ "$demo" == 1 ]] || die "Heron Reach isn't in staging as a demo: see runbook § Demo"
  fi
  # 5. Acceptance, signed in.
  say "Staging needs its own people: a staff login made by the script, then a demo Manager it invites."
  bootstrap_staff "$STAGING_REF" staging LAUNCH_STAGING_STAFF
  open_page "https://staff.$STAGING_DOMAIN/"
  step "Sign in, set up your authenticator, then Heron Reach (demo) → invite the demo Manager at their own Mercurius address."
  note "Previews send no e-mail: the invitation link is in the deployment's runtime log, under [e-mail]."
  say "Signed in to Vercel, on deployment $deployment, check each (runbook § Staging acceptance):"
  check_off "app.$STAGING_DOMAIN and staff.$STAGING_DOMAIN show their sign-in pages, and each asks for an authenticator code"
  check_off "heronreach-demo.$STAGING_DOMAIN is marked \"Demonstration: not a real association\" and noindex"
  check_off "As the demo Manager, a file uploads, keeps and downloads (Storage with the new secret key)"
  check_off "A missing file shows as missing; nothing in the logs says Storage refused"
  check_off "The invitation was kept as a copy, not sent: the deployment log shows [e-mail]"
  if real; then
    require_still_serving preview "$STAGING_BRANCH" "$deployment" "$config" "${STAGING_HOSTS[@]}"
    state_set LAUNCH_STAGING_DEPLOYMENT "$deployment"
    state_set LAUNCH_STAGING_CONFIG "$config"
  fi
  mark_done
fi

# ── 7 · migrate production ─────────────────────────────────────────────────
if begin "Migrate production to this commit's schema"; then
  say "Offered only while staging still serves the accepted deployment, on this schema."
  if real; then
    require_still_serving preview "$STAGING_BRANCH" "$(state_get LAUNCH_STAGING_DEPLOYMENT)" "$(state_get LAUNCH_STAGING_CONFIG)" "${STAGING_HOSTS[@]}"
    migration_inventory "$STAGING_REF" exact
    require_fixture_only "$PRODUCTION_REF"
  fi
  verify_backups
  require_quiet_hour
  say "Production is behind Vercel Authentication: until stage 13, only team members and the"
  say "13:00 UTC digest reach the old code on the new schema (runbook § Migration order)."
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
  authorise "attach domains" "$PROJECT_NAME's production domains, HOA_DOMAIN and MERCURIUS_EMAIL_DOMAINS"
  open_page "https://vercel.com/$TEAM_SLUG/$PROJECT_NAME/settings/domains"
  for host in "${PRODUCTION_ALIASES[@]}"; do
    step "Add Domain → $host → Production, no redirect. Save."
  done
  pause "All three valid? Press Enter and they're read back from Vercel."
  if real; then
    domains=$(vercel_get "/v9/projects/$PROJECT_ID/domains" | json 'o.domains.map(d => d.name + " " + (d.gitBranch||"-")).join("\n")') || die "can't read the domains"
    for host in "${PRODUCTION_ALIASES[@]}"; do
      grep -qxF "$host -" <<< "$domains" || die "$host isn't a production domain of $PROJECT_NAME"
    done
    for host in "${RESERVED_HOSTS[@]}"; do
      grep -qxF "$host" < <(cut -d' ' -f1 <<< "$domains") && die "$host is attached: it is reserved (D-291)"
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
  if real; then
    lines=$(env_lines) || die "can't read the project's variables"
    [[ -z "$(config_problems "$lines")" ]] || die "previews aren't safe any more: $(config_problems "$lines" | paste -sd';' -)"
    ok "still no Resend key on any preview"
  fi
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
  if real; then url_for "$PRODUCTION_REF" "$PRODUCTION_URL" || die "that DATABASE_URL isn't production's ($PRODUCTION_REF)"; fi
  vercel_env DATABASE_URL production "$PRODUCTION_URL" sensitive; unset PRODUCTION_URL
  # shellcheck disable=SC2034 # read through ${!var} in with_database
  DB_PASSWORD_PRODUCTION=""
  mark_done
fi

# ── 13 · production deployment of this commit ──────────────────────────────
if begin "Production deployment: this commit, with these variables"; then
  say "Variables reach only deployments built after they were set."
  require_quiet_hour
  authorise "redeploy production" "a new production deployment of the approved commit"
  open_page "https://vercel.com/$TEAM_SLUG/$PROJECT_NAME/deployments"
  step "The Production deployment of $APPROVED_SHA → ⋯ → Redeploy (build cache unticked). Wait for Ready."
  note "If main has moved past the approved commit, stop: the founder approves the new one first."
  pause "Ready? Press Enter and what each production address serves is read back from Vercel."
  deployment="-"
  if real; then
    served=$(require_serving production "$PRODUCTION_BRANCH" "${PRODUCTION_ALIASES[@]}") || die "production doesn't serve the approved commit"
    read -r deployment url config <<< "$served"
    state_set LAUNCH_PRODUCTION_DEPLOYMENT "$deployment"
    state_set LAUNCH_PRODUCTION_CONFIG "$config"
    require_protected "app.$HOA_DOMAIN_VALUE" "staff.$HOA_DOMAIN_VALUE" "heronreach-demo.$HOA_DOMAIN_VALUE" \
                      "no-such-association.$HOA_DOMAIN_VALUE" "https://$url/"
  fi
  mark_done "$deployment"
fi

# ── 14 · first staff login, then the presenter (D-247, D-150, D-292) ────────
if begin "First staff login, then the presenter"; then
  say "npm run staff:add makes the first staff login only, and refuses once one can sign in."
  if real; then
    require_still_serving production "$PRODUCTION_BRANCH" "$(state_get LAUNCH_PRODUCTION_DEPLOYMENT)" "$(state_get LAUNCH_PRODUCTION_CONFIG)" "${PRODUCTION_ALIASES[@]}"
  fi
  bootstrap_staff "$PRODUCTION_REF" production LAUNCH_FIRST_STAFF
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
    require_still_serving production "$PRODUCTION_BRANCH" "$deployment" "$(state_get LAUNCH_PRODUCTION_CONFIG)" "${PRODUCTION_ALIASES[@]}"
  fi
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
  if real; then
    require_still_serving production "$PRODUCTION_BRANCH" "$deployment" "$(state_get LAUNCH_PRODUCTION_CONFIG)" "${PRODUCTION_ALIASES[@]}"
    accepted=$(date -u +%Y-%m-%dT%H:%M:%SZ)
    state_set LAUNCH_ACCEPTED_AT "$accepted"
    state_set LAUNCH_ACCEPTED_EPOCH "$(date -u +%s)"
    say "If the founder accepts, they post this line, alone, as a new comment on #75:"
    printf '\n    %s\n\n' "$(receipt_line "$deployment" "$accepted")"
    note "It is good for $ACCEPTANCE_MAX_HOURS hours. A later LAUNCH-REVOKE line from the founder withdraws it."
  fi
  mark_done "$deployment"
fi

# ── 16 · retire the setup keys (separate operations) ───────────────────────
if begin "Retire the legacy Supabase keys"; then
  say "Only while the accepted deployments still run on the new secret keys. Each project has its own phrase."
  say "Rotating the JWT signing key and deleting keys are not part of this: see the runbook."
  if real; then
    require_still_serving production "$PRODUCTION_BRANCH" "$(state_get LAUNCH_PRODUCTION_DEPLOYMENT)" "$(state_get LAUNCH_PRODUCTION_CONFIG)" "${PRODUCTION_ALIASES[@]}"
    require_still_serving preview "$STAGING_BRANCH" "$(state_get LAUNCH_STAGING_DEPLOYMENT)" "$(state_get LAUNCH_STAGING_CONFIG)" "${STAGING_HOSTS[@]}"
  fi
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
  config=$(state_get LAUNCH_PRODUCTION_CONFIG)
  accepted=$(state_get LAUNCH_ACCEPTED_AT)
  say "Only with the founder's receipt on #75 for deployment $deployment and commit $APPROVED_SHA."
  if real; then
    age=$(( $(date -u +%s) - $(state_get LAUNCH_ACCEPTED_EPOCH) ))
    (( age < ACCEPTANCE_MAX_HOURS * 3600 )) || die "the security acceptance is older than $ACCEPTANCE_MAX_HOURS hours: redo stage 15"
    require_still_serving production "$PRODUCTION_BRANCH" "$deployment" "$config" "${PRODUCTION_ALIASES[@]}"
    staging_generated=$(deployment_facts "$(state_get LAUNCH_STAGING_DEPLOYMENT)" | awk '{ print $8 }') || die "can't read the staging deployment"
    production_generated=$(deployment_facts "$deployment" | awk '{ print $8 }') || die "can't read the production deployment"
    bypass=$(bypass_problems)
    [[ -z "$bypass" ]] || die "$bypass"
  fi
  require_all_deployments
  ask COMMENT_URL "The founder's receipt comment on #75 (its URL):" "https://github\\.com/${REPO//./\\.}/issues/75#issuecomment-[0-9]+"
  if real; then check_receipt "${COMMENT_URL##*-}" "$deployment" "$accepted"; fi
  check_off "Deployment Protection Exceptions still list no domain, and no shareable link is active"
  authorise "open production" "Vercel Authentication to Standard Protection: production domains become public. If any check afterwards fails, this script switches straight back to All Deployments"
  open_page "https://vercel.com/$TEAM_SLUG/$PROJECT_NAME/settings/deployment-protection"
  step "Vercel Authentication → Standard Protection → Save. Not off, not the legacy Standard: previews stay protected."
  pause "Saved? Press Enter and everything is read back."
  if real; then
    if ! ( post_open_checks "$deployment" "$config" "$staging_generated" "$production_generated" ); then
      restore_all_deployments
      die "opening failed a check and was rolled back to All Deployments: nothing is public"
    fi
    ok "open: production domains public, previews and generated addresses still protected"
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
