# CLAUDE.md — Phoenix Vibe Coding Extension

This file provides context for AI assistants working on this codebase.

## Project Overview

**Phoenix Vibe Coding** is an AI-powered coding assistant extension for [Phoenix Code](https://phcode.io) (the open-source successor to Brackets). It adds chat, code completion, and refactoring capabilities backed by multiple LLM providers — similar to Cursor or GitHub Copilot.

- **Version:** 0.2.0
- **License:** MIT
- **Author:** diegous1
- **Target platform:** Phoenix Code >= 3.0.0

### Supported LLM Providers
OpenAI, Anthropic, Groq, OpenRouter, Ollama (local)

---

## Architecture

The extension has two execution environments:

| Environment | Module system | Used for |
|---|---|---|
| Browser (Phoenix Code) | AMD (`define(...)`) | All UI, context, LLM client |
| Node.js (desktop build) | CommonJS (`require()`) | Server-side LLM calls, avoids CORS |

### Module Map

```
main.js                    # Extension entry point — command registration, wiring
context/
  manager.js               # Multi-file context aggregation (singleton)
  scanner.js               # Project file scanner with .gitignore support (singleton)
  selector.js              # Modal dialog for file selection
  scanner.test.js          # Manual tests (run from DevTools console)
llm/
  client.js                # Provider-agnostic LLM streaming client
  provider.js              # Provider registry & user preferences
  prompt.js                # Prompt builder for chat / completion / refactor
ui/
  panel.js                 # Sidebar chat panel component
  styles.css               # Dark-theme panel styles
  editor-indicator.css     # Inline AI indicator styles
node/
  index.js                 # NodeConnector bridge for desktop LLM calls
```

### Data Flow

```
User action (Ctrl+I / Ctrl+Shift+R)
  └─> main.js collects editor context (file, selection, language)
        └─> ContextManager.buildContext() merges project tree + selected files
              └─> LLMClient.streamChat(message, context, callbacks)
                    └─> ProviderRegistry.resolve() selects active provider/model
                          └─> SSE stream → Panel.appendToken() → rendered message
```

---

## Code Conventions

### Module System
Extension code uses **AMD modules**:
```js
define(function (require, exports, module) {
    "use strict";
    var Foo = require("./foo");
    // ...
    module.exports = { ... };
});
```
Node bridge uses CommonJS (`require` / `module.exports`).

### Naming
| Thing | Convention | Example |
|---|---|---|
| Variables / functions | camelCase | `selectedFiles`, `buildContext` |
| Constants | UPPER_SNAKE_CASE | `COMMAND_ASK_AI`, `DEFAULT_IGNORE_PATTERNS` |
| Private methods | `_` prefix | `_chunkText()`, `_getScanner()` |
| CSS classes | `.vibe-` prefix | `.vibe-coding-panel`, `.vibe-send-btn` |

### Key Patterns
- **Singletons:** `context/manager.js` and `context/scanner.js` export instances, not classes — do not `new` them.
- **Async:** Use `async`/`await` consistently; Promises for file I/O and API calls.
- **Error handling:** `try/catch` with `console.warn` or `console.error`. No bare `console.log` in production code.
- **JSDoc:** Document all public methods with `@param` and `@returns`.
- **Indentation:** 4 spaces (no tabs).

### Streaming Callbacks
All LLM streaming uses this callback shape:
```js
{ onToken(text), onComplete(fullText), onError(err) }
```

---

## Development Workflow

### Running the Extension
No build step is required. Phoenix Code loads AMD modules directly.

1. Clone the repo into Phoenix Code's extensions folder, or use `Debug > Load Project as Extension`.
2. Reload: **Debug > Reload With Extensions** (hot reload, keeps state).
3. Debug: **F12** to open DevTools inside Phoenix Code.

### Manual Tests
The only test file is `context/scanner.test.js`. Run it from the DevTools console:
```js
require("context/scanner.test").runTests();
```

### CI
GitHub Actions (`.github/workflows/node.js.yml`) runs on push/PR to `main` across Node.js 18.x, 20.x, 22.x. Currently no `npm test` script is defined — CI will succeed through `npm ci`.

---

## LLM Provider System

### Adding a New Provider
1. **`llm/provider.js`** — Add an entry to the `PROVIDERS` object:
   ```js
   myProvider: {
       name: "My Provider",
       baseURL: "https://api.myprovider.com/v1",
       models: ["model-1", "model-2"],
       supportsStreaming: true
   }
   ```
2. **`llm/client.js`** — Add auth header and request body logic in `buildHeaders()` and `buildRequest()`.
3. **`node/index.js`** — Mirror the same header/endpoint logic for desktop builds.

### Provider Resolution
`llm/provider.js` → `resolve(overrides)` builds the full per-request config (URL, headers, model, temperature, maxTokens). Always use `provider.resolve()` rather than reading preferences directly.

---

## Key Commands & Keyboard Shortcuts

| Command ID | Shortcut | Description |
|---|---|---|
| `vibe-coding.askAI` | `Ctrl+I` | Open AI chat panel |
| `vibe-coding.refactor` | `Ctrl+Shift+R` | Open panel in refactor mode |
| `vibe-coding.addCurrentFileToContext` | — | Add active file to context |
| `vibe-coding.addFileToContext` | — | Open file picker to add files |

---

## Known Issues (as of v0.2.0)

The extension loads but has API alignment bugs between modules. Fix these before adding new features:

| Caller | Calls | Correct method |
|---|---|---|
| `context/selector.js` | `Scanner.getProjectFiles()` | `Scanner.scanProjectFiles()` |
| `ui/panel.js` | `LLMClient.getProviders()` | Expose via `llm/provider.js` `getAll()` |
| `ui/panel.js` | `LLMClient.streamChat(...)` | Method exists but signature differs |
| `context/manager.js` | `addFile()` return values | Should return `{added, skipped}` object |

Full analysis in `AVALIACAO-PLANO.md`. Roadmap in `PLANO-EXECUCAO.md` (Portuguese).

---

## Verification Checklist

After any change, verify end-to-end:
1. **Load:** `Debug > Reload With Extensions` — no errors in DevTools console (F12).
2. **Chat:** Press `Ctrl+I` → panel opens, type a message → response streams in.
3. **Refactor:** Select code → `Ctrl+Shift+R` → panel opens in refactor mode.
4. **Context:** Click "Add Current File" in panel toolbar → file appears in context count.
5. **Provider switch:** Open settings in panel → change provider/model → save → send message.
6. **Scanner tests:** Run `require("context/scanner.test").runTests()` in DevTools console.
