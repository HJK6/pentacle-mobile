# Mobile themes

The app ships three themes, chosen under Settings → Appearance: Cosmic (the
original cosmic, arcane look), Dark and Light. Each configured host adapter has
a sigil and an accent colour in every theme. This document covers styling only;
it does not define transport, host discovery, or application data.

## Themes

A theme is one `ThemeDefinition` (`constants/themes/types.ts`): `name`,
`label`, `scheme` (`dark` or `light`, for system chrome), `palette`, `status`,
`severity`, `machines` (host accent per sigil skin), `legacy` (the old `Colors`
keys), `ornamentOpacity`, `starfield`, and the shared `fonts`, `type` and
`spacing`. The definitions are `constants/themes/{cosmic,dark,light}.ts`; the
registry in `constants/themes/index.ts` lists them in display order.

To add a theme, write a definition and add it to the registry. The Settings
chips, every stylesheet and every colour pick it up; no screen file changes.
`tests/themes/themeContrast.test.ts` then checks it against the contrast floor.

`Tokens`, `Colors`, `MACHINES`, `STATUS` and `SEV` in `constants/Colors.ts` read
the active theme whenever a property is accessed, so a kept reference stays
current. The active theme is Cosmic at load and changes only through the
`theme` user preference, which is applied while preferences hydrate, before the
first screen renders. A switch re-mounts the rendered tree inside
`ThemeBoundary` (`src/components/ThemeBoundary.tsx`), which restores the
navigation state afterwards, sets the status bar style and calls
`Appearance.setColorScheme` so alerts, keyboards and native switches follow the
scheme. Stream, voice and drafts are module singletons and are unaffected.

Rules for screen code:

- Module-level styles use `themedStyles(() => ({ ... }))` from
  `constants/themes`, not `StyleSheet.create`; the stylesheet is built once per
  theme.
- Other module-level values that read a colour use `themedValue`, a getter or a
  read at render time.
- Every colour is a named palette token. `tests/themes/colorLiteralBan.test.ts`
  fails on colour literals in `app/` and `src/`, except `transparent`,
  `ReportViewerModal.tsx` and the image viewer's black backdrop and white
  controls (`MEDIA_BACKDROP`, `MEDIA_CONTROL`), which are media chrome.
- Tokens that call sites append an alpha byte to (`${Tokens.palette.green}14`),
  host accents, status and severity colours, and every colour that reaches
  message text runs are six-digit hex in every theme; the native message text
  module parses only six- or eight-digit hex.
- No state is told apart by hue alone: working, idle, queued, sending, sent,
  failed and blocked keep distinct glyphs in every theme
  (`tests/themes/stateGlyphs.test.tsx`).

Rings, sigils and provider brackets stay in every theme in the host accent, with
stroke opacity multiplied by `ornamentOpacity` (`ornamentStroke()`, which adds no prop in Cosmic). `Starfield` draws nothing when a
theme's `starfield` is false.

### Report viewer

`src/components/ReportViewerModal.tsx` is not themed. It copies the palette at
import, while the active theme is still Cosmic, so it keeps its Cosmic surfaces
in every theme, and its callers pass the Cosmic host accent
(`reportViewerAccent`) so accents stay legible on its dark ground. Inside it,
Dark and Light show no stars. The callers also wrap it in
`<PinnedTheme theme={cosmic}>`, so the header mic, which reads its colours
through `useHostTheme` and `themedFor`, draws in Cosmic; the recording overlay
and voice bar draw their own surface and follow the active theme. Theming it is a separate change that needs the full native qualification
of the protected report journey (`docs/PENTACLE_MOBILE_BUILD.md`).

### Token values

| Token | Cosmic | Dark | Light |
|---|---|---|---|
| ink | `#080b0a` | `#121416` | `#f5f6f3` |
| panel | `#0d1411` | `#1a1d20` | `#ffffff` |
| panelAlt | `#101712` | `#212529` | `#eceeea` |
| codePanel | `#04100a` | `#0d0f11` | `#eef0ec` |
| text | `#e6fff2` | `#eceff1` | `#16201b` |
| dim | `#9dc4b3` | `#bcc4c8` | `#35433c` |
| muted | `#7fa896` | `#949ea3` | `#56655d` |
| faint | `#557567` | `#687177` | `#65726b` |
| line | `rgba(120,255,160,0.16)` | `#2b3035` | `#d8ddd7` |
| lineStrong | `rgba(120,255,160,0.34)` | `#414950` | `#b4bdb6` |
| green | `#3dff66` | `#5fd38a` | `#0b6e33` |
| amber | `#ffb53d` | `#e8ab4e` | `#8a5200` |
| yellow | `#ffe93d` | `#e6d25a` | `#6e5a00` |
| red | `#ff2e3e` | `#f0616d` | `#b81c2a` |
| onAccent | `#080b0a` | `#0d0f11` | `#ffffff` |
| star | `#bdffe0` | `#121416` | `#f5f6f3` |
| backdrop | `rgba(3,7,5,0.8)` | `rgba(0,0,0,0.62)` | `rgba(22,32,27,0.38)` |
| composer | `#0c1410` | `#1a1d20` | `#ffffff` |
| scrim | `rgba(3,7,5,0.7)` | `rgba(0,0,0,0.55)` | `rgba(22,32,27,0.32)` |
| shade | `rgba(0,0,0,0.7)` | `rgba(0,0,0,0.62)` | `rgba(22,32,27,0.38)` |
| shadeDeep | `rgba(0,0,0,0.78)` | `rgba(0,0,0,0.78)` | `rgba(0,0,0,0.7)` |
| shadeSheet | `rgba(0,0,0,0.66)` | `rgba(0,0,0,0.6)` | `rgba(22,32,27,0.34)` |
| shadeModal | `#0009` | `rgba(0,0,0,0.6)` | `rgba(22,32,27,0.38)` |
| shadow | `#000000` | `#000000` | `#000000` |
| rowLine | `rgba(255,255,255,0.05)` | `#24282c` | `#e4e8e3` |
| divider | `rgba(255,255,255,0.08)` | `#2b3035` | `#d8ddd7` |
| chipBorder | `rgba(255,255,255,0.25)` | `#414950` | `#b4bdb6` |
| liftHair | `rgba(255,255,255,0.01)` | `rgba(255,255,255,0.01)` | `rgba(22,32,27,0.01)` |
| liftFaint | `rgba(255,255,255,0.015)` | `rgba(255,255,255,0.015)` | `rgba(22,32,27,0.015)` |
| liftRow | `rgba(255,255,255,0.018)` | `rgba(255,255,255,0.018)` | `rgba(22,32,27,0.018)` |
| liftCard | `rgba(255,255,255,0.025)` | `rgba(255,255,255,0.025)` | `rgba(22,32,27,0.025)` |
| liftPanel | `rgba(255,255,255,0.035)` | `rgba(255,255,255,0.035)` | `rgba(22,32,27,0.035)` |
| inkVeil | `rgba(8,11,10,0.48)` | `rgba(18,20,22,0.48)` | `rgba(245,246,243,0.48)` |
| inkGlass | `rgba(8,11,10,0.7)` | `rgba(18,20,22,0.7)` | `rgba(245,246,243,0.7)` |
| inkSolid | `rgba(8,11,10,0.94)` | `rgba(18,20,22,0.94)` | `rgba(245,246,243,0.94)` |
| panelGlass | `rgba(6,13,9,0.94)` | `rgba(26,29,32,0.94)` | `rgba(255,255,255,0.94)` |
| codeGlass | `rgba(4,16,10,0.58)` | `rgba(13,15,17,0.58)` | `rgba(238,240,236,0.7)` |
| greenHaze | `rgba(61,255,102,0.047)` | `rgba(95,211,138,0.047)` | `rgba(11,110,51,0.047)` |
| greenWash | `rgba(61,255,102,0.06)` | `rgba(95,211,138,0.06)` | `rgba(11,110,51,0.06)` |
| greenTint | `rgba(61,255,102,0.10)` | `rgba(95,211,138,0.10)` | `rgba(11,110,51,0.10)` |
| greenGlow | `rgba(61,255,102,0.12)` | `rgba(95,211,138,0.12)` | `rgba(11,110,51,0.12)` |
| greenBorder | `rgba(61,255,102,0.28)` | `rgba(95,211,138,0.28)` | `rgba(11,110,51,0.28)` |
| greenTrack | `rgba(61,255,102,0.35)` | `rgba(95,211,138,0.35)` | `rgba(11,110,51,0.35)` |
| greenDim | `rgba(61,255,102,0.62)` | `rgba(95,211,138,0.62)` | `rgba(11,110,51,0.62)` |
| amberTint | `rgba(255,181,61,0.10)` | `rgba(232,171,78,0.10)` | `rgba(138,82,0,0.10)` |
| amberWash | `rgba(255,181,61,0.12)` | `rgba(232,171,78,0.12)` | `rgba(138,82,0,0.12)` |
| redWash | `rgba(255,46,62,0.12)` | `rgba(240,97,109,0.12)` | `rgba(184,28,42,0.12)` |
| switchOff | `rgba(127,168,150,0.26)` | `#3a4046` | `#c9d0ca` |
| onYellow | `#1a1600` | `#1a1600` | `#ffffff` |
| onMedia | `#ffffff` | `#ffffff` | `#ffffff` |
| roadSpark | `#eafff0` | `#eceff1` | `#0b6e33` |
| laneNode | `#0a120e` | `#0d0f11` | `#ffffff` |
| voiceBarFill | `#07100c` | `#1a1d20` | `#ffffff` |
| recordingPillFill | `#0c1e11` | `#182320` | `#e2ebe4` |
| partner | `#6fb3ff` | `#62aaf5` | `#1a5fb8` |
| stageRunning | `#4da3ff` | `#62aaf5` | `#1a5fb8` |
| attachmentFill | `#1a1f2b` | `#212529` | `#eceeea` |
| attachmentText | `#f0f3fa` | `#eceff1` | `#16201b` |
| attachmentDim | `#b6bfce` | `#bcc4c8` | `#35433c` |
| attachmentLink | `#a8cfff` | `#62aaf5` | `#1a5fb8` |
| errorText | `#ff8b7c` | `#f08d80` | `#a8321f` |
| credentialBorder | `#28463a` | `#414950` | `#b4bdb6` |
| enrollText | `#eef8f2` | `#eceff1` | `#16201b` |
| enrollMuted | `#8fa9a0` | `#949ea3` | `#56655d` |
| sessionChipBorder | `#2f5a46` | `#414950` | `#b4bdb6` |
| sessionChipFill | `#0d1812` | `#212529` | `#eceeea` |
| activityFill | `#091511` | `#0d0f11` | `#eef0ec` |
| compactedBorder | `#6e5730` | `#7a5f33` | `#d9b98a` |
| onPrimary | `#fff` | `#0d0f11` | `#ffffff` |
| messageRunFallback | `#ffffff` | `#eceff1` | `#16201b` |
| status.unresponsive | `#ff8b7c` | `#f08d80` | `#a8321f` |
| status.working | `#3dff66` | `#5fd38a` | `#0b6e33` |
| status.sending | `#3dff66` | `#5fd38a` | `#0b6e33` |
| status.idle | `#ffb53d` | `#e8ab4e` | `#8a5200` |
| severity.info | `#3dff66` | `#5fd38a` | `#0b6e33` |
| severity.warning | `#ffb53d` | `#e8ab4e` | `#8a5200` |
| severity.critical | `#ff2e3e` | `#f0616d` | `#b81c2a` |
| machines.hosta | `#1fbf4a` | `#4fc878` | `#0b6e33` |
| machines.hostb | `#ff2e3e` | `#f0616d` | `#b81c2a` |
| machines.hostc | `#1f5bff` | `#6f9bff` | `#1a4fd0` |
| machines.hostd | `#a377a1` | `#b892b6` | `#7a4c78` |
| machines.hoste | `#ffd60a` | `#e6c53a` | `#7a6000` |
| machines.Unknown | `#90aaa0` | `#949ea3` | `#56655d` |
| ornamentOpacity | 1 | 0.62 | 0.85 |
| starfield | yes | no | no |

The splash screen, app icon and notification colour are build-time values and
do not change with the theme.

## BRANDING

Keep the shipped images and palette to start from our defaults. To customize
your own build, replace the existing assets and edit the existing source tokens;
there is no additional branding config input.

### Logo assets

| File under `assets/images/` | Shipped size | Reference / use |
| --- | --- | --- |
| `icon.png` | 1024 × 1024 PNG | `app.config.ts` → `icon`; also the notifications plugin icon |
| `splash-icon.png` | 1024 × 1024 PNG | `app.config.ts` → `splash.image` (`contain`) |
| `favicon.png` | 256 × 256 PNG | `app.config.ts` → `web.favicon` |
| `adaptive-icon.png` | 1024 × 1024 PNG | Present but not referenced by the current config |

Replace files in place and keep their dimensions/PNG format. Use an opaque
square app icon, with artwork clear at small sizes; a splash logo may use
transparency against `splash.backgroundColor` (currently `#0f0f23`). Android
notification artwork needs a suitable monochrome silhouette; using your full
color launcher artwork for the current shared notification icon may not look
right. `pentacle_icon_source.png` and `pentacle_icon_source_chatgpt.png` are
source artwork, not runtime references: changing only those files does not
change an installed icon. Replacing `adaptive-icon.png` alone also has no effect;
the shipped config has no `android.adaptiveIcon` mapping.

### Colors

Colours are theme data. To restyle the default look, edit
`constants/themes/cosmic.ts`: `legacy.primary`
(`#7ef0ba`) supplies shared UI and navigation tint, while `palette.green`
(`#3dff66`) supplies the chat accent. For an amber example, set each to
`#ffb53d`; adjust `legacy.primaryDark`, surfaces, text and borders as needed for
contrast. Keep six-digit hex values for palette tokens used with appended alpha
bytes. Status and severity colours and host accents (`machines`) are separate
tables in the same definition. `constants/Colors.ts` keeps the `Tokens`,
`Colors`, `MACHINES`, `STATUS` and `SEV` names; they read the active theme when
accessed. The host colours in `pentacle.config.local.ts` → `hosts` are not
rendered; see [app configuration](../AGENT_SETUP.md#configure-the-app). The
splash background and notifications plugin color in `app.config.ts` are also
separate build-time values.

Dark and Light are edited the same way in their own definitions; see
[Themes](#themes) for the rules screen code follows.

### Rebuild and reset

Record `git rev-parse HEAD` before branding and save any existing custom files.
After replacing native icons/splash artwork, regenerate and rebuild the native
app using [Native builds](PENTACLE_MOBILE_BUILD.md). Metro refresh alone does
not change installed launcher/splash assets. Preserve intentional native edits
before regeneration. Token edits can refresh through Metro in development;
release builds need a new JS bundle/build. For the web target, restart
`npx expo start --web --clear` and reload to see its favicon and palette.

To reset, restore only changed branding files from your recorded commit:

```sh
git restore --source=<defaults-commit> -- assets/images/icon.png assets/images/splash-icon.png assets/images/favicon.png constants/themes/cosmic.ts
```

Include `app.config.ts` only if you changed its branding settings, and save any
unrelated edits in the named files before restoring. Repeat the same native
regeneration/rebuild/install (or web restart/reload) so the installed app uses
the restored files. Changing source files alone does not reset an installed
binary. The configuration/asset mapping above is verified; the setup guide's
native build procedure applies to both custom and restored artwork.

## Host roster

The public host roster is deliberately neutral:

| Adapter | Sigil | Accent | Epithet |
|---|---|---|---|
| `hosta` | djinni | green | the djinni |
| `hostb` | sun | red | the flame |
| `hostc` | mage | cyan | the mage |
| `hostd` | flower | violet | the bloom |
| `hoste` | ibis | yellow | the scribe |

The roster is a theme vocabulary, not a fixed deployment requirement. Host
adapters discovered at runtime may use a fallback accent.

## Components and screens

- `MachineSigil`, `ArcaneRingFrame`, and `Starfield` provide deterministic
  decorative primitives.
- `Bevel`, `ProviderTag`, `StatusTag`, `SevTag`, and `ArcaneAtoms` are shared
  presentation components.
- Every screen reads the same tokens through the active theme.

Use flat surfaces without implicit shadows or glows. Fonts are registered by
the app layout and referenced through the exported font family map.

## Local visual harness

The offline screenshot harness serves synthetic pages from a local development
server (see [SCREENSHOT_HARNESS.md](SCREENSHOT_HARNESS.md)):

```sh
EXPO_PUBLIC_SCREENSHOT_HARNESS=1 npx expo start --web --port 8091
```

Baseline images belong under the local review directory. Keep them generated
from public fixtures and review any new asset's provenance and license before
redistributing it.
