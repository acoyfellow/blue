# iPhone Action Button / Back-Tap → Instant Blue

Trigger Blue from your iPhone in one physical press — no unlocking, no hunting for apps.

## Shortcut 1: 1-Tap FaceTime Audio Call to Blue
1. Open the **Shortcuts** app on your iPhone → tap **+** → name it **Call Blue**.
2. Add action **Open URLs** → set URL to:
   ```
   facetime-audio://jordan@coey.dev
   ```
3. Bind to your **Action Button**:
   - **Settings → Action Button → Shortcut → Call Blue**
   - *(Or Settings → Accessibility → Touch → Back Tap → Double Tap → Call Blue)*

## Shortcut 2: 1-Tap Dictate → Active `my.ax` Thread
1. Open **Shortcuts** → tap **+** → name it **Text Blue**.
2. Add action **Dictate Text** (Stop Listening: *After Pause*).
3. Add action **Send Message**:
   - Message: `Dictated Text`
   - Recipients: `jordan@coey.dev`
   - Turn **OFF** *Show When Run*.
4. Every dictated note lands straight in your active `my.ax` thread via `blue-sms-bridge.ts` (use `/switch <name>` anytime to retarget).
