/**
 * Phoenix Vibe Coding — Extension entry point
 * Ask AI, context management, and (future) completions/refactor.
 * @see https://docs.phcode.dev/api/creating-extensions
 * @see https://github.com/phcode-dev/extension-node-template
 */
/*global define, brackets, $ */

define(function (require, exports, module) {
    "use strict";

    const AppInit = brackets.getModule("utils/AppInit");
    const CommandManager = brackets.getModule("command/CommandManager");
    const Menus = brackets.getModule("command/Menus");
    const EditorManager = brackets.getModule("editor/EditorManager");
    const DocumentManager = brackets.getModule("document/DocumentManager");
    const NodeConnector = brackets.getModule("NodeConnector");

    const ContextManager = require("context/manager");
    const Scanner = require("context/scanner");
    const Panel = require("ui/panel");

    const COMMAND_ASK_AI = "vibe-coding.askAI";
    const COMMAND_ADD_FILE = "vibe-coding.addFileToContext";
    const COMMAND_ADD_CURRENT_FILE = "vibe-coding.addCurrentFileToContext";
    const COMMAND_REFACTOR = "vibe-coding.refactor";
    const NODE_CONNECTOR_ID = "github-diegous1-phoenix-vibe-coding";

    let nodeConnector = null;

    /**
     * Collect current editor context: file path, selection, language, and built context string (project tree + selected files).
     */
    async function getEditorContext() {
        const editor = EditorManager.getActiveEditor();
        const doc = editor && editor.document;
        const file = doc && doc.file;
        const fullPath = file && file.fullPath;

        let selectedText = "";
        let language = "text";
        if (editor) {
            selectedText = editor.getSelectedText() || "";
            const lang = editor.getLanguageForPosition && editor.getLanguageForPosition(editor.getCursorPos());
            if (lang && lang.name) language = lang.name;
        }

        let projectTree = "";
        let additionalContext = "";
        try {
            projectTree = await Scanner.generateFileTree();
            additionalContext = await ContextManager.buildContext();
        } catch (e) {
            console.warn("[Vibe Coding] buildContext failed:", e);
        }

        return {
            fullPath: fullPath || "",
            selectedText,
            language,
            projectTree,
            additionalContext
        };
    }

    function handleAskAI() {
        getEditorContext().then(function (context) {
            Panel.show({
                selectedText: context.selectedText,
                language: context.language,
                projectTree: context.projectTree,
                additionalContext: context.additionalContext
            });
        }).catch(function (err) {
            console.error("[Vibe Coding] getEditorContext failed:", err);
            Panel.show({});
        });
    }

    function handleAddFileToContext() {
        const Selector = require("context/selector");
        Selector.show(ContextManager).then(function (result) {
            if (result && (result.added > 0 || result.skipped > 0)) {
                const msg = result.added > 0
                    ? "Added " + result.added + " file(s) to context."
                    : "No new files added (some may have been skipped).";
                if (typeof brackets.getModule === "function") {
                    const DefaultDialogs = brackets.getModule("widgets/DefaultDialogs");
                    const Dialogs = brackets.getModule("widgets/Dialogs");
                    if (DefaultDialogs && Dialogs) {
                        Dialogs.showModalDialog(DefaultDialogs.DIALOG_ID_INFO, "Context", msg);
                    }
                }
                console.log("[Vibe Coding]", msg);
            }
        }).catch(function (err) {
            console.error("[Vibe Coding] Selector.show failed:", err);
        });
    }

    function handleAddCurrentFileToContext() {
        const editor = EditorManager.getActiveEditor();
        const doc = editor && editor.document;
        const file = doc && doc.file;
        const fullPath = file && file.fullPath;
        if (!fullPath) {
            console.warn("[Vibe Coding] No file open.");
            return;
        }
        ContextManager.addFile(fullPath).then(function (result) {
            if (result.added) {
                console.log("[Vibe Coding] Added to context:", fullPath);
            } else {
                console.warn("[Vibe Coding] File not added (already in context or skipped):", fullPath);
            }
        }).catch(function (err) {
            console.error("[Vibe Coding] addFile failed:", err);
        });
    }

    function handleRefactor() {
        getEditorContext().then(function (context) {
            if (!context.selectedText || !context.selectedText.trim()) {
                console.warn("[Vibe Coding] Refactor: no selection.");
                return;
            }
            Panel.show({
                selectedText: context.selectedText,
                language: context.language,
                projectTree: context.projectTree,
                additionalContext: context.additionalContext,
                refactorMode: true
            });
        }).catch(function (err) {
            console.error("[Vibe Coding] getEditorContext failed:", err);
        });
    }

    // ─── Command registration ───────────────────────────────────────────────────

    CommandManager.register("Ask AI", COMMAND_ASK_AI, handleAskAI);
    CommandManager.register("Add File to Context", COMMAND_ADD_FILE, handleAddFileToContext);
    CommandManager.register("Add Current File to Context", COMMAND_ADD_CURRENT_FILE, handleAddCurrentFileToContext);
    CommandManager.register("Refactor Selection", COMMAND_REFACTOR, handleRefactor);

    const viewMenu = Menus.getMenu(Menus.AppMenuBar.VIEW_MENU);
    if (viewMenu) {
        viewMenu.addMenuItem(COMMAND_ASK_AI, "Ctrl-I");
    }

    const editMenu = Menus.getMenu(Menus.AppMenuBar.EDIT_MENU);
    if (editMenu) {
        editMenu.addMenuItem(COMMAND_ADD_CURRENT_FILE);
        editMenu.addMenuItem(COMMAND_ADD_FILE);
        editMenu.addMenuItem(COMMAND_REFACTOR, "Ctrl-Shift-R");
    }

    // ─── Init: Node connector (desktop) ─────────────────────────────────────────

    AppInit.appReady(function () {
        console.log("[Vibe Coding] Extension loaded. Use Ctrl+I for Ask AI.");

        if (typeof Phoenix !== "undefined" && Phoenix.isNativeApp && NodeConnector) {
            try {
                nodeConnector = NodeConnector.createNodeConnector(NODE_CONNECTOR_ID, exports);
            } catch (e) {
                console.warn("[Vibe Coding] Node connector not available (browser?).", e);
            }
        }
    });
});
