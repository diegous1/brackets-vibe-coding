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
     * @property {string}   name             - Human-readable label
     * @property {string}   baseURL          - REST base URL (no trailing slash)
     * @property {string[]} models           - Suggested model ids for the UI
     * @property {boolean}  [streaming]      - Whether the provider supports SSE streaming
     * @property {string}   [format]         - Request format: "openai" | "anthropic" (default: "openai")
     * @property {string}   [docsURL]        - Link to API key / docs page
     * @property {boolean}  [requiresApiKey] - Set to false for providers that don't need a key (e.g. Ollama)
     * @property {boolean}  [dynamicModels]  - If true, models list is fetched dynamically from the API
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
        },
        opencode: {
            name:          "OpenCode",
            baseURL:       "https://api.opencode.ai/v1",
            models:        [],
            streaming:     true,
            format:        "openai",
            dynamicModels: true,
            docsURL:       "https://opencode.ai"
        }
    };

    // ─── Preference schema ────────────────────────────────────────────────────

    // Define defaults (idempotent — safe to call multiple times)
    prefs.definePreference("provider",          "string",  "openai");
    prefs.definePreference("model",             "string",  "gpt-4o-mini");
    prefs.definePreference("temperature",       "number",  0.7);
    prefs.definePreference("maxTokens",         "number",  2000);
    prefs.definePreference("requestTimeoutMs",  "number",  30000);
    prefs.definePreference("customBaseURL",     "string",  "");
    // Multi-key map: { openai: "sk-...", anthropic: "sk-ant-...", ... }
    prefs.definePreference("providerKeys",      "object",  {});
    // Legacy single-key preference — kept for migration only
    prefs.definePreference("apiKey",            "string",  "");

    // ─── Migration ────────────────────────────────────────────────────────────

    /**
     * One-time migration: copy the old single `apiKey` pref into `providerKeys`
     * under the currently-active provider, then clear the legacy pref.
     * @private
     */
    function _migrateApiKey() {
        const legacyKey = prefs.get("apiKey");
        if (!legacyKey || !legacyKey.trim()) return;

        const activeProviderId = prefs.get("provider") || "openai";
        const keys = prefs.get("providerKeys") || {};

        if (!keys[activeProviderId]) {
            keys[activeProviderId] = legacyKey.trim();
            prefs.set("providerKeys", keys);
        }
        prefs.set("apiKey", "");
    }

    // Run migration on module load
    _migrateApiKey();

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
     * For providers with dynamicModels=true, returns the stored dynamic list
     * (populated by llm/client.js after fetching /models).
     * @param {string} providerId
     * @returns {string[]}
     */
    function getModels(providerId) {
        const config = get(providerId);
        if (!config) return [];
        if (config.dynamicModels) {
            const stored = prefs.get("dynamicModels_" + providerId);
            if (stored && stored.length) return stored;
        }
        return config.models || [];
    }

    /**
     * Persist a dynamically-fetched model list for a provider.
     * Called by llm/client.js after a successful GET /models.
     * @param {string}   providerId
     * @param {string[]} models
     */
    function setDynamicModels(providerId, models) {
        prefs.definePreference("dynamicModels_" + providerId, "array", []);
        prefs.set("dynamicModels_" + providerId, models);
    }

    /**
     * Get the API key for a specific provider (or the active one if omitted).
     * Reads from the multi-key map `providerKeys`.
     * @param {string} [providerId] - defaults to the active provider
     * @returns {string}
     */
    function getApiKey(providerId) {
        const pid  = providerId || getActive();
        const keys = prefs.get("providerKeys") || {};
        return (keys[pid] || "").trim();
    }

    /**
     * Save the API key for a specific provider into the multi-key map.
     * @param {string} providerId
     * @param {string} key
     */
    function updateKey(providerId, key) {
        const keys = prefs.get("providerKeys") || {};
        keys[providerId] = String(key || "").trim();
        prefs.set("providerKeys", keys);
    }

    /**
     * Check whether an API key is set for the given provider (or the active one).
     * @param {string} [providerId]
     * @returns {boolean}
     */
    function hasApiKey(providerId) {
        return getApiKey(providerId).length > 0;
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
        const config      = get(providerId);

        if (!config) {
            throw new Error(`Unknown provider: ${providerId}`);
        }

        const apiKey      = getApiKey(providerId);
        const model       = overrides.model       !== undefined ? overrides.model       : prefs.get("model");
        const temperature = overrides.temperature !== undefined ? overrides.temperature : prefs.get("temperature");
        const maxTokens   = overrides.maxTokens   !== undefined ? overrides.maxTokens   : prefs.get("maxTokens");
        const timeoutMs   = overrides.timeoutMs   !== undefined ? overrides.timeoutMs   : prefs.get("requestTimeoutMs");

        if (config.requiresApiKey !== false && !apiKey) {
            throw new Error("API key not configured. Please set it in extension settings.");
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
        setDynamicModels,
        getApiKey,
        updateKey,
        hasApiKey,
        resolve,
        listIds
    };
});
