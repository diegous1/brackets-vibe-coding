/*
 * LLM Client - Main interface for AI providers
 * Uses llm/provider.js for catalogue and preferences; exposes API expected by ui/panel.js
 */
define(function (require, exports, module) {
    "use strict";

    const PreferencesManager = brackets.getModule("preferences/PreferencesManager");
    const prefs = PreferencesManager.getExtensionPrefs("vibe-coding");
    const provider = require("llm/provider");

    prefs.definePreference("provider",        "string", "openai");
    prefs.definePreference("model",           "string", "gpt-4o-mini");
    prefs.definePreference("temperature",     "number", 0.7);
    prefs.definePreference("maxTokens",       "number", 2000);
    prefs.definePreference("requestTimeoutMs","number", 30000);

    const BASE_SYSTEM_PROMPT = "You are an AI coding assistant integrated into Phoenix Code editor. Help users with code questions, completions, and refactoring. Be concise and practical.";

    const PROVIDERS = provider.PROVIDERS || provider.getAll();

    function getActiveRequestConfig(options) {
        return provider.resolve(options || {});
    }

    function getEndpoint(providerId, config) {
        return providerId === "anthropic" ? `${config.baseURL}/messages` : `${config.baseURL}/chat/completions`;
    }

    async function extractErrorMessage(response, defaultMessage) {
        try {
            const raw = await response.text();
            if (!raw) return defaultMessage;
            const parsed = JSON.parse(raw);
            return parsed.error?.message || parsed.message || defaultMessage;
        } catch (e) { return defaultMessage; }
    }

    function buildRequest(providerId, params) {
        const base = { model: params.model, temperature: params.temperature, max_tokens: params.max_tokens };
        if (params.stream) base.stream = true;
        if (providerId === "anthropic") {
            return { ...base, system: params.system || "", messages: params.messages.filter(m => m.role !== "system") };
        }
        return { ...base, messages: params.system ? [{ role: "system", content: params.system }, ...params.messages] : params.messages };
    }

    function buildHeaders(providerId, apiKey) {
        const base = { "Content-Type": "application/json" };
        if (providerId === "anthropic") {
            return { ...base, "x-api-key": apiKey, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" };
        }
        return { ...base, "Authorization": `Bearer ${apiKey}` };
    }

    function _buildDynamicSystemPrompt(projectTree, systemOverride) {
        const base = systemOverride || BASE_SYSTEM_PROMPT;
        return projectTree ? `${base}

You are working on a project with the following structure:
${projectTree}` : base;
    }

    async function _streamChatInternal(options, onChunk) {
        const { provider: providerId, apiKey, model, temperature, maxTokens, timeoutMs, messages, contextData } = options;
        const config = options.config || PROVIDERS[providerId];
        const systemPrompt = _buildDynamicSystemPrompt(
            contextData && contextData.projectTree,
            contextData && contextData._systemOverride
        );
        const endpoint = getEndpoint(providerId, config);

        const body = buildRequest(providerId, {
            messages, model, temperature, max_tokens: maxTokens, stream: true, system: systemPrompt
        });

        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), timeoutMs || 30000);

        try {
            const response = await fetch(endpoint, {
                method: "POST", headers: buildHeaders(providerId, apiKey), body: JSON.stringify(body), signal: controller.signal
            });
            if (!response.ok) throw new Error(await extractErrorMessage(response, "API Error"));

            const reader = response.body.getReader();
            const decoder = new TextDecoder();
            while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                const chunk = decoder.decode(value, { stream: true });
                const lines = chunk.split("\n");
                for (const line of lines) {
                    if (!line.startsWith("data: ")) continue;
                    const data = line.slice(6).trim();
                    if (data === "[DONE]") continue;
                    try {
                        const parsed = JSON.parse(data);
                        if (providerId === "anthropic") {
                            if (parsed.type === "content_block_delta") onChunk(parsed.delta.text);
                        } else {
                            const delta = parsed.choices?.[0]?.delta?.content;
                            if (delta) onChunk(delta);
                        }
                    } catch (e) {}
                }
            }
        } finally {
            clearTimeout(timeoutId);
        }
    }

    /**
     * Fetch the model list from a provider that supports dynamic models (e.g. OpenCode).
     * Stores the result via provider.setDynamicModels().
     * @param {string} providerId
     * @returns {Promise<string[]>}
     */
    async function fetchDynamicModels(providerId) {
        const config = provider.get(providerId);
        if (!config || !config.dynamicModels) return [];

        const apiKey = provider.getApiKey(providerId);
        if (!apiKey) return [];

        try {
            const response = await fetch(`${config.baseURL}/models`, {
                headers: buildHeaders(providerId, apiKey)
            });
            if (!response.ok) return [];
            const json = await response.json();
            const models = (json.data || json.models || []).map(m => m.id || m).filter(Boolean);
            if (models.length) provider.setDynamicModels(providerId, models);
            return models;
        } catch (e) {
            console.warn("[Vibe Coding] fetchDynamicModels failed for", providerId, e);
            return [];
        }
    }

    // ─── Public API for ui/panel.js ─────────────────────────────────────────────

    function getProviders() {
        return provider.getAll();
    }

    function getModels(providerId) {
        return provider.getModels(providerId || provider.getActive()) || [];
    }

    function getConfig() {
        const activeProvider = provider.getActive();
        return {
            provider:   activeProvider,
            model:      prefs.get("model"),
            temperature: prefs.get("temperature"),
            maxTokens:  prefs.get("maxTokens"),
            hasApiKey:  provider.hasApiKey(activeProvider)
        };
    }

    function updateConfig(updates) {
        if (updates.provider !== undefined) prefs.set("provider", updates.provider);
        if (updates.model     !== undefined) prefs.set("model", updates.model);
        if (updates.temperature !== undefined) prefs.set("temperature", Number(updates.temperature));
        if (updates.maxTokens   !== undefined) prefs.set("maxTokens", Number(updates.maxTokens));
        // Per-provider API key: save under the active provider in the multi-key map
        if (updates.apiKey !== undefined) {
            const activeProvider = provider.getActive();
            provider.updateKey(activeProvider, updates.apiKey);
        }
        return getConfig();
    }

    async function streamChat(message, context, callbacks) {
        const history = (context && context.history) || [];

        // Support pre-built message arrays (used by plan/code agent modes)
        let messages;
        if (context && context._messages) {
            messages = context._messages;
        } else {
            const userContent = (context && context.additionalContext)
                ? `${message}\n\n---\nContext:\n${context.additionalContext}`
                : message;
            messages = [
                ...history.map(m => ({ role: m.role === "assistant" ? "assistant" : "user", content: m.content })),
                { role: "user", content: userContent }
            ];
        }

        const requestConfig = provider.resolve();
        const contextData   = {
            projectTree:     context && context.projectTree,
            _systemOverride: context && context._systemOverride
        };
        let fullContent = "";
        const onChunk = (chunk) => {
            fullContent += chunk || "";
            if (callbacks && callbacks.onToken) callbacks.onToken(chunk, fullContent);
        };
        await _streamChatInternal({ ...requestConfig, messages, contextData }, onChunk);
        if (callbacks && callbacks.onToken) callbacks.onToken(null, fullContent);
        return fullContent;
    }

    module.exports = {
        PROVIDERS,
        getActiveRequestConfig,
        getProviders,
        getModels,
        getConfig,
        updateConfig,
        streamChat,
        fetchDynamicModels,
        buildSystemPrompt: (lang) => `You are an expert engineer. Respond with ${lang || "code"} only.`,
        normalizeCodeOutput: (text) => text.trim().replace(/^```[\w]*\n?/, "").replace(/\n?```$/, "")
    };
});
