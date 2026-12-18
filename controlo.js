// controlo.js — controlo manual do browser mais simples: estado claro, teclado nos campos de texto
// e botões bloqueados até a ação terminar. Carregado pelo skills.js (depois do script principal).
(() => {
'use strict';
if (window.__controloUI) return; window.__controloUI = 1;
const caixa = $('controlos');
if (!caixa) return;

document.head.insertAdjacentHTML('beforeend', '<style>' +
'#ecra{position:relative}' +
'#controlos{display:flex;flex-direction:column;gap:8px;padding:8px}' +
'#controlos[hidden]{display:none!important}' +
'#controlos .linha{display:flex;gap:6px;margin:0;align-items:stretch}' +
'#controlos button{display:inline-flex;align-items:center;justify-content:center;gap:5px;flex:0 0 auto;min-height:36px;padding:7px 11px;font-size:13px;border-radius:9px}' +
'#controlos button:disabled{opacity:.4;cursor:not-allowed}' +
'#controlos input{flex:1;min-width:0;padding:7px 11px;font-size:13px;border-radius:9px}' +
'#controlos input[readonly]{opacity:.6}' +
'#controlos.campo #browserText{border-color:var(--acc);box-shadow:0 0 0 3px #f6821f22}' +
'#controlos .teclas button{flex:1 1 0;padding:7px 4px}' +
'#controlos .rodape{justify-content:space-between}' +
'#controlos .rodape .p{margin-left:auto}' +
'#controlos .estado{display:flex;align-items:center;gap:8px;min-height:20px;padding:0 2px;font-size:12.5px;color:var(--dim)}' +
'#controlos .ponto{width:8px;height:8px;border-radius:50%;background:#3ecf8e;flex:none}' +
'.ctrl-spin{width:12px;height:12px;flex:none;border:2px solid var(--line2);border-top-color:var(--acc);border-radius:50%;animation:ctrlgiro .8s linear infinite}' +
'@keyframes ctrlgiro{to{transform:rotate(360deg)}}' +
'#controlos .estado .ctrl-spin,#controlos.ocupado .estado .ponto{display:none}' +
'#controlos.ocupado .estado .ctrl-spin{display:inline-block}' +
'#controlos.ocupado .estado{color:var(--txt)}' +
'#ecra.ocupado #vista{cursor:progress}#ecra.ocupado #vista img{opacity:.7}' +
'.selo-ocupado{position:absolute;right:10px;bottom:10px;z-index:3;display:flex;align-items:center;gap:7px;padding:5px 10px;border-radius:999px;background:#000b;border:1px solid var(--line2);font-size:12px;color:var(--txt)}' +
'</style>');

// ── Reorganiza os controlos existentes (os ids e os handlers mantêm-se) ──
const ic = d => '<svg class="i" viewBox="0 0 24 24" aria-hidden="true">' + d + '</svg>';
const back = $('browserBack'), reload = $('browserReload'), url = $('browserUrl'), go = $('browserGo');
const texto = $('browserText'), enviar = $('browserType'), prec = $('browserPrecision'), feito = $('browserDone');
const teclas = [...caixa.querySelectorAll('[data-browser-key]')], rolar = [...caixa.querySelectorAll('[data-browser-scroll]')];
back.innerHTML = ic('<path d="M15 18l-6-6 6-6"/>'); back.title = back.ariaLabel = 'Voltar à página anterior';
reload.innerHTML = ic('<path d="M21 12a9 9 0 11-2.6-6.4"/><path d="M21 4v5h-5"/>'); reload.title = reload.ariaLabel = 'Recarregar a página';
go.innerHTML = ic('<path d="M5 12h14M13 6l6 6-6 6"/>'); go.title = go.ariaLabel = 'Ir para o endereço';
url.placeholder = 'Escrever endereço (ex.: exemplo.pt)';
texto.placeholder = 'Escrever no campo selecionado';
texto.enterKeyHint = 'send';
enviar.textContent = 'Enviar';
rolar[0].innerHTML = ic('<path d="M6 15l6-6 6 6"/>'); rolar[0].title = rolar[0].ariaLabel = 'Rolar para cima';
rolar[1].innerHTML = ic('<path d="M6 9l6 6 6-6"/>'); rolar[1].title = rolar[1].ariaLabel = 'Rolar para baixo';
const apagar = document.createElement('button');
apagar.type = 'button'; apagar.textContent = '⌫'; apagar.title = apagar.ariaLabel = 'Apagar (Backspace)';
apagar.onclick = () => comandoBrowser({ t: 'key', key: 'Backspace' }).catch(e => add('erro', e.message));
feito.textContent = 'Devolver à IA';

const linha = (cls, ...f) => { const d = document.createElement('div'); d.className = 'linha ' + cls; d.append(...f); return d; };
const estado = document.createElement('div'); estado.className = 'estado';
estado.innerHTML = '<span class="ponto"></span><span class="ctrl-spin"></span><span id="ctrlEstado" aria-live="polite"></span>';
const legado = $('estadoControlo'); if (legado) legado.hidden = true; // o texto antigo era reescrito a cada atualização
caixa.replaceChildren(estado,
  linha('nav', back, reload, url, go),
  linha('escrever', texto, enviar),
  linha('teclas', ...teclas, apagar, ...rolar),
  linha('rodape', prec, feito));
if (legado) caixa.appendChild(legado);

// Tocar num botão não tira o foco do campo de texto (o teclado do telemóvel fica aberto)
caixa.querySelectorAll('button').forEach(b => b.addEventListener('pointerdown', e => e.preventDefault()));

const selo = document.createElement('div');
selo.className = 'selo-ocupado'; selo.hidden = true;
selo.innerHTML = '<span class="ctrl-spin"></span><span>A executar…</span>';
$('ecra').appendChild(selo);

// ── Estado: bloqueio até a ação estar concluída e campo de texto selecionado ──
const frases = { click: 'A clicar', type: 'A escrever', key: 'A premir a tecla', scroll: 'A deslocar a página', back: 'A voltar atrás',
  reload: 'A recarregar a página', goto: 'A abrir o endereço', done: 'A devolver o controlo à IA' };
let pend = null, aviso = '', avisoTimer = 0;
let campos = [], campoAtivo = false, focoPorToque = false; // campos de texto visíveis no browser remoto
function texto2() {
  if (pend) return (frases[pend.t] || 'A executar') + '… aguarda um momento.';
  if (aviso) return aviso;
  if (prec.getAttribute('aria-pressed') === 'true') return 'Precisão ligada: toca no alvo e confirma o clique.';
  if (campoAtivo) return 'Campo de texto selecionado — escreve e carrega em Enviar.';
  return 'Pronto — toca na imagem para clicar.';
}
function atualizar() {
  const oc = !!pend;
  caixa.classList.toggle('ocupado', oc); $('ecra').classList.toggle('ocupado', oc); selo.hidden = !oc;
  caixa.classList.toggle('campo', campoAtivo && !oc);
  caixa.querySelectorAll('button').forEach(b => { if (b !== prec) b.disabled = oc; });
  caixa.querySelectorAll('input').forEach(i => { if (i !== texto) i.readOnly = oc; }); // o campo de texto fica livre: mantém o teclado aberto
  const c = $('confirmarCliquePrecisao'); if (c) c.disabled = oc;
  $('ctrlEstado').textContent = texto2();
}
function mostrarAviso(t, ms) {
  aviso = t; clearTimeout(avisoTimer);
  avisoTimer = setTimeout(() => { aviso = ''; atualizar(); }, ms);
}
function libertar(semResposta) {
  if (!pend) return;
  clearTimeout(pend.timer); pend = null;
  if (semResposta) mostrarAviso('O browser não respondeu a tempo. Podes tentar outra vez.', 6000);
  else mostrarAviso('Concluído ✓', 1500);
  atualizar();
}
// Depois de cada ação: se o browser ficou com um campo de texto ativo, abre o teclado; se não, fecha-o
function aposAcao() {
  if (campoAtivo) { if (document.activeElement !== texto) { focoPorToque = true; texto.focus({ preventScroll: true }); } }
  else if (focoPorToque && document.activeElement === texto) { texto.blur(); focoPorToque = false; }
}

// Cada comando só é aceite quando o anterior terminou
const original = comandoBrowser;
comandoBrowser = function (evento) {
  if (pend) return Promise.reject(new Error('A ação anterior ainda não terminou.'));
  filaComandos = Promise.resolve(); // uma falha antiga não bloqueia comandos novos
  clearTimeout(avisoTimer); aviso = '';
  // O foco tem de acontecer já, durante o toque, para o telemóvel abrir o teclado
  if (evento && evento.t === 'click' && !$('precisao').open) {
    const dentro = campos.some(c => evento.x >= c.x && evento.x <= c.x + c.w && evento.y >= c.y && evento.y <= c.y + c.h);
    if (dentro) { focoPorToque = true; texto.focus({ preventScroll: true }); }
    else if (focoPorToque && document.activeElement === texto) { texto.blur(); focoPorToque = false; }
  }
  const meu = pend = { t: evento && evento.t, n: 0, enviado: 0, timer: 0 };
  atualizar();
  return original(evento).then(r => {
    if (pend === meu) { meu.n = sequenciaControlo; meu.enviado = Date.now(); meu.timer = setTimeout(() => { libertar(true); aposAcao(); }, 45000); }
    return r;
  }, e => { if (pend === meu) { clearTimeout(avisoTimer); pend = null; atualizar(); } throw e; });
};

// A ação termina quando o browser confirma (ack) o comando e a imagem nova chega
const mostrarOriginal = mostrar;
mostrar = function (d) {
  const r = mostrarOriginal.apply(this, arguments);
  try {
    if (d) {
      if (Array.isArray(d.campos)) campos = d.campos;
      if (typeof d.campo === 'boolean') campoAtivo = d.campo;
      const p = pend;
      if (p && p.n) {
        if (typeof d.ack === 'number') { if (d.ack >= p.n) { libertar(false); aposAcao(); } }
        else if (Date.now() - p.enviado > 9000) { libertar(false); aposAcao(); } // browser antigo, sem confirmação
      } else atualizar();
    }
  } catch {}
  return r;
};

// Enquanto está ocupado, toques na imagem são ignorados (sem mensagens de erro)
$('vista').addEventListener('click', ev => { if (pend) { ev.stopImmediatePropagation(); ev.preventDefault(); } }, true);
prec.addEventListener('click', () => setTimeout(atualizar, 0));
new MutationObserver(() => {
  if (caixa.hidden) { if (pend) { clearTimeout(pend.timer); pend = null; } aviso = ''; campos = []; campoAtivo = false; focoPorToque = false; }
  atualizar();
}).observe(caixa, { attributes: true, attributeFilter: ['hidden'] });
atualizar();
})();
