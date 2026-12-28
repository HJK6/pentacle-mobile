import { requireOptionalNativeModule } from 'expo-modules-core';

export type ConsentSigner = {
  createKey(): Promise<{ keyTag: string; spki: string }>;
  signConsent(keyTag: string, challengeBytesBase64: string): Promise<string>;
};

export type SecretRevealSigner = {
  publicKey(keyTag: string): Promise<string>;
  signSecretReveal(keyTag: string, keyFingerprint: string, challengeBytesBase64: string, expiresAt: number): Promise<string>;
  armSecretViewGuard(): string | null;
  isSecretViewGuardVisible(guardId: string): boolean;
  releaseSecretViewGuard(guardId: string): void;
};

export function nativeConsentSigner(): ConsentSigner {
  const module = requireOptionalNativeModule<ConsentSigner>('PentacleConsent');
  if (!module) throw new Error('Face ID approvals require the signed iPhone app.');
  return module;
}

export function nativeSecretRevealSigner(): SecretRevealSigner | null {
  const module = requireOptionalNativeModule<SecretRevealSigner>('PentacleConsent');
  return typeof module?.publicKey === 'function' && typeof module?.signSecretReveal === 'function' &&
    typeof module?.armSecretViewGuard === 'function' && typeof module?.isSecretViewGuardVisible === 'function' &&
    typeof module?.releaseSecretViewGuard === 'function' ? module : null;
}
