const { chromium } = require('playwright-core');
const fs = require('fs');
const http = require('http');
const crypto = require('crypto');
const { spawn } = require('child_process');

const { TASK_ID, URL: RAW_TARGET, SCRIPT_B64, MANUAL, H } = process.env;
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
let humano = false, devolvido = false, viu = false, ultimoPing = 0, pausaMs = 0;
let servidorP = null, tunel = null, srv = null, fotoP = null;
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
  const json = (c, o) => { res.writeHead(c, { ...cab, 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (req.method === 'GET' && rota === '') {
    res.writeHead(200, { ...cab, 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(fs.readFileSync(__dirname + '/controlo.html'));
  }
  if (!chaveCerta(req)) return json(401, { erro: 'chave inválida' });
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

async function esperarControlo(link) {
  const limite = Date.now() + 50000;
  let ultimoErro = 'o endereço ainda não respondeu';
  while (Date.now() < limite) {
    try {
      const r = await fetch(link, { redirect: 'manual', signal: AbortSignal.timeout(5000) });
      const html = await r.text();
      if (r.status === 200 && html.includes('<title>Controlo do browser</title>')) return;
      ultimoErro = 'resposta HTTP ' + r.status + ' sem a página de controlo';
    } catch (e) { ultimoErro = String(e.message || e).slice(0, 160); }
    await new Promise((res) => setTimeout(res, 2000));
  }
  throw new Error('O túnel Cloudflare não conseguiu carregar a página de controlo (' + ultimoErro + ').');
}

function abrirControlo() {
  if (!servidorP) servidorP = new Promise((ok, no) => {
    let resolvido = false, anunciado = false;
    srv = http.createServer(atender);
    srv.listen(0, '127.0.0.1', () => {
      const porta = srv.address().port;
      tunel = spawn('/tmp/cloudflared', ['tunnel', '--no-autoupdate', '--protocol', 'http2', '--url', 'http://127.0.0.1:' + porta],
        { stdio: ['ignore', 'pipe', 'pipe'] });
      const ler = (b) => {
        const m = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/.exec(String(b));
        if (m && !anunciado) {
          anunciado = true;
          const link = m[0] + '/c/' + TOKEN + '/';
          esperarControlo(link).then(() => { if (!resolvido) { resolvido = true; ok(link); } })
            .catch((e) => { if (!resolvido) { resolvido = true; no(e); } });
        }
      };
      tunel.stdout.on('data', ler);
      tunel.stderr.on('data', ler);
      tunel.on('error', (e) => { if (!resolvido) { resolvido = true; no(new Error('Não consegui iniciar o túnel: ' + e.message)); } });
      tunel.on('exit', () => { if (!resolvido) { resolvido = true; no(new Error('O túnel fechou antes de ficar pronto.')); } });
      setTimeout(() => { if (!resolvido) { resolvido = true; no(new Error('O túnel demorou mais de 60 segundos a disponibilizar a página de controlo.')); } }, 60000);
    });
  });
  return servidorP;
}

// Envia o endereço do túnel para a app (que está à espera). Não leva a chave: a app é que a junta
async function avisar(motivo, link) {
  const r = await fetch('https://ntfy.sh/agw-' + TASK_ID, {
    method: 'POST',
    headers: { Title: 'Agente Web precisa de ti' },
    body: link + '\n' + String(motivo).replace(/\s+/g, ' ').slice(0, 200),
  });
  if (!r.ok) throw new Error('Não consegui avisar a app (' + r.status + ').');
}

// Pára o script, avisa a app e espera que devolvas o controlo (máx. 20 min)
async function pedirAjuda(motivo = 'Preciso de ajuda') {
  if (!CHAVE_H)
    throw new Error('Controlo manual indisponível: a app não enviou a chave. Atualiza a app (index.html) e o workflow.');
  if (!page) throw new Error('Não há página aberta.');
  const t0 = Date.now();
  const link = await abrirControlo();
  devolvido = false; viu = false; ultimoPing = Date.now(); humano = true;
  try {
    await avisar(motivo, link);
    const fim = await new Promise((res) => {
      const iv = setInterval(() => {
        const agora = Date.now();
        let r = '';
        if (devolvido) r = 'ok';
        else if (agora - t0 > 20 * 60 * 1000) r = 'passaram 20 minutos';
        else if (!viu && agora - t0 > 10 * 60 * 1000) r = 'ninguém abriu o link em 10 minutos';
        else if (viu && agora - ultimoPing > 4 * 60 * 1000) r = 'a página de controlo foi fechada';
        if (r) { clearInterval(iv); res(r); }
      }, 1000);
    });
    if (fim !== 'ok') throw new Error('O utilizador não devolveu o controlo: ' + fim + '.');
  } finally {
    humano = false;
    pausaMs += Date.now() - t0;
  }
  registar('O utilizador assumiu o controlo durante ' + Math.round((Date.now() - t0) / 1000) + ' s e devolveu-o.');
  return 'O utilizador resolveu e devolveu o controlo.';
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
      // O script recebe (page, context, log, pedirAjuda, seBloqueado) e pode devolver um valor
      const code = Buffer.from(SCRIPT_B64, 'base64').toString('utf8');
      const fn = new AsyncFunction('page', 'context', 'log', 'pedirAjuda', 'seBloqueado', code);
      // O limite de 2 minutos não conta o tempo em que tens o controlo
      const inicio = Date.now();
      let temporizador;
      const limite = new Promise((_, no) => {
        temporizador = setInterval(() => {
          if (Date.now() - inicio - pausaMs > 120000)
            no(new Error('O script demorou mais de 2 minutos (sem contar o tempo em que tiveste o controlo).'));
        }, 1000);
      });
      let returned;
      try {
        returned = await Promise.race([fn(page, context, log, pedirAjuda, seBloqueado), limite]);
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
          (e.innerText || e.value || e.getAttribute('aria-label') || e.placeholder || e.title || e.alt || e.name || '')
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
      const shot = await alvo.screenshot({ type: 'jpeg', quality: 60 });
      fs.writeFileSync(`/tmp/out/${TASK_ID}.jpg`, shot);
      result.screenshot = true;
    }
  } catch {}

  try { if (browser) await browser.close(); } catch {}
  try { if (tunel) tunel.kill(); } catch {}
  try { if (srv) srv.close(); } catch {}
  fs.writeFileSync(`/tmp/out/${TASK_ID}.json`, JSON.stringify(result));
  process.exit(0);
})();
