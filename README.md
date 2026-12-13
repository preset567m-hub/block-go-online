# Block Go V23 — Online Multiplayer & APK Builder

Proyek ini dibuat langsung dari `block-go-v23.html` agar bisa dimainkan **online bareng banyak orang** (seperti Growtopia) dan siap dijadikan **file APK Android**.

## Isi Paket
- `server.js` & `package.json` — Server **Node.js + Socket.IO** (akun, inventori, world, Lock World, chat, posisi pemain real-time).
- `public/index.html` — Game Block Go V23 versi multiplayer + dukungan PWA & Capacitor.
- `public/manifest.json`, `public/sw.js`, `public/icon-*.png` — Kelengkapan PWA untuk bikin APK lewat **PWABuilder**.
- `capacitor.config.json` & `.github/workflows/build-apk.yml` — Kelengkapan **Capacitor** untuk build `app-debug.apk` otomatis di GitHub Actions.

---

## Langkah 1: Online-kan Server Dulu (Gratis)
1. Upload isi folder ini ke **GitHub** (buat repositori baru).
2. Daftar/login ke **Render.com** atau **Railway.app**, pilih **New Web Service**, lalu hubungkan ke repo GitHub kamu.
3. Atur **Build Command**: `npm install` dan **Start Command**: `npm start`.
4. Setelah aktif, salin alamat URL server kamu (contoh: `https://block-go-online.onrender.com`).

---

## Langkah 2: Jadikan File APK (Pilih Salah Satu Cara)

### Cara A: Paling Cepat lewat PWABuilder (Bisa langsung dari HP!)
1. Buka **https://www.pwabuilder.com** di browser.
2. Masukkan URL server kamu dari Langkah 1 (misal `https://block-go-online.onrender.com`) lalu klik **Start**.
3. Pilih **Package for Stores → Android → Generate Package**.
4. Download hasilnya, ekstrak, lalu install file `.apk` di HP Android kamu!

### Cara B: Build APK Otomatis lewat GitHub Actions (Capacitor)
1. Buka `public/index.html` dan cari baris `const DEFAULT_SERVER_URL = "";` lalu isi dengan URL server kamu (misal `const DEFAULT_SERVER_URL = "https://block-go-online.onrender.com";`).
2. Push perubahan ke GitHub.
3. Buka tab **Actions** di repo GitHub kamu, tunggu proses **Build Block Go Android APK** selesai (~3 menit), lalu download **BlockGo-Multiplayer-APK** (`app-debug.apk`).
