import fs from 'node:fs';
import path from 'node:path';
import { evaluateR5Foundation } from './r5-foundation-contract.mjs';

const root = process.cwd();
const readJson = (p) => JSON.parse(fs.readFileSync(path.join(root, p), 'utf8'));
const files = {
  api: 'contracts/api/feature-api-operation-registry.v1.json',
  authz: 'contracts/authz/feature-action-permission-registry.v1.json',
  state: 'contracts/state/feature-state-registry.v1.json',
};

for (const [name, file] of Object.entries(files)) {
  if (!fs.existsSync(path.join(root, file))) {
    console.error('R5_FOUNDATION_GATE=BLOCKED');
    console.error(`- missing ${name} registry`);
    process.exit(1);
  }
}

const result = evaluateR5Foundation({
  api: readJson(files.api),
  authz: readJson(files.authz),
  state: readJson(files.state),
});

if (result.errors.length) {
  console.error('R5_FOUNDATION_GATE=BLOCKED');
  result.errors.forEach((error) => console.error(`- ${error}`));
  process.exit(1);
}

console.log(`R5_FOUNDATION_GATE=${result.green ? 'PASS' : 'NOT_GREEN'}`);
console.log(`R5_RECORDS=api:${result.recordCounts.api},authz:${result.recordCounts.authz},state:${result.recordCounts.state}`);
if (!result.green) {
  console.error('R5_FOUNDATION_GATE_BLOCKED: API, Authz and State registries must all be GREEN before FULL admission.');
  process.exit(1);
}
