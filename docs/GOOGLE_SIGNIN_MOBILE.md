# Setup Native Google Sign-In (Mobile)

Koda Term di Android menggunakan **Android Credential Manager** (`androidx.credentials` + `googleid`) sehingga login Google tampil sebagai popup akun bawaan OS langsung di dalam aplikasi (tanpa membuka Chrome / tanpa callback `127.0.0.1`).

Backend (`api-server`) memvalidasi `id_token` Google melalui endpoint `https://oauth2.googleapis.com/tokeninfo` menggunakan `OAuthLogin` RPC yang sudah ada (`redirect_uri = "id_token"`).

---

## 1. Konfigurasi Google Cloud Console

Buka **Google Cloud Console → APIs & Services → Credentials**:

1. **Web Application Client ID** *(sudah ada)*
   - Dipakai sebagai `serverClientId` pada Android Credential Manager dan sebagai `GOOGLE_CLIENT_ID` di `api-server`.
   - Salin Client ID (`xxxx.apps.googleusercontent.com`) dan Client Secret.

2. **Android Client ID** *(baru)*
   - Klik **Create Credentials → OAuth client ID → Android**.
   - **Package name**: `cloud.kodahq.term`
   - **SHA-1 certificate fingerprint**:
     - Untuk **debug / test APK** (signed dengan debug keystore):
       ```bash
       keytool -list -v -keystore ~/.android/debug.keystore -alias androiddebugkey -storepass android -keypass android
       ```
     - Untuk **release APK / Play Store**:
       ```bash
       keytool -list -v -keystore /path/to/release.keystore -alias <your_alias>
       ```
       *(Jika memakai Play App Signing, tambahkan juga SHA-1 dari Google Play Console → App Integrity.)*
   - Simpan Client ID Android (`xxxx.apps.googleusercontent.com`).

3. **iOS Client ID** *(untuk build macOS/Xcode nanti)*
   - Klik **Create Credentials → OAuth client ID → iOS**.
   - **Bundle ID**: sesuai bundle ID project iOS (`cloud.kodahq.term`).
   - Simpan Client ID iOS (`xxxx.apps.googleusercontent.com`).

> Pastikan **OAuth consent screen** sudah dikonfigurasi dengan scope `openid`, `email`, `profile` dan jika statusnya *Testing*, tambahkan email tester pada **Test users**.

---

## 2. Konfigurasi `.env`

### A. `api-server/.env`

Tambahkan/isi variabel berikut:

```env
# Web Client ID & Secret (wajib untuk Desktop/Web dan default audience ID token mobile)
GOOGLE_CLIENT_ID=your-web-client-id.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=your-web-client-secret

# Opsional: izinkan audience dari Client ID native mobile
GOOGLE_ANDROID_CLIENT_ID=your-android-client-id.apps.googleusercontent.com
GOOGLE_IOS_CLIENT_ID=your-ios-client-id.apps.googleusercontent.com
```

> Catatan: pada Android Credential Manager dengan `setServerClientId(GOOGLE_CLIENT_ID)`, nilai `aud` di dalam `id_token` adalah `GOOGLE_CLIENT_ID` (Web Client ID). `GOOGLE_ANDROID_CLIENT_ID` dan `GOOGLE_IOS_CLIENT_ID` tetap didukung sebagai audience tambahan yang diizinkan.

### B. `term/.env`

```env
GRPC_SERVER_ADDR=127.0.0.1:50051
GRPC_USE_TLS=false

# Opsional: override Google Web Client ID untuk native mobile Google Sign-In.
# Jika dikosongkan, Koda Term otomatis mengambil GOOGLE_CLIENT_ID dari api-server
# melalui gRPC GetOAuthConfig("google").
GOOGLE_WEB_CLIENT_ID=
```

---

## 3. Alur Login (Ringkasan Teknis)

### Android (Native, tanpa browser)
1. Frontend ([`oauthLogin`](../frontend/src/auth.ts)) mendeteksi `window.wails.googleSignIn`.
2. Memanggil Go `Service.GetGoogleWebClientID()` (ambil dari env `GOOGLE_WEB_CLIENT_ID` atau fallback gRPC `GetOAuthConfig("google")`).
3. Memanggil `WailsJSBridge.googleSignIn` → `WailsBridge.googleSignIn` (Android Credential Manager).
4. Menerima Google `id_token` langsung dari popup akun OS.
5. Memanggil Go `Service.OAuthLoginWithIDToken("google", idToken)` → gRPC `OAuthLogin` (`redirect_uri: "id_token"`).
6. `api-server` memvalidasi `iss`, `aud`, dan `email_verified` lewat `verifyGoogleIDToken`, lalu menerbitkan session token Koda Term.

### Desktop (macOS / Linux / Windows) & GitHub
- Tetap memakai alur PKCE browser (`OAuthLogin(provider)`) seperti sebelumnya.

---

## 4. Rebuild APK Android

Setelah `api-server` di-deploy dengan perubahan terbaru:

```bash
make build:android:apk
```

APK akan tersimpan di `builds/android/`.

---

## 5. Troubleshooting

- **`No Google account available on this device`**: pastikan perangkat memiliki akun Google aktif dan Google Play Services terpasang.
- **`Google ID token audience mismatch`**: pastikan `serverClientId` yang dipakai app cocok dengan salah satu dari `GOOGLE_CLIENT_ID`, `GOOGLE_ANDROID_CLIENT_ID`, atau `GOOGLE_IOS_CLIENT_ID` di `api-server/.env`.
- **Popup tidak muncul / error developer console (`10` / `DEVELOPER_ERROR`)**: SHA-1 signing key APK yang terinstal belum didaftarkan pada OAuth Client ID tipe Android di Google Cloud Console untuk package `cloud.kodahq.term`.
