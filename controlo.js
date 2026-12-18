// controlo.js — controlo manual do browser mais simples: estado claro, teclado nos campos de texto,
// marca visível onde tocaste e botões bloqueados até a ação terminar. Carregado pelo skills.js.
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
/* marcas sobre a imagem: onde tocaste e qual é o campo selecionado */
'.toque-marca{position:fixed;z-index:50;width:36px;height:36px;margin:-18px 0 0 -18px;border-radius:50%;border:2px solid var(--acc);background:#f6821f33;pointer-events:none;animation:ctrltoque .7s ease-out forwards}' +
'@keyframes ctrltoque{from{transform:scale(.4);opacity:1}to{transform:scale(1.7);opacity:0}}' +
'.campo-marca{position:fixed;z-index:49;box-sizing:border-box;pointer-events:none;border:2px solid var(--acc);border-radius:6px;box-shadow:0 0 0 3px #f6821f33}' +
'.campo-marca.prev{border-style:dashed}' +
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
const NAVEGACAO = { goto: 1, reload: 1, back: 1 };                       // páginas lentas demoram mais
const LIMITE_ENVIO = 40000, LIMITE_ACAO = 50000, LIMITE_NAVEGACAO = 100000;
let pend = null, aviso = '', avisoTimer = 0, falhas = 0;
let campos = [], campoAtivo = false, focoPorToque = false; // campos de texto visíveis no browser remoto
let ultimoToque = null, marca = null, marcaRect = null;    // onde tocaste e o campo destacado
function texto2() {
  if (pend) return (frases[pend.t] || 'A executar') + '… aguarda um momento' + (NAVEGACAO[pend.t] ? ' (páginas lentas podem demorar até 1 minuto).' : '.');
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
  const t = pend.t; clearTimeout(pend.timer); pend = null;
  if (semResposta) {
    falhas++;
    mostrarAviso(falhas >= 2 ? 'O browser parece ter parado. Abre ⋯ › Controlo para o reiniciar.'
      : NAVEGACAO[t] ? 'A página está a demorar a carregar. Espera uns segundos e, se não aparecer, tenta outra vez.'
      : 'O browser não respondeu a tempo. Podes tentar outra vez.', 8000);
  } else { falhas = 0; mostrarAviso('Concluído ✓', 1500); }
  atualizar();
}

// ── Marcas visuais sobre a imagem do browser ──
const imagemVista = () => $('vista').querySelector('img,canvas');
function paraEcra(x, y) { // pixels do browser remoto → pixels do ecrã
  const im = imagemVista(); if (!im) return null;
  const r = im.getBoundingClientRect(), w = im.naturalWidth || im.width || 1280, h = im.naturalHeight || im.height || 800;
  return { x: r.left + x / w * r.width, y: r.top + y / h * r.height };
}
function ondaToque(x, y) {
  const p = paraEcra(x, y); if (!p) return;
  const d = document.createElement('div'); d.className = 'toque-marca';
  d.style.left = p.x + 'px'; d.style.top = p.y + 'px';
  document.body.appendChild(d); setTimeout(() => d.remove(), 750);
}
function posicionar() {
  if (!marca || !marcaRect) return;
  const a = paraEcra(marcaRect.x, marcaRect.y), b = paraEcra(marcaRect.x + marcaRect.w, marcaRect.y + marcaRect.h);
  if (!a || !b) { marca.hidden = true; return; }
  marca.hidden = false;
  Object.assign(marca.style, { left: a.x + 'px', top: a.y + 'px', width: (b.x - a.x) + 'px', height: (b.y - a.y) + 'px' });
}
function apagarCampo() { if (marca) marca.remove(); marca = marcaRect = null; }
function desenharCampo(rect, previsto) {
  apagarCampo(); if (!rect) return;
  marcaRect = rect; marca = document.createElement('div');
  marca.className = 'campo-marca' + (previsto ? ' prev' : ''); document.body.appendChild(marca); posicionar();
}
const campoEm = (x, y) => campos.filter(c => x >= c.x && x <= c.x + c.w && y >= c.y && y <= c.y + c.h)
  .sort((a, b) => a.w * a.h - b.w * b.h)[0];

// Depois de cada ação: se o browser ficou com um campo de texto ativo, abre o teclado e destaca-o; se não, fecha-o
function aposAcao() {
  if (campoAtivo) {
    if (document.activeElement !== texto) { focoPorToque = true; texto.focus({ preventScroll: true }); }
    desenharCampo((ultimoToque && campoEm(ultimoToque.x, ultimoToque.y)) || (campos.length === 1 ? campos[0] : null), false);
  } else {
    apagarCampo();
    if (focoPorToque && document.activeElement === texto) { texto.blur(); focoPorToque = false; }
  }
}

// Cada comando só é aceite quando o anterior terminou
const original = comandoBrowser;
comandoBrowser = function (evento) {
  if (pend) return Promise.reject(new Error('A ação anterior ainda não terminou.'));
  filaComandos = Promise.resolve(); // uma falha antiga não bloqueia comandos novos
  clearTimeout(avisoTimer); aviso = '';
  const t = evento && evento.t;
  if (t === 'click') {
    ultimoToque = { x: evento.x, y: evento.y };
    ondaToque(evento.x, evento.y); // mostra já onde clicaste
    const c = campoEm(evento.x, evento.y);
    desenharCampo(c, true); // contorno tracejado até o browser confirmar
    // O foco tem de acontecer já, durante o toque, para o telemóvel abrir o teclado
    if (!$('precisao').open) {
      if (c) { focoPorToque = true; texto.focus({ preventScroll: true }); }
      else if (focoPorToque && document.activeElement === texto) { texto.blur(); focoPorToque = false; }
    }
  } else if (t === 'scroll' || t === 'back' || t === 'reload' || t === 'goto' || (t === 'key' && evento.key !== 'Backspace')) {
    ultimoToque = null; apagarCampo(); // a página mexeu: o contorno antigo já não serve
  }
  const meu = pend = { t, n: 0, enviado: 0, timer: 0 };
  // Se o envio para o GitHub encravar, os botões não podem ficar bloqueados para sempre
  meu.timer = setTimeout(() => { libertar(true); aposAcao(); }, LIMITE_ENVIO);
  atualizar();
  return original(evento).then(r => {
    if (pend === meu) {
      clearTimeout(meu.timer); meu.n = sequenciaControlo; meu.enviado = Date.now();
      meu.timer = setTimeout(() => { libertar(true); aposAcao(); }, NAVEGACAO[t] ? LIMITE_NAVEGACAO : LIMITE_ACAO);
    }
    return r;
  }, e => { if (pend === meu) { clearTimeout(meu.timer); clearTimeout(avisoTimer); pend = null; apagarCampo(); atualizar(); } throw e; });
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
    posicionar(); // a imagem foi substituída
  } catch {}
  return r;
};

// Enquanto está ocupado, toques na imagem são ignorados (sem mensagens de erro)
$('vista').addEventListener('click', ev => { if (pend) { ev.stopImmediatePropagation(); ev.preventDefault(); } }, true);
$('vista').addEventListener('scroll', posicionar, { passive: true });
window.addEventListener('resize', posicionar);
if (window.visualViewport) window.visualViewport.addEventListener('resize', posicionar);
prec.addEventListener('click', () => setTimeout(atualizar, 0));
new MutationObserver(() => {
  if (caixa.hidden) { if (pend) { clearTimeout(pend.timer); pend = null; } aviso = ''; falhas = 0; campos = []; campoAtivo = false; focoPorToque = false; ultimoToque = null; apagarCampo(); }
  atualizar();
}).observe(caixa, { attributes: true, attributeFilter: ['hidden'] });
atualizar();

// ── Assumir o controlo: só avisa de uma tarefa em curso se ela existir mesmo ──
// tipoTarefa: 'ia' = a IA está a trabalhar · 'controlo' = o browser de controlo está a arrancar · '' = nada
let tipoTarefa = '';
const correrAntes = correr;
correr = async function () {
  tipoTarefa = 'ia';
  try { return await correrAntes.apply(this, arguments); }
  finally { if (!ativo && tipoTarefa === 'ia') tipoTarefa = ''; }
};
$('ctrlBtn').onclick = async () => {
  if (!cfg.token || !cfg.repo) { abrirCfg(); return; }
  if (sessaoBrowser && sessaoBrowser.human) {
    if (falhas === 0) { $('controlos').hidden = false; addPasso('pointer', 'O controlo do browser já está ativo: usa os botões por baixo da imagem.'); return; }
    // o browser deixou de responder: reiniciar em vez de ficar preso
    if (!confirm('O browser deixou de responder. Queres reiniciar o controlo?')) return;
    parar(); sessaoBrowser = null; $('controlos').hidden = true;
  } else if (ativo && tipoTarefa === 'controlo') {
    addPasso('clock', 'O browser ainda está a arrancar (pode demorar cerca de 1 minuto). Aguarda ou carrega em Parar.'); return;
  } else if (ativo && tipoTarefa === 'ia') {
    if (!confirm('A IA ainda está a trabalhar numa tarefa. Queres parar a IA e assumir o controlo do browser?')) return;
    parar(); add('passo', 'Tarefa da IA parada.');
  } else if (ativo) {
    parar(); // ligação antiga ao browser, sem tarefa real: descarta-se em vez de bloquear
  }
  limparTarefaBrowser(); // referência a uma tarefa antiga que já não serve
  const alvo = urlAtualBrowser();
  if (!alvo) { add('erro', 'Ainda não há uma página aberta para assumir. Abre primeiro uma página no browser da IA; depois toca em Controlo.'); return; }
  const meu = ++turno;
  ativo = true; tipoTarefa = 'controlo'; botao();
  addPasso('pointer', 'A iniciar o controlo do browser pela branch results do GitHub (pode demorar cerca de 1 minuto).');
  try {
    const r = await correrNavegador(alvo, '', meu, { manual: true });
    if (r && meu === turno) {
      mostrar(r.data, r.blob);
      if (r.data.error) add('erro', r.data.error); else addPasso('pointer', 'Controlo concluído.');
    }
  } catch (e) { if (meu === turno) add('erro', e.message); }
  finally { if (meu === turno) { ativo = false; tipoTarefa = ''; botao(); } }
};
})();
