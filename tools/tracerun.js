#!/usr/bin/env node
// node tools/tracerun.js file.s : run a :::trace block in the x86-64 tracer; exit 1 on any error or a runaway loop.
global.window = {};
require(require("path").join(__dirname, "..", "assets", "x86trace.js"));
const T = window.X86Trace;
const src = require("fs").readFileSync(process.argv[2], "utf8");
try {
  let m = new T.Machine(T.assemble(src)), k = 0;
  while (!m.done && k++ < 20000) { const n = m.clone(); n.step(); m = n; }
  if (!m.done) { console.error("did not finish within 20000 instructions"); process.exit(1); }
  console.log(m.status);
} catch (e) { console.error(e.message); process.exit(1); }
