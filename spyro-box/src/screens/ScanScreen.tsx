import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Btn, Muted } from '../components/ui';
import { colors, spacing, type } from '../theme/tokens';

type Props = { onScanned: (value: string) => void; onClose: () => void };

export function ScanScreen({ onScanned, onClose }: Props) {
  const [permission, requestPermission] = useCameraPermissions();
  const [scanned, setScanned] = useState(false);

  if (!permission) return <SafeAreaView style={styles.center}><Muted>Requesting camera permission…</Muted></SafeAreaView>;
  if (!permission.granted) {
    return (
      <SafeAreaView style={styles.center}>
        <Text style={[type.h2, { textAlign: 'center' }]}>Camera access</Text>
        <Muted style={{ textAlign: 'center', marginVertical: spacing.md }}>Spyro needs camera access to scan QR codes.</Muted>
        <Btn label="Allow camera" onPress={requestPermission} />
        <View style={{ height: spacing.sm }} />
        <Btn label="Back" tone="ghost" onPress={onClose} />
      </SafeAreaView>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.bgSunken }}>
      <CameraView
        style={StyleSheet.absoluteFill}
        barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
        onBarcodeScanned={scanned ? undefined : ({ data }) => {
          setScanned(true);
          onScanned(data);
        }}
      />
      <SafeAreaView style={styles.overlay}>
        <View style={styles.top}>
          <Text style={styles.title}>Scan Spyro QR</Text>
          <Muted>Point at the QR code shown in Spyro PC Settings.</Muted>
        </View>
        <View style={styles.frame} />
        <View style={styles.bottom}>
          <Btn label="Cancel" tone="ghost" onPress={onClose} />
        </View>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center', padding: spacing.xl, gap: spacing.sm },
  overlay: { flex: 1, justifyContent: 'space-between', padding: spacing.lg },
  top: { gap: spacing.xs, paddingTop: spacing.md },
  title: { color: colors.white, fontSize: 24, fontWeight: '700' },
  frame: { alignSelf: 'center', width: 260, height: 260, borderRadius: 24, borderWidth: 2, borderColor: colors.accent, backgroundColor: 'transparent' },
  bottom: { paddingBottom: spacing.lg },
});
