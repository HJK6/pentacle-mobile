# User Preferences

`src/services/userPreferences.ts` is the app-local preference singleton. It
stores non-secret UX preferences in `AsyncStorage` and exposes synchronous
snapshots to React with `useSyncExternalStore`.

## Current shape

```typescript
export type UserPreferences = {
  showToolActions: boolean;
  showTurnDuration: boolean;
  theme: ThemeName;
};
```

`showTurnDuration` defaults to `true` and `showToolActions` defaults to `false`.
A saved boolean takes precedence for each setting. Hiding completed turn times
leaves reducer state and turn-end detection unchanged.

`theme` is a registry theme name (`constants/themes`), default `cosmic`; an
unknown stored name reads as `cosmic`. The active theme changes before
preference listeners run, and the root layout renders nothing until hydration
finishes, so a stored theme is in place before the first screen. The harness
`write_user_preference` action accepts only the boolean keys.

The serialized key is `pentacle-mobile:user-preferences:v1`. Preferences are not
credentials. Authentication material belongs in the platform secure store.

## Hydration semantics

Hydration starts in the background when the module loads or when a getter or
subscriber first asks for state. Reads return documented defaults until the
storage read resolves. Parsed data merges only known keys and falls back to
defaults for missing or invalid values.

Mutations update memory first, notify listeners when a value changes, and then
persist the complete preference object. If a mutation occurs during hydration,
the hydration result must not overwrite the newer in-memory value.

React callers use `useUserPreferencesHydrated()` to wait for hydration, and:

```typescript
const [showToolActions, setShowToolActions] = useUserPreference('showToolActions');
```

## Adding a key

1. Add it to `UserPreferences` and the documented defaults.
2. Validate it in the stored-payload parser.
3. Include it in equality checks so no-op updates remain stable.
4. Expose it through `useUserPreference` at the call site.
5. Test defaults, hydration, persistence, and listener notification.

Use this module only for ordinary client preferences; never store secrets here.
