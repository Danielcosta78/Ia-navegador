def sub(f, a, b):
    s = open(f, encoding='utf-8').read()
    assert s.count(a) == 1, (f, a)
    open(f, 'w', encoding='utf-8').write(s.replace(a, b))

i = 'index.html'
a = "const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);"
sub(i, a, a + r'''
  const hex = a => [...new Uint8Array(a)].map(b => b.toString(16).padStart(2, '0')).join('');
  const chave = hex(crypto.getRandomValues(new Uint8Array(16)));
  const h = hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(chave)));
  let ultimo = '', n = 0;''')
sub(i, "ref: ramo, inputs: { task_id: id,", "ref: 'controlo-manual', inputs: { h, task_id: id,")
a = "if (meu !== turno) return null;"
sub(i, a, a + r'''
    if (++n % 2 === 0) try {
      const t = await (await fetch('https://ntfy.sh/agw-' + id + '/json?poll=1&since=all', { cache: 'no-store' })).text();
      const m = t.trim().split('\n').map(l => JSON.parse(l)).filter(x => x.event === 'message').pop();
      const link = m && m.message.split('\n')[0];
      if (m && m.id !== ultimo && /^https:\/\/[a-z0-9-]+\.trycloudflare\.com\/c\/[a-f0-9]+\/$/.test(link)) {
        ultimo = m.id; avisou = true;
        limite = Math.max(limite, Date.now() - t0 + 22 * 60 * 1000);
        const b = document.createElement('a');
        b.className = 'btn p'; b.style.alignSelf = 'flex-start'; b.textContent = 'Assumir o controlo';
        b.href = link + '#' + chave; b.target = '_blank'; b.rel = 'noopener';
        $('chat').appendChild(b); $('chat').scrollTop = 1e9;
      }
    } catch {}''')
sub(i, 'Abre o aviso do ntfy para assumir o controlo.', 'Usa o botão «Assumir o controlo».')
sub(i, 'Vais receber um aviso no ntfy com o link de controlo (demora 1 a 2 minutos).', 'O botão de controlo aparece aqui (demora 1 a 2 minutos).')

c = 'browser/controlo.html'
chave = "headers: { 'x-s': location.hash.slice(1) }"
sub(c, "{ cache: 'no-store' });", "{ cache: 'no-store', " + chave + " });")
sub(c, "{ method: 'POST', body: JSON.stringify(o) }", "{ method: 'POST', " + chave + ", body: JSON.stringify(o) }")
