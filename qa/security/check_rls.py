"""Static policy presence review; explicitly does not replace live Supabase RLS testing."""
import json
import re
import sys
from pathlib import Path

schema = Path(sys.argv[1] if len(sys.argv) > 1 else "supabase/migrations/202612100001_initial_schema.sql")
sql = schema.read_text(encoding="utf-8").lower()
required = ["profiles", "model_versions", "reference_datasets", "analyses", "analysis_predictions", "reference_matches", "reports", "analysis_tombstones"]
failures = []
for table in required:
    if not re.search(rf"alter\s+table\s+public\.{table}\s+enable\s+row\s+level\s+security", sql):
        failures.append(f"RLS not enabled on public.{table}")
for token in ["auth.uid() = user_id", "auth.uid() = id", "analysis owner insert", "report owner select", "analysis tombstone owner select", "dataset storage owner read", "alter publication supabase_realtime add table public.analysis_predictions", "alter publication supabase_realtime add table public.reference_matches", "alter publication supabase_realtime add table public.reports"]:
    if token not in sql:
        failures.append(f"Required ownership policy expression missing: {token}")
if "service_role" in sql:
    failures.append("Service-role credential reference found in migration")

activity_schema = Path("supabase/migrations/202612100002_auth_activity_feed.sql")
if not activity_schema.is_file():
    failures.append("Auth activity migration is missing")
    activity_sql = ""
else:
    activity_sql = activity_schema.read_text(encoding="utf-8").lower()
activity_access_schema = Path("supabase/migrations/202612100003_auth_activity_authenticated_read.sql")
if not activity_access_schema.is_file():
    failures.append("Authenticated auth activity access migration is missing")
    activity_access_sql = ""
else:
    activity_access_sql = activity_access_schema.read_text(encoding="utf-8").lower()
activity_tables = ["auth_event_admins", "auth_event_feed"]
for table in activity_tables:
    if not re.search(rf"alter\s+table\s+public\.{table}\s+enable\s+row\s+level\s+security", activity_sql):
        failures.append(f"RLS not enabled on public.{table}")
for token in [
    'create policy "auth event admin reads own membership"',
    'create policy "auth event admins read feed"',
    "where admins.user_id = (select auth.uid())",
    "new.encrypted_password is distinct from old.encrypted_password",
]:
    if token not in activity_sql:
        failures.append(f"Required auth activity safeguard missing: {token}")
for token in [
    "grant select on public.auth_event_feed to authenticated",
    'create policy "authenticated users read auth event feed"',
    "using (true)",
]:
    if token not in activity_access_sql:
        failures.append(f"Authenticated auth activity read policy missing: {token}")
if "alter publication supabase_realtime add table public.auth_event_feed" not in activity_sql:
    failures.append("Auth event feed Realtime publication entry is missing")
event_table = re.search(r"create table if not exists public\.auth_event_feed\s*\((.*?)\n\);", activity_sql, re.DOTALL)
if not event_table:
    failures.append("Auth event feed table definition is missing")
elif re.search(r"\b(password|encrypted_password|email|ip_address|user_agent)\b", event_table.group(1)):
    failures.append("Sensitive credential or contact field found in auth event feed")

payload = {
    "status": "FAIL" if failures else "PASS",
    "scope": "Static migration policy-presence validation only",
    "live_supabase_authorization": "BLOCKED: credentials and project endpoint not configured",
    "tables_checked": required + activity_tables,
    "failures": failures,
}
print(json.dumps(payload, indent=2))
if failures:
    raise SystemExit(1)
