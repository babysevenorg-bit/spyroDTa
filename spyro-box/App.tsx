import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import * as Linking from 'expo-linking';
import { HomeScreen } from './src/screens/HomeScreen';
import { ScanScreen } from './src/screens/ScanScreen';
import { PreviewScreen } from './src/screens/PreviewScreen';
import { ProjectScreen } from './src/screens/ProjectScreen';
import { LogsScreen } from './src/screens/LogsScreen';
import { SettingsScreen } from './src/screens/SettingsScreen';
import { ChatScreen } from './src/screens/ChatScreen';
import { LandingScreen } from './src/screens/LandingScreen';
import { LoadingBar } from './src/components/LoadingBar';
import type { PreviewTarget } from './src/lib/types';
import { loadServerBase, loadTargets, saveServerBase, saveTargets } from './src/lib/store';
import { log } from './src/lib/logs';
import { colors } from './src/theme/tokens';
import { getServerStatus } from './src/lib/api';

function normalizeUrl(raw: string): string {
  const v = raw.trim();
  if (!v) return v;
  if (/^https?:\/\//i.test(v)) return v;
  if (/^\d+$/.test(v)) return `http://192.168.100.10:${v}`;
  return `http://${v}`;
}
function parseScanned(raw: string): { url: string; serverBase?: string; mode?: string } {
  const v = raw.trim();
  try {
    const obj = JSON.parse(v);
    if (obj && typeof obj === 'object') {
      const url = String(obj.url || obj.previewUrl || obj.localUrl || '');
      const serverBase = String(obj.serverBase || obj.server || obj.spyro || '');
      const mode = String(obj.mode || '');
      return { url, serverBase: serverBase || undefined, mode: mode || undefined };
    }
  } catch {}
  return { url: v };
}
function makeTarget(url: string, serverBase?: string): PreviewTarget {
  const normalized = normalizeUrl(url);
  let port: number | null = null;
  let name = 'Spyro Preview';
  try {
    const u = new URL(normalized);
    port = u.port ? Number(u.port) : (u.protocol === 'https:' ? 443 : 80);
    name = u.hostname === 'localhost' || u.hostname === '127.0.0.1' ? `Local preview :${port}` : u.hostname;
  } catch {}
  return { id: `${normalized}-${Date.now()}`, name, localUrl: normalized, lanUrl: normalized, port, status: 'idle', updatedAt: Date.now(), serverBase };
}

export default function App() {
  const [tab, setTab] = useState<'home' | 'chat' | 'logs' | 'settings'>('home');
  const [screen, setScreen] = useState<'landing' | 'root' | 'scan' | 'project' | 'preview'>('landing');
  const [active, setActive] = useState<PreviewTarget | null>(null);
  const [targets, setTargets] = useState<PreviewTarget[]>([]);
  const [serverBase, setServerBase] = useState('http://192.168.100.10:8791');
  const [loading, setLoading] = useState(true);
  const [paired, setPaired] = useState(false);
  const [serverOk, setServerOk] = useState<boolean | null>(null);

  useEffect(() => { (async () => {
    setLoading(true);
    const [t, s] = await Promise.all([loadTargets(), loadServerBase()]);
    if (t.length) setTargets(t);
    if (s) { setServerBase(s); setPaired(true); }
    log('Spyro ready');
    setTimeout(() => setLoading(false), 450);
  })(); }, []);
  useEffect(() => { saveTargets(targets); }, [targets]);
  useEffect(() => { if (serverBase) saveServerBase(serverBase); }, [serverBase]);

  const pingServer = async (base?: string) => {
    const b = (base || serverBase || '').trim();
    if (!b) { setServerOk(null); return false; }
    try {
      await getServerStatus(b);
      setServerOk(true);
      return true;
    } catch (e: any) {
      setServerOk(false);
      log(`Server check failed: ${e.message || String(e)}`, 'warn');
      return false;
    }
  };

  useEffect(() => { if (serverBase) { pingServer(serverBase).catch(() => {}); } }, [serverBase]);

  const upsert = (t: PreviewTarget) => {
    setTargets((prev) => [t, ...prev.filter((p) => p.localUrl !== t.localUrl && p.id !== t.id)].slice(0, 12));
    setActive(t);
  };
  const connect = async (url: string, sb?: string) => {
    setLoading(true);
    const parsed = parseScanned(url);
    const base = (sb?.trim() || parsed.serverBase || serverBase || '').trim();
    const rawUrl = (parsed.url || url || '').trim();

    // Pairing QR from PC (no preview url, just server) or explicit "Connect PC"
    const isPairing = (!rawUrl && !!base) || parsed.mode === 'spyro-mobile' || (rawUrl && /\/api\/phone\/pair/.test(rawUrl));
    if (isPairing) {
      if (base) { setServerBase(base); setPaired(true); await saveServerBase(base); }
      log(`Paired to Spyro server: ${base}`);
      await pingServer(base);
      setTab('home');
      setScreen('root');
      setTimeout(() => setLoading(false), 250);
      return;
    }

    if (base) { setServerBase(base); setPaired(true); }
    const targetUrl = rawUrl;
    const t = makeTarget(targetUrl, base || undefined);
    upsert(t);
    log(`Connected target: ${t.localUrl}`);
    setScreen('project');
    setTimeout(() => setLoading(false), 300);
  };

  const openTarget = (t: PreviewTarget) => { setActive(t); setScreen('project'); };
  const openPreview = (t: PreviewTarget) => { setLoading(true); upsert(t); log(`Opened preview: ${t.tunnelUrl || t.lanUrl || t.localUrl}`); setScreen('preview'); setTimeout(() => setLoading(false), 350); };
  const clearTargets = () => { setTargets([]); setActive(null); log('Cleared recent previews', 'warn'); };
  const deleteTarget = (id: string) => { setTargets((prev) => prev.filter((t) => t.id !== id)); if (active?.id === id) setActive(null); log('Removed preview', 'warn'); };
  const disconnect = async () => {
    setPaired(false);
    setServerOk(null);
    setServerBase('http://192.168.100.10:8791');
    await saveServerBase('');
    log('Disconnected from desktop server', 'warn');
    setTab('settings');
    setScreen('root');
  };

  useEffect(() => {
    const handle = (url: string | null) => {
      if (!url) return;
      try {
        const parsed = Linking.parse(url);
        const qUrl = typeof parsed.queryParams?.url === 'string' ? parsed.queryParams.url : '';
        const qServer = typeof parsed.queryParams?.serverBase === 'string' ? parsed.queryParams.serverBase : undefined;
        if (qUrl || qServer) { connect(qUrl || qServer || '', qServer); log('Opened from deep link'); }
      } catch {}
    };
    Linking.getInitialURL().then(handle).catch(() => {});
    const sub = Linking.addEventListener('url', (e) => handle(e.url));
    return () => sub.remove();
  }, [serverBase]);

  const showTabs = screen === 'root';
  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        <LoadingBar active={loading} />
        <View style={{ flex: 1 }}>
          {screen === 'landing' && <LandingScreen loading={loading} paired={paired} serverOk={serverOk} onScan={() => setScreen('scan')} onBox={() => { setTab('home'); setScreen('root'); }} onContinue={() => { setTab('home'); setScreen('root'); }} />}
          {screen === 'scan' && <ScanScreen onClose={() => setScreen('landing')} onScanned={(v) => connect(v, serverBase)} />}
          {screen === 'project' && active && <ProjectScreen target={active} onBack={() => setScreen('root')} onOpenPreview={openPreview} onUpdate={upsert} />}
          {screen === 'preview' && active && <PreviewScreen target={active} onClose={() => setScreen('project')} />}
          {screen === 'root' && tab === 'home' && <HomeScreen targets={targets} serverBase={serverBase} serverOk={serverOk} onServerBaseChange={setServerBase} onOpen={openTarget} onDelete={deleteTarget} onScan={() => setScreen('scan')} onQuickConnect={(u, s) => connect(u, s)} onRefreshServer={() => { setLoading(true); pingServer().finally(() => setLoading(false)); }} />}
          {screen === 'root' && tab === 'chat' && <ChatScreen serverBase={serverBase} serverOk={serverOk} onRefresh={() => { setLoading(true); pingServer().finally(() => setLoading(false)); }} />}
          {screen === 'root' && tab === 'logs' && <LogsScreen />}
          {screen === 'root' && tab === 'settings' && <SettingsScreen serverBase={serverBase} serverOk={serverOk} onServerBaseChange={setServerBase} onClear={clearTargets} onDisconnect={disconnect} onTest={() => { setLoading(true); pingServer().finally(() => setLoading(false)); }} />}
        </View>
        {showTabs && (
          <View style={styles.tabs}>
            {([['home', 'Box'], ['chat', 'Chat'], ['logs', 'Logs'], ['settings', 'Settings']] as const).map(([id, label]) => (
              <Pressable key={id} onPress={() => setTab(id)} style={[styles.tab, tab === id && styles.tabActive]}>
                <Text style={[styles.tabText, tab === id && styles.tabTextActive]}>{label}</Text>
              </Pressable>
            ))}
          </View>
        )}
      </View>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  tabs: { flexDirection: 'row', borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.bgSidebar, paddingHorizontal: 12, paddingTop: 8, paddingBottom: 18 },
  tab: { flex: 1, alignItems: 'center', paddingVertical: 10, borderRadius: 10 },
  tabActive: { backgroundColor: colors.bgElev },
  tabText: { color: colors.textFaint, fontWeight: '600', fontSize: 13 },
  tabTextActive: { color: colors.accent },
});
