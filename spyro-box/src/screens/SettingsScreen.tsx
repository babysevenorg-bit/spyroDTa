import React from 'react';
import { ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Btn, Card, Muted } from '../components/ui';
import { colors, radius, spacing, type } from '../theme/tokens';

type Props = { serverBase: string; serverOk?: boolean | null; onServerBaseChange: (v: string) => void; onClear: () => void; onDisconnect: () => void; onTest: () => void; };
export function SettingsScreen({ serverBase, serverOk, onServerBaseChange, onClear, onDisconnect, onTest }: Props) {
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScrollView contentContainerStyle={styles.wrap}>
        <Text style={styles.eyebrow}>SPYRO</Text>
        <Text style={type.h2}>Settings</Text>
        <Muted>Configure your Spyro mobile connection.</Muted>

        <Card style={{ gap: spacing.md, marginTop: spacing.lg }}>
          <Text style={styles.label}>Desktop server</Text>
          <TextInput value={serverBase} onChangeText={onServerBaseChange} placeholder="http://192.168.100.10:8791" placeholderTextColor={colors.textFaint} autoCapitalize="none" style={styles.input} />
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <View style={{ width: 8, height: 8, borderRadius: 99, backgroundColor: serverOk ? colors.green : serverOk === false ? colors.red : colors.yellow }} />
            <Text style={{ color: colors.textDim, fontSize: 13 }}>{serverOk ? 'Connected' : serverOk === false ? 'Not reachable' : 'Unknown'}</Text>
          </View>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ flex: 1 }}><Btn label="Test connection" onPress={onTest} /></View>
            <View style={{ flex: 1 }}><Btn label="Disconnect" tone="ghost" onPress={onDisconnect} /></View>
          </View>
          <Muted>Use the same Wi‑Fi as your PC. Scan QR from PC Spyro Settings → Connect phone.</Muted>
        </Card>

        <Card style={{ gap: spacing.md, marginTop: spacing.md }}>
          <Text style={styles.label}>Spyro Box</Text>
          <Muted>Spyro Box is built in. Use the Box tab to preview local builds by URL/port and share a tunnel when needed.</Muted>
          <Btn label="Clear recent previews" tone="ghost" onPress={onClear} />
        </Card>

        <Card style={{ gap: spacing.sm, marginTop: spacing.md }}>
          <Text style={styles.label}>About</Text>
          <Muted>Spyro mobile companion for Spyro developers.</Muted>
          <Muted>v1 prototype: pairing + preview/tunnel. Live chat/project/deploy sync is next.</Muted>
          <Text style={{ color: colors.textFaint, fontSize: 12, marginTop: 8 }}>Spyro Technologies</Text>
        </Card>
      </ScrollView>
    </SafeAreaView>
  );
}
const styles = StyleSheet.create({
  wrap: { padding: spacing.lg, paddingBottom: spacing.xxl },
  eyebrow: { color: colors.accent, fontSize: 12, fontWeight: '700', letterSpacing: 2, marginBottom: 6 },
  label: { color: colors.text, fontWeight: '600', fontSize: 14 },
  input: { backgroundColor: colors.bgInput, color: colors.text, borderColor: colors.border, borderWidth: 1, borderRadius: radius.sm, paddingHorizontal: spacing.md, paddingVertical: 12, fontSize: 14 },
});
