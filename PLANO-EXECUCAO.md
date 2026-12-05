# Plano de Execução — Vibe Coding Plugin → Editor AI-First

> Registro histórico do planejamento. Veja o [README](README.md) para o escopo atual.

**Objetivo:** Fechar uma versão estável do plugin para uso pessoal e aprendizado; usar como base para um futuro editor próprio AI-first (competidor do Cursor).  
**Referências:** [Phoenix Code](https://phcode.io) (Brackets atualizado), [docs.phcode.dev](https://docs.phcode.dev), [extension-node-template](https://github.com/phcode-dev/extension-node-template), [ai-language-inteligence](https://github.com/phcode-dev/ai-language-inteligence), [Cursor Codebase Indexing](https://cursor.com/docs/context/codebase-indexing), [aicore](https://github.com/orgs/aicore/repositories).

---

## 1. Contexto e objetivo (entendimento)

- **Plugin:** Extensão “vibe-coding” para o Phoenix Code — experiência tipo Cursor/Copilot com integração a LLMs (Ask AI, completions, refactor).
- **Phoenix Code:** Evolução do Brackets; suporta extensões em AMD, Node opcional (`nodeConfig`), [NodeConnector](https://docs.phcode.dev/api/API-Reference/NodeConnector) para comunicação browser ↔ Node.
- **Uso imediato:** Uso pessoal + aprender o que funciona e o que não funciona em contexto, RAG e UX.
- **Visão de produto:** Este plugin é a porta de entrada; depois, aproveitar o Phoenix (AGPL) para um fork/editor próprio AI-first (ex.: “Vibe Code”) como produto.

---

## 2. Ideias técnicas valiosas (fontes estudadas)

### 2.1 Phoenix Code — Extensões e API

- **Bootstrap:** [extension-node-template](https://github.com/phcode-dev/extension-node-template) — em `main.js`: `AppInit.appReady()`, `CommandManager.register()`, `Menus.getMenu().addMenuItem()`, e (em desktop) `NodeConnector.createNodeConnector(id, exports)`. O ponto de entrada é sempre `main.js`.
- **Editor API ([docs](https://docs.phcode.dev/api/API-Reference/editor)):** `getSelectedText()`, `getLanguageForPosition()`, `addInlineWidget()`, `replaceSelection()`, `replaceRange()` — suficientes para indicadores, diff inline e ghost text no futuro.
- **NodeConnector:** `execPeer("nomeFuncao", args, arrayBuffer?)`, `triggerPeer(eventName, ...args)`, `on()`/`off()`. Funções devem ser assíncronas; binário via ArrayBuffer. Útil para embeddings/LLM no Node (evitar CORS e expor API key só no processo Node).
- **Desenvolvimento:** [create.phcode.dev](https://create.phcode.dev) → abrir pasta do plugin → `Debug > Load Project As Extension` → `Debug > Reload Project As Extension` para testar.

### 2.2 ai-language-inteligence (phcode-dev)

- **Stack:** Python + Qdrant + Vertex AI (Gemini) + sentence-transformers (`all-MiniLM-L6-v2`).
- **Ideias reutilizáveis em JS/plugin:**
  - **Gitignore:** `parse_gitignore`, `should_ignore` com fnmatch; padrões `**/` para cobrir subpastas.
  - **File tree:** `generate_file_tree` com profundidade máxima e ícones (📁/📄); filtrar por extensões úteis (.js, .ts, .html, etc.).
  - **Chunking:** `split_text_into_chunks` com `max_length=384`, `stride=128` (overlap); chunks em tokens, não só caracteres.
  - **Minified:** `exclude_minified_code` — linhas muito longas, poucos espaços, tamanho grande.
  - **Query refinement:** Usar LLM para expandir a query do usuário em sub-queries antes da busca vetorial (útil na Fase 2/3).
  - **Analytics:** Medir tokens (refined queries, context, response), tempo por etapa, memória — para você calibrar limites e custos.

### 2.3 Cursor — Codebase indexing e semantic search

- **Pipeline (7 passos):** Sync de arquivos → Chunking (funções, classes, blocos) → Embeddings → Vector DB → Query embedding → Similarity search → Resultados ranqueados.  
  Ref: [Cursor Docs - Codebase Indexing](https://cursor.com/docs/context/codebase-indexing), [Cursor Blog - Semantic Search](https://cursor.com/blog/semsearch).
- **Métricas reportadas:** +12.5% precisão em perguntas; +0.3% code retention (até +2.6% em codebases grandes); -2.2% follow-ups insatisfeitos quando semantic search está ligada.
- **Práticas:** Combinar **grep + semantic search**; chunking por unidades semânticas (não cortar no meio de função); sync automático (ex.: a cada 5 min) só em arquivos alterados; ignorar via `.gitignore`/`.cursorignore`.
- **Privacidade:** Cursor não guarda código em plaintext; embeddings + caminhos ofuscados. Para seu plugin local, índice pode ficar 100% na máquina (IndexedDB/JSON).

### 2.4 aicore (GitHub org)

- Repos incluem: infra de backend (DB, storage, Elasticsearch, plugin registry). Não são código do editor em si, mas mostram que há **Plugin Registry** e serviços cloud que você pode integrar depois (publicar extensão, sync de índice, etc.).
- **docs.core.ai:** Conteúdo “Learn LLM” genérico; menos relevante para o plugin no curto prazo.

### 2.5 Comunidade e PRs do Phoenix

- **Discord:** #brackets-dev (Brackets), #github-community (core.ai Open Research) — para dúvidas e ver o que a equipe está fazendo.
- **PRs em [phoenix](https://github.com/phcode-dev/phoenix/pulls):** Vários de dependabot e features (Live Preview, file pinning, etc.). Acompanhar PRs com “AI” ou “agent” pode dar ideias de APIs e integrações nativas no futuro.

---

## 3. Estado atual (resumo)

- **Fase 1 (Context Intelligence)** está em grande parte implementada no código:
  - `context/scanner.js`: gitignore, `shouldIgnore`, `isMinified`, `generateFileTree`, `scanProjectFiles`.
  - `context/manager.js`: uso do scanner, chunking (300 palavras, stride 100), file tree no topo do contexto.
  - `llm/client.js`: system prompt dinâmico com `projectTree` via `contextData.projectTree`.
- **Problemas que impedem a extensão de funcionar:**
  1. **`main.js` vazio** — nenhum comando nem painel registrado.
  2. **APIs desalinhadas:** panel usa `LLMClient.getProviders/getModels/getConfig/updateConfig/streamChat(message, context, {onToken})`; `client.js` não exporta essa fachada. Selector chama `Scanner.getProjectFiles(300)` e `contextManager.getFiles()`/`addFile` retornando `{ success }` — scanner/manager não têm exatamente essa API.

Detalhes em **AVALIACAO-PLANO.md**.

---

## 4. Plano para fechar a versão 1 do plugin

### Fase 0 — Fazer a extensão subir (prioridade máxima)

| # | Tarefa | Onde | Critério de aceite |
|---|--------|------|--------------------|
| 0.1 | **Implementar `main.js`** | `main.js` | Ao carregar a extensão em create.phcode.dev: (1) Um comando “Ask AI” registrado; (2) Atalho `Ctrl+I` abre o painel; (3) Se houver projeto aberto e arquivo ativo, o painel recebe contexto (arquivo atual, seleção, project tree). Opcionalmente: comandos “Add file to context” e “Refactor” só registrados (handlers podem ser stubs que abrem o painel). |
| 0.2 | **NodeConnector (desktop)** | `main.js` + `node/index.js` | Em build desktop, criar `NodeConnector` com ID estável (ex.: `"github-diegous1-phoenix-vibe-coding"`). Manter `node/index.js` como está (já expõe `callAPI` e `streamChat` por eventos). Opcional: no browser, chamadas LLM continuam em `llm/client.js` via `fetch`. |
| 0.3 | **Fachada LLM no `client.js`** | `llm/client.js` | Exportar: `getProviders()`, `getModels(provider)`, `getConfig()`, `updateConfig(updates)`, `streamChat(message, context, { onToken })`. Internamente usar `llm/provider.js` para catálogo e prefs; montar `messages` (histórico + nova mensagem) e `contextData` (projectTree, etc.) e chamar a função de streaming existente; no callback, chamar `onToken(chunk)` e ao terminar `onToken(null, fullContent)`. |
| 0.4 | **Selector ↔ Scanner/Manager** | `context/selector.js`, `context/manager.js` | (1) Trocar `Scanner.getProjectFiles(300)` por `Scanner.scanProjectFiles(300)` e obter lista de paths (ex.: `(await Scanner.scanProjectFiles(300)).map(f => f.path)`). (2) No manager: expor `getFiles()` (retorno de `this.selectedFiles.slice()`) e fazer `addFile(fp)` retornar `{ success: true }` em sucesso e `{ success: false }` quando ignorar (minified, etc.). |
| 0.5 | **Painel receber contexto** | `main.js` + `ui/panel.js` | Ao abrir o painel (ex.: via Ctrl+I), main.js obtém: (1) arquivo ativo e seleção (EditorManager, DocumentManager); (2) `ContextManager.buildContext()` (já retorna string com project structure + arquivos). Passar para o painel como `panelContext.additionalContext` (texto) e `panelContext.projectTree` (string do tree) para o client usar no system prompt. Garantir que `streamChat` do client receba `contextData.projectTree` e, se existir, `contextData.additionalContext` no prompt do usuário. |
| 0.6 | **Teste do scanner** | `context/scanner.test.js` | Usar o singleton: `const scanner = require("context/scanner")` em vez de `new ProjectScanner()`. |

Ordem sugerida: **0.1 → 0.3 → 0.5** (main + client + wiring de contexto); depois **0.4** (selector) e **0.6** (teste). **0.2** em paralelo se for usar Node para LLM no desktop.

---

### Fase 1 — Consolidar Context Intelligence ✅ (implementada)

- Garantir que, ao usar “Ask AI”, o prompt enviado ao LLM inclua:
  - Project structure (file tree).
  - Conteúdo dos arquivos selecionados para contexto, com chunking quando > 2000 chars.
- Opcional: comando “Add files to context” que abre o seletor de arquivos (selector) e adiciona ao ContextManager; botão ou atalho no painel para “Add current file”.
- Testar em projeto real (com node_modules, .git) e validar que .min.js e pastas ignoradas não entram. _(a fazer pelo usuário)_

---

### Fase 2+ — Para depois de fechada a v1

- **Semantic indexing (Fase 2):** `node/embedder.js` (OpenAI embeddings ou modelo local), `context/vectorStore.js` (cosine similarity ou HNSW em JS), indexação em background ao abrir projeto, watcher para re-indexar só arquivos alterados. Inspiração: ai-language-inteligence (chunking + embeddings) e Cursor (chunking semântico, sync incremental).
- **RAG no fluxo (Fase 3):** Em “Ask AI”, antes de chamar o LLM: embed da query → busca no vector store → top-K chunks → montar contexto com file tree + chunks relevantes + arquivo atual.
- **Editor deep (Fase 4):** Inline diff (aceitar/rejeitar por trecho), ghost text autocomplete, @-mentions de arquivos, arquivo `.phoenixai` com regras do projeto.
- **Produto (Fase 5):** Fork do Phoenix, backend próprio, marketplace — visão de longo prazo.

---

## 5. Ordem de execução recomendada

1. **Implementar `main.js`** (comandos Ask AI + abrir painel + coletar contexto e passar ao painel).
2. **Fachada no `llm/client.js`** (getProviders, getModels, getConfig, updateConfig, streamChat(message, context, { onToken })).
3. **Garantir passagem de contexto** (main → panel → client: projectTree + additionalContext).
4. **Corrigir selector e manager** (scanProjectFiles, getFiles, retorno de addFile).
5. **Corrigir scanner.test.js** (singleton).
6. **Testar ponta a ponta** (Ask AI com projeto aberto, arquivos no contexto, resposta com project structure).
7. **Marcar v1.0** (tag, release notes) e usar em uso pessoal; anotar o que funciona/não funciona para a versão AI-first do editor.

---

## 6. Referências rápidas

| Recurso | URL |
|--------|-----|
| Phoenix Code | https://phcode.io |
| Docs Phoenix | https://docs.phcode.dev/docs/intro |
| Criar extensões | https://docs.phcode.dev/api/creating-extensions |
| API Editor | https://docs.phcode.dev/api/API-Reference/editor |
| NodeConnector | https://docs.phcode.dev/api/API-Reference/NodeConnector |
| Extension (Node) template | https://github.com/phcode-dev/extension-node-template |
| Phoenix (repo) | https://github.com/phcode-dev/phoenix |
| phnode | https://github.com/phcode-dev/phnode |
| ai-language-inteligence | https://github.com/phcode-dev/ai-language-inteligence |
| Cursor Codebase Indexing | https://cursor.com/docs/context/codebase-indexing |
| Cursor Semantic Search (blog) | https://cursor.com/blog/semsearch |
| aicore repos | https://github.com/orgs/aicore/repositories |

---

## 7. Próximo passo concreto

**Implementar o `main.js`** com:

- `AppInit.appReady()`.
- `CommandManager.register("Ask AI", "vibe-coding.askAI", handler)`.
- `Menus.getMenu(Menus.AppMenuBar.VIEW_MENU ou EDIT_MENU).addMenuItem("vibe-coding.askAI", "Ctrl+I")`.
- No handler: obter editor ativo, documento, seleção; chamar `ContextManager.buildContext()`; abrir `Panel.show({ selectedText, language, projectTree, additionalContext })`.
- Se for desktop: `NodeConnector.createNodeConnector("github-diegous1-phoenix-vibe-coding", exports)` (ou só no node/index.js, conforme já está).

Em seguida, ajustar **llm/client.js** para expor a API que o **ui/panel.js** espera, e garantir que o **panel** repasse **projectTree** e **additionalContext** para o client.

Com isso a extensão sobe, o Ask AI funciona com contexto de projeto e arquivos, e você tem uma base estável para iterar (RAG, completions, refactor) e para o futuro editor AI-first.

---

## 8. Implementação realizada (Fase 0)

- **main.js:** Comandos registrados (Ask AI `Ctrl+I`, Add File to Context, Refactor `Ctrl+Shift+R`); coleta de contexto (arquivo ativo, seleção, project tree, `buildContext()`); abertura do painel com `Panel.show(context)`; NodeConnector criado em desktop com ID `github-diegous1-phoenix-vibe-coding`.
- **llm/client.js:** Passa a usar `llm/provider.js` para catálogo; expõe `getProviders()`, `getModels()`, `getConfig()`, `updateConfig()`, `streamChat(message, context, { onToken })`; streaming interno renomeado para `_streamChatInternal`.
- **context/manager.js:** `addFile()` retorna `{ added: true/false }`; novo método `getFiles()`.
- **context/selector.js:** Usa `Scanner.scanProjectFiles(300)` e extrai paths; usa `contextManager.getFiles()` e `result.added` para contagem.
- **context/scanner.test.js:** Usa singleton `require("context/scanner")` em vez de `new ProjectScanner()`.

Próximo passo: testar no Phoenix (create.phcode.dev → Load Project As Extension) e validar Ask AI com projeto aberto.

---

## 9. Implementação Fase 1 — Consolidar Context Intelligence

- **main.js:** Comando "Add Current File to Context" (`vibe-coding.addCurrentFileToContext`) que adiciona o arquivo ativo ao ContextManager; item no menu Edit.
- **ui/panel.js:** Barra de contexto acima do input com:
  - **➕ Current file** — executa o comando para adicionar o arquivo atual ao contexto; atualiza o contador após 400 ms.
  - **📁 Add files…** — abre o seletor de arquivos (context/selector), adiciona os selecionados ao contexto, atualiza o contador e mostra mensagem de sistema com quantidade adicionada.
  - **Indicador "N file(s)"** — exibe a quantidade de arquivos no contexto (via `ContextManager.getFiles().length`); atualizado ao abrir o painel e após adicionar arquivos.
- **ui/styles.css:** Estilos para `.vibe-context-toolbar`, `.vibe-context-btn`, `.vibe-context-count`.

Com isso, o usuário pode gerir o contexto direto no painel (Ask AI) e ver quantos arquivos estão incluídos. O prompt enviado ao LLM já inclui project structure (file tree) e conteúdo dos arquivos selecionados com chunking (manager + client).
