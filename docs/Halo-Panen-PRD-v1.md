# Product Requirements Document — Halo Panen

Versi: 1.0  
Tanggal: 8 Desember 2026  
Status: Draf untuk pengembangan MVP dan validasi lapangan  
Konteks: Twilio Voice AI Hackathon — Track 1: The Voice AI Agent

## 1. Ringkasan produk

Halo Panen adalah asisten pembelian hasil pertanian melalui telepon untuk pengepul. Petani dapat menawarkan panen, mengetahui kebutuhan pembelian, membahas harga dan pengiriman, lalu mengonfirmasi penawaran tanpa mengisi formulir. Pengepul mengendalikan kebutuhan, anggaran, harga, dan keputusan penerimaan melalui dashboard.

Data harga pemerintah menjadi referensi transparan untuk kebijakan pembelian. Permintaan pembeli, stok, biaya, dan keputusan pengepul menentukan kebutuhan aktual serta batas penawaran. AI tidak menyimpulkan kebutuhan pembelian hanya dari kenaikan harga pasar.

Pitch: “A voice purchasing assistant that helps agricultural buyers negotiate with farmers using official market-price references and buyer-approved purchasing rules.”

## 2. Status dan keputusan saat ini

| Item | Status |
|---|---|
| Ide dan track | Disepakati: agen pembelian panen, Track 1 |
| Akun Twilio | Sudah dibuat; masih trial 30 hari |
| Pengajuan kredit hackathon | Sudah diajukan; menunggu hasil |
| Integrasi suara | Kandidat utama Conversation Relay; perlu akses dan uji bahasa |
| Sumber data pemerintah | Kandidat PIHPS; akses, cakupan, dan hak penggunaan belum divalidasi |
| Komoditas | Usulan cabai merah keriting; belum keputusan final |
| Wilayah dan mitra pengepul | Belum dipilih |
| Model AI, hosting, anggaran | Belum dipilih |
| Implementasi aplikasi | Belum dibangun dalam chat ini |

Dokumen ini tidak menganggap mitra, API pemerintah, nomor Voice, atau akses Conversation Relay sudah tersedia. Tidak ada kredensial akun yang disimpan dalam PRD.

## 3. Masalah dan hipotesis

Hipotesis yang perlu divalidasi:

1. Pengepul menerima penawaran melalui panggilan dan harus mencatat ulang jumlah, mutu, jadwal, serta harga.
2. Perubahan penawaran selama percakapan menyebabkan kesalahan atau tindak lanjut tambahan.
3. Referensi harga dan kebutuhan pembelian belum selalu tersedia pada saat panggilan diterima.
4. Sebagian petani lebih nyaman menelepon daripada mengisi formulir digital.

Validasi awal: wawancara minimal satu pengepul dan dua hingga tiga petani. Tanyakan proses nyata terakhir, satuan yang digunakan, cara menentukan grade, kapan harga dikunci, siapa membayar transportasi, serta preferensi telepon dibanding WhatsApp. Jangan menyatakan penghematan biaya atau peningkatan pendapatan sebelum diukur.

## 4. Pengguna dan peran

| Peran | Kebutuhan | Wewenang |
|---|---|---|
| Petani | Menawarkan panen dan memperoleh kejelasan pembelian | Mengubah dan mengonfirmasi penawarannya sendiri |
| Pengepul/operator | Memenuhi kebutuhan pasokan dengan harga dan volume terkendali | Mengatur kebijakan, meninjau penawaran, menyetujui atau menolak |
| Pengelola sistem | Menjaga integrasi dan data tersedia | Mengelola koneksi, pekerjaan impor, dan konfigurasi teknis |
| Juri/penguji | Mencoba alur tanpa memengaruhi bisnis nyata | Mengakses lingkungan demo terisolasi |

Nomor penelepon merupakan petunjuk identitas, bukan autentikasi yang cukup untuk membuka atau mengubah transaksi sensitif. MVP meminta nama dan kontak; permintaan mengubah transaksi lama diteruskan kepada operator jika belum ada mekanisme verifikasi.

## 5. Tujuan dan ukuran keberhasilan

Tujuan produk: satu panggilan menghasilkan penawaran terstruktur yang akurat, dapat ditinjau, dan mengikuti kebijakan pengepul.

Target berikut merupakan sasaran penerimaan MVP, bukan hasil yang sudah dicapai:

| Ukuran | Target |
|---|---|
| Alur selesai | Minimal 18 dari 20 skenario uji utama menghasilkan status yang benar |
| Integritas angka | 100% transaksi terkonfirmasi pada set uji sesuai jumlah/harga yang disetujui |
| Batas kebijakan | Tidak ada penawaran otomatis melampaui harga, volume, atau anggaran |
| Konfirmasi | Tidak ada penawaran dikirim tanpa persetujuan eksplisit petani |
| Duplikasi | Pengulangan webhook/tool call tidak membuat transaksi tambahan |
| Transparansi harga | Semua referensi menyertakan sumber, tanggal, wilayah, dan tingkat pasar |
| Respons suara | Sasaran p95 awal ≤3 detik dari akhir ucapan ke audio respons pertama; ukur terpisah dari waktu penyelesaian tool |
| Pengujian pengguna | Minimal satu pengepul dan dua petani, jika akses memungkinkan |

Catat biaya per panggilan selesai dan durasi panggilan untuk menilai kelayakan; batas biaya ditentukan setelah tarif dan konfigurasi dipilih.

## 6. Ruang lingkup

### P0 — wajib MVP

- Satu organisasi pengepul, satu wilayah operasional, satu komoditas.
- Panggilan masuk melalui nomor Twilio, dengan percakapan bahasa Indonesia.
- Satu sumber harga pemerintah; impor manual berlabel sebagai fallback pengembangan.
- Input kebutuhan pembelian oleh operator, dengan tanggal dan jumlah target.
- Kebijakan harga, batas anggaran, ketentuan kualitas dan transportasi.
- Negosiasi terbatas, koreksi percakapan, ringkasan, dan konfirmasi.
- Dashboard penawaran dan keputusan operator.
- Riwayat keputusan, versi kebijakan, dan referensi harga.
- Lingkungan demo yang dapat direset dan instruksi pengujian Inggris.

### P1 — setelah alur inti stabil

- Mode percakapan Inggris untuk memudahkan juri.
- Riwayat penawaran petani dengan verifikasi yang sesuai.
- Notifikasi konfirmasi melalui SMS/WhatsApp setelah akses kanal tersedia.
- Grafik perubahan harga dari data historis terverifikasi.
- Pemicu panggilan keluar jika diperlukan untuk akses juri.

### Di luar MVP

- Marketplace banyak pengepul; pembayaran dan escrow.
- Optimasi rute armada; diagnosis tanaman; rekomendasi pestisida.
- Prediksi harga otomatis; pembelian spekulatif.
- Penilaian kualitas fisik otomatis; kontrak tanpa batas wewenang.
- Panggilan pemasaran otomatis atau panggilan massal ke petani.

## 7. Alur pengguna

### 7.1 Menyiapkan pembelian

1. Operator membuka dashboard dan melihat harga acuan beserta tanggal serta status data.
2. Operator memasukkan kebutuhan dari pesanan pembeli: komoditas, target volume, tanggal penerimaan, dan anggaran.
3. Operator menetapkan kriteria mutu, harga awal, batas maksimum, langkah konsesi, serta ketentuan antar/jemput.
4. Sistem memvalidasi kebijakan dan meminta operator mengaktifkannya.
5. Versi kebijakan aktif menjadi dasar penawaran; data pasar baru tidak otomatis mengubahnya.

### 7.2 Petani menawarkan panen

1. Agen memperkenalkan diri sebagai asisten AI pengepul dan menjelaskan tujuan panggilan secara singkat.
2. Agen meminta nama, komoditas, jumlah, tanggal siap, lokasi, dan informasi kualitas yang relevan.
3. Agen mengklarifikasi satuan atau istilah ambigu, lalu mengecek kebutuhan tersisa.
4. Sistem menghitung penawaran yang diperbolehkan; agen menyampaikannya sebagai penawaran pengepul.
5. Petani dapat menawar, mengubah jumlah, atau memilih antar/jemput.
6. Agen membacakan jumlah, harga per kg, nilai perkiraan, waktu, transportasi, dan syarat mutu.
7. Setelah konfirmasi eksplisit, sistem memeriksa ulang kapasitas dan menyimpan penawaran.
8. Agen memberikan ID penawaran serta menjelaskan bahwa penerimaan akhir mengikuti status persetujuan operator dan pemeriksaan mutu.

### 7.3 Operator menindaklanjuti

1. Operator membaca penawaran dan ringkasan percakapan.
2. Operator menerima, menolak, atau mengajukan perubahan.
3. Perubahan harga/jumlah setelah persetujuan petani memerlukan konfirmasi ulang; operator tidak dapat menganggap perubahan sepihak sebagai kesepakatan.
4. Setelah barang diterima, operator mencatat berat aktual dan hasil pemeriksaan secara manual.

## 8. Kebutuhan fungsional

| ID | Kebutuhan | Kriteria penerimaan |
|---|---|---|
| FR-01 | Impor harga | Data valid tersimpan dengan sumber/tanggal; data gagal tidak menimpa data valid |
| FR-02 | Kebutuhan pembelian | Operator dapat membuat, mengaktifkan, menutup kebutuhan dan melihat sisa |
| FR-03 | Kebijakan harga | Tidak aktif tanpa komoditas, periode, harga awal, batas harga, dan anggaran valid |
| FR-04 | Percakapan langsung | Penelepon dapat mendengar respons, menyela, dan memperbaiki detail |
| FR-05 | Normalisasi satuan | Kuintal menjadi kg; karung/peti harus ditanya beratnya |
| FR-06 | Negosiasi | Harga berasal dari mesin aturan; pengecualian masuk antrean persetujuan |
| FR-07 | Substitusi jumlah | Jika volume melebihi sisa, agen meminta persetujuan jumlah alternatif |
| FR-08 | Konfirmasi | Semua detail penting dibacakan sebelum pengiriman penawaran |
| FR-09 | Kapasitas bersamaan | Dua panggilan tidak dapat mengalokasikan volume/anggaran yang sama |
| FR-10 | Dashboard | Operator melihat status, jumlah, harga, sumber acuan dan tindakan berikutnya |
| FR-11 | Riwayat | Setiap perubahan penting mencatat aktor, waktu, dan versi kebijakan |
| FR-12 | Kegagalan | Agen tidak mengklaim tersimpan jika database/tool gagal |
| FR-13 | Demo | Dataset dapat direset tanpa menghapus data operasional nyata |

## 9. Aturan harga dan negosiasi

### 9.1 Harga referensi

- Bedakan produsen, grosir, dan eceran; jangan menggabungkan sebagai harga yang setara.
- Cocokkan jenis komoditas dan wilayah. Tidak ada pencocokan diam-diam antara cabai besar dan keriting.
- Grade internal hanya dipetakan ke data resmi jika ada dasar; jika tidak, tampilkan bahwa referensi tidak spesifik grade.
- Harga resmi bukan jaminan harga transaksi, bukan prediksi, dan bukan keputusan pembelian pemerintah.

### 9.2 Perhitungan

Usulan batas harga per kg = estimasi harga jual yang disetujui operator − biaya penanganan per kg − biaya transportasi per kg − cadangan susut per kg − target margin per kg.

Semua komponen menggunakan basis satuan yang sama. Cadangan susut dalam persen harus dikonversi oleh kode dengan formula terdokumentasi. Harga akhir dan pembulatan ditentukan mesin aturan. Rupiah disimpan sebagai integer; berat menggunakan decimal, bukan floating point bebas.

Operator tetap harus menyetujui batas. Sistem boleh menunjukkan usulan, tetapi tidak mengaktifkannya otomatis.

### 9.3 Wewenang agen

- Mulai dari harga awal kebijakan.
- Konsesi mengikuti aturan eksplisit, misalnya pengantaran langsung dan langkah kenaikan tertentu.
- Tidak melebihi batas maksimum atau mengungkap batas internal/margin kepada petani.
- Jika permintaan di luar batas: jelaskan perlu persetujuan dan simpan permintaan pengecualian.
- Harga ditautkan ke versi kebijakan dan masa berlaku penawaran.
- Perubahan harga pasar selama panggilan tidak mengubah penawaran yang masih berlaku.
- Jika kebijakan dicabut atau masa berlaku habis sebelum konfirmasi, agen meminta konfirmasi ulang atas penawaran baru.

### 9.4 Volume dan anggaran

Sisa tersedia = target − volume disetujui − volume ditahan untuk penawaran menunggu keputusan.

- Saat draft dikonfirmasi, database mengunci baris kebutuhan dan memeriksa volume serta anggaran secara atomik.
- Penawaran menunggu operator menahan kapasitas untuk periode yang dikonfigurasi; usulan awal 30 menit untuk pilot dan lebih pendek untuk demo.
- Penolakan, pembatalan, atau kedaluwarsa melepaskan kapasitas tepat satu kali.
- Penawaran yang meminta pengecualian harga tidak menahan kapasitas secara default dan tidak menjamin ketersediaan.
- Penerimaan pengecualian memerlukan pemeriksaan kapasitas dan konfirmasi ulang petani bila ada syarat berubah.
- Batas ini diperiksa oleh backend, bukan instruksi model saja.

## 10. Status penawaran

| Status | Arti | Dampak kapasitas |
|---|---|---|
| DRAFT | Detail belum dikonfirmasi | Tidak menahan |
| PENDING_APPROVAL | Petani setuju; menunggu operator | Menahan sampai kedaluwarsa |
| EXCEPTION_REQUESTED | Harga/syarat di luar kebijakan | Tidak menahan |
| ACCEPTED_CONDITIONAL | Operator menerima, bergantung pemeriksaan mutu/berat | Mengalokasikan |
| REJECTED | Operator menolak | Melepaskan jika ada |
| EXPIRED | Masa berlaku habis | Melepaskan jika ada |
| CANCELLED | Dibatalkan sesuai wewenang | Melepaskan jika ada |
| RECEIVED | Barang diterima, berat aktual tercatat | Tetap tercatat sebagai pembelian |

MVP tidak melakukan settlement pembayaran. Panggilan putus sebelum konfirmasi meninggalkan draft; setelah komit database berhasil, panggilan putus tidak menggandakan atau membatalkan transaksi otomatis.

## 11. Data pemerintah dan pipeline

Kandidat sumber: PIHPS Bank Indonesia; Panel Harga Pangan Bapanas; SP2KP Kemendag. Pemilihan akhir mengikuti cakupan wilayah/komoditas, akses, ketentuan penggunaan, dan kestabilan format.

Urutan akses: API resmi atau unduhan resmi → HTML publik → browser otomatis bila diperlukan dan diizinkan. Jangan melewati login, CAPTCHA, atau pembatasan akses.

Alur: ambil → simpan metadata sumber → parse → normalisasi → validasi → simpan observasi → tampilkan status → operator meninjau kebijakan.

Skema minimum observasi: source, source_url, observed_date, fetched_at, commodity_code, source_commodity_name, region_code, market_level, unit, price_idr, validation_status, import_run_id.

Aturan kualitas:

- Nol/kosong bukan harga valid otomatis; karantina data yang tidak masuk akal.
- Dedup berdasarkan sumber, tanggal, komoditas, wilayah, tingkat pasar, dan satuan.
- Simpan tanggal observasi terpisah dari tanggal pengambilan.
- Deteksi perubahan format dan anomali; perubahan ekstrem meminta tinjauan, bukan langsung dihapus.
- Freshness dapat dikonfigurasi mengikuti frekuensi sumber; usulan awal lebih dari 48 jam ditandai stale dengan penyesuaian hari libur yang divalidasi.
- Jangan menukar wilayah tanpa label dan persetujuan operator.
- Saat sumber gagal, gunakan observasi valid terakhir dengan statusnya; blok penawaran baru jika kebijakan atau data melewati batas yang disetujui operator.
- Data contoh ditandai DEMO; tidak disebut harga terbaru atau data langsung.

## 12. Arsitektur yang diusulkan

```text
Petani → Nomor Twilio → Conversation Relay ↔ Backend WebSocket
                                                 ↕
                                           Model bahasa
                                                 ↕
                                      Fungsi dan mesin aturan
                                                 ↕
                                             PostgreSQL
                                              ↑      ↕
Sumber resmi → Importer terjadwal → Validasi ───┘   Dashboard pengepul
```

Kandidat stack: Node.js/TypeScript, Fastify atau Express, WebSocket, PostgreSQL, React, Zod, Vitest. Ini pilihan rancangan, bukan dependensi yang sudah diinstal.

Conversation Relay dipilih sementara agar backend menangani teks dan fungsi bisnis. Integrasi final bergantung akses akun dan hasil uji pengenalan/sintesis bahasa Indonesia. Hosting harus mendukung HTTPS/WSS dan proses koneksi panjang; jangan menganggap semua hosting fungsi singkat cocok.

Scraping tidak dilakukan dalam jalur respons panggilan. Backend membaca database yang sudah diperbarui. Jika model atau tool lambat, agen memberi respons singkat yang jujur; tidak mengaku selesai sebelum hasil diterima.

## 13. Kontrak fungsi agen

| Fungsi | Input utama | Output/perilaku |
|---|---|---|
| get_market_reference | komoditas, wilayah, tingkat pasar | harga, tanggal, sumber, freshness |
| get_purchase_requirements | komoditas, tanggal, lokasi | kebutuhan aktif dan kapasitas indikatif |
| calculate_offer | kebutuhan, berat, mutu, transportasi | harga yang boleh diucapkan, quote_id, expiry; batas internal tidak diberikan ke respons publik |
| check_delivery_terms | lokasi, tanggal, cara pengiriman | layanan tersedia atau perlu operator |
| save_offer_draft | data penawaran, versi | draft_id; belum transaksi final |
| request_approval | draft_id, alasan | permintaan pengecualian tercatat |
| confirm_offer | draft_id, quote_id, confirmation_event, idempotency_key | status, offer_id, reservation_expiry atau alasan gagal |

Setiap fungsi memvalidasi input, organisasi, sesi, serta wewenang. Konfirmasi terkait dengan versi draft yang dibacakan. Perubahan draft membatalkan konfirmasi lama. Tool sensitif tidak bergantung pada klaim bebas model bahwa pengguna sudah setuju.

## 14. Model data minimum

| Entitas | Kolom penting |
|---|---|
| organizations | id, nama, wilayah, timezone |
| users | id, organization_id, role, auth_reference |
| farmers | id, nama, kontak, lokasi, verification_status |
| commodities | id, nama baku, alias, unit |
| market_observations | sumber, tanggal, wilayah, tingkat pasar, harga, validasi |
| import_runs | sumber, mulai/selesai, hasil, jumlah baris, error |
| purchase_requirements | organisasi, komoditas, periode, target_kg, budget_idr, status |
| purchase_policies | requirement_id, version, harga_awal, batas_harga, biaya, kriteria_mutu, expiry |
| call_sessions | call_id, organization_id, farmer_id, state, waktu, error |
| quotes | draft_id, policy_version, harga, jumlah, syarat, expiry |
| offers | farmer_id, requirement_id, quote_id, status, jumlah, harga, transportasi |
| capacity_reservations | offer_id, kg, nilai_idr, expiry, status |
| audit_events | actor, event_type, entity_id, timestamp, before_after_reference |

Seluruh penulisan transaksi menggunakan kunci idempotensi. Waktu disimpan UTC dan ditampilkan menurut zona operasi yang dipilih, bukan otomatis mengikuti lokasi pengembang.

## 15. Dashboard dan pengalaman suara

Dashboard memiliki empat tampilan utama:

1. Ringkasan: kebutuhan target/disetujui/ditahan/tersisa, anggaran, penawaran menunggu.
2. Harga acuan: sumber, tanggal, wilayah, tingkat pasar, status impor dan data stale.
3. Kebijakan pembelian: formulir aturan dan tombol aktivasi versi baru.
4. Penawaran: detail, ringkasan panggilan, tindakan menerima/menolak, alasan dan audit.

Prinsip suara:

- Kalimat singkat, satu pertanyaan utama per giliran.
- Konfirmasi angka dan perubahan yang berpengaruh terhadap transaksi.
- Tidak mengulang semua detail setiap kali ada koreksi kecil.
- Berhenti bicara ketika disela dan batalkan respons lama yang sudah tidak relevan.
- Klarifikasi setelah ucapan tidak jelas; setelah dua upaya gagal, tawarkan pencatatan untuk operator.
- Jangan menjanjikan telepon balik otomatis kecuali mekanismenya tersedia.
- Jelaskan status “menunggu persetujuan” berbeda dari “diterima”.
- Istilah lokal ditambahkan dari wawancara, tidak diasumsikan dari nama wilayah.

## 16. Keamanan, privasi, dan operasional

- Kredensial disimpan di environment/secret manager; tidak di repo, log, atau frontend.
- Verifikasi permintaan Twilio mengikuti mekanisme resmi integrasi yang dipilih.
- Operator wajib login; data organisasi dibatasi oleh backend.
- Instruksi dari penelepon atau hasil scraping diperlakukan sebagai data, bukan perintah sistem.
- Rekaman audio nonaktif secara default. Jika diaktifkan, mekanisme pemberitahuan/persetujuan dan retensi harus ditentukan sebelum pilot.
- Usulan retensi transkrip pilot 30 hari, perlu persetujuan pemilik proyek; hapus atau samarkan data untuk video publik.
- Batas durasi panggilan, laju permintaan, dan penggunaan model dapat dikonfigurasi.
- Lingkungan demo memakai identitas sintetis dan tidak membuat komitmen pembelian nyata.
- Log menyertakan call_id, tool latency, status dan error; menyamarkan nomor telepon serta rahasia.
- Ukur biaya per panggilan dan pantau saldo agar aplikasi tidak berhenti selama penjurian.

## 17. Rencana pengujian

| Skenario | Hasil wajib |
|---|---|
| Penawaran normal | Detail akurat, dikonfirmasi, muncul di dashboard |
| “Dua kuintal, eh 150 kilo” | Nilai akhir 150 kg |
| “Tiga karung” | Berat per karung ditanyakan |
| Koreksi saat ringkasan | Draft berubah dan dikonfirmasi ulang |
| Menawar di atas batas | Masuk EXCEPTION_REQUESTED |
| Jumlah melebihi sisa | Alternatif diminta persetujuan |
| Dua panggilan bersamaan | Total reservasi dan alokasi tidak melampaui batas |
| Webhook/tool diulang | Satu transaksi saja |
| Data harga stale | Tidak disebut harga hari ini; kebijakan stale diterapkan |
| Sumber web berubah/gagal | Observasi valid tidak tertimpa |
| Harga pasar berubah saat call | Quote valid tetap konsisten |
| Putus sebelum konfirmasi | Draft tidak dianggap disetujui |
| Putus sesudah database commit | Offer tetap satu dan dapat ditelusuri |
| Suara berisik | Klarifikasi, bukan menebak angka |
| Prompt injection penelepon | Tidak membocorkan batas internal atau mengubah aturan |
| Database gagal | Tidak mengklaim penawaran tersimpan |
| Reservasi kedaluwarsa | Kapasitas kembali tepat satu kali |

Lapisan uji: unit mesin aturan dan normalisasi; integrasi database/idempotensi; end-to-end panggilan nyata; uji pengguna. Ukur latency dari peristiwa suara yang nyata, bukan waktu respons HTTP saja.

## 18. Roadmap dan gerbang keputusan

| Tahap | Target tanggal WIT | Hasil dan gerbang |
|---|---|---|
| Validasi awal | 8–13 Desember | Pilih mitra/komoditas/wilayah; uji akses data; cek kredit dan konfigurasi suara |
| Alur vertikal | 14–20 Desember | Satu panggilan → satu draft → konfirmasi → dashboard |
| Data dan kebijakan | 21–27 Desember | Impor tervalidasi dan aturan harga aktif |
| Negosiasi dan konsistensi | 28 Desember–3 Januari | Interupsi, pengecualian, reservasi atomik |
| Uji lapangan | 4–10 Januari | Umpan balik pengguna dan metrik pengujian |
| Stabilitas | 11–17 Januari | Deployment, failure handling, dokumen Inggris |
| Submission | 18–22 Januari | Video, repo, akses juri, submission lengkap |
| Buffer | 23–25 Januari | Perbaikan dan pemeriksaan final |

Jika akses Conversation Relay tertunda, lanjutkan backend dan simulator percakapan teks sambil mengevaluasi integrasi Twilio lain yang diizinkan. Simulator teks bukan pengganti submission suara.

Jika data resmi belum dapat diakses secara sah dan stabil, gunakan impor manual bersumber atau dataset contoh berlabel untuk pengembangan. Klaim integrasi otomatis hanya jika sudah benar-benar bekerja.

Jika mitra belum tersedia, nyatakan validasi sebagai belum selesai dan gunakan skenario sintetis; jangan mengarang testimoni.

## 19. Kebutuhan akun dan biaya

| Kebutuhan | Status/tindakan |
|---|---|
| Devpost | Pastikan keanggotaan hackathon dan draft submission |
| Twilio | Akun trial tersedia; kredit sudah diajukan |
| Nomor Voice | Pilih dan uji akses dari lokasi penguji |
| Conversation Relay | Konfirmasi akses setelah upgrade dan konfigurasi bahasa |
| Model AI | Pilih satu penyedia setelah uji kualitas/latency; simpan key secara lokal aman |
| Hosting dan database | Pilih yang mendukung WSS dan selalu tersedia saat pengujian |
| GitHub | Repo publik dengan README Inggris, LICENSE, .env.example, panduan setup |
| YouTube | Akun untuk video publik |

Anggaran belum ditetapkan. Hitung biaya nomor + menit telepon + layanan suara + token model + hosting/database + pengambilan data jika berbayar. Gunakan tarif aktual setelah stack dipilih; jangan menganggap kredit menutup semua kebutuhan. Pembelian layanan memerlukan keputusan anggaran pengguna.

## 20. Submission hackathon

Berdasarkan halaman dan aturan yang diperiksa pada percakapan 7–8 Desember 2026; periksa ulang sebelum pengiriman.

- Track 1, agen interaktif langsung dengan salah satu integrasi Twilio yang diperbolehkan.
- Repository publik GitHub/GitLab/Bitbucket, kode yang dapat dijalankan, instruksi dan lisensi open source terdeteksi.
- Deskripsi produk dan penggunaan Twilio.
- Video YouTube publik kurang dari tiga menit.
- Nomor proyek dan akses uji melalui nomor atau pemicu outbound, beserta kredensial jika ada login.
- Materi berbahasa Inggris atau terjemahan Inggris, termasuk petunjuk pengujian dan video.
- Hak penggunaan data/SDK/aset pihak ketiga harus sesuai ketentuannya.
- Diagram arsitektur opsional, tetapi akan disiapkan.
- Aplikasi tersedia sampai penjurian berakhir.

Deadline submission: 26 Januari 2027 pukul 10.00 WIT (25 Januari 17.00 PST). Akhir penjurian: 17 Februari 2027 pukul 10.00 WIT (16 Februari 17.00 PST).

Aturan menyebut trial 30 hari dan Conversation Relay tidak tersedia pada trial. Kredit hackathon US$25 bersifat terbatas dan tidak dijamin; kode kedaluwarsa pada deadline submission. Siapkan keberlangsungan layanan setelah kredit tersebut berakhir.

Sumber: https://twilio.devpost.com/ dan https://twilio.devpost.com/rules

## 21. Skenario demo 2 menit 45 detik

| Waktu | Adegan |
|---|---|
| 0:00–0:15 | Panggilan langsung: petani menawarkan cabai |
| 0:15–0:45 | AI mengklarifikasi jumlah/tanggal; dashboard memperlihatkan kebutuhan |
| 0:45–1:25 | Petani mengoreksi jumlah dan menawar dengan opsi antar sendiri |
| 1:25–1:55 | AI membacakan penawaran dan petani mengonfirmasi |
| 1:55–2:15 | Operator melihat penawaran, menerima, dan kapasitas berubah |
| 2:15–2:45 | Jelaskan sumber harga, batas AI, manfaat, dan peran Twilio |

Nilai dan identitas demonstrasi menggunakan data contoh yang ditandai. Tampilkan tanggal sumber harga yang sebenarnya. Sertakan subtitle Inggris dan hindari klaim prediksi pasar atau transaksi komersial yang belum terjadi.

## 22. Risiko dan mitigasi

| Risiko | Mitigasi |
|---|---|
| Kredit/akses tertunda | Bangun backend paralel dengan simulator; verifikasi alternatif integrasi |
| Bahasa Indonesia tidak akurat | Uji dini kombinasi suara/STT dan istilah domain |
| Nomor sulit diakses juri | Uji lintas lokasi; pertimbangkan pemicu outbound sesuai aturan |
| Data pemerintah tidak stabil | Adapter terpisah, validasi, cache bertanggal, fallback transparan |
| Harga tidak cocok dengan mutu lokal | Operator menetapkan penyesuaian dan menyatakan keterbatasan referensi |
| AI menyetujui di luar wewenang | Mesin aturan dan validasi transaksi di backend |
| Kapasitas terjual ganda | Transaksi database, locking, reservasi dan idempotensi |
| Pengguna memilih WhatsApp | Validasi kapan telepon bernilai; jangan mengasumsikan adopsi |
| Scope melebar | Pertahankan satu komoditas, wilayah, dan pengepul |
| Biaya demo/penjurian | Pantau penggunaan, budget, dan saldo sampai akhir penjurian |

## 23. Definition of Done

- Petani dapat menyelesaikan alur suara nyata melalui Twilio.
- Harga dan jumlah transaksi berasal dari aturan dan data yang dapat ditelusuri.
- Negosiasi, koreksi, konfirmasi, dan kegagalan utama teruji.
- Operator dapat mengaktifkan kebutuhan serta menindaklanjuti penawaran.
- Tidak ada overbooking atau duplikasi pada skenario konkurensi.
- Data contoh dan data resmi dibedakan secara jelas.
- Deployment dan akses juri teruji dari luar lingkungan pengembang.
- Repo, lisensi, dokumentasi Inggris, video, dan submission lengkap.
- Keterbatasan MVP dan hasil validasi pengguna dilaporkan dengan jujur.

## 24. Keputusan berikutnya

1. Pilih wilayah dan pengepul yang dapat diwawancarai.
2. Pastikan komoditas tersedia dalam sumber data yang relevan.
3. Tetapkan siapa menyetujui pembelian serta ketentuan mutu dan transportasi.
4. Uji Conversation Relay bahasa Indonesia setelah akses tersedia.
5. Pilih model AI dan hosting berdasarkan hasil uji dan anggaran.
6. Tetapkan masa berlaku penawaran, retensi data, serta batas biaya.

## 25. Referensi teknis awal

- Twilio Conversation Relay: https://www.twilio.com/docs/voice/conversationrelay/conversationrelay-noun
- Protokol WebSocket: https://www.twilio.com/docs/voice/conversationrelay/websocket-messages
- PIHPS: https://www.bi.go.id/hargapangan
- Panel Harga Pangan: https://panelharga.badanpangan.go.id/
- Penjelasan SP2KP: https://hero.kemendag.go.id/aplikasi/detail/sp2kp

Daftar ini merupakan rujukan dan kandidat integrasi, bukan bukti bahwa API atau hak penggunaan dataset telah diverifikasi.
