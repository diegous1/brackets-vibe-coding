/**
 * Settings Dialog for Vibe Coding
 * Uses Phoenix Code's native Dialogs widget for consistent UI integration.
 * Supports per-provider API key configuration with individual key testing.
 */
define(function (require, exports, module) {
    "use strict";

    const Dialogs        = brackets.getModule("widgets/Dialogs");
    const provider       = require("llm/provider");
    const icon = require("ui/icons").icon;
    const LLMClient      = require("llm/client");

    // ─── HTML builder ────────────────────────────────────────────────────────

    /**
     * Build HTML for one provider row in the API keys table.
     * @param {string} pid  - Provider id
     * @param {object} cfg  - ProviderConfig
     * @returns {string}
     * @private
     */
    function _providerRow(pid, cfg) {
        const hasKey     = provider.hasApiKey(pid);
        const noKeyNeeded = cfg.requiresApiKey === false;
        const placeholder = hasKey        ? "Chave configurada (deixe em branco para manter)"
                          : noKeyNeeded   ? "Não requer chave de API"
                          :                 "Cole sua chave de API";

        const inputHtml = noKeyNeeded
            ? `<span class="vibe-modal-no-key">Não requer chave</span>`
            : `<input type="password" class="form-control vibe-modal-key-input"
                      data-provider="${pid}"
                      placeholder="${placeholder}"
                      autocomplete="off" />`;

        const testBtn = noKeyNeeded
            ? ""
            : `<button type="button" class="btn btn-sm vibe-modal-test-btn" data-provider="${pid}">Testar</button>`;

        const docsLink = cfg.docsURL
            ? `<a href="${cfg.docsURL}" target="_blank" class="vibe-modal-docs-link" title="Obter chave" aria-label="Obter chave" rel="noopener noreferrer">${icon("link")}</a>`
            : "";

        return `
            <tr>
                <td class="vibe-modal-provider-name">${cfg.name}${docsLink}</td>
                <td>${inputHtml}</td>
                <td>${testBtn}</td>
                <td class="vibe-modal-status" id="vibe-modal-status-${pid}">${hasKey ? icon("success", "Chave configurada") : "—"}</td>
            </tr>`;
    }

    /**
     * Build the full modal body HTML.
     * @returns {string}
     * @private
     */
    function _buildBody() {
        const providers  = provider.getAll();
        const config     = LLMClient.getConfig();
        const activeId   = config.provider;

        // Provider select
        let providerOptions = "";
        Object.keys(providers).forEach(pid => {
            const selected = pid === activeId ? " selected" : "";
            providerOptions += `<option value="${pid}"${selected}>${providers[pid].name}</option>`;
        });

        // Model select — populated by JS after provider change
        let modelOptions = "";
        const models = LLMClient.getModels(activeId);
        models.forEach(m => {
            const selected = m === config.model ? " selected" : "";
            modelOptions += $("<option>").val(m).prop("selected", Boolean(selected)).text(m)[0].outerHTML;
        });

        // API keys table rows
        let rows = "";
        Object.keys(providers).forEach(pid => {
            rows += _providerRow(pid, providers[pid]);
        });

        return `
<div class="vibe-settings-modal-body">
    <div class="form-group vibe-modal-top-row">
        <div class="vibe-modal-field">
            <label class="vibe-modal-label">Provider ativo</label>
            <select class="form-control" id="vibe-modal-active-provider">
                ${providerOptions}
            </select>
        </div>
        <div class="vibe-modal-field">
            <label class="vibe-modal-label">Modelo</label>
            <select class="form-control" id="vibe-modal-model">
                ${modelOptions}
            </select>
        </div>
        <div class="vibe-modal-field vibe-modal-field-sm">
            <label class="vibe-modal-label">Temperature</label>
            <input type="number" class="form-control" id="vibe-modal-temperature"
                   value="${config.temperature}" min="0" max="2" step="0.1" />
        </div>
        <div class="vibe-modal-field vibe-modal-field-sm">
            <label class="vibe-modal-label">Max Tokens</label>
            <input type="number" class="form-control" id="vibe-modal-max-tokens"
                   value="${config.maxTokens}" min="1" max="16000" step="1" />
        </div>
    </div>
    <table class="vibe-modal-keys-table">
        <thead>
            <tr>
                <th>Provider</th>
                <th>API Key</th>
                <th></th>
                <th>Status</th>
            </tr>
        </thead>
        <tbody>
            ${rows}
        </tbody>
    </table>
</div>`;
    }

    // ─── Key testing ─────────────────────────────────────────────────────────

    /**
     * Test an API key by making a minimal authenticated request.
     * Returns {ok: boolean, message: string}.
     * @param {string} pid    - Provider id
     * @param {string} apiKey - Key to test (may differ from saved key if user typed a new one)
     * @returns {Promise<{ok: boolean, message: string}>}
     * @private
     */
    async function _testKey(pid, apiKey) {
        const cfg = provider.get(pid);
        if (!cfg) return { ok: false, message: "Provider desconhecido" };
        if (cfg.requiresApiKey === false) return { ok: true, message: "Não requer chave" };
        if (!apiKey) return { ok: false, message: "Chave não informada" };

        const headers = { "Content-Type": "application/json" };
        if (pid === "anthropic") {
            headers["x-api-key"] = apiKey;
            headers["anthropic-version"] = "2023-06-01";
            headers["anthropic-dangerous-direct-browser-access"] = "true";
        } else {
            headers["Authorization"] = `Bearer ${apiKey}`;
        }

        try {
            const res = await fetch(`${cfg.baseURL}/models`, { headers, signal: AbortSignal.timeout(10000) });
            if (res.ok) return { ok: true, message: "Válida" };
            return { ok: false, message: `Inválida (HTTP ${res.status})` };
        } catch (e) {
            return { ok: false, message: "Erro de conexão" };
        }
    }

    // ─── Event binding ───────────────────────────────────────────────────────

    /**
     * Bind interactive events inside the opened dialog.
     * @param {jQuery} $dlg - Dialog DOM element
     * @private
     */
    /**
     * Populate the model <select> for a given provider.
     * If the provider has dynamicModels, fetch from API first (shows a loading state).
     * @param {jQuery} $dlg
     * @param {string} pid
     * @private
     */
    async function _populateModels($dlg, pid) {
        const cfg        = provider.get(pid);
        const $model     = $dlg.find("#vibe-modal-model");
        const savedModel = $model.data("saved-model") || $model.val();

        if (cfg && cfg.dynamicModels) {
            $model.empty().append(`<option value="">Carregando modelos…</option>`);
            await LLMClient.fetchDynamicModels(pid);
        }

        const models = LLMClient.getModels(pid);
        $model.empty();
        if ($dlg.find("#vibe-modal-active-provider").val() !== pid) return;
        models.forEach(m => $model.append($("<option>").val(m).text(m)));
        if (savedModel && models.includes(savedModel)) {
            $model.val(savedModel);
        } else if (models.length) {
            $model.val(models[0]);
        }
    }

    function _bindEvents($dlg) {
        // Provider change → repopulate model select
        $dlg.find("#vibe-modal-active-provider").on("change", function () {
            _populateModels($dlg, $(this).val());
        });

        // Test buttons
        $dlg.find(".vibe-modal-test-btn").on("click", async function () {
            const pid    = $(this).data("provider");
            const $input = $dlg.find(`.vibe-modal-key-input[data-provider="${pid}"]`);
            const $status = $dlg.find(`#vibe-modal-status-${pid}`);
            const typedKey = $input.val().trim();
            // Use typed value if present, otherwise fall back to saved key
            const keyToTest = typedKey || provider.getApiKey(pid);

            $status.html(icon("pending", "Testando")).css("color", "");
            $(this).prop("disabled", true);

            try {
                const result = await _testKey(pid, keyToTest);
                $status.html(icon(result.ok ? "success" : "error", result.message)).css("color", result.ok ? "#6cbf6c" : "#e07070");
            } catch (e) {
                $status.html(icon("error", "Erro de conexão")).css("color", "#e07070");
            } finally {
                $(this).prop("disabled", false);
            }
        });
    }

    /**
     * Read form values from the dialog and persist them.
     * @param {jQuery} $dlg
     * @private
     */
    function _saveSettings($dlg) {
        const activeProvider = $dlg.find("#vibe-modal-active-provider").val();
        const model          = $dlg.find("#vibe-modal-model").val();
        const temperature    = Number($dlg.find("#vibe-modal-temperature").val());
        const maxTokens      = parseInt($dlg.find("#vibe-modal-max-tokens").val(), 10) || 2000;

        // Save each provider key that was filled in
        const providers = provider.getAll();
        Object.keys(providers).forEach(pid => {
            const val = $dlg.find(`.vibe-modal-key-input[data-provider="${pid}"]`).val().trim();
            if (val) provider.updateKey(pid, val);
        });

        LLMClient.updateConfig({ provider: activeProvider, model, temperature, maxTokens });
    }

    // ─── Public API ──────────────────────────────────────────────────────────

    /**
     * Show the settings modal dialog.
     * @returns {$.Promise} Resolves when the dialog is closed.
     */
    function show() {
        const dialog = Dialogs.showModalDialog(
            "vibe-coding-settings",
            "Vibe Coding — Configurações",
            _buildBody(),
            [
                { className: Dialogs.DIALOG_BTN_CLASS_PRIMARY, id: "vibe-modal-save",              text: "Salvar"    },
                { className: Dialogs.DIALOG_BTN_CLASS_NORMAL,  id: Dialogs.DIALOG_BTN_CANCEL || "cancel", text: "Cancelar" }
            ]
        );

        const $dlg   = dialog.getElement();
        const activeId = LLMClient.getConfig().provider;
        _bindEvents($dlg);

        // If the active provider uses dynamic models, fetch them now
        const activeCfg = provider.get(activeId);
        if (activeCfg && activeCfg.dynamicModels) {
            _populateModels($dlg, activeId);
        }

        // Capture form values on button click (DOM still attached) and persist them.
        // Cannot rely on dialog.getPromise().done() because Phoenix Code removes the
        // DOM before the promise resolves, making $dlg reads return empty strings.
        $dlg.on("click", ".dialog-button", function () {
            const btnId = $(this).data("button-id");
            if (btnId === "vibe-modal-save" || $(this).hasClass(Dialogs.DIALOG_BTN_CLASS_PRIMARY)) {
                _saveSettings($dlg);
            }
        });

        return dialog.getPromise();
    }

    module.exports = { show };
});
