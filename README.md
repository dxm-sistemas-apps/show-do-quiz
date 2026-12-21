# Show do Quiz v3 — 3 Telas + Telão TV (Espectador)

Jogo de quiz inspirado no formato clássico de TV, feito para rodar em **3 aparelhos (celulares ou notebooks)** + uma **4ª tela opcional de Telão / TV / Projetor** sem spoilers:
- **Apresentador (`apresentador.html`):** sorteia perguntas (mesma pergunta se ambos estiverem no mesmo nível, ou 1 por nível se diferentes), vê os gabaritos exclusivos, acompanha as telas espelhadas de P1 e P2 e gerencia o banco de perguntas e configurações.
- **Participante 1 e 2 (`participante.html?slot=p1` / `?slot=p2`):** painel completo com **Nível (1/16)**, **barra visual de 16 degraus**, **valores (valendo / já ganho / se parar / se errar)**, **status detalhado de todas as ajudas (disponíveis, em uso ou já utilizadas com rodada e carta)**, **estatísticas**, **histórico expansível**, timer de **60s para pensar** (responde ao final) e **Ajuda Virtual de 1m30s (Google ou IA com alarme sonoro)**.
- **Telão / TV (`tv.html`):** layout widescreen 16:9 sem spoilers para assistir na sala ou projetor. Exibe placar, níveis, ajudas, pergunta(s) em tamanho grande (com divisão de tela automática se estiverem em níveis diferentes), timer, alarme visual da Ajuda Virtual e pódio final — **sem nunca mostrar o gabarito nem as escolhas dos jogadores antes da revelação**.

## Novidades da Versão 3
1. **Tela completa de cada participante (`participante.html`):**
   - Cabeçalho e painel hero com **Nível X / 16 • Fase Y** e quantidade de perguntas vencidas.
   - **Mini escada visual de 16 degraus** colorida por fase (F1 verde, F2 azul, F3 âmbar, F4/1M dourado/vermelho).
   - **Cartões de valores em reais proporcionais** (padrão R$ 1.000,00 dividido para os 2 → até R$ 500,00 cada).
   - **Painel permanente "Minhas Ajudas & Desempenho":** Pulos (`restantes / usados de total`), Cartas (`Disponível` ou `Carta [X/1/2/3] • Usada na R#`), Ajuda Virtual (`Disponível`, cronômetro ao vivo ou `Usada na R#`), além de acertos, pulos feitos, rodadas, valor garantido e **histórico expansível** da partida.
2. **Nova 4ª tela — Telão / TV (`tv.html`):**
   - Acessível direto pelo Lobby (`index.html`), pelo ícone `📺` no topo do Apresentador ou pelo link/WhatsApp na aba **Config**.
   - **Zero spoilers:** antes de revelar, não recebe `correctIndex`, não exibe a letra (`A/B/C/D`) marcada ou enviada pelos participantes e não risca alternativas eliminadas pelas Cartas.
   - **Split-screen automático** quando P1 e P2 estiverem em níveis diferentes após alguém pular.
   - **Botão Tela Cheia (`⛶`)** e **Som TV independente** (inicia **mudo por padrão** para evitar eco com o aparelho do apresentador na mesma sala).
   - **Pódio Final** automático ao término da partida com 1º/2º lugar, prêmios e estatísticas.
3. **Chaves de som independentes:** mutar P1, P2 ou a TV não silencia o Apresentador (mesmo testando em 4 abas do mesmo navegador).

## Arquivos do Projeto
- `index.html` — Lobby inicial (Apresentador, P1, P2 e Telão/TV)
- `apresentador.html` — Painel do Apresentador (Ao Vivo, Espelhos, Perguntas, Config + link da TV)
- `participante.html` — Tela dos Participantes com progresso completo, ajudas e histórico
- `tv.html` — Tela widescreen do Telão / TV / Espectador (sem spoilers)
- `css/styles.css` — Visual estilo programa de TV (mobile-first + widescreen 16:9)
- `js/firebase-config.js` — Credenciais do Firebase (placeholder ativa Modo Teste Local automaticamente)
- `js/config.js` — Regras, escada de 16 níveis e cálculo proporcional (`R$ 1.000,00 / 2`)
- `js/sample-questions.js` e `perguntas-exemplo.json` — 40 perguntas prontas (14 F1, 12 F2, 10 F3, 4 F4)
- `js/sync.js` — Sincronização híbrida (Firebase Firestore online ou BroadcastChannel local)
- `js/sound.js` — Web Audio + alarme WAV em memória + chaves de mudo independentes
- `js/utils.js` — Formatação BRL/`MM:SS`, barra de 16 degraus, estatísticas e status sem spoiler
- `js/host.js` — Lógica do Apresentador, gabaritos privados, sorteio por nível e espelhos
- `js/player.js` — Lógica do Participante, painel completo, timer 60s e Ajuda Virtual 1:30
- `js/tv.js` — Lógica do Telão / TV (zero spoilers, split-screen, alarme e pódio final)
- `firestore.rules`, `manifest.json`, `sw.js` (`show-quiz-v3`), `assets/icon-*.png`
- `GUIA-INSTALACAO.md` — Passo a passo completo de teste local, Firebase, GitHub Pages, TV e APK Android
