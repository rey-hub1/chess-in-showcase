# chess.in

Arena catur untuk melatih langkahmu melawan **Stockfish 18**. Seluruh permainan dan engine berjalan lokal di browser, tanpa akun atau server game.

[Coba chess.in](https://reyno-chess-in.vercel.app/)

## Mulai

Gunakan Node.js 22.13 atau lebih baru agar perintah pengujian juga bisa dijalankan.

```bash
npm ci
npm run dev
```

Buka [localhost:3001](http://localhost:3001). `npm ci` otomatis menyalin Stockfish WASM single-thread ke `public/engine/`.

```bash
npm run build   # verifikasi TypeScript dan build produksi
npm test        # uji pemulihan sesi dan tinjauan partai
npm start       # jalankan build produksi pada port 3001
```

## Bermain

- Kamu memegang **putih**. Klik bidak lalu tujuan, atau seret bidak. Titik menandai langkah legal.
- **Santai / Serius / Brutal** mengatur level Stockfish (skill 4 / 11 / 20).
- **Intip langkah**: pilih atau tahan bidak, lalu arahkan ke tujuan legal. Panah emas memperlihatkan balasan Stockfish. Jika kamu memilih posisi yang sama, balasan itu yang dimainkan.
- **Urungkan** mengembalikan satu giliran ke langkah putih sebelumnya, termasuk saat Stockfish sedang berpikir.
- **Balik papan** mengubah orientasi tampilan; kamu tetap bermain putih.
- **Mode fokus** memperbesar papan dan menyembunyikan panel latihan. Di ponsel mendatar, kontrol berada di samping papan. Pilih **Keluar fokus** atau tekan Esc saat tidak ada pilihan aktif untuk kembali tanpa mengubah partai.
- Bidak Stockfish bergeser dari kotak asalnya saat membalas. Jika pengaturan perangkat mengurangi gerakan, posisi langsung berubah tanpa animasi.
- **Game baru** meminta konfirmasi saat sudah ada langkah.
- Langkah, orientasi papan, tingkat kesulitan, dan pengaturan Intip tersimpan otomatis di browser ini. Muat ulang untuk melanjutkan, termasuk jika Stockfish belum sempat membalas. Jika penyimpanan browser diblokir, permainan tetap bisa dimainkan dan diunduh sebagai PGN.
- Promosi pion menyediakan pilihan menteri, benteng, gajah, dan kuda.
- **Jejak langkah**: klik notasi untuk meninjau posisi setelah langkah tersebut, atau **Tinjau partai** untuk memutar dari awal. Posisi bermain tidak berubah. **Unduh PGN** mengekspor partai beserta hasilnya.
- Saat papan masih kosong, **Partai contoh** membuka Opera Game langsung di pemutar. Pilih notasi atau **Momen penting** untuk melompat ke skak, tangkapan, rokade, dan promosi. Keterangan di bawah papan menjelaskan perubahan posisi. Di pemutar, panah kiri/kanan berpindah langkah; Home dan End menuju awal dan akhir.
- Keyboard: panah untuk pindah kotak, Enter/Spasi untuk memilih dan melangkah, Esc untuk membatalkan pilihan.

Bar di kiri papan menunjukkan evaluasi dari sudut pandang putih. Nilai positif memihak putih; nilai awal belum tersedia. Saat Intip aktif, bar mengikuti posisi kandidat, lalu kembali ke evaluasi posisi permainan.

Waktu pencarian engine bergantung pada tingkat kesulitan. Balasan biasa mendapat 180, 300, atau 550 ms. Intip langkah mendapat 80, 100, atau 150 ms. Posisi sulit bisa dianalisis lebih dangkal dalam waktu yang sama.

## Animasi 3D

**Animasi 3D** di navigasi membuka dialog untuk memuat link partai publik Chess.com, menempel PGN, atau membuka file `.pgn`. Partai dapat diputar ulang langkah demi langkah pada papan. Untuk partai yang memiliki pemenang, animasi 3D memutar film singkat. Jika partai berakhir tanpa skakmat, pilih untuk mempertahankan akhir aslinya atau membiarkan Stockfish melanjutkannya.

- Partai yang berakhir karena menyerah atau kehabisan waktu bisa dilanjutkan Stockfish sampai skakmat. Langkah lanjutan diberi label **LANJUTAN STOCKFISH**, dan kartu akhir menyebut langkah asli terakhir. Pilihan **Seperti aslinya** cukup menumbangkan raja.
- Setelah partai di arena berakhir skakmat, tombol **Putar animasi 3D** muncul di kartu status. Permainan di arena tidak hilang saat animasi ditutup.
- Tekan Spasi untuk putar atau jeda, panah kiri atau kanan untuk melompat 5 detik, M untuk suara, dan Esc untuk menutup. Mode reduced motion menghilangkan kilat, guncangan, dan pecahan.
- Semua geometri, tekstur, dan suara dibuat prosedural di browser dengan three.js, dimuat hanya saat animasi dibuka.

## Struktur

- `app/page.tsx`: permainan, preview, dialog, kontrol, riwayat, dan PGN.
- `app/globals.css`: desain krem/hijau, papan responsif, dan reduced motion.
- `components/Chessboard.tsx`: koordinat, panah, perpindahan bidak, pointer, dan keyboard. Bentuk bidak SVG dipakai bersama dari `components/PieceGlyph.tsx`.
- `components/Icon.tsx`: ikon kontrol bersama.
- `lib/engine.ts`: Worker, protokol UCI, antrean dan pembatalan pencarian; `createSideEngine` untuk worker terpisah.
- `lib/cinema/`: parsing PGN, lanjutan Stockfish sampai mat, dan sutradara film (fungsi murni dari waktu).
- `components/cinema/`: pemutar, dialog PGN, teks film, suara, dan panggung WebGL (`stage/`).
- `scripts/copy-engine.mjs`: memilih dan menyalin build single-thread dari package Stockfish.

Detail implementasi dan pemeriksaan regresi: [context/gameplay.md](context/gameplay.md) dan [context/cinema.md](context/cinema.md).

Tes sesi memakai runner bawaan Node.js. Verifikasi interaksi dengan build dan pemeriksaan browser. Tidak perlu header COOP/COEP karena engine tetap single-thread.

Link Chess.com membutuhkan koneksi internet dan akses ke layanan Chess.com; jika akses dibatasi atau partainya tidak ada di arsip publik, gunakan ekspor PGN dari Chess.com. Partai seri tetap dapat diputar ulang di papan, tetapi animasi skakmat membutuhkan pemenang.

## Tampilan

![Tampilan chess.in 1](screenshots/tampilan-1.webp)

## Lisensi

Kode sumber proyek ini memakai [lisensi MIT](LICENSE). [Stockfish](https://github.com/official-stockfish/Stockfish), yang dipasang terpisah sebagai dependensi, berlisensi GPL-3.0.
