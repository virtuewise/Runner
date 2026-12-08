import React, { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Animated, StyleSheet, View } from "react-native";
import { RunnerTheme } from "../theme/runner-design-system.ts";

export interface RunnerLiveSignalProps {
  readonly active: boolean;
  readonly size?: number;
}

/** A subtle live-state indicator; it never implies connectivity unless active is true. */
export function RunnerLiveSignal({ active, size = 7 }: RunnerLiveSignalProps) {
  const opacity = useRef(new Animated.Value(1)).current;
  const [reduceMotion, setReduceMotion] = useState(false);

  useEffect(() => {
    let mounted = true;
    void AccessibilityInfo.isReduceMotionEnabled().then(value => {
      if (mounted) setReduceMotion(value);
    }).catch(() => undefined);
    const subscription = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduceMotion);
    return () => {
      mounted = false;
      subscription.remove();
      opacity.stopAnimation();
    };
  }, [opacity]);

  useEffect(() => {
    opacity.stopAnimation();
    opacity.setValue(1);
    if (!active || reduceMotion) return;
    const pulse = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 0.42, duration: 900, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 1, duration: 900, useNativeDriver: true }),
      ]),
    );
    pulse.start();
    return () => pulse.stop();
  }, [active, opacity, reduceMotion]);

  const color = active ? RunnerTheme.color.live : RunnerTheme.color.textMuted;
  return (
    <View style={[styles.halo, { width: size + 10, height: size + 10, borderRadius: (size + 10) / 2, borderColor: active ? RunnerTheme.color.liveSoft : "transparent" }]}>
      <Animated.View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color, opacity }} />
    </View>
  );
}

const styles = StyleSheet.create({
  halo: { alignItems: "center", justifyContent: "center", borderWidth: 1 },
});
