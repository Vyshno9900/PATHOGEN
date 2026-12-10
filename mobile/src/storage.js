import AsyncStorage from '@react-native-async-storage/async-storage';

const KEY = 'pathogen-atlas-analyses-v1';
const REFERENCE_KEY = 'pathogen-atlas-local-references-v1';
export async function getHistory() {
  try { return JSON.parse((await AsyncStorage.getItem(KEY)) || '[]'); }
  catch { return []; }
}
export async function saveHistory(history) { await AsyncStorage.setItem(KEY, JSON.stringify(history)); }
export async function clearHistory() { await AsyncStorage.removeItem(KEY); }
export async function getReferenceCatalog() {
  try { return JSON.parse((await AsyncStorage.getItem(REFERENCE_KEY)) || 'null'); }
  catch { return null; }
}
export async function saveReferenceCatalog(catalog) { await AsyncStorage.setItem(REFERENCE_KEY, JSON.stringify(catalog)); }
export async function clearReferenceCatalog() { await AsyncStorage.removeItem(REFERENCE_KEY); }
