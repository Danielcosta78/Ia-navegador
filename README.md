# Agente Web

A app controla um browser Chrome executado no GitHub Actions. A interface de IA continua a usar o Worker configurado nas Definições; o browser e o controlo manual comunicam com a app através da branch `results` deste repositório.

## Configuração

1. Ativa o GitHub Actions no repositório e confirma que o workflow `browser` está presente em `.github/workflows/browser.yml`.
2. Cria um token GitHub com acesso apenas a este repositório e permissões **Actions: Read and write** e **Contents: Read and write**. Guarda-o nas Definições da app, juntamente com `Danielcosta78/Ia-navegador`.
3. Mantém a branch `controlo-manual` selecionada para esta versão. A app inicia o workflow nessa branch; a branch `results` é criada automaticamente na primeira execução.
4. Abre uma página pela app. Para assumir o browser, toca em **Controlo**; a imagem e os controlos aparecem na própria app. Toca diretamente na imagem para clicar; para alvos pequenos, ativa **Precisão**, toca aproximadamente no alvo, ajusta a mira na ampliação 3× e confirma.

## Histórico da conversa

A app guarda localmente neste dispositivo as últimas 100 mensagens visíveis da conversa e restaura-as ao reabrir. O histórico não é enviado para o GitHub. Para tarefas novas do browser, também guarda localmente o ID da execução e volta a ligar ao mesmo workflow ao reabrir, apresentando o resultado quando terminar; não volta a lançar a tarefa. Confirmações pendentes da IA não são retomadas automaticamente. **Novo** apaga a conversa e a referência local de retoma, mas não cancela um workflow já iniciado no GitHub.

## Canal GitHub

Durante uma pausa manual, o runner publica uma imagem JPEG reduzida e o estado em `results/<id>.jpg` e `results/<id>.json`. A app consulta o estado e envia eventos para `results/<id>.control.json`; o runner lê e executa os eventos. A atualização é periódica, por isso a interação pode ter alguns segundos de atraso. O botão **Devolver à IA** termina a pausa manual.

Os comandos, incluindo texto introduzido e credenciais, são cifrados no dispositivo com uma chave pública temporária do runner antes de serem escritos no GitHub. A chave privada só existe na memória do runner. O workflow remove o ficheiro de comandos no fim da execução e conserva os 10 resultados mais recentes na branch `results`.

No fim da execução, o workflow compacta o histórico Git da branch `results` para que as imagens antigas deixem de estar ligadas ao histórico ativo. A compactação é adiada se houver outra execução do browser em fila ou ativa; uma execução posterior tentará novamente. O GitHub pode demorar a libertar fisicamente o espaço dos commits antigos. Não uses este repositório para controlo de páginas cujo conteúdo não queiras publicar no GitHub.

## Segurança e limites

- Nunca coloques credenciais no prompt, no script enviado à IA, nos logs ou em URLs. Usa o cofre de credenciais da app.
- Não partilhes o token GitHub nem exportes definições sem proteger o ficheiro exportado: contém o token em texto simples.
- O GitHub Actions tem um limite de execução configurado de 40 minutos; o controlo manual espera no máximo 20 minutos.
- O túnel Cloudflare já não é instalado nem usado pelo runner. O endereço do Worker mantém-se apenas para IA e automações.
