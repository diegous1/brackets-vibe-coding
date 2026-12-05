const assert = require("node:assert/strict");
const { readFileSync, readdirSync } = require("node:fs");
const { Script, runInNewContext } = require("node:vm");
const { test } = require("node:test");

function load(path, globals, modules = {}) {
    const module = { exports: {} };
    runInNewContext(readFileSync(path, "utf8"), {
        ...globals,
        define(factory) {
            factory(name => {
                assert.ok(Object.hasOwn(modules, name), "Unexpected module: " + name);
                return modules[name];
            }, module.exports, module);
        }
    }, { filename: path });
    return module.exports;
}

test("all extension scripts parse", () => {
    const scripts = ["main.js", ...["agent", "context", "llm", "node", "ui"].flatMap(dir =>
        readdirSync(dir).filter(name => name.endsWith(".js")).map(name => dir + "/" + name))];
    for (const path of scripts) new Script(readFileSync(path, "utf8"), { filename: path });
});

test("chat retains split streaming events and supplies selected code and attachments", async () => {
    let payload;
    const event = Buffer.from('data: {"choices":[{"delta":{"content":"olá"}}]}\n');
    const split = event.indexOf(Buffer.from("á")) + 1;
    const chunks = [event.subarray(0, 8), event.subarray(8, split), event.subarray(split)];
    const client = load("llm/client.js", {
        brackets: { getModule: () => ({ getExtensionPrefs: () => ({}) }) },
        AbortController, TextDecoder, setTimeout, clearTimeout,
        fetch: async (_, options) => {
            payload = JSON.parse(options.body);
            return { ok: true, body: { getReader: () => ({
                read: async () => chunks.length ? { value: chunks.shift() } : { done: true }
            }) } };
        }
    }, { "llm/provider": {
        getAll: () => ({}),
        resolve: () => ({ provider: "openai", model: "test", apiKey: "fake", config: { baseURL: "https://example.test" } })
    } });
    assert.equal(await client.streamChat("Explain", { selectedText: "selection", additionalContext: "attachment" }), "olá");
    assert.match(payload.messages.at(-1).content, /selection/);
    assert.match(payload.messages.at(-1).content, /attachment/);
});

test("attachment changes, sensitive filenames and project switch are reflected on send", async () => {
    let root = "/demo/";
    const reads = [];
    const manager = load("context/manager.js", {
        brackets: { getModule(name) {
            if (name === "project/ProjectManager") return { getProjectRoot: () => ({ fullPath: root }) };
            return { getFileForPath: path => ({ read(callback) { reads.push(path); callback(null, "sample"); } }) };
        } }
    }, { "context/scanner": { load: async () => {}, shouldIgnore: () => false, isMinified: () => false } });
    assert.equal((await manager.addFile("/demo/.env")).added, false);
    assert.equal((await manager.addFile("/demo/example.js")).added, true);
    assert.match(await manager.buildContext(), /FILE: example.js/);
    manager.removeFile("/demo/example.js");
    assert.equal(await manager.buildContext(), "");
    await manager.addFile("/demo/other.js");
    root = "/other/";
    assert.doesNotMatch(await manager.buildContext(), /sample/);
    assert.deepEqual(reads, ["/demo/example.js", "/demo/other.js"]);
});
