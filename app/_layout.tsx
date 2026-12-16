import React, { useEffect, useRef } from "react";
import { AppState, Platform } from "react-native";
import * as Network from "expo-network";
import { Stack } from "expo-router";
import { runnerSupabaseAuth } from "../src/mobile/supabase-auth.ts";
import { connectRunnerIdentity } from "../src/mobile/runner-auth-runtime.ts";
import { StatusBar } from "expo-status-bar";
import { RunnerLanguageProvider } from "../src/i18n/runner-language.tsx";
import {
  pauseRunnerLocationRuntimeForAppBackground,
  resumeRunnerLocationRuntime,
  notifyRunnerConnectivityRestored,
} from "../src/api/operations-runtime.ts";
import {
  isRunnerNetworkAvailable,
  isRunnerNetworkRecovery,
} from "../src/mobile/runner-network-state.ts";
import { configureRunnerForegroundNotifications } from "../src/mobile/runner-push-registration.ts";
import { useRunnerPushNavigation } from "../src/mobile/runner-push-navigation.ts";

if (Platform.OS === "android" || Platform.OS === "ios") {
  configureRunnerForegroundNotifications();
}

export default function RootLayout() {
  const networkAvailable = useRef<boolean | null>(null);
  useRunnerPushNavigation();

  useEffect(() => {
    void runnerSupabaseAuth.restore().then(session => {
      if (session) return connectRunnerIdentity(session);
    }).catch(() => undefined);

    const networkSubscription = Network.addNetworkStateListener(state => {
      const nextAvailable = isRunnerNetworkAvailable(state);
      const restored = isRunnerNetworkRecovery(networkAvailable.current, nextAvailable);
      networkAvailable.current = nextAvailable;
      if (restored) {
        void notifyRunnerConnectivityRestored().catch(() => undefined);
      }
    });

    void Network.getNetworkStateAsync().then(state => {
      const nextAvailable = isRunnerNetworkAvailable(state);
      const restored = isRunnerNetworkRecovery(networkAvailable.current, nextAvailable);
      networkAvailable.current = nextAvailable;
      if (restored) {
        void notifyRunnerConnectivityRestored().catch(() => undefined);
      }
    }).catch(() => undefined);

    const appSubscription = AppState.addEventListener("change", state => {
      if (state === "active") {
        void resumeRunnerLocationRuntime().catch(() => undefined);
      } else {
        void pauseRunnerLocationRuntimeForAppBackground().catch(() => undefined);
      }
    });
    if (AppState.currentState === "active") {
      void resumeRunnerLocationRuntime().catch(() => undefined);
    }
    return () => {
      networkSubscription.remove();
      appSubscription.remove();
    };
  }, []);

  return (
    <RunnerLanguageProvider>
      <StatusBar style="dark" />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: "#FEFAE0" }, animation: "fade" }} />
    </RunnerLanguageProvider>
  );
}
