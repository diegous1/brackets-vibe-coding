# Phoenix Vibe Coding

**Experimental release.** The chat has been tested with simulated provider responses. A real API request and installation through the standard editor flow have not yet been verified.

## About the experiment

This project explores the architecture and APIs of Phoenix Code through a small AI-assisted coding extension. It covers editor integration, selected-file context, a streaming chat interface, and the use of AI coding agents during development and review.

The project is shared as an educational experiment. The author does not plan further maintenance. Anyone interested can fork it and continue independently under the MIT license.

## Try the development build

1. Clone `https://github.com/diegous1/brackets-vibe-coding.git` and check out the revision you want to test.
2. Open the checkout as a folder at [create.phcode.dev](https://create.phcode.dev).
3. Choose **Debug → Load Project As Extension**, then open a sample project.
4. Open **View → Ask AI** or use the AI button on the editor toolbar. Open the gear menu and configure OpenAI. This release exposes GPT-4o mini.
5. Use a sample project with fictional data. Select code or attach a file in the chat toolbar and send a question. Review and copy suggestions into the editor if you want to use them.

The extension sends your message, recent chat history, selected text and attached file content to the configured provider. The toolbar shows the selection and attachments for the next message. Clear the chat to clear history and context. Keys are stored in Phoenix Code extension preferences. Provider requests can incur charges.

## What the experiment covers

- An AMD extension that uses the editor's commands, dialogs, project events and file APIs.
- A chat panel with streaming responses, explicit file context and optional planning and code modes.
- Code suggestions for manual review and copying. The panel does not write or delete files.
- Automated checks for script syntax, fragmented streaming and project context boundaries.

Run `npm test` with Node.js 22 or 24. The tests use fictional content and a simulated provider. This repository's v0.2.0 release is historical.

## How AI agents were used

The agents helped implement the editor integration and audit it before sharing. One example is streaming. Review showed that the same event produced text when delivered in one piece and produced nothing when split across reads. The fix preserves partial lines between reads. An automated test now splits a response across reads, including inside a multibyte character, and checks that the complete text arrives.
