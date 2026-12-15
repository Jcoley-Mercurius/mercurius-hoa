#!/usr/bin/env bash
#
# Checks scripts/launch-wizard.sh without touching any service: every outside
# tool (npx/vercel, supabase, curl, browsers) is a stub that logs its calls.
#
#   bash scripts/launch-wizard.test.sh
#
# Run from the repository root. It never writes .env.launch.

set -euo pipefail

root=$(pwd)
[[ -f scripts/launch-wizard.sh ]] || { echo "Run from the repository root."; exit 2; }
[[ -e .env.launch ]] && { echo "A real .env.launch exists; move it aside first."; exit 2; }

stubs=$(mktemp -d)
log="$stubs/calls.log"
trap 'rm -rf "$stubs"' EXIT
: > "$log"

stub() { printf '#!/usr/bin/env bash\n%s\n' "$2" > "$stubs/$1"; chmod +x "$stubs/$1"; }
stub npx 'echo "npx $*" >> "'"$log"'"; case "$*" in *whoami*) echo tester ;; *"env ls"*) printf "> header\n\n HOA_DOMAIN Encrypted Production\n" ;; esac'
stub supabase 'echo "supabase $*" >> "'"$log"'"; case "$*" in *api-keys*) echo "[{\"name\": \"anon\", \"type\": \"legacy\"}]" ;; esac'
stub curl 'echo "curl $*" >> "'"$log"'"; case "$*" in *dns-json*) echo "{\"Answer\":[{\"data\":\"ns1.vercel-dns.com.\"}]}" ;; *http_code*) printf 404 ;; esac'
for opener in wslview explorer.exe xdg-open open; do stub "$opener" 'echo "OPENED $*" >> "'"$log"'"'; done

failures=0
check() { if grep -qE -- "$2" "$3"; then echo "  ok   $1"; else echo "  FAIL $1"; failures=$((failures + 1)); fi; }
absent() { if grep -qE -- "$2" "$3"; then echo "  FAIL $1"; failures=$((failures + 1)); else echo "  ok   $1"; fi; }

echo "preflight:"
out="$stubs/preflight.out"
yes '' | PATH="$stubs:$PATH" bash scripts/launch-wizard.sh --preflight > "$out" 2>&1 || true
check "reads the project's variables by id" "env ls --project prj_dM7Ui47EBd4jzXwKvkHFDKw3AkAq" "$log"
check "lists Supabase key names for both projects" "api-keys --project-ref sgotjfitvwjkgffpyyre" "$log"
check "stops after the preflight" "Setup complete" "$out"
absent "changes nothing" "env add|env rm|db push|link|OPENED" "$log"
absent "never reaches stage 2" "Stage 2/" "$out"

echo "dry run:"
: > "$log"
out="$stubs/dry.out"
yes y | PATH="$stubs:$PATH" bash scripts/launch-wizard.sh --dry-run > "$out" 2>&1 || true
check "walks all eleven stages" "Stage 11/11" "$out"
check "finishes cleanly" "Setup complete" "$out"
absent "never stops partway" "Stopped in stage" "$out"
check "names every authorisation phrase" "would ask you to type: open production" "$out"
for planned in "HOA_DOMAIN → production" "HOA_DOMAIN → preview" "MERCURIUS_EMAIL_DOMAINS → production" \
               "MERCURIUS_HELP_EMAIL → preview" "MERCURIUS_STAFF_EMAIL → production" \
               "RESEND_API_KEY → production \(sensitive\)" "HOA_ALLOW_UNSENT_EMAIL → preview" \
               "TURNSTILE_SECRET_KEY → preview \(sensitive\)" "PEOPLE_AUTH_SECRET → production \(sensitive\)" \
               "CRON_SECRET → production \(sensitive\)" "SUPABASE_SERVICE_ROLE_KEY → preview \(sensitive\)" \
               "DATABASE_URL → production \(sensitive\)"; do
  check "plans $planned" "would set $planned" "$out"
done
check "removes the preview Resend key" "would remove RESEND_API_KEY from preview" "$out"
absent "never plans RESEND_API_KEY for preview" "would set RESEND_API_KEY → preview" "$out"
absent "never plans VERCEL_API_TOKEN (D-290)" "VERCEL_API_TOKEN" "$out"
absent "calls no mutating tool" "env add|env rm|db push|supabase link|OPENED" "$log"
absent "prints no secret value" "\by\b.*sensitive|sb_secret|re_[A-Za-z0-9]" "$out"
[[ -e .env.launch ]] && { echo "  FAIL wrote .env.launch"; failures=$((failures + 1)); } || echo "  ok   writes no .env.launch"

echo "resume:"
out="$stubs/resume.out"
yes y | PATH="$stubs:$PATH" bash scripts/launch-wizard.sh --dry-run --stage 9 > "$out" 2>&1 || true
check "passes over stages before --stage" "Before --stage 9: skipped" "$out"
absent "plans nothing from skipped stages" "would set HOA_DOMAIN" "$out"
check "still runs stage 9" "would ask you to type: redeploy production" "$out"

echo "safety:"
out="$stubs/trace.out"
PATH="$stubs:$PATH" bash -x scripts/launch-wizard.sh --preflight > "$out" 2>&1 < /dev/null || true
check "refuses to run traced" "Refusing to run with shell tracing" "$out"
out="$stubs/shared.out"
# Only the function under test: a shared mailbox is never a login (D-292).
if bash -c 'source <(sed -n "/^SHARED_ADDRESSES=/p;/^is_shared_address() {/,/^}/p" scripts/launch-wizard.sh)
            is_shared_address Referrals@mercuriuscommunities.com && ! is_shared_address jcoley@mercuriuscommunities.com'; then
  echo "  ok   treats shared mailboxes as never logins"
else
  echo "  FAIL treats shared mailboxes as never logins"; failures=$((failures + 1))
fi

cd "$root"
if (( failures )); then echo "$failures failed"; exit 1; fi
echo "all passed"
