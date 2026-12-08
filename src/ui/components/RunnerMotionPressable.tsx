import React, { useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  Animated,
  Pressable,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { RunnerTheme } from "../theme/runner-design-system.ts";

export interface RunnerMotionPressableProps extends Omit<PressableProps, "style"> {
  readonly style?: StyleProp<ViewStyle>;
}

/** Tactile press feedback that automatically respects the OS reduced-motion setting. */
export function RunnerMotionPressable({
  children,
  disabled = false,
  onPressIn,
  onPressOut,
  style,
  ...props
}: RunnerMotionPressableProps) {
  const scale = useRef(new Animated.Value(1)).current;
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
      scale.stopAnimation();
    };
  }, [scale]);

  const animateTo = (value: number, duration: number) => {
    scale.stopAnimation();
    Animated.timing(scale, {
      toValue: value,
      duration: reduceMotion ? 0 : duration,
      useNativeDriver: true,
    }).start();
  };

  return (
    <Animated.View style={{ transform: [{ scale }] }}>
      <Pressable
        {...props}
        style={style}
        disabled={disabled}
        onPressIn={event => {
          if (!disabled) animateTo(RunnerTheme.motion.pressScale, RunnerTheme.motion.pressInMs);
          onPressIn?.(event);
        }}
        onPressOut={event => {
          animateTo(1, RunnerTheme.motion.pressOutMs);
          onPressOut?.(event);
        }}
      >
        {children}
      </Pressable>
    </Animated.View>
  );
}
