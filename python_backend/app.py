"""Python sequence-analysis workflow API. Supabase remains auth/data/realtime."""
from __future__ import annotations

import asyncio
import httpx
import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
from uuid import uuid4
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
from Bio.Seq import Seq
from Bio.SeqUtils import gc_fraction
from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from realtime import (
    AsyncRealtimeClient,
    AuthorizationError,
    NotConnectedError,
    RealtimeHTTPError,
    RealtimePostgresChangesListenEvent,
)

IUPAC = frozenset("ACGTRYSWKMBDHVN")
PROJECT_ROOT = Path(__file__).resolve().parent.parent
load_dotenv(Path(__file__).with_name(".env"))
NCBI_BLAST_URL = os.getenv("NCBI_BLAST_URL", "").strip() or "https://blast.ncbi.nlm.nih.gov/Blast.cgi"

def blast_endpoint() -> str:
    if not NCBI_BLAST_URL.startswith("https://"):
        raise HTTPException(503, "Online lookup is not configured on the workflow server.")
    return NCBI_BLAST_URL


def bearer_token_from_header(authorization: str | None) -> str:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Sign in before sending sequence data to the Python workflow service.")
    token = authorization.removeprefix("Bearer ").strip()
    if not token:
        raise HTTPException(status_code=401, detail="Sign in before sending sequence data to the Python workflow service.")
    return token


MAX_SEQUENCE_LENGTH = 1_000_000
MAX_BATCH_RECORDS = 100
MAX_TOTAL_BASES = 5_000_000
MAX_COMPARISON_CELLS = 8_000_000
MAX_TOTAL_ALIGNMENT_CELLS = 20_000_000
MICROBERT_ROOT = Path(os.getenv("MICROBERT_ROOT", str(PROJECT_ROOT / "external" / "microbert"))).resolve()
MICROBERT_MODEL_DIR = Path(os.getenv("MICROBERT_MODEL_DIR", str(PROJECT_ROOT / "models" / "microbert" / "taxonomy" / "DNABERT-2-117M-taxonomy"))).resolve()
MICROBERT_REVISION = os.getenv("MICROBERT_MODEL_REVISION", "2347f2e337f9db69f0b76989eb80a40c3dfa1f5d")
MICROBERT_TIMEOUT_SECONDS = 300
SUPABASE_URL = os.getenv("SUPABASE_URL", "").rstrip("/")
SUPABASE_ANON_KEY = os.getenv("SUPABASE_ANON_KEY", "")

app = FastAPI(title="Pathogen Atlas workflows", version="0.2.0")
origins = [origin.strip() for origin in os.getenv("CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173,http://localhost:4173").split(",") if origin.strip()]
app.add_middleware(CORSMiddleware, allow_origins=origins, allow_credentials=False, allow_methods=["GET", "POST"], allow_headers=["Content-Type", "Authorization"])


class Reference(BaseModel):
    accession: str = Field(max_length=120)
    taxid: int | None = None
    organism: str = Field(max_length=300)
    sequence: str = Field(min_length=1, max_length=10_000)


class SequenceRecord(BaseModel):
    id: str = Field(default="sequence_1", max_length=120)
    description: str = Field(default="Sequence", max_length=300)
    sequence: str = Field(min_length=1, max_length=MAX_SEQUENCE_LENGTH)


class WorkflowRequest(BaseModel):
    records: list[SequenceRecord] = Field(min_length=1, max_length=MAX_BATCH_RECORDS)
    references: list[Reference] = Field(default_factory=list, max_length=100)
    reference_dataset: dict[str, Any] | None = None


async def require_supabase_session(authorization: str | None = Header(default=None)) -> str:
    if not SUPABASE_URL or not SUPABASE_ANON_KEY:
        raise HTTPException(status_code=503, detail="Python workflow authentication needs SUPABASE_URL and the public SUPABASE_ANON_KEY.")
    token = bearer_token_from_header(authorization)
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            response = await client.get(f"{SUPABASE_URL}/auth/v1/user", headers={"apikey": SUPABASE_ANON_KEY, "Authorization": f"Bearer {token}"})
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=503, detail="Could not validate the Supabase session.") from exc
    if response.status_code != 200:
        raise HTTPException(status_code=401, detail="Supabase session is invalid or expired.")
    return response.json().get("id", "")


AUTH_ACTIVITY_TYPES = frozenset({"user_signedup", "user_updated_password"})


def sanitize_auth_activity(payload: dict[str, Any]) -> dict[str, str] | None:
    data = payload.get("data")
    if not isinstance(data, dict):
        return None
    record = data.get("record")
    if not isinstance(record, dict) or record.get("event_type") not in AUTH_ACTIVITY_TYPES:
        return None
    fields = ("id", "user_id", "event_type", "created_at")
    if any(not record.get(field) for field in fields):
        raise ValueError("Realtime auth activity event is missing required fields.")
    return {field: str(record[field]) for field in fields}


@app.get("/v1/auth/events/stream")
async def auth_events_stream(
    request: Request,
    authorization: str | None = Header(default=None),
):
    user_id = await require_supabase_session(authorization)
    access_token = bearer_token_from_header(authorization)
    realtime = AsyncRealtimeClient(f"{SUPABASE_URL}/realtime/v1", SUPABASE_ANON_KEY)
    await realtime.set_auth(access_token)
    channel = realtime.channel(f"auth-event-feed-{user_id}-{uuid4().hex}")
    events: asyncio.Queue[dict[str, str]] = asyncio.Queue()
    loop = asyncio.get_running_loop()

    def enqueue(payload: dict[str, Any]) -> None:
        event = sanitize_auth_activity(payload)
        if event:
            loop.call_soon_threadsafe(events.put_nowait, event)

    channel.on_postgres_changes(
        RealtimePostgresChangesListenEvent.Insert,
        callback=enqueue,
        table="auth_event_feed",
        schema="public",
        select=["id", "user_id", "event_type", "created_at"],
    )
    try:
        await channel.subscribe()
    except (AuthorizationError, NotConnectedError, RealtimeHTTPError, TimeoutError) as exc:
        await realtime.close()
        raise HTTPException(status_code=503, detail="Could not subscribe to the Supabase auth-event feed.") from exc

    async def stream():
        try:
            while not await request.is_disconnected():
                try:
                    event = await asyncio.wait_for(events.get(), timeout=15)
                except asyncio.TimeoutError:
                    yield ": keep-alive\n\n"
                    continue
                yield f"event: auth_activity\ndata: {json.dumps(event, separators=(',', ':'))}\n\n"
        finally:
            await channel.unsubscribe()
            await realtime.close()

    return StreamingResponse(
        stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


def normalize(sequence: str) -> str:
    return re.sub(r"[\s\d]+", "", sequence).upper().replace("U", "T")


def sequence_qc(raw: str) -> dict[str, Any]:
    normalized = normalize(raw)
    if not normalized:
        raise HTTPException(status_code=422, detail="Sequence contains no nucleotide symbols.")
    if len(normalized) > MAX_SEQUENCE_LENGTH:
        raise HTTPException(status_code=413, detail=f"Sequence exceeds {MAX_SEQUENCE_LENGTH:,} nt.")
    invalid = sorted(set(normalized) - IUPAC)
    if invalid:
        raise HTTPException(status_code=422, detail=f"Invalid IUPAC nucleotide symbols: {', '.join(invalid)}")
    counts = {base: normalized.count(base) for base in "ACGTRYSWKMBDHVN"}
    canonical = len(normalized) - sum(counts[base] for base in "RYSWKMBDHVN")
    gc_count = counts["G"] + counts["C"]
    return {
        "normalized": normalized,
        "length": len(normalized),
        "canonicalLength": canonical,
        "ambiguousCount": len(normalized) - canonical,
        "gcCount": gc_count,
        "gcPercent": round(gc_count / canonical * 100, 3) if canonical else None,
        "nucleotideCounts": counts,
        "reverseComplement": str(Seq(normalized).reverse_complement()),
        "inputHash": hashlib.sha256(raw.encode("utf-8")).hexdigest(),
        "processedSequenceHash": hashlib.sha256(normalized.encode("ascii")).hexdigest(),
        "preprocessing": {"normalization": "uppercase; whitespace and line numbering removed; U converted to T", "ambiguousBasesPreserved": True, "configuration": {"maxLength": MAX_SEQUENCE_LENGTH}},
    }


def local_alignment(query: str, reference: str, cell_limit: int = MAX_COMPARISON_CELLS) -> dict[str, Any]:
    if not query or not reference:
        return {"score": 0, "identity": 0, "queryCoverage": 0, "alignedLength": 0}
    width = len(reference) + 1
    cells = (len(query) + 1) * width
    if cells > cell_limit:
        raise ValueError("Reference exceeds the alignment resource limit.")
    trace = bytearray(cells)
    previous = [0] * width
    best_score = best_i = best_j = 0
    for i, qbase in enumerate(query, 1):
        current = [0] * width
        row_offset = i * width
        for j, rbase in enumerate(reference, 1):
            diagonal = previous[j - 1] + (2 if qbase == rbase else -1)
            up = previous[j] - 2
            left = current[j - 1] - 2
            score = max(0, diagonal, up, left)
            current[j] = score
            trace[row_offset + j] = 1 if score == diagonal and score else 2 if score == up and score else 3 if score else 0
            if score > best_score:
                best_score, best_i, best_j = score, i, j
        previous = current
    i, j = best_i, best_j
    aligned = matches = query_bases = 0
    while i and j:
        direction = trace[i * width + j]
        if not direction:
            break
        aligned += 1
        if direction == 1:
            query_bases += 1
            matches += query[i - 1] == reference[j - 1]
            i -= 1
            j -= 1
        elif direction == 2:
            query_bases += 1
            i -= 1
        else:
            j -= 1
    return {"score": best_score, "identity": round(matches / aligned * 100, 3) if aligned else 0, "queryCoverage": round(query_bases / len(query) * 100, 3), "alignedLength": aligned}


def reference_result(query: str, references: list[Reference], dataset: dict | None) -> dict[str, Any]:
    if not references:
        return {"status": "unavailable", "reason": "No local reference sequences are configured."}
    total_cells = sum((len(query) + 1) * (len(ref.sequence) + 1) for ref in references)
    if total_cells > MAX_TOTAL_ALIGNMENT_CELLS:
        return {"status": "unavailable", "reason": "Reference comparison exceeds the total alignment resource limit.", "topMatches": []}
    ranked = []
    for ref in references:
        try:
            alignment = local_alignment(query, normalize(ref.sequence))
            ranked.append({"accession": ref.accession, "taxid": ref.taxid, "organism": ref.organism, "alignment": alignment})
        except ValueError as exc:
            ranked.append({"accession": ref.accession, "taxid": ref.taxid, "organism": ref.organism, "error": str(exc), "alignment": {"score": -1, "identity": None, "queryCoverage": None}})
    ranked.sort(key=lambda item: item["alignment"]["score"], reverse=True)
    if not ranked or ranked[0]["alignment"]["score"] < 20:
        return {"status": "inconclusive", "reason": "No reference met the configured local-alignment score cutoff.", "topMatches": ranked[:5], "referenceDataset": dataset}
    return {"status": "reference_similarity_only", "prediction": ranked[0], "topMatches": ranked[:5], "referenceDataset": dataset, "caveat": "This is local sequence similarity, not calibrated ML classification or confirmation of pathogenicity."}


async def run_microbert(sequence: str, sequence_id: str) -> dict[str, Any]:
    script = MICROBERT_ROOT / "analysis" / "experiment" / "test_sequences.py"
    if not script.is_file() or not MICROBERT_MODEL_DIR.is_dir():
        return {"status": "not_configured", "reason": "The pinned MicrobeRT source and model bundle are not installed on the Python workflow service."}
    if len(sequence) > 1750 or not re.fullmatch(r"[ACGTN]+", sequence):
        return {"status": "unavailable", "reason": "This read-level checkpoint accepts A/C/G/T/N reads up to 1,750 nt; QC and local IUPAC reference comparison still run."}
    with tempfile.TemporaryDirectory(prefix="pathogen-atlas-") as directory:
        folder = Path(directory)
        input_path, output_path = folder / "read.fasta", folder / "result.json"
        safe_id = re.sub(r"[^A-Za-z0-9_.-]", "_", sequence_id)[:80] or "read_1"
        input_path.write_text(f">{safe_id}\n{sequence}\n", encoding="ascii")
        command = [os.getenv("PYTHON_EXECUTABLE") or sys.executable, str(script), "--input-path", str(input_path), "--output-path", str(output_path), "--model-dir", str(MICROBERT_MODEL_DIR), "--batch-size", "1", "--top-k", "5", "--threshold", "0.2"]
        if os.getenv("MICROBERT_USE_GPU", "0") == "1":
            command.append("--use-gpu")
        env = {**os.environ, "HF_HUB_OFFLINE": "1", "TRANSFORMERS_OFFLINE": "1"}
        try:
            process = await asyncio.to_thread(subprocess.run, command, cwd=str(MICROBERT_ROOT), env=env, capture_output=True, text=True, timeout=MICROBERT_TIMEOUT_SECONDS, check=False)
        except subprocess.TimeoutExpired:
            return {"status": "unavailable", "reason": "Local inference exceeded its five-minute resource limit."}
        except OSError:
            return {"status": "unavailable", "reason": "The model runtime could not start."}
        if process.returncode or not output_path.is_file():
            return {"status": "unavailable", "reason": "MicrobeRT inference failed: " + (process.stderr or process.stdout or "No output")[-1000:]}
        try:
            output = json.loads(output_path.read_text(encoding="utf-8"))
        except (OSError, ValueError) as exc:
            return {"status": "unavailable", "reason": f"MicrobeRT returned invalid JSON: {exc}"}
    return {"status": "ml_prediction_unvalidated", "modelName": "JHU APL MicrobeRT DNABERT-2 taxonomy", "modelRevision": MICROBERT_REVISION, "output": output, "scoreSemantics": "Raw model output; not calibrated confidence or clinical evidence."}


@app.get("/health")
async def health():
    model_script = MICROBERT_ROOT / "analysis" / "experiment" / "test_sequences.py"
    return {"status": "ready", "workflow": "Python sequence QC, bounded local reference matching, optional local MicrobeRT", "modelAvailable": model_script.is_file() and MICROBERT_MODEL_DIR.is_dir(), "modelName": "JHU APL MicrobeRT DNABERT-2 taxonomy", "modelRevision": MICROBERT_REVISION, "maxSequenceLength": MAX_SEQUENCE_LENGTH, "maxBatchRecords": MAX_BATCH_RECORDS}


@app.post("/v1/workflows/analyze")
async def analyze_workflow(body: WorkflowRequest, _user_id: str = Depends(require_supabase_session)):
    total = sum(len(normalize(record.sequence)) for record in body.records)
    if total > MAX_TOTAL_BASES:
        raise HTTPException(status_code=413, detail=f"Analysis batch exceeds {MAX_TOTAL_BASES:,} total nucleotides.")
    results = []
    for record in body.records:
        qc = sequence_qc(record.sequence)
        classification = reference_result(qc["normalized"], body.references, body.reference_dataset)
        inference = await run_microbert(qc["normalized"], record.id)
        results.append({"id": record.id, "description": record.description, "sequence": {key: value for key, value in qc.items() if key not in {"inputHash", "processedSequenceHash", "preprocessing"}}, "inputHash": qc["inputHash"], "processedSequenceHash": qc["processedSequenceHash"], "preprocessing": qc["preprocessing"], "classification": classification, "modelInference": inference, "softwareVersion": "0.2.0"})
    return {"workflow": "pathogen-atlas-analysis", "results": results, "limitations": "QC, user-supplied reference similarity, and model output are distinct evidence. Model output is not calibrated or clinically validated."}


class OnlineSearch(BaseModel):
    sequence: str = Field(min_length=1, max_length=MAX_SEQUENCE_LENGTH)


@app.post("/v1/workflows/ncbi-search")
async def ncbi_search(body: OnlineSearch):
    sequence = normalize(body.sequence)
    if not sequence or set(sequence) - IUPAC:
        raise HTTPException(422, "Supply a valid nucleotide sequence.")
    if len(sequence) < 30 or len(set(sequence) & set("ACGT")) < 3:
        return {"summary": "Inconclusive: this short or compositionally limited sequence cannot support a specific organism call."}
    try:
        async with httpx.AsyncClient(timeout=45) as client:
            response = await client.post(blast_endpoint(), data={
                "CMD": "Put", "PROGRAM": "blastn", "DATABASE": "core_nt", "QUERY": sequence,
            })
            response.raise_for_status()
    except httpx.HTTPError as exc:
        raise HTTPException(502, "NCBI could not accept the search. Try again later.") from exc
    match = re.search(r"^\s*RID = ([A-Za-z0-9-]+)\s*$", response.text, re.MULTILINE)
    if not match:
        raise HTTPException(502, "NCBI returned no search identifier.")
    return {"rid": match[1], "database": "NCBI core_nt", "stage": "queued",
            "logic": "NCBI blastn compares local nucleotide alignments against the public core_nt collection."}


@app.get("/v1/workflows/ncbi-search/{rid}")
async def ncbi_result(rid: str):
    if not re.fullmatch(r"[A-Za-z0-9-]{5,40}", rid):
        raise HTTPException(422, "Invalid search ID.")
    try:
        async with httpx.AsyncClient(timeout=45) as client:
            response = await client.get(blast_endpoint(), params={
                "CMD": "Get", "RID": rid, "FORMAT_TYPE": "JSON2_S",
            })
            response.raise_for_status()
        if "Status=WAITING" in response.text:
            return {"pending": True, "stage": "searching",
                    "summary": "NCBI is comparing the sequence against its nucleotide collection."}
        report = response.json()["BlastOutput2"][0]["report"]
        search = report["results"]["search"]
        hits = search["hits"]
        if not hits:
            return {"summary": "No matching record in NCBI core_nt.", "stage": "complete",
                    "database": "NCBI core_nt", "logic": "The search completed without reportable BLAST hits."}
        best = hits[0]["hsps"][0]
        names = set()
        for hit in hits:
            if hit["hsps"][0]["bit_score"] == best["bit_score"]:
                names.update(d.get("sciname") for d in hit["description"] if d.get("sciname"))
        if len(names) != 1:
            return {"summary": "Inconclusive: the top scoring records name multiple organisms.",
                    "stage": "complete", "database": "NCBI core_nt",
                    "logic": "Tied top bit scores resolve to multiple organism names, so no single organism is reported.",
                    "tiedOrganisms": sorted(names)}
        organism = names.pop()
        return {"summary": f"Closest reported match: {organism}", "organism": organism,
                "stage": "complete", "database": "NCBI core_nt",
                "logic": "Reported the single organism among top bit-score hits. Identity, query coverage, and E-value describe alignment strength, not pathogen status.",
                "accession": hits[0]["description"][0]["accession"],
                "identity": round(100 * best["identity"] / best["align_len"], 1),
                "coverage": round(100 * (abs(best["query_to"] - best["query_from"]) + 1) / search["query_len"], 1),
                "evalue": best["evalue"]}
    except (httpx.HTTPError, ValueError, KeyError, IndexError, TypeError) as exc:
        raise HTTPException(502, "NCBI could not return this search result.") from exc
from importlib import import_module
reference_library_module = import_module(f"{__package__}.reference_library" if __package__ else "reference_library")
app.include_router(reference_library_module.router)
