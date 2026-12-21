# Guia Completo de Configuração e Instalação (v3)

## PASSO 1 — Testar agora no computador (Modo Local)
1. Extraia `show-do-quiz-3phones-v3.zip`.
2. Abra a pasta `show-do-quiz-3phones-v3` com o **Live Server** do VS Code (ou rode `python -m http.server 8080` / `npx serve .` dentro dela).
3. Abra até **4 abas** no mesmo navegador em `http://localhost:8080` usando o mesmo código de sala (`QUIZ01`):
   - Aba 1: **APRESENTADOR**
   - Aba 2: **PARTICIPANTE 1 (P1)**
   - Aba 3: **PARTICIPANTE 2 (P2)**
   - Aba 4: **TELÃO / TV (ESPECTADOR)**

> *Dica:* cada tela tem seu próprio botão de som independente — você pode deixar o som ligado apenas no Apresentador ou apenas na TV sem um silenciar o outro.

---

## PASSO 2 — Conectar celulares, notebooks e TV pela internet (Firebase grátis)
1. Acesse [console.firebase.google.com](https://console.firebase.google.com/) e crie um projeto.
2. Vá em **Build > Firestore Database > Criar banco de dados** (região `southamerica-east1` — São Paulo).
3. Na aba **Regras**, publique o conteúdo do arquivo **`firestore.rules`** (não é necessário alterar nada para usar a TV — ela apenas lê `/rooms/{roomId}` e `/rooms/{roomId}/players/{p1|p2}`).
4. Na **Visão geral do projeto**, clique em **`</>` (Web)**, registre um app web e copie o objeto `firebaseConfig`.
5. Cole os valores em **`js/firebase-config.js`** (substituindo `"SUA_API_KEY"`, `"SEU_PROJETO"`, etc.) e salve.

> *Segurança:* o gabarito (`correctIndex`) não vai para o Firestore antes da revelação. A tela da TV também não recebe a coleção de perguntas e oculta a alternativa selecionada/travada de cada jogador até o apresentador clicar em **Revelar Resultado**.

---

## PASSO 3 — Publicar no GitHub Pages (HTTPS grátis)
1. Crie um repositório no GitHub e envie **todos os arquivos e pastas** de `show-do-quiz-3phones-v3` (mantendo seu `js/firebase-config.js` preenchido).
2. Vá em **Settings > Pages** → **Deploy from a branch** → branch `main` (`/root`) → **Save**.
3. Acesse `https://SEU_USUARIO.github.io/NOME_DO_REPO/`.

---

## PASSO 4 — Configurar as 4 telas no jogo presencial (Celulares ou Notebooks)
1. **Apresentador:** entre em **APRESENTADOR** (pode usar notebook ou celular virado só para você). Desative o bloqueio automático de tela.
2. **Participante 1 e 2:** na aba **CONFIG** do apresentador, envie os links de **P1** e **P2** pelo WhatsApp. Cada participante pode definir seu nome no ícone `✏️` e já vê o **nível (1/16)**, **valores**, **ajudas disponíveis/usadas** e **histórico**.
3. **Telão / TV (opcional):**
   - Copie ou abra o link **`tv.html?sala=QUIZ01`** na aba **CONFIG** (ou pelo ícone `📺` no topo do apresentador).
   - Pode abrir direto no **navegador da Smart TV**, em um **projetor** ou em um **notebook ligado no HDMI** da TV (use **⛶ Tela Cheia**).
   - **Evite eco de áudio:** a TV inicia **muda (`🔇 SOM TV`)** por padrão para não duplicar o som do apresentador. Se preferir que o áudio saia apenas pela TV, silencie o apresentador e toque em **`🔇 SOM TV`** para ativar o áudio nela.

---

## PASSO 5 — Atualizando de versões anteriores (v1 ou v2 → v3)
1. Substitua os arquivos mantendo o seu `js/firebase-config.js` preenchido.
2. Se já tinha adicionado o app à tela inicial, feche e reabra uma vez para atualizar o cache (`show-quiz-v3`).
3. Na aba **Config** do apresentador, clique em **Zerar Partida** para iniciar a sala já com os novos campos de histórico de ajudas (`skipsUsedCount`, `cardUsedRound`, `cardUsedValue`, `virtualUsedRound`).

---

## PASSO 6 (Opcional) — Empacotar como APK Android (Capacitor)
```powershell
npm init -y
npm install @capacitor/core @capacitor/cli @capacitor/android
npx cap init "Show do Quiz" "com.exemplo.showdoquiz" --web-dir www
# Copie o conteúdo de show-do-quiz-3phones-v3 para ./www
npx cap add android
npx cap sync android
npx cap open android
```
No Android Studio: **Build > Build Bundle(s) / APK(s) > Build APK(s)**.
