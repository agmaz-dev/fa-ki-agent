// Read only the supplied text. Never load a compiler, plugin or tsconfig from the project.
const fs = require("node:fs");
const ts = require(process.argv[2]);
const files = JSON.parse(fs.readFileSync(0, "utf8"));

function outline([name, text]) {
  const file = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, false);
  const position = (offset) => file.getLineAndCharacterOfPosition(offset).line + 1;
  const symbols = [];
  const imports = new Set();
  for (const statement of file.statements) {
    if (statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier)) {
      imports.add(statement.moduleSpecifier.text.slice(0, 160));
    }
    const items = ts.isVariableStatement(statement) ? statement.declarationList.declarations : [statement];
    for (const item of items) {
      if (item.name && ts.isIdentifier(item.name) && symbols.length < 60) {
        symbols.push([position(item.name.getStart(file)), item.name.text.slice(0, 100)]);
      }
    }
  }
  const issue = file.parseDiagnostics[0];
  return { symbols, imports: [...imports].slice(0, 40), error: issue
    ? "L" + position(issue.start ?? 0) + " TS" + issue.code + " " +
      ts.flattenDiagnosticMessageText(issue.messageText, "\n").slice(0, 300)
    : null };
}

process.stdout.write(JSON.stringify(files.map(outline)));
