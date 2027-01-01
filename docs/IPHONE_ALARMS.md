# iPhone alarms

On iOS 26 or later, open **Settings** and tap **Alarms**. Choose **Nap** (minutes), **Once** (the next occurrence of a local time) or **Daily** (the same local time every day). Enter clock times using four digits, for example 0730 for 7:30 AM or 1930 for 7:30 PM. Tap **Set alarm** and allow alarms on the first use. A nap starts after permission is granted.

Check the scheduled time in the list under **Alarms** before relying on it. This list comes from AlarmKit on this phone. Use **Cancel** on a single row to remove that alarm, including future repeats. A repeated request for the same pending wake time and recurrence reuses it. Separate taps to set naps start separate naps.

iOS delivers the alarm locally through Focus and Silent mode. It needs no connection once scheduled. Leave the phone powered on and check alarm volume. Pentacle has no access to the Clock app’s alarm list. If access is off, open Settings from Alarms. A missing module or older OS requires an updated native build or iOS. There is no push notification fallback.

## Assistant suggestions

In a chat reply, use a single complete fenced code block with language `pentacle-alarm` and exactly one line. Valid forms are `nap 20` (1–720 minutes), `once 07:30` (next occurrence) and `daily 07:30` (24-hour local time). For example,

```pentacle-alarm
nap 20
```

The iPhone shows **Review alarm**. Opening the suggestion prefills the same local panel. Only **Set alarm** requests authorization and schedules it. Reading or replaying a message has no effect. The assistant receives no device receipt, so describe it as a suggestion until the user confirms. This interface cannot set a specific calendar date or change an alarm remotely.

## Release check

Build the native app with the iOS 26.1 SDK or newer. Check the permission string, module registration and weak linkage. On a test iPhone, deny the first prompt and check Settings recovery. Enable alarms, set a two-minute nap, lock the phone in Silent mode and Do Not Disturb, and confirm audible sound and system Stop. Verify a daily alarm survives reopening the app, then cancel it and confirm removal. Repeat with the phone offline after scheduling. A simulator or successful schedule alone cannot verify audibility.
