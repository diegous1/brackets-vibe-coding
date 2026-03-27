/*
 * AI Chat Panel UI
 * Creates a sidebar panel for AI interactions.
 * Phase D: agentic mode toggle (Chat / Plan / Code), apply buttons,
 *          and inline feedback for file operations.
 */

define(function (require, exports, module) {
    "use strict";

    const WorkspaceManager = brackets.getModule("view/WorkspaceManager");
    const ExtensionUtils   = brackets.getModule("utils/ExtensionUtils");
    const CommandManager   = brackets.getModule("command/CommandManager");
    const LLMClient        = require("llm/client");
    const SettingsDialog   = require("ui/settings-dialog");
    const provider         = require("llm/provider");
    const AgentRouter      = require("agent/router");
    const AgentParser      = require("agent/parser");
    const AgentApply       = require("agent/apply");

    const PANEL_ID             = "vibe-coding-panel";
    const PANEL_DEFAULT_HEIGHT = 320;

    let $panel;
    let panel;
    let messages          = [];
    let panelContext      = {};
    let isRequestInFlight = false;
    let currentMode       = "auto"; // "auto" | "plan" | "code" | "answer"

    // HTML template for the panel
    const panelHTML = `
        <div id="${PANEL_ID}" class="vibe-coding-panel">
            <div class="vibe-panel-header">
                <span class="vibe-panel-title">🤖 AI Assistant</span>
                <div class="vibe-header-actions">
                    <button class="vibe-clear-btn" title="Clear chat">🗑</button>
                    <button class="vibe-settings-btn" title="Settings">⚙</button>
                    <button class="vibe-close-btn" title="Close panel">×</button>
                </div>
            </div>
            <div class="vibe-mode-toggle">
                <button class="vibe-mode-btn active" data-mode="auto" title="Detect intent automatically">Auto</button>
                <button class="vibe-mode-btn" data-mode="answer" title="Chat / Answer mode">Chat</button>
                <button class="vibe-mode-btn" data-mode="plan" title="Plan / breakdown mode">Plan</button>
                <button class="vibe-mode-btn" data-mode="code" title="Code generation mode">Code</button>
            </div>
            <div class="vibe-messages-container" id="vibe-messages">
                <div class="vibe-welcome-message">
                    <div class="vibe-welcome-icon">🎯</div>
                    <h3>Welcome to Vibe Coding!</h3>
                    <p>Ask me anything about your code, request completions, or get refactoring suggestions.</p>
                    <div class="vibe-shortcuts">
                        <div class="vibe-shortcut">
                            <kbd>Ctrl+I</kbd> <span>Ask AI</span>
                        </div>
                        <div class="vibe-shortcut">
                            <kbd>Ctrl+Shift+R</kbd> <span>Refactor selection</span>
                        </div>
                    </div>
                </div>
            </div>
            <div class="vibe-context-toolbar">
                <span class="vibe-context-label">Context:</span>
                <button type="button" id="vibe-add-current-file-btn" class="vibe-context-btn" title="Add current file to context">➕ Current file</button>
                <button type="button" id="vibe-add-files-btn" class="vibe-context-btn" title="Add files to context...">📁 Add files…</button>
                <span id="vibe-context-count" class="vibe-context-count" title="Files in context"></span>
            </div>
            <div class="vibe-input-container">
                <textarea
                    id="vibe-input"
                    class="vibe-input"
                    placeholder="Ask AI about your code..."
                    rows="3"
                ></textarea>
                <button id="vibe-send-btn" class="vibe-send-btn" title="Send (Ctrl+Enter)">
                    <span class="send-icon">➤</span>
                </button>
            </div>
            <div class="vibe-provider-footer">
                <button type="button" id="vibe-provider-indicator" class="vibe-provider-indicator" title="Abrir configurações">
                    ● <span id="vibe-provider-label">…</span>
                </button>
            </div>
        </div>
    `;

    // ─── Messages ────────────────────────────────────────────────────────────

    /**
     * Add a message to the chat
     */
    function addMessage(content, type) {
        type = type || "user";
        if (!panel) {
            createPanel();
        }

        const $messagesContainer = $panel.find("#vibe-messages");
        if (!$messagesContainer.length) return;

        const $welcomeMessage = $messagesContainer.find(".vibe-welcome-message");
        if ($welcomeMessage.length && messages.length === 0) {
            $welcomeMessage.fadeOut(300, function() { $(this).remove(); });
        }

        const timestamp = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
        const iconMap   = { user: "👤", ai: "🤖", system: "⚠️" };
        const icon      = iconMap[type] || "💬";

        const contentHtml = type === "ai"
            ? renderMarkdown(String(content))
            : escapeHtml(String(content));

        const $message = $(`
            <div class="vibe-message vibe-message-${type}">
                <div class="vibe-message-header">
                    <span class="vibe-message-icon">${icon}</span>
                    <span class="vibe-message-time">${timestamp}</span>
                </div>
                <div class="vibe-message-content">${contentHtml}</div>
            </div>
        `);

        $messagesContainer.append($message);
        $message.hide().fadeIn(300);
        $messagesContainer.scrollTop($messagesContainer[0].scrollHeight);

        messages.push({ content, type, timestamp });
    }

    /**
     * Create an empty AI message that will be filled while streaming
     */
    function createStreamingAIMessage() {
        const $messagesContainer = $panel.find("#vibe-messages");
        const timestamp          = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

        const $message = $(`
            <div class="vibe-message vibe-message-ai vibe-streaming">
                <div class="vibe-message-header">
                    <span class="vibe-message-icon">🤖</span>
                    <span class="vibe-message-time">${timestamp}</span>
                </div>
                <div class="vibe-message-content"></div>
            </div>
        `);

        $messagesContainer.append($message);
        $messagesContainer.scrollTop($messagesContainer[0].scrollHeight);

        return { $message, $content: $message.find(".vibe-message-content"), timestamp };
    }

    function updateStreamingAIMessage(streamingMessage, content) {
        streamingMessage.$content.html(renderMarkdown(String(content || "")));
        const $messagesContainer = $panel.find("#vibe-messages");
        $messagesContainer.scrollTop($messagesContainer[0].scrollHeight);
    }

    function finalizeStreamingAIMessage(streamingMessage, content) {
        const finalContent = String(content || "").trim() || "No response returned by the model.";
        updateStreamingAIMessage(streamingMessage, finalContent);
        streamingMessage.$message.removeClass("vibe-streaming");
        messages.push({ content: finalContent, type: "ai", timestamp: streamingMessage.timestamp });
    }

    /**
     * Build conversation history compatible with chat APIs
     */
    function getConversationHistory(limit) {
        limit = limit || 10;
        return messages
            .filter(msg => msg.type === "user" || msg.type === "ai")
            .slice(-limit)
            .map(msg => ({ role: msg.type === "ai" ? "assistant" : "user", content: msg.content }));
    }

    /**
     * Enable/disable input while request is running
     */
    function setPendingState(pending) {
        isRequestInFlight = pending;
        $panel.find("#vibe-input").prop("disabled", pending);
        $panel.find("#vibe-send-btn").prop("disabled", pending);
    }

    // ─── Apply bar ────────────────────────────────────────────────────────────

    /**
     * Render the apply bar after a code-agent response containing file blocks.
     * Appended below the streaming message element.
     *
     * @param {jQuery} $afterMsg - The AI message element to append after
     * @param {Array}  blocks    - Parsed file blocks
     */
    function _renderApplyBar($afterMsg, blocks) {
        if (!blocks || !blocks.length) return;

        const $messagesContainer = $panel.find("#vibe-messages");
        const count  = blocks.length;
        const label  = count === 1 ? "1 arquivo detectado" : `${count} arquivo(s) detectado(s)`;

        // Build per-file buttons
        let fileBtns = "";
        blocks.forEach((block, i) => {
            const icon = block.delete ? "🗑" : "📄";
            fileBtns += `<button class="vibe-apply-single" data-index="${i}">${icon} ${block.filepath}</button>`;
        });

        const $bar = $(`
            <div class="vibe-apply-bar">
                <span class="vibe-apply-info">${label}</span>
                <div class="vibe-apply-files">${fileBtns}</div>
                <button class="vibe-apply-all-btn">Aplicar tudo</button>
            </div>
        `);

        $afterMsg.after($bar);

        // Single-file apply
        $bar.find(".vibe-apply-single").on("click", async function () {
            const idx   = parseInt($(this).data("index"), 10);
            const block = blocks[idx];
            $(this).prop("disabled", true).text("⏳ " + block.filepath);
            const result = await AgentApply.applyBlock(block);
            _showApplyFeedback($bar, result);
            $(this).text((result.success ? "✅ " : "❌ ") + block.filepath);
        });

        // Apply all (non-delete)
        $bar.find(".vibe-apply-all-btn").on("click", async function () {
            $(this).prop("disabled", true).text("⏳ Aplicando…");
            const { applied, failed } = await AgentApply.applyAll(blocks);
            const msg = applied.length
                ? `✅ ${applied.length} arquivo(s) aplicado(s).`
                : "";
            const errMsg = failed.length
                ? ` ❌ ${failed.length} erro(s).`
                : "";
            $(this).text("Aplicar tudo").prop("disabled", false);
            _appendFeedbackLine($bar, msg + errMsg);

            // Refresh individual buttons
            applied.forEach(r => {
                $bar.find(`.vibe-apply-single[data-index]`).each(function () {
                    const idx = parseInt($(this).data("index"), 10);
                    if (blocks[idx] && blocks[idx].filepath === r.filepath) {
                        $(this).text("✅ " + r.filepath).prop("disabled", true);
                    }
                });
            });
        });

        $messagesContainer.scrollTop($messagesContainer[0].scrollHeight);
    }

    /**
     * Show inline feedback for a single apply result.
     * @param {jQuery} $bar
     * @param {{success, action, filepath, error}} result
     * @private
     */
    function _showApplyFeedback($bar, result) {
        const text = result.success
            ? `✅ ${result.filepath} ${result.action}`
            : `❌ ${result.filepath}: ${result.error || "erro"}`;
        _appendFeedbackLine($bar, text);
    }

    /**
     * Append a single feedback line inside the apply bar.
     * @private
     */
    function _appendFeedbackLine($bar, text) {
        let $feedback = $bar.find(".vibe-apply-feedback");
        if (!$feedback.length) {
            $feedback = $('<div class="vibe-apply-feedback"></div>');
            $bar.append($feedback);
        }
        $feedback.append(`<div>${text}</div>`);
    }

    // ─── Mode toggle ─────────────────────────────────────────────────────────

    /**
     * Set the active mode and update the toggle button UI.
     * @param {string} mode  "auto" | "answer" | "plan" | "code"
     */
    function _setMode(mode) {
        currentMode = mode;
        $panel.find(".vibe-mode-btn").removeClass("active");
        $panel.find(`.vibe-mode-btn[data-mode="${mode}"]`).addClass("active");
    }

    // ─── Settings / footer ───────────────────────────────────────────────────

    /**
     * Open the settings modal dialog.
     */
    function openSettingsDialog() {
        if (!panel) createPanel();
        if (!panel.isVisible()) panel.show();
        SettingsDialog.show().done(function () {
            updateProviderFooter();
        });
    }

    /**
     * Update the provider/model indicator in the panel footer.
     */
    function updateProviderFooter() {
        if (!$panel) return;
        const config      = LLMClient.getConfig();
        const providerCfg = provider.get(config.provider);
        const label       = providerCfg
            ? `${providerCfg.name} / ${config.model}`
            : `${config.provider} / ${config.model}`;
        $panel.find("#vibe-provider-label").text(label);
    }

    // ─── Chat ────────────────────────────────────────────────────────────────

    /**
     * Clear all chat messages and reset to the welcome screen.
     */
    function handleClearChat() {
        messages     = [];
        panelContext = {};
        const $messagesContainer = $panel.find("#vibe-messages");
        $messagesContainer.empty();
        $messagesContainer.append(`
            <div class="vibe-welcome-message">
                <div class="vibe-welcome-icon">🎯</div>
                <h3>Welcome to Vibe Coding!</h3>
                <p>Ask me anything about your code, request completions, or get refactoring suggestions.</p>
                <div class="vibe-shortcuts">
                    <div class="vibe-shortcut">
                        <kbd>Ctrl+I</kbd> <span>Ask AI</span>
                    </div>
                    <div class="vibe-shortcut">
                        <kbd>Ctrl+Shift+R</kbd> <span>Refactor selection</span>
                    </div>
                </div>
            </div>
        `);
        updateContextCount();
    }

    /**
     * Resolve the effective mode for a request:
     * - manual modes are used as-is
     * - "auto" uses AgentRouter.classify(), but falls back to "answer" on error
     *
     * @param {string} message
     * @param {object} editorContext
     * @returns {Promise<string>}
     * @private
     */
    async function _resolveMode(message, editorContext) {
        if (currentMode !== "auto") return currentMode;
        try {
            return await AgentRouter.classify(message, editorContext);
        } catch (e) {
            return "answer";
        }
    }

    /**
     * Handle send message — routes through agent modes when needed.
     */
    async function handleSendMessage() {
        if (isRequestInFlight) return;

        const $input  = $panel.find("#vibe-input");
        const message = $input.val().trim();
        if (!message) return;

        const history = getConversationHistory();

        addMessage(message, "user");
        $input.val("");
        setPendingState(true);

        const streamingMessage = createStreamingAIMessage();
        let streamedResponse   = "";

        try {
            const editorContext = { ...panelContext };
            const effectiveMode = await _resolveMode(message, editorContext);

            // Show mode badge if auto-detected
            if (currentMode === "auto" && effectiveMode !== "answer") {
                streamingMessage.$message.find(".vibe-message-header").append(
                    `<span class="vibe-mode-badge">${effectiveMode}</span>`
                );
            }

            const onToken = (token, fullContent) => {
                if (!token && !fullContent) return;
                streamedResponse = fullContent || `${streamedResponse}${token || ""}`;
                updateStreamingAIMessage(streamingMessage, streamedResponse);
            };

            if (effectiveMode === "plan" || effectiveMode === "code") {
                // Build the prompt payload and pass system + messages directly
                const Prompt  = require("llm/prompt");
                const payload = effectiveMode === "plan"
                    ? Prompt.plan(editorContext, message, history)
                    : Prompt.code(editorContext, message, history);

                streamedResponse = await LLMClient.streamChat(message, {
                    ...editorContext,
                    _messages:       payload.messages,
                    _systemOverride: payload.system
                }, { onToken });
            } else {
                // Default chat mode
                streamedResponse = await LLMClient.streamChat(message, {
                    ...editorContext,
                    history
                }, { onToken });
            }

            finalizeStreamingAIMessage(streamingMessage, streamedResponse);

            // If code mode and response has file blocks, show the apply bar
            if (effectiveMode === "code") {
                const blocks = AgentParser.parseFileBlocks(streamedResponse);
                if (blocks.length) {
                    _renderApplyBar(streamingMessage.$message, blocks);
                }
            }

        } catch (error) {
            streamingMessage.$message.remove();
            const details = error && error.message ? error.message : "Erro desconhecido";
            addMessage(`Erro ao consultar o modelo: ${details}`, "system");
            console.error("Chat request failed:", error);
        } finally {
            setPendingState(false);
            $input.focus();
        }
    }

    // ─── Markdown / HTML ─────────────────────────────────────────────────────

    function escapeHtml(text) {
        const div = document.createElement("div");
        div.textContent = text;
        return div.innerHTML;
    }

    function _renderInline(html) {
        if (!html) return "";
        html = html.replace(/`([^`\n]+)`/g, "<code class=\"vibe-inline-code\">$1</code>");
        html = html.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
        html = html.replace(/\n/g, "<br>");
        return html;
    }

    function renderMarkdown(text) {
        if (!text) return "";
        const codeBlockRegex = /```(\w*)\n?([\s\S]*?)```/g;
        let result  = "";
        let lastIdx = 0;
        let m;
        while ((m = codeBlockRegex.exec(text)) !== null) {
            result  += _renderInline(escapeHtml(text.slice(lastIdx, m.index)));
            result  += `<pre class="vibe-code-block"><code>${escapeHtml(m[2])}</code></pre>`;
            lastIdx  = codeBlockRegex.lastIndex;
        }
        result += _renderInline(escapeHtml(text.slice(lastIdx)));
        return result;
    }

    // ─── Panel lifecycle ─────────────────────────────────────────────────────

    function show(context) {
        if (!panel) createPanel();

        if (context && typeof context === "object") {
            panelContext = { ...panelContext, ...context };
        }

        if (!panel.isVisible()) panel.show();
        updateContextCount();
        updateProviderFooter();
        $panel.find("#vibe-input").focus();

        if (context && context.selectedText) {
            const maxPreview    = 500;
            const truncatedCode = context.selectedText.length > maxPreview
                ? `${context.selectedText.slice(0, maxPreview)}\n...`
                : context.selectedText;
            addMessage(`Contexto carregado (${context.language || "text"}):\n${truncatedCode}`, "system");
        }

        if (context && context.refactorMode && context.selectedText) {
            $panel.find("#vibe-input").val("Refactor the selected code to be cleaner and more idiomatic.");
        }
    }

    function hide() {
        if (panel && panel.isVisible()) panel.hide();
    }

    function toggle() {
        if (panel && panel.isVisible()) {
            hide();
        } else {
            show();
        }
    }

    // ─── Context toolbar ─────────────────────────────────────────────────────

    function updateContextCount() {
        if (!$panel || !$panel.find("#vibe-context-count").length) return;
        try {
            const ContextManager = require("context/manager");
            const files = ContextManager.getFiles ? ContextManager.getFiles() : [];
            const n = files.length;
            $panel.find("#vibe-context-count")
                  .text(n > 0 ? n + " file(s)" : "")
                  .attr("title", n > 0 ? "Files in context: " + n : "No files in context");
        } catch (e) {
            $panel.find("#vibe-context-count").text("").attr("title", "");
        }
    }

    function handleAddCurrentFile() {
        if (CommandManager) {
            CommandManager.execute("vibe-coding.addCurrentFileToContext");
            setTimeout(updateContextCount, 400);
        }
    }

    async function handleAddFiles() {
        try {
            const Selector       = require("context/selector");
            const ContextManager = require("context/manager");
            const result         = await Selector.show(ContextManager);
            updateContextCount();
            if (result && result.added > 0) {
                addMessage("Added " + result.added + " file(s) to context.", "system");
            }
        } catch (e) {
            console.error("[Vibe Coding] Add files failed:", e);
            addMessage("Could not add files: " + (e.message || e), "system");
        }
    }

    // ─── Panel creation ──────────────────────────────────────────────────────

    function createPanel() {
        ExtensionUtils.loadStyleSheet(module, "styles.css");

        $panel = $(panelHTML);
        panel  = WorkspaceManager.createBottomPanel(PANEL_ID, $panel, PANEL_DEFAULT_HEIGHT);
        $panel.resizable({ handles: "n", minHeight: 200, maxHeight: 600 });

        // Mode toggle
        $panel.find(".vibe-mode-btn").on("click", function () {
            _setMode($(this).data("mode"));
        });

        // Chat input
        $panel.find("#vibe-send-btn").on("click", handleSendMessage);
        $panel.find("#vibe-input").on("keydown", function (e) {
            if (e.ctrlKey && (e.key === "Enter" || e.keyCode === 13)) {
                e.preventDefault();
                handleSendMessage();
            }
        });

        // Header buttons
        $panel.find(".vibe-clear-btn").on("click", handleClearChat);
        $panel.find(".vibe-settings-btn").on("click", openSettingsDialog);
        $panel.find("#vibe-provider-indicator").on("click", openSettingsDialog);
        $panel.find(".vibe-close-btn").on("click", hide);

        // Context toolbar
        $panel.find("#vibe-add-current-file-btn").on("click", handleAddCurrentFile);
        $panel.find("#vibe-add-files-btn").on("click", handleAddFiles);

        updateProviderFooter();
    }

    // Public API
    exports.show         = show;
    exports.showSettings = openSettingsDialog;
    exports.hide         = hide;
    exports.toggle       = toggle;
    exports.addMessage   = addMessage;
});
