import { parseReferenceFasta } from '@pathogen/core';
export async function runPythonAnalysis(workflowUrl, accessToken, records, referenceCatalog) {
  const url = String(workflowUrl || '').replace(/\/$/, '');
  if (!url || !accessToken) return null;
  const response = await fetch(`${url}/v1/workflows/analyze`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
    body: JSON.stringify({
      records: records.map((record) => ({ id: record.id, description: record.description, sequence: record.sequence.normalized })),
      references: (referenceCatalog?.records || []).map(({ accession, taxid, organism, sequence }) => ({ accession, taxid, organism, sequence })),
      reference_dataset: referenceCatalog?.dataset || null,
    }),
  });
  let payload;
  try { payload = await response.json(); } catch { payload = {}; }
  if (!response.ok) throw new Error(payload.detail || `Python workflow returned HTTP ${response.status}.`);
  if (!Array.isArray(payload.results) || payload.results.length !== records.length) throw new Error('Python workflow returned an incomplete analysis batch.');
  return payload.results;
}

export async function lookupOrganism(baseUrl, sequence, onProgress = () => {}) {
  const endpoint = (baseUrl || '').replace(/\/$/, '') + '/v1/workflows/ncbi-search';
  try {
    const response = await fetch(endpoint, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sequence }),
    });
    if (!response.ok) throw new Error();
    const job = await response.json();
    if (job.summary) return job;
    if (!job.rid) throw new Error();
    onProgress({ summary: 'NCBI BLAST accepted the sequence. Waiting for the search to finish…', stage: 'queued', database: job.database });
    for (let attempt = 0; attempt < 15; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 10000));
      const status = await fetch(endpoint + '/' + encodeURIComponent(job.rid));
      if (!status.ok) throw new Error();
      const result = await status.json();
      if (result.pending) {
        onProgress({ ...result, database: job.database, elapsedSeconds: (attempt + 1) * 10 });
        continue;
      }
      if (result.summary) return result;
      throw new Error();
    }
    return { summary: 'NCBI search timed out. Try again later.' };
  } catch {
    return { summary: 'Organism lookup unavailable. Check the workflow service and try again.' };
  }
}
export async function loadArchiveLibrary(baseUrl = '') {
  const response = await fetch(baseUrl.replace(/\/$/, '') + '/v1/workflows/reference-library');
  if (!response.ok) throw new Error('Online reference archives are unavailable.');
  const { records, downloadedAt, partial } = await response.json();
  const sourceFasta = records.map(record => record.fasta).join('');
  const metadata = {
    name: 'Public 16S marker references',
    sourceUrl: records[0].sourceUrl,
    version: records.map(record => record.accession).join(', '),
    license: 'INSDC data access policy',
    attribution: records.map(record => record.provider + ' ' + record.sourceUrl).join('; '),
    downloadedAt,
  };
  const parsed = parseReferenceFasta(sourceFasta, metadata);
  if (!parsed.valid) throw new Error('Archive sequence validation failed.');
  return { ...parsed, sourceFasta, sources: records, partial };
}
