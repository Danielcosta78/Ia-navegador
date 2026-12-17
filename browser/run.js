const { chromium } = require('playwright-core');
const fs = require('fs');
const http = require('http');
const crypto = require('crypto');
const { spawn } = require('child_process');

const { TASK_ID, URL: RAW_TARGET, SCRIPT_B64, MANUAL, H } = process.env;
const GH_TOKEN = (process.env.GH_TOKEN || process.env.GITHUB_TOKEN || '').trim();
const GH_REPOSITORY = (process.env.GITHUB_REPOSITORY || '').trim();
delete process.env.GH_TOKEN;
delete process.env.GITHUB_TOKEN;
// H = SHA-256 da chave que a app gerou para esta tarefa. A chave em si nunca chega aqui:
// só quem abrir o link a partir da app a conhece, e é o que dá acesso ao controlo.
const CHAVE_H = /^[a-f0-9]{64}$/.test(H || '') ? H : '';
const MODO_MANUAL = MANUAL === 'true';
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

// Se escreveres só "google.pt", acrescenta https:// automaticamente
const TARGET = RAW_TARGET && !/^[a-z][a-z0-9+.-]*:\/\//i.test(RAW_TARGET.trim())
  ? 'https://' + RAW_TARGET.trim()
  : (RAW_TARGET || '').trim();

// ───── Controlo manual: tu assumes o browser quando a IA não consegue passar ─────
const TOKEN = crypto.randomBytes(18).toString('hex');
let browser, page, atual;
let humano = false, devolvido = false, viu = false, paginaControloAberta = false, chaveControloRejeitada = false;
let ultimoPing = 0, pausaMs = 0, pausaAtiva = 0;
let servidorP = null, tunel = null, srv = null, fotoP = null;
let credencialPendente = null;
const segredos = [];
let registar = () => {};

// Deteta captcha ou verificação de "és humano" (ignora o selo pequeno do reCAPTCHA invisível)
const DETETAR = () => {
  const vis = (e) => {
    const r = e.getBoundingClientRect();
    const s = getComputedStyle(e);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
  };
  const ifr = [...document.querySelectorAll('iframe')].some((f) => {
    if (!/recaptcha\/api2\/(anchor|bframe)|hcaptcha\.com|challenges\.cloudflare\.com/i.test(f.src || '')) return false;
    const r = f.getBoundingClientRect();
    return vis(f) && r.width >= 250 && r.height >= 60 && !(r.width <= 262 && r.height <= 62);
  });
  const t = (document.title + ' ' + (document.body ? document.body.innerText : '')).slice(0, 3000);
  const txt = /verify you are human|are you a robot|i'?m not a robot|unusual traffic|just a moment|checking your browser|n[ãa]o sou um rob[ôo]|verifique que [ée] humano|confirme que [ée] humano|tr[áa]fego incomum/i.test(t);
  return ifr || txt;
};

function paginaAtiva() {
  return atual && !atual.isClosed() ? atual : page;
}

function foto() {
  if (!fotoP) {
    const p = paginaAtiva().screenshot({ type: 'jpeg', quality: 60 }).catch(() => null);
    fotoP = p;
    p.then(() => setTimeout(() => { fotoP = null; }, 300));
  }
  return fotoP;
}

async function aplicar(e) {
  const p = paginaAtiva();
  const n = (v) => {
    v = Number(v);
    if (!Number.isFinite(v)) throw new Error('número inválido');
    return v;
  };
  switch (e.t) {
    case 'click': await p.mouse.click(n(e.x), n(e.y)); break;
    case 'type': await p.keyboard.type(String(e.text || '').slice(0, 500), { delay: 25 }); break;
    case 'key':
      if (!/^(Enter|Tab|Backspace|Escape|Delete|Arrow(Up|Down|Left|Right))$/.test(e.key)) throw new Error('tecla inválida');
      await p.keyboard.press(e.key);
      break;
    case 'scroll':
      await p.mouse.move(640, 400);
      await p.mouse.wheel(0, Math.max(-2000, Math.min(2000, n(e.dy))));
      break;
    case 'back': await p.goBack({ timeout: 10000 }).catch(() => {}); break;
    case 'reload': await p.reload({ timeout: 15000 }).catch(() => {}); break;
    case 'goto': {
      let u = String(e.url || '').trim();
      if (!u) break;
      if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
      await p.goto(u, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
      break;
    }
    case 'done': devolvido = true; break;
    default: throw new Error('evento desconhecido');
  }
}

// A página de controlo é pública, mas tudo o resto exige a chave (cabeçalho X-S)
function chaveCerta(req) {
  const s = String(req.headers['x-s'] || '');
  if (!CHAVE_H || !/^[a-f0-9]{16,64}$/.test(s)) return false;
  const h = crypto.createHash('sha256').update(s).digest('hex');
  return crypto.timingSafeEqual(Buffer.from(h), Buffer.from(CHAVE_H));
}

function atender(req, res) {
  const prefixo = '/c/' + TOKEN + '/';
  const caminho = (req.url || '').split('?')[0];
  const cab = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'Referrer-Policy': 'no-referrer' };
  if (!caminho.startsWith(prefixo)) { res.writeHead(404, cab); return res.end(); }
  const rota = caminho.slice(prefixo.length);
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, X-S' };
  if (req.method === 'OPTIONS' && rota === 'credenciais') { res.writeHead(204, { ...cab, ...cors }); return res.end(); }
  const json = (c, o) => { res.writeHead(c, { ...cab, ...(rota === 'credenciais' ? cors : {}), 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (req.method === 'GET' && rota === '') {
    paginaControloAberta = true;
    res.writeHead(200, { ...cab, 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(fs.readFileSync(__dirname + '/controlo.html'));
  }
  if (!chaveCerta(req)) {
    if (req.method === 'GET' && rota === 'shot') chaveControloRejeitada = true;
    return json(401, { erro: 'chave inválida' });
  }
  ultimoPing = Date.now();
  if (req.method === 'GET' && rota === 'shot') {
    viu = true;
    return foto().then((b) => {
      if (!b) return json(503, { erro: 'sem imagem' });
      res.writeHead(200, { ...cab, 'Content-Type': 'image/jpeg', 'X-Modo': humano ? 'humano' : 'ia',
        'X-Url': encodeURIComponent(paginaAtiva().url()) });
      res.end(b);
    });
  }
  if (req.method === 'POST' && rota === 'credenciais') {
    if (!chaveCerta(req)) return json(401, { erro: 'chave inválida' });
    let corpo = '';
    req.on('data', (c) => { corpo += c; if (corpo.length > 8192) req.destroy(); });
    req.on('end', () => {
      try {
        const d = JSON.parse(corpo || '{}');
        const pendente = credencialPendente;
        if (!pendente) return json(409, { erro: 'não há pedido de credenciais pendente' });
        if (String(d.host || '').toLowerCase() !== pendente.host) return json(400, { erro: 'o domínio não corresponde ao pedido' });
        credencialPendente = null;
        clearTimeout(pendente.timer);
        if (d.error) { pendente.reject(new Error(String(d.error).slice(0, 200))); return json(200, { ok: true }); }
        const username = String(d.username || '').slice(0, 1000);
        const password = String(d.password || '').slice(0, 2000);
        if (!username || !password) { pendente.reject(new Error('A credencial guardada está incompleta.')); return json(400, { erro: 'credencial incompleta' }); }
        segredos.push(username, password);
        pendente.resolve({ username, password });
        json(200, { ok: true });
      } catch { json(400, { erro: 'pedido de credenciais inválido' }); }
    });
    return;
  }
  if (req.method === 'POST' && rota === 'ev') {
    let corpo = '';
    req.on('data', (c) => { corpo += c; if (corpo.length > 4096) req.destroy(); });
    req.on('end', async () => {
      // Só aceita comandos enquanto o controlo é teu, para não atrapalhar a IA
      if (!humano) return json(409, { erro: 'A IA tem o controlo.' });
      try { await aplicar(JSON.parse(corpo || '{}')); json(200, { ok: true }); }
      catch (e) { json(400, { erro: String(e.message || e).slice(0, 200) }); }
    });
    return;
  }
  res.writeHead(404, cab); res.end();
}

async function dnsPublicoDisponivel(host) {
  const resolvedores = ['https://cloudflare-dns.com/dns-query', 'https://dns.google/resolve'];
  const respostas = await Promise.all(resolvedores.map(async (endpoint) => {
    try {
      const url = endpoint + '?name=' + encodeURIComponent(host) + '&type=A';
      const r = await fetch(url, { headers: { Accept: 'application/dns-json' }, cache: 'no-store', signal: AbortSignal.timeout(6000) });
      if (!r.ok) return false;
      const d = await r.json();
      return d.Status === 0 && Array.isArray(d.Answer) && d.Answer.some((a) => a && (a.type === 1 || a.type === 28));
    } catch { return false; }
  }));
  return respostas.every(Boolean);
}

function abrirControlo() {
  if (!servidorP) servidorP = new Promise((ok, no) => {
    let resolvido = false, anunciado = false;
    let cloudflaredLog = '';
    let timerAnuncio = null, timerDns = null, urlTunel = '';
    const terminar = (erro) => {
      if (resolvido) return;
      resolvido = true;
      clearTimeout(timerAnuncio);
      clearTimeout(timerDns);
      if (erro) no(erro);
      else ok(urlTunel + '/c/' + TOKEN + '/');
    };
    srv = http.createServer(atender);
    srv.listen(0, '127.0.0.1', () => {
      const porta = srv.address().port;
      tunel = spawn('/tmp/cloudflared', ['tunnel', '--no-autoupdate', '--protocol', 'http2', '--url', 'http://127.0.0.1:' + porta],
        { stdio: ['ignore', 'pipe', 'pipe'] });
      let registado = false, inicioDns = 0;
      const verificarDns = async () => {
        if (resolvido) return;
        let disponivel = false;
        try { disponivel = await dnsPublicoDisponivel(new URL(urlTunel).hostname); } catch {}
        if (resolvido) return;
        if (disponivel) {
          // Aguardar um pequeno intervalo depois de a resolução pública aparecer.
          timerDns = setTimeout(() => terminar(), 5000);
        } else if (Date.now() - inicioDns >= 120000) {
          terminar(new Error('O cloudflared anunciou um endereço, mas o hostname não foi confirmado em DNS público após 2 minutos. O link não foi publicado; tenta iniciar novamente.'));
        } else {
          timerDns = setTimeout(verificarDns, 5000);
        }
      };
      const ler = (b) => {
        cloudflaredLog = (cloudflaredLog + String(b)).slice(-3000);
        const m = /https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com/.exec(cloudflaredLog);
        if (m && !urlTunel) urlTunel = m[0];
        if (/Registered tunnel connection/.test(cloudflaredLog)) registado = true;
        if (urlTunel && registado && !anunciado) {
          anunciado = true;
          clearTimeout(timerAnuncio);
          inicioDns = Date.now();
          void verificarDns();
        }
      };
      tunel.stdout.on('data', ler);
      tunel.stderr.on('data', ler);
      tunel.on('error', (e) => terminar(new Error('Não consegui iniciar o túnel: ' + e.message)));
      tunel.on('exit', (code, signal) => terminar(new Error('O túnel fechou antes de ficar pronto (código ' + code + ', sinal ' + signal + '). ' + cloudflaredLog.trim())));
      timerAnuncio = setTimeout(() => terminar(new Error('O cloudflared não anunciou e registou um endereço após 2 minutos. ' + cloudflaredLog.trim())), 120000);
    });
  });
  return servidorP;
}

// Publica avisos na branch results; a chave de controlo nunca é guardada no GitHub.
async function avisar(motivo, link) {
  if (!GH_TOKEN || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(GH_REPOSITORY))
    throw new Error('Não consegui publicar o aviso: falta a autorização temporária do GitHub.');
  const caminho = `https://api.github.com/repos/${GH_REPOSITORY}/contents/links/${TASK_ID}.json`;
  const cabecalhos = { Authorization: 'Bearer ' + GH_TOKEN, Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': 'application/json' };
  const textoMotivo = String(motivo).replace(/\s+/g, ' ').slice(0, 200);
  const pedidoCredenciais = textoMotivo.startsWith('CREDENCIAIS:');
  const evento = { id: crypto.randomUUID(), tipo: pedidoCredenciais ? 'credenciais' : 'link', link,
    motivo: textoMotivo, ...(pedidoCredenciais ? { host: textoMotivo.slice('CREDENCIAIS:'.length).trim().toLowerCase() } : {}),
    criado: new Date().toISOString() };
  let ultimoErro = '';
  for (let tentativa = 0; tentativa < 8; tentativa++) {
    try {
      const atual = await fetch(caminho + '?ref=results', { headers: cabecalhos, cache: 'no-store', signal: AbortSignal.timeout(15000) });
      let sha, eventos = [];
      if (atual.ok) {
        const ficheiro = await atual.json();
        sha = ficheiro.sha;
        try {
          const existente = JSON.parse(Buffer.from(ficheiro.content || '', 'base64').toString('utf8'));
          if (existente.id === TASK_ID && Array.isArray(existente.eventos)) eventos = existente.eventos;
        } catch {}
        if (eventos.some((x) => x && x.id === evento.id)) return;
      } else if (atual.status !== 404) {
        ultimoErro = 'leitura HTTP ' + atual.status;
        if (![403, 429, 500, 502, 503, 504].includes(atual.status)) break;
        if (atual.status === 403) break;
        await new Promise((r) => setTimeout(r, Math.min(5000, 500 * (2 ** tentativa))));
        continue;
      }
      eventos = [...eventos, evento].slice(-30);
      const corpo = { message: 'aviso ' + TASK_ID, branch: 'results', content: Buffer.from(JSON.stringify({ id: TASK_ID, versao: 1, eventos })).toString('base64'), ...(sha ? { sha } : {}) };
      const resposta = await fetch(caminho, { method: 'PUT', headers: cabecalhos, body: JSON.stringify(corpo), cache: 'no-store', signal: AbortSignal.timeout(15000) });
      if (resposta.ok) return;
      ultimoErro = 'escrita HTTP ' + resposta.status;
      if (![404, 409, 422, 429, 500, 502, 503, 504].includes(resposta.status)) break;
    } catch (e) { ultimoErro = String(e.message || e).slice(0, 160); }
    await new Promise((r) => setTimeout(r, Math.min(5000, 500 * (2 ** tentativa))));
  }
  throw new Error('Não consegui publicar o aviso na branch results (' + ultimoErro + ').');
}

// Pára o script, avisa a app e espera que devolvas o controlo (máx. 20 min)
function motivoLinkSemImagem() {
  if (chaveControloRejeitada)
    return 'a página de controlo abriu, mas a chave segura do link foi rejeitada. Volta à aplicação e abre o link pelo botão apresentado, sem editar nem copiar o endereço.';
  if (paginaControloAberta)
    return 'a página de controlo abriu, mas o telemóvel não pediu a imagem do browser. O JavaScript da página ou a ligação ao túnel poderá ter sido bloqueada.';
  return 'nenhum pedido chegou à página de controlo. O link pode não ter sido aberto ou a ligação ao túnel pode ter sido bloqueada antes de chegar ao runner.';
}

async function pedirAjuda(motivo = 'Preciso de ajuda') {
  if (!CHAVE_H)
    throw new Error('Controlo manual indisponível: a app não enviou a chave. Atualiza a app (index.html) e o workflow.');
  if (!page) throw new Error('Não há página aberta.');
  const pausaInicio = Date.now(); pausaAtiva = pausaInicio;
  try {
    const link = await abrirControlo();
    const t0 = Date.now();
    devolvido = false; viu = false; paginaControloAberta = false; chaveControloRejeitada = false;
    ultimoPing = Date.now(); humano = true;
    try {
      await avisar(motivo, link);
      const fim = await new Promise((res) => {
        const iv = setInterval(() => {
          const agora = Date.now();
          let r = '';
          if (devolvido) r = 'ok';
          else if (agora - t0 > 20 * 60 * 1000) r = 'passaram 20 minutos';
          else if (!viu && agora - t0 > 10 * 60 * 1000) r = motivoLinkSemImagem();
          else if (viu && agora - ultimoPing > 4 * 60 * 1000) r = 'a página de controlo foi fechada';
          if (r) { clearInterval(iv); res(r); }
        }, 1000);
      });
      if (fim !== 'ok') throw new Error('O utilizador não devolveu o controlo: ' + fim + '.');
      registar('O utilizador assumiu o controlo durante ' + Math.round((Date.now() - t0) / 1000) + ' s e devolveu-o.');
      return 'O utilizador resolveu e devolveu o controlo.';
    } finally { humano = false; }
  } finally {
    pausaMs += Date.now() - pausaInicio;
    pausaAtiva = 0;
  }
}

// As credenciais são pedidas à app através do túnel temporário, nunca via IA ou inputs do workflow.
async function pedirCredenciais(host) {
  const dominio = String(host || '').trim().toLowerCase().replace(/\.$/, '');
  if (!/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(dominio))
    throw new Error('O pedido de credenciais tem de indicar o domínio do site.');
  let atual;
  try { atual = new URL(paginaAtiva().url()); } catch { throw new Error('Não há uma página segura aberta para usar credenciais.'); }
  if (atual.protocol !== 'https:' || atual.hostname.toLowerCase() !== dominio)
    throw new Error('As credenciais só podem ser pedidas para o hostname HTTPS atualmente aberto (' + atual.hostname + ').');
  if (!CHAVE_H) throw new Error('Cofre de credenciais indisponível: falta a chave temporária do controlo.');
  if (credencialPendente) throw new Error('Já existe um pedido de credenciais pendente.');
  const pausaInicio = Date.now(); pausaAtiva = pausaInicio;
  try {
    const link = await abrirControlo();
    const credenciais = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (credencialPendente) credencialPendente = null;
        reject(new Error('A app não disponibilizou credenciais para ' + dominio + ' a tempo.'));
      }, 120000);
      credencialPendente = { host: dominio, resolve, reject, timer };
    });
    try {
      await avisar('CREDENCIAIS:' + dominio, link);
      return await credenciais;
    } catch (e) {
      if (credencialPendente?.host === dominio) {
        clearTimeout(credencialPendente.timer);
        credencialPendente = null;
      }
      throw e;
    }
  } finally {
    pausaMs += Date.now() - pausaInicio;
    pausaAtiva = 0;
  }
}

// Se houver captcha ou verificação, pede ajuda. Devolve true se teve de pedir
async function seBloqueado() {
  const p = paginaAtiva();
  if (!(await p.evaluate(DETETAR).catch(() => false))) return false;
  let sitio = '';
  try { sitio = ' em ' + new URL(p.url()).hostname; } catch {}
  await pedirAjuda('Apareceu um captcha ou uma verificação' + sitio);
  return true;
}

(async () => {
  if (!/^[a-z0-9]{6,40}$/.test(TASK_ID || '')) {
    console.error('task_id inválido');
    process.exit(1);
  }

  fs.mkdirSync('/tmp/out', { recursive: true });
  const result = { id: TASK_ID, ok: false, logs: [] };
  const log = (...a) =>
    result.logs.push(a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '));
  registar = log;

  try {
    browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-sandbox'] });
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    context.setDefaultTimeout(15000);
    // Janelas novas (por exemplo login com Google) passam a ser a página que controlas
    context.on('page', (p) => {
      atual = p;
      p.on('close', () => { atual = context.pages().filter((x) => !x.isClosed()).pop() || page; });
    });
    page = await context.newPage();
    atual = page;

    if (MODO_MANUAL) {
      if (TARGET) await page.goto(TARGET, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch((e) => log('goto: ' + e.message));
      await pedirAjuda('Pediste para assumir o controlo do browser');
    } else if (SCRIPT_B64) {
      // O script recebe helpers para pedir ajuda, detetar bloqueios e obter credenciais sem expô-las à IA.
      const code = Buffer.from(SCRIPT_B64, 'base64').toString('utf8');
      const fn = new AsyncFunction('page', 'context', 'log', 'pedirAjuda', 'seBloqueado', 'pedirCredenciais', 'console', code);
      // O limite de 10 minutos exclui DNS lento, credenciais e controlo manual.
      const inicio = Date.now();
      let temporizador;
      const limite = new Promise((_, no) => {
        temporizador = setInterval(() => {
          if (Date.now() - inicio - pausaMs - (pausaAtiva ? Date.now() - pausaAtiva : 0) > 600000)
            no(new Error('O script demorou mais de 10 minutos (sem contar esperas de DNS, credenciais ou controlo manual).'));
        }, 1000);
      });
      let returned;
      const consoleSeguro = Object.freeze({ log() {}, info() {}, warn() {}, error() {}, debug() {} });
      try {
        returned = await Promise.race([fn(page, context, log, pedirAjuda, seBloqueado, pedirCredenciais, consoleSeguro), limite]);
      } finally {
        clearInterval(temporizador);
      }
      try {
        result.returned = returned === undefined ? null : JSON.parse(JSON.stringify(returned));
      } catch {
        result.returned = String(returned);
      }
    } else if (TARGET) {
      await page.goto(TARGET, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForTimeout(1500);
    }
    result.ok = true;
  } catch (e) {
    result.error = String(e && e.message ? e.message : e).slice(0, 1500);
  }

  // Estado final da página, mesmo que o script tenha falhado
  try {
    const alvo = page ? paginaAtiva() : null;
    if (alvo) {
      result.url = alvo.url();
      result.title = await alvo.title().catch(() => '');
      result.text = (await alvo.innerText('body').catch(() => '')).slice(0, 20000);
      result.elementos = await alvo.evaluate(() => {
        const visivel = (e) => {
          const r = e.getBoundingClientRect();
          const s = getComputedStyle(e);
          return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
        };
        const nome = (e) =>
          (e.matches('input[type="password"]') ? (e.getAttribute('aria-label') || e.placeholder || e.title || e.name || '') :
            (e.innerText || e.value || e.getAttribute('aria-label') || e.placeholder || e.title || e.alt || e.name || ''))
            .replace(/\s+/g, ' ').trim().slice(0, 80);
        return [...document.querySelectorAll('a[href],button,input,select,textarea,[role=button],[role=link]')]
          .filter(visivel).slice(0, 60)
          .map((e) => ({
            tag: e.tagName.toLowerCase(),
            type: e.type && e.tagName !== 'A' && e.tagName !== 'BUTTON' ? e.type : '',
            nome: nome(e),
            href: e.tagName === 'A' ? e.href.slice(0, 120) : '',
          }));
      }).catch(() => []);
      if (!segredos.length) {
        const shot = await alvo.screenshot({ type: 'jpeg', quality: 60 });
        fs.writeFileSync(`/tmp/out/${TASK_ID}.jpg`, shot);
        result.screenshot = true;
      }
    }
  } catch {}

  try { if (browser) await browser.close(); } catch {}
  if (credencialPendente) {
    clearTimeout(credencialPendente.timer);
    credencialPendente.reject(new Error('O browser terminou antes de receber as credenciais.'));
    credencialPendente = null;
  }
  try { if (tunel) tunel.kill(); } catch {}
  try { if (srv) srv.close(); } catch {}
  for (const segredo of segredos) {
    if (typeof segredo !== 'string' || !segredo) continue;
    const ocultar = (valor) => typeof valor === 'string' ? valor.split(segredo).join('[credencial protegida]') :
      Array.isArray(valor) ? valor.map(ocultar) : valor && typeof valor === 'object' ? Object.fromEntries(Object.entries(valor).map(([k, v]) => [k, ocultar(v)])) : valor;
    for (const k of Object.keys(result)) result[k] = ocultar(result[k]);
  }
  if (MODO_MANUAL) result.controloManual = {
    paginaAberta: paginaControloAberta,
    chaveRejeitada: chaveControloRejeitada,
    pedidoImagemAutenticado: viu,
  };
  fs.writeFileSync(`/tmp/out/${TASK_ID}.json`, JSON.stringify(result));
  process.exit(0);
})();
