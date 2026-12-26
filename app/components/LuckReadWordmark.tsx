import React from 'react';
import { Text } from 'react-native';
import { useColorScheme } from 'nativewind';

/** Shared native-app rendering of the LuckRead lowercase wordmark. */
export default function LuckReadWordmark({ fontSize = 22, marginBottom = 0 }: { fontSize?: number; marginBottom?: number }) {
  const { colorScheme } = useColorScheme();
  const color = colorScheme === 'dark' ? '#f9fafb' : '#0f1419';
  return (
    <Text accessibilityRole="header" accessibilityLabel="luckread." style={{ color, fontSize, fontWeight: '800', letterSpacing: -fontSize * 0.055, lineHeight: fontSize * 1.2, marginBottom }}>
      <Text>luckread</Text><Text style={{ color: '#3b82f6' }}>.</Text>
    </Text>
  );
}
