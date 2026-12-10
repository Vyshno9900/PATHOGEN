import { sha256 as digestSha256 } from '@noble/hashes/sha2.js';
import { utf8ToBytes, bytesToHex } from '@noble/hashes/utils.js';
import { reverseComplement } from './reverse-complement.js';

const IUPAC = new Set('ACGTRYSWKMBDHVN');
const VALID_SEPARATOR = /[\s0-9]/g;

export function normalizeSequence(sequence) {
  return String(sequence ?? '').replace(VALID_SEPARATOR, '').toUpperCase().replaceAll('U', 'T');
}

export function validateSequence(sequence, { minLength = 1, maxLength = 1_000_000 } = {}) {
  const normalized = normalizeSequence(sequence);
  const invalid = [];
  for (let i = 0; i < normalized.length; i += 1) {
    if (!IUPAC.has(normalized[i])) invalid.push({ symbol: normalized[i], position: i + 1 });
    if (invalid.length === 50) break;
  }
  const errors = [];
  if (normalized.length < minLength) errors.push(`Sequence must contain at least ${minLength} nucleotide.`);
  if (normalized.length > maxLength) errors.push(`Sequence exceeds the ${maxLength.toLocaleString()} nucleotide input limit.`);
  if (invalid.length) errors.push(`Found ${invalid.length === 50 ? 'at least ' : ''}${invalid.length} invalid symbol(s).`);
  return { valid: errors.length === 0, normalized, errors, invalidSymbols: invalid, ambiguousCount: [...normalized].filter((base) => !'ACGT'.includes(base)).length };
}

export function parseFasta(text) {
  const lines = String(text ?? '').replace(/^\uFEFF/, '').split(/\r?\n/);
  const records = [];
  let current = null;
  let errors = [];
  lines.forEach((raw, index) => {
    const line = raw.trim();
    if (!line) return;
    if (line.startsWith('>')) {
      if (current) records.push(current);
      const header = line.slice(1).trim();
      if (!header) errors.push(`FASTA header on line ${index + 1} is empty.`);
      current = { id: header.split(/\s+/)[0] || `record_${records.length + 1}`, description: header, sequence: '' };
    } else if (!current) {
      errors.push(`Sequence data appears before the first FASTA header on line ${index + 1}.`);
    } else {
      current.sequence += line.replace(/[\s0-9]/g, '');
    }
  });
  if (current) records.push(current);
  if (!records.length && !errors.length) errors.push('No FASTA records found.');
  const seen = new Map();
  for (const record of records) {
    const seq = normalizeSequence(record.sequence);
    if (seen.has(seq)) record.duplicateOf = seen.get(seq);
    else seen.set(seq, record.id);
  }
  return { records, errors };
}

function sha256(sequence) {
  return bytesToHex(digestSha256(utf8ToBytes(sequence)));
}

function createAnalysisId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

export function analyzeSequence(input, { id = 'sequence', description = id, config = {} } = {}) {
  const original = String(input ?? '');
  const validation = validateSequence(original, config);
  if (!validation.valid) return { id, description, valid: false, errors: validation.errors, invalidSymbols: validation.invalidSymbols };
  const sequence = validation.normalized;
  const counts = Object.fromEntries([...`ACGTRYSWKMBDHVN`].map((b) => [b, 0]));
  for (const base of sequence) counts[base] = (counts[base] ?? 0) + 1;
  const canonicalLength = sequence.length - validation.ambiguousCount;
  const gcCount = counts.G + counts.C;
  const timestamp = new Date().toISOString();
  return {
    id, description, valid: true, analysisId: createAnalysisId(), analyzedAt: timestamp,
    inputHash: sha256(original), processedSequenceHash: sha256(sequence),
    preprocessing: { normalization: 'uppercase; whitespace and line numbering removed; U converted to T', ambiguousBasesPreserved: true, configuration: config },
    sequence: { length: sequence.length, canonicalLength, ambiguousCount: validation.ambiguousCount, gcCount, gcPercent: canonicalLength ? Number((gcCount / canonicalLength * 100).toFixed(3)) : null, nucleotideCounts: counts, reverseComplement: reverseComplement(sequence), normalized: sequence },
    softwareVersion: '0.1.0', classification: { status: 'unavailable', reason: 'No validated model or local reference database is configured.' }
  };
}

export function analyzeFasta(text, config = {}) {
  const parsed = parseFasta(text);
  if (parsed.errors.length) return { valid: false, errors: parsed.errors, records: [] };
  const records = parsed.records.map(({ id, description, sequence, duplicateOf }) => ({ ...analyzeSequence(sequence, { id, description, config }), ...(duplicateOf ? { duplicateOf } : {}) }));
  return { valid: records.every((record) => record.valid), errors: records.flatMap((record) => record.errors ?? []), records };
}
