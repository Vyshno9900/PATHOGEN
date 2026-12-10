const scorePair = (left, right) => left === right ? 2 : -1;

// Smith–Waterman local alignment; a similarity baseline, not a learned classifier.
export function localAlignment(query, reference, { gap = -2, maxCells = 8_000_000 } = {}) {
  const q = String(query).toUpperCase();
  const r = String(reference).toUpperCase();
  if (!q || !r) return { score: 0, identity: 0, queryCoverage: 0, alignedLength: 0 };
  const width = r.length + 1;
  const cells = (q.length + 1) * width;
  if (cells > maxCells) throw new RangeError(`Local alignment exceeds the ${maxCells.toLocaleString()} cell resource limit.`);
  const trace = new Uint8Array(cells);
  let previous = new Int32Array(width);
  let best = { score: 0, i: 0, j: 0 };
  for (let i = 1; i <= q.length; i += 1) {
    const current = new Int32Array(width);
    for (let j = 1; j <= r.length; j += 1) {
      const at = i * width + j;
      const options = [0, previous[j - 1] + scorePair(q[i - 1], r[j - 1]), previous[j] + gap, current[j - 1] + gap];
      let direction = 0;
      for (let k = 1; k < options.length; k += 1) if (options[k] > options[direction]) direction = k;
      const value = options[direction];
      current[j] = value;
      trace[at] = direction;
      if (value > best.score) best = { score: value, i, j };
    }
    previous = current;
  }
  let { i, j } = best;
  let matches = 0;
  let alignedLength = 0;
  let queryBases = 0;
  while (i > 0 && j > 0) {
    const at = i * width + j;
    const direction = trace[at];
    if (!direction) break;
    if (direction === 1) {
      alignedLength += 1;
      queryBases += 1;
      if (q[i - 1] === r[j - 1]) matches += 1;
      i -= 1; j -= 1;
    } else if (direction === 2) {
      alignedLength += 1; queryBases += 1; i -= 1;
    } else {
      alignedLength += 1; j -= 1;
    }
  }
  return { score: best.score, identity: alignedLength ? Number((matches / alignedLength * 100).toFixed(3)) : 0, queryCoverage: q.length ? Number((queryBases / q.length * 100).toFixed(3)) : 0, alignedLength };
}

export function classifyAgainstReferences(query, references, { minimumScore = 20, maxTotalCells = 20_000_000 } = {}) {
  if (!Array.isArray(references) || references.length === 0) return { status: 'unavailable', reason: 'No local reference sequences are configured.' };
  const totalCells = references.reduce((total, reference) => total + (String(query).length + 1) * (String(reference.sequence ?? '').length + 1), 0);
  if (totalCells > maxTotalCells) return { status: 'unavailable', reason: `Reference comparison exceeds the ${maxTotalCells.toLocaleString()} cell total resource limit.`, topMatches: [] };
  const ranked = references.map((reference) => {
    try { return { accession: reference.accession, taxid: reference.taxid, organism: reference.organism, alignment: localAlignment(query, reference.sequence) }; }
    catch (error) { return { accession: reference.accession, taxid: reference.taxid, organism: reference.organism, error: error.message, alignment: { score: -1, identity: null, queryCoverage: null, alignedLength: null } }; }
  }).sort((a, b) => b.alignment.score - a.alignment.score);
  if (ranked.every((match) => match.error)) return { status: 'unavailable', reason: 'All reference comparisons exceeded the configured alignment resource limit.', topMatches: ranked.slice(0, 5) };
  const top = ranked[0];
  if (top.alignment.score < minimumScore) return { status: 'inconclusive', reason: 'No reference met the configured minimum local-alignment score.', topMatches: ranked.slice(0, 5) };
  return { status: 'reference_similarity_only', prediction: top, topMatches: ranked.slice(0, 5), caveat: 'This is a local sequence similarity match, not a calibrated ML classification or confirmation of pathogenicity.' };
}
