import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {unzipSync} from 'fflate';
const root=join(dirname(fileURLToPath(import.meta.url)),'../..');
const parent=process.platform==='win32'?join(tmpdir(),'opencode'):tmpdir();
const tmp=mkdtempSync(join(parent,'rgx-consumer-package-'));
const addon=join(tmp,'addon'),out=join(tmp,'out');
function file(path,contents){const full=join(addon,path);mkdirSync(dirname(full),{recursive:true});writeFileSync(full,contents);}
file('TestAddon.toc','## Interface: 16001\n## Version: 1.0.0-beta.1\nLoader.xml\n[AllowLoadGameType 1] Loader.xml\n');
file('Loader.xml','<Ui><Include file="ui/Widgets.xml"/></Ui>');
file('ui/Widgets.xml','<Ui><Script file="../code/main.lua"/></Ui>');
file('code/main.lua','local enabled = false');
file('media/icon.tga',Buffer.from([1,2,3,4]));
file('LICENSE','Fixture license');
file('.framework-source/media/embedded.tga',Buffer.from([5,6]));
file('tools/private.lua','error("not runtime")');
const command=()=>spawnSync(process.execPath,[join(root,'tools/release/build-addon-package.mjs'),addon,'TestAddon.toc',out],{encoding:'utf8'});
const first=command();assert.equal(first.status,0,first.stderr);
const archive=readFileSync(join(out,'TestAddon-v1.0.0-beta.1.zip'));
const entries=unzipSync(archive);
assert.equal(Object.keys(entries).length,6);
assert(entries['TestAddon/code/main.lua'] && entries['TestAddon/media/icon.tga'] && entries['TestAddon/LICENSE']);
assert(!Object.keys(entries).some(x=>x.includes('.framework-source')||x.includes('/tools/')));
assert.equal(command().status,0);
assert(archive.equals(readFileSync(join(out,'TestAddon-v1.0.0-beta.1.zip'))),'package is not deterministic');
file('TestAddon.toc','## Version: 1.0.0-beta.1\n../outside.lua\n');
const unsafe=command();assert.notEqual(unsafe.status,0);assert.match(unsafe.stderr,/unsafe runtime path/);
// A root Bindings.xml is loaded by the client from the addon folder without a TOC entry (live ab5cb850a3f6:
// Interface/AddOns/Blizzard_PingUI/Bindings.xml ships while Blizzard_PingUI.toc never lists it), so it is packaged,
// together with what it includes; other unlisted files are not.
{
  const keyed=join(tmp,'keyed'),keyedOut=join(tmp,'keyed-out');
  const put=(path,contents)=>{const full=join(keyed,path);mkdirSync(dirname(full),{recursive:true});writeFileSync(full,contents);};
  put('KeyAddon.toc','## Interface: 16001\n## Version: 2.0.0\nKeyAddon.lua\n');
  put('KeyAddon.lua','local x = 1');
  put('Bindings.xml','<Bindings><Binding name="KEYADDON_TOGGLE">KeyAddon_Toggle()</Binding></Bindings>');
  put('old/unused.lua','error("not loaded")');
  const r=spawnSync(process.execPath,[join(root,'tools/release/build-addon-package.mjs'),keyed,'KeyAddon.toc',keyedOut],{encoding:'utf8'});
  assert.equal(r.status,0,r.stderr);
  const keyedEntries=unzipSync(readFileSync(join(keyedOut,'KeyAddon-v2.0.0.zip')));
  assert(keyedEntries['KeyAddon/Bindings.xml'],'the root Bindings.xml is packaged');
  assert(!keyedEntries['KeyAddon/old/unused.lua'],'files the client never loads stay out');
}
// Include only the exact folder marker so a fresh install has a place for custom sounds.
{
  file('TestAddon.toc','## Version: 1.0.0-beta.1\nLoader.xml\n');
  file('sounds/user/README.txt','Put custom audio files here.');
  file('sounds/user/notes.txt','Not part of the release.');
  file('sounds/game/README.txt','Not the folder marker.');
  file('docs/README.txt','Internal documentation stays out.');
  file('old/sounds/user/README.txt','A nested copy is not the folder marker.');
  const marked=command();assert.equal(marked.status,0,marked.stderr);
  const markedArchive=readFileSync(join(out,'TestAddon-v1.0.0-beta.1.zip'));
  const markedEntries=unzipSync(markedArchive);
  assert.equal(Buffer.from(markedEntries['TestAddon/sounds/user/README.txt'] ?? []).toString(),'Put custom audio files here.');
  assert(!markedEntries['TestAddon/sounds/user/notes.txt'],'other text files stay out');
  assert(!markedEntries['TestAddon/sounds/game/README.txt'],'a README outside the user sound folder stays out');
  assert(!markedEntries['TestAddon/docs/README.txt'],'internal documentation stays out');
  assert(!markedEntries['TestAddon/old/sounds/user/README.txt'],'nested copies stay out');
  const manifest=JSON.parse(readFileSync(join(out,'TestAddon-v1.0.0-beta.1.manifest.json'),'utf8'));
  assert.equal(manifest.runtimeFiles,Object.keys(markedEntries).length);
  const marker=manifest.files.filter(row=>row.file==='sounds/user/README.txt');
  assert.equal(marker.length,1,'the marker has one manifest entry');
  assert.equal(marker[0].sha256,createHash('sha256').update(markedEntries['TestAddon/sounds/user/README.txt']).digest('hex'));
  assert.equal(command().status,0);
  assert(markedArchive.equals(readFileSync(join(out,'TestAddon-v1.0.0-beta.1.zip'))),'the folder marker preserves deterministic packaging');
}
// A multi-client addon ships sibling TOCs. The archive must carry every sibling
// and the manifests they load, not only the primary TOC's graph.
{
  const multi=join(tmp,'multi'),multiOut=join(tmp,'multi-out');
  const put=(path,contents)=>{const full=join(multi,path);mkdirSync(dirname(full),{recursive:true});writeFileSync(full,contents);};
  put('MultiAddon.toc','## Interface: 120107\n## Version: 3.0.0\nMultiAddon.xml\n');
  put('MultiAddon.xml','<Ui><Script file="code/shared.lua"/><Script file="code/retail.lua"/></Ui>');
  put('MultiAddon_Forever.toc','## Interface: 16001\n## Version: 3.0.0\nMultiAddon_Forever.xml\n');
  put('MultiAddon_Forever.xml','<Ui><Script file="code/shared.lua"/><Script file="code/forever.lua"/></Ui>');
  put('MultiAddon_Vanilla.toc','## Interface: 11509\n## Version: 3.0.0\nMultiAddon_Classic.xml\n');
  put('MultiAddon_TBC.toc','## Interface: 20506\n## Version: 3.0.0\nMultiAddon_Classic.xml\n');
  put('MultiAddon_Mists.toc','## Interface: 50504\n## Version: 3.0.0\nMultiAddon_Classic.xml\n');
  put('MultiAddon_Classic.xml','<Ui><Script file="code/shared.lua"/><Script file="code/classic.lua"/></Ui>');
  for(const name of ['shared','retail','forever','classic'])put(`code/${name}.lua`,'local x = 1');
  put('Unrelated.toc','## Interface: 120107\n## Version: 3.0.0\nUnrelated.xml\n');
  put('Unrelated.xml','<Ui><Script file="code/unrelated.lua"/></Ui>');
  put('code/unrelated.lua','local x = 1');
  const runMulti=()=>spawnSync(process.execPath,[join(root,'tools/release/build-addon-package.mjs'),multi,'MultiAddon.toc',multiOut],{encoding:'utf8'});
  const built=runMulti();assert.equal(built.status,0,built.stderr);
  const multiEntries=unzipSync(readFileSync(join(multiOut,'MultiAddon-v3.0.0.zip')));
  for(const name of ['MultiAddon.toc','MultiAddon_Forever.toc','MultiAddon_Vanilla.toc','MultiAddon_TBC.toc','MultiAddon_Mists.toc',
    'MultiAddon.xml','MultiAddon_Forever.xml','MultiAddon_Classic.xml',
    'code/shared.lua','code/retail.lua','code/forever.lua','code/classic.lua'])
    assert(multiEntries[`MultiAddon/${name}`],`the multi-client archive carries ${name}`);
  assert(!multiEntries['MultiAddon/Unrelated.toc']&&!multiEntries['MultiAddon/code/unrelated.lua'],
    'TOCs that do not belong to this addon stay out');
  put('MultiAddon_Forever.toc','## Interface: 16001\n## Version: 2.9.9\nMultiAddon_Forever.xml\n');
  const mismatch=runMulti();
  assert.notEqual(mismatch.status,0,'a sibling TOC with a different version is rejected');
  assert.match(mismatch.stderr,/does not match MultiAddon\.toc/);
}
console.log('CONSUMER PACKER OK recursive XML, conditional entries, assets/license, tooling exclusion, deterministic ZIP, escape rejection, root Bindings.xml, user-sound folder marker, sibling client TOCs');
