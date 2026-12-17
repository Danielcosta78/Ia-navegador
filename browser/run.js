const { chromium } = require('playwright-core');
const fs = require('fs');

const { TASK_ID, URL: RAW_TARGET, SCRIPT_B64 } = process.env;
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

// Se escreveres só "google.pt", acrescenta https:// automaticamente
const TARGET = RAW_TARGET && !/^[a-z][a-z0-9+.-]*:\/\//i.test(RAW_TARGET.trim())
  ? 'https://' + RAW_TARGET.trim()
  : (RAW_TARGET || '').trim();

(async () => {
  if (!/^[a-z0-9]{6,40}$/.test(TASK_ID || '')) {
    console.error('task_id inválido');
    process.exit(1);
  }

  fs.mkdirSync('/tmp/out', { recursive: true });
  const result = { id: TASK_ID, ok: false, logs: [] };
  const log = (...a) =>
    result.logs.push(a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '));

  let browser, page;
  try {
    browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-sandbox'] });
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    context.setDefaultTimeout(15000);
    page = await context.newPage();

    if (SCRIPT_B64) {
      // O script recebe (page, context, log) e pode devolver um valor
      const code = Buffer.from(SCRIPT_B64, 'base64').toString('utf8');
      const fn = new AsyncFunction('page', 'context', 'log', code);
      const limite = new Promise((_, no) =>
        setTimeout(() => no(new Error('O script demorou mais de 2 minutos.')), 120000));
      const returned = await Promise.race([fn(page, context, log), limite]);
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
    if (page) {
      result.url = page.url();
      result.title = await page.title().catch(() => '');
      result.text = (await page.innerText('body').catch(() => '')).slice(0, 20000);
      result.elementos = await page.evaluate(() => {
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
      const shot = await page.screenshot({ type: 'jpeg', quality: 60 });
      fs.writeFileSync(`/tmp/out/${TASK_ID}.jpg`, shot);
      result.screenshot = true;
    }
  } catch {}

  try { if (browser) await browser.close(); } catch {}
  fs.writeFileSync(`/tmp/out/${TASK_ID}.json`, JSON.stringify(result));
  process.exit(0);
})();
