export function supabaseEnvironment(url, anonKey) {
  const projectUrl = String(url || '').trim();
  const publicKey = String(anonKey || '').trim();
  if (!projectUrl || !publicKey) return { configured: false, client: null, reason: 'Supabase project URL and public anon key are not configured.' };
  try {
    const parsed = new URL(projectUrl);
    if (!['https:', 'http:'].includes(parsed.protocol)) throw new TypeError('Supabase URL must use HTTP or HTTPS.');
    return { configured: true, projectUrl: parsed.origin, publicKey };
  } catch (error) {
    return { configured: false, client: null, reason: error instanceof TypeError ? error.message : 'Invalid Supabase URL.' };
  }
}

export function requireUser(user) {
  if (!user?.id) throw new Error('Sign in is required for this operation.');
  return user.id;
}

// Cloud history remains unavailable until the database schema and RLS migration are installed.
export const cloudCapabilities = Object.freeze({ authentication: 'available_after_configuration', persistence: 'unavailable_until_migration', reason: 'The workspace has no existing Supabase project credentials.' });
