/**
 * LLM Prompt Builder
 * Centralises all prompt-construction logic for the Phoenix Vibe Coding extension.
 *
 * Public API:
 *   system(type, language)         -> string
 *   completion(context)            -> {system, user}
 *   refactor(context)              -> {system, user}
 *   chat(context, userMessage)     -> {system, messages[]}
 *   normalize(text)                -> string
 */
define(function (require, exports, module) {
    "use strict";

    // ─── System prompt templates ──────────────────────────────────────────────────

    const SYSTEM_PROMPTS = {
        /**
         * Generic coding assistant — used for chat and generic queries.
         */
        chat: (
            "You are an expert AI coding assistant integrated into Phoenix Code editor. " +
            "Help developers with code questions, reviews, debugging, and explanations. " +
            "Be concise, direct, and practical. When showing code, always use fenced code blocks."
        ),

        /**
         * Code completion — outputs raw code only.
         */
        completion: (
            "You are an expert software engineer. " +
            "Respond with code only. " +
            "Do not include markdown fences, explanations, or commentary. " +
            "Output only the raw source code that fills in the requested location."
        ),

        /**
         * Refactoring — outputs raw code only.
         */
        refactor: (
            "You are an expert software engineer specialising in code quality. " +
            "Refactor the provided code to be cleaner, more readable, and idiomatic. " +
            "Do not include markdown fences, explanations, or commentary. " +
            "Output only the refactored source code."
        ),

        /**
         * Plan agent — produces a Markdown checklist of implementation steps.
         */
        plan: (
            "You are a software architect. Break down the task into a numbered checklist " +
            "of concrete implementation steps. Use Markdown checkboxes (- [ ]). " +
            "Each step should be actionable by a developer in a single focused session. " +
            "Be specific: name files, functions, or components when possible."
        ),

        /**
         * Code agent — produces filepath+content blocks for the apply engine.
         */
        code: (
            "You are an expert coding assistant. When creating or modifying files, " +
            "always use this exact format for each file:\n\n" +
            "// filepath: path/to/file.ext\n" +
            "```lang\n" +
            "file content here\n" +
            "```\n\n" +
            "Use one block per file. For deletions, use an empty block. " +
            "Never include explanations inside code blocks — put them before or after. " +
            "Paths should be relative to the project root."
        )
    };

    // ─── Helpers ─────────────────────────────────────────────────────────────────

    /**
     * Append a language hint to a system prompt when available.
     * @param {string} base
     * @param {string} [language]
     * @returns {string}
     */
    function _withLanguage(base, language) {
        if (!language || language === "Unknown") return base;
        return base + ` Work in ${language}.`;
    }

    /**
     * Build a multi-file context section to append to user prompts.
     * @param {string} [additionalContext]
     * @returns {string}
     */
    function _contextSection(additionalContext) {
        if (!additionalContext || !additionalContext.trim()) return "";
        return "\n\n" + additionalContext;
    }

    // ─── Public API ─────────────────────────────────────────────────────────────

    /**
     * Get a system prompt by type, optionally including a language hint.
     * @param {"chat"|"completion"|"refactor"} type
     * @param {string} [language]
     * @returns {string}
     */
    function system(type, language) {
        const base = SYSTEM_PROMPTS[type] || SYSTEM_PROMPTS.chat;
        return _withLanguage(base, language);
    }

    /**
     * Build the prompt pair for an inline code completion request.
     *
     * @param {object} context
     * @param {string}  context.fullText          - Full editor content
     * @param {{line: number, ch: number}} context.cursorPos - Cursor position
     * @param {string}  [context.language]        - Language name
     * @param {string}  [context.fileName]        - File name hint
     * @param {string}  [context.additionalContext] - Multi-file context string
     * @returns {{system: string, user: string}}
     */
    function completion(context) {
        const { fullText, cursorPos, language, fileName, additionalContext } = context;

        // Split text at cursor
        const lines  = (fullText || "").split("\n");
        const prefix = lines.slice(0, cursorPos.line).join("\n") +
            (cursorPos.line < lines.length ? "\n" + lines[cursorPos.line].slice(0, cursorPos.ch) : "");
        const suffix = (cursorPos.line < lines.length ? lines[cursorPos.line].slice(cursorPos.ch) : "") +
            (cursorPos.line + 1 < lines.length ? "\n" + lines.slice(cursorPos.line + 1).join("\n") : "");

        const langHint = language && language !== "Unknown" ? ` (${language})` : "";
        const fileHint = fileName ? `File: ${fileName}\n` : "";

        const userPrompt =
            `Complete the following code${langHint}. ` +
            `Output only the code that should be inserted at the cursor, without any markdown or explanation.\n\n` +
            fileHint +
            `${prefix}<CURSOR>${suffix}` +
            _contextSection(additionalContext);

        return {
            system: system("completion", language),
            user:   userPrompt
        };
    }

    /**
     * Build the prompt pair for a refactoring request.
     *
     * @param {object} context
     * @param {string}  context.selectedText       - Selected code to refactor
     * @param {string}  [context.fullText]         - Full file for broader understanding
     * @param {string}  [context.language]
     * @param {string}  [context.fileName]
     * @param {string}  [context.additionalContext]
     * @returns {{system: string, user: string}}
     */
    function refactor(context) {
        const { selectedText, fullText, language, fileName, additionalContext } = context;

        const langHint = language && language !== "Unknown" ? ` (${language})` : "";
        const fileHint = fileName ? `File: ${fileName}\n` : "";

        let userPrompt =
            `Refactor the following code${langHint}. ` +
            `Return only the refactored code, without any markdown or explanation.\n\n` +
            fileHint +
            `\`\`\`\n${selectedText}\n\`\`\``;

        // Attach broader file context when available
        if (fullText && fullText !== selectedText) {
            userPrompt += `\n\nFull file context for reference:\n\`\`\`\n${fullText.substring(0, 3000)}\n\`\`\``;
        }

        userPrompt += _contextSection(additionalContext);

        return {
            system: system("refactor", language),
            user:   userPrompt
        };
    }

    /**
     * Build the messages array for a chat / Ask AI request.
     * Includes:
     *   - Editor context (current file, language, selection)
     *   - Multi-file context when present
     *   - The user's message
     *
     * @param {object}  editorContext
     * @param {string}   [editorContext.fullText]
     * @param {string}   [editorContext.selectedText]
     * @param {string}   [editorContext.language]
     * @param {string}   [editorContext.fileName]
     * @param {string}   [editorContext.additionalContext]
     * @param {string}  userMessage
     * @param {Array}   [history=[]]  Previous {role, content} messages
     * @returns {{system: string, messages: Array<{role: string, content: string}>}}
     */
    function chat(editorContext, userMessage, history) {
        editorContext = editorContext || {};
        history       = history       || [];

        const { fullText, selectedText, language, fileName, additionalContext } = editorContext;

        // Build a context preamble to prepend to the first user turn
        const parts = [];

        if (fileName) {
            parts.push(`Currently editing: **${fileName}**${language && language !== "Unknown" ? ` (${language})` : ""}`);
        }

        if (selectedText && selectedText.trim()) {
            parts.push(`Selected code:\n\`\`\`\n${selectedText}\n\`\`\``);
        } else if (fullText && fullText.trim()) {
            const preview = fullText.substring(0, 1500);
            const truncated = fullText.length > 1500 ? "\n... [truncated]" : "";
            parts.push(`Current file content:\n\`\`\`\n${preview}${truncated}\n\`\`\``);
        }

        if (additionalContext && additionalContext.trim()) {
            parts.push(`Additional context files:${additionalContext}`);
        }

        const preamble = parts.length > 0 ? parts.join("\n\n") + "\n\n" : "";
        const fullUserMessage = preamble + userMessage;

        const messages = [
            ...history,
            { role: "user", content: fullUserMessage }
        ];

        return {
            system:   system("chat", language),
            messages
        };
    }

    /**
     * Remove surrounding markdown code fences from a model response, if present.
     * Also trims leading/trailing whitespace.
     * @param {string} text
     * @returns {string}
     */
    function normalize(text) {
        if (typeof text !== "string") return "";
        let result = text.trim();
        // Remove opening fence (e.g. ```javascript or ```)
        result = result.replace(/^```[\w]*\n?/, "");
        // Remove closing fence
        result = result.replace(/\n?```$/, "");
        return result;
    }

    /**
     * Build the messages array for a plan-mode request.
     * The LLM will respond with a Markdown checklist of implementation steps.
     *
     * @param {object} editorContext
     * @param {string} userMessage
     * @param {Array}  [history=[]]
     * @returns {{system: string, messages: Array}}
     */
    function plan(editorContext, userMessage, history) {
        editorContext = editorContext || {};
        history       = history       || [];
        const { language, fileName, additionalContext } = editorContext;

        const preamble = [];
        if (fileName) {
            preamble.push(`Working on: **${fileName}**${language && language !== "Unknown" ? ` (${language})` : ""}`);
        }
        if (additionalContext && additionalContext.trim()) {
            preamble.push(`Additional context files:${additionalContext}`);
        }

        const prefix       = preamble.length ? preamble.join("\n\n") + "\n\n" : "";
        const fullMessage  = prefix + userMessage;
        const messages     = [...history, { role: "user", content: fullMessage }];

        return { system: SYSTEM_PROMPTS.plan, messages };
    }

    /**
     * Build the messages array for a code-mode request.
     * The LLM will respond with filepath+content blocks for each file.
     *
     * @param {object} editorContext
     * @param {string} userMessage
     * @param {Array}  [history=[]]
     * @returns {{system: string, messages: Array}}
     */
    function code(editorContext, userMessage, history) {
        editorContext = editorContext || {};
        history       = history       || [];
        const { fullText, selectedText, language, fileName, additionalContext } = editorContext;

        const parts = [];
        if (fileName) {
            parts.push(`Currently editing: **${fileName}**${language && language !== "Unknown" ? ` (${language})` : ""}`);
        }
        if (selectedText && selectedText.trim()) {
            parts.push(`Selected code:\n\`\`\`\n${selectedText}\n\`\`\``);
        } else if (fullText && fullText.trim()) {
            const preview  = fullText.substring(0, 1500);
            const truncated = fullText.length > 1500 ? "\n... [truncated]" : "";
            parts.push(`Current file content:\n\`\`\`\n${preview}${truncated}\n\`\`\``);
        }
        if (additionalContext && additionalContext.trim()) {
            parts.push(`Additional context files:${additionalContext}`);
        }

        const preamble    = parts.length ? parts.join("\n\n") + "\n\n" : "";
        const fullMessage = preamble + userMessage;
        const messages    = [...history, { role: "user", content: fullMessage }];

        return { system: SYSTEM_PROMPTS.code, messages };
    }

    module.exports = { system, completion, refactor, chat, plan, code, normalize };
});
