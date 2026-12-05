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
    const icon = require("ui/icons").icon;
    const ContextManager   = require("context/manager");

    const PANEL_ID             = "vibe-coding-panel";
    const PANEL_DEFAULT_HEIGHT = 320;

    let $panel;
    let panel;
    let messages          = [];
    let panelContext      = {};
    let isRequestInFlight = false;
    let projectGeneration = 0;
    let currentMode       = "answer"; // "auto" | "plan" | "code" | "answer"

    // HTML template for the panel
    const panelHTML = `
        <div id="${PANEL_ID}" class="vibe-coding-panel">
            <div class="vibe-panel-header">
                <span class="vibe-panel-title">${icon("assistant")} AI Assistant</span>
                <div class="vibe-header-actions">
                    <button class="vibe-clear-btn" title="Clear chat" aria-label="Clear chat">${icon("clear")}</button>
                    <button class="vibe-settings-btn" title="Settings" aria-label="Settings">${icon("settings")}</button>
                    <button class="vibe-close-btn" title="Close panel" aria-label="Close panel">${icon("close")}</button>
                </div>
            </div>
            <div class="vibe-mode-toggle">
                <button class="vibe-mode-btn" data-mode="auto" title="Detect intent automatically">Auto</button>
                <button class="vibe-mode-btn active" data-mode="answer" title="Chat / Answer mode">Chat</button>
                <button class="vibe-mode-btn" data-mode="plan" title="Plan / breakdown mode">Plan</button>
                <button class="vibe-mode-btn" data-mode="code" title="Code generation mode">Code</button>
            </div>
            <div class="vibe-messages-container" id="vibe-messages">
                <div class="vibe-welcome-message">
                    <div class="vibe-welcome-icon">${icon("welcome")}</div>
                    <h3>Welcome to Vibe Coding!</h3>
                    <p>Ask about selected code or attach files for context.</p>
                </div>
            </div>
            <div class="vibe-context-toolbar">
                <span class="vibe-context-label">Context:</span>
                <button type="button" id="vibe-add-current-file-btn" class="vibe-context-btn" title="Add current file to context">${icon("add")} Current file</button>
                <button type="button" id="vibe-add-files-btn" class="vibe-context-btn" title="Add files to context...">${icon("folder")} Add files…</button>
                <button type="button" class="vibe-context-btn vibe-clear-context">Limpar contexto</button>
                <span id="vibe-context-count" class="vibe-context-count" title="Files in context"></span>
            </div>
            <div class="vibe-input-container">
                <textarea
                    id="vibe-input"
                    class="vibe-input"
                    placeholder="Ask AI about your code..."
                    rows="3"
                ></textarea>
                <button id="vibe-send-btn" class="vibe-send-btn" title="Send (Ctrl+Enter)" aria-label="Send message">
                    ${icon("send")}
                </button>
            </div>
            <div class="vibe-provider-footer">
                <button type="button" id="vibe-provider-indicator" class="vibe-provider-indicator" title="Abrir configurações">
                    ${icon("provider")} <span id="vibe-provider-label">…</span>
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
        if (!$panel) {
            createPanel();
        }

        const $messagesContainer = $panel.find("#vibe-messages");
        if (!$messagesContainer.length) return;

        const $welcomeMessage = $messagesContainer.find(".vibe-welcome-message");
        if ($welcomeMessage.length && messages.length === 0) {
            $welcomeMessage.fadeOut(300, function() { $(this).remove(); });
        }

        const timestamp = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
        const iconMap = { user: "user", ai: "assistant", system: "warning" };
        const messageIcon = icon(iconMap[type] || "chat");

        const contentHtml = type === "ai"
            ? renderMarkdown(String(content))
            : escapeHtml(String(content));

        const $message = $(`
            <div class="vibe-message vibe-message-${type}">
                <div class="vibe-message-header">
                    <span class="vibe-message-icon">${messageIcon}</span>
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
                    <span class="vibe-message-icon">${icon("assistant")}</span>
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
        if (!$panel) createPanel();
        if (!_isVisible()) _showPanel();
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
        projectGeneration++;
        ContextManager.clear();
        if (!$panel) return;
        $panel.find("#vibe-input").val("");
        messages     = [];
        panelContext = {};
        const $messagesContainer = $panel.find("#vibe-messages");
        $messagesContainer.empty();
        $messagesContainer.append(`
            <div class="vibe-welcome-message">
                <div class="vibe-welcome-icon">${icon("welcome")}</div>
                <h3>Welcome to Vibe Coding!</h3>
                <p>Ask about selected code or attach files for context.</p>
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

        const generation = projectGeneration;
        const history = getConversationHistory();

        addMessage(message, "user");
        $input.val("");
        setPendingState(true);

        const streamingMessage = createStreamingAIMessage();
        let streamedResponse   = "";

        try {
            const editorContext = { ...panelContext, additionalContext: await ContextManager.buildContext() };
            if (generation !== projectGeneration) return;
            const effectiveMode = await _resolveMode(message, editorContext);
            if (generation !== projectGeneration) return;

            // Show mode badge if auto-detected
            if (currentMode === "auto" && effectiveMode !== "answer") {
                streamingMessage.$message.find(".vibe-message-header").append(
                    `<span class="vibe-mode-badge">${effectiveMode}</span>`
                );
            }

            const onToken = (token, fullContent) => {
                if (generation !== projectGeneration || (!token && !fullContent)) return;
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

            if (generation === projectGeneration) finalizeStreamingAIMessage(streamingMessage, streamedResponse);

        } catch (error) {
            if (generation !== projectGeneration) return;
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

    function _isVisible() {
        return Boolean(panel?.isVisible());
    }

    function _showPanel() {
        panel.show();
        $("#vibe-toolbar-btn").addClass("active");
    }

    function _hidePanel() {
        panel?.hide();
        $("#vibe-toolbar-btn").removeClass("active");
    }

    function show(context) {
        if (!$panel) createPanel();

        if (context && typeof context === "object") {
            panelContext = { ...panelContext, ...context };
        }

        if (!_isVisible()) _showPanel();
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
        _hidePanel();
    }

    function toggle() {
        if (_isVisible()) {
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
                  .text([panelContext.selectedText ? "Seleção" : "", ...files.map(path => path.split("/").pop())].filter(Boolean).join(", "))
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

        const $toolbar = $("#main-toolbar");
        const $workspace = $toolbar.parent(".main-view");
        if (!$workspace.length || !$workspace.children(".content").length) {
            // Other Brackets-based hosts may not have the Phoenix right toolbar.
            panel = WorkspaceManager.createBottomPanel(PANEL_ID, $panel, PANEL_DEFAULT_HEIGHT);
        } else {
            // Phoenix allows only one active plugin panel; leave that slot to Live Preview.
            const $dock = $('<aside class="vibe-chat-dock" aria-label="AI Assistant" hidden></aside>');
            $dock.append($panel);
            $toolbar.after($dock);

            function setDockVisible(visible) {
                $dock.prop("hidden", !visible);
                $workspace.toggleClass("vibe-chat-dock-open", visible);
                WorkspaceManager.recomputeLayout(true);
            }

            panel = {
                isVisible: function () { return !$dock.prop("hidden"); },
                show: function () { setDockVisible(true); },
                hide: function () { setDockVisible(false); }
            };
        }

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
        $panel.find(".vibe-clear-context").on("click", () => {
            ContextManager.clear();
            panelContext = {};
            updateContextCount();
        });

        updateProviderFooter();
    }

    // Public API
    exports.isVisible    = _isVisible;
    exports.refreshContext = updateContextCount;
    exports.reset        = handleClearChat;
    exports.show         = show;
    exports.showSettings = openSettingsDialog;
    exports.hide         = hide;
    exports.toggle       = toggle;
    exports.addMessage   = addMessage;
});
