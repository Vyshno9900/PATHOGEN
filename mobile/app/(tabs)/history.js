import React, { useCallback, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { Link, useFocusEffect } from 'expo-router';
import { clearHistory, getHistory } from '../../src/storage.js';
import { getNativeSupabase } from '@pathogen/backend/native';
import { listAnalysisRecords, mapCloudAnalysis } from '@pathogen/backend/repositories';
import { colors } from '../../src/theme.js';
import { Button, Card, Eyebrow, Screen, SectionTitle } from '../../src/ui.jsx';

export default function HistoryScreen() {
  const [history, setHistory] = useState([]);
  const [cloudHistory, setCloudHistory] = useState([]);
  const [cloudStatus, setCloudStatus] = useState('SIGN IN');
  const refresh = useCallback(() => {
    getHistory().then(setHistory);
    const backend = getNativeSupabase();
    if (!backend.client) { setCloudHistory([]); setCloudStatus('NOT CONFIGURED'); return; }
    backend.client.auth.getUser().then(async ({ data, error }) => {
      if (error || !data.user) { setCloudHistory([]); setCloudStatus('SIGN IN'); return; }
      setCloudStatus('CONNECTED');
      try { setCloudHistory((await listAnalysisRecords(backend.client)).map(mapCloudAnalysis)); }
      catch { setCloudHistory([]); setCloudStatus('SCHEMA REQUIRED'); }
    });
  }, []);
  useFocusEffect(refresh);
  function confirmClear() {
    Alert.alert('Delete local history?', 'This removes all analysis records stored on this device.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: async () => { await clearHistory(); setHistory([]); } }]);
  }
  const count = history.reduce((sum, entry) => sum + (entry.records?.length || 0), 0);
  return <Screen><Eyebrow>LOCAL + SHARED ACCOUNT HISTORY</Eyebrow><Text style={styles.title}>Analysis history<Text style={{ color: colors.accent }}>.</Text></Text><Text style={styles.subtitle}>{count} sequence record{count === 1 ? '' : 's'} · online updates sync instantly; offline work uploads on reconnect</Text><SectionTitle eyebrow="DEVICE-ONLY / WAITING TO SYNC" title="Saved on this device" action={history.some((entry) => (entry.records || []).some((r) => r.storage !== 'cloud')) ? <Pressable onPress={confirmClear}><Text style={styles.clear}>Clear local</Text></Pressable> : null} />
    {!history.some((entry) => (entry.records || []).some((r) => r.storage !== 'cloud')) ? <Card style={styles.empty}><Text style={styles.emptyTitle}>No device-only analyses</Text><Text style={styles.subtitle}>Offline analyses show here and sync after reconnecting.</Text></Card> : history.map((entry) => (entry.records || []).filter((r) => r.storage !== 'cloud').map((record, index) => <Link key={`${entry.id}-${index}`} href={{ pathname: '/analysis/[id]', params: { id: record.analysisId } }} asChild><Pressable style={styles.row}><View style={styles.icon}><Text style={styles.iconText}>⌁</Text></View><View style={{ flex: 1 }}><Text numberOfLines={1} style={styles.name}>{record.description || record.id}</Text><Text style={styles.meta}>{new Date(entry.createdAt).toLocaleString()} · WAITING TO SYNC</Text></View><View style={styles.right}><Text style={styles.metric}>{record.sequence?.length?.toLocaleString() ?? '—'} bp</Text><Text style={styles.meta}>{record.sequence?.gcPercent ?? '—'}{record.sequence?.gcPercent != null ? '% GC' : ''}</Text></View><Text style={styles.chevron}>›</Text></Pressable></Link>))}
    <SectionTitle eyebrow="SHARED BACKEND" title="Supabase history" action={<Text style={styles.cloudStatus}>{cloudStatus}</Text>} />
    {cloudHistory.map((record) => <Link key={record.analysisId} href={{ pathname: '/analysis/[id]', params: { id: record.analysisId } }} asChild><Pressable style={styles.row}><View style={styles.icon}><Text style={styles.iconText}>☁</Text></View><View style={{ flex: 1 }}><Text numberOfLines={1} style={styles.name}>{record.description}</Text><Text style={styles.meta}>{new Date(record.analyzedAt).toLocaleString()} · CLOUD</Text></View><View style={styles.right}><Text style={styles.metric}>{record.sequence.length.toLocaleString()} bp</Text><Text style={styles.meta}>{record.sequence.gcPercent ?? '—'}{record.sequence.gcPercent == null ? '' : '% GC'}</Text></View><Text style={styles.chevron}>›</Text></Pressable></Link>)}
  </Screen>;
}
const styles = StyleSheet.create({ title: { color: colors.text, fontSize: 27, fontWeight: '800', letterSpacing: -1, marginTop: 8 }, subtitle: { color: colors.muted, fontSize: 9, lineHeight: 15, marginTop: 7 }, clear: { color: colors.danger, fontSize: 10 }, empty: { alignItems: 'center', paddingVertical: 28 }, emptyTitle: { fontSize: 11, color: colors.text, fontWeight: '600' }, row: { flexDirection: 'row', alignItems: 'center', gap: 9, paddingVertical: 13, borderBottomWidth: 1, borderBottomColor: colors.border }, icon: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surfaceAlt, borderRadius: 5 }, iconText: { color: colors.accent, fontSize: 16 }, name: { fontSize: 10, color: colors.text, fontWeight: '600' }, meta: { fontSize: 8, color: colors.subtle, marginTop: 4 }, right: { alignItems: 'flex-end' }, metric: { fontSize: 9, color: '#C4D5D8', fontFamily: 'monospace' }, chevron: { color: '#77BBA8', fontSize: 19, marginLeft: 1 }, cloudStatus: { color: colors.amber, fontSize: 7, letterSpacing: .4 } });
