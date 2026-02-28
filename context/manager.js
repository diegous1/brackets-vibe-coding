/**
 * Multi-File Context Manager (v2)
 */
define(function (require, exports, module) {
    "use strict";

    const FileSystem = brackets.getModule("filesystem/FileSystem");
    const ProjectManager = brackets.getModule("project/ProjectManager");
    
    let _scanner = null;
    function _getScanner() {
        if (!_scanner) _scanner = require("context/scanner");
        return _scanner;
    }

    class ContextManager {
        constructor() {
            this.selectedFiles = []; // Array of file paths
            this.fileContents = new Map(); // path -> content
        }

        async addFile(filePath) {
            if (this.selectedFiles.includes(filePath)) return { added: false };

            try {
                const scanner = _getScanner();
                const content = await this._readFile(filePath);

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
        }

        /**
         * Builds the context string including the project tree and selected files.
         */
        async buildContext() {
            const scanner = _getScanner();
            const tree = await scanner.generateFileTree();
            let context = `PROJECT STRUCTURE:
${tree}

---

`;

            for (const path of this.selectedFiles) {
                const content = this.fileContents.get(path);
                const processedContent = this._chunkText(content);
                context += `FILE: ${path}
CONTENT:
${processedContent}

---

`;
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

            return chunks.join("

[...]

") + "

[Content truncated due to size]";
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
