import { createClient } from '@supabase/supabase-js';
import { supabaseEnvironment } from './index.js';

let cached;
export function getWebSupabase(env = import.meta.env) {
  if (cached) return cached;
  const config = supabaseEnvironment(env?.VITE_SUPABASE_URL, env?.VITE_SUPABASE_ANON_KEY);
  if (!config.configured) return config;
  const client = createClient(config.projectUrl, config.publicKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
  cached = { ...config, client };
  return cached;
}
