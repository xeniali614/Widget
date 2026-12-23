# Couple Ping

A small Expo app for sending a quick “thinking of you” ping to one paired partner. The app uses Supabase Auth and Realtime; a Supabase Edge Function sends remote push notifications when the recipient's app is backgrounded.

## Run locally

1. Install Node.js and dependencies:

   ```sh
   npm install
   ```

2. Create a Supabase project, then link the CLI and apply the migrations:

   ```sh
   npx supabase login
   npx supabase link --project-ref YOUR_PROJECT_REF
   npx supabase db push --remote
   ```

3. Add `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY` from the project API settings to `.env.local`. These are public client values; never put a service-role key in the app. Keep any existing local CLI token in that ignored file and never commit it.
4. Install **Expo Go** on your iPhone and sign in to the same Expo account you use in the terminal. If you are not signed in to Expo CLI yet, run `npx expo login`.
5. Start Expo:

   ```sh
   npx expo start
   ```

   Scan the QR code shown in the running terminal with the iPhone Camera, then tap **Open in Expo Go**. Keep the terminal running while you use the app. If your phone cannot reach your computer over the local network, stop the server and restart it with `npx expo start --tunnel`, then scan the new QR code. On SDK 58+, Expo requires you to be signed in to the same Expo account in Expo CLI and Expo Go.

Create an account on each phone, then one person creates a pair and shares the displayed invite code. The other person joins with that code. Both partners must be members of the same pair to send and receive pings.

## Shared photos

Paired users can upload and view photos in a private `couple-photos` bucket. Photos are limited to 10 MiB and JPEG, PNG, WebP, or HEIC formats. Both partners can view photos; only the uploader can delete their own. The app uses short-lived signed URLs rather than public file URLs.

## Web app and iPhone Home Screen

The Expo app can also be installed as a web app from GitHub Pages. The Pages workflow builds the static web version on pushes to `main`. For a manual build, run `npm run build:web`.

The free GitHub Pages plan requires this repository to be public. Set the repository Actions variables `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY` before running the deployment workflow. These are public client settings, not service-role credentials.

The hosted Supabase Auth URL configuration must use `https://xeniali614.github.io/Widget/` as its Site URL and include it in the Redirect URLs list. Local development redirect URLs are recorded in `supabase/config.jsonc`.

After deployment on iPhone, open `https://xeniali614.github.io/Widget/` in Safari, tap **Share** → **Add to Home Screen**, enable **Open as Web App**, and tap **Add**. This creates a lasting app-like Home Screen icon, not a native iOS widget. The website needs an internet connection; push notifications can only be enabled in the native mobile app.

## Native Home Screen Shortcut

The `coupleping://send` shortcut is for an installed iOS development or production build, not Expo Go. Create an iOS Shortcut with the **Open URLs** action set to `coupleping://send`, then add that shortcut to the Home Screen. While signed in and paired, opening the link sends a ping directly. It is a shortcut, not a native iOS widget.

## Push notifications

Deploy the `notify-ping` Edge Function from the repository root:

```sh
npx supabase login
npx supabase link --project-ref YOUR_PROJECT_REF
npx supabase functions deploy notify-ping
```

Supabase provides `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` to deployed functions. The function checks the caller and ping before looking up the recipient's token and sending through Expo's Push API.

Remote push notifications require a physical device and an Expo development/production build configured with an EAS project ID. Expo Go is not a supported target for remote push notifications on current Expo SDKs. Configure the project ID in `app.json` under `expo.extra.eas.projectId`, then build with EAS. iOS native builds require macOS or EAS Build.

The app also listens to Supabase Realtime while open. Realtime is not a replacement for remote push delivery when the app is backgrounded or closed.