import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import dotenv from 'dotenv';
import { env } from '../../config/env.js';
import { getBotSettings, saveBotSettings } from '../../services/settingsService.js';
import { resetRequiredGroupCache } from '../../middlewares/auth.js';

export default {
    name: 'aisetting',
    aliases: ['aiconfig', 'pvaichat'],
    description: 'Manage Auto-AI Mode for Private Chat (Owner Only)',
    category: 'Owner',
    execute: async (sock, m, args, text) => {
        const subcommand = args[0]?.toLowerCase();
        if (!subcommand) {
            return m.reply(`*Auto-AI Private Configuration*
            
Gunakan:
- *.aisetting on* : Aktifkan mode Auto-AI di PC
- *.aisetting off* : Matikan mode Auto-AI di PC
- *.aisetting setpersona <teks>* : Ubah persona AI PC
- *.aisetting model <nama>* : Ganti model AI (tanpa restart)
- *.aisetting public on/off* : Buka/tutup command AI & balasan mention untuk umum
- *.aisetting check* : Cek status`);
        }

        let botSettings = await getBotSettings();

        if (subcommand === 'on') {
            botSettings.autoAiPrivate = true;
            await saveBotSettings(botSettings);
            return m.reply(' Auto-AI untuk Private Chat diaktifkan.');
        }

        if (subcommand === 'off') {
            botSettings.autoAiPrivate = false;
            await saveBotSettings(botSettings);
            return m.reply(' Auto-AI untuk Private Chat dimatikan.');
        }

        if (subcommand === 'setpersona') {
            const persona = text.slice(subcommand.length).trim();
            if (!persona) return m.reply('Harap masukkan teks persona.');

            botSettings.privateAiPersona = persona;
            await saveBotSettings(botSettings);
            return m.reply(` Persona PC berhasil diubah menjadi:
"${persona}"`);
        }

        if (subcommand === 'model') {
            const model = args[1];
            const current = env.AI_AGENT_MODEL || 'Kanata';
            if (!model) {
                return m.reply(
                    `Model AI aktif: ${current}\nGunakan: .aisetting model <nama>`
                );
            }
            // ponytail: replace 1 baris .env; pindah ke dotenv-flow kalau .env mulai multi-file
            const envPath = path.join(process.cwd(), '.env');
            const src = await readFile(envPath, 'utf8').catch(() => '');
            const re = /^AI_AGENT_MODEL=.*$/m;
            const next = re.test(src)
                ? src.replace(re, `AI_AGENT_MODEL=${model}`)
                : `${src}${src.endsWith('\n') || !src ? '' : '\n'}AI_AGENT_MODEL=${model}\n`;
            await writeFile(envPath, next);
            dotenv.config({ override: true, quiet: true });
            return m.reply(`Model AI diganti: ${current} -> ${model}\nAktif tanpa restart, tersimpan di .env.`);
        }

        if (subcommand === 'check') {
            return m.reply(`*Auto-AI Private Status*

Status: ${botSettings.autoAiPrivate ? ' Aktif' : ' Mati'}
AI Umum: ${botSettings.aiPublic === true ? ' Aktif' : ' Mati (owner saja)'}
Model: ${env.AI_AGENT_MODEL || 'Kanata'}
Smart Mode: ${botSettings.smartMode ? '🧠 ON (Auto-Away)' : '🤖 OFF (Always On)'}
Must Join Group: ${botSettings.mustJoinGroup ? ' Aktif' : ' Mati'}
Invite Link: ${botSettings.groupInviteLink}
Persona: ${botSettings.privateAiPersona}`);
        }

        if (subcommand === 'public') {
            const toggle = args[1]?.toLowerCase();
            if (toggle !== 'on' && toggle !== 'off') {
                return m.reply(
                    `Gunakan: .aisetting public on/off\nStatus: ${botSettings.aiPublic === true ? 'Umum' : 'Owner saja'}`
                );
            }
            botSettings.aiPublic = toggle === 'on';
            await saveBotSettings(botSettings);
            return m.reply(
                botSettings.aiPublic
                    ? '✅ Command AI & balasan mention dibuka untuk umum.'
                    : '🔒 Command AI & balasan mention sekarang khusus owner.'
            );
        }

        if (subcommand === 'smartmode') {
            const toggle = args[1]?.toLowerCase();
            if (toggle === 'on') {
                botSettings.smartMode = true;
                await saveBotSettings(botSettings);
                return m.reply(
                    '🧠 Smart Mode diaktifkan.\nBot hanya akan membalas jika kamu AFK (tidak aktif mengirim pesan selama 2 menit).'
                );
            } else if (toggle === 'off') {
                botSettings.smartMode = false;
                await saveBotSettings(botSettings);
                return m.reply(
                    '🤖 Smart Mode dimatikan.\nBot akan selalu membalas chat (Always On).'
                );
            }
            return m.reply('Gunakan: .aisetting smartmode on/off');
        }

        if (subcommand === 'mustjoin') {
            const toggle = args[1]?.toLowerCase();
            if (toggle === 'on') {
                botSettings.mustJoinGroup = true;
                await saveBotSettings(botSettings);
                return m.reply('✅ Syarat bergabung grup diaktifkan.');
            } else if (toggle === 'off') {
                botSettings.mustJoinGroup = false;
                await saveBotSettings(botSettings);
                return m.reply('🚫 Syarat bergabung grup dimatikan.');
            }
            return m.reply('Gunakan: .aisetting mustjoin on/off');
        }

        if (subcommand === 'setlink') {
            const link = args[1];
            if (!link || !link.includes('chat.whatsapp.com'))
                return m.reply('Harap masukkan link grup yang valid.');
            botSettings.groupInviteLink = link;
            resetRequiredGroupCache();
            await saveBotSettings(botSettings);
            return m.reply(`✅ Link grup berhasil diubah ke:\n${link}`);
        }

        return m.reply('Subcommand tidak dikenal.');
    },
};
