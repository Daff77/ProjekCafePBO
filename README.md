# NomCherry Café — Sistem POS, Inventori Multi-Cabang & Analitik Web

[![Node.js](https://img.shields.io/badge/Node.js-v22.5%2B%20%7C%20v26-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Express.js](https://img.shields.io/badge/Framework-Express%20v5-000000?logo=express&logoColor=white)](https://expressjs.com/)
[![Database](https://img.shields.io/badge/Database-SQLite%20(node%3Asqlite)-003B57?logo=sqlite&logoColor=white)](https://nodejs.org/api/sqlite.html)

**NomCherry Café** adalah aplikasi web *Point of Sale* (POS), manajemen inventori stok per cabang, antrean dapur barista, dan pelaporan keuangan untuk operasional kafe multi-cabang.

---

## Sumber Kode Utama (Canonical Repository)

Satu-satunya sumber kode aktif yang berada di bawah kontrol versi Git adalah:

- **Direktori Aplikasi Web Aktif**: `ProjekCafePBO/nomcherry-web`
- **Repository Git**: `ProjekCafePBO/`
- **Kompatibilitas Workspace Root**: Direktori `ProjectCafe/nomcherry-web` diarahkan melalui *NTFS Directory Junction* ke `ProjekCafePBO/nomcherry-web` agar seluruh launcher (`ProjectCafe/start-web.bat` dan `ProjekCafePBO/start-web.bat`) selalu menjalankan kode yang sama.
- **Arsip Kode Lama**:
  - `ProjekCafePBO/archive/legacy-java-swing/` — aplikasi desktop Java Swing lama (diarsipkan, bukan bagian runtime aktif).
  - `ProjekCafePBO/archive/legacy-frontend-js/` — modul JS frontend generasi awal yang sudah tidak dimuat oleh halaman aktif.

---

## Fitur Operasional Utama

### 1. Kasir Point of Sale (POS) & Checkout Idempotent
- Mendukung tiga jenis pesanan: **Dine-In** (wajib nomor meja), **Takeaway** (tanpa meja), dan **Delivery** (dengan catatan/alamat pengiriman).
- Mendukung tiga metode pencatatan pembayaran kasir:
  - **QRIS**: konfirmasi pemeriksaan bukti bayar oleh kasir (tanpa perhitungan kembalian tunai; tidak terhubung otomatis ke payment gateway eksternal).
  - **Tunai (Cash)**: validasi uang diterima dan perhitungan kembalian otomatis.
  - **Kartu EDC (Debit)**: pencatatan pembayaran pas beserta nomor referensi/approval opsional.
- **Idempotency Server-Side**: setiap checkout dilindungi header `Idempotency-Key` dan tabel `order_idempotency` di dalam transaksi `BEGIN IMMEDIATE`, mencegah pesanan/pembayaran/pemotongan stok ganda saat jaringan melambat atau klik berulang.
- **Adaptasi Mobile & Tablet**: dilengkapi bilah ringkasan keranjang bawah (`#mobile-cart-bar`) dan *bottom sheet* keranjang interaktif pada layar `< 1024px`.

### 2. Multi-Cabang, Manajemen Akun & Kontrol Akses Berbasis Peran (RBAC)
- Mendukung peran **Admin**, **Manager**, **Owner**, dan **Kasir**.
- Pemilih cabang aktif (`#branch-selector`) mengisolasi stok, pesanan, antrean dapur, dan laporan untuk `CBG001` (Surabaya Pusat) maupun `CBG002` (Surabaya Timur).
- Kasir dikunci secara ketat ke cabang tugasnya baik di antarmuka maupun di seluruh endpoint API (`403 Forbidden` bila mengakses cabang lain, serta tidak mengekspos perbandingan omzet cabang lain).
- **Manajemen Akun Pengguna (Admin)** tersedia langsung di halaman **Pengaturan** (`#admin-users-card`): pembuatan akun staf ber-hash `scrypt`, penugasan cabang, penghapusan aman dengan proteksi Admin terakhir, serta fitur **Reset Kata Sandi** yang mencabut sesi lama dan mewajibkan rotasi kata sandi baru (`must_change_password`) saat pengguna masuk kembali.
- Pengaturan dipisahkan sesuai wewenang dan disimpan secara **atomik**: semua peran dapat mengatur preferensi tampilan/ukuran kertas lokal dan mengganti kata sandi sendiri; konfigurasi bisnis global (termasuk batas default stok menipis) khusus `Admin`/`Manager`; identitas nama/alamat/telepon cabang khusus `Admin`.

### 3. Inventori Multi-Cabang & Kebijakan Kedaluwarsa
- Stok disimpan terpisah per cabang pada tabel `stok_cabang` dengan buku besar audit mutasi pada tabel `stok` (`MASUK`, `PENJUALAN`, `OPNAME`, `PENYESUAIAN`, `RUSAK`, `KADALUARSA`, `KELUAR`).
- Pembuatan menu baru mengalokasikan stok awal hanya ke cabang target (cabang lain dimulai dari `0` porsi tanpa duplikasi).
- **Kebijakan Tanggal Kedaluwarsa (WIB / UTC+7)**:
  - Sistem menyimpan **satu tanggal kedaluwarsa aktif per item menu per cabang** (bukan multi-batch FEFO per lot).
  - `tanggal_kadaluarsa < tanggal_operasional_hari_ini` berstatus **Kedaluwarsa** dan diblokir otomatis dari penjualan POS (UI & API `400`).
  - `tanggal_kadaluarsa == tanggal_operasional_hari_ini` (H-0) masih berlaku hingga akhir hari operasional dengan peringatan *Near-Expiry*.
- Tersedia endpoint audit rekonsiliasi stok baca-saja (`GET /api/stock/reconciliation`) untuk membandingkan `stok_cabang` terhadap akumulasi buku besar `stok`.

### 4. Laporan Keuangan, Pajak Historis & Snapshot Struk
- Seluruh agregasi dashboard (`GET /api/reports/dashboard`), daftar pesanan (`GET /api/orders`), dan laporan analitik (`GET /api/reports/analytics`) dihitung menggunakan SQL server-side atas **seluruh dataset** tanpa batas pemotongan 500 baris, dipisahkan dari paginasi tabel riwayat pesanan.
- Tarif dan nominal pajak disimpan per transaksi (`pesanan.pajak`, `pesanan.tarif_pajak`), sehingga perubahan tarif pajak di Pengaturan hanya berlaku untuk pesanan baru dan tidak pernah mengubah laporan historis.
- Identitas kafe, nama/alamat/telepon cabang, kasir, dan footer struk disimpan sebagai **snapshot** pada tabel `struk` saat transaksi selesai; cetak ulang struk historis maupun perubahan input form pengaturan yang belum disimpan tidak akan memengaruhi isi struk.

### 5. Sinkronisasi Multi-Terminal
- Menggunakan mekanisme *polling* terkendali setiap 10 detik saat tab aktif (tanpa koneksi tumpang tindih), dilengkapi indikator status koneksi & waktu sinkronisasi nyata pada header.
- Modul **Member Loyalitas** ditandai secara eksplisit sebagai **Belum Aktif** hingga aturan poin/tier ditetapkan; kasir dapat menggunakan fitur **Potongan Promo Manual** pada POS.

---

## Panduan Menjalankan Aplikasi

### Prasyarat
- **Node.js** `>= 22.5.0` (menggunakan modul bawaan `node:sqlite`)
- Google Chrome / Microsoft Edge (diperlukan hanya saat menjalankan pengujian E2E Playwright)

### 1. Mode Produksi / Operasional Standar (Tanpa Data Demo Otomatis)
Secara default (`SEED_DEMO_DATA` tidak diaktifkan), aplikasi **tidak** membuat akun demo berpassword bawaan pada database kosong.

Instalasi baru memakai `data/nomcherry.db`. Untuk instalasi yang sudah berjalan, simpan cadangan database sebelum memperbarui repositori. Jika aplikasi masih memakai `src/database/nomcherry.db`, ikuti langkah migrasi di bawah sebelum menjalankan server baru.

```bash
cd ProjekCafePBO/nomcherry-web
npm install

# Salin .env.example ke .env lalu atur SESSION_SECRET serta kredensial admin awal:
# BOOTSTRAP_ADMIN_USERNAME=admin_kafe
# BOOTSTRAP_ADMIN_PASSWORD=PasswordKuatMinimal8Karakter
npm run bootstrap:admin

# Jalankan server
npm start
```

### 2. Mode Demo / Evaluasi Lokal (Eksplisit)
Untuk mengisi 24 menu contoh, akun demo pengujian, dan sampel transaksi secara eksplisit:

> **Catatan Konfigurasi:** Mode demo ditolak jika `NODE_ENV=production` sebagai pengaman produksi. Jika Anda menyalin `.env.example` ke `.env` untuk evaluasi lokal, ubah `NODE_ENV=development` di `.env` atau jalankan dengan `NODE_ENV=development`:

```bash
cd ProjekCafePBO/nomcherry-web
NODE_ENV=development npm run start:demo
```
Atau di Windows Command Prompt / melalui launcher Windows (pastikan `.env` memakai `NODE_ENV=development` atau set variabel lingkungan sebelum menjalankan):
```bat
set NODE_ENV=development
start-web.bat --demo
```

`npm run start:demo` dan `start-web.bat --demo` memakai `data/nomcherry-demo.db` secara default. Untuk memakai lokasi demo lain, set `NOMCHERRY_DEMO_DB`. Jalur demo terpisah dari `NOMCHERRY_DB` operasional.

Akun yang diisi pada database demo:
| Peran | Username | Password | Cabang Tugas |
| :--- | :--- | :--- | :--- |
| Admin | `admin` | `admin123` | `CBG001` (Akses Semua Cabang) |
| Kasir Cabang 1 | `daps` | `135` | `CBG001` |
| Kasir Cabang 2 | `kasir` | `123` | `CBG002` |
| Manager | `manager1` | `123` | `CBG001` (Akses Semua Cabang) |
| Owner | `owner1` | `123` | `CBG001` (Akses Semua Cabang) |

---

## Backup & Rollback Database SQLite

Untuk memindahkan database lama yang memang berisi data operasional, hentikan server lama, pastikan file sumber dan sidecar SQLite tetap tersedia, lalu jalankan dari direktori aplikasi:

```bash
npm run db:migrate
# Atau pilih file sumber dari lokasi cadangan:
npm run db:migrate -- <path-ke-database-sumber>
```

Perintah tersebut membuat snapshot konsisten dengan SQLite, termasuk transaksi yang masih ada di WAL, memeriksa integritasnya, dan menolak bila tujuan sudah ada. Tujuan default adalah `data/nomcherry.db`. Nonaktifkan mode demo saat migrasi data operasional. Jika masih memakai `NOMCHERRY_DB` yang menunjuk ke file lama, arahkan ke tujuan baru atau hapus pengaturan itu agar migrasi menggunakan tujuan default.

File sumber tetap tersedia. Jika perlu kembali, hentikan server dan arahkan `NOMCHERRY_DB` ke sumber lama. Periksa transaksi yang masuk setelah perpindahan sebelum kembali agar transaksi baru tetap dapat direkonsiliasi. Untuk instalasi baru, biarkan database kosong dan buat akun operasional lewat `npm run bootstrap:admin`.

Sebelum pemeliharaan atau pembaruan skema, buat cadangan konsisten menggunakan `VACUUM INTO`:

```bash
cd ProjekCafePBO/nomcherry-web

# Membuat snapshot backup ke ProjekCafePBO/backups/
npm run db:backup

# Memulihkan database dari file backup terverifikasi (pastikan server berhenti)
npm run db:rollback -- ../backups/<nama-file-backup>.db
```

---

## Pengujian Otomatis

Seluruh pengujian memakai database sementara di direktori `TEMP` sistem operasi.

```bash
cd ProjekCafePBO/nomcherry-web

# Unit, fitur, keamanan HTTP, idempotensi, >500 baris agregasi, zona waktu WIB, RBAC & backup
npm test

# Pengujian browser end-to-end (Playwright + Headless Chrome, desktop & mobile 320px–1440px)
npm run test:e2e

# Menjalankan seluruh suite pengujian
npm run test:all
```

---

## Variabel Lingkungan (`.env`)

| Variabel | Default | Keterangan |
| :--- | :--- | :--- |
| `PORT` | `3000` | Port HTTP server |
| `HOST` | `127.0.0.1` | Alamat bind (`0.0.0.0` jika perlu diakses di jaringan lokal) |
| `NODE_ENV` | `development` | Gunakan `production` di lingkungan produksi (mengaktifkan cookie `Secure`) |
| `SESSION_SECRET` | *(acak sementara)* | Kunci HMAC sesi; wajib diisi nilai tetap yang kuat di produksi |
| `NOMCHERRY_DB` | `data/nomcherry.db` | Lokasi database operasional SQLite |
| `NOMCHERRY_DEMO_DB` | `data/nomcherry-demo.db` | Lokasi database saat memakai launcher demo |
| `APP_TZ_OFFSET_MINUTES` | `420` | Offset zona waktu bisnis dalam menit (`420` = WIB / UTC+7) |
| `SEED_DEMO_DATA` | `false` | Set `true` hanya untuk lingkungan demo/pengujian lokal |
| `BOOTSTRAP_ADMIN_USERNAME` | *(kosong)* | Username admin awal saat inisialisasi database kosong |
| `BOOTSTRAP_ADMIN_PASSWORD` | *(kosong)* | Kata sandi admin awal (minimal 8 karakter, disimpan dengan hash `scrypt`) |
| `LOG_REQUESTS` | `true` | Set `false` untuk menonaktifkan log request JSON |
