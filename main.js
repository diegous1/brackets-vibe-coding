/*
 * Phoenix Vibe Coding Extension
 * AI-powered coding assistant for Phoenix Code
 */
define(function (require, exports, module) {
    "use strict";

    // Phoenix/Brackets modules
    const CommandManager = brackets.getModule("command/CommandManager");
    const Menus = brackets.getModule("command/Menus");
    const KeyBindingManager = brackets.getModule("command/KeyBindingManager");
    const EditorManager = brackets.getModule("editor/EditorManager");
    const ExtensionUtils = brackets.getModule("utils/ExtensionUtils");

    // Extension modules
    const LLMClient = require("llm/client");
    const ContextManager = require("context/manager");
    const UIPanel = require("ui/panel");

    // Constants
    const COMMAND_ID_ASK_AI = "phoenixVibeCoding.askAI";
    const COMMAND_ID_COMPLETE = "phoenixVibeCoding.complete";
    const COMMAND_ID_REFACTOR = "phoenixVibeCoding.refactor";
    const COMMAND_ID_SETTINGS = "phoenixVibeCoding.settings";
    const COMMAND_ID_ADD_TO_CONTEXT = "phoenixVibeCoding.addToContext";
    const COMMAND_ID_CLEAR_CONTEXT = "phoenixVibeCoding.clearContext";
    let isEditorGenerationInFlight = false;

    function createNoopIndicator() {
        return {
            update: function () {},
            clear: function () {}
        };
    }

    /**
     * Get current editor context
     * @returns {{editor, document, selection, selectedText, cursorPos, fullText, fileName, language}|null}
     */
    function getEditorContext() {
        const editor = EditorManager.getActiveEditor();
        if (!editor) return null;

        const document = editor.document;
        const selection = editor.getSelection();
        const selectedText = editor.getSelectedText();
        const cursorPos = editor.getCursorPos();

        return {
            editor,
            document,
            selection,
            selectedText,
            cursorPos,
            fullText: document.getText(),
            fileName: document.file.name,
            language: document.getLanguage().getName()
        };
    }

    /**
     * Clone a CodeMirror-style position object
     * @param {{line: number, ch: number}} position
     * @returns {{line: number, ch: number}}
     */
    function clonePosition(position) {
        return { ...position };
    }

    /**
     * Calculate range end based on start position and inserted text.
     * For single-line text the end ch is offset from start.ch.
     * For multi-line text the last line column is absolute (CodeMirror
     * anchors multi-line replacements from column 0 on subsequent lines).
     * @param {{line: number, ch: number}} start
     * @param {string} text
     * @returns {{line: number, ch: number}}
     */
    function getEndPositionFromText(start, text) {
        const content = String(text || "");
        const lines = content.split("\n");
        if (lines.length === 1) {
            return {
                line: start.line,
                ch: start.ch + lines[0].length
            };
        }
        return {
            line: start.line + lines.length - 1,
            ch: lines[lines.length - 1].length
        };
    }

    /**
     * Replace a tracked text range anchored at the same start position
     * @param {object} document
     * @param {{line: number, ch: number}} start
     * @param {string} previousText
     * @param {string} nextText
     */
    function replaceTrackedRange(document, start, previousText, nextText) {
        const previousEnd = getEndPositionFromText(start, previousText);
        document.replaceRange(nextText, start, previousEnd);
    }

    /**
     * Show an inline generation indicator inside the editor
     * @param {object} editor
     * @param {{line: number, ch: number}} anchorPos
     * @param {string} label
     * @returns {{update: function, clear: function}}
     */
    function createEditorGenerationIndicator(editor, anchorPos, label) {
        try {
            const cm = editor && editor._codeMirror;
            const doc = cm && cm.getDoc ? cm.getDoc() : null;
            if (!doc || !doc.setBookmark) {
                return createNoopIndicator();
            }
            const marker = document.createElement("span");
            marker.className = "vibe-ai-inline-indicator";
            marker.textContent = label || "AI gerando...";
            const bookmark = doc.setBookmark(anchorPos, {
                widget: marker,
                insertLeft: true
            });
            return {
                update: function (text) {
                    marker.textContent = text;
                },
                clear: function () {
                    if (bookmark && bookmark.clear) {
                        bookmark.clear();
                    }
                }
            };
        } catch (error) {
            console.warn("Failed to create inline indicator", error);
            return createNoopIndicator();
        }
    }

    /**
     * Enrich context with selected extra files.
     * Returns a shallow clone to avoid mutating the original context object.
     * @param {object} [context={}]
     * @returns {object}
     */
    function withAdditionalContext(context = {}) {
        const enrichedContext = { ...context };
        const fileContext = ContextManager.buildContext();
        if (fileContext) {
            enrichedContext.additionalContext = fileContext;
            const stats = ContextManager.getStats();
            console.log(`Context includes ${stats.fileCount} files (${stats.estimatedTokens} tokens)`);
        }
        return enrichedContext;
    }

    /**
     * Report command errors in both console and chat panel
     * @param {string} prefix
     * @param {Error|*} error
     */
    function reportError(prefix, error) {
        const details = error && error.message ? error.message : String(error || "Unknown error");
        const message = `${prefix}: ${details}`;
        console.error(message, error);
        UIPanel.show();
        UIPanel.addMessage(message, "system");
    }

    /**
     * Ask AI command - opens chat panel
     */
    function handleAskAI() {
        const context = withAdditionalContext(getEditorContext() || {});
        console.log("Ask AI triggered", context);
        UIPanel.show(context);
    }

    /**
     * Open AI settings panel
     */
    function handleSettings() {
        UIPanel.showSettings();
    }

    /**
     * Code completion command
     */
    async function handleComplete() {
        const context = getEditorContext();
        if (!context) {
            console.log("No active editor");
            return;
        }
        if (isEditorGenerationInFlight) {
            console.warn("Another AI generation is already in progress");
            return;
        }
        const finalContext = withAdditionalContext(context);
        console.log("Complete triggered", finalContext);
        isEditorGenerationInFlight = true;
        const insertionStart = clonePosition(finalContext.cursorPos);
        let appliedText = "";
        let streamedText = "";
        const indicator = createEditorGenerationIndicator(finalContext.editor, insertionStart, "AI completando...");
        try {
            const completion = await LLMClient.streamComplete(finalContext, {
                onToken: (token, fullContent) => {
                    const nextText = fullContent || `${streamedText}${token || ""}`;
                    streamedText = nextText;
                    replaceTrackedRange(finalContext.editor.document, insertionStart, appliedText, nextText);
                    appliedText = nextText;
                    indicator.update(`AI completando... ${nextText.length}`);
                }
            });
            if (!completion || !completion.trim()) {
                replaceTrackedRange(finalContext.editor.document, insertionStart, appliedText, "");
                console.warn("No completion returned by the model");
                return;
            }
            if (completion !== appliedText) {
                replaceTrackedRange(finalContext.editor.document, insertionStart, appliedText, completion);
                appliedText = completion;
            }
        } catch (error) {
            if (appliedText) {
                replaceTrackedRange(finalContext.editor.document, insertionStart, appliedText, "");
            }
            reportError("AI completion failed", error);
        } finally {
            indicator.clear();
            isEditorGenerationInFlight = false;
        }
    }

    /**
     * Refactor selected code
     */
    async function handleRefactor() {
        const context = getEditorContext();
        if (!context || !context.selectedText) {
            console.log("No text selected");
            return;
        }
        if (isEditorGenerationInFlight) {
            console.warn("Another AI generation is already in progress");
            return;
        }
        const finalContext = withAdditionalContext(context);
        console.log("Refactor triggered", finalContext);
        isEditorGenerationInFlight = true;
        const selectionStart = clonePosition(finalContext.selection.start);
        const originalSelection = finalContext.selectedText;
        let appliedText = originalSelection;
        let streamedText = "";
        const indicator = createEditorGenerationIndicator(finalContext.editor, selectionStart, "AI refatorando...");
        try {
            const refactoredCode = await LLMClient.streamRefactor(finalContext, {
                onToken: (token, fullContent) => {
                    const nextText = fullContent || `${streamedText}${token || ""}`;
                    streamedText = nextText;
                    replaceTrackedRange(finalContext.editor.document, selectionStart, appliedText, nextText);
                    appliedText = nextText;
                    indicator.update(`AI refatorando... ${nextText.length}`);
                }
            });
            if (!refactoredCode || !refactoredCode.trim()) {
                if (appliedText !== originalSelection) {
                    replaceTrackedRange(finalContext.editor.document, selectionStart, appliedText, originalSelection);
                }
                console.warn("No refactor returned by the model");
                return;
            }
            if (refactoredCode !== appliedText) {
                replaceTrackedRange(finalContext.editor.document, selectionStart, appliedText, refactoredCode);
                appliedText = refactoredCode;
            }
        } catch (error) {
            if (appliedText !== originalSelection) {
                replaceTrackedRange(finalContext.editor.document, selectionStart, appliedText, originalSelection);
            }
            reportError("AI refactor failed", error);
        } finally {
            indicator.clear();
            isEditorGenerationInFlight = false;
        }
    }

    /**
     * Add the currently active file to multi-file context
     */
    async function handleAddCurrentFileToContext() {
        const result = await ContextManager.addCurrentFile();
        if (result.success) {
            const stats = ContextManager.getStats();
            const message = `File added to context. Total: ${stats.fileCount} files, ${stats.estimatedTokens} tokens`;
            console.log(message);
            UIPanel.show();
            UIPanel.addMessage(message, "system");
            return;
        }
        reportError("Failed to add file to context", new Error(result.error));
    }

    /**
     * Clear all selected files from multi-file context
     */
    function handleClearContext() {
        ContextManager.clearAll();
        console.log("Context cleared");
        UIPanel.show();
        UIPanel.addMessage("Context cleared.", "system");
    }

    /**
     * Initialize extension
     */
    function init() {
        ExtensionUtils.loadStyleSheet(module, "ui/editor-indicator.css");

        // Register commands
        CommandManager.register("Ask AI", COMMAND_ID_ASK_AI, handleAskAI);
        CommandManager.register("AI Settings", COMMAND_ID_SETTINGS, handleSettings);
        CommandManager.register("AI Complete", COMMAND_ID_COMPLETE, handleComplete);
        CommandManager.register("AI Refactor", COMMAND_ID_REFACTOR, handleRefactor);
        CommandManager.register("Add File to Context", COMMAND_ID_ADD_TO_CONTEXT, handleAddCurrentFileToContext);
        CommandManager.register("Clear Context", COMMAND_ID_CLEAR_CONTEXT, handleClearContext);

        // Add menu items
        const menu = Menus.getMenu(Menus.AppMenuBar.EDIT_MENU);
        menu.addMenuDivider();
        menu.addMenuItem(COMMAND_ID_ASK_AI);
        menu.addMenuItem(COMMAND_ID_SETTINGS);
        menu.addMenuItem(COMMAND_ID_COMPLETE);
        menu.addMenuItem(COMMAND_ID_REFACTOR);
        menu.addMenuItem(COMMAND_ID_ADD_TO_CONTEXT);
        menu.addMenuItem(COMMAND_ID_CLEAR_CONTEXT);

        // Register keyboard shortcuts
        KeyBindingManager.addBinding(COMMAND_ID_ASK_AI, "Ctrl-I");
        KeyBindingManager.addBinding(COMMAND_ID_COMPLETE, "Ctrl-Shift-Space");
        KeyBindingManager.addBinding(COMMAND_ID_REFACTOR, "Ctrl-Shift-R");

        console.log("Phoenix Vibe Coding extension loaded!");
    }

    // Start extension
    init();
});
