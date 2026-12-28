import { readFile, writeFile } from "node:fs/promises";

const target = new URL("./node_modules/cld3-asm/dist/esm/loadModule.js", import.meta.url);
const source = await readFile(target, "utf8");
const broken = "import * as runtime from './lib/node/cld3';";
const fixed = "import runtime from './lib/node/cld3';";

if (source.includes(fixed)) {
  console.log("CLD3 loader already uses the ESM default runtime export.");
} else if (source.includes(broken)) {
  await writeFile(target, source.replace(broken, fixed));
  console.log("Applied isolated CLD3 ESM runtime-import compatibility shim.");
} else {
  throw new Error("Unexpected cld3-asm@4.0.0 loadModule.js shape; refusing an unverified patch.");
}
