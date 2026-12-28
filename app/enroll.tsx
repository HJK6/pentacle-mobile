import React, { useEffect, useState } from 'react';
import { HOME_ROUTE } from '../src/services/homeRoute';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import usePentacleToken from '../src/hooks/usePentacleToken';
import { enrollPentacleDevice, enrollPentacleDeviceLegacy } from '../src/services/pentacleStream';
import { Colors, Fonts, TOP_INSET, Tokens } from '../constants/Colors';
import { themedStyles, themedValue } from '../constants/themes';

const P = themedValue(() => ({
  bg: Colors.background,
  panel: Colors.surface,
  border: Tokens.palette.credentialBorder,
  text: Tokens.palette.enrollText,
  muted: Tokens.palette.enrollMuted,
  accent: Colors.primary,
  danger: Colors.error,
}));

export default function PentacleEnrollScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ code?: string; ws?: string; protocol?: string }>();
  const code = String(params.code || '').trim().toUpperCase();
  const ws = String(params.ws || '').trim();
  const legacyEnrollment = String(params.protocol || '').trim() === '1';
  const { isReady, setToken, setWsUrl } = usePentacleToken();
  const [status, setStatus] = useState('Preparing secure enrollment…');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isReady) return;
    if (!code) {
      setError('Enrollment link is missing a code.');
      return;
    }
    let active = true;
    const run = async () => {
      try {
        setStatus('Contacting Pentacle control plane…');
        if (ws) {
          await setWsUrl(ws);
        }
        const result = await (legacyEnrollment ? enrollPentacleDeviceLegacy : enrollPentacleDevice)(
          code,
          ws || undefined,
        );
        if (!active) return;
        setStatus('Storing device credential…');
        await setToken(result.token);
        if (!active) return;
        router.replace(HOME_ROUTE as any);
      } catch (err) {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Enrollment failed');
      }
    };
    run();
    return () => {
      active = false;
    };
  }, [code, isReady, legacyEnrollment, router, setToken, setWsUrl, ws]);

  return (
    <View style={styles.screen}>
      <View testID="enroll-header" style={[styles.header, { paddingTop: Math.max(insets.top, TOP_INSET) }]}>
        {router.canGoBack() && <Pressable testID="enroll-back" accessibilityRole="button" accessibilityLabel="Back" onPress={() => router.back()} style={styles.back}>
          <Text style={styles.backText}>‹</Text>
        </Pressable>}
        <Text accessibilityRole="header" style={styles.headerTitle}>Enroll Device</Text>
      </View>
      <View style={styles.container}>
        <View style={styles.card}>
          <ActivityIndicator color={P.accent} />
          <Text style={styles.title}>Pentacle Enrollment</Text>
          <Text style={styles.body}>{error || status}</Text>
        </View>
      </View>
    </View>
  );
}

const styles = themedStyles(() => ({
  screen: { flex: 1, backgroundColor: P.bg },
  // The header of the other pushed screens.
  header: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingBottom: 12,
    borderBottomWidth: 1, borderBottomColor: `${Tokens.palette.green}33` },
  back: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  backText: { color: Tokens.palette.dim, fontSize: 30, lineHeight: 32 },
  headerTitle: { color: Tokens.palette.text, fontFamily: Fonts.rajdhani.bold, fontSize: 20, lineHeight: 40 },
  container: {
    flex: 1,
    justifyContent: 'center',
    padding: 24,
  },
  card: {
    backgroundColor: P.panel,
    borderColor: P.border,
    borderWidth: 1,
    borderRadius: 24,
    padding: 24,
    alignItems: 'center',
    gap: 14,
  },
  title: {
    color: P.text,
    fontSize: 24,
    fontWeight: '700',
  },
  body: {
    color: P.muted,
    fontSize: 15,
    lineHeight: 22,
    textAlign: 'center',
  },
}));
