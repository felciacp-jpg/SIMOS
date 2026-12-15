# SIMOS
Sistem Informasi Manajemen OSIS

## Menjalankan

Buka `index.html` melalui server web atau GitHub Pages. Jangan membuka halaman lama dari nama file terdahulu.

Tanpa konfigurasi Firebase, aplikasi memakai penyimpanan lokal browser. Untuk sinkronisasi otomatis lintas perangkat:

1. Buat proyek Firebase dan aktifkan **Authentication → Email/Password** serta **Cloud Firestore**.
2. Terbitkan aturan keamanan dari `firestore.rules` ke Firestore.
3. Daftarkan aplikasi web Firebase, lalu salin `apiKey`, `authDomain`, `projectId`, dan `appId` ke `firebase-config.js`.
4. Buat akun awal di Firebase Authentication dengan email `user-YWRtaW4@simos.invalid` dan password awal pilihan Anda.
5. Di Firestore, buat dokumen `accounts/{UID akun}` dengan field `username: "admin"`, `name: "Administrator"`, `jabatan: "Pengurus BPH"`, `role: "admin"`, `divisi: ""`, dan `mustChange: false`.
6. Buka kembali situs SIMOS dan masuk dengan username `admin` serta password yang dibuat.

Sesudah aktif, perubahan data disimpan di Firestore dan diperbarui realtime di perangkat lain. Admin BPH dapat membuat akun di **Pengaturan → Manajemen akun → Buat akun**. Pilih hak akses **Admin BPH** atau **Anggota**; admin baru diminta mengganti password saat pertama masuk. `firebase-config.js` hanya berisi konfigurasi web publik, bukan kunci server. Jangan pernah menaruh service-account key di situs.

Data yang sudah tersimpan lokal di perangkat lama tidak otomatis dipindah ke Firebase; ekspor atau masukkan kembali data tersebut setelah Firebase disiapkan.
