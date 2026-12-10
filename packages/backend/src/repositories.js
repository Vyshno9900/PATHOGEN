import { requireUser } from './index.js';
import { reverseComplement } from '@pathogen/core';
import { parseReferenceFasta } from '@pathogen/core';

const resultStatus = (classification) => classification?.status === 'inconclusive' ? 'inconclusive' : classification?.status === 'unavailable' ? 'unavailable' : 'complete';

export async function saveAnalysisRecord(client, record, { retainSequence = true } = {}) {
  const { data: { user }, error: authError } = await client.auth.getUser();
  if (authError) throw authError;
  const userId = requireUser(user);
  const { data: previous, error: lookupError } = await client.from('analyses').select('id').eq('user_id', userId).eq('client_analysis_id', record.analysisId).maybeSingle();
  if (lookupError) throw lookupError;
  if (previous?.id) return previous.id;
  const s = record.sequence;
  const payload = {
    user_id: userId,
    client_analysis_id: record.analysisId,
    sequence_label: record.description || record.id || 'sequence',
    input_sha256: record.inputHash,
    processed_sha256: record.processedSequenceHash,
    sequence_length: s.length,
    preprocessing: record.preprocessing,
    statistics: { canonicalLength: s.canonicalLength, ambiguousCount: s.ambiguousCount, gcCount: s.gcCount, gcPercent: s.gcPercent, nucleotideCounts: s.nucleotideCounts },
    result_status: resultStatus(record.classification),
    software_version: record.softwareVersion,
    retained_sequence: retainSequence ? s.normalized : null,
  };
  const { data, error } = await client.from('analyses').insert(payload).select('id').single();
  if (error) throw error;
  const classification = { ...(record.classification || { status: 'unavailable', reason: 'No model or local references configured.' }), ...(record.modelInference ? { modelInference: record.modelInference } : {}) };
  const method = classification.status === 'reference_similarity_only' ? 'reference_similarity' : classification.status === 'ml_prediction' ? 'ml_prediction' : 'inconclusive';
  const { error: predictionError } = await client.from('analysis_predictions').insert({ analysis_id: data.id, method, taxid: null, scientific_name: null, score: null, score_semantics: null, evidence: classification });
  if (predictionError) {
    await client.from('analyses').delete().eq('id', data.id).eq('user_id', userId);
    throw predictionError;
  }
  const matches = (classification.topMatches || []).filter((match) => !match.error && match.alignment?.score >= 0);
  if (matches.length) {
    const provenance = record.referenceDataset ? { name: record.referenceDataset.name, sourceUrl: record.referenceDataset.sourceUrl, version: record.referenceDataset.version, license: record.referenceDataset.license, attribution: record.referenceDataset.attribution, downloadedAt: record.referenceDataset.downloadedAt, recordCount: record.referenceDataset.recordCount, contentSha256: record.referenceDataset.contentSha256 } : { source: 'user-provided local references; provenance not available' };
    const { error: matchError } = await client.from('reference_matches').insert(matches.map((match) => ({ analysis_id: data.id, dataset_id: null, accession: match.accession, taxid: match.taxid, scientific_name: match.organism, identity_percent: match.alignment?.identity, query_coverage_percent: match.alignment?.queryCoverage, e_value: null, bit_score: match.alignment?.score, provenance: { ...provenance, method: 'Smith–Waterman local alignment', scoreSemantics: 'raw alignment score; not calibrated confidence' } })));
    if (matchError) {
      await client.from('analyses').delete().eq('id', data.id).eq('user_id', userId);
      throw matchError;
    }
  }
  return data.id;
}

export async function listAnalysisRecords(client, { limit = 100 } = {}) {
  const { data: { user }, error: authError } = await client.auth.getUser();
  if (authError) throw authError;
  const userId = requireUser(user);
  const { data, error } = await client.from('analyses').select('id,user_id,client_analysis_id,sequence_label,input_sha256,processed_sha256,sequence_length,preprocessing,statistics,result_status,software_version,model_version_id,reference_dataset_id,retained_sequence,created_at,updated_at,analysis_predictions(*),reference_matches(*)').eq('user_id', userId).order('created_at', { ascending: false }).limit(Math.min(limit, 500));
  if (error) throw error;
  return data;
}

export function mapCloudAnalysis(row) {
  const statistics = row.statistics || {};
  const sequence = row.retained_sequence || '';
  const classification = row.analysis_predictions?.[0]?.evidence || { status: row.result_status };
  return {
    id: row.sequence_label,
    analysisId: row.client_analysis_id || row.id,
    cloudId: row.id,
    description: row.sequence_label,
    valid: true,
    analyzedAt: row.created_at,
    inputHash: row.input_sha256,
    processedSequenceHash: row.processed_sha256,
    softwareVersion: row.software_version,
    preprocessing: row.preprocessing,
    sequence: { ...statistics, length: row.sequence_length, reverseComplement: sequence ? reverseComplement(sequence) : 'Not retained', normalized: sequence || 'Sequence not retained.' },
    classification: classification,
    modelInference: classification.modelInference || null,
    referenceDataset: classification.referenceDataset || null,
    storage: 'cloud',
  };
}

export function mergeCloudHistory(localHistory, cloudRows) {
  const cloudById = new Map((cloudRows || []).map((row) => [row.client_analysis_id || row.id, mapCloudAnalysis(row)]));
  const merged = [];
  const seen = new Set();
  for (const entry of localHistory || []) {
    const records = [];
    for (const record of entry.records || []) {
      const remote = cloudById.get(record.analysisId);
      if (remote) { records.push(remote); seen.add(record.analysisId); }
      else if (record.storage !== 'cloud') records.push(record);
    }
    if (records.length) merged.push({ ...entry, records });
  }
  for (const [id, record] of cloudById) {
    if (seen.has(id)) continue;
    merged.push({ id, createdAt: record.analyzedAt, records: [record] });
  }
  return merged.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

export async function deleteAnalysisRecord(client, analysisId) {
  const { data: { user }, error: authError } = await client.auth.getUser();
  if (authError) throw authError;
  const userId = requireUser(user);
  const { data: analysis, error: analysisLookupError } = await client.from('analyses').select('client_analysis_id').eq('id', analysisId).eq('user_id', userId).maybeSingle();
  if (analysisLookupError) throw analysisLookupError;
  if (analysis?.client_analysis_id) {
    const { error: tombstoneError } = await client.from('analysis_tombstones').upsert({ user_id: userId, client_analysis_id: analysis.client_analysis_id }, { onConflict: 'user_id,client_analysis_id' });
    if (tombstoneError) throw tombstoneError;
  }
  const { data: reports, error: reportError } = await client.from('reports').select('storage_path').eq('analysis_id', analysisId).eq('user_id', userId);
  if (reportError) throw reportError;
  if (reports?.length) {
    const { error: storageError } = await client.storage.from('analysis-reports').remove(reports.map((report) => report.storage_path));
    if (storageError) throw storageError;
  }
  const { error } = await client.from('analyses').delete().eq('id', analysisId).eq('user_id', userId);
  if (error) throw error;
}

export async function syncLocalAnalyses(client, localRecords) {
  const { data: { user }, error: authError } = await client.auth.getUser();
  if (authError) throw authError;
  const userId = requireUser(user);
  const { data: tombstones, error: tombstoneError } = await client.from('analysis_tombstones').select('client_analysis_id').eq('user_id', userId);
  if (tombstoneError) throw tombstoneError;
  const deleted = new Set((tombstones || []).map((row) => row.client_analysis_id));
  const { data: existing, error: existingError } = await client.from('analyses').select('client_analysis_id').eq('user_id', userId);
  if (existingError) throw existingError;
  const cloudIds = new Set((existing || []).map((row) => row.client_analysis_id));
  for (const record of localRecords) {
    if (!record?.analysisId || deleted.has(record.analysisId) || cloudIds.has(record.analysisId)) continue;
    await saveAnalysisRecord(client, record);
  }
  return { deletedIds: [...deleted] };
}

export function subscribeToUserChanges(client, userId, onChange) {
  const channel = client.channel(`pathogen-user-${userId}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'analyses', filter: `user_id=eq.${userId}` }, onChange)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'reference_datasets', filter: `user_id=eq.${userId}` }, onChange)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles', filter: `id=eq.${userId}` }, onChange)
    // Child rows have owner-scoped SELECT policies through analyses; subscribe
    // without filters because these tables do not carry user_id themselves.
    .on('postgres_changes', { event: '*', schema: 'public', table: 'analysis_predictions' }, onChange)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'reference_matches' }, onChange)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'reports', filter: `user_id=eq.${userId}` }, onChange)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'analysis_tombstones', filter: `user_id=eq.${userId}` }, onChange)
    .subscribe((status) => { if (status === 'SUBSCRIBED') onChange({ type: 'reconnected' }); });
  return () => { client.removeChannel(channel); };
}

export async function saveReferenceDataset(client, catalog) {
  const { data: { user }, error: authError } = await client.auth.getUser();
  if (authError) throw authError;
  const userId = requireUser(user);
  const dataset = catalog?.dataset;
  if (!dataset?.contentSha256) throw new TypeError('Reference dataset is missing its content hash.');
  const fasta = catalog.sourceFasta || (catalog.records || []).map((record) => `>${record.accession} taxid=${record.taxid ?? '0'} organism=${String(record.organism || 'unknown').replace(/\s+/g, '_')}\n${record.sequence}`).join('\n');
  const path = `${userId}/${dataset.contentSha256}.fasta`;
  const { error: uploadError } = await client.storage.from('reference-datasets').upload(path, new Blob([fasta], { type: 'text/plain' }), { contentType: 'text/plain', upsert: true });
  if (uploadError) throw uploadError;
  const row = { user_id: userId, name: dataset.name, source_url: dataset.sourceUrl, version: dataset.version, downloaded_at: dataset.downloadedAt, record_count: dataset.recordCount, organism_coverage: dataset.organismCoverage || [], license: dataset.license, attribution: dataset.attribution, content_sha256: dataset.contentSha256, import_status: 'imported', storage_path: path };
  const { data, error } = await client.from('reference_datasets').upsert(row, { onConflict: 'user_id,content_sha256' }).select('*').single();
  if (error) throw error;
  return data;
}

export async function listReferenceDatasets(client) {
  const { data: { user }, error: authError } = await client.auth.getUser();
  if (authError) throw authError;
  requireUser(user);
  const { data, error } = await client.from('reference_datasets').select('*').eq('user_id', user.id).eq('import_status', 'imported').order('created_at', { ascending: false }).limit(20);
  if (error) throw error;
  return data || [];
}

export async function downloadReferenceDataset(client, row) {
  if (!row?.storage_path || !row.content_sha256) throw new TypeError('Cloud reference dataset is missing its private storage path or hash.');
  const { data, error } = await client.storage.from('reference-datasets').download(row.storage_path);
  if (error) throw error;
  const sourceFasta = await data.text();
  const parsed = parseReferenceFasta(sourceFasta, { name: row.name, sourceUrl: row.source_url, version: row.version, license: row.license, attribution: row.attribution, downloadedAt: row.downloaded_at });
  if (!parsed.valid || parsed.dataset.contentSha256 !== row.content_sha256) throw new Error('Downloaded reference FASTA failed its provenance or content-hash check.');
  return { dataset: parsed.dataset, records: parsed.records, sourceFasta };
}

export async function syncReferenceCatalog(client, localCatalog) {
  if (localCatalog?.dataset) await saveReferenceDataset(client, localCatalog);
  const rows = await listReferenceDatasets(client);
  if (!rows.length) return localCatalog?.storage === 'cloud' ? null : localCatalog || null;
  const localHash = localCatalog?.dataset?.contentSha256;
  const remote = rows[0];
  if (remote.content_sha256 === localHash) return { ...localCatalog, storage: 'cloud', cloudId: remote.id };
  return { ...(await downloadReferenceDataset(client, remote)), storage: 'cloud', cloudId: remote.id };
}

export async function deleteReferenceDataset(client, datasetId) {
  const { data: { user }, error: authError } = await client.auth.getUser();
  if (authError) throw authError;
  const userId = requireUser(user);
  const { data: rows, error: lookupError } = await client.from('reference_datasets').select('storage_path').eq('id', datasetId).eq('user_id', userId).limit(1);
  if (lookupError) throw lookupError;
  if (rows?.[0]?.storage_path) {
    const { error } = await client.storage.from('reference-datasets').remove([rows[0].storage_path]);
    if (error) throw error;
  }
  const { error } = await client.from('reference_datasets').delete().eq('id', datasetId).eq('user_id', userId);
  if (error) throw error;
}

export async function uploadAnalysisReport(client, analysisId, { format, bytes, contentType }) {
  const { data: { user }, error: authError } = await client.auth.getUser();
  if (authError) throw authError;
  const userId = requireUser(user);
  const expectedTypes = { pdf: 'application/pdf', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', csv: 'text/csv' };
  if (!Object.hasOwn(expectedTypes, format) || contentType !== expectedTypes[format]) throw new TypeError('Report format and MIME type do not match.');
  if (!(bytes instanceof Uint8Array) || bytes.byteLength > 10 * 1024 * 1024) throw new TypeError('Report must be a Uint8Array no larger than 10 MiB.');
  const id = globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  const path = `${userId}/${analysisId}/${id}.${format}`;
  const { error: uploadError } = await client.storage.from('analysis-reports').upload(path, bytes, { contentType, upsert: false });
  if (uploadError) throw uploadError;
  const { data, error } = await client.from('reports').insert({ user_id: userId, analysis_id: analysisId, storage_path: path, format }).select('*').single();
  if (error) {
    await client.storage.from('analysis-reports').remove([path]);
    throw error;
  }
  return data;
}

export async function updateProfile(client, updates) {
  const { data: { user }, error: authError } = await client.auth.getUser();
  if (authError) throw authError;
  const userId = requireUser(user);
  const allowed = { display_name: String(updates.display_name || '').slice(0, 120) };
  const { data, error } = await client.from('profiles').update(allowed).eq('id', userId).select('*').single();
  if (error) throw error;
  return data;
}
