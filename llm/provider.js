/**
 * LLM Provider Registry
 * Single source of truth for provider definitions, capability flags,
 * and preference-reading. Used by llm/client.js and the Settings UI.
 *
 * Adding a new provider:
 *   1. Add an entry to PROVIDERS below.
 *   2. If its API format differs from OpenAI, add a case in the adapter
 *      helpers inside llm/client.js (buildRequest / buildHeaders /
 *      parseResponse / parseStreamToken).
 */
define(function (require, exports, module) {
    "use strict";

    const PreferencesManager = brackets.getModule("preferences/PreferencesManager");
    const prefs = PreferencesManager.getExtensionPrefs("vibe-coding");

    // ─── Provider catalogue ───────────────────────────────────────────────────

    /**
     * @typedef {Object} ProviderConfig
     * @property {string}   name        - Human-readable label
     * @property {string}   baseURL     - REST base URL (no trailing slash)
     * @property {string[]} models      - Suggested model ids for the UI
     * @property {boolean}  [streaming] - Whether the provider supports SSE streaming
     * @property {string}   [format]    - Request format: "openai" | "anthropic" (default: "openai")
     * @property {string}   [docsURL]   - Link to API key / docs page
     */

    /** @type {Object.<string, ProviderConfig>} */
    const PROVIDERS = {
        openai: {
            name:      "OpenAI",
            baseURL:   "https://api.openai.com/v1",
            models:    ["gpt-4o", "gpt-4o-mini", "gpt-4-turbo", "gpt-3.5-turbo"],
            streaming: true,
            format:    "openai",
            docsURL:   "https://platform.openai.com/api-keys"
        },
        anthropic: {
            name:      "Anthropic",
            baseURL:   "https://api.anthropic.com/v1",
            models:    ["claude-3-5-sonnet-20241022", "claude-3-5-haiku-20241022", "claude-3-opus-20240229"],
            streaming: true,
            format:    "anthropic",
            docsURL:   "https://console.anthropic.com/settings/keys"
        },
        groq: {
            name:      "Groq",
            baseURL:   "https://api.groq.com/openai/v1",
            models:    ["llama-3.3-70b-versatile", "llama-3.1-70b-versatile", "mixtral-8x7b-32768"],
            streaming: true,
            format:    "openai",
            docsURL:   "https://console.groq.com/keys"
        },
        openrouter: {
            name:      "OpenRouter",
            baseURL:   "https://openrouter.ai/api/v1",
            models:    ["openai/gpt-4o", "anthropic/claude-3-5-sonnet", "meta-llama/llama-3-70b-instruct", "google/gemini-flash-1.5"],
            streaming: true,
            format:    "openai",
            docsURL:   "https://openrouter.ai/keys"
        },
        ollama: {
            name:           "Ollama (Local)",
            baseURL:        "http://localhost:11434/v1",
            models:         ["llama3", "codellama", "mistral", "deepseek-coder"],
            streaming:      true,
            format:         "openai",
            requiresApiKey: false,
            docsURL:        "https://ollama.com"
        }
    };

    // ─── Preference schema ────────────────────────────────────────────────────

    // Define defaults (idempotent — safe to call multiple times)
    prefs.definePreference("provider",          "string",  "openai");
    prefs.definePreference("apiKey",             "string",  "");
    prefs.definePreference("model",              "string",  "gpt-4o-mini");
    prefs.definePreference("temperature",        "number",  0.7);
    prefs.definePreference("maxTokens",          "number",  2000);
    prefs.definePreference("requestTimeoutMs",   "number",  30000);
    prefs.definePreference("customBaseURL",      "string",  "");

    // ─── Public API ─────────────────────────────────────────────────────────────

    /**
     * Get the full provider catalogue.
     * @returns {Object.<string, ProviderConfig>}
     */
    function getAll() {
        return PROVIDERS;
    }

    /**
     * Get a single provider config by id.
     * @param {string} providerId
     * @returns {ProviderConfig|null}
     */
    function get(providerId) {
        return PROVIDERS[providerId] || null;
    }

    /**
     * Get the provider id currently saved in preferences.
     * @returns {string}
     */
    function getActive() {
        return prefs.get("provider");
    }

    /**
     * Get the config for the provider currently saved in preferences.
     * @returns {ProviderConfig|null}
     */
    function getActiveConfig() {
        return get(getActive());
    }

    /**
     * Resolve the effective base URL:
     *   - Uses customBaseURL preference when set (allows proxy / self-hosted endpoints)
     *   - Falls back to the provider catalogue default
     * @param {string} providerId
     * @returns {string}
     */
    function getBaseURL(providerId) {
        const custom = prefs.get("customBaseURL");
        if (custom && custom.trim()) return custom.trim();
        const config = get(providerId);
        return config ? config.baseURL : "";
    }

    /**
     * Return the list of model ids for a given provider.
     * @param {string} providerId
     * @returns {string[]}
     */
    function getModels(providerId) {
        const config = get(providerId);
        return config ? config.models : [];
    }

    /**
     * Check whether the API key preference is set (non-empty).
     * @returns {boolean}
     */
    function hasApiKey() {
        const key = prefs.get("apiKey");
        return typeof key === "string" && key.trim().length > 0;
    }

    /**
     * Build the active request configuration.
     * Used by llm/client.js to resolve provider, model, and key at call time.
     * Throws if api key is missing or provider is unknown.
     *
     * @param {object} [overrides={}]
     * @param {string}  [overrides.model]
     * @param {number}  [overrides.temperature]
     * @param {number}  [overrides.maxTokens]
     * @param {number}  [overrides.timeoutMs]
     * @returns {{
     *   provider: string,
     *   apiKey: string,
     *   model: string,
     *   temperature: number,
     *   maxTokens: number,
     *   timeoutMs: number,
     *   config: ProviderConfig
     * }}
     */
    function resolve(overrides) {
        overrides = overrides || {};

        const providerId  = getActive();
        const apiKey      = prefs.get("apiKey");
        const model       = overrides.model       !== undefined ? overrides.model       : prefs.get("model");
        const temperature = overrides.temperature !== undefined ? overrides.temperature : prefs.get("temperature");
        const maxTokens   = overrides.maxTokens   !== undefined ? overrides.maxTokens   : prefs.get("maxTokens");
        const timeoutMs   = overrides.timeoutMs   !== undefined ? overrides.timeoutMs   : prefs.get("requestTimeoutMs");
        const config      = get(providerId);

        if (config.requiresApiKey !== false && (!apiKey || !apiKey.trim())) {
            throw new Error("API key not configured. Please set it in extension settings.");
        }
        if (!config) {
            throw new Error(`Unknown provider: ${providerId}`);
        }

        // Apply custom base URL if configured
        const effectiveConfig = { ...config, baseURL: getBaseURL(providerId) };

        return { provider: providerId, apiKey, model, temperature, maxTokens, timeoutMs, config: effectiveConfig };
    }

    /**
     * Return list of provider ids.
     * @returns {string[]}
     */
    function listIds() {
        return Object.keys(PROVIDERS);
    }

    module.exports = {
        PROVIDERS,
        getAll,
        get,
        getActive,
        getActiveConfig,
        getBaseURL,
        getModels,
        hasApiKey,
        resolve,
        listIds
    };
});
