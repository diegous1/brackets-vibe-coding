/*
 * AI Chat Panel UI
 * Creates a sidebar panel for AI interactions
 */

define(function (require, exports, module) {
    "use strict";

    const WorkspaceManager = brackets.getModule("view/WorkspaceManager");
    const ExtensionUtils   = brackets.getModule("utils/ExtensionUtils");
    const CommandManager   = brackets.getModule("command/CommandManager");
    const LLMClient        = require("llm/client");
    const SettingsDialog   = require("ui/settings-dialog");
    const provider         = require("llm/provider");

    const PANEL_ID             = "vibe-coding-panel";
    const PANEL_DEFAULT_HEIGHT = 320;

    let $panel;
    let panel;
    let messages       = [];
    let panelContext   = {};
    let isRequestInFlight = false;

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
        if (!$messagesContainer.length) {
            return;
        }

        const $welcomeMessage = $messagesContainer.find(".vibe-welcome-message");

        // Remove welcome message on first interaction
        if ($welcomeMessage.length && messages.length === 0) {
            $welcomeMessage.fadeOut(300, function() { $(this).remove(); });
        }

        const timestamp = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
        const iconMap = { user: "👤", ai: "🤖", system: "⚠️" };
        const icon    = iconMap[type] || "💬";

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

        // Scroll to bottom
        $messagesContainer.scrollTop($messagesContainer[0].scrollHeight);

        messages.push({ content, type, timestamp });
    }

    /**
     * Create an empty AI message that will be filled while streaming
     */
    function createStreamingAIMessage() {
        const $messagesContainer = $panel.find("#vibe-messages");

        const timestamp = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
        const $message  = $(`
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

        return {
            $message,
            $content: $message.find(".vibe-message-content"),
            timestamp
        };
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
            .map(msg => ({
                role:    msg.type === "ai" ? "assistant" : "user",
                content: msg.content
            }));
    }

    /**
     * Enable/disable input while request is running
     */
    function setPendingState(pending) {
        isRequestInFlight = pending;
        const $input   = $panel.find("#vibe-input");
        const $sendBtn = $panel.find("#vibe-send-btn");
        $input.prop("disabled", pending);
        $sendBtn.prop("disabled", pending);
    }

    // ─── Settings (modal) ────────────────────────────────────────────────────

    /**
     * Open the settings modal dialog.
     * After the dialog closes, refresh the provider footer.
     */
    function openSettingsDialog() {
        if (!panel) createPanel();
        if (!panel.isVisible()) panel.show();
        SettingsDialog.show().done(function () {
            updateProviderFooter();
        });
    }

    // ─── Provider footer ─────────────────────────────────────────────────────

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
     * Handle send message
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
            streamedResponse = await LLMClient.streamChat(message, {
                ...panelContext,
                history
            }, {
                onToken: (token, fullContent) => {
                    if (!token && !fullContent) return;
                    streamedResponse = fullContent || `${streamedResponse}${token || ""}`;
                    updateStreamingAIMessage(streamingMessage, streamedResponse);
                }
            });
            finalizeStreamingAIMessage(streamingMessage, streamedResponse);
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

    /**
     * Escape HTML to prevent XSS
     */
    function escapeHtml(text) {
        const div = document.createElement("div");
        div.textContent = text;
        return div.innerHTML;
    }

    /**
     * Apply inline markdown (inline code, bold, newlines) to an already-escaped string.
     * @param {string} html - HTML-escaped text
     * @returns {string}
     */
    function _renderInline(html) {
        if (!html) return "";
        html = html.replace(/`([^`\n]+)`/g, "<code class=\"vibe-inline-code\">$1</code>");
        html = html.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
        html = html.replace(/\n/g, "<br>");
        return html;
    }

    /**
     * Render a markdown string to safe HTML.
     * Handles fenced code blocks, inline code, bold, and newlines.
     * @param {string} text - Raw markdown text
     * @returns {string} HTML string
     */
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

    /**
     * Show the panel
     */
    function show(context) {
        if (!panel) {
            createPanel();
        }

        if (context && typeof context === "object") {
            panelContext = { ...panelContext, ...context };
        }

        if (!panel.isVisible()) {
            panel.show();
        }
        updateContextCount();
        updateProviderFooter();
        $panel.find("#vibe-input").focus();

        // If code selection was provided, show a compact preview in chat
        if (context && context.selectedText) {
            const maxPreview   = 500;
            const truncatedCode = context.selectedText.length > maxPreview
                ? `${context.selectedText.slice(0, maxPreview)}\n...`
                : context.selectedText;
            addMessage(`Contexto carregado (${context.language || "text"}):\n${truncatedCode}`, "system");
        }

        // In refactor mode, pre-fill the input with a refactoring request
        if (context && context.refactorMode && context.selectedText) {
            $panel.find("#vibe-input").val("Refactor the selected code to be cleaner and more idiomatic.");
        }
    }

    /**
     * Hide the panel
     */
    function hide() {
        if (panel && panel.isVisible()) {
            panel.hide();
        }
    }

    /**
     * Toggle panel visibility
     */
    function toggle() {
        if (panel && panel.isVisible()) {
            hide();
        } else {
            show();
        }
    }

    // ─── Context toolbar ─────────────────────────────────────────────────────

    /**
     * Update the context file count in the toolbar
     */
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

    /**
     * Handle Add current file to context
     */
    function handleAddCurrentFile() {
        if (CommandManager) {
            CommandManager.execute("vibe-coding.addCurrentFileToContext");
            setTimeout(updateContextCount, 400);
        }
    }

    /**
     * Handle Add files... (open selector)
     */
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

    /**
     * Create and initialize the panel
     */
    function createPanel() {
        // Load CSS
        ExtensionUtils.loadStyleSheet(module, "styles.css");

        // Create panel
        $panel = $(panelHTML);
        panel  = WorkspaceManager.createBottomPanel(PANEL_ID, $panel, PANEL_DEFAULT_HEIGHT);

        // Make resizable
        $panel.resizable({ handles: "n", minHeight: 200, maxHeight: 600 });

        // Event listeners
        $panel.find("#vibe-send-btn").on("click", handleSendMessage);

        $panel.find("#vibe-input").on("keydown", function (e) {
            if (e.ctrlKey && (e.key === "Enter" || e.keyCode === 13)) {
                e.preventDefault();
                handleSendMessage();
            }
        });

        $panel.find(".vibe-clear-btn").on("click", handleClearChat);
        $panel.find(".vibe-settings-btn").on("click", openSettingsDialog);
        $panel.find("#vibe-provider-indicator").on("click", openSettingsDialog);
        $panel.find(".vibe-close-btn").on("click", hide);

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
