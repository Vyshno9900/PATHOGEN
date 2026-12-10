import React, { useEffect, useState } from 'react';
import { Alert, StyleSheet, Text, TextInput, View } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { parseReferenceFasta } from '@pathogen/core';
import { getNativeSupabase } from '@pathogen/backend/native';
import { deleteReferenceDataset, saveReferenceDataset } from '@pathogen/backend/repositories';
import { clearReferenceCatalog, getReferenceCatalog, saveReferenceCatalog } from '../../src/storage.js';
import { colors } from '../../src/theme.js';
import { Button, Card, Eyebrow, Screen, SectionTitle, Status } from '../../src/ui.jsx';

import { loadArchiveLibrary } from '@pathogen/backend/workflows';

const fields = [
  ['name', 'Dataset name', 'Exact source collection name'],
  ['sourceUrl', 'Source URL', 'https:// or ftp:// source page'],
  ['version', 'Version / release', 'Exact source release'],
  ['license', 'License', 'Source license'],
  ['attribution', 'Attribution', 'Required citation'],
  ['downloadedAt', 'Download date', 'YYYY-MM-DD'],
];

export default function ReferencesScreen() {
  const [archives, setArchives] = useState(null);
  const [archiveError, setArchiveError] = useState('');
  useEffect(() => {
    loadArchiveLibrary(process.env.EXPO_PUBLIC_PYTHON_API_URL || 'http://10.0.2.2:8000')
      .then(setArchives).catch(error => setArchiveError(error.message));
  }, []);
  const [catalog, setCatalog] = useState(null);
  const [provenance, setProvenance] = useState({ name: '', sourceUrl: '', version: '', license: '', attribution: '', downloadedAt: '' });
  const [fileText, setFileText] = useState('');
  const [fileName, setFileName] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  useEffect(() => { getReferenceCatalog().then(setCatalog); }, []);
  function update(key, value) { setProvenance((before) => ({ ...before, [key]: value })); }
  async function pickFile() {
    setError(''); setMessage('');
    try {
      const selection = await DocumentPicker.getDocumentAsync({ type: ['text/plain', 'application/octet-stream'], copyToCacheDirectory: true });
      if (selection.canceled) return;
      const file = selection.assets?.[0];
      if (!file) return;
      if ((file.size || 0) > 1024 * 1024) { setError('Reference FASTA is limited to 1 MiB per import.'); return; }
      const text = await FileSystem.readAsStringAsync(file.uri);
      if (text.length > 1024 * 1024) { setError('Reference FASTA is limited to 1 MiB per import.'); return; }
      setFileText(text); setFileName(file.name);
    } catch { setError('Could not read this reference file. Choose a UTF-8 FASTA file.'); }
  }
  async function importSet() {
    setError(''); setMessage('');
    const parsed = parseReferenceFasta(fileText, provenance);
    if (!parsed.valid) { setError(parsed.errors.join(' ')); return; }
    const next = { dataset: parsed.dataset, records: parsed.records, sourceFasta: fileText };
    try {
      await saveReferenceCatalog(next);
      const backend = getNativeSupabase();
      let synced = false;
      if (backend.client) {
        const { data: { user } } = await backend.client.auth.getUser();
        if (user) { const row = await saveReferenceDataset(backend.client, next); next.storage = 'cloud'; next.cloudId = row.id; synced = true; await saveReferenceCatalog(next); }
      }
      setCatalog(next);
      setMessage(`${synced ? 'Imported and synced' : 'Imported locally; sign in to sync'} ${parsed.dataset.recordCount} records. SHA-256: ${parsed.dataset.contentSha256}`);
    } catch { setError('Could not store this reference file on the device.'); }
  }
  function removeSet() {
    Alert.alert('Delete reference set?', 'This removes the reference sequences from this device and all signed-in devices.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: async () => { const backend = getNativeSupabase(); if (backend.client && catalog?.cloudId) await deleteReferenceDataset(backend.client, catalog.cloudId); await clearReferenceCatalog(); setCatalog(null); setMessage('Reference set deleted across signed-in devices.'); } }]);
  }

  return <Screen><Eyebrow>DATABASES / LOCAL PROVENANCE</Eyebrow><Text style={styles.title}>Reference library<Text style={{ color: colors.accent }}>.</Text></Text><Text style={styles.subtitle}>A local similarity match is evidence from a file, not a validated pathogen classification.</Text>
    <Card><Text style={styles.cardTitle}>Online marker library</Text>
      {archives?.sources.map(row => <Text key={row.accession} style={styles.body}>{row.organism} · {row.provider} · {row.accession} · {row.length} bp</Text>)}
      {!archives && <Text style={styles.body}>{archiveError || 'Loading archive records…'}</Text>}
      {archives?.partial && <Text style={styles.body}>One archive is temporarily unavailable.</Text>}
    </Card>
    <SectionTitle eyebrow="OPTIONAL CUSTOM DATASET" title={catalog?.dataset?.name || 'Import FASTA'} action={<Status>{catalog?.records?.length || 0} RECORDS{catalog?.storage === 'cloud' ? ' · SHARED' : ''}</Status>} />
    <Card>{catalog ? <><Text style={styles.cardTitle}>{catalog.dataset.name} · {catalog.dataset.version}</Text><Text style={styles.body}>Source: {catalog.dataset.sourceUrl}</Text><Text style={styles.body}>License: {catalog.dataset.license} · {catalog.dataset.attribution}</Text><Text style={styles.body}>Downloaded: {catalog.dataset.downloadedAt} · {catalog.dataset.recordCount} observed records</Text><Text selectable style={styles.hash}>SHA-256 {catalog.dataset.contentSha256}</Text><Button title="Delete shared reference set" secondary onPress={removeSet} style={{ marginTop: 13 }} /></> : <>
      <Button title={fileName ? `Selected: ${fileName}` : 'Choose reference FASTA file'} secondary onPress={pickFile} />
      {fields.map(([key, label, placeholder]) => <View key={key} style={styles.formField}><Text style={styles.label}>{label.toUpperCase()}</Text><TextInput value={provenance[key]} onChangeText={(value) => update(key, value)} placeholder={placeholder} placeholderTextColor="#526B77" autoCapitalize="none" style={styles.input} /></View>)}
      <Text style={styles.body}>Headers need accession, taxid and organism, for example: &gt;NC_000001 taxid=562 organism=Escherichia_coli. Limit: 100 records, 10,000 nt per record, 1 MiB per file.</Text>
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}{message ? <Text style={styles.success}>{message}</Text> : null}
      <Button title="Validate and import locally  →" onPress={importSet} disabled={!fileText} style={{ marginTop: 12 }} />
    </>}</Card>
    <SectionTitle eyebrow="METHOD STATUS" title="Classification methods" />
    <Card><View style={styles.modelHead}><Text style={styles.modelTag}>DNABERT-S</Text><Status tone="blue">CANDIDATE</Status></View><Text style={styles.cardTitle}>Species-aware embeddings</Text><Text style={styles.body}>The model is not installed. Its embedding requires a scope-specific labeled index and held-out evaluation. The exact checkpoint license has not been verified for distribution.</Text><Text style={styles.citation}>Zhou et al. Bioinformatics (2025), doi:10.1093/bioinformatics/btaf188</Text></Card>
    <Card style={styles.baseline}><Eyebrow>LOCAL ALGORITHM</Eyebrow><Text style={styles.cardTitle}>Bounded Smith–Waterman baseline</Text><Text style={styles.body}>A minimum local alignment score of 20 selects retrieval candidates only. Identity and query coverage are displayed. This cutoff is not a confidence threshold, and weak matches stay inconclusive.</Text></Card>
  </Screen>;
}
const styles = StyleSheet.create({ title: { fontSize: 27, fontWeight: '800', color: colors.text, marginTop: 8 }, subtitle: { color: colors.muted, fontSize: 10, lineHeight: 16, marginTop: 7 }, cardTitle: { color: colors.text, fontSize: 11, fontWeight: '700', marginTop: 7 }, body: { color: colors.muted, fontSize: 9, lineHeight: 15, marginTop: 7 }, hash: { color: '#99C5B7', fontSize: 8, lineHeight: 13, marginTop: 9 }, formField: { marginTop: 11 }, label: { color: '#95AAB1', fontSize: 7, letterSpacing: .5, marginBottom: 6 }, input: { minHeight: 39, borderWidth: 1, borderColor: '#293D49', borderRadius: 5, backgroundColor: '#081620', color: colors.text, fontSize: 9, paddingHorizontal: 10 }, error: { color: colors.danger, fontSize: 9, lineHeight: 14, marginTop: 9 }, success: { color: colors.accent, fontSize: 8, lineHeight: 13, marginTop: 9 }, modelHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }, modelTag: { color: colors.accent, fontFamily: 'monospace', fontSize: 9, fontWeight: '700' }, citation: { color: '#799594', fontSize: 8, lineHeight: 13, marginTop: 10 }, baseline: { marginTop: 10 } });
