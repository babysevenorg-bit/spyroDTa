import React, { useState } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, View, Pressable } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors } from '../theme/tokens';

type Msg = { id: string; role: 'user'|'assistant'; text: string };
const seed = (connected: boolean, serverBase: string): Msg[] => [
  { id: '1', role: 'assistant', text: connected
    ? `Connected to your Spyro desktop (${serverBase}). You can use this screen as your mobile Spyro command center. Full live chat sync with your PC session is the next wiring step.`
    : "Hi — I'm Spyro. Scan the QR code from Spyro PC Settings → Connect phone to pair this device." },
];

export function ChatScreen({ serverBase, serverOk, onRefresh }: { serverBase: string; serverOk?: boolean | null; onRefresh: () => void }) {
  const connected = !!serverBase && serverOk === true;
  const [messages, setMessages] = useState<Msg[]>(seed(connected, serverBase));
  const [input, setInput] = useState('');

  const send = () => {
    const t = input.trim(); if (!t) return;
    const reply = connected
      ? `I’m paired to ${serverBase}. I can help plan this: "${t}".\n\nNext step: wire this chat to your PC Spyro session API so messages run on your desktop agent.`
      : 'Not connected yet. Go to Settings or Home and scan the PC QR code to pair.';
    setMessages((m) => [...m, { id: String(Date.now()), role: 'user', text: t }, { id: String(Date.now()+1), role: 'assistant', text: reply }]);
    setInput('');
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }}>
      <View style={styles.header}>
        <View>
          <Text style={styles.title}>Spyro</Text>
          <Text style={styles.sub}>{connected ? 'Connected to desktop' : serverBase ? 'Desktop saved (tap Refresh)' : 'Not connected'}</Text>
        </View>
        <Pressable style={styles.pill} onPress={onRefresh}>
          <View style={[styles.dot, { backgroundColor: serverOk ? colors.green : serverOk === false ? colors.red : colors.yellow }]} />
          <Text style={styles.pillText}>{serverOk ? 'Ready' : serverOk === false ? 'Offline' : 'Check'}</Text>
        </Pressable>
      </View>
      <ScrollView contentContainerStyle={styles.chat}>
        <View style={styles.notice}>
          <Text style={styles.noticeTitle}>Mobile control (v1)</Text>
          <Text style={styles.noticeText}>This app pairs your phone to your PC Spyro. Preview works now; live agent chat/actions sync is the next upgrade.</Text>
        </View>
        {messages.map((m) => (
          <View key={m.id} style={[styles.bubble, m.role === 'user' ? styles.user : styles.assistant]}>
            <Text style={[styles.bubbleText, m.role === 'user' && { color: '#1f1e1d' }]}>{m.text}</Text>
          </View>
        ))}
      </ScrollView>
      <View style={styles.composer}>
        <TextInput value={input} onChangeText={setInput} placeholder="Ask Spyro to build something..." placeholderTextColor={colors.textFaint} style={styles.input} multiline />
        <Pressable onPress={send} style={styles.send}><Text style={styles.sendText}>↑</Text></Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  header: { paddingHorizontal: 18, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: colors.border, backgroundColor: colors.bgSidebar, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { color: colors.text, fontSize: 22, fontWeight: '700' },
  sub: { color: colors.textDim, fontSize: 12, marginTop: 2 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: colors.bgElev, borderWidth: 1, borderColor: colors.border, paddingHorizontal: 10, paddingVertical: 7, borderRadius: 999 },
  dot: { width: 7, height: 7, borderRadius: 99 },
  pillText: { color: colors.textDim, fontSize: 12, fontWeight: '600' },
  chat: { padding: 16, gap: 10, paddingBottom: 20 },
  notice: { backgroundColor: colors.accentSoft, borderWidth: 1, borderColor: '#5a3a30', borderRadius: 14, padding: 12, marginBottom: 4 },
  noticeTitle: { color: colors.accent, fontWeight: '700', fontSize: 12, marginBottom: 4 },
  noticeText: { color: colors.textDim, fontSize: 12, lineHeight: 18 },
  bubble: { maxWidth: '88%', paddingHorizontal: 14, paddingVertical: 12, borderRadius: 16 },
  user: { alignSelf: 'flex-end', backgroundColor: colors.accent },
  assistant: { alignSelf: 'flex-start', backgroundColor: colors.bgElev, borderWidth: 1, borderColor: colors.border },
  bubbleText: { color: colors.text, fontSize: 14, lineHeight: 20 },
  composer: { flexDirection: 'row', gap: 10, padding: 12, borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.bgSidebar, alignItems: 'flex-end' },
  input: { flex: 1, minHeight: 44, maxHeight: 120, backgroundColor: colors.bgInput, color: colors.text, borderColor: colors.border, borderWidth: 1, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 10, fontSize: 14 },
  send: { width: 44, height: 44, borderRadius: 12, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  sendText: { color: '#1f1e1d', fontSize: 20, fontWeight: '700' },
});
