/**
 * Context File Selector
 * Modal dialog that lists project files (via ProjectScanner) and lets the user
 * pick which files to add to the LLM context (via ContextManager).
 *
 * Public API:
 *   show(contextManager) -> Promise<{added: number, skipped: number}>
 */
define(function (require, exports, module) {
    "use strict";

    const ProjectManager = brackets.getModule("project/ProjectManager");
    const Dialogs        = brackets.getModule("widgets/Dialogs");
    const Scanner        = require("context/scanner");

    // ─── Templates ──────────────────────────────────────────────────────────────

    /**
     * Build the inner HTML for the file-picker dialog.
     * @param {string[]} filePaths - Absolute file paths
     * @param {string}   projectRoot - Project root path for display
     * @returns {string}
     */
    function _buildDialogHTML(filePaths, projectRoot) {
        const rows = filePaths.map(function (fp) {
            const rel = fp.replace(projectRoot, "");
            return (
                `<label class="vibe-selector-row" title="${_escapeHTML(fp)}">` +
                `<input type="checkbox" class="vibe-selector-check" value="${_escapeHTML(fp)}"> ` +
                `<span class="vibe-selector-path">${_escapeHTML(rel)}</span>` +
                `</label>`
            );
        }).join("");

        return (
            `<div class="vibe-file-selector">` +
            `<div class="vibe-selector-toolbar">` +
            `<input type="text" class="vibe-selector-search" placeholder="Filter files...">` +
            `<button class="vibe-selector-all">Select all</button>` +
            `<button class="vibe-selector-none">Clear</button>` +
            `</div>` +
            `<div class="vibe-selector-list">` +
            (rows.length ? rows : `<p class="vibe-selector-empty">No files found.</p>`) +
            `</div>` +
            `</div>`
        );
    }

    /**
     * Minimal HTML escaping to prevent XSS in file names.
     * @param {string} str
     * @returns {string}
     */
    function _escapeHTML(str) {
        return String(str)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;");
    }

    // ─── Wire up interactive behaviour inside the dialog ────────────────────────

    /**
     * Attach search filter + select-all / clear button handlers.
     * @param {HTMLElement} dialogEl
     */
    function _wireDialogBehavior(dialogEl) {
        const searchInput = dialogEl.querySelector(".vibe-selector-search");
        const allBtn      = dialogEl.querySelector(".vibe-selector-all");
        const noneBtn     = dialogEl.querySelector(".vibe-selector-none");
        const listEl      = dialogEl.querySelector(".vibe-selector-list");

        // Live search filter
        if (searchInput) {
            searchInput.addEventListener("input", function () {
                const query = searchInput.value.toLowerCase();
                const rows  = listEl.querySelectorAll(".vibe-selector-row");
                rows.forEach(function (row) {
                    const text = row.textContent.toLowerCase();
                    row.style.display = text.includes(query) ? "" : "none";
                });
            });
        }

        // Select all visible
        if (allBtn) {
            allBtn.addEventListener("click", function () {
                listEl.querySelectorAll(".vibe-selector-check").forEach(function (cb) {
                    if (cb.closest(".vibe-selector-row").style.display !== "none") {
                        cb.checked = true;
                    }
                });
            });
        }

        // Clear all
        if (noneBtn) {
            noneBtn.addEventListener("click", function () {
                listEl.querySelectorAll(".vibe-selector-check").forEach(function (cb) {
                    cb.checked = false;
                });
            });
        }
    }

    // ─── Public API ─────────────────────────────────────────────────────────────

    /**
     * Open the file-picker modal and add selected files to contextManager.
     *
     * @param {object} contextManager - Instance of context/manager (ContextManager)
     * @returns {Promise<{added: number, skipped: number}>}
     */
    async function show(contextManager) {
        const projectRoot = ProjectManager.getProjectRoot();
        if (!projectRoot) {
            return { added: 0, skipped: 0 };
        }

        const rootPath = projectRoot.fullPath;

        // Gather project files (scanner respects .gitignore)
        let filePaths = [];
        try {
            const files = await Scanner.scanProjectFiles(300, path => contextManager.canAttach(path));
            filePaths = files.map(f => f.path);
        } catch (e) {
            console.error("[VibeCoding] FileSelector: error scanning project", e);
            return { added: 0, skipped: 0 };
        }

        // Already-selected files in context (grey them out / pre-check)
        const alreadyInContext = (contextManager.getFiles && contextManager.getFiles()) || [];

        // Build dialog HTML
        const bodyHTML = _buildDialogHTML(filePaths, rootPath);

        // Open Brackets/Phoenix dialog
        const dialog = Dialogs.showModalDialog(
            "vibe-file-selector-dlg",          // dialog id (CSS class hook)
            "Add Files to Context",             // title
            bodyHTML,                           // body
            [
                { className: Dialogs.DIALOG_BTN_CLASS_PRIMARY, id: Dialogs.DIALOG_BTN_OK,     text: "Add Selected" },
                { className: Dialogs.DIALOG_BTN_CLASS_NORMAL,  id: Dialogs.DIALOG_BTN_CANCEL, text: "Cancel" }
            ]
        );

        // Wire up interactivity after DOM is present
        const dialogEl = dialog.getElement()[0];
        _wireDialogBehavior(dialogEl);

        // Pre-check files already in context
        alreadyInContext.forEach(function (fp) {
            const cb = dialogEl.querySelector(`.vibe-selector-check[value="${CSS.escape(fp)}"]`);
            if (cb) cb.checked = true;
        });

        // Wait for user action
        const buttonId = await dialog.getPromise();

        if (ProjectManager.getProjectRoot()?.fullPath !== rootPath || buttonId !== Dialogs.DIALOG_BTN_OK) {
            return { added: 0, skipped: 0 };
        }

        // Collect checked files
        const checked = Array.from(
            dialogEl.querySelectorAll(".vibe-selector-check:checked")
        ).map(function (cb) { return cb.value; });

        alreadyInContext.filter(path => filePaths.includes(path) && !checked.includes(path))
            .forEach(path => contextManager.removeFile(path));

        // Add to context
        let added   = 0;
        let skipped = 0;

        for (const fp of checked) {
            try {
                const result = await contextManager.addFile(fp);
                if (result && result.added) {
                    added++;
                } else {
                    skipped++;
                }
            } catch (e) {
                skipped++;
                console.warn("[VibeCoding] FileSelector: could not add file", fp, e);
            }
        }

        return { added, skipped };
    }

    module.exports = { show };
});
