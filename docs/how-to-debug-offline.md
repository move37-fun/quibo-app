# How to Run `debugOfflineStorage()` - Quick Guide

There are several ways to run the debug function to check offline storage:

## Method 1: React Native Debugger Console (Recommended)

### Step 1: Enable Debugging

1. **Shake your device** (or press `Cmd+D` on iOS Simulator / `Cmd+M` on Android Emulator)
2. Select **"Debug"** or **"Open Debugger"**
3. This opens Chrome DevTools or React Native Debugger

### Step 2: Open Console

- In Chrome DevTools: Click the **"Console"** tab
- In React Native Debugger: Console is already visible

### Step 3: Run Debug Function

Type in the console:

```javascript
// Auto-detect current user and debug
debugOffline()

// Or specify user ID manually
debugOfflineStorage('your-user-id-here')

// Or check guest storage
debugOfflineStorage(null)
```

### Step 4: View Results

You'll see output like:
```
📦 === OFFLINE STORAGE DEBUG ===
User ID: abc123

📚 Downloaded Guides: 2
  1. Guide ID: guide-1
     Downloaded: 12/15/2024, 3:45:30 PM
     Size: 125.50 KB
  2. Guide ID: guide-2
     Downloaded: 12/15/2024, 4:20:15 PM
     Size: 89.25 KB

💾 Total Storage: 214.75 KB

🖼️  Offline Images: 15 files
     Sample files: guide-1_cover_photo1.jpg, guide-1_photo_2.jpg...

✅ Debug complete
```

## Method 2: Metro Bundler Terminal

If you're running `npm start` or `expo start`, you can also see console.log output directly in the Metro terminal.

The debug function automatically logs to console, so you'll see the output there too.

## Method 3: Add to Profile Screen (Development Only)

For easier access during development, you can temporarily add a debug button to the Profile screen:

```typescript
// In AccountScreen.tsx, add this button temporarily:
import { debugOfflineStorage } from '../lib/offline-debug';

// In the component:
<Button 
  mode="outlined" 
  onPress={async () => {
    await debugOfflineStorage(user?.id);
    Alert.alert('Debug', 'Check console for offline storage info');
  }}
>
  Debug Offline Storage
</Button>
```

## Method 4: Direct Console Access (Web)

If testing on web, you can open browser DevTools (`F12` or `Cmd+Option+I`) and run:

```javascript
// Import the function
const { debugOfflineStorage } = require('./lib/offline-debug');

// Run it
debugOfflineStorage();
```

## Available Debug Functions

### `debugOffline()` or `debugOfflineStorage(userId?)`
Shows complete offline storage information:
- List of downloaded guides
- Storage size
- Image files count

### `testOfflineGuide(guideId, userId?)`
Tests if a specific guide is available offline:
```javascript
testOfflineGuide('your-guide-id-here')
```

### `listOfflineImages()`
Lists all offline image files:
```javascript
listOfflineImages()
```

### `getCurrentUserId()`
Gets the current signed-in user ID:
```javascript
const userId = await getCurrentUserId()
console.log('User ID:', userId)
```

## Quick Test Workflow

1. **Download a guide** in the app
2. **Open debugger** (shake device → Debug)
3. **Run in console:**
   ```javascript
   debugOffline()
   ```
4. **Verify** you see your downloaded guide in the list
5. **Go offline** (Airplane Mode)
6. **Navigate to the guide** - should load from offline storage
7. **Check console** for: `"✅ Found guide in offline storage"`

## Troubleshooting

### "debugOffline is not defined"
- Make sure you've imported the debug module at least once
- Try: `require('./lib/offline-debug')` first
- Or restart the Metro bundler

### No output in console
- Check that console.log is enabled
- Try running: `console.log('Test')` first to verify console works
- Check Metro bundler terminal for output

### Function exists but returns empty
- Make sure you've actually downloaded a guide first
- Check that you're using the correct user ID (or null for guest)
- Verify AsyncStorage permissions

## Example Usage

```javascript
// In React Native Debugger Console:

// 1. Check current user
const userId = await getCurrentUserId()
console.log('Current user:', userId)

// 2. Debug offline storage for current user
await debugOffline()

// 3. Test a specific guide
await testOfflineGuide('guide-id-123', userId)

// 4. List all images
await listOfflineImages()
```



