import React from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors } from './theme.js';

export function Screen({ children, scroll = true }) {
  const Content = scroll ? ScrollView : View;
  return <SafeAreaView style={styles.safe} edges={['top']}><Content style={styles.content} contentContainerStyle={scroll ? styles.scrollContent : undefined} keyboardShouldPersistTaps="handled">{children}</Content></SafeAreaView>;
}
export function Brand({ small = false }) { return <View style={styles.brand}><View style={styles.mark}><Text style={styles.markText}>⌁</Text></View>{!small && <Text style={styles.brandText}>PATHOGEN <Text style={styles.brandAccent}>ATLAS</Text></Text>}</View>; }
export function Eyebrow({ children }) { return <Text style={styles.eyebrow}>{children}</Text>; }
export function Button({ title, onPress, secondary = false, disabled = false, loading = false, style, accessibilityLabel, testID }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel || title} testID={testID} onPress={onPress} disabled={disabled || loading} style={({ pressed }) => [styles.button, secondary ? styles.secondary : styles.primary, (disabled || loading) && styles.disabled, pressed && styles.pressed, style]}><>{loading ? <ActivityIndicator size="small" color={secondary ? colors.accent : colors.background} /> : <Text style={[styles.buttonText, secondary && styles.secondaryText]}>{title}</Text>}</></Pressable>;
}
export function Card({ children, style }) { return <View style={[styles.card, style]}>{children}</View>; }
export function Stat({ label, value, note }) { return <Card style={styles.stat}><Text style={styles.statLabel}>{label}</Text><Text numberOfLines={1} style={styles.statValue}>{value}</Text><Text numberOfLines={1} style={styles.statNote}>{note}</Text></Card>; }
export function Status({ children, tone = 'amber' }) { const color = tone === 'green' ? colors.accent : tone === 'blue' ? colors.blue : colors.amber; return <View style={[styles.status, { borderColor: `${color}44`, backgroundColor: `${color}13` }]}><Text style={[styles.statusText, { color }]}>{children}</Text></View>; }
export function SectionTitle({ eyebrow, title, action }) { return <View style={styles.sectionTitle}><View><Eyebrow>{eyebrow}</Eyebrow><Text style={styles.heading}>{title}</Text></View>{action}</View>; }
const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background }, content: { flex: 1, backgroundColor: colors.background }, scrollContent: { padding: 19, paddingBottom: 38 },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 9, marginBottom: 19 }, mark: { width: 29, height: 29, borderRadius: 8, borderWidth: 1, borderColor: '#398C79', backgroundColor: '#0B282C', alignItems: 'center', justifyContent: 'center' }, markText: { color: colors.accent, fontSize: 21, marginTop: -3 }, brandText: { fontSize: 11, letterSpacing: 1.2, fontWeight: '800', color: colors.text }, brandAccent: { color: colors.accent },
  eyebrow: { color: '#81B9A9', fontSize: 9, letterSpacing: 1.05, fontWeight: '600' }, heading: { color: colors.text, fontSize: 18, fontWeight: '700', marginTop: 5 }, card: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: 8, padding: 15 },
  button: { minHeight: 42, alignItems: 'center', justifyContent: 'center', borderRadius: 6, paddingHorizontal: 15 }, primary: { backgroundColor: colors.accent }, secondary: { borderWidth: 1, borderColor: '#304653', backgroundColor: colors.surfaceAlt }, buttonText: { color: colors.background, fontSize: 12, fontWeight: '700' }, secondaryText: { color: colors.text }, disabled: { opacity: .5 }, pressed: { opacity: .82, transform: [{ scale: .99 }] },
  stat: { flex: 1, minWidth: '47%', padding: 13 }, statLabel: { fontSize: 9, color: colors.muted }, statValue: { fontSize: 21, fontWeight: '700', color: colors.text, marginTop: 10 }, statNote: { fontSize: 8, color: colors.subtle, marginTop: 3 }, status: { borderWidth: 1, borderRadius: 4, paddingVertical: 5, paddingHorizontal: 7, alignSelf: 'flex-start' }, statusText: { fontSize: 8, letterSpacing: .5, fontWeight: '600' },
  sectionTitle: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 22, marginBottom: 11 }
});
