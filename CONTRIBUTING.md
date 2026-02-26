# Contributing to brackets-vibe-coding

Thank you for your interest in contributing! This document explains how to set up the project locally and how to submit changes.

## Table of Contents

- [Requirements](#requirements)
- [Local Setup](#local-setup)
- [Project Structure](#project-structure)
- [Development Workflow](#development-workflow)
- [Adding a New LLM Provider](#adding-a-new-llm-provider)
- [Code Style](#code-style)
- [Submitting Changes](#submitting-changes)

## Requirements

- [Brackets](https://brackets.io/) or [Phoenix Code](https://phcode.dev/) editor
- Node.js >= 18 (for tooling only; the extension itself runs in the editor)
- Git

## Local Setup

1. **Fork and clone** the repository:

   ```bash
   git clone https://github.com/<your-username>/brackets-vibe-coding.git
   cd brackets-vibe-coding
   ```

2. **Install dev dependencies** (optional, for linting):

   ```bash
   npm install
   ```

3. **Load the extension** in Phoenix Code:
   - Open Phoenix Code
   - Go to **Debug > Load Project as Extension**
   - Select the cloned folder

4. **Configure your API key** via **Edit > Preferences > Vibe Coding**.

## Project Structure

```
brackets-vibe-coding/
  context/
    manager.js        # Gathers editor context (file, cursor, selection)
  llm/
    client.js         # Provider-agnostic LLM client (fetch, streaming, prompts)
  ui/
    panel.js          # Side-panel UI (chat, diff view)
  main.js             # Extension entry point
  package.json
  CONTRIBUTING.md
```

## Development Workflow

- All changes go to `main` via pull requests.
- Use [Conventional Commits](https://www.conventionalcommits.org/):
  - `feat:` new feature
  - `fix:` bug fix
  - `chore:` maintenance (deps, config)
  - `docs:` documentation only
  - `refactor:` code restructure without behaviour change
- Keep PRs focused on a single concern.
- Reload the extension in Phoenix Code after each change (**Debug > Reload Extensions**).

## Adding a New LLM Provider

1. Add an entry to the `PROVIDERS` constant in `llm/client.js`:

   ```js
   newprovider: {
       name: "New Provider",
       baseURL: "https://api.newprovider.com/v1",
       models: ["model-a", "model-b"]
   }
   ```

2. If the provider uses a non-standard auth scheme, update `buildHeaders()` with a new `if (provider === "newprovider")` branch.

3. If the provider uses a non-standard request body, update `buildRequest()` similarly.

4. If the response shape differs from OpenAI, update `parseResponse()` and the streaming parser inside `streamChat()`.

5. Add the provider key to the `"provider"` preference options in `main.js`.

## Code Style

- 4-space indentation, no trailing whitespace.
- Prefer `const`/`let` over `var`.
- All public functions must have JSDoc comments (`@param`, `@returns`).
- No `console.log` left in production code — use `console.warn`/`console.error` for real error conditions only.
- Avoid deeply nested callbacks; prefer `async/await`.

## Submitting Changes

1. Create a feature branch: `git checkout -b feat/my-feature`
2. Make your changes and commit with a Conventional Commit message.
3. Push to your fork and open a pull request against `main`.
4. Fill in the PR template, linking any related issues.
5. Wait for review — a maintainer will respond within a few days.

---

If you have questions, open an [issue](https://github.com/diegous1/brackets-vibe-coding/issues) or start a [discussion](https://github.com/diegous1/brackets-vibe-coding/discussions).
