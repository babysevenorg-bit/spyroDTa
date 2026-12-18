import React, { useEffect, useRef } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import { colors } from '../theme/tokens';

export function LoadingBar({ active }: { active: boolean }) {
  const anim = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!active) { anim.setValue(0); return; }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(anim, { toValue: 1, duration: 900, useNativeDriver: false }),
        Animated.timing(anim, { toValue: 0, duration: 0, useNativeDriver: false }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [active]);
  const width = anim.interpolate({ inputRange: [0, 1], outputRange: ['10%', '100%'] });
  if (!active) return <View style={styles.track} />;
  return <View style={styles.track}><Animated.View style={[styles.bar, { width }]} /></View>;
}

const styles = StyleSheet.create({
  track: { height: 3, backgroundColor: 'transparent', width: '100%' },
  bar: { height: 3, backgroundColor: colors.accent, borderRadius: 99 },
});
