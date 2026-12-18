import { requireOptionalNativeModule } from 'expo-modules-core';

export type AlarmMode = 'nap' | 'once' | 'daily';
export type AlarmList = { status: 'new' | 'denied' | 'unsupported' }
  | { status: 'ready'; alarms: { id: string; label: string }[] };

export function alarmModule() {
  return requireOptionalNativeModule<{
    list(): Promise<AlarmList>;
    setAlarm(mode: AlarmMode, value: number): Promise<string | null>;
    cancel(id: string): Promise<void>;
  }>('PentacleAlarms');
}
