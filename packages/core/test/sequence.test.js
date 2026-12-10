import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeFasta, analyzeSequence, parseFasta, parseReferenceFasta, validateSequence, reverseComplement, classifyAgainstReferences } from '../src/index.js';

test('normalizes case, whitespace and U while preserving ambiguity', () => {
  const result = validateSequence(' au gc\nRYSWKMBDHVN ');
  assert.equal(result.valid, true);
  assert.equal(result.normalized, 'ATGCRYSWKMBDHVN');
  assert.equal(result.ambiguousCount, 11);
});

test('rejects invalid symbols and reports sequence positions', () => {
  const result = validateSequence('ACGTZ');
  assert.equal(result.valid, false);
  assert.deepEqual(result.invalidSymbols, [{ symbol: 'Z', position: 5 }]);
});

test('enforces sequence length bounds', () => {
  assert.equal(validateSequence('AC', { minLength: 3 }).valid, false);
  assert.equal(validateSequence('ACGT', { maxLength: 3 }).valid, false);
});

test('parses multiple FASTA records and marks duplicate sequences', () => {
  const parsed = parseFasta('>one first\nACGT\n>two\nACGT\n>three\nAAAA');
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.records.length, 3);
  assert.equal(parsed.records[1].duplicateOf, 'one');
});

test('rejects sequence lines before a FASTA header', () => {
  assert.match(parseFasta('ACGT\n>one\nTT').errors[0], /before the first FASTA header/);
});

test('computes composition, canonical GC percentage, hashes and reverse complement', () => {
  const result = analyzeSequence('acgtN', { id: 'test' });
  assert.equal(result.valid, true);
  assert.equal(result.sequence.length, 5);
  assert.equal(result.sequence.canonicalLength, 4);
  assert.equal(result.sequence.gcCount, 2);
  assert.equal(result.sequence.gcPercent, 50);
  assert.equal(result.sequence.ambiguousCount, 1);
  assert.equal(result.sequence.nucleotideCounts.N, 1);
  assert.equal(result.sequence.reverseComplement, 'NACGT');
  assert.match(result.inputHash, /^[0-9a-f]{64}$/);
  assert.match(result.processedSequenceHash, /^[0-9a-f]{64}$/);
  assert.equal(result.classification.status, 'unavailable');
});

test('reverse-complements all IUPAC nucleotide codes', () => {
  assert.equal(reverseComplement('ACGTRYSWKMBDHVN'), 'NBDHVKMWSRYACGT');
});

test('analyzes every FASTA record and carries duplicate annotations', () => {
  const result = analyzeFasta('>one\nACGT\n>two\nACGT');
  assert.equal(result.valid, true);
  assert.equal(result.records.length, 2);
  assert.equal(result.records[1].duplicateOf, 'one');
});

test('classification remains unavailable with an empty reference set', () => {
  assert.equal(classifyAgainstReferences('ACGT', []).status, 'unavailable');
});

test('reference imports require provenance metadata before parsing sequences', () => {
  const result = parseReferenceFasta('>REF taxid=562 organism=Escherichia_coli\nACGT', {});
  assert.equal(result.valid, false);
  assert.equal(result.records.length, 0);
  assert.equal(result.errors.length, 6);
});

test('parses traceable reference FASTA and reports its actual content hash and count', () => {
  const provenance = { name: 'Local test set', sourceUrl: 'https://example.org/ref', version: '1', license: 'CC0', attribution: 'Example', downloadedAt: '2026-12-10' };
  const result = parseReferenceFasta('>REF_1 taxid=562 organism=Escherichia_coli\nACGTACGTACGT', provenance);
  assert.equal(result.valid, true);
  assert.equal(result.dataset.recordCount, 1);
  assert.match(result.dataset.contentSha256, /^[0-9a-f]{64}$/);
  assert.equal(result.records[0].organism, 'Escherichia coli');
  assert.equal(result.records[0].taxid, 562);
});

test('returns a labeled reference similarity match but never a pathogen confirmation', () => {
  const result = classifyAgainstReferences('ACGTACGTACGT', [{ accession: 'REF_1', organism: 'Example bacterium', taxid: 123, sequence: 'TTACGTACGTACGTAA' }]);
  assert.equal(result.status, 'reference_similarity_only');
  assert.equal(result.prediction.organism, 'Example bacterium');
  assert.equal(result.prediction.alignment.identity, 100);
  assert.equal(result.prediction.alignment.queryCoverage, 100);
  assert.match(result.caveat, /not a calibrated ML classification/);
});

test('does not force a match when local alignment score is below threshold', () => {
  const result = classifyAgainstReferences('AAAAAAAAAA', [{ accession: 'REF_1', organism: 'Example', sequence: 'CCCCCCCCCC' }]);
  assert.equal(result.status, 'inconclusive');
});
