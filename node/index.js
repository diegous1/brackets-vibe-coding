/**
 * node/index.js - Node.js bridge for LLM API calls
 *
 * Runs in the Node.js process (desktop builds of Phoenix Code).
 * Exposes functions via NodeConnector so the browser-side llm/client.js
 * can delegate HTTP requests here, avoiding CORS restrictions and keeping
 * API keys out of the browser context.
 *
 * In browser builds this file is never loaded; llm/client.js falls back
 * to its own fetch() implementation automatically.
 */

"use strict";

const https = require("https");
const http = require("http");
const { URL } = require("url");

// NodeConnector instance - set during init
let nodeConnector = null;

/**
 * Providers configuration (mirrors llm/client.js PROVIDERS)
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
 * Build HTTP headers for a provider
 * @param {string} provider
 * @param {string} apiKey
 * @returns {object}
 */
function buildHeaders(provider, apiKey) {
    const base = { "Content-Type": "application/json" };
    if (provider === "anthropic") {
        return {
            ...base,
            "x-api-key": apiKey,
            "anthropic-version": "2023-06-01"
            // No need for 'anthropic-dangerous-direct-browser-access' here
            // because we are in a Node.js process, not a browser.
        };
    }
    return { ...base, "Authorization": `Bearer ${apiKey}` };
}

/**
 * Get REST endpoint for provider
 * @param {string} provider
 * @param {object} config
 * @returns {string}
 */
function getEndpoint(provider, config) {
    if (provider === "anthropic") {
        return `${config.baseURL}/messages`;
    }
    return `${config.baseURL}/chat/completions`;
}

/**
 * Build request body for a provider
 * @param {string} provider
 * @param {object} params
 * @returns {object}
 */
function buildRequestBody(provider, params) {
    const base = {
        model: params.model,
        temperature: params.temperature,
        max_tokens: params.maxTokens
    };
    if (params.stream) base.stream = true;

    if (provider === "anthropic") {
        const systemMsg = params.messages.find(m => m.role === "system");
        const userMessages = params.messages.filter(m => m.role !== "system");
        return {
            ...base,
            system: systemMsg ? systemMsg.content : "",
            messages: userMessages
        };
    }
    return { ...base, messages: params.messages };
}

/**
 * Perform a non-streaming HTTP POST and return the parsed JSON body.
 * Uses Node's built-in http/https modules (no external dependencies).
 *
 * @param {string} endpoint
 * @param {object} headers
 * @param {object} body
 * @param {number} [timeoutMs=30000]
 * @returns {Promise<object>}
 */
function httpPost(endpoint, headers, body, timeoutMs) {
    return new Promise((resolve, reject) => {
        const url = new URL(endpoint);
        const lib = url.protocol === "https:" ? https : http;
        const bodyStr = JSON.stringify(body);

        const options = {
            hostname: url.hostname,
            port: url.port || (url.protocol === "https:" ? 443 : 80),
            path: url.pathname + url.search,
            method: "POST",
            headers: {
                ...headers,
                "Content-Length": Buffer.byteLength(bodyStr)
            }
        };

        const req = lib.request(options, (res) => {
            let data = "";
            res.on("data", chunk => { data += chunk; });
            res.on("end", () => {
                if (res.statusCode < 200 || res.statusCode >= 300) {
                    let errMsg = `HTTP ${res.statusCode}`;
                    try {
                        const parsed = JSON.parse(data);
                        errMsg = parsed.error?.message || parsed.message || errMsg;
                    } catch (_) { errMsg = `${errMsg} - ${data}`; }
                    return reject(new Error(errMsg));
                }
                try {
                    resolve(JSON.parse(data));
                } catch (e) {
                    reject(new Error(`Failed to parse response: ${e.message}`));
                }
            });
        });

        req.setTimeout(timeoutMs || 30000, () => {
            req.destroy();
            reject(new Error(`Request timed out after ${timeoutMs || 30000}ms`));
        });

        req.on("error", reject);
        req.write(bodyStr);
        req.end();
    });
}

/**
 * Perform a streaming HTTP POST, emitting chunks via NodeConnector events.
 * Each text delta is sent as a 'llm.streamChunk' event.
 * When done, sends 'llm.streamDone' with final model/usage.
 *
 * @param {string} requestId  - Unique ID so the browser side can correlate events
 * @param {string} endpoint
 * @param {object} headers
 * @param {object} body
 * @param {string} provider
 * @param {number} [timeoutMs=30000]
 * @returns {Promise<void>}
 */
function httpPostStream(requestId, endpoint, headers, body, provider, timeoutMs) {
    return new Promise((resolve, reject) => {
        const url = new URL(endpoint);
        const lib = url.protocol === "https:" ? https : http;
        const bodyStr = JSON.stringify(body);

        const options = {
            hostname: url.hostname,
            port: url.port || (url.protocol === "https:" ? 443 : 80),
            path: url.pathname + url.search,
            method: "POST",
            headers: {
                ...headers,
                "Content-Length": Buffer.byteLength(bodyStr)
            }
        };

        const req = lib.request(options, (res) => {
            if (res.statusCode < 200 || res.statusCode >= 300) {
                let errorData = "";
                res.on("data", chunk => { errorData += chunk; });
                res.on("end", () => {
                    let errMsg = `HTTP ${res.statusCode}`;
                    try {
                        const parsed = JSON.parse(errorData);
                        errMsg = parsed.error?.message || parsed.message || errMsg;
                    } catch (_) { errMsg = `${errMsg} - ${errorData}`; }
                    reject(new Error(errMsg));
                });
                return;
            }

            let finalModel = body.model;
            let finalUsage = null;
            let buffer = "";

            res.on("data", (chunk) => {
                buffer += chunk.toString();
                const lines = buffer.split("\n");
                buffer = lines.pop(); // keep incomplete last line

                for (const line of lines) {
                    if (!line.startsWith("data: ")) continue;
                    const data = line.slice(6).trim();
                    if (data === "[DONE]") continue;
                    try {
                        const parsed = JSON.parse(data);
                        let token = null;

                        if (provider === "anthropic") {
                            if (parsed.type === "content_block_delta" && parsed.delta?.text) {
                                token = parsed.delta.text;
                            }
                            if (parsed.type === "message_delta" && parsed.usage) {
                                finalUsage = parsed.usage;
                            }
                            if (parsed.type === "message_start" && parsed.message) {
                                finalModel = parsed.message.model || finalModel;
                            }
                        } else {
                            token = parsed.choices?.[0]?.delta?.content || null;
                            if (parsed.model) finalModel = parsed.model;
                            if (parsed.usage) finalUsage = parsed.usage;
                        }

                        if (token && nodeConnector) {
                            nodeConnector.triggerPeer("llm.streamChunk", { requestId, token });
                        }
                    } catch (_) { /* ignore malformed SSE lines */ }
                }
            });

            res.on("end", () => {
                if (nodeConnector) {
                    nodeConnector.triggerPeer("llm.streamDone", {
                        requestId,
                        model: finalModel,
                        usage: finalUsage
                    });
                }
                resolve();
            });
        });

        req.setTimeout(timeoutMs || 30000, () => {
            req.destroy();
            if (nodeConnector) {
                nodeConnector.triggerPeer("llm.streamError", {
                    requestId,
                    error: `Request timed out after ${timeoutMs || 30000}ms`
                });
            }
            reject(new Error(`Request timed out after ${timeoutMs || 30000}ms`));
        });

        req.on("error", (err) => {
            if (nodeConnector) {
                nodeConnector.triggerPeer("llm.streamError", {
                    requestId,
                    error: err.message
                });
            }
            reject(err);
        });

        req.write(bodyStr);
        req.end();
    });
}

/**
 * Non-streaming call - called from browser side via NodeConnector
 * @param {object} params
 * @param {string} params.provider
 * @param {string} params.apiKey
 * @param {string} params.model
 * @param {number} params.temperature
 * @param {number} params.maxTokens
 * @param {number} [params.timeoutMs]
 * @param {Array}  params.messages
 * @returns {Promise<{content: string, model: string, usage: object}>}
 */
async function callAPI(params) {
    const { provider, apiKey, model, temperature, maxTokens, timeoutMs, messages } = params;
    const config = PROVIDERS[provider];
    if (!config) throw new Error(`Unknown provider: ${provider}`);

    const endpoint = getEndpoint(provider, config);
    const headers = buildHeaders(provider, apiKey);
    const body = buildRequestBody(provider, { model, temperature, maxTokens, messages });

    const data = await httpPost(endpoint, headers, body, timeoutMs);

    if (provider === "anthropic") {
        const text = data?.content?.[0]?.text || "";
        if (!text) throw new Error("Empty response from Anthropic");
        return { content: text, model: data.model, usage: data.usage };
    }

    const text = data?.choices?.[0]?.message?.content || "";
    if (!text) throw new Error("Empty response from provider");
    return { content: text, model: data.model, usage: data.usage };
}

/**
 * Streaming call - sends chunks back as NodeConnector events
 * @param {object} params
 * @param {string} params.requestId
 * @param {string} params.provider
 * @param {string} params.apiKey
 * @param {string} params.model
 * @param {number} params.temperature
 * @param {number} params.maxTokens
 * @param {number} [params.timeoutMs]
 * @param {Array}  params.messages
 * @returns {Promise<void>}
 */
async function streamChat(params) {
    const { requestId, provider, apiKey, model, temperature, maxTokens, timeoutMs, messages } = params;
    const config = PROVIDERS[provider];
    if (!config) throw new Error(`Unknown provider: ${provider}`);

    const endpoint = getEndpoint(provider, config);
    const headers = buildHeaders(provider, apiKey);
    const body = buildRequestBody(provider, {
        model, temperature, maxTokens, messages, stream: true
    });

    await httpPostStream(requestId, endpoint, headers, body, provider, timeoutMs);
}

/**
 * Entry point called by Phoenix Code when the Node connector is set up.
 * @param {object} connector - The NodeConnector instance
 */
function init(connector) {
    nodeConnector = connector;
    nodeConnector.on("llm.callAPI", callAPI);
    nodeConnector.on("llm.streamChat", streamChat);
    console.log("[vibe-coding] Node bridge loaded - LLM calls will use Node.js process");
}

module.exports = { init };
