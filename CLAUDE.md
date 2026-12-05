# Project notes

See [README.md](README.md) for scope and setup. `main.js` registers editor commands and project events. `ui/` implements the chat and settings. `context/` manages explicitly selected attachments. `llm/` constructs requests and reads responses.

Run `npm test` before changes are considered ready. Keep test requests simulated and use fictional files. Treat provider responses as untrusted input. Keep generated changes available for manual review and copying.
