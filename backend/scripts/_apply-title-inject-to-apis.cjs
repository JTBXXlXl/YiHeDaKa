const fs = require('fs');
const path = require('path');

const targets = [
  'm5-be-05-integration.cjs',
  'm10-qa-02-integration.cjs',
  'm10-be-04-integration.cjs',
  'm9-read-be-01-integration.cjs',
  'm9-read-be-02-integration.cjs',
];

for (const name of targets) {
  const file = path.join(__dirname, name);
  let s = fs.readFileSync(file, 'utf8');
  if (s.includes('_inject-checkin-title')) {
    console.log('skip', name);
    continue;
  }
  if (!s.includes('async function api(')) {
    console.log('no api', name);
    continue;
  }
  s = `const withCheckinTitle = require('./_inject-checkin-title.cjs');\n` + s;
  s = s.replace(
    /async function api\((path|pathname), \{ method = 'GET', token, body, headers = \{\} \} = \{\}\) \{\n  let lastError;\n  for \(let attempt = 0;/,
    `async function api($1, { method = 'GET', token, body, headers = {} } = {}) {\n  let lastError;\n  const payload = withCheckinTitle($1, method, body);\n  for (let attempt = 0;`,
  );
  s = s.replace(
    /body: body === undefined \? undefined : JSON\.stringify\(body\)/g,
    'body: payload === undefined ? undefined : JSON.stringify(payload)',
  );
  fs.writeFileSync(file, s);
  console.log('patched', name);
}
