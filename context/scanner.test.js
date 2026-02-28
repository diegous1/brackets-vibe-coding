define(function (require, exports, module) {
    "use strict";

    const ProjectScanner = require("context/scanner");

    function runTests() {
        console.log("🚀 Starting Scanner Tests...");

        const scanner = new ProjectScanner();

        // Test 1: isMinified
        console.log("--- Test: isMinified ---");
        const minContent = "function a(b,c){return b+c}console.log(a(1,2));".repeat(100);
        const normalContent = "function add(a, b) {
    return a + b;
}

console.log(add(1, 2));";
        
        console.log("1. Minified content detected:", scanner.isMinified(minContent, "test.js"));
        console.log("2. Normal content detected:", scanner.isMinified(normalContent, "test.js"));
        console.log("3. .min.js extension detected:", scanner.isMinified("", "jquery.min.js"));

        // Test 2: Gitignore & shouldIgnore
        console.log("--- Test: shouldIgnore ---");
        console.log("1. Should ignore node_modules/test.js:", scanner.shouldIgnore("node_modules/test.js"));
        console.log("2. Should ignore .git/config:", scanner.shouldIgnore(".git/config"));
        console.log("3. Should ignore src/main.js:", scanner.shouldIgnore("src/main.js"));
        console.log("4. Should ignore .min.js file:", scanner.shouldIgnore("assets/lib.min.js"));

        // Test 3: generateFileTree
        console.log("--- Test: generateFileTree ---");
        scanner.generateFileTree()
            .then(tree => {
                console.log("Project Structure:\
" + tree);
                console.log("✅ File tree generated successfully.");
            })
            .catch(err => {
                console.error("❌ Tree generation failed:", err);
            });

        // Test 4: scanProjectFiles
        console.log("--- Test: scanProjectFiles ---");
        scanner.scanProjectFiles()
            .then(files => {
                console.log(`✅ Scanned ${files.length} files.`);
                if (files.length > 0) {
                    console.log("First file path:", files[0].path);
                }
            })
            .catch(err => {
                console.error("❌ scanProjectFiles failed:", err);
            });
        
        console.log("✅ Manual tests triggered. Check console for results.");
    }

    exports.runTests = runTests;
    
    try {
        console.log("Scanner test module loaded. Call require('context/scanner.test').runTests() to execute.");
    } catch (e) {}
});
