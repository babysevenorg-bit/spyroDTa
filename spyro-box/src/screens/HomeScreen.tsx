import React, { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, View, Pressable } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors } from '../theme/tokens';
import type { PreviewTarget } from '../lib/types';

type Props = {
  targets: PreviewTarget[];
  serverBase: string;
  serverOk?: boolean | null;
  onServerBaseChange: (v: string) => void;
  onOpen: (t: PreviewTarget) => void;
  onDelete: (id: string) => void;
  onScan: () => void;
  onQuickConnect: (url: string, serverBase?: string) => void;
  onRefreshServer: () => void;
};

export function HomeScreen({ targets, serverBase, serverOk, onServerBaseChange, onOpen, onDelete, onScan, onQuickConnect, onRefreshServer }: Props) {
  const [url, setUrl] = useState('');
  const [server, setServer] = useState(serverBase);
  useEffect(() => { setServer(serverBase); }, [serverBase]);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bgSidebar }}>
      <ScrollView contentContainerStyle={styles.wrap}>
        <View style={styles.topBar}>
          <View style={styles.brandRow}>
            <View style={styles.logoMark}><Text style={styles.logoMarkText}>S</Text></View>
            <View>
              <Text style={styles.brand}>Spyro</Text>
              <Text style={styles.brandSub}>Studio</Text>
            </View>
          </View>
          <Pressable style={styles.connectedPill} onPress={onRefreshServer}>
            <View style={[styles.dot, { backgroundColor: serverOk ? colors.green : serverOk === false ? colors.red : colors.yellow }]} />
            <Text style={styles.connectedText}>{serverOk ? 'Connected' : serverOk === false ? 'Offline' : 'Mobile'}</Text>
          </Pressable>
        </View>

        <View style={styles.hero}>
          <Text style={styles.heroEyebrow}>What would you like to do?</Text>
          <Text style={styles.heroTitle}>Use AI to build something.</Text>
          <Text style={styles.heroBody}>Connect this phone to your Spyro desktop, then preview builds and control Spyro from anywhere on your Wi‑Fi.</Text>
        </View>

        <View style={styles.composerCard}>
          <Text style={styles.composerLabel}>Connect to Spyro desktop</Text>
          <TextInput value={server} onChangeText={(v) => { setServer(v); onServerBaseChange(v); }} placeholder="PC server (http://192.168.100.10:8791)" placeholderTextColor={colors.textFaint} autoCapitalize="none" style={styles.input} />
          <TextInput value={url} onChangeText={setUrl} placeholder="Preview URL or port (e.g. 5173)" placeholderTextColor={colors.textFaint} autoCapitalize="none" style={[styles.input, { marginTop: 10 }]} />
          <View style={styles.actionRow}>
            <Pressable style={styles.primaryBtn} onPress={() => url.trim() ? onQuickConnect(url.trim(), server.trim() || undefined) : onQuickConnect('', server.trim() || undefined)} >
              <Text style={styles.primaryBtnText}>{url.trim() ? 'Open preview' : 'Connect PC'}</Text>
            </Pressable>
            <Pressable style={styles.secondaryBtn} onPress={onScan}>
              <Text style={styles.secondaryBtnText}>Scan QR</Text>
            </Pressable>
          </View>
          <Text style={styles.hint}>Tip: scan the QR from Spyro PC Settings → Connect phone.</Text>
        </View>

        <View style={styles.sectionHead}>
          <Text style={styles.sectionTitle}>Recent previews</Text>
          <Text style={styles.sectionMeta}>{targets.length}</Text>
        </View>

        {targets.length === 0 ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyTitle}>No previews yet</Text>
            <Text style={styles.emptyBody}>Start a preview on your PC, then paste the URL/port here or scan a QR code.</Text>
          </View>
        ) : targets.map((t) => (
          <Pressable key={t.id} style={styles.projectCard} onPress={() => onOpen(t)}>
            <View style={{ flex: 1 }}>
              <View style={styles.rowBetween}>
                <Text style={styles.projectName}>{t.name}</Text>
                <Text style={styles.badge}>{t.tunnelUrl ? 'TUNNEL' : 'LAN'}</Text>
              </View>
              <Text style={styles.projectPath} numberOfLines={1}>{t.tunnelUrl || t.lanUrl || t.localUrl}</Text>
              <Text style={styles.projectMeta}>Tap to manage preview & tunnel</Text>
            </View>
            <Pressable onPress={() => onDelete(t.id)} style={styles.removeBtn}><Text style={styles.removeText}>Remove</Text></Pressable>
          </Pressable>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  wrap: { padding: 18, paddingBottom: 40 },
  topBar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 22, marginTop: 6 },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  logoMark: { width: 34, height: 34, borderRadius: 10, backgroundColor: colors.accentSoft, borderWidth: 1, borderColor: '#5a3a30', alignItems: 'center', justifyContent: 'center' },
  logoMarkText: { color: colors.accent, fontWeight: '800', fontSize: 18 },
  brand: { color: colors.text, fontSize: 18, fontWeight: '700', lineHeight: 20 },
  brandSub: { color: colors.textDim, fontSize: 13, marginTop: 1 },
  connectedPill: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: colors.bgElev, borderWidth: 1, borderColor: colors.border, paddingHorizontal: 10, paddingVertical: 7, borderRadius: 999 },
  dot: { width: 7, height: 7, borderRadius: 99, backgroundColor: colors.green },
  connectedText: { color: colors.textDim, fontSize: 12, fontWeight: '600' },
  hero: { paddingVertical: 10, marginBottom: 18 },
  heroEyebrow: { color: colors.textDim, fontSize: 15, marginBottom: 8 },
  heroTitle: { color: colors.text, fontSize: 34, lineHeight: 40, fontWeight: '700', letterSpacing: -0.5 },
  heroBody: { color: colors.textDim, fontSize: 15, lineHeight: 22, marginTop: 12, maxWidth: 340 },
  composerCard: { backgroundColor: colors.bgElev, borderWidth: 1, borderColor: colors.border, borderRadius: 18, padding: 16 },
  composerLabel: { color: colors.text, fontSize: 14, fontWeight: '600', marginBottom: 10 },
  input: { backgroundColor: colors.bgInput, color: colors.text, borderColor: colors.border, borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 13, fontSize: 14 },
  actionRow: { flexDirection: 'row', gap: 10, marginTop: 14 },
  primaryBtn: { flex: 1, backgroundColor: colors.accent, paddingVertical: 13, borderRadius: 12, alignItems: 'center' },
  primaryBtnText: { color: '#1f1e1d', fontWeight: '700', fontSize: 14 },
  secondaryBtn: { flex: 1, backgroundColor: 'transparent', paddingVertical: 13, borderRadius: 12, alignItems: 'center', borderWidth: 1, borderColor: colors.border },
  secondaryBtnText: { color: colors.text, fontWeight: '600', fontSize: 14 },
  hint: { color: colors.textFaint, fontSize: 12, marginTop: 12 },
  sectionHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 28, marginBottom: 12 },
  sectionTitle: { color: colors.text, fontSize: 18, fontWeight: '700' },
  sectionMeta: { color: colors.textFaint, fontSize: 13 },
  emptyCard: { backgroundColor: colors.bgElev, borderWidth: 1, borderColor: colors.border, borderRadius: 16, padding: 18 },
  emptyTitle: { color: colors.text, fontSize: 16, fontWeight: '600', marginBottom: 6 },
  emptyBody: { color: colors.textDim, fontSize: 14, lineHeight: 20 },
  projectCard: { backgroundColor: colors.bgElev, borderWidth: 1, borderColor: colors.border, borderRadius: 16, padding: 16, marginBottom: 10 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 },
  projectName: { color: colors.text, fontSize: 17, fontWeight: '700' },
  projectPath: { color: colors.textDim, fontSize: 12, marginTop: 8, fontFamily: 'monospace' },
  projectMeta: { color: colors.textFaint, fontSize: 12, marginTop: 8 },
  badge: { color: colors.accent, fontSize: 10, fontWeight: '700', letterSpacing: 1, backgroundColor: colors.accentSoft, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 999, overflow: 'hidden' },
  removeBtn: { marginTop: 12, alignSelf: 'flex-start' },
  removeText: { color: colors.textFaint, fontSize: 12 },
});
