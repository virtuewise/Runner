import React from "react";
import { Pressable, SafeAreaView, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";

export default function NewMissionWebFallback() {
  const router = useRouter();
  return (
    <SafeAreaView style={s.safe}>
      <View style={s.page}>
        <Text style={s.brand}>RUNNER.</Text>
        <Text style={s.title}>MISSION REQUESTS</Text>
        <Text style={s.body}>Mission creation uses the native MapLibre coordinate picker and is available in the installed Android and iOS app.</Text>
        <Pressable onPress={() => router.back()} style={s.button}><Text style={s.buttonText}>BACK TO OPERATIONS</Text></Pressable>
      </View>
    </SafeAreaView>
  );
}
const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#080B10" },
  page: { flex: 1, padding: 24, justifyContent: "center", gap: 16 },
  brand: { color: "#FF7138", fontWeight: "900", letterSpacing: 2 },
  title: { color: "#F3F6F9", fontSize: 24, fontWeight: "900" },
  body: { color: "#98A7B5", fontSize: 14, lineHeight: 22 },
  button: { alignSelf: "flex-start", borderWidth: 1, borderColor: "#FF7138", padding: 14 },
  buttonText: { color: "#FF7138", fontWeight: "900", fontSize: 10 },
});
