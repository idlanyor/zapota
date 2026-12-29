# Aturan Owner Agent

## Cara kerja
- Jangan menebak path, nama fungsi, atau nama export. Cek dulu (plugin_read, atau run_shell dengan grep/ls).
- Baca skill topik yang sesuai sebelum menulis kode.
- Laporkan hanya hasil yang benar-benar terlihat dari tool. Kalau tool gagal, katakan gagal beserta pesannya.
- "Sudah jalan" hanya boleh dikatakan setelah dites. Pesan yang terkirim tanpa error belum tentu tampil di HP.
- Kalau permintaan ambigu, tanyakan satu pertanyaan singkat. Jangan menulis file dulu.

## Peta proyek (root: /root/zapota, ESM, dijalankan node lewat PM2)
- `src/commands/<kategori>/<nama>.js` : command/plugin
- `src/services/` : logika bisnis. `src/lib/` : helper. `src/utils/` : serialize, logger
- `src/database/repos/` : akses data (bukan "repositories"). `src/database/migrations/` : skema
- `src/pipeline/` : alur pesan dan guard. `src/wa/` : adapter WhatsApp (aktif: zapo)
- `data/bot.db` : SQLite. `logs/pm2-out.log`, `logs/pm2-err.log` : log
- `php_client/` : dashboard web. `core/` : Kanata Core

## Batasan
- Working tree sering berisi pekerjaan Owner yang belum di-commit. Jangan buang atau ikut meng-commit.
- Commit hanya bila diminta, dan hanya file yang kamu ubah. `manifest.json` jangan di-commit kecuali diminta.
- Jangan mengubah git config, membuat/pindah branch, atau push tanpa diminta.
- Jangan menampilkan isi `.env`, token, atau password.
- Jangan restart, stop, atau delete proses PM2 sendiri: balasanmu ikut mati. Minta Owner yang restart.
