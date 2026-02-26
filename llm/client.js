/*
 * LLM Client - Main interface for AI providers
 * Supports OpenAI, Anthropic, Groq, and others
 *
 * To add a new provider:
 * 1. Create llm/<name>.js implementing { buildRequest, buildHeaders, parseResponse, parseStreamToken }
 * 2. Add an entry to the PROVIDERS constant below
 * 3. Implement provider-specific logic inside buildRequest/buildHeaders/parseResponse/parseStreamToken
 */
define(function (require, exports, module) {
    "use strict";

    const PreferencesManager = brackets.getModule("preferences/PreferencesManager");
    const prefs = PreferencesManager.getExtensionPrefs("vibe-coding");

    // Default preferences
    prefs.definePreference("provider", "string", "openai");
    prefs.definePreference("apiKey", "string", "");
    prefs.definePreference("model", "string", "gpt-4o-mini");
    prefs.definePreference("temperature", "number", 0.7);
    prefs.definePreference("maxTokens", "number", 2000);
    /** Default network timeout in milliseconds (30 s). Configurable via preferences. */
    prefs.definePreference("requestTimeoutMs", "number", 30000);

    const SYSTEM_PROMPT = "You are an AI coding assistant integrated into Phoenix Code editor. Help users with code questions, completions, and refactoring. Be concise and practical.";

    /**
     * Available providers configuration.
     * Each entry must have: name {string}, baseURL {string}, models {string[]}
     * @type {Object.<string, {name: string, baseURL: string, models: string[]}>}
     */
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

    /**
     * Resolve active request config from preferences
     * @param {object} [options={}]
     * @returns {{provider: string, apiKey: string, model: string, temperature: number, maxTokens: number, timeoutMs: number, config: object}}
     */
    function getActiveRequestConfig(options = {}) {
        const provider = prefs.get("provider");
        const apiKey = prefs.get("apiKey");
        const model = options.model || prefs.get("model");
        const temperature = options.temperature !== undefined ? options.temperature : prefs.get("temperature");
        const maxTokens = options.maxTokens !== undefined ? options.maxTokens : prefs.get("maxTokens");
        const timeoutMs = options.timeoutMs !== undefined ? options.timeoutMs : prefs.get("requestTimeoutMs");
        const config = PROVIDERS[provider];
        if (!apiKey) {
            throw new Error("API key not configured. Please set it in extension settings.");
        }
        if (!config) {
            throw new Error(`Unknown provider: ${provider}`);
        }
        return { provider, apiKey, model, temperature, maxTokens, timeoutMs, config };
    }

    /**
     * Return the REST endpoint for the given provider
     * @param {string} provider
     * @param {{baseURL: string}} config
     * @returns {string}
     */
    function getEndpoint(provider, config) {
        if (provider === "anthropic") {
            return `${config.baseURL}/messages`;
        }
        return `${config.baseURL}/chat/completions`;
    }

    /**
     * Extract a human-readable error message from a non-OK fetch response
     * @param {Response} response
     * @param {string} defaultMessage
     * @returns {Promise<string>}
     */
    async function extractErrorMessage(response, defaultMessage) {
        let message = defaultMessage;
        const raw = await response.text();
        if (!raw) {
            return message;
        }
        try {
            const parsed = JSON.parse(raw);
            return parsed.error?.message || parsed.message || message;
        } catch (e) {
            return `${message} - ${raw}`;
        }
    }

    /**
     * Make a non-streaming API call to the configured LLM provider.
     * Respects the requestTimeoutMs preference via AbortController.
     * @param {Array<{role: string, content: string}>} messages
     * @param {object} [options={}]
     * @returns {Promise<{content: string, model: string, usage: object}>}
     */
    async function callAPI(messages, options = {}) {
        const requestConfig = getActiveRequestConfig(options);
        const { provider, apiKey, model, temperature, maxTokens, timeoutMs, config } = requestConfig;
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
        try {
            const requestBody = buildRequest(provider, {
                messages,
                model,
                temperature,
                max_tokens: maxTokens
            });
            const response = await fetch(getEndpoint(provider, config), {
                method: "POST",
                headers: buildHeaders(provider, apiKey),
                body: JSON.stringify(requestBody),
                signal: controller.signal
            });
            if (!response.ok) {
                const errorMessage = await extractErrorMessage(response, `API error: ${response.status}`);
                throw new Error(errorMessage);
            }
            const data = await response.json();
            return parseResponse(provider, data);
        } catch (error) {
            if (error.name === "AbortError") {
                throw new Error(`Request timed out after ${timeoutMs}ms`);
            }
            console.error("LLM API Error:", error);
            throw error;
        } finally {
            clearTimeout(timeoutId);
        }
    }

    /**
     * Build request body for a specific provider
     * @param {string} provider
     * @param {{messages: Array, model: string, temperature: number, max_tokens: number, stream?: boolean}} params
     * @returns {object}
     */
    function buildRequest(provider, params) {
        const base = {
            model: params.model,
            temperature: params.temperature,
            max_tokens: params.max_tokens
        };
        if (params.stream) {
            base.stream = true;
        }
        if (provider === "anthropic") {
            // Anthropic uses system message separately from the messages array
            const systemMessage = params.messages.find(m => m.role === "system");
            const userMessages = params.messages.filter(m => m.role !== "system");
            return {
                ...base,
                system: systemMessage?.content || "",
                messages: userMessages
            };
        }
        // OpenAI and Groq use standard messages format
        return {
            ...base,
            messages: params.messages
        };
    }

    /**
     * Build HTTP headers for a specific provider.
     *
     * NOTE: The "anthropic-dangerous-direct-browser-access" header is required
     * because this extension calls the Anthropic API directly from the browser
     * (no server-side proxy). Anthropic enforces CORS restrictions by default;
     * this header opts-in to direct browser access. It does not grant any
     * additional permissions — the API key still controls authorisation.
     *
     * @param {string} provider
     * @param {string} apiKey
     * @returns {object}
     */
    function buildHeaders(provider, apiKey) {
        const base = {
            "Content-Type": "application/json"
        };
        if (provider === "anthropic") {
            return {
                ...base,
                "x-api-key": apiKey,
                "anthropic-version": "2023-06-01",
                // Required for direct browser-to-Anthropic requests (no proxy).
                // See: https://docs.anthropic.com/en/api/getting-started#accessing-the-api-from-a-browser
                "anthropic-dangerous-direct-browser-access": "true"
            };
        }
        // OpenAI and Groq use Bearer token auth
        return {
            ...base,
            "Authorization": `Bearer ${apiKey}`
        };
    }

    /**
     * Parse a complete (non-streaming) response payload from the provider
     * @param {string} provider
     * @param {object} data
     * @returns {{content: string, model: string, usage: object}}
     */
    function parseResponse(provider, data) {
        if (provider === "anthropic") {
            const anthropicText = data && data.content && data.content[0] ? data.content[0].text : "";
            if (!anthropicText) {
                throw new Error("Empty response from Anthropic");
            }
            return {
                content: anthropicText,
                model: data.model,
                usage: data.usage
            };
        }
        const openAIText = data && data.choices && data.choices[0] && data.choices[0].message
            ? data.choices[0].message.content
            : "";
        if (!openAIText) {
            throw new Error("Empty response from provider");
        }
        // OpenAI and Groq format
        return {
            content: openAIText,
            model: data.model,
            usage: data.usage
        };
    }

/**
 * Convert an array of chat messages to provider-specific format.
 * @param {string} provider
 * @param {Array<{role: string, content: string}>} messages
 * @param {string} [systemPrompt]
 * @returns {object} Partial request body with provider-specific message structure
 */
function buildChatMessages(provider, messages, systemPrompt) {
    if (provider === "anthropic") {
        // Anthropic separates system prompt from messages
        const result = { messages };
        if (systemPrompt) {
            result.system = systemPrompt;
        }
        return result;
    }
    // OpenAI / Groq: system message prepended to messages array
    const allMessages = systemPrompt
        ? [{ role: "system", content: systemPrompt }, ...messages]
        : messages;
    return { messages: allMessages };
}

/**
 * Stream a chat completion from the provider, yielding text chunks.
 *
 * Uses AbortController so the request is automatically cancelled after
 * `timeoutMs` milliseconds, preventing the extension from hanging
 * indefinitely when the provider is slow or unreachable.
 *
 * @param {object} options
 * @param {string} options.provider
 * @param {string} options.apiKey
 * @param {string} options.model
 * @param {number} [options.temperature]
 * @param {number} [options.maxTokens]
 * @param {number} [options.timeoutMs]
 * @param {Array<{role: string, content: string}>} options.messages
 * @param {string} [options.systemPrompt]
 * @param {function(string): void} onChunk  Called for each text chunk received
 * @returns {Promise<{model: string, usage: object}>}
 */
async function streamChat(options, onChunk) {
    const { provider, apiKey, model, temperature, maxTokens, timeoutMs, messages, systemPrompt } = options;
    const config = PROVIDERS[provider];
    if (!apiKey) {
        throw new Error("API key not configured. Please set it in extension settings.");
    }
    if (!config) {
        throw new Error(`Unknown provider: ${provider}`);
    }

    const endpoint = getEndpoint(provider, config);
    const headers = buildHeaders(provider, apiKey);
    const messagePart = buildChatMessages(provider, messages, systemPrompt);

    const baseBody = {
        model,
        temperature,
        stream: true,
        ...messagePart
    };
    if (maxTokens !== undefined) {
        if (provider === "anthropic") {
            baseBody.max_tokens = maxTokens;
        } else {
            baseBody.max_tokens = maxTokens;
        }
    }

    // AbortController lets us enforce a hard timeout on the streaming request
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs || 30000);

    let response;
    try {
        response = await fetch(endpoint, {
            method: "POST",
            headers,
            body: JSON.stringify(baseBody),
            signal: controller.signal
        });
    } catch (err) {
        clearTimeout(timeoutId);
        if (err.name === "AbortError") {
            throw new Error(`Request timed out after ${timeoutMs || 30000}ms`);
        }
        throw err;
    }

    if (!response.ok) {
        clearTimeout(timeoutId);
        const errMsg = await extractErrorMessage(response, `HTTP ${response.status}`);
        throw new Error(errMsg);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let finalModel = model;
    let finalUsage = null;

    try {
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
                    if (provider === "anthropic") {
                        if (parsed.type === "content_block_delta" && parsed.delta?.text) {
                            onChunk(parsed.delta.text);
                        }
                        if (parsed.type === "message_delta" && parsed.usage) {
                            finalUsage = parsed.usage;
                        }
                        if (parsed.type === "message_start" && parsed.message) {
                            finalModel = parsed.message.model || finalModel;
                        }
                    } else {
                        const delta = parsed.choices?.[0]?.delta?.content;
                        if (delta) onChunk(delta);
                        if (parsed.model) finalModel = parsed.model;
                        if (parsed.usage) finalUsage = parsed.usage;
                    }
                } catch (_) {
                    // Ignore malformed SSE lines
                }
            }
        }
    } finally {
        clearTimeout(timeoutId);
        reader.releaseLock();
    }

    return { model: finalModel, usage: finalUsage };
}

/**
 * Build the system prompt for code-generation requests.
 * @param {string} language  Programming language hint (e.g. "javascript").
 * @returns {string}
 */
function buildSystemPrompt(language) {
    return [
        "You are an expert software engineer.",
        language ? `Respond with ${language} code only.` : "Respond with code only.",
        "Do not include markdown fences, explanations, or commentary.",
        "Output only the raw source code."
    ].join(" ");
}

/**
 * Build a user prompt asking the model to complete code at a cursor position.
 * @param {string} prefix  Source code before the cursor.
 * @param {string} suffix  Source code after the cursor.
 * @param {string} [language]
 * @returns {string}
 */
function buildCompletionPrompt(prefix, suffix, language) {
    const langHint = language ? ` (${language})` : "";
    return (
        `Complete the following code${langHint}. ` +
        "Output only the code that should replace the <FILL> marker, without any markdown or explanation.\n\n" +
        `${prefix}<FILL>${suffix}`
    );
}

/**
 * Remove surrounding markdown code fences from a model response, if present.
 * @param {string} text
 * @returns {string}
 */
function normalizeCodeOutput(text) {
    if (typeof text !== "string") return "";
    // Strip leading/trailing whitespace
    let result = text.trim();
    // Remove opening fence (e.g. ```javascript or ```)
    result = result.replace(/^```[\w]*\n?/, "");
    // Remove closing fence
    result = result.replace(/\n?```$/, "");
    return result;
}

module.exports = {
    PROVIDERS,
    getActiveRequestConfig,
    getEndpoint,
    extractErrorMessage,
    callAPI,
    buildRequest,
    buildHeaders,
    parseResponse,
    buildChatMessages,
    streamChat,
    buildSystemPrompt,
    buildCompletionPrompt,
    normalizeCodeOutput
};
