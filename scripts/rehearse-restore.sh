#!/usr/bin/env bash
# Rehearses recovering Mercurius HOA into an empty Supabase project (HOA-LAUNCH-003C, #209).
#
#   bash scripts/rehearse-restore.sh
#
# Local only. It starts two throwaway Supabase stacks of its own, never the
# development stack: a source holding the Heron Reach seed, and an empty target.
# It backs up the source, restores into the target as docs/launch/recovery.md
# describes, and compares the two. It takes no address, project ref or
# credential, so it can't reach a hosted project. It removes both stacks at the end.
set -euo pipefail
cd "$(dirname "$0")/.."

WORK=$(mktemp -d)
BACKUP="$WORK/backup"
SOURCE_ID=hoa-restore-source TARGET_ID=hoa-restore-target
SOURCE_DB=postgresql://postgres:postgres@127.0.0.1:55422/postgres
TARGET_DB=postgresql://postgres:postgres@127.0.0.1:56422/postgres
SOURCE_API=http://127.0.0.1:55421 TARGET_API=http://127.0.0.1:56421
SUPABASE="$PWD/node_modules/.bin/supabase"

say() { printf '\n== %s\n' "$*"; }
ok() { printf '   ok: %s\n' "$*"; }
die() { printf '   FAILED: %s\n' "$*" >&2; exit 1; }

stack() { "$SUPABASE" --workdir "$WORK/$1" "${@:2}"; }
finish() {
  for id in "$SOURCE_ID" "$TARGET_ID"; do
    [[ -d "$WORK/$id" ]] && stack "$id" stop --no-backup >/dev/null 2>&1 || true
  done
  rm -rf "$WORK"
}
trap finish EXIT

# prepare ID API_PORT DB_PORT SHADOW_PORT: a project folder of its own, on its own ports.
prepare() {
  mkdir -p "$WORK/$1/supabase/migrations"
  sed -e "s/^project_id = .*/project_id = \"$1\"/" -e "s/54421/$2/" -e "s/54422/$3/" -e "s/54420/$4/" \
    supabase/config.toml > "$WORK/$1/supabase/config.toml"
}

# sql ID ARGS…: psql inside that stack's database, as postgres, which isn't a superuser (as on Supabase).
sql() { docker exec -i "supabase_db_$1" psql -h 127.0.0.1 -U postgres -d postgres -v ON_ERROR_STOP=1 -qAt "${@:2}"; }

# Exact row counts of every table the app owns, and of Storage's two.
counts() {
  sql "$1" <<'SQL'
select format('select %L, count(*) from %I.%I;', schemaname || '.' || tablename, schemaname, tablename)
from pg_tables
where schemaname in ('public', 'people', 'staff', 'staff_console', 'mercurius')
   or (schemaname = 'storage' and tablename in ('buckets', 'objects'))
order by 1 \gexec
SQL
}

# A checksum of every row's contents, table by table. Putting the files back rewrites Storage's own
# timestamps and version on storage.objects, so there only what identifies the file is compared.
contents() {
  sql "$1" <<'SQL'
set timezone = 'UTC';
select format('select %L, md5(coalesce(string_agg(md5(t::text), %L order by md5(t::text)), %L)) from %I.%I t;', schemaname || '.' || tablename, '', '', schemaname, tablename)
from pg_tables
where schemaname in ('public', 'people', 'staff', 'staff_console', 'mercurius')
   or (schemaname = 'storage' and tablename = 'buckets')
order by 1 \gexec
select 'storage.objects', md5(string_agg(concat_ws('|', bucket_id, name, metadata->>'size', metadata->>'mimetype', metadata->>'eTag'), ',' order by bucket_id, name)) from storage.objects;
SQL
}

# Everything that makes the schema behave or decides who may do what. For Storage, whose schema is Supabase's
# own, only what the app adds or relies on: policies, triggers and row-level security.
shape() {
  sql "$1" <<'SQL' | LC_ALL=C sort
create temp view ours as select oid, nspname from pg_namespace where nspname in ('public', 'people', 'staff', 'staff_console', 'mercurius');
create temp view ours_and_storage as select * from ours union all select oid, nspname from pg_namespace where nspname = 'storage';
select 'schema', nspname, pg_get_userbyid(nspowner) from pg_namespace where oid in (select oid from ours);
select 'relation', c.oid::regclass, c.relkind, pg_get_userbyid(c.relowner), c.relrowsecurity, c.relforcerowsecurity, c.reloptions, c.relpersistence from pg_class c join ours_and_storage n on n.oid = c.relnamespace where c.relkind in ('r', 'p', 'v', 'm');
select 'view', c.oid::regclass, md5(pg_get_viewdef(c.oid)) from pg_class c join ours n on n.oid = c.relnamespace where c.relkind in ('v', 'm');
select 'column', c.oid::regclass, a.attname, format_type(a.atttypid, a.atttypmod), a.attnotnull, a.attidentity, a.attgenerated, regexp_replace(pg_get_expr(d.adbin, d.adrelid), '\s+', ' ', 'g') from pg_attribute a join pg_class c on c.oid = a.attrelid join ours n on n.oid = c.relnamespace left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum where a.attnum > 0 and not a.attisdropped and c.relkind in ('r', 'p', 'v', 'm', 'c');
select 'policy', schemaname, tablename, policyname, permissive, cmd, roles, md5(coalesce(qual, '')), md5(coalesce(with_check, '')) from pg_policies where schemaname in (select nspname from ours_and_storage);
select 'function', p.oid::regprocedure, pg_get_userbyid(p.proowner), p.prosecdef, p.proconfig, md5(case when p.prokind = 'a' then '' else pg_get_functiondef(p.oid) end) from pg_proc p join ours n on n.oid = p.pronamespace;
select 'trigger', t.tgrelid::regclass, t.tgname, t.tgenabled, pg_get_triggerdef(t.oid) from pg_trigger t join pg_class c on c.oid = t.tgrelid join ours_and_storage n on n.oid = c.relnamespace where not t.tgisinternal;
select 'sequence', schemaname, sequencename, last_value from pg_sequences where schemaname in (select nspname from ours);
select 'constraint', c.conrelid::regclass, c.conname, c.convalidated, regexp_replace(pg_get_constraintdef(c.oid), '\s+', ' ', 'g') from pg_constraint c join ours n on n.oid = c.connamespace;
select 'index', schemaname, indexname, indexdef from pg_indexes where schemaname in (select nspname from ours);
select 'type', t.oid::regtype, t.typtype, (select string_agg(e.enumlabel, ',' order by e.enumsortorder) from pg_enum e where e.enumtypid = t.oid) from pg_type t join ours n on n.oid = t.typnamespace where t.typtype in ('e', 'd', 'r');
select 'extension', extname, extnamespace::regnamespace from pg_extension;
select 'grant on schema', n.nspname, g.grantee::regrole, g.privilege_type, g.is_grantable from pg_namespace n, aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) g where n.oid in (select oid from ours);
select 'grant on relation', c.oid::regclass, g.grantee::regrole, g.privilege_type, g.is_grantable from pg_class c join ours n on n.oid = c.relnamespace, aclexplode(coalesce(c.relacl, acldefault(case when c.relkind = 'S' then 's'::"char" else 'r'::"char" end, c.relowner))) g where c.relkind in ('r', 'p', 'v', 'm', 'S');
select 'grant on column', c.oid::regclass, a.attname, g.grantee::regrole, g.privilege_type from pg_attribute a join pg_class c on c.oid = a.attrelid join ours n on n.oid = c.relnamespace, aclexplode(a.attacl) g;
select 'grant on function', p.oid::regprocedure, g.grantee::regrole, g.privilege_type from pg_proc p join ours n on n.oid = p.pronamespace, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) g;
select 'default grant', d.defaclrole::regrole, d.defaclnamespace::regnamespace, d.defaclobjtype, g.grantee::regrole, g.privilege_type from pg_default_acl d, aclexplode(d.defaclacl) g where d.defaclnamespace in (select oid from ours);
select 'role', rolname, rolsuper, rolinherit, rolcreaterole, rolcreatedb, rolcanlogin, rolreplication, rolbypassrls, rolconfig from pg_roles where rolname like 'hoa\_%';
select 'member', r.rolname, m.rolname, bool_or(a.set_option), bool_or(a.inherit_option) from pg_auth_members a join pg_roles r on r.oid = a.roleid join pg_roles m on m.oid = a.member where r.rolname like 'hoa\_%' group by 2, 3;
SQL
}

# The throwaway stack's own local key. `supabase status` leaves it out, because config.toml turns the API off.
service_key() { docker exec "supabase_storage_$1" printenv SERVICE_KEY; }

# --------------------------------------------------------------------------
say "Source: a project with the migrations and the Heron Reach seed"
prepare "$SOURCE_ID" 55421 55422 55420
cp supabase/migrations/*.sql "$WORK/$SOURCE_ID/supabase/migrations/"
stack "$SOURCE_ID" start >/dev/null 2>&1 || die "the source stack didn't start"
SOURCE_KEY=$(service_key "$SOURCE_ID")
DATABASE_URL=$SOURCE_DB SUPABASE_URL=$SOURCE_API SUPABASE_SERVICE_ROLE_KEY=$SOURCE_KEY npm run -s seed
# The seed leaves nothing in quarantine, so add one upload there: no row of the app's names it.
printf '%%PDF-1.4 rehearsal' | curl -sSf -o /dev/null -X POST -H "Authorization: Bearer $SOURCE_KEY" -H "apikey: $SOURCE_KEY" \
  -H "Content-Type: application/pdf" --data-binary @- "$SOURCE_API/storage/v1/object/quarantine/rehearsal/upload.pdf"
counts "$SOURCE_ID" > "$WORK/source.counts"
contents "$SOURCE_ID" > "$WORK/source.contents"
shape "$SOURCE_ID" > "$WORK/source.shape"
ok "$(wc -l < "$WORK/source.counts") tables, $(sql "$SOURCE_ID" -c 'select count(*) from storage.objects') objects"

# --------------------------------------------------------------------------
say "Back up: roles, schema, data, migration history, Storage triggers, Storage files, checksums"
started=$(date +%s)
mkdir -p "$BACKUP/files"
dump() { "$SUPABASE" db dump --db-url "$SOURCE_DB" "$@" >/dev/null 2>&1 || die "db dump $* failed"; }
dump --role-only -f "$BACKUP/roles.sql"
dump -f "$BACKUP/schema.sql"
dump --data-only --use-copy -x storage.buckets_vectors -x storage.vector_indexes -f "$BACKUP/data.sql"
dump --schema supabase_migrations -f "$BACKUP/history-schema.sql"
dump --schema supabase_migrations --data-only --use-copy -f "$BACKUP/history-data.sql"
# No dump holds the app's own triggers on Storage's tables, because Supabase leaves the storage schema out.
sql "$SOURCE_ID" -c "select pg_get_triggerdef(t.oid) || ';' from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_proc p on p.oid = t.tgfoid where not t.tgisinternal and c.relnamespace = 'storage'::regnamespace and p.pronamespace = 'public'::regnamespace order by t.tgname" > "$BACKUP/storage-triggers.sql"
[[ -s "$BACKUP/storage-triggers.sql" ]] || die "found no Storage triggers to back up"
sql "$SOURCE_ID" -F $'\t' -c "select bucket_id, name, coalesce(metadata->>'mimetype', 'application/octet-stream') from storage.objects order by 1, 2" > "$BACKUP/objects.tsv"
while IFS=$'\t' read -r bucket name _; do
  mkdir -p "$BACKUP/files/$bucket/$(dirname "$name")"
  curl -sSf -H "Authorization: Bearer $SOURCE_KEY" -H "apikey: $SOURCE_KEY" -o "$BACKUP/files/$bucket/$name" "$SOURCE_API/storage/v1/object/$bucket/$name"
done < "$BACKUP/objects.tsv"
(cd "$BACKUP" && find . -type f -print0 | sort -z | xargs -0 sha256sum) > "$WORK/SHA256SUMS"
mv "$WORK/SHA256SUMS" "$BACKUP/SHA256SUMS"
ok "$(wc -l < "$BACKUP/SHA256SUMS") files, $(du -sh "$BACKUP" | cut -f1), in $(( $(date +%s) - started )) s"
stack "$SOURCE_ID" stop --no-backup >/dev/null 2>&1

# --------------------------------------------------------------------------
say "Target: an empty project"
prepare "$TARGET_ID" 56421 56422 56420
stack "$TARGET_ID" start >/dev/null 2>&1 || die "the target stack didn't start"
TARGET_KEY=$(service_key "$TARGET_ID")
[[ -z "$(sql "$TARGET_ID" -c "select 1 from pg_roles where rolname like 'hoa_%'")" ]] || die "the target isn't empty"
started=$(date +%s)
(cd "$BACKUP" && sha256sum --quiet -c SHA256SUMS) || die "the backup doesn't match its checksums"
ok "empty, and the backup matches its checksums"

say "1. The app's own roles, not the whole roles dump (#209, gap 3)"
# Tried and rolled back, to record whether this target would take it. Nothing below relies on it.
if { echo "begin;"; cat "$BACKUP/roles.sql"; echo "rollback;"; } | sql "$TARGET_ID" > "$WORK/roles.out" 2>&1; then
  ok "note: this target would have taken the whole roles dump"
else
  ok "note: this target refuses the whole roles dump: $(grep -m1 ERROR "$WORK/roles.out")"
fi
[[ -z "$(sql "$TARGET_ID" -c "select 1 from pg_roles where rolname like 'hoa_%'")" ]] || die "the probe wasn't rolled back"
sql "$TARGET_ID" --single-transaction <<'SQL'
do $$
declare r text;
begin
  foreach r in array array['hoa_app', 'hoa_people_auth', 'hoa_staff', 'hoa_staff_auth'] loop
    if not exists (select 1 from pg_roles where rolname = r) then execute format('create role %I nologin', r); end if;
    execute format('grant %I to postgres', r); -- gap 1: memberships aren't in any dump
  end loop;
end $$;
-- A new Supabase project gives its public API roles every new table, sequence and function in public. The first
-- migration takes that away before it creates any, and no dump says so. Without this the restore hands it back.
alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated, service_role;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated, service_role;
alter default privileges for role postgres in schema public revoke all on functions from anon, authenticated, service_role, public;
SQL
grep -qiE "grant \"?hoa_[a-z_]+\"? to" "$BACKUP/roles.sql" "$BACKUP/schema.sql" && die "the dumps now hold the memberships: simplify step 1"
ok "four roles, each granted to postgres; nothing new in public goes to the public API roles"

say "2. Schema and data, in one transaction, with triggers off"
{ cat "$BACKUP/schema.sql"; echo "set session_replication_role = replica;"; cat "$BACKUP/data.sql"; } \
  | sql "$TARGET_ID" --single-transaction > "$WORK/restore.out" 2>&1 || { grep -m5 -E "ERROR|FATAL" "$WORK/restore.out" >&2; die "schema and data"; }
ok "restored"

say "3. Migration history (#209, gap 2)"
cat "$BACKUP/history-schema.sql" "$BACKUP/history-data.sql" | sql "$TARGET_ID" --single-transaction > "$WORK/history.out" 2>&1 \
  || { grep -m5 -E "ERROR|FATAL" "$WORK/history.out" >&2; die "migration history"; }
cp supabase/migrations/*.sql "$WORK/$TARGET_ID/supabase/migrations/"
pending=$(stack "$TARGET_ID" db push --dry-run --db-url "$TARGET_DB" 2>&1) || die "db push --dry-run: $pending"
grep -qi "up to date" <<< "$pending" || die "migrations would run again: $pending"
ok "$(sql "$TARGET_ID" -c 'select count(*) from supabase_migrations.schema_migrations') migrations recorded; a push would run none"

say "4. Storage files (#209, gap 4)"
while IFS=$'\t' read -r bucket name type; do
  curl -sSf -o /dev/null -X POST -H "Authorization: Bearer $TARGET_KEY" -H "apikey: $TARGET_KEY" -H "x-upsert: true" -H "Content-Type: $type" \
    --data-binary "@$BACKUP/files/$bucket/$name" "$TARGET_API/storage/v1/object/$bucket/$name"
done < "$BACKUP/objects.tsv"
ok "$(wc -l < "$BACKUP/objects.tsv") files put back over their restored rows"

say "5. The triggers that keep every record, after the files (they refuse a file being replaced)"
sql "$TARGET_ID" --single-transaction < "$BACKUP/storage-triggers.sql" > "$WORK/triggers.out" 2>&1 || die "$(cat "$WORK/triggers.out")"
ok "$(wc -l < "$BACKUP/storage-triggers.sql") triggers put back"
printf '   restored in %s s\n' "$(( $(date +%s) - started ))"

# --------------------------------------------------------------------------
say "Check: the target is the source"
counts "$TARGET_ID" > "$WORK/target.counts"
contents "$TARGET_ID" > "$WORK/target.contents"
shape "$TARGET_ID" > "$WORK/target.shape"
diff "$WORK/source.counts" "$WORK/target.counts" || die "row counts differ"
ok "every table has the same row count"
diff "$WORK/source.contents" "$WORK/target.contents" || die "the rows differ"
ok "every row of $(wc -l < "$WORK/target.contents") tables has the same contents"
grep -q "^view|current_manager_role|" "$WORK/source.shape" || die "the comparison no longer sees the views"
diff "$WORK/source.shape" "$WORK/target.shape" || die "the schema differs"
ok "$(wc -l < "$WORK/target.shape") facts match: $(cut -d'|' -f1 "$WORK/target.shape" | sort | uniq -c | awk '{n=$1; $1=""; printf "%s%s %d", (NR>1 ? "," : ""), $0, n}')"
[[ "$(sql "$TARGET_ID" -c "select count(*) from pg_class c, unnest(array['anon', 'authenticated', 'service_role']) r where c.relnamespace::regnamespace::text in ('public', 'people', 'staff', 'staff_console', 'mercurius') and c.relkind in ('r', 'p', 'v', 'm') and has_table_privilege(r, c.oid, 'select, insert, update, delete, truncate')")" == 0 ]] || die "a public API role can reach the app's tables"
ok "Supabase's public API roles can reach none of the app's tables"
sql "$TARGET_ID" -c "begin; set local role hoa_app; select count(*) from public.association; rollback;" > "$WORK/role.out" 2>&1 || die "$(cat "$WORK/role.out")"
[[ "$(grep -E '^[0-9]+$' "$WORK/role.out")" == 0 ]] || die "hoa_app sees an Association without naming one"
ok "the app's role can be taken, and row-level security hides every Association until one is named"

while IFS=$'\t' read -r bucket name _; do
  curl -sSf -H "Authorization: Bearer $TARGET_KEY" -H "apikey: $TARGET_KEY" "$TARGET_API/storage/v1/object/$bucket/$name" | cmp -s - "$BACKUP/files/$bucket/$name" \
    || die "$bucket/$name isn't the file that was backed up"
done < "$BACKUP/objects.tsv"
grep -q "^quarantine" "$BACKUP/objects.tsv" || die "the backup holds no quarantined file, so that case wasn't tried"
ok "all $(wc -l < "$BACKUP/objects.tsv") files, one in quarantine among them, are byte for byte what was backed up"
sql "$TARGET_ID" -F $'\t' -c "select storage_key, sha256 from public.stored_file union all select storage_key, sha256 from mercurius.stored_file order by 1" > "$WORK/files.tsv"
while IFS=$'\t' read -r key sha; do
  got=$(curl -sSf -H "Authorization: Bearer $TARGET_KEY" -H "apikey: $TARGET_KEY" "$TARGET_API/storage/v1/object/records/$key" | sha256sum | cut -d' ' -f1)
  [[ "$got" == "$sha" ]] || die "records/$key doesn't match the SHA-256 the app recorded"
done < "$WORK/files.tsv"
ok "$(wc -l < "$WORK/files.tsv") kept files each match the SHA-256 the app recorded"
# Rolled back, so a guard that failed to refuse would still lose nothing. Storage's own guard is switched off first, so ours answers.
if echo "begin; set local storage.allow_delete_query = 'true'; delete from storage.objects where bucket_id = 'records'; rollback;" | sql "$TARGET_ID" > "$WORK/delete.out" 2>&1; then die "a kept file could be deleted"; fi
grep -q "never deleted (D-123)" "$WORK/delete.out" || die "a delete was refused for another reason: $(cat "$WORK/delete.out")"
ok "a kept file still can't be deleted"
orphans=$(sql "$TARGET_ID" -c "select count(*) from storage.objects o where o.bucket_id = 'records' and not exists (select 1 from public.stored_file f where f.storage_key = o.name) and not exists (select 1 from mercurius.stored_file f where f.storage_key = o.name)")
[[ "$orphans" == 0 ]] || die "$orphans file(s) in records that no row names"
ok "no file in records is without a row"

say "The rehearsal passed"
