export type HostTheme = {
  label: string;
  color: string;
  accent?: string;
  surface?: string;
  border?: string;
  header?: string;
  // Which arcane sigil skin this host wears in the app (chat rows, roster strip,
  // session header, settings tabs, summon grid). Resolved by getHostMachineName in
  // src/config/local.ts. When omitted the app falls back positionally over hostOrder,
  // which only preserves legacy positions — set sigil explicitly for the intended skin.
  sigil?: 'djinni' | 'sun' | 'mage' | 'flower' | 'ibis';
};

export type PentacleConfig = {
  apple: {
    bundleId: string;
    androidPackage: string;
    expoOwner: string;
    easProjectId: string;
    // Must match the app's signed aps-environment entitlement.
    pushEnvironment?: 'development' | 'production';
  };
  backend: {
    wsUrl: string;
  };
  dashboardHub?: {
    url: string;
  };
  // Optional catalog spec. Expo extra is build/profile configuration.
  dashboardCatalogSpecId?: string;
  hosts: Record<string, HostTheme>;
  hostOrder?: string[];
  // Optional local opt-in. Omit or leave assistantRole empty in public builds.
  // assistantStreamId must equal the daemon's PENTACLE_ASSISTANT_COMPOSITE_STREAM_ID;
  // it defaults to 'home:assistant'.
  features?: {
    assistantRole?: string;
    assistantStreamId?: string;
  };
  // Optional New chat account choice. Omit both keys and the sheet follows each host's saved
  // default account, as web does. preferredAccount is the alias (for example 'primary') that the
  // sheet preselects when it is offered for the machine and provider. accountLabels maps
  // provider -> alias -> display name; anything after an '@' is cut, and the bare alias shows
  // when no label is set. Keep real names and addresses in the gitignored local config only.
  spawn?: {
    preferredAccount?: string;
    accountLabels?: Record<string, Record<string, string>>;
  };
};

const config: PentacleConfig = {
  apple: {
    bundleId: 'com.example.pentacle',
    androidPackage: 'com.example.pentacle',
    expoOwner: 'your-expo-username',
    easProjectId: '<your-eas-project-id>',
  },
  backend: {
    wsUrl: 'ws://192.0.2.1:7791',
  },
  dashboardHub: {
    url: 'ws://192.0.2.1:7781',
  },
  // Opt in only in your gitignored local config; public default stays empty.
  // dashboardCatalogSpecId: 'example__dashboard_catalog',
  hosts: {
    laptop: {
      label: 'Laptop',
      color: '#4da3ff',
      sigil: 'mage',
      accent: '#4da3ff',
      surface: '#0c1827',
      border: '#2f6ca5',
      header: '#102a4a',
    },
  },
  hostOrder: ['laptop'],
  // spawn: { preferredAccount: 'primary', accountLabels: { claude: { primary: 'Primary' } } },
};

export default config;
