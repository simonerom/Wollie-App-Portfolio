// Build the distributable HTML locally. The SDK packages index.html directly.
const fs = require('node:fs');
const { transformSync, version } = require('esbuild');
if (version !== '0.28.2') throw Error('Use esbuild@0.28.2');
function compact(name, loader) {
  return transformSync(fs.readFileSync('src/' + name,'utf8'), {
    loader, minify:true, charset:'utf8', target:'safari16', format:loader==='js'?'iife':undefined,
  }).code.trim();
}
const html = fs.readFileSync('src/layout.html','utf8')
  .replace('/* style */',()=>compact('style.css','css'))
  .replace('/* application */',()=>compact('app.js','js'));
fs.writeFileSync('index.html',html);
