#!/usr/bin/env python3
"""Build one honest, suite-specific Excel workbook, graphs, and Actions summary."""
from __future__ import annotations

import argparse
import json
import math
import statistics
import xml.etree.ElementTree as ET
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from openpyxl import Workbook
from openpyxl.drawing.image import Image
from openpyxl.formatting.rule import CellIsRule
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.worksheet.table import Table, TableStyleInfo

NAVY = "102332"
TEAL = "2B8A70"
RED = "C75146"
AMBER = "D29A3D"
GREY = "657782"


def read_junit(path: Path | None) -> list[dict]:
    if not path or not path.exists():
        return []
    root = ET.parse(path).getroot()
    cases = root.findall(".//testcase")
    rows = []
    for case in cases:
        failure = case.find("failure")
        if failure is None:
            failure = case.find("error")
        skipped = case.find("skipped")
        status = "SKIPPED" if skipped is not None else "FAIL" if failure is not None else "PASS"
        detail = ""
        if failure is not None:
            detail = (failure.get("message") or "") + "\n" + (failure.text or "")
        module = case.get("classname", "unknown").split(".")[-1]
        rows.append({"module": module, "scenario": case.get("name", "unknown"), "status": status, "duration": float(case.get("time", 0) or 0), "detail": detail.strip()})
    return rows


def read_security(path: Path | None) -> list[dict]:
    if not path or not path.exists():
        return []
    payload = json.loads(path.read_text(encoding="utf-8"))
    items = payload if isinstance(payload, list) else payload.get("findings", [])
    return [{"tool": str(i.get("tool", "unknown")), "category": str(i.get("category", i.get("rule", "other"))), "severity": str(i.get("severity", "unknown")).upper(), "file": str(i.get("file", "")), "line": i.get("line", ""), "status": str(i.get("status", "OPEN")).upper(), "finding": str(i.get("finding", i.get("message", ""))), "remediation": str(i.get("remediation", "Review scanner details and patch the affected source or dependency."))} for i in items]


def read_k6(path: Path | None) -> list[dict]:
    rows = []
    if not path or not path.exists():
        return rows
    for line in path.read_text(encoding="utf-8", errors="replace").splitlines():
        try:
            point = json.loads(line)
        except json.JSONDecodeError:
            continue
        if point.get("type") != "Point":
            continue
        data = point.get("data", {})
        rows.append({"metric": point.get("metric", ""), "time": data.get("time", ""), "value": data.get("value"), "tags": data.get("tags", {})})
    return rows


def style_sheet(sheet, widths=None):
    sheet.freeze_panes = "A2"
    sheet.sheet_view.showGridLines = False
    for cell in sheet[1]:
        cell.fill = PatternFill("solid", fgColor=NAVY)
        cell.font = Font(name="Aptos", bold=True, color="FFFFFF", size=10)
        cell.alignment = Alignment(vertical="center", wrap_text=True)
    sheet.row_dimensions[1].height = 24
    if widths:
        for col, width in widths.items():
            sheet.column_dimensions[col].width = width


def write_table(sheet, headers, data, name):
    sheet.append(headers)
    for row in data:
        sheet.append(row)
    style_sheet(sheet)
    if len(data):
        table = Table(displayName=name, ref=f"A1:{sheet.cell(row=sheet.max_row,column=sheet.max_column).coordinate}")
        table.tableStyleInfo = TableStyleInfo(name="TableStyleMedium2", showFirstColumn=False, showLastColumn=False, showRowStripes=True, showColumnStripes=False)
        sheet.add_table(table)
    return sheet


def bar_chart(path: Path, title: str, labels: list[str], values: list[float], colors=None, ylabel="Count"):
    fig, ax = plt.subplots(figsize=(7.3, 3.3), dpi=130)
    ax.bar(labels or ["No data"], values or [0], color=colors or ["#2b8a70"], width=.65)
    ax.set_title(title, loc="left", color="#102332", fontsize=12, pad=12)
    ax.set_ylabel(ylabel, color="#657782", fontsize=8)
    ax.tick_params(axis="both", labelsize=8, colors="#657782")
    ax.spines[['top', 'right']].set_visible(False)
    ax.spines[['left', 'bottom']].set_color("#D7E0E4")
    ax.grid(axis="y", color="#EAF0F2", linewidth=.6)
    ax.set_axisbelow(True)
    fig.tight_layout()
    fig.savefig(path, bbox_inches="tight", facecolor="white")
    plt.close(fig)


def line_chart(path: Path, title: str, series: dict[str, list[float]], ylabel: str, xlabel="Sample"):
    fig, ax = plt.subplots(figsize=(7.3, 3.2), dpi=130)
    if not any(series.values()):
        ax.text(.5, .5, "No executed measurements", ha="center", va="center", color="#657782", transform=ax.transAxes)
    else:
        for label, values in series.items():
            if values:
                ax.plot(range(1, len(values) + 1), values, linewidth=1.4, label=label)
        if len(series) > 1:
            ax.legend(frameon=False, fontsize=7)
    ax.set_title(title, loc="left", color="#102332", fontsize=12, pad=12)
    ax.set_ylabel(ylabel, color="#657782", fontsize=8)
    ax.set_xlabel(xlabel, color="#657782", fontsize=8)
    ax.tick_params(axis="both", labelsize=8, colors="#657782")
    ax.spines[['top', 'right']].set_visible(False)
    ax.grid(axis="y", color="#EAF0F2", linewidth=.6)
    ax.set_axisbelow(True)
    fig.tight_layout()
    fig.savefig(path, bbox_inches="tight", facecolor="white")
    plt.close(fig)


def add_image(sheet, image_path: Path, cell: str):
    if image_path.exists():
        img = Image(str(image_path))
        img.width = 570
        img.height = 260
        sheet.add_image(img, cell)


def summary_sheet(wb, suite, timestamp, kpis, graphs):
    sheet = wb.active
    sheet.title = "Summary"
    sheet.append([f"{suite.title()} QA Report"])
    sheet["A1"].font = Font(name="Aptos Display", bold=True, size=20, color="FFFFFF")
    sheet["A1"].fill = PatternFill("solid", fgColor=NAVY)
    sheet.merge_cells("A1:F1")
    sheet.append(["Generated (UTC)", timestamp])
    sheet.append(["Status integrity", "Values below reflect collected output only. Missing runs are reported as NOT RUN."])
    sheet.append([])
    sheet.append(["Metric", "Value"])
    for cell in sheet[5]:
        cell.fill = PatternFill("solid", fgColor=TEAL)
        cell.font = Font(bold=True, color="FFFFFF")
    for key, value in kpis.items():
        sheet.append([key, value])
    sheet.column_dimensions["A"].width = 31
    sheet.column_dimensions["B"].width = 55
    sheet.freeze_panes = "A6"
    for index, path in enumerate(graphs, start=1):
        col = "D" if index % 2 else "J"
        row = 2 + ((index - 1) // 2) * 18
        add_image(sheet, path, f"{col}{row}")
    sheet.sheet_view.showGridLines = False
    return sheet


def make_test_report(suite, rows, out, graph_dir, timestamp, implemented_scenarios=None):
    statuses = Counter(r["status"] for r in rows)
    implemented_scenarios = implemented_scenarios if implemented_scenarios is not None else len(rows)
    not_run = max(0, implemented_scenarios - len(rows))
    modules = Counter(r["module"] for r in rows)
    durations = [r["duration"] for r in rows]
    graph_dir.mkdir(parents=True, exist_ok=True)
    names = ["pass_fail.png", "duration.png", "module_coverage.png", "execution_timeline.png"]
    bar_chart(graph_dir / names[0], f"{suite.title()} · pass/fail distribution", ["PASS", "FAIL", "SKIPPED", "BLOCKED", "NOT RUN"], [statuses["PASS"], statuses["FAIL"], statuses["SKIPPED"], statuses["BLOCKED"], not_run], ["#2B8A70", "#C75146", "#D29A3D", "#9A6AAB", "#A8B5BC"])
    longest = sorted(rows, key=lambda r: r["duration"], reverse=True)[:20]
    bar_chart(graph_dir / names[1], "Slowest executed scenarios", [r["scenario"][:19] for r in reversed(longest)], [r["duration"] for r in reversed(longest)], ylabel="Seconds")
    bar_chart(graph_dir / names[2], "Executed scenarios by module", list(modules), list(modules.values()))
    line_chart(graph_dir / names[3], "Scenario execution timeline", {"Duration (s)": durations}, "Seconds")
    wb = Workbook()
    kpis = {"Implemented scenarios": implemented_scenarios, "Executed scenarios": len(rows), "PASS": statuses["PASS"], "FAIL": statuses["FAIL"], "SKIPPED": statuses["SKIPPED"], "NOT RUN": not_run, "Total duration (s)": round(sum(durations), 3), "Mean duration (s)": round(statistics.mean(durations), 4) if durations else "NOT RUN", "P95 duration (s)": round(sorted(durations)[min(len(durations)-1, math.ceil(.95*len(durations))-1)], 4) if durations else "NOT RUN"}
    summary_sheet(wb, suite, timestamp, kpis, [graph_dir / n for n in names])
    tests = wb.create_sheet("Tests")
    write_table(tests, ["Module", "Scenario", "Status", "Duration (s)", "Failure details"], [[r["module"], r["scenario"], r["status"], r["duration"], r["detail"]] for r in rows], "TestResults")
    for col, width in {"A": 27, "B": 52, "C": 14, "D": 16, "E": 85}.items(): tests.column_dimensions[col].width = width
    if tests.max_row >= 2:
        tests.conditional_formatting.add(f"C2:C{tests.max_row}", CellIsRule(operator="equal", formula=['"FAIL"'], fill=PatternFill("solid", fgColor="FCE1DE")))
    modules_sheet = wb.create_sheet("Module coverage")
    write_table(modules_sheet, ["Module", "Executed scenarios", "PASS", "FAIL", "SKIPPED"], [[m, n, sum(1 for r in rows if r["module"] == m and r["status"] == "PASS"), sum(1 for r in rows if r["module"] == m and r["status"] == "FAIL"), sum(1 for r in rows if r["module"] == m and r["status"] == "SKIPPED")] for m, n in modules.items()], "ModuleCoverage")
    wb.save(out)
    return kpis, names


def make_security_report(findings, out, graph_dir, timestamp, tool_status=None):
    graph_dir.mkdir(parents=True, exist_ok=True)
    severity = Counter(f["severity"] for f in findings)
    categories = Counter(f["category"] for f in findings)
    tools = Counter(f["tool"] for f in findings)
    statuses = Counter(f["status"] for f in findings)
    names = ["severity.png", "categories.png", "dependencies.png", "remediation.png"]
    colors = {"CRITICAL": "#8C2F39", "HIGH": "#C75146", "MEDIUM": "#D29A3D", "MODERATE": "#D29A3D", "LOW": "#5287A7", "INFO": "#899BA4", "UNKNOWN": "#899BA4"}
    bar_chart(graph_dir / names[0], "DevSecOps · finding severity", list(severity) or ["No findings collected"], list(severity.values()) or [0], [colors.get(k, "#899BA4") for k in severity] or ["#899BA4"])
    bar_chart(graph_dir / names[1], "Finding categories", list(categories) or ["No findings collected"], list(categories.values()) or [0])
    bar_chart(graph_dir / names[2], "Findings by scanner", list(tools) or ["No findings collected"], list(tools.values()) or [0])
    bar_chart(graph_dir / names[3], "Remediation status", list(statuses) or ["No findings collected"], list(statuses.values()) or [0])
    wb = Workbook()
    output_ran = sum(1 for tool in (tool_status or []) if tool.get("status") in {"RAN", "PASS"})
    output_missing = sum(1 for tool in (tool_status or []) if tool.get("status") == "NOT RUN")
    kpis = {"Collected findings": len(findings), "Critical": severity["CRITICAL"], "High": severity["HIGH"], "Moderate/medium": severity["MODERATE"] + severity["MEDIUM"], "Low": severity["LOW"], "Scanners with collected output": output_ran, "Scanners not run": output_missing, "Remediated": statuses["REMEDIATED"], "Report scope": "Collected scanner findings only; this is not proof of perfect security."}
    summary_sheet(wb, "DevSecOps security", timestamp, kpis, [graph_dir / n for n in names])
    sheet = wb.create_sheet("Findings")
    write_table(sheet, ["Tool", "Category", "Severity", "File", "Line", "Status", "Finding", "Remediation"], [[f[k] for k in ["tool", "category", "severity", "file", "line", "status", "finding", "remediation"]] for f in findings], "SecurityFindings")
    for col, width in {"A": 22, "B": 24, "C": 14, "D": 42, "E": 10, "F": 15, "G": 75, "H": 75}.items(): sheet.column_dimensions[col].width = width
    deps = wb.create_sheet("Dependency findings")
    write_table(deps, ["Tool", "Package/category", "Severity", "File", "Finding", "Remediation"], [[f["tool"], f["category"], f["severity"], f["file"], f["finding"], f["remediation"]] for f in findings if any(token in f["tool"].lower() for token in ["npm", "pip", "osv", "depend"])], "DependencyFindings")
    rem = wb.create_sheet("Remediation status")
    write_table(rem, ["Status", "Count"], list(statuses.items()), "RemediationStatus")
    scanner_sheet = wb.create_sheet("Scanner status")
    write_table(scanner_sheet, ["Tool", "Status", "Findings", "Detail"], [[t.get("tool", ""), t.get("status", "NOT RUN"), t.get("findings", ""), t.get("detail", "")] for t in (tool_status or [])], "ScannerStatus")
    for col, width in {"A": 29, "B": 20, "C": 13, "D": 85}.items(): scanner_sheet.column_dimensions[col].width = width
    wb.save(out)
    return kpis, names


def percentile(values, fraction):
    if not values: return "NOT RUN"
    ordered = sorted(values)
    return round(ordered[min(len(ordered)-1, math.ceil(fraction * len(ordered)) - 1)], 3)


def make_performance_report(points, out, graph_dir, timestamp):
    graph_dir.mkdir(parents=True, exist_ok=True)
    get_latency = [float(p["value"]) for p in points if p["metric"] == "http_req_duration" and isinstance(p["value"], (int, float))]
    req = [p for p in points if p["metric"] == "http_reqs"]
    fails = [float(p["value"]) for p in points if p["metric"] == "http_req_failed" and isinstance(p["value"], (int, float))]
    vus = [float(p["value"]) for p in points if p["metric"] == "vus" and isinstance(p["value"], (int, float))]
    sent = sum(float(p["value"]) for p in points if p["metric"] == "data_sent" and isinstance(p["value"], (int, float)))
    received = sum(float(p["value"]) for p in points if p["metric"] == "data_received" and isinstance(p["value"], (int, float)))
    timeouts = sum(1 for p in points if p["metric"] == "http_req_failed" and (p.get("tags", {}).get("status") in (0, "0") or "timeout" in str(p.get("tags", {}).get("error", "")).lower()))
    names = ["response_time.png", "requests_per_second.png", "virtual_users.png", "latency_percentiles.png"]
    line_chart(graph_dir / names[0], "Performance · HTTP response time", {"Per-request latency": get_latency[:4000]}, "Milliseconds")
    buckets = Counter()
    for point in req:
        try:
            stamp = datetime.fromisoformat(str(point["time"]).replace("Z", "+00:00"))
            buckets[stamp.replace(microsecond=0)] += float(point.get("value", 1) or 1)
        except (TypeError, ValueError):
            continue
    rps = [buckets[key] for key in sorted(buckets)]
    line_chart(graph_dir / names[1], "Performance · requests per second", {"Requests / second": rps}, "Requests per second")
    line_chart(graph_dir / names[2], "Performance · virtual users", {"VUs": vus}, "Virtual users")
    pct_values = [percentile(get_latency, p) for p in [.5, .9, .95, .99]]
    bar_chart(graph_dir / names[3], "Latency percentiles", ["P50", "P90", "P95", "P99"], [0 if isinstance(v, str) else v for v in pct_values], ylabel="Milliseconds")
    wb = Workbook()
    total_requests = int(sum(float(p.get("value", 1) or 0) for p in req))
    failed_count = sum(fails)
    kpis = {"HTTP request samples": total_requests, "Timeout samples": timeouts, "HTTP error rate (sample mean)": f"{(statistics.mean(fails)*100):.3f}%" if fails else "NOT RUN", "P50 latency (ms)": pct_values[0], "P90 latency (ms)": pct_values[1], "P95 latency (ms)": pct_values[2], "P99 latency (ms)": pct_values[3], "Maximum observed VUs": max(vus) if vus else "NOT RUN", "Data sent (bytes)": round(sent), "Data received (bytes)": round(received), "Model inference latency": "NOT AVAILABLE: no inference endpoint configured", "External reference lookup latency": "NOT AVAILABLE: no reference endpoint configured"}
    summary_sheet(wb, "Performance load test", timestamp, kpis, [graph_dir / n for n in names])
    req_sheet = wb.create_sheet("Requests")
    write_table(req_sheet, ["Metric", "Time", "Value", "Tags"], [[p["metric"], p["time"], p["value"], json.dumps(p["tags"], sort_keys=True)] for p in points if p["metric"] in {"http_reqs", "http_req_failed", "data_sent", "data_received", "vus"}], "RequestMetrics")
    lat_sheet = wb.create_sheet("Latency samples")
    write_table(lat_sheet, ["Time", "Duration (ms)", "Tags"], [[p["time"], p["value"], json.dumps(p["tags"], sort_keys=True)] for p in points if p["metric"] == "http_req_duration"], "LatencySamples")
    wb.save(out)
    return kpis, names


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--suite", choices=["selenium", "appium", "devsecops", "performance"], required=True)
    parser.add_argument("--junit", type=Path)
    parser.add_argument("--implemented-scenarios", type=int)
    parser.add_argument("--security-json", type=Path)
    parser.add_argument("--k6-json", type=Path)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--graph-dir", type=Path, required=True)
    parser.add_argument("--summary", type=Path, required=True)
    parser.add_argument("--base-summary", type=Path)
    args = parser.parse_args()
    timestamp = datetime.now(timezone.utc).isoformat(timespec="seconds")
    if args.suite in {"selenium", "appium"}:
        kpis, graph_names = make_test_report(args.suite, read_junit(args.junit), args.output, args.graph_dir, timestamp, args.implemented_scenarios)
    elif args.suite == "devsecops":
        payload = json.loads(args.security_json.read_text(encoding="utf-8")) if args.security_json and args.security_json.exists() else {}
        kpis, graph_names = make_security_report(read_security(args.security_json), args.output, args.graph_dir, timestamp, payload.get("tools", []))
    else:
        kpis, graph_names = make_performance_report(read_k6(args.k6_json), args.output, args.graph_dir, timestamp)
    lines = [f"## {args.suite.title()} QA Summary", "", f"Generated (UTC): `{timestamp}`", "", "| Metric | Value |", "|---|---:|"]
    lines += [f"| {key} | {value} |" for key, value in kpis.items()]
    lines += ["", "### Inline graphs", ""]
    if args.suite in {"selenium", "appium"}:
        maximum = max(1, int(kpis.get("Implemented scenarios", 0)))
        for label in ["PASS", "FAIL", "SKIPPED", "NOT RUN"]:
            value = int(kpis.get(label, 0))
            used = round(32 * value / maximum)
            lines.append(f"`{label:<7}` {'█' * used}{'░' * (32-used)} {value}")
    elif args.suite == "devsecops":
        maximum = max(1, int(kpis.get("Collected findings", 0)))
        for label in ["Critical", "High", "Moderate/medium", "Low"]:
            value = int(kpis.get(label, 0))
            used = round(32 * value / maximum)
            lines.append(f"`{label:<16}` {'█' * used}{'░' * (32-used)} {value}")
    else:
        pcts = [(name, kpis.get(name, "NOT RUN")) for name in ["P50 latency (ms)", "P90 latency (ms)", "P95 latency (ms)", "P99 latency (ms)"]]
        maximum = max([v for _, v in pcts if isinstance(v, (int, float))] or [1])
        for label, value in pcts:
            used = round(32 * value / maximum) if isinstance(value, (int, float)) else 0
            lines.append(f"`{label:<20}` {'█' * used}{'░' * (32-used)} {value}")
    lines += ["", "### Graph files (included in this run's graph artifact)", ""]
    for name in graph_names:
        lines.append(f"- `{name}`")
    if args.base_summary and args.base_summary.exists():
        lines += ["### Scanner output", "", args.base_summary.read_text(encoding="utf-8", errors="replace")]
    args.summary.parent.mkdir(parents=True, exist_ok=True)
    args.summary.write_text("\n".join(lines), encoding="utf-8")


if __name__ == "__main__":
    main()
