#!/usr/bin/env python3
"""Normalize raw scanner outputs without printing any detected secret values."""
import json
from pathlib import Path

out = Path("qa-results/security")
out.mkdir(parents=True, exist_ok=True)
findings = []
tools = []


def add_tool(name, path, parser, description=""):
    file = Path(path)
    if not file.exists():
        tools.append({"tool": name, "status": "NOT RUN", "detail": "No scanner output file was collected."})
        return
    try:
        raw = json.loads(file.read_text(encoding="utf-8", errors="replace"))
        collected = parser(raw)
        for item in collected:
            item.setdefault("tool", name)
            findings.append(item)
        tools.append({"tool": name, "status": "RAN", "findings": len(collected), "detail": description})
    except Exception as error:
        tools.append({"tool": name, "status": "FAILED TO PARSE", "detail": str(error)[:300]})


def semgrep(raw):
    return [{"category": r.get("check_id", "semgrep"), "severity": r.get("extra", {}).get("severity", "unknown"), "file": r.get("path", ""), "line": r.get("start", {}).get("line", ""), "status": "OPEN", "finding": r.get("extra", {}).get("message", ""), "remediation": r.get("extra", {}).get("metadata", {}).get("technology", "Review Semgrep evidence and remediate the affected code.")} for r in raw.get("results", [])]


def bandit(raw):
    return [{"category": r.get("test_id", "bandit"), "severity": r.get("issue_severity", "unknown"), "file": r.get("filename", ""), "line": r.get("line_number", ""), "status": "OPEN", "finding": r.get("issue_text", ""), "remediation": r.get("more_info", "Review the Bandit rule and apply an appropriate fix.")} for r in raw.get("results", [])]


def npm(raw):
    rows = []
    for package, vuln in raw.get("vulnerabilities", {}).items():
        via = vuln.get("via", [])
        if not via:
            via = [{"title": "Dependency advisory", "range": vuln.get("range", "")}]
        for entry in via:
            if not isinstance(entry, dict):
                continue
            rows.append({"category": package, "severity": entry.get("severity", vuln.get("severity", "unknown")), "file": "package-lock.json", "status": "OPEN", "finding": f"{entry.get('title', 'Dependency finding')} · affected range {entry.get('range', vuln.get('range', 'not provided'))}", "remediation": json.dumps(vuln.get("fixAvailable", "No automated fix reported"))})
    return rows


def pip_audit(raw):
    rows = []
    for dependency in raw if isinstance(raw, list) else raw.get("dependencies", []):
        for vuln in dependency.get("vulns", []):
            rows.append({"category": dependency.get("name", "python dependency"), "severity": vuln.get("fix_versions") and "unknown" or "unknown", "file": "qa/requirements.txt", "status": "OPEN", "finding": f"{vuln.get('id', 'advisory')}: {vuln.get('description', '')}", "remediation": f"Available fix versions: {', '.join(vuln.get('fix_versions', [])) or 'not provided'}"})
    return rows


def osv(raw):
    rows = []
    for result in raw.get("results", []):
        source = result.get("source", {}).get("path", "")
        for package in result.get("packages", []):
            p = package.get("package", {})
            for vuln in package.get("vulnerabilities", []):
                rows.append({"category": p.get("name", "dependency"), "severity": "unknown", "file": source, "status": "OPEN", "finding": f"{vuln.get('id', 'OSV advisory')}: {vuln.get('summary', '')}", "remediation": "Review advisory affected/fixed ranges and update to a compatible fixed version."})
    return rows


def gitleaks(raw):
    return [{"category": r.get("RuleID", "secret scan"), "severity": "high", "file": r.get("File", ""), "line": r.get("StartLine", ""), "status": "OPEN", "finding": "Potential secret detected (value redacted).", "remediation": "Revoke and rotate the credential; remove it from history and store it in GitHub Secrets."} for r in (raw if isinstance(raw, list) else [])]


def zap(raw):
    rows = []
    for site in raw.get("site", []):
        for alert in site.get("alerts", []):
            for instance in alert.get("instances", [])[:10]:
                rows.append({"category": alert.get("pluginid", "ZAP alert"), "severity": alert.get("riskdesc", "unknown").split(" ")[0], "file": instance.get("uri", ""), "line": "", "status": "OPEN", "finding": f"{alert.get('alert', '')}: {instance.get('evidence', '')[:200]}", "remediation": alert.get("solution", "Review the ZAP alert and affected endpoint.")})
    return rows


add_tool("Semgrep", "qa-results/security/semgrep.json", semgrep)
add_tool("Bandit", "qa-results/security/bandit.json", bandit)
add_tool("npm audit", "qa-results/security/npm-audit.json", npm)
add_tool("pip-audit", "qa-results/security/pip-audit.json", pip_audit)
add_tool("OSV-Scanner", "qa-results/security/osv.json", osv)
add_tool("Gitleaks", "qa-results/security/gitleaks.json", gitleaks)
add_tool("OWASP ZAP", "qa-results/security/zap-output/zap.json", zap)
rls_file = out / "rls-static.json"
if rls_file.exists():
    rls = json.loads(rls_file.read_text(encoding="utf-8"))
    tools.append({"tool": "Supabase RLS static review", "status": rls.get("status", "UNKNOWN"), "findings": len(rls.get("failures", [])), "detail": rls.get("live_supabase_authorization", "")})
    for issue in rls.get("failures", []):
        findings.append({"tool": "Supabase RLS static review", "category": "row-level security", "severity": "high", "file": "supabase/migrations/202612100001_initial_schema.sql", "status": "OPEN", "finding": issue, "remediation": "Correct the RLS migration and execute live cross-user authorization tests before cloud use."})
payload = {"findings": findings, "tools": tools}
(out / "findings.json").write_text(json.dumps(payload, indent=2), encoding="utf-8")
print(f"Collected {len(findings)} scanner findings from {len(tools)} tool outputs. Secret values are redacted.")
