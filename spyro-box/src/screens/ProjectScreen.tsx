import React, { useEffect, useState } from 'react';
import { Image, ScrollView, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Clipboard from 'expo-clipboard';
import { Btn, Card, Muted } from '../components/ui';
import { colors, radius, spacing, type } from '../theme/tokens';
import { getStatus, startTunnel, stopTunnel } from '../lib/api';
import type { PreviewTarget, SpyroBoxStatus } from '../lib/types';
import { log } from '../lib/logs';

type Props = { target: PreviewTarget; onBack: () => void; onOpenPreview: (t: PreviewTarget) => void; onUpdate: (t: PreviewTarget) => void; };

export function ProjectScreen({ target, onBack, onOpenPreview, onUpdate }: Props) {
  const [serverBase, setServerBase] = useState(target.serverBase || '');
  const [status, setStatus] = useState<SpyroBoxStatus | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState<string | null>(null);

  const refresh = async (quiet = false) => {
    if (!serverBase.trim()) return;
    if (!quiet) setBusy('refresh');
    setError(null);
    try {
      const s = await getStatus(serverBase.trim(), target.localUrl);
      setStatus(s);
      onUpdate({ ...target, serverBase: serverBase.trim(), lanUrl: s.lanUrls?.[0] || target.lanUrl, tunnelUrl: s.publicUrl ?? target.tunnelUrl, port: s.port ?? target.port, status: s.reachable ? 'running' : 'stopped', updatedAt: Date.now() });
    } catch (e: any) { if (!quiet) { setError(e.message || String(e)); log(`Status error: ${e.message || String(e)}`, 'error'); } }
    finally { if (!quiet) setBusy(''); }
  };

  useEffect(() => { if (serverBase.trim()) { refresh().catch(() => {}); } }, []);
  useEffect(() => {
    if (!serverBase.trim()) return;
    const id = setInterval(() => { refresh(true).catch(() => {}); }, 8000);
    return () => clearInterval(id);
  }, [serverBase, target.localUrl]);

  const doTunnel = async () => {
    if (!serverBase.trim()) { setError('Add your Spyro server URL first (example: http://192.168.100.10:8791).'); return; }
    setBusy('tunnel'); setError(null);
    try {
      const s = await startTunnel(serverBase.trim(), target.localUrl);
      setStatus(s);
      onUpdate({ ...target, serverBase: serverBase.trim(), tunnelUrl: s.publicUrl ?? null, updatedAt: Date.now() });
      log(`Tunnel started: ${s.publicUrl || 'unknown'}`);
    } catch (e: any) { setError(e.message || String(e)); log(`Tunnel start failed: ${e.message || String(e)}`, 'error'); }
    finally { setBusy(''); }
  };
  const doStop = async () => {
    if (!serverBase.trim()) return;
    setBusy('stop'); setError(null);
    try { await stopTunnel(serverBase.trim(), target.localUrl); onUpdate({ ...target, tunnelUrl: null, updatedAt: Date.now() }); log('Tunnel stopped', 'warn'); await refresh(); }
    catch (e: any) { setError(e.message || String(e)); log(`Tunnel stop failed: ${e.message || String(e)}`, 'error'); }
    finally { setBusy(''); }
  };

  const lan = status?.lanUrls?.[0] || target.lanUrl || target.localUrl;
  const lanUrls = status?.lanUrls?.length ? status.lanUrls : [lan];
  const tunnel = status?.publicUrl ?? target.tunnelUrl ?? null;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScrollView contentContainerStyle={styles.wrap}>
        <View style={styles.top}><Btn label="← Back" tone="ghost" onPress={onBack} /></View>
        <Text style={styles.eyebrow}>SPYRO BOX</Text>
        <Text style={type.h2}>{target.name}</Text>
        <View style={styles.row}>
          <Text style={[styles.badge, { color: status?.reachable ? colors.green : colors.yellow }]}>{status?.reachable ? 'REACHABLE' : 'UNKNOWN'}</Text>
          <Text style={{ color: colors.textFaint, marginLeft: 8 }}>Port {status?.port || target.port || '—'}</Text>
          {busy ? <Text style={{ color: colors.textFaint, marginLeft: 8 }}>Updating…</Text> : null}
        </View>

        <Card style={{ gap: spacing.md }}>
          <Text style={styles.label}>Spyro server (desktop)</Text>
          <TextInput value={serverBase} onChangeText={setServerBase} placeholder="http://192.168.100.10:8791" placeholderTextColor={colors.textFaint} autoCapitalize="none" style={styles.input} />
          <Btn label={busy === 'refresh' ? 'Checking…' : 'Refresh status'} tone="ghost" onPress={() => refresh()} disabled={busy !== ''} />
        </Card>

        {error ? <Card style={{ borderColor: '#6a3a3a' }}><Text style={{ color: colors.red }}>{error}</Text></Card> : null}

        <Card style={{ gap: spacing.sm }}>
          <Text style={styles.label}>LAN URLs</Text>
          {lanUrls.map((u) => (
            <View key={u} style={styles.urlRow}>
              <Text style={styles.mono} numberOfLines={1}>{u}</Text>
              <View style={styles.row}>
                <Btn label="Copy" tone="ghost" onPress={async () => { await Clipboard.setStringAsync(u); }} />
                <View style={{ width: 8 }} />
                <Btn label="Open" tone="ghost" onPress={() => onOpenPreview({ ...target, localUrl: u, lanUrl: u, tunnelUrl: tunnel })} />
              </View>
            </View>
          ))}
        </Card>

        <Card style={{ gap: spacing.sm }}>
          <Text style={styles.label}>Public tunnel</Text>
          <Text style={styles.mono}>{tunnel || 'No tunnel running'}</Text>
          <View style={styles.row}>
            <View style={{ flex: 1 }}><Btn label={busy === 'tunnel' ? 'Starting…' : 'Start tunnel'} onPress={doTunnel} disabled={busy !== ''} /></View>
            <View style={{ width: spacing.sm }} />
            <View style={{ flex: 1 }}><Btn label={busy === 'stop' ? 'Stopping…' : 'Stop'} tone="ghost" onPress={doStop} disabled={busy !== '' || !tunnel} /></View>
          </View>
          {tunnel ? (
            <View style={styles.row}>
              <View style={{ flex: 1 }}><Btn label="Open tunnel" tone="ghost" onPress={() => onOpenPreview({ ...target, localUrl: tunnel, lanUrl: lan, tunnelUrl: tunnel })} /></View>
              <View style={{ width: 8 }} />
              <View style={{ flex: 1 }}><Btn label="Share" tone="ghost" onPress={() => Share.share({ message: tunnel })} /></View>
            </View>
          ) : null}
          <Muted>Only start a tunnel when you want to share outside your Wi‑Fi.</Muted>
        </Card>

        {status?.qrDataUrl ? (
          <Card style={{ gap: spacing.sm, alignItems: 'center' }}>
            <Text style={styles.label}>QR (LAN)</Text>
            <Image source={{ uri: status.qrDataUrl }} style={{ width: 220, height: 220, borderRadius: 12, backgroundColor: '#fff' }} />
            <Muted style={{ textAlign: 'center' }}>Scan/open this on another device on the same Wi‑Fi.</Muted>
          </Card>
        ) : null}

        <Card style={{ gap: spacing.sm }}>
          <Text style={styles.label}>Diagnostics</Text>
          <Muted>Server: {serverBase || 'not set'}</Muted>
          <Muted>Preview: {target.localUrl}</Muted>
          <Btn label="Test server" tone="ghost" onPress={async () => {
            if (!serverBase.trim()) { setError('Set Spyro server URL first.'); return; }
            setBusy('diag'); setError(null);
            try {
              const r = await fetch(new URL('/api/max/status', serverBase.trim()).toString());
              const j = await r.json().catch(() => ({}));
              log(`Server test OK: ${r.status} ${JSON.stringify(j).slice(0,120)}`);
              if (!r.ok) throw new Error(`Server returned ${r.status}`);
              await refresh();
            } catch (e:any) { setError(e.message || String(e)); log(`Server test failed: ${e.message || String(e)}`, 'error'); }
            finally { setBusy(''); }
          }} disabled={busy !== ''} />
        </Card>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  wrap: { padding: spacing.lg, paddingBottom: spacing.xxl, gap: spacing.md },
  top: { flexDirection: 'row', marginBottom: spacing.sm },
  eyebrow: { color: colors.accent, fontSize: 12, fontWeight: '700', letterSpacing: 2 },
  label: { color: colors.text, fontWeight: '600', fontSize: 14 },
  input: { backgroundColor: colors.bgInput, color: colors.text, borderColor: colors.border, borderWidth: 1, borderRadius: radius.sm, paddingHorizontal: spacing.md, paddingVertical: 12, fontSize: 14 },
  mono: { color: colors.textDim, fontFamily: 'monospace', fontSize: 13, flex: 1, marginRight: 8 },
  row: { flexDirection: 'row', alignItems: 'center' },
  urlRow: { gap: 8, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: colors.borderSoft },
  badge: { fontSize: 10, fontWeight: '700', letterSpacing: 1, backgroundColor: colors.bgSunken, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 999 },
});
