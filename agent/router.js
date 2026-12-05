/**
 * Agent Router
 * Classifies user intent as "plan", "code", or "answer" using a lightweight
 * LLM call, then routes to the appropriate prompt template.
 *
 * Public API:
 *   classify(message, context)  -> Promise<"plan"|"code"|"answer">
 *   route(message, context)     -> Promise<{mode, system, messages}>
 */
define(function (require, exports, module) {
    "use strict";

    const provider = require("llm/provider");
    const Prompt   = require("llm/prompt");

    // ─── Classification ──────────────────────────────────────────────────────

    const CLASSIFY_SYSTEM = (
        "Classify the user intent as exactly one word.\n" +
        'Respond with "plan" if the user wants to plan, design, or break down a task.\n' +
        'Respond with "code" if the user wants to create, edit, delete, or generate files.\n' +
        'Respond with "answer" if the user wants an explanation, question answered, or discussion.\n' +
        "Respond with one word only: plan, code, or answer."
    );

    const VALID_MODES = ["plan", "code", "answer"];

    /**
     * Ask the LLM to classify the user's intent.
     * Uses the active provider with a minimal 1-call request (no streaming).
     *
     * @param {string} message
     * @param {object} [context]
     * @returns {Promise<"plan"|"code"|"answer">}
     */
    async function classify(message, context) {
        const resolved = provider.resolve();
        const cfg      = resolved.config;
        const endpoint = resolved.provider === "anthropic"
            ? `${cfg.baseURL}/messages`
            : `${cfg.baseURL}/chat/completions`;

        const headers = { "Content-Type": "application/json" };
        if (resolved.provider === "anthropic") {
            headers["x-api-key"]                              = resolved.apiKey;
            headers["anthropic-version"]                      = "2023-06-01";
            headers["anthropic-dangerous-direct-browser-access"] = "true";
        } else {
            headers["Authorization"] = `Bearer ${resolved.apiKey}`;
        }

        const userMsg = message.slice(0, 400); // keep classification prompt short
        let body;
        if (resolved.provider === "anthropic") {
            body = {
                model:      resolved.model,
                max_tokens: 10,
                system:     CLASSIFY_SYSTEM,
                messages:   [{ role: "user", content: userMsg }]
            };
        } else {
            body = {
                model:      resolved.model,
                max_tokens: 10,
                temperature: 0,
                messages: [
                    { role: "system", content: CLASSIFY_SYSTEM },
                    { role: "user",   content: userMsg }
                ]
            };
        }

        try {
            const res  = await fetch(endpoint, { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(resolved.timeoutMs) });
            if (!res.ok) return "answer";
            const json = await res.json();

            let raw = "";
            if (resolved.provider === "anthropic") {
                raw = (json.content && json.content[0] && json.content[0].text) || "";
            } else {
                raw = json.choices && json.choices[0] && json.choices[0].message && json.choices[0].message.content || "";
            }

            const mode = raw.trim().toLowerCase().replace(/[^a-z]/g, "");
            return VALID_MODES.includes(mode) ? mode : "answer";
        } catch (e) {
            console.warn("[Vibe Coding] classify failed, defaulting to answer:", e);
            return "answer";
        }
    }

    /**
     * Classify the message and return the matching prompt payload.
     *
     * @param {string} message
     * @param {object} editorContext
     * @param {Array}  [history=[]]
     * @returns {Promise<{mode: string, system: string, messages: Array}>}
     */
    async function route(message, editorContext, history) {
        const mode = await classify(message, editorContext);

        let payload;
        switch (mode) {
        case "plan":
            payload = Prompt.plan(editorContext, message, history);
            break;
        case "code":
            payload = Prompt.code(editorContext, message, history);
            break;
        default:
            payload = Prompt.chat(editorContext, message, history);
        }

        return { mode, ...payload };
    }

    module.exports = { classify, route };
});
