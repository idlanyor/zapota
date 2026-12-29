// .env menang atas variabel lama yang disimpan PM2. Harus jadi import pertama.
import dotenv from 'dotenv';

dotenv.config({ override: true, quiet: true });
