/*
 * LLM Client - Main interface for AI providers
 * Supports OpenAI, Anthropic, Groq, and others
 */

define(function (require, exports, module) {
    "use strict";

    const PreferencesManager = brackets.getModule("preferences/PreferencesManager");
    const prefs = PreferencesManager.getExtensionPrefs("vibe-coding");

    // Provider modules (to be created)
    // const OpenAIProvider = require("llm/openai");
    // const AnthropicProvider = require("llm/anthropic");
    // const GroqProvider = require("llm/groq");

    // Default preferences
    prefs.definePreference("provider", "string", "openai");
    prefs.definePreference("apiKey", "string", "");
    prefs.definePreference("model", "string", "gpt-4o-mini");
    prefs.definePreference("temperature", "number", 0.7);
    prefs.definePreference("maxTokens", "number", 2000);

    const SYSTEM_PROMPT = "You are an AI coding assistant integrated into Phoenix Code editor. Help users with code questions, completions, and refactoring. Be concise and practical.";

    /**
     * Available providers configuration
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

    function getActiveRequestConfig(options = {}) {
        const provider = prefs.get("provider");
        const apiKey = prefs.get("apiKey");
        const model = options.model || prefs.get("model");
        const temperature = options.temperature !== undefined ? options.temperature : prefs.get("temperature");
        const maxTokens = options.maxTokens !== undefined ? options.maxTokens : prefs.get("maxTokens");
        const config = PROVIDERS[provider];

        if (!apiKey) {
            throw new Error("API key not configured. Please set it in extension settings.");
        }

        if (!config) {
            throw new Error(`Unknown provider: ${provider}`);
        }

        return { provider, apiKey, model, temperature, maxTokens, config };
    }

    function getEndpoint(provider, config) {
        if (provider === "anthropic") {
            return `${config.baseURL}/messages`;
        }
        return `${config.baseURL}/chat/completions`;
    }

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
     * Make API call to LLM provider
     */
    async function callAPI(messages, options = {}) {
        const requestConfig = getActiveRequestConfig(options);
        const { provider, apiKey, model, temperature, maxTokens, config } = requestConfig;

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
                body: JSON.stringify(requestBody)
            });

            if (!response.ok) {
                const errorMessage = await extractErrorMessage(response, `API error: ${response.status}`);
                throw new Error(errorMessage);
            }

            const data = await response.json();
            return parseResponse(provider, data);

        } catch (error) {
            console.error("LLM API Error:", error);
            throw error;
        }
    }

    /**
     * Build request body for specific provider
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
            // Anthropic uses system message separately
            const systemMessage = params.messages.find(m => m.role === "system");
            const userMessages = params.messages.filter(m => m.role !== "system");
            
            return {
                ...base,
                system: systemMessage?.content || "",
                messages: userMessages
            };
        }

        // OpenAI and Groq use standard format
        return {
            ...base,
            messages: params.messages
        };
    }

    /**
     * Build headers for specific provider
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
                "anthropic-dangerous-direct-browser-access": "true"
            };
        }

        // OpenAI and Groq use Bearer auth
        return {
            ...base,
            "Authorization": `Bearer ${apiKey}`
        };
    }

    /**
     * Parse response from specific provider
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
     * Build messages list including system prompt and short history
     */
    function buildChatMessages(userMessage, context = {}) {
        const messages = [{ role: "system", content: SYSTEM_PROMPT }];
        if (Array.isArray(context.history) && context.history.length) {
            context.history.slice(-10).forEach((message) => {
                if (!message || !message.content) {
                    return;
                }

                if (message.role === "user" || message.role === "assistant") {
                    messages.push({
                        role: message.role,
                        content: String(message.content)
                    });
                }
            });
        }

        messages.push({
            role: "user",
            content: buildUserMessage(userMessage, context)
        });

        return messages;
    }

    function parseStreamToken(provider, payload) {
        if (!payload) {
            return "";
        }

        if (payload.error) {
            const errorMessage = payload.error.message || payload.message || "Streaming error from provider";
            throw new Error(errorMessage);
        }

        if (provider === "anthropic") {
            if (payload.type === "content_block_delta" && payload.delta && typeof payload.delta.text === "string") {
                return payload.delta.text;
            }
            return "";
        }

        if (payload.choices && payload.choices[0] && payload.choices[0].delta) {
            return payload.choices[0].delta.content || "";
        }

        return "";
    }

    function processSSELines(provider, chunk, onToken, state) {
        const lines = chunk.split(/\r?\n/);
        const remainder = lines.pop() || "";

        lines.forEach((rawLine) => {
            const line = rawLine.trim();
            if (!line || !line.startsWith("data:")) {
                return;
            }

            const data = line.slice(5).trim();
            if (!data || data === "[DONE]") {
                return;
            }

            let payload;
            try {
                payload = JSON.parse(data);
            } catch (error) {
                // Ignore malformed chunks and continue stream parsing
                console.warn("Skipping malformed SSE chunk:", error);
                return;
            }

            const token = parseStreamToken(provider, payload);
            if (token) {
                state.accumulated += token;
                if (onToken) {
                    onToken(token, state.accumulated);
                }
            }
        });

        return remainder;
    }

    /**
     * Build final user prompt with editor context
     */
    function buildUserMessage(userMessage, context = {}) {
        const sections = [];

        if (context.fileName) {
            sections.push(`Active file: ${context.fileName}`);
        }

        if (context.selectedText) {
            sections.push(`Selection:\n\`\`\`${context.language || ""}\n${context.selectedText}\n\`\`\``);
        }

        if (context.additionalContext) {
            sections.push(`Additional project context:\n${context.additionalContext}`);
        }

        if (!sections.length) {
            return userMessage;
        }

        return `${userMessage}\n\n${sections.join("\n\n")}`;
    }

    /**
     * Remove markdown fences when model returns code blocks
     */
    function normalizeCodeOutput(content) {
        const text = String(content || "").trim();
        if (!text) {
            return "";
        }

        const fullFence = text.match(/^```[a-zA-Z0-9_+-]*\n([\s\S]*?)\n```$/);
        if (fullFence) {
            return fullFence[1].trimEnd();
        }

        const firstFence = text.match(/```[a-zA-Z0-9_+-]*\n([\s\S]*?)```/);
        if (firstFence) {
            return firstFence[1].trim();
        }

        return text;
    }

    /**
     * Split document around cursor for focused completion prompts
     */
    function splitAtCursor(fullText, cursorPos) {
        const safeText = String(fullText || "");
        const lines = safeText.split("\n");
        const safeLine = Math.max(0, Math.min(cursorPos.line || 0, lines.length - 1));
        const safeCh = Math.max(0, Math.min(cursorPos.ch || 0, lines[safeLine].length));

        const beforeLines = lines.slice(0, safeLine);
        beforeLines.push(lines[safeLine].slice(0, safeCh));

        const afterLines = [lines[safeLine].slice(safeCh)];
        afterLines.push(...lines.slice(safeLine + 1));

        return {
            beforeCursor: beforeLines.join("\n"),
            afterCursor: afterLines.join("\n")
        };
    }

    /**
     * Chat completion - general purpose
     */
    async function chat(userMessage, context = {}) {
        const messages = buildChatMessages(userMessage, context);

        const response = await callAPI(messages);
        return response.content;
    }

    /**
     * Chat completion with streaming tokens
     */
    async function streamChat(userMessage, context = {}, handlers = {}) {
        const messages = buildChatMessages(userMessage, context);
        const onToken = handlers.onToken;

        if (typeof TextDecoder === "undefined") {
            const fallback = await chat(userMessage, context);
            if (onToken) {
                onToken(fallback, fallback);
            }
            return fallback;
        }

        const requestConfig = getActiveRequestConfig(handlers.options || {});
        const { provider, apiKey, model, temperature, maxTokens, config } = requestConfig;

        try {
            const requestBody = buildRequest(provider, {
                messages,
                model,
                temperature,
                max_tokens: maxTokens,
                stream: true
            });

            const response = await fetch(getEndpoint(provider, config), {
                method: "POST",
                headers: buildHeaders(provider, apiKey),
                body: JSON.stringify(requestBody)
            });

            if (!response.ok) {
                const errorMessage = await extractErrorMessage(response, `API error: ${response.status}`);
                throw new Error(errorMessage);
            }

            if (!response.body || !response.body.getReader) {
                const fallback = await chat(userMessage, context);
                if (onToken) {
                    onToken(fallback, fallback);
                }
                return fallback;
            }

            const reader = response.body.getReader();
            const decoder = new TextDecoder("utf-8");
            const state = { accumulated: "" };
            let buffer = "";

            while (true) {
                const { done, value } = await reader.read();
                if (done) {
                    break;
                }

                buffer += decoder.decode(value, { stream: true });
                buffer = processSSELines(provider, buffer, onToken, state);
            }

            buffer += decoder.decode();
            if (buffer) {
                processSSELines(provider, `${buffer}\n`, onToken, state);
            }

            return state.accumulated;
        } catch (error) {
            console.error("LLM streaming API Error:", error);
            throw error;
        }
    }

    /**
     * Build completion prompt
     */
    function buildCompletePrompt(context) {
        const { beforeCursor, afterCursor } = splitAtCursor(context.fullText, context.cursorPos || { line: 0, ch: 0 });

        return [
            "Complete the code at the cursor position.",
            "Return only the code to insert at the cursor. No markdown and no explanations.",
            "",
            `<language>${context.language || "text"}</language>`,
            "<before_cursor>",
            beforeCursor,
            "</before_cursor>",
            "<after_cursor>",
            afterCursor,
            "</after_cursor>"
        ].join("\n");
    }

    /**
     * Build refactor prompt
     */
    function buildRefactorPrompt(context) {
        return [
            "Refactor the selected code to be cleaner and easier to maintain.",
            "Keep behavior equivalent unless asked otherwise.",
            "Return only the refactored code, without markdown fences or explanations.",
            "",
            `\`\`\`${context.language || "text"}`,
            context.selectedText || "",
            "```"
        ].join("\n");
    }

    /**
     * Code completion
     */
    async function complete(context) {
        const prompt = buildCompletePrompt(context);
        
        const response = await chat(prompt, context);
        return normalizeCodeOutput(response);
    }

    /**
     * Code refactoring
     */
    async function refactor(context) {
        const prompt = buildRefactorPrompt(context);
        
        const response = await chat(prompt, context);
        return normalizeCodeOutput(response);
    }

    /**
     * Streaming code completion
     */
    async function streamComplete(context, handlers = {}) {
        const prompt = buildCompletePrompt(context);
        const response = await streamChat(prompt, context, handlers);
        return normalizeCodeOutput(response);
    }

    /**
     * Streaming code refactoring
     */
    async function streamRefactor(context, handlers = {}) {
        const prompt = buildRefactorPrompt(context);
        const response = await streamChat(prompt, context, handlers);
        return normalizeCodeOutput(response);
    }

    /**
     * Get available providers
     */
    function getProviders() {
        return PROVIDERS;
    }

    /**
     * Get models for a provider
     */
    function getModels(provider) {
        const selectedProvider = provider || prefs.get("provider");
        return PROVIDERS[selectedProvider] ? [...PROVIDERS[selectedProvider].models] : [];
    }

    function clampNumber(value, fallback, min, max) {
        const parsed = Number(value);
        if (!Number.isFinite(parsed)) {
            return fallback;
        }
        return Math.max(min, Math.min(max, parsed));
    }

    /**
     * Update preferences with validation
     */
    function updateConfig(partialConfig = {}) {
        const currentProvider = prefs.get("provider");
        const provider = partialConfig.provider && PROVIDERS[partialConfig.provider]
            ? partialConfig.provider
            : currentProvider;

        const availableModels = getModels(provider);
        const requestedModel = partialConfig.model !== undefined ? String(partialConfig.model) : prefs.get("model");
        const model = availableModels.includes(requestedModel)
            ? requestedModel
            : (availableModels[0] || requestedModel);

        const temperature = clampNumber(
            partialConfig.temperature !== undefined ? partialConfig.temperature : prefs.get("temperature"),
            prefs.get("temperature"),
            0,
            2
        );
        const maxTokens = Math.round(clampNumber(
            partialConfig.maxTokens !== undefined ? partialConfig.maxTokens : prefs.get("maxTokens"),
            prefs.get("maxTokens"),
            1,
            16000
        ));

        prefs.set("provider", provider);
        prefs.set("model", model);
        prefs.set("temperature", temperature);
        prefs.set("maxTokens", maxTokens);

        if (partialConfig.apiKey !== undefined) {
            prefs.set("apiKey", String(partialConfig.apiKey || "").trim());
        }

        prefs.save();
        return getConfig();
    }

    /**
     * Get current configuration
     */
    function getConfig() {
        return {
            provider: prefs.get("provider"),
            model: prefs.get("model"),
            temperature: prefs.get("temperature"),
            maxTokens: prefs.get("maxTokens"),
            hasApiKey: !!prefs.get("apiKey")
        };
    }

    // Public API
    exports.chat = chat;
    exports.complete = complete;
    exports.refactor = refactor;
    exports.streamChat = streamChat;
    exports.streamComplete = streamComplete;
    exports.streamRefactor = streamRefactor;
    exports.callAPI = callAPI;
    exports.getProviders = getProviders;
    exports.getModels = getModels;
    exports.getConfig = getConfig;
    exports.updateConfig = updateConfig;
    exports.PROVIDERS = PROVIDERS;
});
