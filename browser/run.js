const { chromium } = require('playwright-core');
const fs = require('fs');
const crypto = require('crypto');

const { TASK_ID, URL: RAW_TARGET, SCRIPT_B64, MANUAL } = process.env;
const GH_TOKEN = (process.env.GH_TOKEN || process.env.GITHUB_TOKEN || '').trim();
const GH_REPOSITORY = (process.env.GITHUB_REPOSITORY || '').trim();
delete process.env.GH_TOKEN;
delete process.env.GITHUB_TOKEN;
const MODO_MANUAL = MANUAL === 'true';
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const TARGET = RAW_TARGET && !/^[a-z][a-z0-9+.-]*:\/\//i.test(RAW_TARGET.trim())
  ? 'https://' + RAW_TARGET.trim() : (RAW_TARGET || '').trim();

let browser, page, atual, humano = false;
let servidorPronto = false, credencialPendente = null, ultimoEvento = 0, ackPublicado = 0;
let registar = () => {};
let chavePrivada, chavePublica;
const segredos = [];
const apiBase = `https://api.github.com/repos/${GH_REPOSITORY}`;
const caminhoEstado = `results/${TASK_ID}.json`;
const caminhoImagem = `results/${TASK_ID}.jpg`;
const caminhoComandos = `results/${TASK_ID}.control.json`;

function paginaAtiva() { return atual && !atual.isClosed() ? atual : page; }
const esperar = ms => new Promise(resolve => setTimeout(resolve, ms));
const urlFicheiro = caminho => apiBase + '/contents/' + caminho.split('/').map(encodeURIComponent).join('/');
function cabecalhos(extra = {}) {
  return { Authorization: 'Bearer ' + GH_TOKEN, Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28', ...extra };
}
async function lerFicheiro(caminho) {
  const r = await fetch(urlFicheiro(caminho) + '?ref=results&v=' + Date.now(), {
    headers: { ...cabecalhos(), Accept: 'application/vnd.github.raw+json' }, cache: 'no-store', signal: AbortSignal.timeout(15000) });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error('Leitura GitHub (' + caminho + ') falhou com HTTP ' + r.status);
  return Buffer.from(await r.arrayBuffer());
}
async function gravarFicheiro(caminho, bytes, mensagem) {
  if (!GH_TOKEN || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(GH_REPOSITORY))
    throw new Error('Falta autorização GitHub para publicar o estado do browser.');
  const alvo = urlFicheiro(caminho);
  for (let tentativa = 0; tentativa < 6; tentativa++) {
    let sha;
    const atual = await fetch(alvo + '?ref=results', { headers: cabecalhos(), cache: 'no-store', signal: AbortSignal.timeout(15000) });
    if (atual.ok) sha = (await atual.json()).sha;
    else if (atual.status !== 404) {
      if (![409, 429, 500, 502, 503, 504].includes(atual.status)) throw new Error('Não foi possível preparar a publicação GitHub (HTTP ' + atual.status + ').');
      await esperar(Math.min(6000, 500 * (2 ** tentativa))); continue;
    }
    const corpo = { message: mensagem, branch: 'results', content: Buffer.from(bytes).toString('base64'), ...(sha ? { sha } : {}) };
    const r = await fetch(alvo, { method: 'PUT', headers: cabecalhos({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(corpo), cache: 'no-store', signal: AbortSignal.timeout(20000) });
    if (r.ok) return;
    if (![409, 422, 429, 500, 502, 503, 504].includes(r.status)) throw new Error('Não foi possível publicar em results (HTTP ' + r.status + ').');
    await esperar(Math.min(6000, 500 * (2 ** tentativa)));
  }
  throw new Error('A branch results mudou repetidamente; não consegui publicar o estado do browser.');
}
async function apagarFicheiro(caminho, mensagem) {
  const alvo = urlFicheiro(caminho);
  for (let tentativa = 0; tentativa < 4; tentativa++) {
    const atual = await fetch(alvo + '?ref=results', { headers: cabecalhos(), cache: 'no-store', signal: AbortSignal.timeout(15000) });
    if (atual.status === 404) return;
    if (!atual.ok) throw new Error('Não foi possível verificar um ficheiro temporário (HTTP ' + atual.status + ').');
    const sha = (await atual.json()).sha;
    const r = await fetch(alvo, { method: 'DELETE', headers: cabecalhos({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ message: mensagem, branch: 'results', sha }), cache: 'no-store', signal: AbortSignal.timeout(15000) });
    if (r.ok || r.status === 404) return;
    if (![409, 422, 429, 500, 502, 503, 504].includes(r.status)) throw new Error('Não foi possível remover a imagem temporária (HTTP ' + r.status + ').');
    await esperar(600);
  }
}
async function publicarImagem() {
  const alvo = paginaAtiva();
  if (segredos.length) { await apagarFicheiro(caminhoImagem, 'remover imagem protegida ' + TASK_ID); return false; }
  if (!alvo || alvo.isClosed()) return false;
  const imagem = await alvo.screenshot({ type: 'jpeg', quality: 58 });
  await gravarFicheiro(caminhoImagem, imagem, 'imagem temporária ' + TASK_ID);
  return true;
}
// Posições (em pixels do ecrã do browser) dos campos de texto visíveis e se há um campo ativo.
// A app usa-as para abrir o teclado do telemóvel logo ao tocar num campo. Não inclui conteúdo dos campos.
async function lerCampos(alvo) {
  const vazio = { campos: [], campo: false };
  if (!alvo || alvo.isClosed()) return vazio;
  try {
    return await Promise.race([alvo.evaluate(() => {
      const visivel = e => { const r = e.getBoundingClientRect(), s = getComputedStyle(e);
        return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth; };
      const edita = e => !e.disabled && !e.readOnly && (e.tagName === 'TEXTAREA' ||
        (e.tagName === 'INPUT' && /^(text|search|email|url|tel|password|number)$/i.test(e.type)) ||
        e.isContentEditable || e.getAttribute('role') === 'textbox');
      const campos = [...document.querySelectorAll('input,textarea,[contenteditable=""],[contenteditable="true"],[role="textbox"]')]
        .filter(e => visivel(e) && edita(e)).slice(0, 40).map(e => { const r = e.getBoundingClientRect();
          return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }; });
      const a = document.activeElement;
      return { campos, campo: !!a && a !== document.body && edita(a) };
    }), esperar(3000).then(() => vazio)]);
  } catch { return vazio; }
}
async function publicarEstado(live, incluirImagem = true) {
  const alvo = paginaAtiva();
  // ack = último comando de controlo já tratado; a app usa-o para libertar os botões
  const estado = { id: TASK_ID, live, human: humano, url: alvo ? alvo.url() : '',
    title: alvo ? await alvo.title().catch(() => '') : '', updated: Date.now(), publicKey: chavePublica, ack: ultimoEvento,
    ...(credencialPendente ? { credentialRequest: { id: credencialPendente.id, host: credencialPendente.host } } : {}) };
  if (humano && alvo) { const c = await lerCampos(alvo); estado.campos = c.campos; estado.campo = c.campo; }
  if (segredos.length) {
    await apagarFicheiro(caminhoImagem, 'remover imagem protegida ' + TASK_ID);
    estado.screenshot = false;
  } else if (incluirImagem) {
    try { estado.screenshot = await publicarImagem(); }
    catch (e) { registar('Não foi possível atualizar a imagem temporária: ' + String(e.message || e).slice(0, 120)); }
  }
  await gravarFicheiro(caminhoEstado, Buffer.from(JSON.stringify(estado)), 'estado do browser ' + TASK_ID);
}
function descifrar(envelope) {
  try {
    if (!envelope || !envelope.key || !envelope.iv || !envelope.data) throw new Error('envelope incompleto');
    const chave = crypto.privateDecrypt({ key: chavePrivada, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, Buffer.from(envelope.key, 'base64'));
    const decipher = crypto.createDecipheriv('aes-256-gcm', chave, Buffer.from(envelope.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(envelope.tag, 'base64'));
    return JSON.parse(Buffer.concat([decipher.update(Buffer.from(envelope.data, 'base64')), decipher.final()]).toString('utf8'));
  } catch { throw new Error('Comando remoto cifrado inválido.'); }
}
async function lerComandos() {
  try {
    const bytes = await lerFicheiro(caminhoComandos);
    if (!bytes) return [];
    const d = JSON.parse(bytes.toString('utf8'));
    if (d.id !== TASK_ID || !Array.isArray(d.events)) return [];
    return d.events.filter(e => Number.isSafeInteger(e.n) && e.n > ultimoEvento).sort((a, b) => a.n - b.n);
  } catch (e) { registar('A aguardar comandos via GitHub: ' + String(e.message || e).slice(0, 120)); return []; }
}
async function consumirComandos() {
  let houveComando = false;
  for (const envelope of await lerComandos()) {
    ultimoEvento = envelope.n;
    let e;
    try { e = descifrar(envelope); } catch (err) { registar(err.message); houveComando = true; continue; }
    if (humano) {
      if (e.t === 'done') { houveComando = true; return { done: true, changed: true }; }
      try { await aplicar(e); } catch (err) { registar('Comando recusado: ' + String(err.message || err).slice(0, 120)); }
      houveComando = true; // mesmo recusado, o comando foi tratado: a app pode libertar os botões
    } else if (credencialPendente && e.requestId === credencialPendente.id && e.host === credencialPendente.host) {
      const p = credencialPendente; credencialPendente = null; clearTimeout(p.timer);
      if (e.t === 'credential-error') p.error = String(e.message || 'Não foi possível obter a credencial.').slice(0, 200);
      else if (e.t === 'credential' && typeof e.username === 'string' && typeof e.password === 'string' && e.username && e.password) {
        segredos.push(e.username, e.password); p.value = { username: e.username, password: e.password };
      } else p.error = 'A credencial recebida não é válida.';
      houveComando = true;
    }
  }
  return { done: false, changed: houveComando };
}

// Deteta captcha ou verificação de "és humano" (ignora o selo pequeno do reCAPTCHA invisível)
const DETETAR = () => {
  const vis = (e) => {
    const r = e.getBoundingClientRect(); const s = getComputedStyle(e);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
  };
  const ifr = [...document.querySelectorAll('iframe')].some((f) => {
    if (!/recaptcha\/api2\/(anchor|bframe)|hcaptcha\.com|challenges\.cloudflare\.com/i.test(f.src || '')) return false;
    const r = f.getBoundingClientRect(); return vis(f) && r.width >= 250 && r.height >= 60 && !(r.width <= 262 && r.height <= 62);
  });
  const t = (document.title + ' ' + (document.body ? document.body.innerText : '')).slice(0, 3000);
  return ifr || /verify you are human|are you a robot|i'?m not a robot|unusual traffic|just a moment|checking your browser|n[ãa]o sou um rob[ôo]|verifique que [ée] humano|confirme que [ée] humano|tr[áa]fego incomum/i.test(t);
};

async function aplicar(e) {
  const p = paginaAtiva();
  const n = v => { v = Number(v); if (!Number.isFinite(v)) throw new Error('número inválido'); return v; };
  switch (e.t) {
    case 'click': await p.mouse.click(n(e.x), n(e.y)); await p.waitForTimeout(250).catch(() => {}); break; // dá tempo ao site para focar o campo
    case 'type': await p.keyboard.type(String(e.text || '').slice(0, 500), { delay: 20 }); break;
    case 'key':
      if (!/^(Enter|Tab|Backspace|Escape|Delete|Arrow(Up|Down|Left|Right))$/.test(e.key)) throw new Error('tecla inválida');
      await p.keyboard.press(e.key); break;
    case 'scroll': await p.mouse.move(640, 400); await p.mouse.wheel(0, Math.max(-2000, Math.min(2000, n(e.dy)))); break;
    case 'back': await p.goBack({ timeout: 10000 }).catch(() => {}); break;
    case 'reload': await p.reload({ timeout: 15000 }).catch(() => {}); break;
    case 'goto': {
      let u = String(e.url || '').trim(); if (!u) break;
      if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
      await p.goto(u, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {}); break;
    }
    default: throw new Error('evento desconhecido');
  }
}

async function esperarInteracao(duracao, capturarImagem = true) {
  const fim = Date.now() + duracao;
  let proximaImagem = Date.now() + 9000;
  while (Date.now() < fim && (humano || credencialPendente)) {
    const r = await consumirComandos();
    if (r.done) return 'done';
    if (capturarImagem && humano && (r.changed || ultimoEvento !== ackPublicado)) {
      // imagem nova + estado com ack: é isto que liberta os botões na app
      try { await publicarEstado(true, true); ackPublicado = ultimoEvento; }
      catch (e) { registar('Publicação do estado: ' + String(e.message || e).slice(0, 120)); }
      proximaImagem = Date.now() + 9000;
    } else if (capturarImagem && humano && Date.now() >= proximaImagem) {
      try { await publicarImagem(); } catch (e) { registar('Publicação de imagem: ' + String(e.message || e).slice(0, 120)); }
      proximaImagem = Date.now() + 9000;
    }
    await esperar(4000);
  }
  return 'timeout';
}

async function pedirAjuda(motivo = 'Preciso de ajuda') {
  if (!page) throw new Error('Não há página aberta.');
  humano = true;
  try {
    await publicarEstado(true, true);
    registar(String(motivo).replace(/\s+/g, ' ').slice(0, 200) + '; controlo manual disponível na app via GitHub.');
    const fim = await esperarInteracao(20 * 60 * 1000, true);
    if (fim !== 'done') throw new Error('O utilizador não devolveu o controlo dentro de 20 minutos.');
    registar('O utilizador assumiu o controlo e devolveu-o.');
    return 'O utilizador resolveu e devolveu o controlo.';
  } finally {
    humano = false;
    try { await publicarEstado(true, !segredos.length); } catch {}
  }
}
async function pedirCredenciais(host) {
  const dominio = String(host || '').trim().toLowerCase().replace(/\.$/, '');
  if (!/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(dominio))
    throw new Error('O pedido de credenciais tem de indicar o domínio do site.');
  let atual; try { atual = new URL(paginaAtiva().url()); } catch { throw new Error('Não há uma página segura aberta para usar credenciais.'); }
  if (atual.protocol !== 'https:' || atual.hostname.toLowerCase() !== dominio)
    throw new Error('As credenciais só podem ser pedidas para o hostname HTTPS atualmente aberto (' + atual.hostname + ').');
  if (credencialPendente) throw new Error('Já existe um pedido de credenciais pendente.');
  const id = crypto.randomUUID();
  const pendente = { id, host: dominio, value: null, error: '', timer: null };
  pendente.timer = setTimeout(() => {
    pendente.error = 'A app não disponibilizou credenciais para ' + dominio + ' a tempo.';
    if (credencialPendente?.id === id) credencialPendente = null;
  }, 120000);
  credencialPendente = pendente;
  try {
    await publicarEstado(true, true);
    await esperarInteracao(120000, false);
    if (pendente.error) throw new Error(pendente.error);
    if (!pendente.value) throw new Error('A app não disponibilizou credenciais para ' + dominio + ' a tempo.');
    return pendente.value;
  } finally {
    clearTimeout(pendente.timer);
    if (credencialPendente?.id === id) credencialPendente = null;
    try { await publicarEstado(true, !segredos.length); } catch {}
  }
}
async function seBloqueado() {
  const p = paginaAtiva(); if (!(await p.evaluate(DETETAR).catch(() => false))) return false;
  let sitio = ''; try { sitio = ' em ' + new URL(p.url()).hostname; } catch {}
  await pedirAjuda('Apareceu um captcha ou uma verificação' + sitio); return true;
}

(async () => {
  if (!/^[a-z0-9]{6,40}$/.test(TASK_ID || '')) { console.error('task_id inválido'); process.exit(1); }
  if (!GH_TOKEN || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(GH_REPOSITORY)) { console.error('autorização GitHub indisponível'); process.exit(1); }
  fs.mkdirSync('/tmp/out', { recursive: true });
  const result = { id: TASK_ID, ok: false, logs: [] };
  const log = (...a) => result.logs.push(a.map(x => typeof x === 'string' ? x : JSON.stringify(x)).join(' '));
  registar = log;
  const par = crypto.generateKeyPairSync('rsa', { modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'der' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
  chavePrivada = par.privateKey; chavePublica = par.publicKey.toString('base64');
  try {
    browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-sandbox'] });
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    context.setDefaultTimeout(15000);
    context.on('page', p => { atual = p; p.on('close', () => { atual = context.pages().filter(x => !x.isClosed()).pop() || page; }); });
    page = await context.newPage(); atual = page;
    if (MODO_MANUAL) {
      if (TARGET) await page.goto(TARGET, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(e => log('goto: ' + e.message));
      await pedirAjuda('Pediste para assumir o controlo do browser');
    } else if (SCRIPT_B64) {
      const code = Buffer.from(SCRIPT_B64, 'base64').toString('utf8');
      const fn = new AsyncFunction('page', 'context', 'log', 'pedirAjuda', 'seBloqueado', 'pedirCredenciais', 'console', code);
      const inicio = Date.now(); let temporizador;
      const limite = new Promise((_, no) => { temporizador = setInterval(() => {
        if (Date.now() - inicio > 600000) no(new Error('O script demorou mais de 10 minutos (sem contar o controlo manual ou credenciais).'));
      }, 1000); });
      const consoleSeguro = Object.freeze({ log() {}, info() {}, warn() {}, error() {}, debug() {} });
      try { const returned = await Promise.race([fn(page, context, log, pedirAjuda, seBloqueado, pedirCredenciais, consoleSeguro), limite]);
        try { result.returned = returned === undefined ? null : JSON.parse(JSON.stringify(returned)); } catch { result.returned = String(returned); }
      } finally { clearInterval(temporizador); }
    } else if (TARGET) { await page.goto(TARGET, { waitUntil: 'domcontentloaded', timeout: 30000 }); await page.waitForTimeout(1500); }
    result.ok = true;
  } catch (e) { result.error = String(e && e.message ? e.message : e).slice(0, 1500); }

  try {
    const alvo = page ? paginaAtiva() : null;
    if (alvo) {
      result.url = alvo.url(); result.title = await alvo.title().catch(() => '');
      result.text = (await alvo.innerText('body').catch(() => '')).slice(0, 20000);
      result.elementos = await alvo.evaluate(() => {
        const visivel = e => { const r=e.getBoundingClientRect(),s=getComputedStyle(e); return r.width>0&&r.height>0&&s.visibility!=='hidden'&&s.display!=='none'; };
        const nome = e => (e.matches('input[type="password"]') ? (e.getAttribute('aria-label')||e.placeholder||e.title||e.name||'') :
          (e.innerText||e.value||e.getAttribute('aria-label')||e.placeholder||e.title||e.alt||e.name||'')).replace(/\s+/g,' ').trim().slice(0,80);
        return [...document.querySelectorAll('a[href],button,input,select,textarea,[role=button],[role=link]')].filter(visivel).slice(0,60).map(e => ({
          tag:e.tagName.toLowerCase(), type:e.type&&e.tagName!=='A'&&e.tagName!=='BUTTON'?e.type:'', nome:nome(e), href:e.tagName==='A'?e.href.slice(0,120):'' }));
      }).catch(() => []);
      if (!segredos.length) { fs.writeFileSync(`/tmp/out/${TASK_ID}.jpg`, await alvo.screenshot({ type: 'jpeg', quality: 55 })); result.screenshot = true; }
    }
  } catch {}
  try { if (browser) await browser.close(); } catch {}
  if (credencialPendente) { clearTimeout(credencialPendente.timer); credencialPendente.reject(new Error('O browser terminou antes de receber as credenciais.')); credencialPendente = null; }
  for (const segredo of segredos) {
    if (typeof segredo !== 'string' || !segredo) continue;
    const ocultar = v => typeof v === 'string' ? v.split(segredo).join('[credencial protegida]') :
      Array.isArray(v) ? v.map(ocultar) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k,x])=>[k,ocultar(x)])) : v;
    for (const k of Object.keys(result)) result[k] = ocultar(result[k]);
  }
  if (MODO_MANUAL) result.controloManual = { metodo: 'GitHub branch results' };
  fs.writeFileSync(`/tmp/out/${TASK_ID}.json`, JSON.stringify(result));
  try {
    if (result.screenshot) await gravarFicheiro(caminhoImagem, fs.readFileSync(`/tmp/out/${TASK_ID}.jpg`), 'imagem final ' + TASK_ID);
    else await apagarFicheiro(caminhoImagem, 'remover imagem protegida ' + TASK_ID);
    await gravarFicheiro(caminhoEstado, Buffer.from(JSON.stringify({ ...result, live: false, human: false, updated: Date.now(), publicKey: chavePublica })), 'resultado final ' + TASK_ID);
  } catch (e) { log('Não foi possível publicar o estado final via API: ' + String(e.message || e).slice(0, 160)); }
  process.exit(0);
})();
