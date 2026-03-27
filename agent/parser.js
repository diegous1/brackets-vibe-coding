/**
 * Agent Parser
 * Extracts filepath+content blocks from LLM responses produced by the
 * code agent prompt template.
 *
 * Expected format in the LLM response:
 *
 *   // filepath: path/to/file.ext
 *   ```lang
 *   file content here
 *   ```
 *
 * One block per file. An empty block (or content equal to "// delete")
 * signals a deletion request.
 *
 * Public API:
 *   parseFileBlocks(responseText) -> [{filepath, content, lang, delete}]
 *   hasFileBlocks(responseText)   -> boolean
 */
define(function (require, exports, module) {
    "use strict";

    // Matches: // filepath: <path>\n```<lang>\n<content>\n```
    // The filepath comment may use forward or back slashes.
    const FILE_BLOCK_RE = /\/\/\s*filepath:\s*([^\n\r]+)[\r\n]+```(\w*)[\r\n]?([\s\S]*?)```/g;

    // Signals that the file should be deleted
    const DELETE_MARKERS = ["// delete", "// DELETE", "#delete", "DELETE"];

    /**
     * Parse all file blocks from an LLM response string.
     *
     * @param {string} responseText
     * @returns {Array<{filepath: string, content: string, lang: string, delete: boolean}>}
     */
    function parseFileBlocks(responseText) {
        if (!responseText) return [];

        const blocks = [];
        let match;

        // Reset regex state
        FILE_BLOCK_RE.lastIndex = 0;

        while ((match = FILE_BLOCK_RE.exec(responseText)) !== null) {
            const filepath = match[1].trim();
            const lang     = (match[2] || "").trim();
            const content  = match[3]; // preserve original whitespace

            if (!filepath) continue;

            const trimmed   = content.trim();
            const isDeletion = !trimmed || DELETE_MARKERS.some(m => trimmed === m);

            blocks.push({
                filepath,
                content:  isDeletion ? "" : content,
                lang,
                delete:   isDeletion
            });
        }

        return blocks;
    }

    /**
     * Quick check: does the response contain any filepath blocks?
     * @param {string} responseText
     * @returns {boolean}
     */
    function hasFileBlocks(responseText) {
        if (!responseText) return false;
        FILE_BLOCK_RE.lastIndex = 0;
        return FILE_BLOCK_RE.test(responseText);
    }

    module.exports = { parseFileBlocks, hasFileBlocks };
});
