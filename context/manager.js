/**
 * Multi-File Context Manager (v2)
 * Manages file selection, indexing, and context building for LLM interactions.
 *
 * Integrates with:
 *   - context/scanner  (ProjectScanner) for .gitignore-aware file listing
 *   - context/selector (FileSelector)   for the interactive file-picker UI
 */
define(function (require, exports, module) {
    "use strict";

    const FileSystem     = brackets.getModule("filesystem/FileSystem");
    const ProjectManager = brackets.getModule("project/ProjectManager");

    // Lazy-loaded siblings to avoid circular deps at startup
    let _scanner  = null;
    let _selector = null;

    function _getScanner() {
        if (!_scanner) _scanner = require("context/scanner");
        return _scanner;
    }

    function _getSelector() {
        if (!_selector) _selector = require("context/selector");
        return _selector;
    }

    // Maximum context size in tokens (approximate)
    const MAX_CONTEXT_TOKENS = 8000;
    const CHARS_PER_TOKEN    = 4; // Rough estimate
    const MAX_CONTEXT_CHARS  = MAX_CONTEXT_TOKENS * CHARS_PER_TOKEN;

    class ContextManager {
        constructor() {
            /** @type {string[]} Ordered list of selected file paths */
            this.selectedFiles = [];
            /** @type {Map<string, string>} filePath -> content */
            this.fileContents  = new Map();
            /** @type {Function[]} onChange callbacks */
            this.listeners     = [];
        }

        // ─── File CRUD ─────────────────────────────────────────────────────────

        /**
         * Add a file to the context.
         * Uses scanner.shouldIgnore() to reject binary / ignored files.
         * @param {string} filePath
         * @returns {Promise<{success: boolean, error?: string}>}
         */
        async addFile(filePath) {
            if (this.selectedFiles.includes(filePath)) {
                return { success: false, error: "File already in context" };
            }

            // Reject files the scanner considers non-useful
            if (_getScanner().shouldIgnore(filePath)) {
                return { success: false, error: "File type or path is ignored" };
            }

            try {
                const content = await this._readFile(filePath);
                this.fileContents.set(filePath, content);
                this.selectedFiles.push(filePath);
                this._notifyChange();
                return { success: true };
            } catch (error) {
                return { success: false, error: error.message };
            }
        }

        /**
         * Remove a file from the context.
         * @param {string} filePath
         * @returns {boolean}
         */
        removeFile(filePath) {
            const index = this.selectedFiles.indexOf(filePath);
            if (index > -1) {
                this.selectedFiles.splice(index, 1);
                this.fileContents.delete(filePath);
                this._notifyChange();
                return true;
            }
            return false;
        }

        /**
         * Clear all files from context.
         */
        clearAll() {
            this.selectedFiles = [];
            this.fileContents.clear();
            this._notifyChange();
        }

        /**
         * Get all file paths currently in context.
         * @returns {string[]}
         */
        getFiles() {
            return [...this.selectedFiles];
        }

        // ─── Context builders ───────────────────────────────────────────────────

        /**
         * Build the context string to be injected into LLM prompts.
         * Truncates gracefully when the total would exceed MAX_CONTEXT_CHARS.
         * @returns {string}
         */
        buildContext() {
            let context    = "";
            let totalChars = 0;

            for (const filePath of this.selectedFiles) {
                const content = this.fileContents.get(filePath);
                if (!content) continue;

                const relativePath = this._getRelativePath(filePath);
                const fileContext  = `\n\n--- File: ${relativePath} ---\n${content}\n`;

                if (totalChars + fileContext.length > MAX_CONTEXT_CHARS) {
                    const remaining = MAX_CONTEXT_CHARS - totalChars;
                    if (remaining > 100) {
                        context += fileContext.substring(0, remaining) + "\n... [truncated]";
                    }
                    break;
                }

                context    += fileContext;
                totalChars += fileContext.length;
            }

            return context;
        }

        /**
         * Context statistics for display in the UI.
         * @returns {{fileCount, charCount, estimatedTokens, maxTokens, percentage}}
         */
        getStats() {
            const context = this.buildContext();
            return {
                fileCount:       this.selectedFiles.length,
                charCount:       context.length,
                estimatedTokens: Math.ceil(context.length / CHARS_PER_TOKEN),
                maxTokens:       MAX_CONTEXT_TOKENS,
                percentage:      Math.round((context.length / MAX_CONTEXT_CHARS) * 100)
            };
        }

        // ─── Convenience actions ────────────────────────────────────────────────

        /**
         * Add the currently active editor file to context.
         * @returns {Promise<{success: boolean, error?: string}>}
         */
        async addCurrentFile() {
            const currentDoc = brackets.getModule("document/DocumentManager").getCurrentDocument();
            if (currentDoc) {
                return await this.addFile(currentDoc.file.fullPath);
            }
            return { success: false, error: "No active file" };
        }

        /**
         * Open the project file-picker dialog and batch-add selected files.
         * Delegates to context/selector which uses context/scanner internally.
         * @returns {Promise<{added: number, skipped: number}>}
         */
        async showFilePicker() {
            return _getSelector().show(this);
        }

        /**
         * Reload the content of all files currently in context.
         * Useful after external edits.
         * @returns {Promise<void>}
         */
        async refreshAll() {
            const paths = [...this.selectedFiles];
            for (const filePath of paths) {
                try {
                    const content = await this._readFile(filePath);
                    this.fileContents.set(filePath, content);
                } catch (e) {
                    // File may have been deleted; remove from context
                    this.removeFile(filePath);
                }
            }
            this._notifyChange();
        }

        // ─── Listeners ───────────────────────────────────────────────────────────

        /**
         * Register a callback invoked whenever the context changes.
         * Callback receives the current stats object.
         * @param {Function} callback
         */
        onChange(callback) {
            this.listeners.push(callback);
        }

        // ─── Private helpers ─────────────────────────────────────────────────

        /**
         * @param {string} filePath
         * @returns {Promise<string>}
         */
        _readFile(filePath) {
            return new Promise((resolve, reject) => {
                const file = FileSystem.getFileForPath(filePath);
                file.read((err, content) => {
                    if (err) reject(new Error(`Failed to read file: ${err}`));
                    else     resolve(content);
                });
            });
        }

        /**
         * @param {string} filePath
         * @returns {string}
         */
        _getRelativePath(filePath) {
            const projectRoot = ProjectManager.getProjectRoot();
            if (projectRoot) {
                return filePath.replace(projectRoot.fullPath, "");
            }
            return filePath.split("/").pop();
        }

        /**
         * Fire all registered onChange listeners.
         */
        _notifyChange() {
            const stats = this.getStats();
            this.listeners.forEach(callback => {
                try {
                    callback(stats);
                } catch (e) {
                    console.error("[VibeCoding] Error in context change listener:", e);
                }
            });
        }
    }

    // Export singleton instance
    module.exports = new ContextManager();
});
