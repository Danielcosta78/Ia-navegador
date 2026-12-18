// VM de sessão: um runner do GitHub Actions que fica vivo e executa comandos cifrados vindos da app.
// Shell persistente (cwd), ficheiros, exportação e Chrome persistente. Canal: branch vm-sessions.
const { spawn } = require('child_process');
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { TASK_ID } = process.env;
const TOKEN = (process.env.GH_TOKEN || '').trim(), REPO = process.env.GITHUB_REPOSITORY || '';
for (const k of ['GH_TOKEN', 'GITHUB_TOKEN', 'ACTIONS_RUNTIME_TOKEN', 'ACTIONS_ID_TOKEN_REQUEST_TOKEN', 'ACTIONS_ID_TOKEN_REQUEST_URL']) delete process.env[k];
const BR = 'vm-sessions', P = 'vm/' + TASK_ID, WS = '/home/runner/vmws';
const IDLE = 15 * 60 * 1000;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const url = p => 'https://api.github.com/repos/' + REPO + '/contents/' + p.split('/').map(encodeURIComponent).join('/');
const H = (x = {}) => ({ Authorization: 'Bearer ' + TOKEN, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...x });
async function ler(p) {
  const r = await fetch(url(p) + '?ref=' + BR + '&v=' + Date.now(), { headers: H({ Accept: 'application/vnd.github.raw+json' }), cache: 'no-store', signal: AbortSignal.timeout(15000) });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return Buffer.from(await r.arrayBuffer());
}
async function gravar(p, bytes, msg) {
  for (let i = 0; i < 6; i++) {
    let sha;
    const a = await fetch(url(p) + '?ref=' + BR, { headers: H(), cache: 'no-store', signal: AbortSignal.timeout(15000) });
    if (a.ok) sha = (await a.json()).sha; else if (a.status !== 404) { await sleep(500 * 2 ** i); continue; }
    const r = await fetch(url(p), { method: 'PUT', headers: H({ 'Content-Type': 'application/json' }), signal: AbortSignal.timeout(30000),
      body: JSON.stringify({ message: msg, branch: BR, content: Buffer.from(bytes).toString('base64'), ...(sha ? { sha } : {}) }) });
    if (r.ok) return;
    await sleep(500 * 2 ** i);
  }
  throw new Error('Não foi possível publicar ' + p);
}
const par = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'der' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
function decifrar(e) {
  const k = crypto.privateDecrypt({ key: par.privateKey, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, Buffer.from(e.key, 'base64'));
  const d = crypto.createDecipheriv('aes-256-gcm', k, Buffer.from(e.iv, 'base64'));
  d.setAuthTag(Buffer.from(e.tag, 'base64'));
  return JSON.parse(Buffer.concat([d.update(Buffer.from(e.data, 'base64')), d.final()]).toString('utf8'));
}
const lim = (s, n = 20000) => s.length > n ? s.slice(0, n / 2) + '\n…[cortado]…\n' + s.slice(-n / 2) : s;
let cwd = WS;
const resolver = p => path.resolve(cwd, String(p || '.'));
function sh(cmd, ms) {
  return new Promise(res => {
    const c = spawn('bash', ['-c', cmd + '\n__rc=$?; printf "\\n__CWD__%s\\n" "$PWD"; exit $__rc'], { cwd, env: process.env });
    let o = '', e = '';
    const t = setTimeout(() => c.kill('SIGKILL'), ms);
    c.stdout.on('data', d => { o += d; if (o.length > 400000) o = o.slice(-200000); });
    c.stderr.on('data', d => { e += d; if (e.length > 400000) e = e.slice(-200000); });
    c.on('close', code => {
      clearTimeout(t);
      const m = o.match(/\n__CWD__(.*)\n$/);
      if (m) { cwd = m[1]; o = o.slice(0, m.index); }
      res({ code, stdout: lim(o), stderr: lim(e), cwd });
    });
  });
}
let br, ctx, pg;
async function navegador(script) {
  if (!br) {
    const { chromium } = require('playwright-core');
    br = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-sandbox'] });
    ctx = await br.newContext({ viewport: { width: 1280, height: 800 } }); ctx.setDefaultTimeout(15000); pg = await ctx.newPage();
  }
  const AF = Object.getPrototypeOf(async function () {}).constructor, logs = [];
  const fn = new AF('page', 'context', 'log', String(script));
  const ret = await Promise.race([fn(pg, ctx, (...a) => logs.push(a.join(' '))), sleep(120000).then(() => { throw new Error('O script demorou mais de 120 s.'); })]);
  pg = ctx.pages().filter(x => !x.isClosed()).pop() || pg;
  await gravar(P + '/shot.jpg', await pg.screenshot({ type: 'jpeg', quality: 55 }), 'imagem ' + TASK_ID);
  let returned = null; try { returned = ret === undefined ? null : JSON.parse(JSON.stringify(ret)); } catch { returned = String(ret); }
  return { returned, logs, url: pg.url(), title: await pg.title().catch(() => ''), text: (await pg.innerText('body').catch(() => '')).slice(0, 8000) };
}
async function executar(e) {
  switch (e.t) {
    case 'sh': return sh(String(e.cmd || ''), Math.max(1000, Math.min(600000, (Number(e.timeout) || 120) * 1000)));
    case 'write': { const f = resolver(e.path); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, String(e.text ?? '')); return { path: f, bytes: Buffer.byteLength(String(e.text ?? '')) }; }
    case 'read': { const f = resolver(e.path); return { path: f, text: lim(fs.readFileSync(f, 'utf8'), 50000) }; }
    case 'ls': { const f = resolver(e.path); return { path: f, itens: fs.readdirSync(f, { withFileTypes: true }).slice(0, 200).map(d => (d.isDirectory() ? 'd ' : '- ') + d.name) }; }
    case 'export': {
      const f = resolver(e.path), b = fs.readFileSync(f), nome = path.basename(f).replace(/[^\w.-]/g, '_');
      if (b.length > 3 * 1024 * 1024) throw new Error('Ficheiro acima de 3 MB.');
      await gravar(P + '/files/' + nome, b, 'ficheiro ' + TASK_ID);
      return { exportado: P + '/files/' + nome, bytes: b.length };
    }
    case 'browser': return navegador(e.script);
    default: throw new Error('comando desconhecido');
  }
}
(async () => {
  if (!/^[a-z0-9]{6,40}$/.test(TASK_ID || '') || !TOKEN || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(REPO)) { console.error('configuração inválida'); process.exit(1); }
  fs.mkdirSync(WS, { recursive: true });
  let ultimo = 0, vivo = Date.now(), parar = false;
  const estado = live => gravar(P + '/state.json', Buffer.from(JSON.stringify({ id: TASK_ID, live, publicKey: par.publicKey.toString('base64'), cwd, seq: ultimo, updated: Date.now() })), 'estado ' + TASK_ID);
  await estado(true);
  let bat = Date.now();
  while (!parar && Date.now() - vivo < IDLE) {
    let eventos = [];
    try { const b = await ler(P + '/cmd.json'); if (b) { const d = JSON.parse(b.toString()); if (d.id === TASK_ID && Array.isArray(d.events)) eventos = d.events.filter(x => Number.isSafeInteger(x.n) && x.n > ultimo).sort((a, b) => a.n - b.n); } } catch {}
    for (const env of eventos) {
      ultimo = env.n; vivo = Date.now();
      let saida;
      try { const e = decifrar(env); if (e.t === 'stop') { parar = true; saida = { ok: true }; } else saida = { ok: true, ...(await executar(e)) }; }
      catch (err) { saida = { ok: false, erro: String(err.message || err).slice(0, 1000) }; }
      try { await gravar(P + '/out/' + env.n + '.json', Buffer.from(JSON.stringify({ n: env.n, ...saida })), 'saída ' + env.n); await estado(true); bat = Date.now(); } catch {}
      if (parar) break;
    }
    if (Date.now() - bat > 60000) { try { await estado(true); } catch {} bat = Date.now(); }
    await sleep(2500);
  }
  try { if (br) await br.close(); } catch {}
  try { await estado(false); } catch {}
  process.exit(0);
})();
