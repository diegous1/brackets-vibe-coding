/*
 * LLM Client - Main interface for AI providers
 */
define(function (require, exports, module) {
    "use strict";

    const PreferencesManager = brackets.getModule("preferences/PreferencesManager");
    const prefs = PreferencesManager.getExtensionPrefs("vibe-coding");

    prefs.definePreference("provider", "string", "openai");
    prefs.definePreference("apiKey", "string", "");
    prefs.definePreference("model", "string", "gpt-4o-mini");
    prefs.definePreference("temperature", "number", 0.7);
    prefs.definePreference("maxTokens", "number", 2000);
    prefs.definePreference("requestTimeoutMs", "number", 30000);

    const BASE_SYSTEM_PROMPT = "You are an AI coding assistant integrated into Phoenix Code editor. Help users with code questions, completions, and refactoring. Be concise and practical.";

    const PROVIDERS = {
        openai: {
            name: "OpenAI",
            baseURL: "https://api.openai.com/v1",
            models: ["gpt-4o", "gpt-4o-mini", "gpt-4-turbo", "gpt-3.5-turbo"]
        },
        anthropic: {
            name: "Anthropic",
            baseURL: "https://api.anthropic.com/v1",
            models: ["claude-3-5-sonnet-20241022", "claude-3-5-haiku-20241022", "claude-3-opus-20240229"]
        },
        groq: {
            name: "Groq",
            baseURL: "https://api.groq.com/openai/v1",
            models: ["llama-3.3-70b-versatile", "llama-3.1-70b-versatile", "mixtral-8x7b-32768"]
        }
    };

    function getActiveRequestConfig(options = {}) {
        const provider = prefs.get("provider");
        const apiKey = prefs.get("apiKey");
        const model = options.model || prefs.get("model");
        const temperature = options.temperature !== undefined ? options.temperature : prefs.get("temperature");
        const maxTokens = options.maxTokens !== undefined ? options.maxTokens : prefs.get("maxTokens");
        const timeoutMs = options.timeoutMs !== undefined ? options.timeoutMs : prefs.get("requestTimeoutMs");
        const config = PROVIDERS[provider];
        if (!apiKey) throw new Error("API key not configured.");
        if (!config) throw new Error(`Unknown provider: ${provider}`);
        return { provider, apiKey, model, temperature, maxTokens, timeoutMs, config };
    }

    function getEndpoint(provider, config) {
        return provider === "anthropic" ? `${config.baseURL}/messages` : `${config.baseURL}/chat/completions`;
    }

    async function extractErrorMessage(response, defaultMessage) {
        try {
            const raw = await response.text();
            if (!raw) return defaultMessage;
            const parsed = JSON.parse(raw);
            return parsed.error?.message || parsed.message || defaultMessage;
        } catch (e) { return defaultMessage; }
    }

    function buildRequest(provider, params) {
        const base = { model: params.model, temperature: params.temperature, max_tokens: params.max_tokens };
        if (params.stream) base.stream = true;
        if (provider === "anthropic") {
            return { ...base, system: params.system || "", messages: params.messages.filter(m => m.role !== "system") };
        }
        return { ...base, messages: params.system ? [{ role: "system", content: params.system }, ...params.messages] : params.messages };
    }

    function buildHeaders(provider, apiKey) {
        const base = { "Content-Type": "application/json" };
        if (provider === "anthropic") {
            return { ...base, "x-api-key": apiKey, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" };
        }
        return { ...base, "Authorization": `Bearer ${apiKey}` };
    }

    function _buildDynamicSystemPrompt(projectTree) {
        return projectTree ? `${BASE_SYSTEM_PROMPT}

You are working on a project with the following structure:
${projectTree}` : BASE_SYSTEM_PROMPT;
    }

    async function streamChat(options, onChunk) {
        const { provider, apiKey, model, temperature, maxTokens, timeoutMs, messages, contextData } = options;
        const config = PROVIDERS[provider];
        const systemPrompt = _buildDynamicSystemPrompt(contextData?.projectTree);
        const endpoint = getEndpoint(provider, config);
        
        const body = buildRequest(provider, {
            messages, model, temperature, max_tokens: maxTokens, stream: true, system: systemPrompt
        });

        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), timeoutMs || 30000);

        try {
            const response = await fetch(endpoint, {
                method: "POST", headers: buildHeaders(provider, apiKey), body: JSON.stringify(body), signal: controller.signal
            });
            if (!response.ok) throw new Error(await extractErrorMessage(response, "API Error"));

            const reader = response.body.getReader();
            const decoder = new TextDecoder();
            while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                const chunk = decoder.decode(value, { stream: true });
                const lines = chunk.split("
");
                for (const line of lines) {
                    if (!line.startsWith("data: ")) continue;
                    const data = line.slice(6).trim();
                    if (data === "[DONE]") continue;
                    try {
                        const parsed = JSON.parse(data);
                        if (provider === "anthropic") {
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

    module.exports = {
        PROVIDERS, getActiveRequestConfig, streamChat,
        buildSystemPrompt: (lang) => `You are an expert engineer. Respond with ${lang || "code"} only.`,
        normalizeCodeOutput: (text) => text.trim().replace(/^```[\w]*
?/, "").replace(/
?```$/, "")
    };
});
