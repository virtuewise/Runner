import { useEffect } from "react";
import { AppState } from "react-native";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import {
  pauseRunnerLocationRuntimeForAppBackground,
  resumeRunnerLocationRuntime,
} from "../src/api/operations-runtime.ts";

export default function RootLayout() {
  useEffect(() => {
    const subscription = AppState.addEventListener("change", state => {
      if (state === "active") {
        void resumeRunnerLocationRuntime().catch(() => undefined);
      } else {
        void pauseRunnerLocationRuntimeForAppBackground().catch(() => undefined);
      }
    });
    if (AppState.currentState === "active") {
      void resumeRunnerLocationRuntime().catch(() => undefined);
    }
    return () => subscription.remove();
  }, []);

  return (
    <>
      <StatusBar style="light" />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: "#090B0E" }, animation: "fade" }} />
    </>
  );
}
