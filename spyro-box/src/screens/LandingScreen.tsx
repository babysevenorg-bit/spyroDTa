import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors } from '../theme/tokens';

type Props = { onScan: () => void; onBox: () => void; onContinue: () => void; loading?: boolean; paired?: boolean; serverOk?: boolean | null };
export function LandingScreen({ onScan, onBox, onContinue, loading, paired, serverOk }: Props) {
  return (
    <SafeAreaView style={styles.root}>
      <View style={styles.center}>
        <View style={styles.mark}><Text style={styles.markText}>S</Text></View>
        <Text style={styles.eyebrow}>SPYRO</Text>
        <Text style={styles.title}>Welcome to Spyro</Text>
        <View style={{ alignSelf: 'flex-start', marginTop: 12, backgroundColor: colors.accentSoft, borderWidth: 1, borderColor: '#5a3a30', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999 }}><Text style={{ color: colors.accent, fontSize: 11, fontWeight: '700' }}>Phone pairing coming soon</Text></View>
        <Text style={styles.body}>Connect your phone to your Spyro desktop, or jump into Spyro Box to preview a build.</Text>

        {paired ? (
          <View style={styles.statusRow}>
            <View style={[styles.dot, { backgroundColor: serverOk ? colors.green : serverOk === false ? colors.red : colors.yellow }]} />
            <Text style={styles.statusText}>{serverOk ? 'Desktop connected' : serverOk === false ? 'Desktop not reachable' : 'Checking desktop…'}</Text>
          </View>
        ) : null}

        <View style={{ height: 24 }} />
        <Pressable style={styles.primary} onPress={onScan}>
          <Text style={styles.primaryText}>Scan QR code</Text>
          <Text style={styles.primarySub}>Connect to your PC Spyro</Text>
        </Pressable>
        <Pressable style={styles.secondary} onPress={onBox}>
          <Text style={styles.secondaryText}>Go to Spyro Box</Text>
          <Text style={styles.secondarySub}>Preview an app link/port</Text>
        </Pressable>
        {paired ? (
          <Pressable style={styles.ghost} onPress={onContinue}>
            <Text style={styles.ghostText}>Continue to app →</Text>
          </Pressable>
        ) : null}

        {loading ? <Text style={styles.loading}>Loading…</Text> : null}
      </View>
      <Text style={styles.footer}>Spyro Technologies</Text>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bgSidebar, padding: 24, justifyContent: 'space-between' },
  center: { flex: 1, justifyContent: 'center' },
  mark: { width: 58, height: 58, borderRadius: 18, backgroundColor: colors.accentSoft, borderWidth: 1, borderColor: '#5a3a30', alignItems: 'center', justifyContent: 'center', marginBottom: 18 },
  markText: { color: colors.accent, fontSize: 30, fontWeight: '800' },
  eyebrow: { color: colors.accent, fontSize: 12, fontWeight: '700', letterSpacing: 2, marginBottom: 10 },
  title: { color: colors.text, fontSize: 38, lineHeight: 44, fontWeight: '700', letterSpacing: -0.5 },
  body: { color: colors.textDim, fontSize: 15, lineHeight: 22, marginTop: 14, maxWidth: 320 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 18 },
  dot: { width: 8, height: 8, borderRadius: 99 },
  statusText: { color: colors.textDim, fontSize: 13 },
  primary: { backgroundColor: colors.accent, borderRadius: 16, paddingVertical: 16, paddingHorizontal: 18, marginBottom: 12 },
  primaryText: { color: '#1f1e1d', fontSize: 16, fontWeight: '700' },
  primarySub: { color: '#3d2a22', fontSize: 12, marginTop: 4 },
  secondary: { backgroundColor: colors.bgElev, borderWidth: 1, borderColor: colors.border, borderRadius: 16, paddingVertical: 16, paddingHorizontal: 18 },
  secondaryText: { color: colors.text, fontSize: 16, fontWeight: '700' },
  secondarySub: { color: colors.textDim, fontSize: 12, marginTop: 4 },
  ghost: { paddingVertical: 14, alignItems: 'center', marginTop: 4 },
  ghostText: { color: colors.textDim, fontSize: 14, fontWeight: '600' },
  loading: { color: colors.textFaint, marginTop: 18, textAlign: 'center' },
  footer: { color: colors.textFaint, fontSize: 12, textAlign: 'center' },
});
