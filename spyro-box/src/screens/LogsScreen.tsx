import React, { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Btn, Card, Muted } from '../components/ui';
import { colors, spacing, type } from '../theme/tokens';
import { clearLogs, getLogs, subscribeLogs } from '../lib/logs';

export function LogsScreen() {
  const [items, setItems] = useState(getLogs());
  useEffect(() => {
    const unsub = subscribeLogs(() => setItems(getLogs()));
    return () => { unsub(); };
  }, []);
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScrollView contentContainerStyle={styles.wrap}>
        <Text style={styles.eyebrow}>SPYRO BOX</Text>
        <Text style={type.h2}>Logs</Text>
        <Muted>Connection and preview events.</Muted>
        <View style={{ marginTop: spacing.md }}><Btn label="Clear logs" tone="ghost" onPress={clearLogs} /></View>
        <View style={{ gap: spacing.sm, marginTop: spacing.md }}>
          {items.length === 0 ? <Card><Muted>No logs yet.</Muted></Card> : items.map((i) => (
            <Card key={i.id} style={{ gap: 4 }}>
              <Text style={{ color: i.level === 'error' ? colors.red : i.level === 'warn' ? colors.yellow : colors.green, fontSize: 11, fontWeight: '700' }}>{i.level.toUpperCase()}</Text>
              <Text style={{ color: colors.text, fontSize: 13 }}>{i.text}</Text>
              <Text style={{ color: colors.textFaint, fontSize: 11 }}>{new Date(i.ts).toLocaleTimeString()}</Text>
            </Card>
          ))}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
const styles = StyleSheet.create({
  wrap: { padding: spacing.lg, paddingBottom: spacing.xxl },
  eyebrow: { color: colors.accent, fontSize: 12, fontWeight: '700', letterSpacing: 2, marginBottom: 6 },
});
