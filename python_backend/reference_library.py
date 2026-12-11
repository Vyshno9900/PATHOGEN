import asyncio
import io
import os
import re
from typing import Literal
import time
from datetime import date

import httpx
from Bio import SeqIO
from fastapi import APIRouter, HTTPException

router = APIRouter()
_cache = None
_lock = asyncio.Lock()


async def fetch_marker(client, provider, setting, accession, fmt):
    default_urls = {
        "ENA_RECORD_URL": "https://www.ebi.ac.uk/ena/browser/api/embl",
        "DDBJ_RECORD_URL": "https://getentry.ddbj.nig.ac.jp/getentry/na",
    }
    base = (os.getenv(setting, "").strip() or default_urls.get(setting, "")).rstrip("/")
    if not base.startswith("https://"):
        raise ValueError("Archive connection missing")
    url = f"{base}/{accession}"
    response = await client.get(url)
    response.raise_for_status()
    record = SeqIO.read(io.StringIO(response.text), fmt)
    if record.id != accession or len(record.seq) > 10000:
        raise ValueError("Unexpected archive record")
    source = next(feature for feature in record.features if feature.type == "source")
    taxid = next(x[6:] for x in source.qualifiers["db_xref"] if x.startswith("taxon:"))
    organism = record.annotations["organism"]
    return {"accession": record.id, "organism": organism, "provider": provider,
            "sourceUrl": url, "length": len(record.seq),
            "fasta": f">{record.id} taxid={taxid} organism={organism}\n{record.seq}\n"}


@router.get("/v1/workflows/reference-library")
async def reference_library():
    global _cache
    async with _lock:
        if _cache and time.monotonic() < _cache[0]:
            return _cache[1]
        async with httpx.AsyncClient(timeout=15, follow_redirects=True) as client:
            results = await asyncio.gather(
                fetch_marker(client, "ENA", "ENA_RECORD_URL", "ON394478.1", "embl"),
                fetch_marker(client, "DDBJ", "DDBJ_RECORD_URL", "X60646.1", "genbank"),
                return_exceptions=True,
            )
        records = [item for item in results if isinstance(item, dict)]
        if not records:
            raise HTTPException(503, "Reference archives could not be reached.")
        payload = {"records": records, "downloadedAt": date.today().isoformat(),
                   "partial": len(records) < len(results)}
        _cache = (time.monotonic() + (120 if payload["partial"] else 86400), payload)
        return payload

@router.get("/v1/workflows/reference-catalog")
async def reference_catalog(query: str = "Bacillus subtilis", page: int = 1, mode: Literal["all", "id", "name"] = "all"):
    """Browse public nucleotide metadata without transferring sequence files."""
    query = query.strip()
    if not (1 if mode == "id" else 2) <= len(query) <= 150 or not 1 <= page <= 500:
        raise HTTPException(422, "Enter a search term of 2–150 characters and a page from 1–500.")
    term = query
    if mode == "id":
        if not re.fullmatch(r"[A-Za-z0-9_]+(?:\.\d+)?", query):
            raise HTTPException(422, "Enter a nucleotide accession or numeric record ID.")
        field = "UID" if query.isdecimal() else "Accession"
        term = f"{query}[{field}]"
    elif mode == "name":
        if any(char in query for char in '"[]'):
            raise HTTPException(422, "Enter an organism name without quotes or field tags.")
        term = f'"{query}"[Organism]'
    base = (os.getenv("NCBI_CATALOG_URL", "").strip() or "https://eutils.ncbi.nlm.nih.gov/entrez/eutils").rstrip("/")
    if not base.startswith("https://"):
        raise HTTPException(503, "Archive catalog connection is not configured.")
    size = 20
    try:
        async with httpx.AsyncClient(timeout=30) as client:
            response = await client.get(base + "/esearch.fcgi", params={
                "db": "nuccore", "term": term, "retmode": "json",
                "retstart": (page - 1) * size, "retmax": size,
            })
            response.raise_for_status()
            search = response.json()["esearchresult"]
            ids = search["idlist"]
            rows = []
            if ids:
                response = await client.get(base + "/esummary.fcgi", params={
                    "db": "nuccore", "id": ",".join(ids), "retmode": "json",
                })
                response.raise_for_status()
                summaries = response.json()["result"]
                for uid in ids:
                    item = summaries[uid]
                    rows.append({"accession": item["accessionversion"], "title": item["title"],
                                 "length": item["slen"], "uid": uid})
        return {"records": rows, "total": int(search["count"]), "page": page, "pageSize": size}
    except (httpx.HTTPError, ValueError, KeyError) as exc:
        raise HTTPException(502, "The nucleotide catalog is unavailable. Please retry.") from exc
