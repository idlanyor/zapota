import { getBalance } from '../../services/walletService.js';
import { settings } from '../../config/settings.js';

// ponytail: harga hardcode, duplikat dari store.js. Kalau harga sering berubah, export `plans` dari store.js dan import di sini.
const PLANS = [
    { id: 1, name: '100%', price: 15000, desc: '3 GB RAM · 3 GB Storage' },
    { id: 2, name: '200%', price: 20000, desc: '5 GB RAM · 5 GB Storage' },
    { id: 3, name: '300%', price: 25000, desc: '7 GB RAM · 7 GB Storage' },
    { id: 4, name: '400%', price: 30000, desc: '9 GB RAM · 10 GB Storage' },
    { id: 5, name: '500%', price: 35000, desc: '12 GB RAM · 12 GB Storage' },
    { id: 6, name: '600%', price: 40000, desc: '15 GB RAM · 20 GB Storage' },
    { id: 7, name: '700%', price: 50000, desc: '20 GB RAM · 25 GB Storage' },
];

const rp = (n) => `Rp ${Number(n).toLocaleString('id-ID')}`;

export default {
    name: 'etalase',
    aliases: ['katalog', 'pricelist'],
    description: 'Etalase produk & pricelist bot',
    category: 'Utility',
    execute: async (sock, m, args, text) => {
        const p = settings.prefix;

        let msg = `*ETALASE KANATA*\n\n`;
        msg += `*VPS PTERODACTYL*\n`;
        msg += `--------------------------\n`;

        for (const plan of PLANS) {
            msg += `*${plan.id}. Plan ${plan.name}*\n`;
            msg += `Harga: ${rp(plan.price)} / 30 hari\n`;
            msg += `Spesifikasi: ${plan.desc}\n`;
            msg += `--------------------------\n`;
        }

        const balance = await getBalance(m.sender).catch(() => 0);

        msg += `\nSaldo kamu: ${rp(balance)}`;
        msg += `\n\nCara order: ${p}buy <id>`;
        msg += `\nContoh: ${p}buy 1`;
        msg += `\nCek saldo: ${p}balance`;

        await m.reply(msg);
    },
};
