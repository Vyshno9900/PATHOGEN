import React, { useEffect, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import * as Sharing from 'expo-sharing';
import * as Print from 'expo-print';
import * as FileSystem from 'expo-file-system/legacy';
import * as XLSX from '@e965/xlsx';
import { getHistory } from '../../src/storage.js';
import { getNativeSupabase } from '@pathogen/backend/native';
import { deleteAnalysisRecord, listAnalysisRecords, mapCloudAnalysis } from '@pathogen/backend/repositories';
import { colors } from '../../src/theme.js';
import { Button, Card, Eyebrow, Screen, Status } from '../../src/ui.jsx';

export default function AnalysisDetail() {
  const { id } = useLocalSearchParams();
  const router = useRouter();
  const [record, setRecord] = useState(null);
  useEffect(() => {
    let alive = true;
    getHistory().then(async (entries) => {
      const local = entries.flatMap((entry) => entry.records || []).find((item) => item.analysisId === id);
      if (local) { if (alive) setRecord(local); return; }
      const backend = getNativeSupabase();
      if (!backend.client) { if (alive) setRecord(null); return; }
      try { const remote = (await listAnalysisRecords(backend.client)).find((item) => item.id === id); if (alive) setRecord(remote ? mapCloudAnalysis(remote) : null); }
      catch { if (alive) setRecord(null); }
    });
    return () => { alive = false; };
  }, [id]);
  if (!record) return <Screen><Stack.Screen options={{ title: 'Analysis detail' }} /><Text style={styles.title}>Analysis not found</Text><Button title="Back to history" secondary onPress={() => router.back()} /></Screen>;
  const s = record.sequence;
  const summary = record.classification?.online?.summary || 'No online search recorded.';
  async function exportXlsx() {
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['Field', 'Value'], ['Analysis ID', record.analysisId], ['Sequence ID', record.id], ['Timestamp UTC', record.analyzedAt], ['Input SHA-256', record.inputHash], ['Processed SHA-256', record.processedSequenceHash], ['Length', s.length], ['GC %', s.gcPercent], ['Ambiguous bases', s.ambiguousCount], ['Classification', summary]]), 'Analysis');
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['Base', 'Count'], ...Object.entries(s.nucleotideCounts)]), 'Composition');
    const uri = `${FileSystem.cacheDirectory}${record.id}-report.xlsx`;
    await FileSystem.writeAsStringAsync(uri, XLSX.write(book, { type: 'base64', bookType: 'xlsx' }), { encoding: FileSystem.EncodingType.Base64 });
    await Sharing.shareAsync(uri, { mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }
  async function exportPdf() {
    const html = `<html><body style="font:14px Arial;padding:26px"><h1>PATHOGEN ATLAS</h1><h2>${String(record.description || record.id).replaceAll('<', '&lt;')}</h2><p>ID ${record.analysisId}</p><p>Timestamp ${record.analyzedAt}</p><p>Length ${s.length} nt · GC ${s.gcPercent}% · ambiguous ${s.ambiguousCount}</p><p>Input SHA-256 ${record.inputHash}</p><p>Processed SHA-256 ${record.processedSequenceHash}</p><p>${summary.replaceAll("&", "&amp;").replaceAll("<", "&lt;")}</p></body></html>`;
    const { uri } = await Print.printToFileAsync({ html });
    await Sharing.shareAsync(uri, { mimeType: 'application/pdf' });
  }
  function removeCloudRecord() {
    Alert.alert('Delete cloud analysis?', 'This deletes the analysis metadata and linked report files from your account.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: async () => { try { const { client } = getNativeSupabase(); await deleteAnalysisRecord(client, record.cloudId); router.back(); } catch (error) { Alert.alert('Deletion failed', error.message); } } }]);
  }
  return <Screen><Stack.Screen options={{ title: 'Analysis detail' }} /><Pressable onPress={() => router.back()}><Text style={styles.back}>‹  HISTORY</Text></Pressable><Eyebrow>ANALYSIS DETAIL / LOCAL RECORD</Eyebrow><Text style={styles.title}>{record.description || record.id}</Text><View style={styles.statusRow}><Status tone="green">QC COMPLETE</Status></View>
    <View style={styles.metrics}><Card style={styles.metricCard}><Text style={styles.label}>LENGTH</Text><Text style={styles.metric}>{s.length.toLocaleString()} nt</Text></Card><Card style={styles.metricCard}><Text style={styles.label}>GC CONTENT</Text><Text style={styles.metric}>{s.gcPercent ?? '—'}{s.gcPercent == null ? '' : '%'}</Text></Card></View><Card><Eyebrow>TRACEABILITY</Eyebrow><Text style={styles.label}>ANALYZED AT</Text><Text style={styles.value}>{new Date(record.analyzedAt).toLocaleString()}</Text><Text style={styles.label}>INPUT SHA-256</Text><Text selectable style={styles.hash}>{record.inputHash}</Text><Text style={styles.label}>PROCESSED SHA-256</Text><Text selectable style={styles.hash}>{record.processedSequenceHash}</Text><Text style={styles.label}>PREPROCESSING</Text><Text style={styles.value}>Uppercase · whitespace removed · U converted to T · IUPAC ambiguity retained</Text></Card>
    <Card style={styles.notice}><Eyebrow>ORGANISM MATCH</Eyebrow><Text style={styles.value}>{summary}</Text></Card><Card><Eyebrow>SEQUENCE PREVIEW</Eyebrow><Text selectable style={styles.sequence}>{s.normalized.slice(0, 1500)}{s.normalized.length > 1500 ? '…' : ''}</Text><Text style={styles.label}>REVERSE COMPLEMENT</Text><Text selectable style={styles.sequence}>{s.reverseComplement.slice(0, 1500)}{s.reverseComplement.length > 1500 ? '…' : ''}</Text></Card>
    <View style={styles.actions}><Button title="PDF" secondary onPress={() => exportPdf()} style={styles.action} /><Button title="Excel" secondary onPress={() => exportXlsx()} style={styles.action} /></View>{record.storage === 'cloud' ? <Button title="Delete cloud analysis and reports" secondary onPress={removeCloudRecord} style={{ marginTop: 11 }} /> : null}
  </Screen>;
}
const styles = StyleSheet.create({ back: { color: colors.accent, fontSize: 9, letterSpacing: .6, marginBottom: 20 }, title: { fontSize: 23, fontWeight: '800', color: colors.text, marginTop: 8, marginBottom: 12 }, statusRow: { flexDirection: 'row', gap: 7, flexWrap: 'wrap', marginBottom: 14 }, metrics: { flexDirection: 'row', gap: 9, marginBottom: 11 }, metricCard: { flex: 1 }, label: { color: colors.muted, fontSize: 7, letterSpacing: .5, marginTop: 12 }, metric: { color: colors.text, fontSize: 19, fontWeight: '700', marginTop: 7 }, value: { color: '#CBD8DC', fontSize: 9, lineHeight: 15, marginTop: 5 }, hash: { color: '#9BC7BA', fontSize: 8, lineHeight: 13, marginTop: 5 }, notice: { marginTop: 11, marginBottom: 11, borderColor: '#55462F' }, sequence: { color: '#9BC7BA', fontFamily: 'monospace', fontSize: 8, lineHeight: 13, marginTop: 10, marginBottom: 7 }, actions: { flexDirection: 'row', gap: 9, marginTop: 12 }, action: { flex: 1 } });
