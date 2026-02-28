# Avaliação do plano vs estado do repositório

**Data:** 28/02/2025  
**Objetivo:** Verificar se o plano está alinhado ao repositório, se o caminho está correto, até onde foi implementado e o que falta.

---

## 1. Resumo executivo

| Aspecto | Conclusão |
|--------|-----------|
| **Plano está correto?** | Sim. A direção (Fase 1 → 2 → 3…) e as prioridades batem com o que faz sentido para um “Cursor competitor” no Phoenix. |
| **Melhor caminho?** | Sim. Context Intelligence primeiro, depois Semantic Indexing, depois RAG e integrações. |
| **Até onde foram?** | Fase 1 **quase inteira no código** (scanner, manager, chunking, file tree, client com projectTree), mas a **extensão não sobe** porque `main.js` está vazio e há incompatibilidades de API. |
| **O que falta?** | (1) Restaurar/corrigir o bootstrap em `main.js`, (2) alinhar APIs (panel ↔ client, selector ↔ scanner/manager), (3) depois seguir Fase 2 (embeddings, vector store, RAG). |

---

## 2. Problema crítico: extensão não inicia

### 2.1 `main.js` está vazio

O `main.js` tem apenas duas linhas em branco. No Phoenix/Brackets, esse arquivo é o **ponto de entrada** da extensão. Sem ele:

- Nenhum comando é registrado (`Ctrl+I`, `Ctrl+Shift+Space`, `Ctrl+Shift+R`).
- O painel lateral nunca é criado nem exibido.
- Nenhum menu ou atalho “Ask AI” aparece.

**Conclusão:** O plano fala em “main.js já tem streaming, indicator, refactor…” — no repositório atual isso **não existe**. Ou foi perdido (git), ou o plano descreve outro branch/versão. O primeiro passo obrigatório é **reimplementar o bootstrap em `main.js`** (registro de comandos, abertura do painel, injeção de contexto no `panelContext`).

---

## 3. Estado por componente (o que existe vs plano)

### 3.1 Fase 1 — Context Intelligence

| Item do plano | No repositório | Status |
|---------------|----------------|--------|
| **1.1 Gitignore-aware scanner** | `context/scanner.js`: `load()` lê `.gitignore`, `_parseGitignore`, `shouldIgnore()`, padrões default (node_modules, .git, dist, *.min.js, etc.) | ✅ Implementado |
| **1.2 File tree generator** | `generateFileTree(maxDepth=4)`, `_buildTreeString`, ícones 📁, `shouldIgnore` integrado | ✅ Implementado |
| **1.3 Chunking com overlap** | `context/manager.js`: `_chunkText(content, maxWords=300, stride=100)`, primeiros 3 chunks para arquivos > 2000 chars | ✅ Implementado |
| **Integrar scanner no manager** | Manager usa `_getScanner()`, `addFile()` chama `scanner.isMinified()` antes de adicionar, `buildContext()` chama `scanner.generateFileTree()` e coloca "PROJECT STRUCTURE" no topo | ✅ Implementado |
| **File tree no system prompt** | `llm/client.js`: `_buildDynamicSystemPrompt(projectTree)` e `streamChat` recebem `contextData?.projectTree` | ✅ Implementado |
| **Minified detector** | `isMinified(content, filePath)` — .min.js, tamanho, avg line length, space ratio | ✅ Implementado |
| **scanProjectFiles** | Existe `scanProjectFiles(maxFiles=100)`, usa `shouldIgnore` e `isMinified`, retorna `[{path, content}]` | ✅ Implementado |

Ou seja: **a lógica da Fase 1 está no código**. O que falta é:

- Que o **fluxo de uso** passe por esse código (main.js abrindo o painel e passando contexto com `additionalContext` / `projectTree` para o client).
- Corrigir as incompatibilidades de API descritas abaixo.

---

## 4. Incompatibilidades de API (bugs concretos)

### 4.1 `context/selector.js` ↔ `context/scanner.js`

- **Selector chama:** `Scanner.getProjectFiles(300)`  
- **Scanner expõe:** `scanProjectFiles(maxFiles = 100)` (e retorna `[{path, content}]`, não só paths).  
- **Ajuste:** Em `selector.js`, usar `scanProjectFiles(300)` e obter a lista de paths com `.map(f => f.path)` (ou o scanner expor um método `getProjectFilePaths(limit)` que devolva só paths, se quiser evitar carregar conteúdo no diálogo).

### 4.2 `context/selector.js` ↔ `context/manager.js`

- **Selector chama:** `contextManager.getFiles()` para “arquivos já no contexto”.  
- **Manager:** Não tem `getFiles()`. Tem `selectedFiles` (array interno).  
- **Ajuste:** No manager, expor algo como `getFiles() { return this.selectedFiles.slice(); }` (ou equivalente).

- **Selector espera:** `await contextManager.addFile(fp)` e depois `result && result.success` para contar `added`.  
- **Manager:** `addFile` não retorna objeto; no máximo retorna `undefined`.  
- **Ajuste:** Fazer `addFile` retornar algo como `{ success: true }` em caso de sucesso (e opcionalmente `{ success: false }` quando ignorar por minified, etc.), para o selector poder contar corretamente.

### 4.3 `ui/panel.js` ↔ `llm/client.js`

O painel usa uma API que o `client.js` atual **não exporta**:

| Panel usa | client.js exporta |
|-----------|-------------------|
| `LLMClient.getProviders()` | Só `PROVIDERS` (objeto), não função `getProviders` |
| `LLMClient.getModels(provider)` | Não tem |
| `LLMClient.getConfig()` | Não tem |
| `LLMClient.updateConfig(updates)` | Não tem |
| `LLMClient.streamChat(message, context, { onToken })` | `streamChat(options, onChunk)` — assinatura diferente: espera `options` com `messages`, `contextData`, etc., e segundo arg é callback `onChunk(token)` |

Ou seja: o painel foi escrito para uma “versão antiga” ou para um client que usa `llm/provider.js` (que tem `getAll`, `getModels`, `resolve`, etc.). Há duas opções:

1. **Fazer o `client.js` exportar a API que o panel espera:**  
   `getProviders()` → retornar `PROVIDERS` ou delegar a `provider.js`;  
   `getModels(provider)` → delegar a `provider.getModels(provider)`;  
   `getConfig()` / `updateConfig()` → ler/escrever prefs e devolver objeto no formato que o painel usa;  
   `streamChat(message, context, { onToken })` → montar `messages` e `contextData` (incluindo `projectTree` do contexto) e chamar a função interna `streamChat` com um callback que chama `onToken(token)` e, se precisar, `onToken(null, fullContent)` para o painel atualizar o texto completo.

2. **Ou** alterar o painel para usar apenas o que o `client.js` e o `provider.js` já exportam.

Recomendação: **adotar (1)** e deixar o `client.js` como fachada única para o painel, usando internamente `provider.js` para catálogo e prefs, para não espalhar lógica de prefs no painel.

---

## 5. O que não existe ainda (e está no plano)

- **Fase 2:**  
  - `node/embedder.js` — não existe (só existe `node/index.js` para LLM HTTP).  
  - `context/vectorStore.js` — não existe.  
  - Indexação automática, watcher de arquivos, re-indexação incremental — não implementados.

- **Fase 3:** RAG (retrieval, reranking, query refinement, dynamic context discovery) — não implementado.

- **Fase 4:** Inline diff, ghost text autocomplete, @-references, `.phoenixai` — não implementados.

- **Fase 5:** Fork do Phoenix, backend SaaS, marketplace — apenas visão de longo prazo; nada no repo.

Isso está **alinhado** com o plano: primeiro estabilizar Fase 1 e só então Fase 2.

---

## 6. Testes e scanner

- **`context/scanner.test.js`** existe e cobre `isMinified`, `shouldIgnore`, `generateFileTree`, `scanProjectFiles`.
- **Problema:** O teste faz `const scanner = new ProjectScanner();`, mas o módulo exporta uma **instância singleton** (`module.exports = new ProjectScanner();`), não a classe. Então `ProjectScanner` não está no escopo e o teste quebra ao carregar.  
- **Ajuste:** Usar `const scanner = require("context/scanner");` (o singleton) em vez de `new ProjectScanner()`.

---

## 7. Ordem recomendada de trabalho

1. **Restaurar/criar `main.js`**  
   - Registrar comandos (Ask AI, Complete, Refactor).  
   - Ao abrir “Ask AI”, abrir o painel e passar contexto: arquivo atual, seleção, e **contexto do ContextManager** (incluindo `projectTree` e arquivos selecionados).  
   - Garantir que o painel receba `panelContext` com `additionalContext` (ou equivalente) que o `llm/client.js` use para `projectTree` e para montar as mensagens.

2. **Alinhar APIs**  
   - Scanner: uso de `scanProjectFiles` no selector (e eventualmente `getFiles()` no manager + retorno de `addFile`).  
   - Client: expor `getProviders`, `getModels`, `getConfig`, `updateConfig` e um `streamChat(message, context, { onToken })` que o painel espera, usando por baixo o provider e o `streamChat` atual.

3. **Corrigir `scanner.test.js`**  
   - Usar o singleton do scanner em vez de `new ProjectScanner()`.

4. **Testar Fase 1 de ponta a ponta**  
   - Abrir projeto, abrir painel (Ctrl+I), adicionar arquivos ao contexto (por comando ou seletor), enviar mensagem e verificar se o prompt inclui project structure e arquivos em chunk.

5. **Só então** iniciar Fase 2 (embedder, vectorStore, indexer, RAG no `buildContext`).

---

## 8. Conclusão

- O **plano está correto** e o **caminho (Fase 1 → 2 → 3 …) é o melhor** para o objetivo.
- **Até onde foram:** a maior parte da **Fase 1 está implementada** em `context/scanner.js`, `context/manager.js` e `llm/client.js`, mas a extensão **não sobe** por `main.js` vazio e por incompatibilidades de API entre panel, client, selector e manager.
- **O que falta fazer primeiro:**  
  - Bootstrap em `main.js`.  
  - Ajustes de API (selector/scanner/manager e panel/client).  
  - Correção do teste do scanner.  
  - Validação ponta a ponta da Fase 1.  
- Depois disso, seguir o plano com **Fase 2** (embeddings, vector store, indexação, RAG) nas sessões 10–19 descritas no seu documento.

Se quiser, posso propor um esqueleto concreto de `main.js` (comandos + abertura do painel + passagem de contexto) e as alterações exatas nos arquivos para as APIs (selector, manager, client) na próxima iteração.
