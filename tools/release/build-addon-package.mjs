#!/usr/bin/env node
// Source-only packer for thin consumers: TOC/XML load graph plus runtime assets.
import assert from 'node:assert/strict';
import {readFileSync,readdirSync,lstatSync,mkdirSync,writeFileSync,existsSync} from 'node:fs';
import {resolve,relative,isAbsolute,join,dirname,basename} from 'node:path';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const here=dirname(fileURLToPath(import.meta.url));
const {zipSync,unzipSync}=createRequire(join(here,'../ci/package.json'))('fflate');
const [input,tocName,outDir]=process.argv.slice(2);
assert(input && tocName && outDir,'usage: build-addon-package <checkout> <toc> <output>');
const root=resolve(input),out=resolve(outDir),folder=basename(tocName,'.toc');
const files=new Map();
const excluded=new Set(['.git','.github','.gitlab','.reference','.agents','.claude','.opencode','graphify-out','node_modules','tools','docs','artifacts','.release']);
function add(file) {
 const full=resolve(root,file.replaceAll('\\','/')),key=relative(root,full).replaceAll('\\','/');
 assert(!isAbsolute(key) && !key.split('/').includes('..') && !key.split('/').some(x=>excluded.has(x)),'unsafe runtime path: '+file);
 assert(!lstatSync(full).isSymbolicLink(),'runtime symlinks are not packaged');
 if(files.has(key))return;
 const bytes=readFileSync(full);files.set(key,bytes);
  if(key.endsWith('.xml'))for(const m of bytes.toString('utf8').replace(/<!--[\s\S]*?-->/g,'').matchAll(/<(?:Script|Include)\b[^>]*\bfile\s*=\s*["']([^"']+)["']/gi)){const ref=m[1];add(existsSync(resolve(root,ref.replaceAll('\\','/')))?ref:join(dirname(key),ref));}
}
// A multi-client addon ships sibling TOCs (BLU_Forever.toc, BLU_Vanilla.toc,
// BLU_TBC.toc, BLU_Mists.toc). The client picks one of them, so the archive
// must carry every sibling and the manifests those siblings load. Following
// only the primary TOC silently produces a Retail-only package.
const primaryToc=basename(tocName);
const tocNames=[primaryToc,...readdirSync(root)
  .filter(name=>name!==primaryToc&&name.endsWith('.toc')
    &&(name.startsWith(folder+'_')||name.startsWith(folder+'-')))
  .sort()];
for(const name of tocNames)add(name);
const primaryText=files.get(primaryToc.replaceAll('\\','/')).toString('utf8');
const version=primaryText.match(/^## Version:\s*(\S+)/m)?.[1]?.replace(/^v/,'');
assert(version,'TOC Version missing');
for(const name of tocNames) {
  const text=files.get(name.replaceAll('\\','/')).toString('utf8');
  const siblingVersion=text.match(/^## Version:\s*(\S+)/m)?.[1]?.replace(/^v/,'');
  if(siblingVersion)assert.equal(siblingVersion,version,`${name} Version does not match ${primaryToc}`);
  for(const line of text.split(/\r?\n/)) {
    const file=line.trim().replace(/^\[AllowLoadGameType[^\]]*\]\s*/,'').replace(/\s*\[AllowLoadGameType[^\]]*\]\s*$/,'').trim();
    if(file && !file.startsWith('#'))add(file);
  }
}
// The client loads a root Bindings.xml from the addon folder without a TOC entry (Blizzard's own addons ship one
// their TOC never lists), so it is part of the runtime graph.
if(existsSync(join(root,'Bindings.xml')))add('Bindings.xml');
// Keep the custom-sounds folder on extraction without admitting other text files.
const userSoundFolderMarker=join('sounds','user','README.txt');
function assets(dir='') {
 for(const entry of readdirSync(join(root,dir),{withFileTypes:true})) {
  if(excluded.has(entry.name) || entry.name.startsWith('.'))continue;
  const file=join(dir,entry.name);
  assert(!entry.isSymbolicLink(),'runtime asset symlinks are not packaged');
  if(entry.isDirectory())assets(file);
  else if(file===userSoundFolderMarker || /\.(tga|blp|ttf|otf|ogg|mp3|wav)$/i.test(file))add(file);
 }
}
assets();
for(const file of readdirSync(root))if(/^LICENSE(?:\..*)?$/.test(file))add(file);
// Releaseable project files the client never loads but the public package and
// its manifest require: the developer contract and bundled font notices.
if(existsSync(join(root,'AGENTS.md')))add('AGENTS.md');
for(const name of ['README.md','LICENSES.md'])if(existsSync(join(root,'libraries/fonts/media',name)))add(join('libraries/fonts/media',name));
const entries={},manifest=[];
for(const [file,bytes]of [...files].sort(([a],[b])=>a.localeCompare(b))) {
 entries[`${folder}/${file}`]=bytes;
 manifest.push({file,sha256:createHash('sha256').update(bytes).digest('hex')});
}
// Bytes 510-511 of 0x55 0xAA make MIME sniffing report a DOS/MBR boot sector, and Wago then rejects the
// upload as not a zip. Unknown extra fields on the first entry are skipped by every zip reader, so pad it
// until the coincidence disappears.
const zipOptions={level:6,mtime:new Date('2000-01-01T00:00:00Z')};
const firstKey=Object.keys(entries)[0];
let archive=zipSync(entries,zipOptions);
for(let pad=1;pad<16&&archive.length>=512&&archive[510]===0x55&&archive[511]===0xaa;pad++){
 archive=zipSync({...entries,[firstKey]:[entries[firstKey],{...zipOptions,extra:{0x5a5a:new Uint8Array(4*pad)}}]},zipOptions);
}
assert(!(archive.length>=512&&archive[510]===0x55&&archive[511]===0xaa),'could not avoid a boot-sector signature in the archive header');
const decoded=unzipSync(archive);
assert(Object.keys(decoded).length===manifest.length);
for(const row of manifest)assert(createHash('sha256').update(decoded[folder+'/'+row.file]).digest('hex')===row.sha256);
mkdirSync(out,{recursive:true});
const name=`${folder}-v${version}`;
writeFileSync(join(out,name+'.zip'),archive);
writeFileSync(join(out,name+'.manifest.json'),JSON.stringify({folder,version,runtimeFiles:manifest.length,files:manifest},null,2)+'\n');
console.log(`CONSUMER PACKAGE OK ${name}.zip — ${manifest.length} allowlisted files`);
