import React, { useEffect, useRef } from "react";
import {
  AccessibilityInfo,
  Animated,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { RunnerTheme } from "../theme/runner-design-system.ts";

interface RunnerRevealProps {
  readonly children: React.ReactNode;
  readonly delayMs?: number;
  readonly style?: StyleProp<ViewStyle>;
}

/** A restrained, reduced-motion-aware entrance for newly rendered operational content. */
export function RunnerReveal({
  children,
  delayMs = 0,
  style,
}: RunnerRevealProps) {
  const opacity = useRef(new Animated.Value(0)).current;
  const offsetY = useRef(new Animated.Value(10)).current;

  useEffect(() => {
    let mounted = true;
    let animation: Animated.CompositeAnimation | null = null;

    const reveal = (reduceMotion: boolean) => {
      if (!mounted) return;
      if (reduceMotion) {
        opacity.setValue(1);
        offsetY.setValue(0);
        return;
      }

      animation = Animated.parallel([
        Animated.timing(opacity, {
          toValue: 1,
          duration: RunnerTheme.motion.entranceMs,
          delay: Math.min(Math.max(delayMs, 0), 320),
          useNativeDriver: true,
        }),
        Animated.timing(offsetY, {
          toValue: 0,
          duration: RunnerTheme.motion.entranceMs,
          delay: Math.min(Math.max(delayMs, 0), 320),
          useNativeDriver: true,
        }),
      ]);
      animation.start();
    };

    void AccessibilityInfo.isReduceMotionEnabled()
      .then(reveal)
      .catch(() => reveal(false));

    const subscription = AccessibilityInfo.addEventListener(
      "reduceMotionChanged",
      reduceMotion => {
        if (!mounted || !reduceMotion) return;
        animation?.stop();
        opacity.setValue(1);
        offsetY.setValue(0);
      },
    );

    return () => {
      mounted = false;
      animation?.stop();
      subscription.remove();
    };
  }, [delayMs, offsetY, opacity]);

  return (
    <Animated.View
      style={[
        style,
        {
          opacity,
          transform: [{ translateY: offsetY }],
        },
      ]}
    >
      {children}
    </Animated.View>
  );
}
