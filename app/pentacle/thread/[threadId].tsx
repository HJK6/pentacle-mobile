import React from 'react';
import { useLocalSearchParams } from 'expo-router';
import ThreadsScreen from '../../(tabs)/threads';

/** The route keeps the original opaque thread ID; it never follows a merge target. */
export default function ThreadRoute() {
  const params = useLocalSearchParams<{ threadId?: string }>();
  return <ThreadsScreen initialThreadId={typeof params.threadId === 'string' ? params.threadId : undefined} />;
}
