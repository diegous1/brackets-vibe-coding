/**
 * Agent Apply Engine
 * Writes, creates, or deletes files via Phoenix Code's FileSystem API.
 * Deletions require explicit confirmation from the UI (no alert() used —
 * the panel handles the confirmation flow inline).
 *
 * Public API:
 *   applyBlock(block, projectRoot)      -> Promise<{success, action, filepath, error?}>
 *   applyAll(blocks, projectRoot)       -> Promise<{applied, failed}>
 *   resolveAbsolutePath(filepath, root) -> string
 */
define(function (require, exports, module) {
    "use strict";

    const FileSystem   = brackets.getModule("filesystem/FileSystem");
    const ProjectManager = brackets.getModule("project/ProjectManager");

    // ─── Path helpers ────────────────────────────────────────────────────────

    /**
     * Resolve a possibly-relative filepath against the project root.
     * If the path already starts with "/" it is returned as-is.
     *
     * @param {string} filepath    - Relative or absolute path from the LLM block
     * @param {string} [projectRoot] - Override; defaults to current project root
     * @returns {string} Absolute path with trailing slash for directories
     */
    function resolveAbsolutePath(filepath, projectRoot) {
        if (filepath.startsWith("/")) return filepath;
        const root = (projectRoot || ProjectManager.getProjectRoot().fullPath).replace(/\/$/, "");
        return root + "/" + filepath;
    }

    // ─── Single-block apply ──────────────────────────────────────────────────

    /**
     * Apply a single parsed file block (create/update or delete).
     * Deletion only proceeds when block.delete is true AND the caller has
     * already obtained user confirmation (handled by ui/panel.js).
     *
     * @param {{filepath: string, content: string, delete: boolean}} block
     * @param {string} [projectRoot]
     * @returns {Promise<{success: boolean, action: string, filepath: string, error?: string}>}
     */
    function applyBlock(block, projectRoot) {
        return new Promise(function (resolve) {
            const absPath = resolveAbsolutePath(block.filepath, projectRoot);

            if (block.delete) {
                // Delete path
                const entry = FileSystem.getFileForPath(absPath);
                entry.unlink(function (err) {
                    if (err) {
                        resolve({ success: false, action: "deleted", filepath: block.filepath, error: err.toString() });
                    } else {
                        resolve({ success: true, action: "deleted", filepath: block.filepath });
                    }
                });
                return;
            }

            // Create or overwrite the file, ensuring parent directories exist
            _ensureParentDirs(absPath, function (dirErr) {
                if (dirErr) {
                    resolve({ success: false, action: "created", filepath: block.filepath, error: dirErr.toString() });
                    return;
                }

                const file = FileSystem.getFileForPath(absPath);
                file.exists(function (existsErr, exists) {
                    const action = exists ? "updated" : "created";
                    file.write(block.content, function (writeErr) {
                        if (writeErr) {
                            resolve({ success: false, action, filepath: block.filepath, error: writeErr.toString() });
                        } else {
                            resolve({ success: true, action, filepath: block.filepath });
                        }
                    });
                });
            });
        });
    }

    /**
     * Apply all parsed file blocks sequentially.
     * Skips delete blocks — those must be approved individually by the UI.
     *
     * @param {Array<{filepath, content, delete}>} blocks
     * @param {string} [projectRoot]
     * @returns {Promise<{applied: Array, failed: Array}>}
     */
    async function applyAll(blocks, projectRoot) {
        const applied = [];
        const failed  = [];

        for (const block of blocks) {
            if (block.delete) {
                // Deletions are skipped in bulk-apply; UI must confirm individually
                continue;
            }
            const result = await applyBlock(block, projectRoot);
            if (result.success) {
                applied.push(result);
            } else {
                failed.push(result);
            }
        }

        return { applied, failed };
    }

    // ─── Internal helpers ────────────────────────────────────────────────────

    /**
     * Ensure that every directory in the path leading to absFilePath exists.
     * Creates directories recursively if needed.
     * @param {string}   absFilePath
     * @param {function} callback  - (err) -> void
     * @private
     */
    function _ensureParentDirs(absFilePath, callback) {
        const segments = absFilePath.split("/");
        segments.pop(); // remove filename
        const dirPath = segments.join("/") + "/";

        const dir = FileSystem.getDirectoryForPath(dirPath);
        dir.exists(function (err, exists) {
            if (exists) {
                callback(null);
                return;
            }
            // Create directory tree
            dir.create(function (createErr) {
                callback(createErr || null);
            });
        });
    }

    module.exports = { applyBlock, applyAll, resolveAbsolutePath };
});
