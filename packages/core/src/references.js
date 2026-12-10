import { parseFasta, validateSequence } from './sequence.js';
import { sha256 as digestSha256 } from '@noble/hashes/sha2.js';
import { utf8ToBytes, bytesToHex } from '@noble/hashes/utils.js';

const REQUIRED = ['name', 'sourceUrl', 'version', 'license', 'attribution', 'downloadedAt'];

export function parseReferenceFasta(text, provenance) {
  const source = String(text ?? '');
  const missing = REQUIRED.filter((key) => !String(provenance?.[key] ?? '').trim());
  if (missing.length) return { valid: false, errors: missing.map((key) => `Reference provenance field “${key}” is required.`), dataset: null, records: [] };
  try {
    const url = new URL(String(provenance.sourceUrl));
    if (!['https:', 'http:', 'ftp:'].includes(url.protocol)) throw new Error();
  } catch { return { valid: false, errors: ['Reference source URL must use https, http, or ftp.'], dataset: null, records: [] }; }
  const parsed = parseFasta(source);
  if (parsed.errors.length) return { valid: false, errors: parsed.errors, dataset: null, records: [] };
  const errors = [];
  if (parsed.records.length > 100) errors.push('Reference import is limited to 100 records per file.');
  const identifiers = new Set();
  const records = parsed.records.map((record, index) => {
    const validation = validateSequence(record.sequence, { minLength: 1, maxLength: 10_000 });
    if (!validation.valid) errors.push(`${record.id}: ${validation.errors.join(' ')}`);
    const taxid = record.description.match(/(?:\[?taxid[=:]\s*)(\d+)/i)?.[1] ?? null;
    const organism = record.description.match(/organism=["']?(.+?)["']?(?=\s+(?:taxid|source|strain)=|$)/i)?.[1]?.replaceAll('_', ' ') ?? null;
    if (!record.id || /^record_\d+$/.test(record.id)) errors.push(`Record ${index + 1} needs a stable accession/identifier in its FASTA header.`);
    if (identifiers.has(record.id)) errors.push(`${record.id}: duplicate reference accession.`);
    identifiers.add(record.id);
    if (!organism) errors.push(`${record.id}: add an “organism=Scientific_name” label to the FASTA header.`);
    if (!taxid || !/^\d+$/.test(taxid)) errors.push(`${record.id}: add a valid NCBI taxid= value to the FASTA header.`);
    return { accession: record.id, taxid: taxid ? Number(taxid) : null, organism, sequence: validation.normalized, description: record.description };
  });
  if (errors.length) return { valid: false, errors, dataset: null, records: [] };
  const normalizedProvenance = Object.fromEntries(REQUIRED.map((key) => [key, String(provenance[key]).trim()]));
  return {
    valid: true,
    errors: [],
    dataset: { ...normalizedProvenance, recordCount: records.length, contentSha256: bytesToHex(digestSha256(utf8ToBytes(source))), importedAt: new Date().toISOString() },
    records,
  };
}
