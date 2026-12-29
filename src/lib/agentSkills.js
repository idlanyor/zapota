import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Dibaca setiap kali dipakai, jadi edit di skills/ berlaku tanpa restart.
const dir = new URL('../../skills/', import.meta.url);

export const listSkills = () =>
    readdirSync(fileURLToPath(dir))
        .filter((f) => f.endsWith('.md') && f !== 'SKILL.md')
        .map((f) => f.slice(0, -3));

export const readSkill = (name) => {
    if (name && !listSkills().includes(name)) return `Skill "${name}" tidak ada.`;
    return readFileSync(new URL(`${name || 'SKILL'}.md`, dir), 'utf8').trim();
};
