import React from "react";
import { Pressable, SafeAreaView, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";

export default function MissionMapWebFallback() {
  const router = useRouter();
  return (
    <SafeAreaView style={s.safe}>
      <View style={s.page}>
        <Text style={s.brand}>RUNNER.</Text>
        <Text style={s.title}>NATIVE MAP VIEW</Text>
        <Text style={s.body}>Interactive MapLibre maps are available in the installed Android and iOS builds. The web preview does not load native map modules.</Text>
        <Pressable accessibilityRole="button" onPress={() => router.back()} style={s.button}><Text style={s.buttonText}>BACK TO MISSION</Text></Pressable>
      </View>
    </SafeAreaView>
  );
}
const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#FEFAE0" },
  page: { flex: 1, padding: 24, justifyContent: "center", gap: 16 },
  brand: { color: "#606C38", fontWeight: "900", letterSpacing: 2 },
  title: { color: "#283618", fontSize: 24, fontWeight: "900" },
  body: { color: "#606C38", fontSize: 14, lineHeight: 22 },
  button: { alignSelf: "flex-start", borderWidth: 1, borderColor: "#606C38", padding: 14 },
  buttonText: { color: "#606C38", fontWeight: "900", fontSize: 10 },
});
