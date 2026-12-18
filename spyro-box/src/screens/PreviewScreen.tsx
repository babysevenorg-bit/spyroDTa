import React, { useRef, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, Share, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WebView } from 'react-native-webview';
import type { WebViewErrorEvent } from 'react-native-webview/lib/WebViewTypes';
import * as Clipboard from 'expo-clipboard';
import { colors, spacing } from '../theme/tokens';
import type { PreviewTarget } from '../lib/types';

type Props = { target: PreviewTarget; onClose: () => void };

export function PreviewScreen({ target, onClose }: Props) {
  const webRef = useRef<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const url = target.tunnelUrl || target.lanUrl || target.localUrl;
  const isTunnel = !!target.tunnelUrl && url === target.tunnelUrl;

  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <View style={styles.bar}>
        <Pressable onPress={onClose} style={styles.barBtn}><Text style={styles.barBtnText}>←</Text></Pressable>
        <View style={{ flex: 1 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Text style={styles.name} numberOfLines={1}>{target.name}</Text>
            <Text style={[styles.mode, { color: isTunnel ? colors.blue : colors.green }]}>{isTunnel ? 'TUNNEL' : 'LAN'}</Text>
          </View>
          <Text style={styles.url} numberOfLines={1}>{url}</Text>
        </View>
        <Pressable onPress={() => webRef.current?.reload()} style={styles.barBtn}><Text style={styles.barBtnText}>↻</Text></Pressable>
        <Pressable onPress={() => Share.share({ message: url })} style={styles.barBtn}><Text style={styles.barBtnText}>↗</Text></Pressable>
        <Pressable onPress={() => Linking.openURL(url)} style={styles.barBtn}><Text style={styles.barBtnText}>◳</Text></Pressable>
      </View>

      {error ? (
        <View style={styles.error}>
          <Text style={styles.errorTitle}>Can’t open preview</Text>
          <Text style={styles.errorBody}>{error}</Text>
          <Text style={styles.errorHint}>Check that your phone and computer are on the same Wi‑Fi, or use a tunnel link.</Text>
          <Pressable onPress={() => { setError(null); webRef.current?.reload(); }} style={styles.retry}><Text style={styles.retryText}>Try again</Text></Pressable>
        </View>
      ) : (
        <WebView
          ref={webRef}
          source={{ uri: url }}
          onLoadStart={() => { setLoading(true); setError(null); }}
          onLoadEnd={() => setLoading(false)}
          onError={(e: any) => { setLoading(false); setError(e?.nativeEvent?.description || 'Failed to load'); }}
          style={{ flex: 1, backgroundColor: colors.bgSunken }}
        />
      )}

      {loading && !error && (
        <View style={styles.loading}><ActivityIndicator color={colors.accent} /><Text style={styles.loadingText}>Loading preview…</Text></View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bgSidebar },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: spacing.sm, paddingVertical: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.border, backgroundColor: colors.bgSidebar },
  barBtn: { width: 38, height: 38, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bgElev, borderWidth: 1, borderColor: colors.border },
  barBtnText: { color: colors.text, fontSize: 18 },
  name: { color: colors.text, fontSize: 14, fontWeight: '700', flexShrink: 1 },
  mode: { fontSize: 9, fontWeight: '700', letterSpacing: 0.8 },
  url: { color: colors.textFaint, fontSize: 11, marginTop: 2 },
  loading: { position: 'absolute', bottom: 28, alignSelf: 'center', flexDirection: 'row', gap: 8, alignItems: 'center', backgroundColor: colors.bgElev, borderColor: colors.border, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 999 },
  loadingText: { color: colors.textDim, fontSize: 13 },
  error: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl, gap: spacing.md },
  errorTitle: { color: colors.text, fontSize: 22, fontWeight: '700' },
  errorBody: { color: colors.red, textAlign: 'center' },
  errorHint: { color: colors.textDim, textAlign: 'center', lineHeight: 20 },
  retry: { backgroundColor: colors.accent, paddingHorizontal: 18, paddingVertical: 12, borderRadius: 10, marginTop: spacing.sm },
  retryText: { color: '#1f1e1d', fontWeight: '700' },
});
