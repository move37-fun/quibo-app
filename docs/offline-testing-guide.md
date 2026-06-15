# Offline Guide Download Testing Guide

This guide explains how to test the offline guide download functionality in the Wandr app.

## Prerequisites

1. Ensure you have `expo-file-system` installed:
   ```bash
   npm install
   ```

2. Make sure you have at least one public guide available in your database

## Testing Steps

### 1. Download a Guide for Offline Use

1. **Open the app** and navigate to a guide detail screen
2. **Scroll down** to see the Floating Action Menu at the bottom
3. **Tap the "Download" button** (outlined button on the right)
4. **Wait for download to complete** - you should see:
   - Button shows "Downloading..." with a loading indicator
   - Then changes to "Downloaded" with a checkmark icon
   - Success alert: "Guide downloaded for offline use"

### 2. Verify Download Status

**Visual Indicators:**
- The download button should change from "Download" to "Downloaded"
- Button style changes from outlined to contained (filled)
- Checkmark icon appears

**What Gets Downloaded:**
- Guide metadata (title, description, duration, etc.)
- All places (stops) for the guide
- Guide photos (cover photo + all guide photos)
- Place photos (all photos for each place)
- Translations (if available)

### 3. Simulate Offline Conditions

#### Option A: Airplane Mode (Recommended for Mobile)

**iOS:**
1. Open Control Center (swipe down from top-right)
2. Tap the airplane icon to enable Airplane Mode
3. Or go to Settings > Airplane Mode

**Android:**
1. Open Quick Settings (swipe down twice)
2. Tap Airplane Mode icon
3. Or go to Settings > Network & internet > Airplane mode

#### Option B: Disable Network in Simulator/Emulator

**iOS Simulator:**
- Device > Network Link Conditioner > 100% Loss
- Or uncheck "Connect Hardware Keyboard" (forces network disconnect)

**Android Emulator:**
- Settings > Network & internet > Wi-Fi > Turn off
- Or use Extended Controls > Cellular > Data status: Disconnected

#### Option C: Disable Wi-Fi/Cellular on Physical Device

1. Go to device Settings
2. Turn off Wi-Fi
3. Turn off Mobile Data/Cellular

### 4. Test Offline Access

After enabling offline mode:

1. **Navigate away** from the guide detail screen (go back)
2. **Navigate back** to the same guide detail screen
3. **Verify the guide loads** - it should:
   - Load guide details from offline storage
   - Display guide cover photo (from local storage)
   - Show all POIs
   - Display POI photos (from local storage)
   - Work without showing network errors

4. **Check console logs** - you should see:
   ```
   ⚠️ Online fetch failed, checking offline storage...
   ✅ Found guide in offline storage
   ✅ Found POIs in offline storage
   ```

### 5. Test Offline Guide List

1. **Navigate to Explore or Home screen**
2. **Verify downloaded guides appear** in the list
3. **Tap on a downloaded guide** - should load from offline storage

### 6. Test Image Loading Offline

1. **Open a downloaded guide**
2. **Verify images load**:
   - Guide cover photo displays
   - POI photos display
   - No broken image icons

### 7. Test Delete Offline Guide

1. **Open a downloaded guide** (should show "Downloaded" button)
2. **Tap "Downloaded" button**
3. **Confirm deletion** in the alert dialog
4. **Verify**:
   - Button changes back to "Download"
   - Guide is removed from offline storage
   - Images are deleted from local storage

### 8. Test Re-download After Deletion

1. **Delete an offline guide** (as above)
2. **Re-enable network** (turn off Airplane Mode)
3. **Tap "Download" again**
4. **Verify** guide downloads successfully again

## Expected Behavior

### When Online:
- Guides load from Supabase database
- Images load from Supabase Storage
- Download button available
- Can download guides for offline use

### When Offline:
- Downloaded guides load from local storage
- Images load from local file system
- Non-downloaded guides show error messages
- Download button disabled (can't download new guides offline)

## Offline and location behavior

- **Compass with downloaded guide**: Works without network. Stop/place data and images come from offline storage. Distance and heading work when location is available. When location is unavailable (e.g. permission denied, airplane mode, GPS off), **text** in the center says "Location unavailable" or "Location access is off", with a primary **Open settings** button when permission was denied; the bottom-left shows the distance block with placeholder values (— m, — min).
- **Compass without downloaded guide**: Requires network to load guide/place data; if offline, load fails with the existing error. Once loaded, distance and heading behave as above (they require location).
- **Guides (guide detail, stops list)**: Same data layer as compass: `getGuidePlaces` and `getGuideDetails` prefer or fall back to offline storage when the guide is downloaded or when the online fetch fails or times out.

## Compass and location edge cases

Use these scenarios to verify compass and location behavior:

- **No GPS / location off**: Disable location in the simulator or device (e.g. Settings > Privacy > Location > turn off for the app, or use a simulator with no location). Open compass with a target (single place or guide). **Expect**: Bottom-left shows "Walking distance", "— m", "— min" (placeholder). Center shows text "Location access is off" or "Location unavailable"; if permission was denied, a primary "Open settings" button is shown below. No crash.
- **Airplane mode with downloaded guide**: Enable airplane mode. Open compass for a **downloaded** guide (e.g. from Home or Saved). **Expect**: Guide/stops load from offline storage; the "Using saved guide" indicator is **not** shown when the guide is downloaded (hidden to avoid redundancy and overflow with the address). If location is still unavailable (e.g. GPS off in airplane), the location-unavailable message appears; if the device provides location in airplane mode, distance updates as usual.
- **Offline, guide not downloaded**: With device offline, open compass for a guide that is **not** downloaded. **Expect**: "Failed to load guide" (or similar) when the load fails.
- **Downloaded guide, then go offline**: While online, open compass with a downloaded guide so data is loaded. Then enable airplane mode. **Expect**: No reload needed; the "Using saved guide" indicator is hidden when the guide is downloaded. Distance continues to update if location is still available, or shows the location-unavailable message if not.

### Compass / location checklist

- [ ] No GPS: bottom-left shows placeholder (— m, — min); center shows location-unavailable text and primary Open settings button when denied; no crash
- [ ] Airplane mode + downloaded guide: guide loads; "Using saved guide" indicator is not shown (hidden when guide is downloaded)
- [ ] Airplane mode + non-downloaded guide: load fails with appropriate error
- [ ] Offline indicator ("Using saved guide") only when data is from offline storage and guide is not downloaded (hidden when downloaded)
- [ ] Permission denied: "Location access is off" and primary "Open settings" button shown

## Troubleshooting

### Guide Doesn't Download

**Check:**
- Network connection is active
- Guide is public (private guides may have issues)
- Console logs for errors
- Storage permissions (should be automatic with Expo)

**Common Issues:**
- "Guide is already downloaded offline" - guide is already in offline storage
- Network timeout - check internet connection
- Storage full - check device storage space

### Guide Doesn't Load Offline

**Check:**
- Guide was successfully downloaded (button shows "Downloaded")
- Offline mode is actually enabled (check network settings)
- Console logs show offline fallback attempts

**Debug Steps:**
1. Check AsyncStorage: Look for keys starting with `@wandr:offline_guide:`
2. Check file system: Look in `FileSystem.documentDirectory + 'offline_images/'`
3. Check console logs for errors

### Images Don't Load Offline

**Check:**
- Images were downloaded (check file system)
- Image paths are correct
- File permissions are set correctly

**Debug:**
```javascript
// In your code, add logging:
import * as FileSystem from 'expo-file-system';
const imagesDir = `${FileSystem.documentDirectory}offline_images/`;
const files = await FileSystem.readDirectoryAsync(imagesDir);
console.log('Offline images:', files);
```

## Testing Checklist

- [ ] Download guide successfully
- [ ] Download button shows correct state ("Download" → "Downloading..." → "Downloaded")
- [ ] Enable offline mode (Airplane Mode)
- [ ] Guide loads from offline storage
- [ ] Guide cover photo displays from local storage
- [ ] POIs load from offline storage
- [ ] POI photos display from local storage
- [ ] Can navigate between POIs offline
- [ ] Delete offline guide works
- [ ] Re-download after deletion works
- [ ] Multiple guides can be downloaded
- [ ] Non-downloaded guides show appropriate error when offline
- [ ] Compass: no GPS shows location-unavailable message (see "Compass and location edge cases" above)
- [ ] Compass: offline indicator not shown when using downloaded guide (hidden to avoid redundancy)

## Advanced Testing

### Test Storage Size

```javascript
import { getOfflineStorageSize } from './lib/offline';

const size = await getOfflineStorageSize();
console.log('Total offline storage:', size, 'bytes');
```

### List All Downloaded Guides

```javascript
import { getDownloadedGuides } from './lib/offline-guides';

const result = await getDownloadedGuides();
console.log('Downloaded guides:', result.data);
```

### Clear All Offline Data (for testing)

```javascript
import { clearAllOfflineData } from './lib/offline';

await clearAllOfflineData();
console.log('All offline data cleared');
```

## Notes

- Offline guides are stored locally on the device
- Images are stored in the app's document directory
- Offline data persists across app restarts
- Storage is per-device (not synced across devices)
- Downloaded guides use storage space - users should manage downloads



