// Read-only check of registered pages and template-bound navigation handlers.
const fs = require('node:fs');
const ts = require('typescript');
const app = require('../app.json');
const pages = [...app.pages, ...(app.subPackages || []).flatMap(p => p.pages.map(n => `${p.root}/${n}`))];
const routesSource = fs.readFileSync('constants/routes.ts', 'utf8');
const routes = Object.fromEntries([...routesSource.matchAll(/(\w+):\s*'([^']+)'/g)].map(m => [m[1], m[2]]));
const missing = [];
const invalidNavigation = [];
for (const page of pages) {
  for (const ext of ['ts', 'json', 'wxml', 'wxss']) if (!fs.existsSync(`${page}.${ext}`)) missing.push(`${page}.${ext}`);
  const template = fs.readFileSync(`${page}.wxml`, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  const bound = new Set([...template.matchAll(/(?:bind|catch)[\w:]*\s*=\s*["'](\w+)["']/g)].map(m => m[1]));
  const source = ts.createSourceFile(`${page}.ts`, fs.readFileSync(`${page}.ts`, 'utf8'), ts.ScriptTarget.Latest, true);
  function visit(node, method) {
    if (ts.isMethodDeclaration(node) && node.name) method = node.name.getText(source);
    if (method && bound.has(method) && ts.isCallExpression(node) &&
      /^wx\.(navigateTo|redirectTo|reLaunch|switchTab)$/.test(node.expression.getText(source))) {
      for (const match of node.getText(source).matchAll(/ROUTES\.(\w+)/g)) {
        const target = routes[match[1]];
        if (target && !pages.includes(target.slice(1))) invalidNavigation.push({ page, handler: method, target });
      }
    }
    ts.forEachChild(node, child => visit(child, method));
  }
  visit(source);
}
console.log(JSON.stringify({ registeredPages: pages.length, missingPageFiles: missing, invalidNavigation }, null, 2));
if (missing.length || invalidNavigation.length) process.exitCode = 1;
