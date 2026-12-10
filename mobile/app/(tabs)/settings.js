import React, { useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { Link } from 'expo-router';
import { clearHistory } from '../../src/storage.js';
import { colors } from '../../src/theme.js';
import { Button, Card, Eyebrow, Screen, SectionTitle, Status } from '../../src/ui.jsx';

export default function SettingsScreen() {
  const [cleared, setCleared] = useState(false);
  const configured = Boolean(process.env.EXPO_PUBLIC_SUPABASE_URL && process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY);
  function erase() { Alert.alert('Delete local history?', 'This action cannot be undone.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: async () => { await clearHistory(); setCleared(true); } }]); }
  return <Screen><Eyebrow>WORKSPACE / SETTINGS</Eyebrow><Text style={styles.title}>Settings<Text style={{ color: colors.accent }}>.</Text></Text><Text style={styles.subtitle}>Authentication, backend and local data controls.</Text>
    <SectionTitle eyebrow="ACCOUNT" title="Shared Supabase" action={<Status tone={configured ? 'green' : 'amber'}>{configured ? 'CONFIGURED' : 'NOT SET'}</Status>} /><Card><Text style={styles.body}>Web and mobile use one Supabase project. Client configuration requires its project URL and public anon key. No service-role key belongs in the app.</Text><Link href="/login" asChild><Button title="Sign in or create account  →" secondary style={{ marginTop: 14 }} /></Link><Text style={styles.path}>Set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY in mobile/.env, then restart Expo.</Text></Card>
    <SectionTitle eyebrow="SYNC" title="Web + mobile" /><Card><Text style={styles.cardTitle}>One account, shared history</Text><Text style={styles.body}>Signed-in results sync through Supabase Realtime. Offline runs stay on this device and upload when it reconnects. Sequence data is retained in your private account so both apps show the complete record.</Text></Card>
    <SectionTitle eyebrow="DATA MANAGEMENT" title="This device" /><Card><Text style={styles.cardTitle}>Local analysis cache</Text><Text style={styles.body}>Clearing this device's local records does not delete synced analyses from your Supabase account.</Text><Button title="Clear local analysis cache" onPress={erase} secondary style={{ marginTop: 13 }} />{cleared ? <Text style={styles.success}>Local records cleared.</Text> : null}</Card>
    <SectionTitle eyebrow="DATASETS" title="Reference management" /><Card><Text style={styles.cardTitle}>Provenance-checked FASTA import</Text><Text style={styles.body}>Import a labeled reference FASTA from the References tab. Signed-in datasets sync to your private account and other connected devices.</Text></Card>
    <Text style={styles.footer}>PATHOGEN ATLAS · v0.1.0 · RESEARCH ONLY · NOT A CLINICAL DIAGNOSIS</Text>
  </Screen>;
}
const styles = StyleSheet.create({ title: { color: colors.text, fontSize: 27, fontWeight: '800', marginTop: 8 }, subtitle: { color: colors.muted, fontSize: 10, marginTop: 7 }, body: { color: colors.muted, fontSize: 9, lineHeight: 15 }, cardTitle: { color: colors.text, fontSize: 11, fontWeight: '600' }, path: { color: '#82BDA9', fontFamily: 'monospace', fontSize: 8, lineHeight: 14, marginTop: 13 }, success: { color: colors.accent, fontSize: 9, marginTop: 10 }, footer: { color: colors.subtle, fontSize: 7, letterSpacing: .5, textAlign: 'center', marginTop: 27 } });
