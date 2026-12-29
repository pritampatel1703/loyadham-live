const fs=require('fs');const path=require('path');
const mjs=fs.readFileSync('node_modules/lucide-react/dist/esm/lucide-react.mjs','utf8');
const ex=new Set();for(const m of mjs.matchAll(/default as ([A-Za-z0-9_]+)/g))ex.add(m[1]);
const files=[];(function walk(d){for(const f of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,f.name);if(f.isDirectory())walk(p);else if(/\.(jsx?|mjs)$/.test(f.name))files.push(p);}})('src');
const missing={};for(const f of files){const s=fs.readFileSync(f,'utf8');const re=/import\s*\{([^}]+)\}\s*from\s*['"]lucide-react['"]/g;let m;while((m=re.exec(s))){for(let n of m[1].split(',')){n=n.trim().split(/\s+as\s+/)[0].trim();if(!n)continue;if(!ex.has(n))(missing[f]??=[]).push(n);}}}
console.log(JSON.stringify(missing,null,2));
