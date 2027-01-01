import { requireOptionalNativeModule } from 'expo-modules-core';

export type ExportedVideo = { uri: string; width: number; height: number };

export function videoExportModule() {
  return requireOptionalNativeModule<{
    convert(uri: string): Promise<ExportedVideo>;
  }>('PentacleVideoExport');
}
