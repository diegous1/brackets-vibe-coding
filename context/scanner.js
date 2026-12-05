/**
 * Project File Scanner
 * Scans the project tree respecting .gitignore rules.
 * Provides isMinified(), generateFileTree(), shouldIgnore() and scanProjectFiles().
 */
define(function (require, exports, module) {
    "use strict";

    const FileSystem = brackets.getModule("filesystem/FileSystem");
    const ProjectManager = brackets.getModule("project/ProjectManager");

    // Default patterns to always ignore (even without .gitignore)
    const DEFAULT_IGNORE_PATTERNS = [
        "node_modules",
        ".git",
        ".svn",
        ".hg",
        "dist",
        "build",
        ".DS_Store",
        "*.min.js",
        "*.min.css",
        "*.map",
        "*.lock",
        "package-lock.json",
        "yarn.lock",
        ".nyc_output"
    ];

    // Extensions considered as binary/non-useful for LLM context
    const BINARY_EXTENSIONS = [
        ".png", ".jpg", ".jpeg", ".gif", ".bmp", ".ico", ".svg",
        ".mp3", ".mp4", ".wav", ".ogg", ".webm",
        ".zip", ".tar", ".gz", ".rar", ".7z",
        ".pdf", ".doc", ".docx", ".xls", ".xlsx",
        ".exe", ".dll", ".so", ".dylib",
        ".ttf", ".woff", ".woff2", ".eot",
        ".bin", ".dat"
    ];

    class ProjectScanner {
        constructor() {
            this._gitignorePatterns = [];
            this._projectRoot = null;
            this._loaded = false;
        }

        async load() {
            const projectRoot = ProjectManager.getProjectRoot();
            if (!projectRoot) return;
            
            const rootPath = projectRoot.fullPath;
            if (rootPath !== this._projectRoot) {
                this._gitignorePatterns = [];
                this._projectRoot = rootPath;
                this._loaded = false;
            }

            if (this._loaded) return;

            try {
                const content = await this._readFile(rootPath + ".gitignore");
                this._gitignorePatterns = this._parseGitignore(content);
            } catch (e) {
                this._gitignorePatterns = [];
            }
            this._loaded = true;
        }

        /**
         * Checks if a file is minified based on content or extension.
         */
        isMinified(content, filePath) {
            if (filePath && filePath.endsWith(".min.js")) return true;
            if (!content) return false;
            
            const lines = content.split("\n");
            const avgLineLength = content.length / lines.length;
            const spaceCount = (content.match(/ /g) || []).length;
            const spaceRatio = spaceCount / content.length;

            // Large content, very long lines, or low space density
            return content.length > 10240 && avgLineLength > 200 && spaceRatio < 0.1;
        }

        shouldIgnore(filePath) {
            const normalized = filePath.replace(/\\/g, "/");
            const ext = this._getExtension(normalized);
            if (BINARY_EXTENSIONS.includes(ext)) return true;

            for (const pattern of DEFAULT_IGNORE_PATTERNS) {
                if (this._matchPattern(normalized, pattern)) return true;
            }

            for (const pattern of this._gitignorePatterns) {
                if (this._matchPattern(normalized, pattern)) return true;
            }

            return false;
        }

        async scanProjectFiles(maxFiles = 100, canRead = () => true) {
            await this.load();
            const projectRoot = ProjectManager.getProjectRoot();
            if (!projectRoot) return [];

            const files = [];
            await this._scanRecursive(projectRoot.fullPath, files, maxFiles, canRead);
            return files;
        }

        async _scanRecursive(dirPath, accumulator, limit, canRead) {
            if (accumulator.length >= limit) return;

            const entries = await this._readDirectory(dirPath);
            for (const entry of entries) {
                if (accumulator.length >= limit) break;
                
                const path = entry.fullPath;
                if (this.shouldIgnore(path)) continue;

                if (entry.isDirectory) {
                    await this._scanRecursive(path, accumulator, limit, canRead);
                } else if (canRead(path)) {
                    const content = await this._readFile(path);
                    if (!this.isMinified(content, path)) {
                        accumulator.push({ path, content });
                    }
                }
            }
        }

        async generateFileTree(maxDepth = 4) {
            const projectRoot = ProjectManager.getProjectRoot();
            if (!projectRoot) return "No project open.";

            let tree = projectRoot.name + "/\n";
            tree += await this._buildTreeString(projectRoot.fullPath, "", 0, maxDepth);
            return tree;
        }

        async _buildTreeString(dirPath, indent, depth, maxDepth) {
            if (depth >= maxDepth) return "";

            let result = "";
            const entries = await this._readDirectory(dirPath);
            entries.sort((a, b) => (b.isDirectory - a.isDirectory) || a.name.localeCompare(b.name));

            const visible = entries.filter(e => !this.shouldIgnore(e.fullPath));

            for (let i = 0; i < visible.length; i++) {
                const entry = visible[i];
                const isLast = i === visible.length - 1;
                const connector = isLast ? "└── " : "├── ";
                const dirIcon = entry.isDirectory ? "📁 " : "";

                result += indent + connector + dirIcon + entry.name + "\n";

                if (entry.isDirectory) {
                    const nextIndent = indent + (isLast ? "    " : "│   ");
                    result += await this._buildTreeString(entry.fullPath, nextIndent, depth + 1, maxDepth);
                }
            }
            return result;
        }

        _parseGitignore(content) {
            return content.split("\n")
                .map(line => line.trim())
                .filter(line => line && !line.startsWith("#"));
        }

        _matchPattern(path, pattern) {
            const regexStr = pattern
                .replace(/[.+^${}()|[\]\\]/g, "\\$&")
                .replace(/\*\*/g, ".*")
                .replace(/\*/g, "[^/]*");
            const regex = new RegExp(`(^|/)${regexStr}(/|$)`);
            return regex.test(path);
        }

        _getExtension(path) {
            const lastDot = path.lastIndexOf(".");
            return lastDot !== -1 ? path.substring(lastDot).toLowerCase() : "";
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

        _readDirectory(path) {
            return new Promise((resolve) => {
                const dir = FileSystem.getDirectoryForPath(path);
                dir.getContents((err, contents) => {
                    if (err || !contents) resolve([]);
                    else resolve(contents);
                });
            });
        }
    }

    module.exports = new ProjectScanner();
});
