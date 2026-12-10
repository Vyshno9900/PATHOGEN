const safe = (value) => String(value ?? '').replace(/[\r\n]+/g, ' ');
const provenanceRows = (record) => {
  const dataset = record.referenceDataset;
  const classification = record.classification || { status: 'unavailable' };
  const top = classification.topMatches || [];
  return [
    ['Analysis ID', record.analysisId], ['Sequence ID', record.id], ['Description', record.description],
    ['Timestamp UTC', record.analyzedAt], ['Input SHA-256', record.inputHash], ['Processed SHA-256', record.processedSequenceHash],
    ['Preprocessing', JSON.stringify(record.preprocessing)], ['Software version', record.softwareVersion],
    ['Sequence length (nt)', record.sequence?.length], ['GC % of canonical bases', record.sequence?.gcPercent],
    ['Nucleotide counts', JSON.stringify(record.sequence?.nucleotideCounts)], ['Ambiguous IUPAC bases preserved', record.sequence?.ambiguousCount],
    ['NCBI organism lookup', classification.online?.summary || 'No online search recorded'],
    ['NCBI accession', classification.online?.accession ?? ''],
    ['NCBI identity (%)', classification.online?.identity ?? ''],
    ['NCBI query coverage (%)', classification.online?.coverage ?? ''],
    ['NCBI E-value', classification.online?.evalue ?? ''],
    ['Model name', record.modelInference?.modelName || 'None installed'], ['Model version', record.modelInference?.modelRevision || 'Not available'], ['Model status', record.modelInference?.status || 'unavailable'], ['Raw model output', JSON.stringify(record.modelInference?.output ?? null)],
    ['Result category', classification.status], ['Taxonomic label', classification.prediction?.organism ? `Reference label only: ${classification.prediction.organism} (taxid ${classification.prediction.taxid ?? 'not supplied'})` : 'No taxonomic classification assigned'],
    ['Reference dataset', dataset?.name || 'None installed'], ['Reference source', dataset?.sourceUrl || 'Not available'],
    ['Reference version', dataset?.version || 'Not available'], ['Reference downloaded date', dataset?.downloadedAt || 'Not available'],
    ['Reference license', dataset?.license || 'Not available'], ['Reference attribution', dataset?.attribution || 'Not available'],
    ['Reference observed record count', dataset?.recordCount ?? 'Not available'], ['Reference file SHA-256', dataset?.contentSha256 || 'Not available'],
    ['Reference matches (top 5)', JSON.stringify(top.slice(0, 5))],
    ['Limitations', 'Local reference similarity is not a calibrated ML prediction, experimental confirmation, or clinical diagnosis. Weak/absent matches remain inconclusive.'],
  ];
};

export function downloadJson(value, filename) {
  const blob = new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' });
  save(blob, filename);
}
export function downloadCsv(record) {
  const rows = [['field', 'value'], ...provenanceRows(record).map(([key, value]) => [key, value])];
  save(new Blob([rows.map((row) => row.map((cell) => `"${safe(cell).replaceAll('"', '""')}"`).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }), `${record.id || 'sequence'}-report.csv`);
}
export async function downloadXlsx(record) {
  const XLSX = await import('@e965/xlsx');
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Field', 'Value'], ...provenanceRows(record)]), 'Analysis');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Base', 'Count'], ...Object.entries(record.sequence?.nucleotideCounts || {})]), 'Composition');
  const matches = record.classification?.topMatches || [];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Accession', 'Taxid', 'Organism label', 'Alignment score', 'Identity %', 'Query coverage %'], ...matches.map((m) => [m.accession, m.taxid, m.organism, m.alignment?.score, m.alignment?.identity, m.alignment?.queryCoverage])]), 'Reference matches');
  XLSX.writeFile(wb, `${record.id || 'sequence'}-report.xlsx`);
}
export async function downloadPdf(record) {
  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({ unit: 'mm', format: 'a4' });
  const drawHeader = () => {
    pdf.setFillColor(7, 19, 30); pdf.rect(0, 0, 210, 34, 'F');
    pdf.setTextColor(255, 255, 255); pdf.setFontSize(16); pdf.text('PATHOGEN ATLAS', 15, 17);
    pdf.setFontSize(9); pdf.setTextColor(184, 202, 215); pdf.text('SEQUENCE ANALYSIS REPORT · RESEARCH WORKSPACE', 15, 26);
  };
  drawHeader();
  pdf.setTextColor(25, 39, 52); pdf.setFontSize(13); pdf.text(pdf.splitTextToSize(safe(record.description || record.id), 178), 15, 46);
  let y = 57;
  pdf.setFontSize(8.5);
  for (const [label, raw] of provenanceRows(record)) {
    const value = safe(raw);
    const wrapped = pdf.splitTextToSize(value, 125);
    const rowHeight = Math.max(6, wrapped.length * 4.1);
    if (y + rowHeight > 280) { pdf.addPage(); drawHeader(); y = 46; }
    pdf.setTextColor(80, 100, 115); pdf.text(pdf.splitTextToSize(safe(label), 55), 15, y);
    pdf.setTextColor(25, 39, 52); pdf.text(wrapped, 75, y);
    y += rowHeight + 2;
  }
  pdf.save(`${record.id || 'sequence'}-report.pdf`);
}
function save(blob, name) { const url = URL.createObjectURL(blob); const anchor = document.createElement('a'); anchor.href = url; anchor.download = name; anchor.click(); URL.revokeObjectURL(url); }
