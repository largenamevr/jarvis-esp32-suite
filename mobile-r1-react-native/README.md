# JARVIS R1 Mobile (React Native / Expo)

Full-color Teenage Engineering × Rabbit R1 companion app for Android & iOS.

## Features
- **Full-color 3D-shaded R1 Origami Rabbit Buddy** (tap to pet/poke) + **Vibrant Blue Cozmo Eyes** toggle
- **4-Card R1 Stack** (`JARVIS R1`, `VOICE // AI`, `AGENTS HUB`, `SYSTEM`) with tactile bottom `LEFT / R1 / RIGHT` controls
- **Agents Hub:** Switch both the mobile app and your ESP32 between **Gemini**, **OpenClaw**, **Hermes**, and **Local AI**
- **Live ESP32 Sync:** Controls expressions, cards, buddy, and pushes AI replies straight to the ESP32 OLED (`J:TEXT`)

## Run on Phone (Android / iOS)
```bash
npm install
npx expo start
```
Scan the QR code with **Expo Go** on Android or iOS, or build a standalone APK/IPA with `npx eas build`.
