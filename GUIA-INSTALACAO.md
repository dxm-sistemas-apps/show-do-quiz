# Guia de Atualização v5 — Área de Estudo com Prazo (Data e Horário)

## PASSO 1 — Atualizar os arquivos (sem perder sua config do Firebase)
1. Descompacte `show-do-quiz-3phones-v5.zip`.
2. **Mantenha o seu `js/firebase-config.js` já preenchido** (não sobrescreva com o arquivo vazio do ZIP).
3. Envie os demais arquivos atualizados para o GitHub Pages (`estudo.html`, `js/study.js`, `apresentador.html`, `index.html`, `participante.html`, `css/styles.css`, `js/sync.js`, `js/utils.js`, `js/host.js`, `sw.js`).
4. Feche e reabra o app (ou pressione `Ctrl+F5` no notebook) para carregar o cache **`show-quiz-v5`**.

## PASSO 2 — PUBLICAR O NOVO `firestore.rules` (OBRIGATÓRIO!)
1. Acesse o [Console do Firebase](https://console.firebase.google.com/) > **Firestore Database > Regras**.
2. Apague o conteúdo antigo, cole **todo o conteúdo** do arquivo **`firestore.rules`** da pasta `show-do-quiz-3phones-v5` e clique em **Publicar**.
   - Sem esse passo, o bloqueio de leitura por horário no servidor (`request.time < deadline`) não fica ativo.

## PASSO 3 — Proteger os arquivos estáticos no GitHub Pages (Recomendado)
Se o seu repositório do GitHub Pages for público, um participante curioso que descobrir a URL direta poderia abrir arquivos `.json` ou `js/sample-questions.js` mesmo depois do prazo. Para evitar isso:
1. Primeiro, grave seu Banco Oficial no Firebase pela aba **PERGUNTAS** (`💾 GRAVAR ESTAS PERGUNTAS NO APP`).
2. **Não envie** (ou apague do repositório) `perguntas-exemplo.json` e `banco-80-perguntas-gerais.json`.
3. Na aba **ESTUDO**, clique em **`🧹 BAIXAR sample-questions.js VAZIO`**, substitua `js/sample-questions.js` no repositório por esse arquivo vazio e salve.
   - Suas perguntas continuarão salvas com segurança no Firebase para o apresentador usar no dia do jogo.

> *Observação sobre segurança avançada:* sem login (`Firebase Authentication`), o `firestore.rules` mantém leitura aberta em `/rooms/{roomId}/questions` para que o apresentador funcione sem autenticação. Para bloquear até mesmo contra usuários técnicos que inspecionam requisições da API do Firestore, é necessário ativar Firebase Auth e restringir leitura/escrita de `/questions` apenas ao UID do apresentador. Além disso, durante o período em que o estudo está liberado, participantes ainda podem tirar capturas de tela ou anotar as perguntas.

## PASSO 4 — Liberar e encerrar o estudo
1. No **Apresentador**, vá na aba **`ESTUDO`**.
2. Deixe marcado **Liberar acesso**, escolha a **Data e horário limite**, preencha opcionalmente a **Data do jogo** e uma **Mensagem**.
3. Escolha se quer **Mostrar gabarito** e/ou **Mostrar dicas**.
4. Clique em **`📢 PUBLICAR / ATUALIZAR ESTUDO`**.
5. Envie o link **`https://SEU_USUARIO.github.io/NOME_DO_REPO/estudo.html`** pelo botão **WHATSAPP**.
6. Quando o prazo terminar, o servidor bloqueia automaticamente e exibe a tela de **Prazo de Estudo Encerrado**. Se quiser encerrar antes ou remover totalmente a cópia após o prazo, use **`🔒 BLOQUEAR AGORA`** ou **`🗑️ APAGAR CÓPIA ESTUDO`**.
