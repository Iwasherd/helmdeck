// Heuristic: "is this line a symbol declaration" (for go-to-definition).
// Not an AST — lightweight regexps for typical declaration forms in popular languages.
// Used to pick declarations out of all occurrences (rg).
export function isDeclarationLine(text, symbol, lang = '') {
  if (!text || !symbol) return false;
  const s = symbol.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); // escape for regex
  // declaration keywords (JS/TS/Go/Rust/Py/Java/C#/…)
  const kw = '(?:function|func|fn|def|sub|class|interface|type|struct|enum|trait|const|let|var|val)';
  const patterns = [
    new RegExp(`\\b${kw}\\s+${s}\\b`),                                  // function/class/const/def X
    new RegExp(`\\b${s}\\s*[:=]\\s*(?:async\\s*)?(?:function\\b|\\()`), // X = () => …  /  X: function
    new RegExp(`(^|[^.\\w])${s}\\s*\\([^)]*\\)\\s*\\{`),                // X(...) {  — method/function definition
    new RegExp(`\\b${s}\\s*\\([^)]*\\)\\s*:\\s*\\w`),                   // X(...): Type  — signature (py/ts)
  ];
  return patterns.some((re) => re.test(text));
}
