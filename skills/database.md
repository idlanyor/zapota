# Database (SQLite lewat Knex)

- Repo ada di `src/database/repos/`. Method umum dari `createRepo`: `findOne(filter)`, `find(filter, { orderBy, limit })`,
  `findOrCreate`, `upsert`, `create`, `save`, `count`. Query khusus: `repo.query()` (Knex).
- User: `src/services/userService.js` (`findUser`, `ensureUser`, `updateUser`).
- Saldo: `src/services/walletService.js` (`getBalance`, `credit`, `debit`, `recordTransaction`).
  Jangan mengubah `balance` langsung. `debit` mengembalikan `{ ok, balance }`; cek `ok`.
- Kolom/tabel baru: buat migration di `src/database/migrations/`. Jangan ALTER manual.
- Jangan hapus atau ubah data produksi tanpa diminta.
