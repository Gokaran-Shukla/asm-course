#!/usr/bin/env node
// node tools/rvrun.js program.s            run a program (stdin from this process); exit code = the program's; 2 = assembly error
// node tools/rvrun.js your_code.s tests.s  run an exercise with the RISC-V harness
// node tools/rvrun.js --list program.s     print the machine-code listing
const fs = require("fs"), path = require("path");
const RV = require(path.join(__dirname, "..", "assets", "rvsim.js"));
const args = process.argv.slice(2);
if (args[0] === "--list") { process.stdout.write(RV.listing(fs.readFileSync(args[1], "utf8")) + "\n"); process.exit(0); }
let stdin = ""; try { stdin = fs.readFileSync(0, "utf8"); } catch (e) { /* no stdin */ }
const r = args.length === 2
  ? RV.runTestsSync(fs.readFileSync(args[0], "utf8"), fs.readFileSync(args[1], "utf8"), fs.readFileSync(path.join(__dirname, "..", "assets", "harness_rv.s"), "utf8"))
  : RV.runProgram(fs.readFileSync(args[0], "utf8"), { stdin });
if (!r.compiled) { process.stderr.write(r.diag + "\n"); process.exit(200); }
process.stdout.write(r.out); process.stderr.write(r.err);
process.exit(typeof r.code === "number" && r.code >= 0 ? r.code : 1);
