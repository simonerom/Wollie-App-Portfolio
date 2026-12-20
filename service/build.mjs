import { build } from 'esbuild';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const contract = JSON.parse(readFileSync('contract.json','utf8'));
const {version} = JSON.parse(readFileSync('package.json','utf8'));
const result = await build({
  entryPoints: ['index.js'], platform:'node', format:'esm', target:'node22',
  bundle:true, write:false, metafile:true, legalComments:'inline',
});
if (Object.keys(result.metafile.inputs).some(path=>path.startsWith('../') || path.startsWith('/'))) {
  throw Error('A runtime input came from outside this package');
}
const data = result.outputFiles[0].contents;
const adapter = readFileSync('adapter.py');
const adapter_sha256 = createHash('sha256').update(adapter).digest('hex');
const policy = readFileSync('policy.py');
const policy_sha256 = createHash('sha256').update(policy).digest('hex');
const digest = createHash('sha256').update(data).digest('hex');
mkdirSync('dist',{recursive:true});
writeFileSync('dist/service.mjs',data);
writeFileSync('dist/adapter.py',adapter);
writeFileSync('dist/policy.py',policy);
writeFileSync('dist/release.json', JSON.stringify({api:1,version,contract,sha256:digest,policy_sha256,adapter_sha256},null,2)+'\n');
console.log(contract.name, version, digest);
