/**
 * Multi-File Context Manager (v2)
 */
define(function (require, exports, module) {
    "use strict";

    const FileSystem = brackets.getModule("filesystem/FileSystem");
    const ProjectManager = brackets.getModule("project/ProjectManager");
    
    function rootPath() {
        return ProjectManager.getProjectRoot()?.fullPath?.replace(/\/$/, "") || "";
    }

    function canAttach(path, root) {
        return root && path.startsWith(root + "/") &&
            !path.slice(root.length + 1).split("/").some(part =>
                part.startsWith(".") || /^(id_rsa|id_ed25519|credentials|secrets?)([._-]|$)|\.(pem|key|p12|pfx)$/i.test(part));
    }

    let _scanner = null;
    function _getScanner() {
        if (!_scanner) _scanner = require("context/scanner");
        return _scanner;
    }

    class ContextManager {
        constructor() {
            this.selectedFiles = []; // Array of file paths
            this.fileContents = new Map();
            this.generation = 0; // path -> content
        }

        canAttach(filePath) {
            return Boolean(canAttach(filePath, rootPath()));
        }

        async addFile(filePath) {
            const root = rootPath();
            const generation = this.generation;
            if (!canAttach(filePath, root) || this.selectedFiles.includes(filePath)) return { added: false };

            try {
                const scanner = _getScanner();
                await scanner.load();
                if (scanner.shouldIgnore(filePath)) return { added: false };
                const content = await this._readFile(filePath);
                if (generation !== this.generation || root !== rootPath() || this.selectedFiles.includes(filePath)) return { added: false };

                if (scanner.isMinified(content, filePath)) {
                    console.warn("Skipping minified file:", filePath);
                    return { added: false };
                }

                this.selectedFiles.push(filePath);
                this.fileContents.set(filePath, content);
                return { added: true };
            } catch (e) {
                console.error("Error adding file to context:", e);
                return { added: false };
            }
        }

        getFiles() {
            return this.selectedFiles.slice();
        }

        removeFile(filePath) {
            this.selectedFiles = this.selectedFiles.filter(p => p !== filePath);
            this.fileContents.delete(filePath);
        }

        clear() {
            this.selectedFiles = [];
            this.fileContents.clear();
            this.generation++;
        }

        /**
         * Builds the context string for selected files only.
         * The project tree is handled separately by main.js / getEditorContext().
         * @returns {Promise<string>} Empty string if no files are selected.
         */
        async buildContext() {
            if (this.selectedFiles.length === 0) return "";

            let context = "ADDITIONAL CONTEXT FILES:\n\n";
            for (const path of this.selectedFiles) {
                if (!canAttach(path, rootPath())) continue;
                const content = this.fileContents.get(path);
                const processedContent = this._chunkText(content);
                context += `FILE: ${path.slice(rootPath().length + 1)}\nCONTENT:\n${processedContent}\n\n---\n\n`;
            }
            return context;
        }

        /**
         * Chunks long text to preserve token limits.
         */
        _chunkText(content, maxWords = 300, stride = 100) {
            if (!content || content.length < 2000) return content;

            const words = content.split(/\s+/);
            if (words.length <= maxWords) return content;

            let chunks = [];
            for (let i = 0; i < 3 && (i * stride) < words.length; i++) {
                const start = i * stride;
                const end = start + maxWords;
                chunks.push(words.slice(start, end).join(" "));
            }

            return chunks.join("\n\n[...]\n\n") + "\n\n[Content truncated due to size]";
        }

        _readFile(path) {
            return new Promise((resolve, reject) => {
                const file = FileSystem.getFileForPath(path);
                file.read((err, content) => {
                    if (err) reject(err);
                    else resolve(content);
                });
            });
        }
    }

    module.exports = new ContextManager();
});
