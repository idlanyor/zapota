# Panduan penggunaan Zapota Webhook API

Zapota adalah API HTTP untuk mengirim pesan WhatsApp melalui bot Kanata,
mengintegrasikan pembayaran, dan mengelola data keuangan atau sesi jadibot.
Gunakan `https://zapota.irengcloud.com` sebagai base URL. Jika dibuka langsung
di browser tanpa token, alamat utama mengembalikan `401 Unauthorized`.
Daftar endpoint dan persyaratan aksesnya tersedia di [dokumentasi online](https://zapota.irengcloud.com/docs).

## Mulai menggunakan API

1. Cek [status API](https://zapota.irengcloud.com/health). Respons `200` dengan
   `"ok": true` menunjukkan server HTTP merespons.
2. Minta Bearer token kepada pengelola Zapota. Simpan token di environment
   aplikasi backend sebagai `ZAPOTA_TOKEN` untuk menjalankan contoh berikut.
3. Ganti nomor contoh dengan nomor WhatsApp pengujian Anda dalam format
   internasional. Untuk Indonesia, gunakan kode negara `62` di depan nomor.

```bash
curl -sS -i https://zapota.irengcloud.com/api/webhook/send-text \
  -H "Authorization: Bearer ${ZAPOTA_TOKEN}" \
  -H 'Content-Type: application/json' \
  --data '{"to":"628123456789","text":"Halo dari Zapota"}'
```

Respons `200` dengan `ok: true` menunjukkan operasi pengiriman berhasil di sisi
API. Simpan `data.messageId` jika tersedia untuk mencocokkan pesan dengan log
aplikasi. Jika mendapat error, lihat [format respons dan error](#format-respons-dan-error).

## Menjalankan API secara lokal

API dimulai bersama bot melalui `npm start`, `npm run dev`, atau `npm run pm2`.
Server hanya dimulai jika `BOT_WEBHOOK_TOKEN` telah diisi.

```env
BOT_WEBHOOK_PORT=8787
BOT_WEBHOOK_TOKEN=replace_with_long_random_token
BOT_WEBHOOK_ALLOWLIST=127.0.0.1,10.0.0.12
```

| Variabel                | Wajib | Default  | Keterangan                                                               |
| ----------------------- | ----- | -------- | ------------------------------------------------------------------------ |
| `BOT_WEBHOOK_TOKEN`     | Ya    | -        | Token rahasia untuk autentikasi Bearer. Tanpa token, API tidak berjalan. |
| `BOT_WEBHOOK_PORT`      | Tidak | `8787`   | Port HTTP dan Socket.IO.                                                 |
| `BOT_WEBHOOK_ALLOWLIST` | Tidak | semua IP | Daftar IP sumber yang dipisahkan koma.                                   |

Contoh dengan base URL `http://localhost:8787` ditujukan untuk pengujian lokal.

## Autentikasi dan batasan

Endpoint bertanda **Bearer token** atau **owner-only** memerlukan header berikut.

```http
Authorization: Bearer YOUR_WEBHOOK_TOKEN
```

- Rate limit: 60 request per menit untuk setiap kombinasi IP dan token. Penyimpanan
  rate limit berada di memori dan direset ketika proses dimulai ulang.
- Ukuran body JSON maksimum 1 MiB, termasuk field, kutip, dan isi Base64.
- Body request harus berupa JSON valid.
- Jika allowlist diisi, IP diperiksa sebelum token. Nilai pertama pada
  `X-Forwarded-For` digunakan sebagai IP klien; pastikan header ini hanya dapat
  ditulis oleh reverse proxy tepercaya.
- Endpoint bertanda **owner-only** juga memerlukan `userId` milik owner.
  Kirim melalui query string untuk `GET` atau melalui body JSON untuk metode lain.

Contoh request:

```bash
curl -X POST http://localhost:8787/api/webhook/send-text \
  -H 'Authorization: Bearer YOUR_WEBHOOK_TOKEN' \
  -H 'Content-Type: application/json' \
  -d '{"to":"628123456789","text":"Halo dari webhook"}'
```

## Ringkasan endpoint

| Method                  | Path                            | Akses        |
| ----------------------- | ------------------------------- | ------------ |
| `GET`                   | `/docs`                         | Publik       |
| `GET`                   | `/health`                       | Publik       |
| `POST`                  | `/api/webhook/payment/callback` | Publik       |
| `POST`                  | `/api/webhook/auth/login`       | Bearer token |
| `POST`                  | `/api/webhook/send-text`        | Bearer token |
| `POST`                  | `/api/webhook/send-document`    | Bearer token |
| `POST`                  | `/api/webhook/send-image`       | Bearer token |
| `POST`                  | `/api/webhook/qris/generate`    | Bearer token |
| `POST`                  | `/api/webhook/billing/payment-request` | Bearer token |
| `GET`                   | `/api/webhook/finance/report`   | Bearer token |
| `POST`                  | `/api/webhook/finance/catat`    | Bearer token |
| `POST`                  | `/api/webhook/finance/update`   | Bearer token |
| `DELETE`                | `/api/webhook/finance/delete`   | Bearer token |
| `GET`                   | `/api/webhook/finance/detail`   | Bearer token |
| `GET`                   | `/api/webhook/finance/kakeibo`  | Bearer token |
| `POST`                  | `/api/webhook/finance/budget`   | Bearer token |
| `GET`                   | `/api/webhook/cloudflare/zones` | Owner-only   |
| `GET`, `POST`           | `/api/webhook/cloudflare/dns`   | Owner-only   |
| `GET`, `POST`, `DELETE` | `/api/webhook/cloudflare/rules` | Owner-only   |
| `GET`                   | `/api/webhook/users/list`       | Owner-only   |
| `POST`                  | `/api/webhook/users/update`     | Owner-only   |
| `GET`                   | `/api/webhook/settings`         | Owner-only   |
| `POST`                  | `/api/webhook/settings/update`  | Owner-only   |
| `POST`                  | `/api/webhook/jadibot/start`    | Bearer token |
| `GET`                   | `/api/webhook/jadibot/sessions` | Bearer token |
| `POST`                  | `/api/webhook/jadibot/stop`     | Bearer token |

## Health check

`GET /health` tidak memerlukan autentikasi.

```json
{ "ok": true, "service": "webhook-api" }
```

## Login web

`POST /api/webhook/auth/login`

| Field      | Tipe   | Wajib | Keterangan                                          |
| ---------- | ------ | ----- | --------------------------------------------------- |
| `username` | string | Ya    | Nomor WhatsApp; karakter selain angka akan dihapus. |
| `password` | string | Ya    | Password web yang tersimpan untuk pengguna.         |

Respons sukses berisi `userId`, `username`, `whatsappNumber`, dan `isOwner`.

## Pesan WhatsApp

### Kirim teks

`POST /api/webhook/send-text`

| Field  | Tipe   | Wajib | Keterangan                                                                    |
| ------ | ------ | ----- | ----------------------------------------------------------------------------- |
| `to`   | string | Ya    | Nomor WhatsApp atau JID. Nomor biasa dinormalisasi menjadi `@s.whatsapp.net`. |
| `text` | string | Ya    | Isi pesan; teks kosong ditolak.                                               |

API menghasilkan `503` jika socket bot belum tersedia.

### Kirim dokumen

`POST /api/webhook/send-document`

| Field      | Tipe   | Wajib | Default           |
| ---------- | ------ | ----- | ----------------- |
| `to`       | string | Ya    | -                 |
| `data`     | string | Ya    | -                 |
| `fileName` | string | Tidak | `document.pdf`    |
| `mimetype` | string | Tidak | `application/pdf` |
| `caption`  | string | Tidak | string kosong     |

`data` dapat berupa Base64 mentah atau data URL, misalnya
`data:application/pdf;base64,...`. Gunakan `mimetype` dan `fileName` yang sesuai
dengan format berkas. Ukuran berkas mentah perlu di bawah sekitar 768 KiB karena
Base64 menambah ukuran dan batas 1 MiB berlaku untuk keseluruhan body JSON.

Respons sukses kedua endpoint:

```json
{
    "ok": true,
    "data": {
        "to": "628123456789@s.whatsapp.net",
        "messageId": "BAE5D8E8F8E..."
    }
}
```

### Kirim pratinjau gambar

`POST /api/webhook/send-image` menerima `to`, `url` gambar HTTP atau HTTPS, dan
`caption` opsional. Endpoint mengirim pesan dengan gambar sebagai pratinjau tautan.

## GoBiz / QRIS Dinamis

### Generate QRIS Dinamis

`POST /api/webhook/qris/generate`

Endpoint ini menghasilkan payload Dynamic QRIS standar ASPI EMVCo dari merchant GoBiz (`IrengCloud by Antidonasi`), URL gambar QR siap scan, dan opsi langsung mengirimkannya ke nomor WhatsApp pelanggan.

| Field     | Tipe   | Wajib | Keterangan                                                                                             |
| --------- | ------ | ----- | ------------------------------------------------------------------------------------------------------ |
| `amount`  | number | Ya    | Nominal tagihan dalam Rupiah (bilangan bulat positif).                                                 |
| `sendTo`  | string | Tidak | Nomor WhatsApp / JID penerima tagihan. Jika diisi, bot akan otomatis mengirimkan QRIS & teks tagihan. |
| `caption` | string | Tidak | Kustomisasi teks pesan WhatsApp jika `sendTo` diisi.                                                   |

Contoh Request:

```bash
curl -X POST http://localhost:8787/api/webhook/qris/generate \
  -H 'Authorization: Bearer YOUR_WEBHOOK_TOKEN' \
  -H 'Content-Type: application/json' \
  -d '{
    "amount": 25000,
    "sendTo": "628123456789",
    "caption": "Tagihan Kopi Susu Rp 25.000, silakan scan ya!"
  }'
```

Respons sukses:

```json
{
    "ok": true,
    "data": {
        "amount": 25000,
        "qris_string": "00020101021226610014COM.GO-JEK.WWW...",
        "qr_image_url": "https://api.qrserver.com/v1/create-qr-code/?size=350x350&data=...",
        "sent": true,
        "messageId": "BAE5D8..."
    }
}
```

### Callback Notifikasi Pembayaran Sukses

`POST /api/webhook/payment/callback`

Endpoint publik ini dapat dipasang sebagai Webhook URL di Payment Gateway (Midtrans, GoBiz/GoPay, Toko Online, atau sistem kasir). Begitu ada pembayaran QRIS lunas, sistem akan otomatis:
1. Mengirim notifikasi **uang masuk** ke WhatsApp Owner (`settings.ownerNumber`).
2. Mengirim **struk lunas** otomatis ke WhatsApp pembeli (jika `customer_phone` atau `sendTo` dikirimkan).

Pesanan Jadibot Premium hanya aktif otomatis kalau request membawa `Authorization: Bearer <PAYMENT_CALLBACK_TOKEN>`
dan nominalnya persis sama. Tanpa token itu, owner mengonfirmasi dengan membalas "ya" ke pesan pesanan.

| Field                | Tipe   | Wajib | Keterangan                                                              |
| -------------------- | ------ | ----- | ----------------------------------------------------------------------- |
| `transaction_status` | string | Ya    | Status transaksi (`settlement`, `capture`, `success`, `paid`).          |
| `gross_amount`       | number | Ya    | Nominal pembayaran.                                                     |
| `order_id`           | string | Ya    | ID referensi pesanan.                                                   |
| `customer_phone`     | string | Tidak | Nomor WhatsApp pelanggan untuk menerima struk pembayaran otomatis.      |
| `payment_type`       | string | Tidak | Tipe pembayaran (default: `qris`).                                      |

Contoh Request:

```bash
curl -X POST http://localhost:8787/api/webhook/payment/callback \
  -H 'Content-Type: application/json' \
  -d '{
    "order_id": "INV-2026-001",
    "gross_amount": 25000,
    "transaction_status": "settlement",
    "payment_type": "qris",
    "customer_phone": "628123456789"
  }'
```

### Tagihan billing IrengCloud

`POST /api/webhook/billing/payment-request` dipakai backend IrengCloud untuk
mengirim permintaan pembayaran QRIS. Field wajibnya adalah `reference`,
`external_id`, `amount`, `base_amount`, dan `unique_code`. Nominal Rupiah
`amount` dan `base_amount` harus berupa bilangan bulat positif, dengan
`amount = base_amount + unique_code`. `description`, `customer`, dan `type`
bersifat opsional. Respons sukses memuat `data.messageId` dan `data.reused`.

## Finance

### Laporan transaksi

`GET /api/webhook/finance/report`

| Query       | Wajib | Keterangan                                       |
| ----------- | ----- | ------------------------------------------------ |
| `userId`    | Ya    | ID pengguna.                                     |
| `month`     | Tidak | Bulan kalender `1`-`12`; default bulan berjalan. |
| `year`      | Tidak | Tahun; default tahun berjalan.                   |
| `type`      | Tidak | Filter tipe transaksi.                           |
| `category`  | Tidak | Filter kategori.                                 |
| `startDate` | Tidak | Awal rentang tanggal.                            |
| `endDate`   | Tidak | Akhir rentang tanggal.                           |

### Catat transaksi

`POST /api/webhook/finance/catat`

Field umum: `userId` wajib dan `userName` opsional (default `Web User`). Ada dua
mode input:

1. AI: isi `text` dan/atau `fileBase64`. `mimeType` opsional dan default-nya
   `image/jpeg` untuk file.
2. Manual: isi `type` dan `amount`. Field opsionalnya adalah `category`,
   `description`, `date`, dan `kakeiboCategory`.

Jika `text` atau `fileBase64` tersedia, API selalu memakai mode AI.

### Ubah transaksi

`POST /api/webhook/finance/update`

`userId` dan `transactionId` wajib. Field yang dapat diubah: `type`, `amount`,
`category`, `description`, `date`, dan `kakeiboCategory`.

### Hapus transaksi

`DELETE /api/webhook/finance/delete`

`userId` wajib. `transactionId` opsional; jika tidak diberikan, service menghapus
transaksi terakhir milik pengguna.

### Detail transaksi

`GET /api/webhook/finance/detail?userId=...&transactionId=...`

Kedua query parameter wajib. Jika data tidak ditemukan, respons tetap `200`
dengan `ok: false` dan `data: null`.

### Laporan kakeibo

`GET /api/webhook/finance/kakeibo`

`userId` wajib. `month` (`1`-`12`) dan `year` opsional, dengan default periode
berjalan.

### Atur budget

`POST /api/webhook/finance/budget`

| Field           | Wajib | Keterangan                                         |
| --------------- | ----- | -------------------------------------------------- |
| `userId`        | Ya    | ID pengguna.                                       |
| `month`         | Ya    | Bulan sesuai format yang digunakan service budget. |
| `year`          | Ya    | Tahun.                                             |
| `incomeTarget`  | Tidak | Target pemasukan.                                  |
| `savingsTarget` | Tidak | Target tabungan.                                   |

## Cloudflare (owner-only)

Untuk request `GET`, kirim `userId` sebagai query parameter. Untuk request lain,
kirim `userId` dalam body JSON.

### Zona

`GET /api/webhook/cloudflare/zones?userId=...&page=1`

`page` opsional dan default-nya `1`.

### DNS

- `GET /api/webhook/cloudflare/dns`: membutuhkan `userId` dan `zoneId`; `page`
  opsional.
- `POST /api/webhook/cloudflare/dns`: membutuhkan `userId`, `zoneId`, `type`,
  `name`, dan `content`; `proxied` opsional dan diubah menjadi boolean.

### Rules

- `GET /api/webhook/cloudflare/rules`: membutuhkan `userId`; `mode` dan `page`
  opsional.
- `POST /api/webhook/cloudflare/rules`: membutuhkan `userId`, `ip`, dan `mode`;
  `notes` opsional.
- `DELETE /api/webhook/cloudflare/rules`: membutuhkan `userId` dan `ip`.

## Manajemen pengguna (owner-only)

### Daftar pengguna

`GET /api/webhook/users/list`

`userId` wajib. Query opsional: `page` (default `1`), `limit` (default `20`), dan
`search`. Respons menyertakan `users`, `total`, `page`, dan `totalPages`.

### Ubah pengguna

`POST /api/webhook/users/update`

`userId` dan `targetJid` wajib. Field yang dapat diubah adalah `balance`, `role`,
`name`, `emailCloud`, dan `phoneNumber`. Pengguna dibuat jika `targetJid` belum
ada.

## Pengaturan bot (owner-only)

- `GET /api/webhook/settings?userId=...` mengambil pengaturan bot.
- `POST /api/webhook/settings/update` membutuhkan `userId` dan sedikitnya satu
  field yang diizinkan: `mode`, `autoStatusRead`, `autoAiPrivate`,
  `mustJoinGroup`, `groupInviteLink`, atau `privateAiPersona`.

## Jadibot

- `POST /api/webhook/jadibot/start` membutuhkan `phoneNumber`.
- `GET /api/webhook/jadibot/sessions` menampilkan seluruh sesi.
- `POST /api/webhook/jadibot/stop` membutuhkan `phoneNumber`.

Status pairing dan sesi juga dapat dikirim melalui Socket.IO pada port yang sama.
Socket.IO saat ini memakai CORS origin `*` dan tidak menerapkan autentikasi Bearer
dari middleware HTTP di atas.

## Format respons dan error

Mayoritas respons sukses memakai bentuk berikut:

```json
{ "ok": true, "data": {} }
```

Respons error:

```json
{ "ok": false, "error": "Pesan error" }
```

| Status | Yang perlu diperiksa |
| ------ | -------------------- |
| `400`  | Periksa field wajib dan format JSON. Jika koneksi terputus saat mengirim berkas, cek batas ukuran body 1 MiB. |
| `401`  | Periksa header `Authorization` dan Bearer token. Untuk login, periksa juga nomor dan kata sandi. |
| `403`  | Konfirmasi izin IP sumber atau `userId` owner dengan pengelola Zapota. |
| `404`  | Cocokkan metode HTTP dan path dengan daftar endpoint. |
| `429`  | Kurangi laju request dan coba lagi setelah jeda. |
| `500`  | Periksa detail pada field `error`. Jika berulang, hubungi pengelola Zapota. |
| `503`  | Minta pengelola memastikan koneksi bot ke WhatsApp tersedia. |
