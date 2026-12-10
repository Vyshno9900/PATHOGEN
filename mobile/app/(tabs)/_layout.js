import React, { useCallback, useEffect, useMemo } from 'react';
import { Tabs } from 'expo-router';
import { AppState, Text } from 'react-native';
import { colors } from '../../src/theme.js';
import { getNativeSupabase } from '@pathogen/backend/native';
import { listAnalysisRecords, mergeCloudHistory, subscribeToUserChanges, syncLocalAnalyses, syncReferenceCatalog } from '@pathogen/backend/repositories';
import { clearReferenceCatalog, getHistory, getReferenceCatalog, saveHistory, saveReferenceCatalog } from '../../src/storage.js';

const tabs = { index: ['Overview', '◫'], analyze: ['Analyze', '⌁'], history: ['History', '◷'], references: ['References', '◎'], settings: ['Settings', '⚙'] };
export default function TabLayout() {
  const client = useMemo(() => getNativeSupabase().client, []);
  useEffect(() => {
    if (!client) return undefined;
    let active = true;
    let stopRealtime = null;
    let userId = null;
    let synchronizing = false;
    const sync = async () => {
      if (!userId || synchronizing) return;
      synchronizing = true;
      try {
        const local = await getHistory();
        const { deletedIds } = await syncLocalAnalyses(client, local.flatMap((entry) => entry.records || []));
        const deleted = new Set(deletedIds);
        const kept = local.map((entry) => ({ ...entry, records: (entry.records || []).filter((record) => !deleted.has(record.analysisId)) })).filter((entry) => entry.records.length);
        const rows = await listAnalysisRecords(client, { limit: 500 });
        const merged = mergeCloudHistory(kept, rows);
        const references = await syncReferenceCatalog(client, await getReferenceCatalog());
        if (active) { await saveHistory(merged); if (references) await saveReferenceCatalog(references); else await clearReferenceCatalog(); }
      } catch { /* Local history remains queued for the next auth/network reconnect. */ }
      finally { synchronizing = false; }
    };
    const attach = async (session) => {
      const nextUser = session?.user?.id || null;
      if (nextUser === userId) return;
      stopRealtime?.(); stopRealtime = null; userId = nextUser;
      if (!userId) return;
      await sync();
      if (active) stopRealtime = subscribeToUserChanges(client, userId, () => { sync(); });
    };
    client.auth.getSession().then(({ data }) => attach(data.session)).catch(() => {});
    const { data } = client.auth.onAuthStateChange((_event, session) => { attach(session); });
    const appState = AppState.addEventListener('change', (state) => { if (state === 'active') sync(); });
    return () => { active = false; stopRealtime?.(); data.subscription.unsubscribe(); appState.remove(); };
  }, [client]);
  return <Tabs screenOptions={({ route }) => ({ headerShown: false, tabBarActiveTintColor: colors.accent, tabBarInactiveTintColor: '#728590', tabBarStyle: { backgroundColor: '#091722', borderTopColor: '#20323F', height: 63, paddingBottom: 8, paddingTop: 5 }, tabBarLabelStyle: { fontSize: 8 }, tabBarIcon: ({ color }) => <Text style={{ color, fontSize: 17 }}>{tabs[route.name]?.[1]}</Text> })}>{Object.entries(tabs).map(([name, [title]]) => <Tabs.Screen key={name} name={name} options={{ title, tabBarAccessibilityLabel: title }} />)}</Tabs>;
}
