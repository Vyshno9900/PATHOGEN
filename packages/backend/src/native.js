import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';
import { supabaseEnvironment } from './index.js';

let cached;
export function getNativeSupabase(env = { EXPO_PUBLIC_SUPABASE_URL: process.env.EXPO_PUBLIC_SUPABASE_URL, EXPO_PUBLIC_SUPABASE_ANON_KEY: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY }) {
  if (cached) return cached;
  const config = supabaseEnvironment(env?.EXPO_PUBLIC_SUPABASE_URL, env?.EXPO_PUBLIC_SUPABASE_ANON_KEY);
  if (!config.configured) return config;
  const client = createClient(config.projectUrl, config.publicKey, { auth: { storage: AsyncStorage, persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } });
  cached = { ...config, client };
  return cached;
}
