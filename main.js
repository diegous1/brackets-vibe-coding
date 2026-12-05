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

    const ContextManager = require("context/manager");
    const ProjectManager = brackets.getModule("project/ProjectManager");
    const Panel = require("ui/panel");

    const COMMAND_ASK_AI = "vibe-coding.askAI";
    const COMMAND_ADD_FILE = "vibe-coding.addFileToContext";
    const COMMAND_ADD_CURRENT_FILE = "vibe-coding.addCurrentFileToContext";
    const COMMAND_REFACTOR = "vibe-coding.refactor";
    ProjectManager.on("projectClose", () => {
        Panel.reset();
    });

    /**
     * Collect the current editor selection and language.
     */
    async function getEditorContext() {
        const editor = EditorManager.getActiveEditor();
        const doc = editor && editor.document;
        const file = doc && doc.file;
        const fullPath = file && file.fullPath;

        let selectedText = "";
        let language = "text";
        if (editor && fullPath && ContextManager.canAttach(fullPath)) {
            selectedText = editor.getSelectedText() || "";
            const lang = editor.getLanguageForPosition && editor.getLanguageForPosition(editor.getCursorPos());
            if (lang && lang.name) language = lang.name;
        }

        return {
            fullPath: fullPath || "",
            selectedText,
            language
        };
    }

    function handleAskAI() {
        getEditorContext().then(function (context) {
            Panel.show({
                selectedText: context.selectedText,
                language: context.language
            });
        }).catch(function (err) {
            console.error("[Vibe Coding] getEditorContext failed:", err);
            Panel.show({});
        });
    }

    function handleAddFileToContext() {
        const Selector = require("context/selector");
        Selector.show(ContextManager).then(function (result) {
            Panel.refreshContext();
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
            Panel.refreshContext();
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
        viewMenu.addMenuItem(COMMAND_ASK_AI, "Shift-Alt-Cmd-0");
    }

    const editMenu = Menus.getMenu(Menus.AppMenuBar.EDIT_MENU);
    if (editMenu) {
        editMenu.addMenuItem(COMMAND_ADD_CURRENT_FILE);
        editMenu.addMenuItem(COMMAND_ADD_FILE);
        editMenu.addMenuItem(COMMAND_REFACTOR);
    }

    // ─── Init: Node connector (desktop) ─────────────────────────────────────────

    AppInit.appReady(function () {
        console.log("[Vibe Coding] Extension loaded. Use Shift+Alt+Cmd+0 for Ask AI.");

        // ─── Toolbar icon ──────────────────────────────────────────────────────
        var ICON_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">' +
            '<rect x="2" y="2" width="15" height="15" rx="3" ry="3"/>' +
            '<path d="M5.5 13 L8 7 L10.5 13"/>' +
            '<line x1="6.4" y1="11" x2="9.6" y2="11"/>' +
            '<line x1="13" y1="7" x2="13" y2="13"/>' +
            '<path d="M20 17.5 L20.6 19.4 L22.5 20 L20.6 20.6 L20 22.5 L19.4 20.6 L17.5 20 L19.4 19.4 Z"/>' +
        '</svg>';

        var $btn = $('<a id="vibe-toolbar-btn" href="#" title="Vibe Coding AI (Shift+Opt+Cmd+0)">' + ICON_SVG + '</a>');
        $btn.on("click", function (e) {
            e.preventDefault();
            if (Panel.isVisible()) Panel.hide();
            else handleAskAI();
        });

        var $after = $("#toolbar-extension-manager");
        if ($after.length) {
            $after.after($btn);
        } else {
            $("#plugin-icons-bar .buttons").append($btn);
        }
    });
});
