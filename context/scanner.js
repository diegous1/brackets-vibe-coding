/**
 * Project File Scanner
 * Scans the project tree respecting .gitignore rules.
 * Provides shouldIgnore(filePath) and getProjectFiles() for context-aware file selection.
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
        "yarn.lock"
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
            /** @type {string[]} Raw lines from .gitignore */
            this._gitignorePatterns = [];
            /** @type {string|null} Project root path cached */
            this._projectRoot = null;
            /** @type {boolean} Whether gitignore has been loaded for current project */
            this._loaded = false;
        }

        /**
         * Load and parse the project's .gitignore file.
         * Must be called before shouldIgnore / getProjectFiles.
         * @returns {Promise<void>}
         */
        async load() {
            const projectRoot = ProjectManager.getProjectRoot();
            if (!projectRoot) {
                this._gitignorePatterns = [];
                this._loaded = true;
                return;
            }

            const rootPath = projectRoot.fullPath;

            // Reset if project changed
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
                // .gitignore not found or unreadable — proceed with defaults only
                this._gitignorePatterns = [];
            }

            this._loaded = true;
        }

        /**
         * Determine whether a given file path should be ignored.
         * Checks default patterns, binary extensions, and .gitignore rules.
         * @param {string} filePath - Absolute or project-relative path
         * @returns {boolean}
         */
        shouldIgnore(filePath) {
            const normalized = filePath.replace(/\\/g, "/");

            // Check binary extension
            const ext = this._getExtension(normalized);
            if (BINARY_EXTENSIONS.includes(ext)) return true;

            // Check default patterns
            for (const pattern of DEFAULT_IGNORE_PATTERNS) {
                if (this._matchPattern(normalized, pattern)) return true;
            }

            // Check .gitignore patterns
            for (const pattern of this._gitignorePatterns) {
                if (this._matchPattern(normalized, pattern)) return true;
            }

            return false;
        }

        /**
         * Recursively scan the project and return all non-ignored file paths.
         * @param {number} [maxFiles=200] - Safety limit to avoid huge projects
         * @returns {Promise<string[]>} List of absolute file paths
         */
        async getProjectFiles(maxFiles = 200) {
            await this.load();

            const projectRoot = ProjectManager.getProjectRoot();
            if (!projectRoot) return [];

            const files = [];
            await this._scanDirectory(projectRoot.fullPath, files, maxFiles);
            return files;
        }

        /**
         * Force reload of .gitignore (e.g., after project switch)
         */
        invalidate() {
            this._loaded = false;
            this._gitignorePatterns = [];
            this._projectRoot = null;
        }

        // ─── Private Helpers ────────────────────────────────────────────────────

        /**
         * Recursively scan a directory, collecting file paths.
         * @param {string} dirPath
         * @param {string[]} accumulator
         * @param {number} maxFiles
         * @returns {Promise<void>}
         */
        async _scanDirectory(dirPath, accumulator, maxFiles) {
            if (accumulator.length >= maxFiles) return;

            const entries = await this._readDirectory(dirPath);

            for (const entry of entries) {
                if (accumulator.length >= maxFiles) break;

                const entryPath = entry.fullPath || (dirPath + entry.name + (entry.isDirectory ? "/" : ""));

                if (this.shouldIgnore(entryPath)) continue;

                if (entry.isDirectory) {
                    await this._scanDirectory(entryPath, accumulator, maxFiles);
                } else {
                    accumulator.push(entryPath);
                }
            }
        }

        /**
         * Parse a .gitignore file content into pattern strings.
         * Strips comments and blank lines.
         * @param {string} content
         * @returns {string[]}
         */
        _parseGitignore(content) {
            return content
                .split("\n")
                .map(line => line.trim())
                .filter(line => line && !line.startsWith("#"));
        }

        /**
         * Match a file path against a single gitignore-style pattern.
         * Supports:
         *   - Glob wildcards: * (single segment) and ** (multi-segment)
         *   - Directory suffix: pattern ending with /
         *   - Negation patterns (!) are skipped (not supported)
         * @param {string} filePath
         * @param {string} pattern
         * @returns {boolean}
         */
        _matchPattern(filePath, pattern) {
            // Skip negation patterns
            if (pattern.startsWith("!")) return false;

            // Strip trailing slash (directory marker) — still match on path segment
            const cleanPattern = pattern.replace(/\/$/, "");

            // Convert glob to regex
            const regexStr = cleanPattern
                .replace(/[.+^${}()|[\]\\]/g, "\\$&") // escape special regex chars
                .replace(/\*\*/g, "__DOUBLE_STAR__")
                .replace(/\*/g, "[^/]*")
                .replace(/__DOUBLE_STAR__/g, ".*");

            // Match anywhere in the path (handles both absolute and relative)
            try {
                const regex = new RegExp(`(^|/)${regexStr}(/|$)`);
                return regex.test(filePath);
            } catch (e) {
                return false;
            }
        }

        /**
         * Get the lowercase extension of a file path.
         * @param {string} filePath
         * @returns {string} e.g. ".js"
         */
        _getExtension(filePath) {
            const lastDot = filePath.lastIndexOf(".");
            const lastSlash = Math.max(filePath.lastIndexOf("/"), filePath.lastIndexOf("\\"));
            if (lastDot > lastSlash && lastDot !== -1) {
                return filePath.substring(lastDot).toLowerCase();
            }
            return "";
        }

        /**
         * Read a file and return its text content.
         * @param {string} filePath
         * @returns {Promise<string>}
         */
        _readFile(filePath) {
            return new Promise((resolve, reject) => {
                const file = FileSystem.getFileForPath(filePath);
                file.read((err, content) => {
                    if (err) reject(new Error(`Cannot read ${filePath}: ${err}`));
                    else resolve(content);
                });
            });
        }

        /**
         * Read directory entries.
         * @param {string} dirPath
         * @returns {Promise<Array>}
         */
        _readDirectory(dirPath) {
            return new Promise((resolve) => {
                const dir = FileSystem.getDirectoryForPath(dirPath);
                dir.getContents((err, contents) => {
                    if (err || !contents) resolve([]);
                    else resolve(contents);
                });
            });
        }
    }

    // Export singleton — same pattern as context/manager.js
    module.exports = new ProjectScanner();
});
