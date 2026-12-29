const palettes = {
    warm: ['#211810', '#fff8eb', '#a94e2b', '#fffdf7'],
    cool: ['#132439', '#eff6ff', '#2860a1', '#fcfdff'],
    green: ['#173021', '#f0f8ed', '#356738', '#fbfdf8'],
    dark: ['#faf8ff', '#202033', '#b5adff', '#131320'],
};

const escapeHtml = (text) =>
    String(text ?? '').replace(
        /[&<>"']/g,
        (char) =>
            ({
                '&': '&amp;',
                '<': '&lt;',
                '>': '&gt;',
                '"': '&quot;',
                "'": '&#39;',
            })[char]
    );

export const renderWebsiteLayout = ({ title, headline, intro, theme, sections, button }) => {
    const valid = (text) => typeof text === 'string' && text.trim().length > 0;
    const content = Array.isArray(sections)
        ? sections.filter((section) => valid(section?.heading) && valid(section?.text))
        : [];
    if (![title, headline, intro].every(valid) || !content.length) {
        throw new Error(
            'AI belum menghasilkan konten website yang lengkap. Coba brief yang lebih spesifik.'
        );
    }
    const palette = Object.hasOwn(palettes, theme) ? palettes[theme] : palettes.cool;
    const [ink, surface, accent, paper] = palette;
    const cards = content
        .slice(0, 6)
        .map(
            ({ heading, text }) => `
      <article><h2>${escapeHtml(heading)}</h2><p>${escapeHtml(text)}</p></article>`
        )
        .join('');

    return `<!doctype html>
<html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
:root{--ink:${ink};--surface:${surface};--accent:${accent};--paper:${paper};color-scheme:light}
*,*::before,*::after{box-sizing:border-box}body{margin:0;background:var(--paper);color:var(--ink);font:16px/1.6 system-ui,sans-serif}
header,main,footer{max-width:1120px;margin-inline:auto;padding-inline:clamp(1rem,5vw,4rem)}
header{display:flex;align-items:center;justify-content:space-between;gap:1rem;padding-top:1.8rem;padding-bottom:1.8rem}
header strong{font-size:1.1rem}header a{color:inherit;text-underline-offset:.3em}
.hero{position:relative;overflow:hidden;padding:clamp(2rem,8vw,6rem);border-radius:1.5rem;background:var(--surface);isolation:isolate}
.hero::after{content:"";position:absolute;z-index:-1;inset:auto -8% -35% auto;width:43%;aspect-ratio:1;border:clamp(20px,7vw,80px) solid var(--accent);border-radius:52% 48% 37% 63%;opacity:.19;transform:rotate(-24deg)}
.hero small{color:var(--accent);font-weight:750;letter-spacing:.13em;text-transform:uppercase}h1,h2,p{margin:0}
h1{max-width:17ch;margin:.45em 0 .3em;font:700 clamp(2.25rem,6.5vw,5.6rem)/1.02 Georgia,serif;letter-spacing:-.045em}
.hero p{max-width:52ch;font-size:clamp(1rem,2vw,1.2rem)}.button{display:inline-block;margin-top:1.75rem;padding:.65rem 1.1rem;border-radius:.4rem;color:var(--paper);background:var(--ink);font-weight:650;text-decoration:none}
#detail{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,15rem),1fr));gap:1rem;margin-block:3rem}
article{padding:1.3rem 1.45rem;border-top:2px solid var(--accent);background:var(--paper)}article h2{font-size:1.25rem;margin-bottom:.4rem}article p{overflow-wrap:anywhere}
footer{padding-block:1.2rem 2rem;font-size:.9rem} @media(max-width:400px){header a{font-size:.85rem}.hero{padding:1.6rem}}
</style></head><body>
<header><strong>${escapeHtml(title)}</strong><a href="#detail">${escapeHtml(button || 'Lihat detail')}</a></header>
<main><section class="hero"><small>${escapeHtml(title)}</small><h1>${escapeHtml(headline)}</h1><p>${escapeHtml(intro)}</p><a class="button" href="#detail">${escapeHtml(button || 'Lihat detail')}</a></section>
<section id="detail" aria-label="Detail">${cards}</section></main>
<footer>${escapeHtml(title)}</footer></body></html>`;
};
