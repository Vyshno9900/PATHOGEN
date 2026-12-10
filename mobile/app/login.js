import React, { useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Link, useRouter } from 'expo-router';
import { getNativeSupabase } from '@pathogen/backend/native';
import { colors } from '../src/theme.js';
import { Brand, Button, Card, Eyebrow, Screen } from '../src/ui.jsx';

export default function LoginScreen() {
  const router = useRouter();
  const [signup, setSignup] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const config = getNativeSupabase();
  async function submit() {
    setBusy(true);
    try {
      const { client } = getNativeSupabase();
      if (!client) { Alert.alert('Supabase not configured', config.reason || 'Set the Supabase URL and public anon key in the mobile environment.'); return; }
      const { data, error } = signup ? await client.auth.signUp({ email: email.trim(), password }) : await client.auth.signInWithPassword({ email: email.trim(), password });
      if (error) throw error;
      if (signup && !data.session) Alert.alert('Check your email', 'Confirm your account, then return to sign in.');
      else { Alert.alert(signup ? 'Account created' : 'Signed in', 'The shared account is connected. Analysis history remains local until the schema migration is applied.'); router.back(); }
    } catch (e) { Alert.alert(signup ? 'Registration failed' : 'Sign in failed', e.message || 'Please try again.'); }
    finally { setBusy(false); }
  }
  return <Screen><KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}><Pressable onPress={() => router.back()}><Text style={styles.back}>‹  BACK</Text></Pressable><Brand /><Eyebrow>SHARED ACCOUNT / SUPABASE</Eyebrow><Text style={styles.title}>{signup ? 'Create your account' : 'Welcome back'}<Text style={{ color: colors.accent }}>.</Text></Text><Text style={styles.subtitle}>The web and native app connect to the same project.</Text><Card style={styles.form}><Text style={styles.label}>EMAIL</Text><TextInput autoCapitalize="none" autoComplete="email" keyboardType="email-address" value={email} onChangeText={setEmail} placeholder="you@organization.org" placeholderTextColor="#526B77" style={styles.input} /><Text style={styles.label}>PASSWORD</Text><TextInput secureTextEntry autoComplete={signup ? 'new-password' : 'password'} value={password} onChangeText={setPassword} placeholder="At least 8 characters" placeholderTextColor="#526B77" style={styles.input} /><Button title={signup ? 'Create account  →' : 'Sign in  →'} onPress={submit} loading={busy} disabled={!email.trim() || password.length < 8} style={{ marginTop: 15 }} /><Pressable onPress={() => setSignup(!signup)} style={{ paddingVertical: 13 }}><Text style={styles.switch}>{signup ? 'Already have an account? Sign in' : 'New to Pathogen Atlas? Create an account'}</Text></Pressable></Card>{!config.configured ? <Text style={styles.local}>Supabase URL and public anon key are not configured. Local analysis remains available.</Text> : <Text style={styles.local}>Do not use a service-role key in the mobile app.</Text>}</KeyboardAvoidingView></Screen>;
}
const styles = StyleSheet.create({ back: { color: colors.accent, fontSize: 9, marginBottom: 22 }, title: { color: colors.text, fontSize: 24, fontWeight: '800', marginTop: 8 }, subtitle: { color: colors.muted, fontSize: 10, marginTop: 7, marginBottom: 18 }, form: { padding: 15 }, label: { color: '#96AAB1', fontSize: 8, letterSpacing: .6, marginTop: 10, marginBottom: 7 }, input: { borderWidth: 1, borderColor: '#2A3D48', borderRadius: 5, backgroundColor: '#081620', minHeight: 43, paddingHorizontal: 11, color: colors.text, fontSize: 11 }, switch: { textAlign: 'center', color: '#88CBB3', fontSize: 9 }, local: { color: colors.subtle, fontSize: 8, lineHeight: 14, marginTop: 14, textAlign: 'center' } });
