# SIMOS
Sistem Informasi Manajemen OSIS

## Login dan sinkronisasi online

SIMOS menyediakan akun username/password tanpa Google atau Firebase. Backend Cloudflare Workers + D1 menyimpan akun dan data agar tersedia lintas perangkat. Sinkronisasi online aktif setelah backend dibuat dan URL Worker dimasukkan ke `simos-api-config.js`.

### Menyiapkan backend Cloudflare

1. Masuk ke Cloudflare Dashboard dan buka **Workers & Pages**.
2. Buat database D1 bernama `simos-db`.
3. Buat Worker bernama `simos-api`, tempel isi `worker.js`, lalu deploy.
4. Di pengaturan Worker, tambahkan D1 binding dengan nama `DB` dan pilih database `simos-db`.
5. Buka database D1 → **Console**, tempel seluruh isi `schema.sql`, lalu jalankan.
6. Di Worker → **Settings → Variables and Secrets**, tambahkan:
   - `APP_ORIGIN`: `https://felciacp-jpg.github.io`
   - `INITIAL_ADMIN_CODE`: kode rahasia kuat yang hanya dipakai untuk membuat akun admin pertama.
7. Salin alamat Worker (`https://...workers.dev`) ke `SIMOS_API_URL` di `simos-api-config.js`, lalu commit perubahan ke GitHub agar GitHub Pages menerbitkannya.
8. Di SIMOS pilih **Buat akun baru**. Buat akun pertama dan masukkan `INITIAL_ADMIN_CODE`; akun pertama menjadi admin. Pendaftaran berikutnya hanya membuat akun anggota. Admin bisa memberi hak Admin BPH melalui **Pengaturan → Manajemen akun → Buat akun**.

Jangan pernah menaruh `INITIAL_ADMIN_CODE` di file website. Isi hanya sebagai Secret Worker. Password di-hash sebelum disimpan, token sesi berlaku 30 hari, dan API hanya menerima permintaan dari situs SIMOS.

Akun/data lama yang hanya tersimpan di localStorage perangkat tidak berpindah otomatis ke D1. Mode lokal tetap tersedia sampai Worker terpasang, tetapi akun/data lokal tidak tersinkron.
