// ui-compact.js — cabeçalho compacto: Novo e Definições à vista; Controlo, Automações e Skills no menu ⋯.
// Carregar em último: <script src="ui-compact.js"></script>
(() => {
'use strict';
if (window.__uiCompact) return; window.__uiCompact = 1;
document.head.insertAdjacentHTML('beforeend', '<style>' +
'header{position:relative;flex-wrap:nowrap!important;gap:2px!important;padding:6px 10px!important}' +
'.logo small{display:none}.logo{gap:9px}.mk{width:28px;height:28px;border-radius:9px}' +
'header>button{padding:7px!important}header>button span{display:none}' +
'#maisMenu{position:absolute;right:10px;top:calc(100% + 4px);z-index:20;background:var(--panel);border:1px solid var(--line2);border-radius:12px;padding:6px;min-width:190px;box-shadow:0 12px 30px #000a;display:flex;flex-direction:column;gap:2px}' +
'#maisMenu button{justify-content:flex-start;width:100%;padding:9px 11px}#maisMenu button span{display:inline!important}</style>');
// remove duplicados (se skills.js foi carregado duas vezes)
document.querySelectorAll('#skillsBtn').forEach((b, i) => { if (i) b.remove(); });
document.querySelectorAll('dialog#skills').forEach((d, i) => { if (i) d.remove(); });
const h = document.querySelector('header'), menu = document.createElement('div'), mais = document.createElement('button');
menu.id = 'maisMenu'; menu.hidden = true;
mais.id = 'maisBtn'; mais.type = 'button'; mais.title = 'Mais';
mais.innerHTML = '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/></svg>';
for (const id of ['ctrlBtn', 'autoBtn', 'skillsBtn']) { const b = document.getElementById(id); if (b) menu.appendChild(b); }
document.getElementById('cfgBtn').before(mais);
h.appendChild(menu);
mais.onclick = e => { e.stopPropagation(); menu.hidden = !menu.hidden; };
menu.onclick = () => { menu.hidden = true; };
document.addEventListener('click', () => { menu.hidden = true; });
})();
