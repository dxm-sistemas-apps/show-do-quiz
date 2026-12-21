# Show do Quiz v5 — 3 Telas + Telão TV + Banco Oficial + Estudo com Prazo

## Novidades da Versão 5
1. **Nova Área de Estudo Pré-Jogo (`estudo.html`):**
   - Link próprio (`estudo.html`) acessível também direto pelo card **ÁREA DE ESTUDO** na tela inicial (`index.html`).
   - O apresentador define **data e horário limite**, **data/horário do jogo (informativo)**, **mensagem opcional**, e se deseja **exibir gabarito** e/ou **dicas**.
   - **Bloqueio automático no servidor do Google:** o novo `firestore.rules` valida `request.time < study/meta.deadline` diretamente nos servidores do Firebase — mesmo que um participante altere o relógio do celular ou notebook, a leitura é negada assim que o prazo acaba!
   - **Limpeza imediata na tela:** abas que já estavam abertas antes do prazo apagam as perguntas da memória e do DOM assim que o cronômetro zera (ou quando o apresentador clica em **Bloquear Agora**), além de revalidar com o servidor a cada 30s e ao voltar para a aba.
   - **Dois modos de estudo (quando o gabarito está liberado):**
     - **Modo Revisão:** mostrar/ocultar gabarito por pergunta ou todos de uma vez.
     - **Modo Simulado:** responder A/B/C/D com correção na hora e placar local em memória (não interfere no jogo).
2. **Nova aba `📖 ESTUDO` no Apresentador (`apresentador.html`):**
   - Atalhos rápidos (`+1 hora`, `+1 dia`, `+3 dias`, `+7 dias`), status ao vivo, contagem regressiva, aviso de lista desatualizada, botões **`PUBLICAR / ATUALIZAR ESTUDO`**, **`BLOQUEAR AGORA`**, **`APAGAR CÓPIA ESTUDO`**, compartilhamento direto por **WhatsApp**, e botão **`BAIXAR sample-questions.js VAZIO`** para não expor perguntas estáticas no GitHub Pages público.
3. **Cache PWA atualizado:** `show-quiz-v5` (incluindo `estudo.html` e `js/study.js`).
