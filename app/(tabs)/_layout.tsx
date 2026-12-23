import React from 'react';
import { Text } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { Tabs } from 'expo-router';
import { PlatformPressable } from '@react-navigation/elements';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Fonts, Tokens } from '@/constants/Colors';
import { themedStyles } from '@/constants/themes';
import { AssistantIcon } from '../../src/components/assistant/assistantIdentity';
import { spokenAssistantName, useAssistantIdentity } from '../../src/services/assistantIdentity';
import { logTabPressed } from '../../src/services/mobileTabsTelemetry';

function AtlasIcon({ color }: { color: string }) {
  return <Svg testID="atlas-tab-stars" width={22} height={22} viewBox="0 0 24 24"
    fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    <Path d="M4 16l5-9 6 6 5-9M15 13l4 7" />
    <Circle cx={4} cy={16} r={1.5} fill={color} /><Circle cx={9} cy={7} r={1.5} fill={color} />
    <Circle cx={15} cy={13} r={1.5} fill={color} /><Circle cx={20} cy={4} r={1} fill={color} />
    <Circle cx={19} cy={20} r={1} fill={color} />
  </Svg>;
}

function YarnIcon({ color }: { color: string }) {
  return <Svg testID="threads-tab-yarn" width={22} height={22} viewBox="0 0 24 24"
    fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    <Circle cx={10.5} cy={10.5} r={8.1} />
    <Path d="M3.5 6.5Q12 7 14.6 17.4M6.5 3.6Q15.4 5.5 17.7 14M9.6 8.9Q5 10.2 3.7 14.6M12.1 12Q8.7 12.8 7.1 17.5M10.5 18.6c2.6 0 3.7 3 6.6 3 2.7 0 3.6-3.1 5-3.1" />
  </Svg>;
}

function GridIcon({ color }: { color: string }) {
  return <Svg testID="assistant-tab-grid" width={20} height={20} viewBox="0 0 24 24"
    fill="none" stroke={color} strokeWidth={2}>
    <Rect x={4} y={4} width={7} height={9} rx={1} /><Rect x={13} y={4} width={7} height={5} rx={1} />
    <Rect x={13} y={11} width={7} height={9} rx={1} /><Rect x={4} y={15} width={7} height={5} rx={1} />
  </Svg>;
}

export default function TabLayout() {
  const insets = useSafeAreaInsets();
  const identity = useAssistantIdentity();
  const bottom = Math.max(insets.bottom, 22);
  return <Tabs initialRouteName="assistant" screenOptions={{
    headerShown: false,
    tabBarHideOnKeyboard: true,
    tabBarActiveTintColor: Tokens.palette.green,
    tabBarInactiveTintColor: Tokens.palette.muted,
    tabBarLabelStyle: styles.label,
    tabBarStyle: [styles.bar, { height: 47 + bottom, paddingBottom: bottom, paddingLeft: insets.left, paddingRight: insets.right }],
    tabBarLabelPosition: 'below-icon',
    tabBarIconStyle: styles.icon,
    tabBarButton: (props) => <PlatformPressable {...props} style={[props.style, styles.button]} />,
  }}>
    <Tabs.Screen name="assistant" listeners={{ tabPress: () => logTabPressed('assistant') }} options={{
      title: identity.name, tabBarLabel: identity.name.toUpperCase(), tabBarAccessibilityLabel: identity.name ? undefined : `${spokenAssistantName('')} tab`, tabBarButtonTestID: 'assistant-tab-button',
      tabBarIcon: ({ color }) => <AssistantIcon identity={identity} size={22} color={color} />,
    }} />
    <Tabs.Screen name="threads" options={{
      title: 'Threads', tabBarLabel: 'THREADS', tabBarButtonTestID: 'threads-tab-button',
      tabBarIcon: ({ color }) => <YarnIcon color={color} />,
    }} />
    <Tabs.Screen name="atlas" listeners={{ tabPress: () => logTabPressed('atlas') }} options={{
      title: 'Atlas', tabBarLabel: 'ATLAS', tabBarButtonTestID: 'atlas-tab-button',
      tabBarIcon: ({ color }) => <AtlasIcon color={color} />,
    }} />
    <Tabs.Screen name="dashboards" listeners={{ tabPress: () => logTabPressed('dashboards') }} options={{
      title: 'Dashboards', tabBarLabel: 'DASHBOARDS', tabBarButtonTestID: 'dashboards-tab-button',
      tabBarIcon: ({ color }) => <GridIcon color={color} />,
    }} />
    <Tabs.Screen name="settings" listeners={{ tabPress: () => logTabPressed('settings') }} options={{
      title: 'Settings', tabBarLabel: 'SETTINGS', tabBarButtonTestID: 'settings-tab-button',
      tabBarIcon: ({ color }) => <Text style={[styles.settings, { color }]}>⊹</Text>,
    }} />
    <Tabs.Screen name="personal" options={{ href: null }} />
    <Tabs.Screen name="chats" options={{ href: null }} />
    <Tabs.Screen name="unified" options={{ href: null }} />
    <Tabs.Screen name="updates" options={{ href: null }} />
  </Tabs>;
}

const styles = themedStyles(() => ({
  bar: {
    height: 69, paddingTop: 9, paddingBottom: 22, paddingHorizontal: 0,
    backgroundColor: Tokens.palette.ink, borderTopColor: Tokens.palette.line,
    borderTopWidth: 1, elevation: 0, shadowOpacity: 0,
  },
  label: { fontFamily: Fonts.jetBrainsMono.medium, fontSize: 9, lineHeight: 11, letterSpacing: 0.5 },
  button: { padding: 0, gap: 3 },
  icon: { width: 22, height: 22 },
  settings: { fontSize: 18, lineHeight: 20 },
}));
