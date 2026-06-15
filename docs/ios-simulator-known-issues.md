# iOS Simulator – Known issues

## CoreHaptics / hapticpatternlibrary.plist errors

When using the app in the **iOS Simulator**, you may see repeated console errors like:

```
[CoreHaptics] CHHapticPattern.mm:487 +[CHHapticPattern patternForKey:error:]: Failed to read pattern library data: Error Domain=NSCocoaErrorDomain Code=260 "The file "hapticpatternlibrary.plist" couldn't be opened because there is no such file."
[UIKitCore] <_UIKBFeedbackGenerator: ...>: Error creating CHHapticPattern: ...
```

### Cause

This is an **upstream iOS Simulator limitation**, not a bug in the app. The simulator does not include the system haptic pattern library that the keyboard uses for tap feedback, so every time a `TextInput` is focused or you type, the system tries to load it and logs these errors.

- **Real devices**: The file exists; you will not see these messages.
- **App behavior**: Unaffected; the app works normally. Only the simulator console is noisy.

### Workaround (optional)

To stop the log spam while developing in the simulator:

1. In the **iOS Simulator**, open the **Settings** app.
2. Go to **Sounds & Haptics** → **Keyboard Feedback**.
3. Turn **Haptic** off.

After this, keyboard haptic feedback is disabled in the simulator and the errors stop. This does not change your app code or behavior.

### References

- [expo/expo#40310](https://github.com/expo/expo/issues/40310) – same issue, labeled “Upstream: iOS”.
