const COMPLEMENT = { A: 'T', C: 'G', G: 'C', T: 'A', R: 'Y', Y: 'R', S: 'S', W: 'W', K: 'M', M: 'K', B: 'V', V: 'B', D: 'H', H: 'D', N: 'N' };

export function reverseComplement(sequence) {
  const chars = [...String(sequence ?? '').toUpperCase().replaceAll('U', 'T')];
  const unknown = chars.find((base) => !COMPLEMENT[base]);
  if (unknown) throw new TypeError(`Unsupported nucleotide symbol: ${unknown}`);
  return chars.reverse().map((base) => COMPLEMENT[base]).join('');
}
