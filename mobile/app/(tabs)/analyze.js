import React, { useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import * as Print from 'expo-print';
import * as XLSX from '@e965/xlsx';
import { analyzeFasta, analyzeSequence, classifyAgainstReferences } from '@pathogen/core';
import { getNativeSupabase } from '@pathogen/backend/native';
import { saveAnalysisRecord } from '@pathogen/backend/repositories';
import { loadArchiveLibrary, lookupOrganism, runPythonAnalysis } from '@pathogen/backend/workflows';
import { saveHistory, getHistory, getReferenceCatalog } from '../../src/storage.js';
import { colors } from '../../src/theme.js';
import { Button, Card, Eyebrow, Screen, SectionTitle, Status } from '../../src/ui.jsx';

const maxBytes = 5 * 1024 * 1024;
const escapeHtml = (value) => String(value ?? '').replace(/[&<>\"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const reportRows = (record) => {
  const dataset = record.referenceDataset;
  const classification = record.classification || { status: 'unavailable' };
  const matches = classification.topMatches || [];
  return [
    ['Analysis ID', record.analysisId], ['Sequence ID', record.id], ['Description', record.description], ['Timestamp UTC', record.analyzedAt],
    ['Input SHA-256', record.inputHash], ['Processed SHA-256', record.processedSequenceHash], ['Preprocessing', JSON.stringify(record.preprocessing)],
    ['Software version', record.softwareVersion], ['Length (nt)', record.sequence?.length], ['GC % of canonical bases', record.sequence?.gcPercent],
    ['Nucleotide counts', JSON.stringify(record.sequence?.nucleotideCounts)], ['Ambiguous bases preserved', record.sequence?.ambiguousCount],
    ['Model name', record.modelInference?.modelName || 'None installed'], ['Model version', record.modelInference?.modelRevision || 'Not available'], ['Model status', record.modelInference?.status || 'unavailable'], ['Raw model output', JSON.stringify(record.modelInference?.output ?? null)], ['NCBI organism lookup', classification.online?.summary || 'No online search recorded'], ['NCBI accession', classification.online?.accession || ''], ['Result category', classification.status],
    ['Taxonomic label', classification.prediction?.organism ? `Reference label only: ${classification.prediction.organism} (taxid ${classification.prediction.taxid ?? 'not supplied'})` : 'No taxonomic classification assigned'],
    ['Reference dataset', dataset?.name || 'None installed'], ['Reference source', dataset?.sourceUrl || 'Not available'], ['Reference version', dataset?.version || 'Not available'],
    ['Reference downloaded date', dataset?.downloadedAt || 'Not available'], ['Reference license', dataset?.license || 'Not available'],
    ['Reference attribution', dataset?.attribution || 'Not available'], ['Reference observed count', dataset?.recordCount ?? 'Not available'],
    ['Reference file SHA-256', dataset?.contentSha256 || 'Not available'], ['Top reference matches', JSON.stringify(matches.slice(0, 5))],
    ['Limitations', 'Similarity is not calibrated ML classification, experimental confirmation, or clinical diagnosis. Weak or absent matches remain inconclusive.'],
  ];
};
function Composition({ counts }) {
  const canonical = ['A', 'C', 'G', 'T'];
  const max = Math.max(1, ...canonical.map((base) => counts[base] || 0));
  return <View style={styles.composition}>{canonical.map((base, index) => <View key={base} style={styles.baseRow}><Text style={styles.base}>{base}</Text><View style={styles.track}><View style={[styles.bar, { width: `${(counts[base] || 0) / max * 100}%`, backgroundColor: [colors.yellow, colors.blue, colors.green, colors.red][index] }]} /></View><Text style={styles.count}>{(counts[base] || 0).toLocaleString()}</Text></View>)}</View>;
}

export default function AnalyzeScreen() {
  const [value, setValue] = useState('');
  const [fasta, setFasta] = useState(false);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [records, setRecords] = useState([]);

  async function finishOnlineChecks(entry, localRecords, cachedReferences, backend, pythonUrl) {
    const references = cachedReferences || (pythonUrl ? await loadArchiveLibrary(pythonUrl).catch(() => null) : null);
    let pythonResults = null;
    let workflowWarning = '';
    if (pythonUrl && backend.client) {
      try {
        const { data: { session } } = await backend.client.auth.getSession();
        if (session?.access_token) pythonResults = await runPythonAnalysis(pythonUrl, session.access_token, localRecords, references);
      } catch (e) { workflowWarning = ` Python workflow unavailable (${e.message}); local QC fallback used.`; }
    }
    const enrichedRecords = localRecords.map((record, index) => {
      const workflow = pythonResults?.[index];
      return { ...record, ...(workflow ? { sequence: { ...record.sequence, ...workflow.sequence }, inputHash: workflow.inputHash, processedSequenceHash: workflow.processedSequenceHash, preprocessing: workflow.preprocessing, softwareVersion: workflow.softwareVersion } : {}), classification: workflow?.classification || classifyAgainstReferences(record.sequence.normalized, references?.records || []), modelInference: workflow?.modelInference || null, referenceDataset: references?.dataset || null };
    });
    for (const record of enrichedRecords) {
      record.classification.online = pythonUrl
        ? await lookupOrganism(pythonUrl, record.sequence.normalized, progress => setMessage(progress.summary))
        : { summary: 'Organism lookup is not configured. Set the Python workflow URL to enable it.' };
    }
    entry.records = enrichedRecords;
    const history = await getHistory();
    await saveHistory(history.map(item => item.id === entry.id ? entry : item));
    setRecords(current => current.map(record => enrichedRecords.find(updated => updated.analysisId === record.analysisId) || record));
    let cloudMessage = '';
    if (backend.client) {
      try {
        const { data: { user }, error: authError } = await backend.client.auth.getUser();
        if (authError) throw authError;
        if (user) { for (const record of enrichedRecords) await saveAnalysisRecord(backend.client, record); cloudMessage = ' Full analysis and sequence synced across signed-in devices.'; }
      } catch (e) { cloudMessage = ` Sync will retry when connectivity returns (${e.message}); saved on this device.`; }
    }
    setMessage(`${enrichedRecords.length} record${enrichedRecords.length === 1 ? '' : 's'} processed locally.${workflowWarning}${cloudMessage || ' Saved on this device.'}`);
  }

  async function importFile() {
    setError('');
    try {
      const pick = await DocumentPicker.getDocumentAsync({ type: ['text/plain', 'application/octet-stream'], copyToCacheDirectory: true, multiple: false });
      if (pick.canceled) return;
      const file = pick.assets?.[0];
      if (!file) return;
      if (file.size > maxBytes) { setError('File exceeds the 5 MB mobile input limit.'); return; }
      const contents = await FileSystem.readAsStringAsync(file.uri);
      setValue(contents);
      setFasta(/\.(fa|fasta|fna)$/i.test(file.name) || contents.trimStart().startsWith('>'));
      setMessage(`Imported ${file.name} from the native file picker.`);
    } catch { setError('File import failed. Grant file access and choose a UTF-8 FASTA or TXT file.'); }
  }

  async function run() {
    setError(''); setMessage(''); setLoading(true);
    try {
      const single = !fasta ? analyzeSequence(value, { id: 'sequence_1' }) : null;
      const result = fasta ? analyzeFasta(value) : { valid: single.valid, errors: single.errors || [], records: [single] };
      if (!result.valid) { setError(result.errors.join(' ')); setRecords([]); setLoading(false); return; }
      const entry = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, createdAt: new Date().toISOString(), records: result.records };
      const history = await getHistory();
      const references = await getReferenceCatalog();
      const pythonUrl = process.env.EXPO_PUBLIC_PYTHON_API_URL;
      const backend = getNativeSupabase();
      const localRecords = result.records.map(record => ({
        ...record,
        classification: classifyAgainstReferences(record.sequence.normalized, references?.records || []),
        modelInference: null,
        referenceDataset: references?.dataset || null,
      }));
      entry.records = localRecords;
      await saveHistory([entry, ...history]);
      setRecords(localRecords);
      setMessage('Local QC complete. Online checks continue in the background.');
      void finishOnlineChecks(entry, localRecords, references, backend, pythonUrl).catch(e => {
        setError(`Online analysis update failed: ${e.message || 'Unknown error.'}`);
      });
    } catch (e) { setError(e.message || 'Sequence processing failed.'); }
    finally { setLoading(false); }
  }

  async function sharePdf(record) {
    const html = `<html><body style="font:12px Arial;color:#102230;padding:25px"><h1 style="color:#12352f">PATHOGEN ATLAS</h1><p>Sequence analysis report · Research use</p><h2>${escapeHtml(record.description || record.id)}</h2><table>${reportRows(record).map(([a, b]) => `<tr><td style="padding:6px;color:#526570;vertical-align:top">${escapeHtml(a)}</td><td style="padding:6px;overflow-wrap:anywhere">${escapeHtml(b)}</td></tr>`).join('')}</table><p style="margin-top:24px;color:#526570">No laboratory confirmation was produced. Not a clinical diagnosis.</p></body></html>`;
    try { const { uri } = await Print.printToFileAsync({ html }); await Sharing.shareAsync(uri, { mimeType: 'application/pdf', dialogTitle: 'Share scientific report' }); }
    catch { Alert.alert('PDF unavailable', 'The PDF could not be generated or shared on this device.'); }
  }
  async function shareExcel(record) {
    try {
      const book = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['Field', 'Value'], ...reportRows(record)]), 'Analysis');
      XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['Base', 'Count'], ...Object.entries(record.sequence.nucleotideCounts)]), 'Composition');
      XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['Accession', 'Taxid', 'Organism label', 'Alignment score', 'Identity %', 'Query coverage %'], ...(record.classification?.topMatches || []).map((m) => [m.accession, m.taxid, m.organism, m.alignment?.score, m.alignment?.identity, m.alignment?.queryCoverage])]), 'Reference matches');
      const base64 = XLSX.write(book, { type: 'base64', bookType: 'xlsx' });
      const uri = `${FileSystem.cacheDirectory}${record.id || 'sequence'}-report.xlsx`;
      await FileSystem.writeAsStringAsync(uri, base64, { encoding: FileSystem.EncodingType.Base64 });
      await Sharing.shareAsync(uri, { mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', dialogTitle: 'Share Excel report' });
    } catch { Alert.alert('Excel report unavailable', 'Could not create or share the workbook on this device.'); }
  }
  async function shareCsv(record) {
    try {
      const rows = [['field', 'value'], ...reportRows(record)];
      const csv = rows.map((row) => row.map((cell) => `"${String(cell ?? '').replaceAll('"', '""')}"`).join(',')).join('\r\n');
      const uri = `${FileSystem.cacheDirectory}${record.id || 'sequence'}-report.csv`;
      await FileSystem.writeAsStringAsync(uri, csv);
      await Sharing.shareAsync(uri, { mimeType: 'text/csv', dialogTitle: 'Share CSV report' });
    } catch { Alert.alert('CSV unavailable', 'Could not create or share the CSV file.'); }
  }

  return <Screen><Eyebrow>SEQUENCE WORKSPACE / NEW RUN</Eyebrow><Text style={styles.title}>Analyze a sequence<Text style={{ color: colors.accent }}>.</Text></Text><Text style={styles.subtitle}>Analysis sends eligible sequences to NCBI for organism matching. Sign in to sync analysis and sequence data across your devices; offline runs upload on reconnect.</Text>
    <Card style={styles.inputCard}><View style={styles.cardHead}><View><Eyebrow>INPUT</Eyebrow><Text style={styles.cardTitle}>Sequence source</Text></View><Status tone="green">LOCAL</Status></View>
      <View style={styles.tabs}><Pressable onPress={() => setFasta(false)} style={[styles.tab, !fasta && styles.activeTab]}><Text style={[styles.tabText, !fasta && styles.activeTabText]}>Sequence</Text></Pressable><Pressable onPress={() => setFasta(true)} style={[styles.tab, fasta && styles.activeTab]}><Text style={[styles.tabText, fasta && styles.activeTabText]}>FASTA</Text></Pressable></View>
      <Text style={styles.fieldLabel}>{fasta ? 'Paste FASTA records' : 'Paste nucleotide sequence'}</Text><TextInput accessibilityLabel="DNA sequence input" multiline value={value} onChangeText={setValue} autoCapitalize="characters" autoCorrect={false} spellCheck={false} textAlignVertical="top" placeholder={fasta ? '>sample_01 description\nATGCGTACGTAGCTAGCTAA' : 'ATGCGTACGTAGCTAGCTAA…'} placeholderTextColor="#526B77" style={styles.input} />
      <Text style={styles.inputMeta}>{value.replace(/[\s0-9]/g, '').length.toLocaleString()} symbols · MAX 5 MB</Text>
      <Button title="Choose FASTA or TXT file" secondary onPress={importFile} style={{ marginTop: 13 }} />
      <Text style={styles.guidance}>A, C, G, T and standard IUPAC ambiguity codes supported. Whitespace is removed, U becomes T, and ambiguous bases are preserved.</Text>
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}{message ? <Text style={styles.message}>{message}</Text> : null}
      <Button title="Validate and calculate  →" accessibilityLabel="Submit sequence analysis" testID="submit-analysis" onPress={run} loading={loading} disabled={!value.trim()} style={{ marginTop: 14 }} />
    </Card>
    <SectionTitle eyebrow="ANALYSIS STEPS" title="Pipeline status" />
    <Card style={styles.pipeline}><Text style={styles.pipelineRow}>✓  IUPAC validation<Text style={styles.ready}>  READY</Text></Text><Text style={styles.pipelineRow}>✓  Statistics & hashes<Text style={styles.ready}>  READY</Text></Text></Card>
    {records.map((record) => <Card key={record.analysisId} style={styles.result}><View style={styles.cardHead}><View><Eyebrow>QC COMPLETE · {record.analysisId.slice(0, 8)}</Eyebrow><Text style={styles.cardTitle}>{record.description || record.id}</Text></View><Status>{record.classification?.status === 'reference_similarity_only' ? 'REFERENCE MATCH' : record.classification?.status === 'inconclusive' ? 'INCONCLUSIVE' : 'NOT CONFIGURED'}</Status></View><View style={styles.metrics}><View><Text style={styles.metricLabel}>LENGTH</Text><Text style={styles.metricValue}>{record.sequence.length.toLocaleString()} nt</Text></View><View><Text style={styles.metricLabel}>GC CONTENT</Text><Text style={styles.metricValue}>{record.sequence.gcPercent ?? '—'}{record.sequence.gcPercent == null ? '' : '%'}</Text></View><View><Text style={styles.metricLabel}>AMBIGUOUS</Text><Text style={styles.metricValue}>{record.sequence.ambiguousCount}</Text></View></View><Eyebrow>NUCLEOTIDE COMPOSITION</Eyebrow><Composition counts={record.sequence.nucleotideCounts} /><View style={styles.classification}><Text style={styles.classificationTitle}>{record.classification?.status === 'reference_similarity_only' ? 'Local reference similarity match' : record.classification?.status === 'inconclusive' ? 'No reference passed the retrieval score' : 'No classifier or reference set configured'}</Text><Text style={styles.guidance}>{record.classification?.caveat || record.classification?.reason || 'Sequence statistics are QC outputs. No organism is inferred from base composition.'}</Text>{record.classification?.topMatches?.slice(0, 5).map((match, index) => <Text key={`${match.accession}-${index}`} style={styles.match}>{match.accession} · {match.organism || 'unlabeled'} · {match.alignment.identity ?? '—'}% identity · {match.alignment.queryCoverage ?? '—'}% query coverage</Text>)}{record.referenceDataset ? <Text style={styles.referenceSource}>Dataset: {record.referenceDataset.name} · {record.referenceDataset.sourceUrl} · v{record.referenceDataset.version} · SHA-256 {record.referenceDataset.contentSha256}</Text> : null}</View>{record.modelInference && record.modelInference.status !== 'not_configured' && record.modelInference.reason !== 'The pinned MicrobeRT source and model bundle are not installed on the Python workflow service.' ? <View style={styles.classification}><Text style={styles.classificationTitle}>{record.modelInference.modelName || "MicrobeRT output"} · {record.modelInference.status}</Text><Text style={styles.guidance}>{record.modelInference.reason || record.modelInference.scoreSemantics || "Raw, uncalibrated research model output; not a clinical result."}</Text>{record.modelInference.output ? <Text style={styles.match}>{JSON.stringify(record.modelInference.output).slice(0, 6000)}</Text> : null}</View> : null}<Text style={styles.classificationTitle}>Organism match</Text><Text style={styles.guidance}>{record.classification?.online?.summary}</Text>{record.classification?.online?.logic ? <Text style={styles.guidance}>{record.classification.online.logic}</Text> : null}{record.classification?.online?.accession ? <Text style={styles.match}>{record.classification.online.accession} � {record.classification.online.identity}% identity � {record.classification.online.coverage}% coverage � E-value {record.classification.online.evalue}</Text> : null}<View style={styles.exportRow}><Button title="PDF" secondary onPress={() => sharePdf(record)} style={styles.exportButton} /><Button title="Excel" secondary onPress={() => shareExcel(record)} style={styles.exportButton} /><Button title="CSV" secondary onPress={() => shareCsv(record)} style={styles.exportButton} /></View></Card>)}
  </Screen>;
}
const styles = StyleSheet.create({ title: { fontSize: 28, lineHeight: 34, fontWeight: '800', letterSpacing: -1, color: colors.text, marginTop: 8 }, subtitle: { color: colors.muted, fontSize: 10, lineHeight: 16, marginTop: 7, marginBottom: 17 }, inputCard: { padding: 14 }, cardHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }, cardTitle: { color: colors.text, fontSize: 13, fontWeight: '700', marginTop: 5 }, tabs: { flexDirection: 'row', gap: 19, borderBottomWidth: 1, borderColor: colors.border, marginTop: 18 }, tab: { paddingBottom: 9 }, activeTab: { borderBottomWidth: 2, borderColor: colors.accent }, tabText: { color: colors.muted, fontSize: 10 }, activeTabText: { color: colors.accent }, fieldLabel: { color: '#C3D0D4', fontSize: 9, marginTop: 13, marginBottom: 7 }, input: { minHeight: 145, maxHeight: 245, borderWidth: 1, borderColor: '#293D49', borderRadius: 5, padding: 11, color: '#B8DFD1', backgroundColor: '#081620', fontSize: 10, lineHeight: 18, fontFamily: 'monospace' }, inputMeta: { color: colors.subtle, fontSize: 8, textAlign: 'right', marginTop: 6 }, guidance: { color: '#92A6AA', fontSize: 8, lineHeight: 14, marginTop: 11 }, error: { color: colors.danger, fontSize: 9, lineHeight: 15, marginTop: 9 }, message: { color: colors.accent, fontSize: 9, lineHeight: 15, marginTop: 8 }, pipeline: { gap: 13 }, pipelineRow: { fontSize: 9, color: '#D3E0E2' }, ready: { color: colors.accent, fontSize: 7, letterSpacing: .5 }, pending: { color: colors.amber, fontSize: 7, letterSpacing: .5 }, result: { marginTop: 15, padding: 14 }, metrics: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 17, marginVertical: 14, borderTopWidth: 1, borderBottomWidth: 1, borderColor: colors.border }, metricLabel: { color: colors.muted, fontSize: 7, letterSpacing: .5 }, metricValue: { color: colors.text, fontSize: 14, fontWeight: '700', marginTop: 5 }, composition: { gap: 10, marginTop: 13, marginBottom: 5 }, baseRow: { flexDirection: 'row', gap: 8, alignItems: 'center' }, base: { color: '#A9BCC0', width: 12, fontFamily: 'monospace', fontSize: 9 }, track: { height: 5, backgroundColor: '#1A2C37', flex: 1, borderRadius: 5 }, bar: { height: 5, borderRadius: 5 }, count: { color: '#C5D3D5', width: 44, textAlign: 'right', fontFamily: 'monospace', fontSize: 8 }, classification: { borderTopWidth: 1, borderColor: colors.border, marginTop: 12, paddingTop: 13 }, classificationTitle: { color: colors.amber, fontSize: 10, fontWeight: '600' }, match: { color: '#B6D2D0', fontSize: 8, lineHeight: 13, marginTop: 5 }, referenceSource: { color: colors.subtle, fontSize: 7, lineHeight: 12, marginTop: 8 }, exportRow: { flexDirection: 'row', gap: 7, marginTop: 14 }, exportButton: { flex: 1, minHeight: 36 } });
