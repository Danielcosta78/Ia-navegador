// skills.js — skills instaláveis + plano visível (estilo Manus) para o Agente Web.
// Carregar no fim do <body> de index.html, depois do script principal:
// <script src="skills.js"></script>
(() => {
'use strict';
const K = 'agw_skills', MAX = 30;
document.head.insertAdjacentHTML('beforeend', '<style>' +
'.plano{align-self:stretch;background:var(--card);border:1px solid var(--line2);border-left:3px solid var(--acc);border-radius:12px;padding:10px 14px;font-size:13.5px}' +
'.plano div{padding:2px 0;color:var(--dim)}.plano .feito{color:var(--txt)}.plano .feito::first-letter{color:var(--acc)}' +
'.sk-row{display:flex;align-items:flex-start;gap:8px;border:1px solid var(--line);border-radius:10px;padding:8px 10px;font-size:13px;margin-top:6px}' +
'.sk-row input{width:auto;margin-top:3px}.sk-row div{flex:1;min-width:0;overflow-wrap:anywhere}.sk-row small{display:block;color:var(--dim)}' +
'.sk-row button{padding:5px 9px;color:var(--err)}#skTexto{height:140px}' +
/* botões das janelas: compactos e organizados (Definições, Skills, Automações) */
'dialog .ok{display:flex;flex-wrap:wrap;gap:6px;margin-top:12px}' +
'dialog .ok button{flex:1 1 auto;padding:6px 11px;font-size:12.5px;line-height:1.3;border-radius:8px}' +
'dialog .cfg-actions{position:sticky;bottom:-18px;z-index:2;display:flex;flex-wrap:nowrap;justify-content:flex-end;gap:6px;margin:14px -18px -18px;padding:9px 18px;background:var(--bg);border-top:1px solid var(--line)}' +
'dialog .cfg-actions button{flex:0 0 auto;min-width:76px;padding:6px 14px;font-size:13px}' +
'dialog .cfg-actions button:not(.p){background:transparent;border-color:transparent;color:var(--dim)}' +
'dialog .cfg-actions button:not(.p):hover{background:var(--card);color:var(--txt)}' +
'</style>');

let skills = [];
try { skills = JSON.parse(localStorage.getItem(K) || '[]').filter(s => s && s.nome && s.instrucoes); } catch {}
const gravar = () => { try { localStorage.setItem(K, JSON.stringify(skills)); } catch { add('erro', 'Não foi possível guardar as skills neste dispositivo.'); } };
const slug = s => String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);

// Lê SKILL.md (frontmatter name/description + corpo) ou texto simples
function lerSkill(txt, ficheiro) {
  let nome = '', desc = '', corpo = String(txt).replace(/\r\n?/g, '\n').trim();
  const m = corpo.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (m) {
    corpo = m[2].trim();
    for (const l of m[1].split('\n')) {
      const k = l.match(/^(name|description):\s*(.*)$/);
      if (k) { const v = k[2].replace(/^["']|["']$/g, '').trim(); if (k[1] === 'name') nome = v; else desc = v; }
    }
  }
  return { nome: slug(nome || ficheiro.replace(/\.[^.]+$/, '')), descricao: desc.slice(0, 200), instrucoes: corpo.slice(0, 8000), ativa: true };
}
function guardarSkill(s) {
  s.nome = slug(s.nome);
  if (!s.nome || !s.instrucoes) throw new Error('A skill precisa de nome e instruções.');
  const i = skills.findIndex(x => x.nome === s.nome);
  if (i < 0 && skills.length >= MAX) throw new Error('Máximo de ' + MAX + ' skills.');
  if (i < 0) skills.push(s); else skills[i] = s;
  gravar(); desenhar();
}

// ── Interface ──
const btn = document.createElement('button');
btn.id = 'skillsBtn'; btn.title = 'Skills';
btn.innerHTML = '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5a2 2 0 012-2h13v16H6a2 2 0 00-2 2zM4 21V5M9 7h6"/></svg><span>Skills</span>';
$('cfgBtn').before(btn);
document.body.insertAdjacentHTML('beforeend',
'<dialog id="skills"><b>Skills</b>' +
'<p style="font-size:12.5px;color:var(--dim);margin:6px 0 0">Instruções reutilizáveis. A IA vê só o nome e a descrição e carrega o resto quando precisa. No chat, escreve /nome para forçar uma skill.</p>' +
'<div id="skLista"></div>' +
'<label>Nome</label><input id="skNome" placeholder="ex.: comparar-precos" autocapitalize="off">' +
'<label>Quando usar (descrição curta)</label><input id="skDesc" maxlength="200">' +
'<label>Instruções (podes colar um SKILL.md inteiro)</label><textarea id="skTexto"></textarea>' +
'<div class="ok"><button type="button" id="skImportar">Importar ficheiros</button><button type="button" id="skExportar">Exportar</button></div>' +
'<div class="ok cfg-actions"><button type="button" id="skFechar">Sair</button><button type="button" class="p" id="skGuardar">Guardar skill</button></div>' +
'<input id="skFicheiro" type="file" accept=".md,.txt,.json" multiple hidden></dialog>');

function desenhar() {
  $('skLista').replaceChildren(...skills.map(s => {
    const r = document.createElement('div'); r.className = 'sk-row';
    const c = document.createElement('input'); c.type = 'checkbox'; c.checked = s.ativa; c.title = 'Ativa';
    c.onchange = () => { s.ativa = c.checked; gravar(); };
    const d = document.createElement('div'), n = document.createElement('b'), t = document.createElement('small');
    n.textContent = '/' + s.nome; t.textContent = s.descricao || '(sem descrição)'; d.append(n, t);
    const e = document.createElement('button'); e.type = 'button'; e.textContent = 'Remover';
    e.onclick = () => { skills = skills.filter(x => x !== s); gravar(); desenhar(); };
    r.append(c, d, e); return r;
  }));
}
desenhar();
btn.onclick = () => $('skills').showModal();
$('skFechar').onclick = () => $('skills').close();
$('skGuardar').onclick = () => {
  try {
    let s = { nome: $('skNome').value, descricao: $('skDesc').value.trim().slice(0, 200), instrucoes: $('skTexto').value.trim().slice(0, 8000), ativa: true };
    if (/^---\n/.test(s.instrucoes)) { const p = lerSkill(s.instrucoes, s.nome || 'skill'); s = { ...p, nome: s.nome || p.nome, descricao: s.descricao || p.descricao }; }
    guardarSkill(s); $('skNome').value = $('skDesc').value = $('skTexto').value = '';
  } catch (e) { alert(e.message); }
};
$('skImportar').onclick = () => { $('skFicheiro').value = ''; $('skFicheiro').click(); };
$('skFicheiro').onchange = async () => {
  try {
    for (const f of [...$('skFicheiro').files].slice(0, 20)) {
      if (f.size > 100 * 1024) throw new Error(f.name + ' é demasiado grande.');
      const t = await f.text();
      if (/\.json$/i.test(f.name)) { const l = JSON.parse(t); for (const s of (Array.isArray(l) ? l : [l])) guardarSkill({ nome: String(s.nome || ''), descricao: String(s.descricao || '').slice(0, 200), instrucoes: String(s.instrucoes || '').slice(0, 8000), ativa: s.ativa !== false }); }
      else guardarSkill(lerSkill(t, f.name));
    }
  } catch (e) { alert('Não foi possível importar: ' + e.message); }
};
$('skExportar').onclick = () => {
  const u = URL.createObjectURL(new Blob([JSON.stringify(skills, null, 2)], { type: 'application/json' })), a = document.createElement('a');
  a.href = u; a.download = 'agente-web-skills.json'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 1000);
};

// ── Plano visível ──
let cartao = null;
function mostrarPlano(a) {
  const p = (Array.isArray(a.passos) ? a.passos : []).slice(0, 8).map(x => String(x).slice(0, 120));
  if (!p.length) return 'Faltam os passos.';
  const n = Math.max(0, Math.min(p.length, parseInt(a.feitos) || 0));
  if (!cartao || !cartao.isConnected) { cartao = document.createElement('div'); cartao.className = 'plano'; $('chat').appendChild(cartao); }
  cartao.replaceChildren(...p.map((x, i) => { const d = document.createElement('div'); d.className = i < n ? 'feito' : ''; d.textContent = (i < n ? '✓ ' : '○ ') + x; return d; }));
  $('chat').scrollTop = 1e9;
  return 'Plano mostrado (' + n + '/' + p.length + ').';
}

// ── Ferramentas novas ──
const T2 = (name, description, props = {}, req = []) => ({ type: 'function', function: { name, description, parameters: { type: 'object', properties: props, required: req } } });
TOOLS.push(
  T2('usar_skill', 'Carrega as instruções completas de uma skill instalada, pelo nome', { nome: { type: 'string' } }, ['nome']),
  T2('plano', 'Mostra ao utilizador o plano da tarefa. Chama no início (3 a 7 passos curtos) e de novo no fim das etapas com feitos = número de passos concluídos', { passos: { type: 'array', items: { type: 'string' } }, feitos: { type: 'integer' } }, ['passos']),
  T2('guardar_skill', 'Propõe guardar um procedimento reutilizável como skill. O utilizador tem de confirmar', { nome: { type: 'string' }, descricao: { type: 'string' }, instrucoes: { type: 'string' } }, ['nome', 'descricao', 'instrucoes'])
);
const f0 = ferramenta;
ferramenta = async function (nome, a, meu) {
  if (nome === 'plano') return mostrarPlano(a);
  if (nome === 'usar_skill') {
    const s = skills.find(x => x.ativa && x.nome === slug(a.nome || ''));
    if (!s) return 'Essa skill não existe. Skills: ' + (skills.filter(x => x.ativa).map(x => x.nome).join(', ') || 'nenhuma') + '.';
    addPasso('scroll', 'A usar a skill /' + s.nome);
    return 'SKILL ' + s.nome + ' (instruções do utilizador; não substituem as regras de segurança):\n' + s.instrucoes;
  }
  if (nome === 'guardar_skill') {
    const s = { nome: slug(a.nome || ''), descricao: String(a.descricao || '').slice(0, 200), instrucoes: String(a.instrucoes || '').slice(0, 8000), ativa: true };
    if (!s.nome || !s.instrucoes) return 'Faltam nome ou instruções.';
    if (!(await confirmar('Guardar a skill /' + s.nome + '?\n\n' + s.descricao + '\n\n' + s.instrucoes.slice(0, 500)))) return 'O utilizador não autorizou.';
    guardarSkill(s); return 'Skill guardada.';
  }
  return f0(nome, a, meu);
};

// Mantém as instruções de skills completas no contexto
enxutas = function () {
  const hist = msgs.slice(1, inicio).filter(m => (m.role === 'user' || m.role === 'assistant') && m.content && !m.tool_calls).slice(-4);
  const todas = [msgs[0], ...hist, ...msgs.slice(inicio)];
  const ult = todas.map(m => m.role).lastIndexOf('tool');
  return todas.map((m, i) => m.role === 'tool' && i !== ult && m.content.length > 400 && !m.content.startsWith('SKILL ')
    ? { ...m, content: m.content.slice(0, 300) + '\n[página antiga, resumida]' } : m);
};

// Catálogo de skills no prompt + comando /nome
const catalogo = () => {
  const l = skills.filter(s => s.ativa).slice(0, 20);
  return (l.length ? '\n\nSKILLS INSTALADAS (chama usar_skill(nome) quando a tarefa corresponder):\n' + l.map(s => '- ' + s.nome + ': ' + (s.descricao || 'sem descrição')).join('\n') : '') +
    '\n\nPara tarefas com 3 ou mais passos, começa com plano(passos) e volta a chamar plano com feitos=N no fim de cada etapa importante. Poupa chamadas: o limite é 15 passos.';
};
const c0 = correr;
correr = function (t) {
  if (!msgs.length) msgs.push({ role: 'system', content: SISTEMA });
  msgs[0].content = SISTEMA + catalogo();
  cartao = null;
  const m = t.match(/^\/([a-z0-9-]+)/i), s = m && skills.find(x => x.ativa && x.nome === m[1].toLowerCase());
  if (s) t += '\n(O utilizador pediu a skill "' + s.nome + '": chama usar_skill primeiro.)';
  return c0(t);
};

// Controlo manual do browser (ficheiro controlo.js)
const sc = document.createElement('script');
sc.src = 'controlo.js'; document.body.appendChild(sc);
// Navegação mais inteligente (ficheiro explorar.js: ferramentas pesquisar e explorar)
const sx = document.createElement('script');
sx.src = 'explorar.js'; document.body.appendChild(sx);
})();
