import { readFileSync } from "node:fs";
import { Lua } from "wasmoon-lua5.1";

const lua = await Lua.create();
lua.ctx.design = readFileSync(new URL("../../libraries/design/design.lua", import.meta.url), "utf8");
const test = readFileSync(new URL("./panel-edge-geometry-test.lua", import.meta.url), "utf8");
try {
  lua.doStringSync(`
    function loadfile(path)
      assert(path == "libraries/design/design.lua")
      return loadstring(design)
    end
  `);
  lua.doStringSync(test);
} finally {
  lua.global.close();
}
