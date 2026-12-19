// explorar.js — navegação mais inteligente para o Agente Web.
// Acrescenta as ferramentas "pesquisar" e "explorar", memória de páginas visitadas e limite de pesquisas por tarefa.
// Carregar no fim do <body> de index.html, depois de vm-client.js:
// <script src="explorar.js"></script>
(() => {
'use strict';

// Correção: a app lançava o workflow na branch "controlo-manual", que já não existe (erro 422). Usa sempre main.
const cn = correrNavegador;
correrNavegador = function () { if (!ramo || ramo === 'controlo-manual') ramo = 'main'; return cn.apply(this, arguments); };

// ───────── Scripts que correm DENTRO do Chrome do runner (browser/run.js) ─────────
// Escritos como funções normais e convertidos em texto com toString(): assim são verificáveis e testáveis.

// Pesquisa na web num único Chrome. Tenta DuckDuckGo, depois Bing e Google, sem voltar à IA entre tentativas.
async function pesquisadorWeb(A, page, log) {
  const MOTORES = [
    { nome: 'DuckDuckGo', url: q => 'https://html.duckduckgo.com/html/?q=' + encodeURIComponent(q) },
    { nome: 'Bing', url: q => 'https://www.bing.com/search?q=' + encodeURIComponent(q) },
    { nome: 'Google', url: q => 'https://www.google.com/search?q=' + encodeURIComponent(q) },
  ];
  const BLOQUEIO = /unusual traffic|are you a robot|verify you are human|captcha|not a robot|tr[áa]fego incomum|n[ãa]o sou um rob[ôo]|anomaly/i;
  const ANUNCIO = /duckduckgo\.com\/y\.js|bing\.com\/aclick|googleadservices|doubleclick/i;
  const tentativas = [];
  for (const m of MOTORES) {
    let resultados = [], estado = 'ok';
    try {
      await page.goto(m.url(A.consulta), { waitUntil: 'domcontentloaded', timeout: 25000 });
      await page.waitForTimeout(1200);
      resultados = await page.evaluate(() => {
        const limpo = t => String(t || '').replace(/\s+/g, ' ').trim();
        const real = h => {
          try {
            const u = new URL(h, location.href);
            if (/duckduckgo\.com$/.test(u.hostname) && u.searchParams.get('uddg')) return u.searchParams.get('uddg');
            const b = u.searchParams.get('u') || '';
            if (/bing\.com$/.test(u.hostname) && u.pathname === '/ck/a' && /^a1/.test(b)) return atob(b.slice(2).replace(/-/g, '+').replace(/_/g, '/'));
            return u.href;
          } catch { return ''; }
        };
        const motores = [
          ['.result', '.result__a', '.result__snippet'],
          ['li.b_algo', 'h2 a', '.b_caption p, .b_lineclamp2, .b_lineclamp3'],
          ['#search .g, #rso .g', 'a:has(h3)', '.VwiC3b, [data-sncf]'],
        ];
        const out = [];
        for (const [bloco, titulo, resumo] of motores) {
          for (const b of document.querySelectorAll(bloco)) {
            if (b.classList.contains('result--ad')) continue;
            const a = b.querySelector(titulo); if (!a) continue;
            const url = real(a.href); if (!/^https?:/.test(url)) continue;
            const r = b.querySelector(resumo);
            out.push({ titulo: limpo(a.innerText).slice(0, 120), url, resumo: r ? limpo(r.innerText).slice(0, 220) : '' });
          }
          if (out.length) break;
        }
        return out;
      });
      resultados = resultados.filter(r => r.titulo && !ANUNCIO.test(r.url));
      if (!resultados.length) {
        const t = await page.evaluate(() => (document.body ? document.body.innerText : '').slice(0, 2000)).catch(() => '');
        estado = BLOQUEIO.test(t) ? 'bloqueado (captcha)' : 'sem resultados';
      }
    } catch (e) { estado = 'erro: ' + String(e && e.message || e).slice(0, 80); }
    tentativas.push({ motor: m.nome, estado });
    if (resultados.length) {
      const vistos = new Set();
      resultados = resultados.filter(r => !vistos.has(r.url) && vistos.add(r.url)).slice(0, A.max || 8);
      return { motor: m.nome, consulta: A.consulta, resultados, tentativas };
    }
  }
  return { motor: '', consulta: A.consulta, resultados: [], tentativas };
}

// Explora uma página como uma pessoa: fecha cookies, faz scroll até ao fim, procura os termos no texto,
// usa a pesquisa do próprio site e segue os links mais relevantes do mesmo site.
async function exploradorPagina(A, page, log, seBloqueado) {
  const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const dec = s => { try { return decodeURIComponent(s); } catch { return s; } };
  const termos = (A.termos || []).map(norm).filter(Boolean);
  const pontuar = s => { const n = norm(s); return termos.filter(t => n.includes(t)).length; };
  const dormir = ms => page.waitForTimeout(ms);

  async function abrir(url) {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(e => log('goto ' + url + ': ' + String(e.message).slice(0, 100)));
    await dormir(1200);
    await seBloqueado(); // captcha: pede ajuda ao utilizador em vez de fugir para outro site
    await page.getByRole('button', { name: /^(aceitar( tudo| todos)?|aceito|concordo|accept( all)?( cookies)?|allow all|agree|i agree|got it)$/i })
      .first().click({ timeout: 1200 }).catch(() => {});
  }
  async function lerPagina() {
    await page.evaluate(() => document.querySelectorAll('details').forEach(d => { d.open = true; })).catch(() => {});
    for (let i = 0; i < 30; i++) { // scroll por ecrãs até ao fim, para carregar conteúdo preguiçoso
      const r = await page.evaluate(() => { scrollBy(0, Math.round(innerHeight * 0.9)); return { y: scrollY + innerHeight, h: document.documentElement.scrollHeight }; }).catch(() => null);
      if (!r) break;
      await dormir(300);
      if (r.y >= r.h - 4) break;
    }
    await page.evaluate(() => scrollTo(0, 0)).catch(() => {});
    return await page.evaluate(() => ({
      url: location.href, titulo: document.title, altura: document.documentElement.scrollHeight,
      texto: document.body ? document.body.innerText : '',
      links: [...document.querySelectorAll('a[href]')].map(a => ({ t: (a.innerText || a.getAttribute('aria-label') || a.title || '').replace(/\s+/g, ' ').trim().slice(0, 100), u: a.href })).filter(l => /^https?:/.test(l.u)),
    }));
  }
  function achar(texto) { // trechos à volta de cada termo (a posição é aproximada)
    const n = norm(texto), res = [], usados = [];
    for (const t of termos) {
      let i = 0, k = 0;
      while ((i = n.indexOf(t, i)) !== -1 && k < 3) {
        if (!usados.some(u => Math.abs(u - i) < 300)) {
          usados.push(i); k++;
          res.push({ termo: t, pos: Math.round(i / n.length * 100) + '%', trecho: texto.slice(Math.max(0, i - 160), i + t.length + 240).replace(/\s+/g, ' ').trim() });
        }
        i += t.length;
      }
    }
    return res.slice(0, 8);
  }
  function melhoresLinks(p, vistos) {
    const origem = new URL(p.url).origin, unicos = new Map();
    for (const l of p.links) {
      const u = l.u.split('#')[0];
      if (!l.t || vistos.has(u) || unicos.has(u) || /\.(jpe?g|png|gif|svg|webp|zip|mp4|css|js|pdf)(\?|$)/i.test(u)) continue;
      const mesmaOrigem = u.startsWith(origem);
      unicos.set(u, { t: l.t, u, mesmaOrigem, pts: pontuar(l.t + ' ' + dec(u)) * 3 + (mesmaOrigem ? 1 : 0) });
    }
    return [...unicos.values()].sort((a, b) => b.pts - a.pts).slice(0, 15);
  }
  async function buscarNoSite() {
    const sel = 'input[type=search], [role=searchbox], input[name=q], input[name=s], input[name=query], input[name=search], input[name=keyword], input[placeholder*="esquis" i], input[placeholder*="earch" i], input[aria-label*="esquis" i], input[aria-label*="earch" i]';
    let campo = page.locator(sel).first();
    if (!(await campo.isVisible({ timeout: 800 }).catch(() => false))) {
      await page.locator('button[aria-label*="esquis" i], button[aria-label*="earch" i], [class*="search" i] > button').first().click({ timeout: 1000 }).catch(() => {});
      await dormir(500);
      campo = page.locator(sel).first();
      if (!(await campo.isVisible({ timeout: 800 }).catch(() => false))) return false;
    }
    try {
      await campo.fill((A.termos || []).join(' ').slice(0, 100), { timeout: 3000 });
      await campo.press('Enter', { timeout: 3000 });
    } catch { return false; }
    await page.waitForLoadState('domcontentloaded', { timeout: 10000 }).catch(() => {});
    await dormir(1500);
    return true;
  }
  const resumir = (p, extra = {}) => {
    const achados = achar(p.texto), plano = p.texto.replace(/\s+/g, ' ').trim();
    return { url: p.url, titulo: p.titulo, altura: p.altura, caracteres: p.texto.length, achados,
      topo: !termos.length ? plano.slice(0, 3000) : achados.length ? '' : plano.slice(0, 500), ...extra };
  };

  const vistos = new Set(), paginas = [];
  await abrir(A.url);
  let p = await lerPagina();
  vistos.add(p.url.split('#')[0]);
  let atual = resumir(p); paginas.push(atual);
  let links = melhoresLinks(p, vistos), buscaFeita = false;

  if (termos.length && !atual.achados.length) {
    if (A.buscarNoSite !== false && await buscarNoSite()) {
      buscaFeita = true;
      p = await lerPagina(); vistos.add(p.url.split('#')[0]);
      atual = resumir(p, { viaBuscaDoSite: true }); paginas.push(atual);
      const todos = new Map();
      for (const l of [...melhoresLinks(p, vistos), ...links]) if (!todos.has(l.u)) todos.set(l.u, l);
      links = [...todos.values()].sort((a, b) => b.pts - a.pts).slice(0, 15);
    }
    let seguir = Math.max(0, Math.min(3, A.seguir == null ? 2 : A.seguir));
    for (const l of links.filter(l => l.pts > 0 && l.mesmaOrigem)) {
      if (!seguir || paginas.some(x => x.achados.length >= 3)) break;
      if (vistos.has(l.u)) continue;
      seguir--;
      try {
        await abrir(l.u); p = await lerPagina(); vistos.add(l.u); vistos.add(p.url.split('#')[0]);
        paginas.push(resumir(p, { viaLink: l.t }));
      } catch (e) { log('link ' + l.u + ': ' + String(e.message || e).slice(0, 100)); }
    }
  }
  return { paginas, buscaDoSite: buscaFeita, links: links.filter(l => !vistos.has(l.u)).slice(0, 10).map(l => ({ t: l.t, u: l.u })) };
}

// ───────── Lado da app: ferramentas, memória da tarefa e limites ─────────
const MOTOR_RE = /google\.[a-z.]+\/search|bing\.com\/search|duckduckgo\.com\/(html\/?)?\?q=|search\.brave\.com|search\.yahoo\.com|ecosia\.org\/search/i;
const MAX_PESQUISAS = 3;
const corte = (s, n) => { s = String(s || ''); return s.length > n ? s.slice(0, n) + '…' : s; };
const normUrl = u => { try { const x = new URL(/^https?:\/\//i.test(u) ? u : 'https://' + u); x.hash = ''; return x.href.replace(/\/$/, '').toLowerCase(); } catch { return String(u || '').toLowerCase(); } };

// Estado da tarefa atual: reinicia sozinho quando começa uma tarefa nova (inicio muda em correr)
let est = { inicio: -1, pesquisas: 0, consultas: new Set(), cache: new Map() };
function estado() {
  if (est.inicio !== inicio) est = { inicio, pesquisas: 0, consultas: new Set(), cache: new Map() };
  return est;
}
const MSG_LIMITE = 'Já fizeste ' + MAX_PESQUISAS + ' pesquisas nesta tarefa. NÃO pesquises mais nem mudes de motor. Usa os links/resultados que já tens com explorar(url, termos), tenta o site oficial diretamente, ou termina com o que encontraste (diz o que tentaste) ou pergunta ao utilizador.';

function formatarPesquisa(o) {
  const tent = o.tentativas.map(t => t.motor + ': ' + t.estado).join(' · ');
  if (!o.resultados.length)
    return 'PESQUISA "' + o.consulta + '" sem resultados (' + tent + '). Não repitas a mesma pesquisa: reformula UMA vez, ou abre um site oficial com explorar, ou explica ao utilizador.';
  return 'PESQUISA "' + o.consulta + '" via ' + o.motor + ' (' + tent + ')\n' +
    o.resultados.map((r, i) => (i + 1) + '. ' + r.titulo + ' — ' + r.url + (r.resumo ? '\n   ' + r.resumo : '')).join('\n') +
    '\n\nPróximo passo: escolhe o resultado mais provável e usa explorar(url, termos). Não voltes a pesquisar o mesmo.';
}
function formatarExplorar(o) {
  const partes = (o.paginas || []).map((p, i) => {
    let t = '── Página ' + (i + 1) + ': ' + (p.titulo || '(sem título)') + '\n' + p.url + '\n' +
      (p.viaBuscaDoSite ? '(resultado da pesquisa do próprio site) ' : '') + (p.viaLink ? '(seguiu o link "' + p.viaLink + '") ' : '') +
      'scroll completo · ' + p.altura + 'px · ' + p.caracteres + ' caracteres de texto\n';
    t += p.achados.length ? 'ACHADOS:\n' + p.achados.map(a => ' • [' + a.termo + ' @' + a.pos + '] ' + a.trecho).join('\n') + '\n'
      : p.topo ? 'Sem os termos nesta página. INÍCIO DO TEXTO:\n' + p.topo + '\n' : '';
    return t;
  });
  const links = (o.links || []).length ? '\nOUTROS LINKS DO SITE (ainda não visitados):\n' + o.links.map(l => ' - ' + l.t + ' → ' + l.u).join('\n') : '';
  return corte(partes.join('\n') + links, 7000);
}

async function correrScript(url, corpoFn, args, meu) {
  const script = 'const A = ' + JSON.stringify(args) + ';\nreturn await (' + corpoFn.toString() + ')(A, page, log, seBloqueado);';
  const r = await correrNavegador(url, script, meu);
  if (!r || meu !== turno) return null;
  mostrar(r.data, r.blob);
  if (r.data.error) throw new Error(r.data.error);
  if (!r.data.returned || typeof r.data.returned !== 'object') throw new Error('O script não devolveu resultados.');
  return r.data.returned;
}

async function pesquisar(a, meu) {
  const e = estado(), q = String(a.consulta || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (!q) return 'Falta a consulta.';
  if (e.consultas.has(q.toLowerCase())) return 'Já pesquisaste isto nesta tarefa. Não repitas: usa os resultados anteriores com explorar(url, termos).';
  if (e.pesquisas >= MAX_PESQUISAS) return MSG_LIMITE;
  e.pesquisas++; e.consultas.add(q.toLowerCase());
  addPasso('globe', 'A pesquisar: ' + q);
  const o = await correrScript('about:blank', pesquisadorWeb, { consulta: q, max: 8 }, meu);
  return o ? formatarPesquisa(o) : '';
}

async function explorar(a, meu) {
  const e = estado();
  let url = String(a.url || '').trim();
  if (!url) return 'Falta o endereço.';
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
  if (MOTOR_RE.test(url)) return 'Isto é uma página de motor de pesquisa. Usa pesquisar(consulta).';
  const termos = (Array.isArray(a.termos) ? a.termos : String(a.termos || '').split(',')).map(t => String(t).trim()).filter(Boolean).slice(0, 6);
  const chave = 'x|' + normUrl(url) + '|' + termos.join(',').toLowerCase();
  if (e.cache.has(chave)) return '[JÁ EXPLORADO nesta tarefa — mesmo resultado; não repitas, segue os links ou conclui]\n' + e.cache.get(chave);
  addPasso('scroll', 'A explorar ' + url + (termos.length ? ' à procura de: ' + termos.join(', ') : ''));
  const o = await correrScript(url, exploradorPagina, { url, termos, seguir: a.seguir, buscarNoSite: a.buscar_no_site }, meu);
  if (!o) return '';
  const txt = formatarExplorar(o);
  e.cache.set(chave, txt);
  return txt;
}

const T3 = (name, description, props = {}, req = []) => ({ type: 'function', function: { name, description, parameters: { type: 'object', properties: props, required: req } } });
TOOLS.push(
  T3('pesquisar', 'Pesquisa na web num único Chrome: tenta DuckDuckGo e, se bloquear, Bing e Google, e devolve uma lista de resultados (título, URL, resumo). Usa SEMPRE isto em vez de abrir motores de pesquisa. Máximo 3 pesquisas por tarefa', { consulta: { type: 'string' } }, ['consulta']),
  T3('explorar', 'Explora uma página como uma pessoa: fecha cookies, faz scroll até ao fim, procura os termos no texto (com contexto), usa a pesquisa do próprio site e segue os links mais relevantes do mesmo site. Usa quando chegares a um site e precisares de encontrar algo lá dentro', {
    url: { type: 'string' },
    termos: { type: 'array', items: { type: 'string' }, description: 'Palavras a procurar na página e no site (ex.: ["horário", "contactos"])' },
    seguir: { type: 'integer', description: 'Quantos links relevantes do site seguir se não achar (0 a 3, por omissão 2)' },
    buscar_no_site: { type: 'boolean', description: 'Usar a caixa de pesquisa do site se não achar (por omissão true)' } }, ['url'])
);

const f2 = ferramenta;
ferramenta = async function (nome, a, meu) {
  if (nome === 'pesquisar') return pesquisar(a, meu);
  if (nome === 'explorar') return explorar(a, meu);
  const e = estado();
  if (nome === 'abrir') {
    const url = String(a.url || '').trim();
    if (MOTOR_RE.test(url)) { // abrir um motor à mão passa a ser uma pesquisa normal (um só Chrome, sem andar às voltas)
      let q = ''; try { q = new URL(/^https?:\/\//i.test(url) ? url : 'https://' + url).searchParams.get('q') || ''; } catch {}
      return q ? pesquisar({ consulta: q }, meu) : 'Para pesquisar usa pesquisar(consulta).';
    }
    const chave = 'a|' + normUrl(url);
    if (e.cache.has(chave)) return '[JÁ ABERTO nesta tarefa — mesmo resultado; não reabras. Usa explorar(url, termos) para procurar dentro do site]\n' + e.cache.get(chave);
    const r = await f2(nome, a, meu);
    if (r) e.cache.set(chave, corte(r, 5000));
    return r;
  }
  if (nome === 'executar_script' && MOTOR_RE.test(String(a.script || ''))) {
    if (e.pesquisas >= MAX_PESQUISAS) return MSG_LIMITE;
    e.pesquisas++;
  }
  return f2(nome, a, meu);
};

// Regras de navegação no prompt de sistema (acrescentadas a cada pedido, como faz o vm-client.js)
const REGRAS = '\n\nNAVEGAÇÃO (estas regras têm prioridade sobre qualquer regra anterior de pesquisa):\n' +
  '- Para pesquisar na web usa SEMPRE pesquisar(consulta). Ela já tenta DuckDuckGo, Bing e Google no mesmo Chrome. Nunca abras motores de pesquisa à mão nem mudes de motor: máximo ' + MAX_PESQUISAS + ' pesquisas por tarefa.\n' +
  '- Quando chegares a um site, NÃO saias à primeira: usa explorar(url, termos). Ela faz scroll a toda a página, procura os termos no texto, usa a pesquisa do próprio site e segue os links relevantes. Só voltas à web se explorar falhar em 2 páginas do mesmo site.\n' +
  '- Nunca abras o mesmo URL duas vezes. Se o resultado diz JÁ ABERTO ou JÁ EXPLORADO, muda de abordagem.\n' +
  '- Se não encontrares o que pediram, termina com terminar(): diz o que tentaste, o que encontraste e o que falta. Não continues às voltas.';
const e2 = enxutas;
enxutas = function () {
  const r = e2();
  if (!r[0].content.includes('NAVEGAÇÃO (estas regras')) r[0] = { ...r[0], content: r[0].content + REGRAS };
  return r;
};
})();
