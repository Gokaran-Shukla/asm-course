/* Assembly Mastery – RISC-V (RV64IMFD) assembler, simulator and step debugger.
 * Runs entirely in the page (and in node, for the course's own checks: tools/rvrun.js).
 * The program model is a static Linux user program built with `-nostdlib`: execution starts at the global
 * symbol _start, system calls use ecall with the number in a7 (63 read, 64 write, 93 exit, 94 exit_group, 214 brk).
 * The assembler follows GNU as syntax: labels, numeric local labels (1: … 1b / 1f), the usual directives,
 * .macro/.endm, .rept/.endr, .equ/.set, %hi/%lo/%pcrel_hi/%pcrel_lo and the standard pseudo-instructions.
 * Several sources can be assembled together as separate units (as the linker would join separate files):
 * a symbol is visible to other units only when it is declared .globl. */
(function (root) {
  "use strict";
  const M64 = (1n << 64n) - 1n;
  const s64 = (v) => BigInt.asIntN(64, v);
  const u64 = (v) => BigInt.asUintN(64, v);
  const s32 = (v) => BigInt.asIntN(32, v);
  const ABI = ["zero", "ra", "sp", "gp", "tp", "t0", "t1", "t2", "s0", "s1", "a0", "a1", "a2", "a3", "a4", "a5", "a6", "a7",
               "s2", "s3", "s4", "s5", "s6", "s7", "s8", "s9", "s10", "s11", "t3", "t4", "t5", "t6"];
  const FABI = ["ft0", "ft1", "ft2", "ft3", "ft4", "ft5", "ft6", "ft7", "fs0", "fs1", "fa0", "fa1", "fa2", "fa3", "fa4", "fa5", "fa6", "fa7",
                "fs2", "fs3", "fs4", "fs5", "fs6", "fs7", "fs8", "fs9", "fs10", "fs11", "ft8", "ft9", "ft10", "ft11"];
  const XR = {}; ABI.forEach((n, i) => { XR[n] = i; XR["x" + i] = i; }); XR.fp = 8;
  const FR = {}; FABI.forEach((n, i) => { FR[n] = i; FR["f" + i] = i; });

  class AsmError extends Error { constructor(msg, file, line) { super(msg); this.file = file; this.line = line; } }

  /* ------------------------------------------------------------ expressions */
  function tokenizeExpr(s) {
    const out = []; let i = 0;
    while (i < s.length) {
      const c = s[i];
      if (/\s/.test(c)) { i++; continue; }
      let m;
      const rest = s.slice(i);
      if ((m = /^(0x[0-9a-f]+|0b[01]+|\d+[bf](?![\w])|\d+)/i.exec(rest))) { out.push({ t: /[bf]$/i.test(m[1]) && !/^0x/i.test(m[1]) && !/^0b/i.test(m[1]) ? "sym" : "num", v: m[1] }); i += m[1].length; continue; }
      if ((m = /^'(\\.|[^\\'])'/.exec(rest))) { const ch = m[1]; const v = ch.length === 2 ? ({ n: 10, t: 9, r: 13, 0: 0, "\\": 92, "'": 39 }[ch[1]] ?? ch.charCodeAt(1)) : ch.charCodeAt(0); out.push({ t: "num", v: String(v) }); i += m[0].length; continue; }
      if ((m = /^%(hi|lo|pcrel_hi|pcrel_lo)\b/.exec(rest))) { out.push({ t: "fn", v: m[1] }); i += m[0].length; continue; }
      if ((m = /^[A-Za-z_.$][\w.$]*/.exec(rest))) { out.push({ t: "sym", v: m[0] }); i += m[0].length; continue; }
      if ((m = /^(<<|>>|[-+*/%&|^~()!])/.exec(rest))) { out.push({ t: "op", v: m[1] }); i += m[1].length; continue; }
      throw new Error(`unexpected "${c}" in expression "${s}"`);
    }
    return out;
  }
  /* returns {v: BigInt} or throws; resolve(name) -> BigInt|null ; fns: %hi etc handled by caller via hook */
  function evalExpr(s, resolve, fnHook) {
    const tk = tokenizeExpr(s); let p = 0;
    const peek = () => tk[p], eat = (v) => { if (tk[p] && tk[p].v === v) { p++; return true; } return false; };
    const prec = [["|"], ["^"], ["&"], ["<<", ">>"], ["+", "-"], ["*", "/", "%"]];
    function bin(level) {
      if (level === prec.length) return unary();
      let a = bin(level + 1);
      for (;;) {
        const t = peek();
        if (!t || t.t !== "op" || !prec[level].includes(t.v)) return a;
        p++; const b = bin(level + 1);
        switch (t.v) {
          case "|": a |= b; break; case "^": a ^= b; break; case "&": a &= b; break;
          case "<<": a <<= b; break; case ">>": a >>= b; break; case "+": a += b; break; case "-": a -= b; break;
          case "*": a *= b; break; case "/": if (!b) throw new Error("division by zero in expression"); a /= b; break; case "%": a %= b; break;
        }
      }
    }
    function unary() {
      if (eat("-")) return -unary(); if (eat("+")) return unary(); if (eat("~")) return ~unary(); if (eat("!")) return unary() ? 0n : 1n;
      if (eat("(")) { const v = bin(0); if (!eat(")")) throw new Error("missing )"); return v; }
      const t = tk[p++];
      if (!t) throw new Error(`incomplete expression "${s}"`);
      if (t.t === "num") return BigInt(t.v);
      if (t.t === "fn") {
        if (!eat("(")) throw new Error(`%${t.v} needs parentheses`);
        const start = p; let depth = 1;
        while (p < tk.length && depth) { if (tk[p].v === "(") depth++; if (tk[p].v === ")") depth--; p++; }
        const inner = tk.slice(start, p - 1).map((x) => (x.t === "fn" ? "%" + x.v : x.v)).join(" ");
        return fnHook(t.v, inner);
      }
      if (t.t === "sym") { const v = resolve(t.v); if (v === null || v === undefined) throw new Error(`undefined symbol "${t.v}"`); return v; }
      throw new Error(`unexpected "${t.v}" in "${s}"`);
    }
    const v = bin(0);
    if (p !== tk.length) throw new Error(`cannot understand "${s}"`);
    return v;
  }

  /* ------------------------------------------------------------ instruction tables */
  const R = {  // funct7, funct3, opcode
    add: [0, 0, 0x33], sub: [0x20, 0, 0x33], sll: [0, 1, 0x33], slt: [0, 2, 0x33], sltu: [0, 3, 0x33], xor: [0, 4, 0x33], srl: [0, 5, 0x33], sra: [0x20, 5, 0x33], or: [0, 6, 0x33], and: [0, 7, 0x33],
    addw: [0, 0, 0x3b], subw: [0x20, 0, 0x3b], sllw: [0, 1, 0x3b], srlw: [0, 5, 0x3b], sraw: [0x20, 5, 0x3b],
    mul: [1, 0, 0x33], mulh: [1, 1, 0x33], mulhsu: [1, 2, 0x33], mulhu: [1, 3, 0x33], div: [1, 4, 0x33], divu: [1, 5, 0x33], rem: [1, 6, 0x33], remu: [1, 7, 0x33],
    mulw: [1, 0, 0x3b], divw: [1, 4, 0x3b], divuw: [1, 5, 0x3b], remw: [1, 6, 0x3b], remuw: [1, 7, 0x3b],
    // Zba / Zbb (commonly available on RVA22 hardware)
    sh1add: [0x10, 2, 0x33], sh2add: [0x10, 4, 0x33], sh3add: [0x10, 6, 0x33], andn: [0x20, 7, 0x33], orn: [0x20, 6, 0x33], xnor: [0x20, 4, 0x33],
    min: [5, 4, 0x33], minu: [5, 5, 0x33], max: [5, 6, 0x33], maxu: [5, 7, 0x33], rol: [0x30, 1, 0x33], ror: [0x30, 5, 0x33],
  };
  const I = {
    addi: [0, 0x13], slti: [2, 0x13], sltiu: [3, 0x13], xori: [4, 0x13], ori: [6, 0x13], andi: [7, 0x13], addiw: [0, 0x1b],
    jalr: [0, 0x67],
  };
  const SH = { slli: [0, 1, 0x13, 6], srli: [0, 5, 0x13, 6], srai: [0x10, 5, 0x13, 6], slliw: [0, 1, 0x1b, 5], srliw: [0, 5, 0x1b, 5], sraiw: [0x20, 5, 0x1b, 5], rori: [0x18, 5, 0x13, 6] };
  const LD = { lb: 0, lh: 1, lw: 2, ld: 3, lbu: 4, lhu: 5, lwu: 6, flw: 2, fld: 3 };
  const ST = { sb: 0, sh: 1, sw: 2, sd: 3, fsw: 2, fsd: 3 };
  const BR = { beq: 0, bne: 1, blt: 4, bge: 5, bltu: 6, bgeu: 7 };
  const UNARY_ZBB = { clz: 0x600, ctz: 0x601, cpop: 0x602, "sext.b": 0x604, "sext.h": 0x605, "rev8": 0x6b8, "orc.b": 0x287 };
  const FOPS = {   // name -> [funct7 base, rs2 field or null, funct3 (null = rounding mode, dyn=7)]
    fadd: [0x00, null, null], fsub: [0x04, null, null], fmul: [0x08, null, null], fdiv: [0x0c, null, null], fsqrt: [0x2c, 0, null],
    fsgnj: [0x10, null, 0], fsgnjn: [0x10, null, 1], fsgnjx: [0x10, null, 2], fmin: [0x14, null, 0], fmax: [0x14, null, 1],
    feq: [0x50, null, 2], flt: [0x50, null, 1], fle: [0x50, null, 0], fclass: [0x70, 0, 1],
  };
  const FMA = { fmadd: 0x43, fmsub: 0x47, fnmsub: 0x4b, fnmadd: 0x4f };

  /* ------------------------------------------------------------ assembler */
  const BASE = { text: 0x10000n };
  function splitOps(s) {
    const out = []; let depth = 0, cur = "", q = false;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (ch === '"' && s[i - 1] !== "\\") q = !q;
      if (!q && ch === "(") depth++; if (!q && ch === ")") depth--;
      if (!q && ch === "," && depth === 0) { out.push(cur.trim()); cur = ""; } else cur += ch;
    }
    if (cur.trim() !== "" || out.length) out.push(cur.trim());
    return out;
  }
  function stripComment(line) {
    let q = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (c === '"' && line[i - 1] !== "\\") q = !q;
      if (!q && (c === "#" || (c === "/" && line[i + 1] === "/"))) return line.slice(0, i);
      if (!q && c === "'" && line[i + 2] === "'") i += 2;
    }
    return line;
  }
  function parseString(s) {
    const m = /^"((?:[^"\\]|\\.)*)"$/.exec(s.trim());
    if (!m) throw new Error(`expected a string in double quotes, got ${s}`);
    const out = [];
    const t = m[1];
    for (let i = 0; i < t.length; i++) {
      let c = t[i];
      if (c === "\\") {
        const n = t[++i];
        if (n === "n") out.push(10); else if (n === "t") out.push(9); else if (n === "r") out.push(13); else if (n === "\\") out.push(92);
        else if (n === '"') out.push(34); else if (n === "'") out.push(39); else if (n === "b") out.push(8); else if (n === "f") out.push(12);
        else if (n === "x") { const h = /^[0-9a-fA-F]{1,2}/.exec(t.slice(i + 1))[0]; out.push(parseInt(h, 16)); i += h.length; }
        else if (/[0-7]/.test(n)) { const o = /^[0-7]{1,3}/.exec(t.slice(i))[0]; out.push(parseInt(o, 8) & 255); i += o.length - 1; }
        else out.push(n.charCodeAt(0));
      } else {
        const cp = c.codePointAt(0);
        if (cp < 128) out.push(cp); else { const enc = typeof TextEncoder !== "undefined" ? new TextEncoder().encode(String.fromCodePoint(cp)) : Buffer.from(String.fromCodePoint(cp)); out.push(...enc); if (cp > 0xffff) i++; }
      }
    }
    return out;
  }

  /* Expand macros and .rept: returns [{text, file, line}] */
  function preprocess(units) {
    const macros = {};
    let counter = 0;
    const out = [];
    function expand(lines, file, depth) {
      if (depth > 50) throw new AsmError("macros nested too deeply (a recursive macro?)", file, lines[0] ? lines[0].line : 0);
      for (let i = 0; i < lines.length; i++) {
        const { text, line } = lines[i];
        const t = stripComment(text).trim();
        let m;
        if ((m = /^\.macro\s+([A-Za-z_.$][\w.$]*)\s*,?\s*(.*)$/.exec(t))) {
          const params = m[2].split(/[\s,]+/).filter(Boolean).map((p) => { const [n, d] = p.split("="); return { n: n.replace(/:req$|:vararg$/, ""), d: d ?? "", va: /:vararg$/.test(n) }; });
          const body = []; let nest = 0; i++;
          for (; i < lines.length; i++) {
            const tt = stripComment(lines[i].text).trim();
            if (/^\.macro\b/.test(tt)) nest++;
            if (/^\.endm\b/.test(tt)) { if (!nest) break; nest--; }
            body.push(lines[i]);
          }
          if (i >= lines.length) throw new AsmError(`.macro ${m[1]} has no matching .endm`, file, line);
          macros[m[1]] = { params, body };
          continue;
        }
        if ((m = /^\.rept\s+(.+)$/.exec(t))) {
          const n = Number(evalExpr(m[1], () => null, () => { throw new Error("not allowed"); }));
          const body = []; let nest = 0; i++;
          for (; i < lines.length; i++) {
            const tt = stripComment(lines[i].text).trim();
            if (/^\.(rept|irp)\b/.test(tt)) nest++;
            if (/^\.endr\b/.test(tt)) { if (!nest) break; nest--; }
            body.push(lines[i]);
          }
          for (let k = 0; k < n; k++) expand(body, file, depth + 1);
          continue;
        }
        if ((m = /^\.irp\s+(\w+)\s*,\s*(.*)$/.exec(t))) {
          const vals = m[2].split(/\s*,\s*|\s+/).filter(Boolean); const name = m[1];
          const body = []; let nest = 0; i++;
          for (; i < lines.length; i++) {
            const tt = stripComment(lines[i].text).trim();
            if (/^\.(rept|irp)\b/.test(tt)) nest++;
            if (/^\.endr\b/.test(tt)) { if (!nest) break; nest--; }
            body.push(lines[i]);
          }
          vals.forEach((v) => expand(body.map((b) => ({ text: b.text.replace(new RegExp("\\\\" + name + "\\b", "g"), v), line: b.line })), file, depth + 1));
          continue;
        }
        const lab = /^((?:[A-Za-z_.$][\w.$]*|\d+):\s*)*/.exec(t)[0];
        const rest = t.slice(lab.length).trim();
        const mm = /^([A-Za-z_.$][\w.$]*)\b\s*(.*)$/.exec(rest);
        if (mm && macros[mm[1]] && !/^\./.test(mm[1]) || (mm && macros[mm[1]])) {
          const mac = macros[mm[1]];
          if (lab) out.push({ text: lab, file, line });
          const args = mm[2] ? splitOps(mm[2]).length > 1 || /,/.test(mm[2]) ? splitOps(mm[2]) : mm[2].split(/\s+(?=(?:[^"]*"[^"]*")*[^"]*$)/) : [];
          const map = {};
          mac.params.forEach((p, k) => { map[p.n] = p.va ? args.slice(k).join(", ") : args[k] !== undefined && args[k] !== "" ? args[k] : p.d; });
          for (const k of Object.keys(map)) { const v = String(map[k]).trim(); if (/^"(?:[^"\\]|\\.)*"$/.test(v)) map[k] = v.slice(1, -1); }
          const id = counter++;
          const body = mac.body.map((b) => ({ text: b.text.replace(/\\@/g, String(id)).replace(/\\([A-Za-z_]\w*)(\\\(\))?/g, (all, n) => (n in map ? map[n] : all)), line }));
          expand(body, file, depth + 1);
          continue;
        }
        out.push({ text, file, line });
      }
    }
    units.forEach((u) => expand(u.src.split("\n").map((text, k) => ({ text, line: k + 1 })), u.name, 0));
    return out;
  }

  function assemble(units) {
    // units: [{name, src}]
    const lines = preprocess(units);
    const SECS = ["text", "rodata", "data", "bss"];
    const sec = {}; SECS.forEach((s) => (sec[s] = { items: [], size: 0n }));
    const symbols = {};          // per unit: unit -> name -> {sec, off} | {abs}
    const globals = new Set();
    const numeric = {};          // unit -> [{n, sec, off, seq}]
    units.forEach((u) => { symbols[u.name] = {}; numeric[u.name] = []; });
    let cur = "text"; const stack = [];
    let seq = 0;
    const items = [];
    const addItem = (it) => { it.sec = cur; it.off = sec[cur].size; it.seq = seq++; sec[cur].size += BigInt(it.size); sec[cur].items.push(it); items.push(it); };
    const constEval = (s, unit, file, line) => {
      try { return evalExpr(s, (n) => { const sy = symbols[unit][n]; return sy && "abs" in sy ? sy.abs : null; }, () => { throw new Error("%hi/%lo cannot be used here"); }); }
      catch (e) { throw new AsmError(e.message, file, line); }
    };
    /* li expansion (sequence of [op, rd, rs, imm]) */
    function liSeq(rd, v) {
      v = s64(v);
      if (v >= -2048n && v < 2048n) return [["addi", rd, 0, v]];
      if (v >= -(1n << 31n) && v < 1n << 31n) {
        const lo = BigInt.asIntN(12, v); const hi = (v - lo) >> 12n;
        const seqv = [["lui", rd, 0, BigInt.asIntN(20, hi)]];
        if (lo) seqv.push(["addiw", rd, rd, lo]);
        return seqv;
      }
      const lo = BigInt.asIntN(12, v);
      let hi = (v - lo) >> 12n; let shift = 12n;
      while (!(hi & 1n)) { hi >>= 1n; shift++; }
      const s = liSeq(rd, hi); s.push(["slli", rd, rd, shift]);
      if (lo) s.push(["addi", rd, rd, lo]);
      return s;
    }
    for (const L of lines) {
      const { file, line } = L;
      const fail = (msg) => { throw new AsmError(msg, file, line); };
      let t = stripComment(L.text).trim();
      if (!t) continue;
      t = t.replace(/;\s*$/, "");
      let m;
      while ((m = /^([A-Za-z_.$][\w.$]*|\d+):\s*/.exec(t))) {
        const name = m[1];
        if (/^\d+$/.test(name)) numeric[file].push({ n: name, sec: cur, off: sec[cur].size, seq: seq++ });
        else {
          if (symbols[file][name] && !symbols[file][name].weak) fail(`symbol "${name}" is already defined`);
          symbols[file][name] = { sec: cur, off: sec[cur].size, line };
        }
        t = t.slice(m[0].length);
      }
      if (!t) continue;
      // statements separated by ';'
      const stmts = t.split(/;(?=(?:[^"]*"[^"]*")*[^"]*$)/).map((s) => s.trim()).filter(Boolean);
      for (const st of stmts) {
        const sp = st.search(/\s/);
        const op = (sp < 0 ? st : st.slice(0, sp)).toLowerCase();
        const arg = sp < 0 ? "" : st.slice(sp + 1).trim();
        if (op.startsWith(".")) {
          const a = splitOps(arg);
          switch (op) {
            case ".text": cur = "text"; break;
            case ".data": cur = "data"; break;
            case ".bss": cur = "bss"; break;
            case ".rodata": cur = "rodata"; break;
            case ".section": case ".pushsection": {
              if (op === ".pushsection") stack.push(cur);
              const n = a[0] || "";
              cur = /^\.text/.test(n) ? "text" : /^\.rodata/.test(n) ? "rodata" : /^\.bss/.test(n) ? "bss" : /^\.(s?data)/.test(n) ? "data" : fail(`unknown section ${n} (use .text, .data, .rodata or .bss)`);
              break;
            }
            case ".popsection": cur = stack.pop() || "text"; break;
            case ".globl": case ".global": a.forEach((n) => globals.add(n)); break;
            case ".equ": case ".set": { const v = constEval(a.slice(1).join(","), file, file, line); symbols[file][a[0]] = { abs: v }; break; }
            case ".byte": case ".half": case ".short": case ".2byte": case ".word": case ".long": case ".int": case ".4byte": case ".dword": case ".quad": case ".8byte": {
              const size = { ".byte": 1, ".half": 2, ".short": 2, ".2byte": 2, ".word": 4, ".long": 4, ".int": 4, ".4byte": 4 }[op] || 8;
              a.forEach((e) => addItem({ kind: "data", size, expr: e, file, line }));
              break;
            }
            case ".float": case ".double": a.forEach((e) => addItem({ kind: "fdata", size: op === ".float" ? 4 : 8, expr: e, file, line })); break;
            case ".ascii": case ".asciz": case ".string": {
              for (const s of a) { let bytes; try { bytes = parseString(s); } catch (e) { fail(e.message); } if (op !== ".ascii") bytes.push(0); addItem({ kind: "bytes", size: bytes.length, bytes, file, line }); }
              break;
            }
            case ".zero": case ".space": case ".skip": { const n = Number(constEval(a[0], file, file, line)); const fill = a[1] ? Number(constEval(a[1], file, file, line)) & 255 : 0; addItem({ kind: "bytes", size: n, bytes: new Array(n).fill(fill), file, line }); break; }
            case ".fill": { const n = Number(constEval(a[0], file, file, line)), sz = a[1] ? Number(constEval(a[1], file, file, line)) : 1, v = a[2] ? constEval(a[2], file, file, line) : 0n;
              for (let k = 0; k < n; k++) addItem({ kind: "data", size: sz, expr: String(v), file, line }); break; }
            case ".align": case ".p2align": case ".balign": {
              let al = Number(constEval(a[0], file, file, line)); if (op !== ".balign") al = 2 ** al;
              const pad = Number((BigInt(al) - (sec[cur].size % BigInt(al))) % BigInt(al));
              if (pad) addItem({ kind: cur === "text" ? "nops" : "bytes", size: pad, bytes: new Array(pad).fill(0), file, line });
              break;
            }
            case ".option": case ".type": case ".size": case ".file": case ".ident": case ".attribute": case ".local": case ".weak": case ".cfi_startproc": case ".cfi_endproc": case ".p2alignl": case ".intel_syntax": case ".att_syntax": case ".end":
              if (op === ".weak") a.forEach((n) => globals.add(n));
              if (op === ".intel_syntax" || op === ".att_syntax") fail(`${op} is an x86 directive: this is the RISC-V simulator`);
              break;
            default:
              if (/^\.cfi_/.test(op)) break;
              fail(`unknown directive ${op}`);
          }
          continue;
        }
        if (cur !== "text") fail(`instruction "${op}" outside the .text section`);
        const ops = splitOps(arg);
        const ins = { kind: "ins", op, ops, file, line, size: 4, src: st };
        // size of pseudo-instructions that expand to several machine instructions
        if (op === "li") {
          if (ops.length !== 2) fail("li needs two operands: li rd, immediate");
          let v; try { v = constEval(ops[1], file, file, line); } catch (e) { fail(`li needs a constant: ${e.message}`); }
          ins.expand = liSeq(reg(ops[0], fail), v); ins.size = 4 * ins.expand.length;
        } else if (op === "la" || op === "lla" || op === "call" || op === "tail") ins.size = 8;
        else if ((LD[op] !== undefined || ST[op] !== undefined) && ops.length >= 2 && !/\(/.test(ops[1])) ins.size = 8;  // load/store to a symbol
        addItem(ins);
      }
    }
    // layout: text, rodata, data, bss — each 4 KiB aligned
    const base = {}; let at = BASE.text;
    for (const s of SECS) { base[s] = at; at = ((at + sec[s].size + 0xfffn) & ~0xfffn) + 0x1000n; }
    const addrOf = (sy) => ("abs" in sy ? sy.abs : base[sy.sec] + sy.off);
    function resolver(unit, here) {
      return (name) => {
        let mm;
        if ((mm = /^(\d+)([bf])$/.exec(name))) {
          const c = numeric[unit].filter((x) => x.n === mm[1] && (mm[2] === "b" ? x.seq < here.seq : x.seq > here.seq));
          if (!c.length) return null;
          const p = mm[2] === "b" ? c[c.length - 1] : c[0];
          return base[p.sec] + p.off;
        }
        if (symbols[unit][name]) return addrOf(symbols[unit][name]);
        if (name === ".") return base[here.sec] + here.off;
        for (const u of units) if (u.name !== unit && globals.has(name) && symbols[u.name][name] && !("abs" in symbols[u.name][name])) return addrOf(symbols[u.name][name]);
        for (const u of units) if (u.name !== unit && symbols[u.name][name] && !globals.has(name) && !("abs" in symbols[u.name][name])) throw new Error(`"${name}" is defined in ${u.name} but not exported: add .globl ${name} there`);
        return null;
      };
    }
    // second pass: build memory image + instruction map
    const image = {}; SECS.forEach((s) => (image[s] = new Uint8Array(Number(sec[s].size))));
    const code = new Map();   // addr(Number) -> decoded {fn info}
    const listing = [];
    for (const it of items) {
      const addr = base[it.sec] + it.off;
      const fail = (msg) => { throw new AsmError(msg, it.file, it.line); };
      const res = resolver(it.file, it);
      const ev = (e, hook) => { try { return evalExpr(e, res, hook || ((fn) => { throw new Error(`%${fn} is not allowed here`); })); } catch (err) { fail(err.message); } };
      const img = image[it.sec]; const o = Number(it.off);
      if (it.kind === "bytes" || it.kind === "nops") {
        if (it.kind === "nops") { for (let k = 0; k + 3 < it.size; k += 4) { const w = 0x13; img[o + k] = w; } }
        else img.set(it.bytes, o);
        continue;
      }
      if (it.kind === "data") { const v = u64(ev(it.expr)); for (let k = 0; k < it.size; k++) img[o + k] = Number((v >> BigInt(8 * k)) & 0xffn); continue; }
      if (it.kind === "fdata") {
        const x = Number(it.expr.trim()); if (Number.isNaN(x) && !/nan/i.test(it.expr)) fail(`bad floating-point number ${it.expr}`);
        const dv = new DataView(img.buffer); if (it.size === 4) dv.setFloat32(o, x, true); else dv.setFloat64(o, x, true); continue;
      }
      // instructions
      const out = [];
      try { encodeIns(it, addr, out, ev, res); } catch (e) { if (e instanceof AsmError) throw e; fail(e.message); }
      out.forEach((d, k) => {
        const a = addr + BigInt(4 * k);
        d.addr = a; d.file = it.file; d.line = it.line; d.src = it.src; d.part = k; d.parts = out.length;
        code.set(Number(a), d);
        const w = d.word >>> 0; for (let b = 0; b < 4; b++) img[o + 4 * k + b] = (w >>> (8 * b)) & 255;
        listing.push(d);
      });
    }
    const start = (() => { for (const u of units) if (symbols[u.name]._start && globals.has("_start")) return addrOf(symbols[u.name]._start); for (const u of units) if (symbols[u.name]._start) return addrOf(symbols[u.name]._start); return null; })();
    const symtab = {};
    units.forEach((u) => Object.entries(symbols[u.name]).forEach(([n, sy]) => { if (!("abs" in sy)) symtab[n] = addrOf(sy); }));
    return { image, base, code, listing, start, symtab, sizes: Object.fromEntries(SECS.map((s) => [s, sec[s].size])) };
  }

  function reg(s, fail) { const r = XR[(s || "").trim().toLowerCase()]; if (r === undefined) (fail || ((m) => { throw new Error(m); }))(`"${s}" is not an integer register (x0–x31, or ABI names such as a0, t1, s2, sp, ra, zero)`); return r; }
  function freg(s, fail) { const r = FR[(s || "").trim().toLowerCase()]; if (r === undefined) (fail || ((m) => { throw new Error(m); }))(`"${s}" is not a floating-point register (f0–f31, or fa0, ft1, fs2 …)`); return r; }

  /* encoders: each pushes {word, exec descriptor} */
  const encR = (f7, f3, opc, rd, rs1, rs2) => ((f7 << 25) | (rs2 << 20) | (rs1 << 15) | (f3 << 12) | (rd << 7) | opc) >>> 0;
  const encI = (imm, f3, opc, rd, rs1) => (((Number(BigInt.asUintN(12, imm))) << 20) | (rs1 << 15) | (f3 << 12) | (rd << 7) | opc) >>> 0;
  const encS = (imm, f3, opc, rs1, rs2) => { const v = Number(BigInt.asUintN(12, imm)); return (((v >> 5) << 25) | (rs2 << 20) | (rs1 << 15) | (f3 << 12) | ((v & 31) << 7) | opc) >>> 0; };
  const encB = (imm, f3, rs1, rs2) => { const v = Number(BigInt.asUintN(13, imm)); return ((((v >> 12) & 1) << 31) | (((v >> 5) & 63) << 25) | (rs2 << 20) | (rs1 << 15) | (f3 << 12) | (((v >> 1) & 15) << 8) | (((v >> 11) & 1) << 7) | 0x63) >>> 0; };
  const encU = (imm, opc, rd) => (((Number(BigInt.asUintN(20, imm))) << 12) | (rd << 7) | opc) >>> 0;
  const encJ = (imm, rd) => { const v = Number(BigInt.asUintN(21, imm)); return ((((v >> 20) & 1) << 31) | (((v >> 1) & 1023) << 21) | (((v >> 11) & 1) << 20) | (((v >> 12) & 255) << 12) | (rd << 7) | 0x6f) >>> 0; };
  const fits = (v, bits) => v >= -(1n << BigInt(bits - 1)) && v < 1n << BigInt(bits - 1);

  function encodeIns(it, addr, out, ev, res) {
    const fail = (m) => { throw new AsmError(m, it.file, it.line); };
    let { op } = it; const O = it.ops;
    const need = (n) => { if (O.length !== n) fail(`${op} takes ${n} operand${n === 1 ? "" : "s"}, got ${O.length}: "${it.src}"`); };
    const memop = (s) => { const mm = /^(.*)\((\s*\w+\s*)\)$/.exec(s.trim()); if (!mm) return null; const off = mm[1].trim() === "" ? 0n : ev(mm[1], hiLoHook(addr)); return { off, base: reg(mm[2], fail) }; };
    const hiLoHook = (pc) => (fn, inner) => {
      if (fn === "hi") { const v = ev(inner); return BigInt.asIntN(20, (v + 0x800n) >> 12n); }
      if (fn === "lo") { const v = ev(inner); return BigInt.asIntN(12, v); }
      if (fn === "pcrel_hi") { const v = ev(inner); return BigInt.asIntN(20, (v - pc + 0x800n) >> 12n); }
      if (fn === "pcrel_lo") {   // the operand is the label of the auipc
        const la = ev(inner); const au = it.__codeLookup ? null : null; void au;
        const target = pcrelTargets.get(Number(la));
        if (target === undefined) throw new Error(`%pcrel_lo(${inner}) must name the label of an auipc that uses %pcrel_hi`);
        return BigInt.asIntN(12, target - la);
      }
      throw new Error("bad relocation");
    };
    const imm = (s, bits, what) => { const v = ev(s, hiLoHook(addr)); if (!fits(v, bits)) fail(`${what || "immediate"} ${v} does not fit in ${bits} signed bits (range ${-(1n << BigInt(bits - 1))} … ${(1n << BigInt(bits - 1)) - 1n})`); return v; };
    const target = (s, bits) => { const v = ev(s); const d = v - addr; if (d & 1n) fail("branch target is not 2-byte aligned"); if (!fits(d, bits)) fail(`branch target ${s} is too far away (${d} bytes) for a ${bits}-bit offset`); return d; };
    const emit = (word, x) => out.push(Object.assign({ word }, x));
    const pcAt = (k) => addr + BigInt(4 * k);
    // pseudo-instruction rewrites
    const rw = (nop, nops) => { op = nop; O.length = 0; O.push(...nops); };
    switch (op) {
      case "nop": need(0); rw("addi", ["zero", "zero", "0"]); break;
      case "mv": need(2); rw("addi", [O[0], O[1], "0"]); break;
      case "not": need(2); rw("xori", [O[0], O[1], "-1"]); break;
      case "neg": need(2); rw("sub", [O[0], "zero", O[1]]); break;
      case "negw": need(2); rw("subw", [O[0], "zero", O[1]]); break;
      case "sext.w": need(2); rw("addiw", [O[0], O[1], "0"]); break;
      case "zext.b": need(2); rw("andi", [O[0], O[1], "255"]); break;
      case "seqz": need(2); rw("sltiu", [O[0], O[1], "1"]); break;
      case "snez": need(2); rw("sltu", [O[0], "zero", O[1]]); break;
      case "sltz": need(2); rw("slt", [O[0], O[1], "zero"]); break;
      case "sgtz": need(2); rw("slt", [O[0], "zero", O[1]]); break;
      case "beqz": need(2); rw("beq", [O[0], "zero", O[1]]); break;
      case "bnez": need(2); rw("bne", [O[0], "zero", O[1]]); break;
      case "blez": need(2); rw("bge", ["zero", O[0], O[1]]); break;
      case "bgez": need(2); rw("bge", [O[0], "zero", O[1]]); break;
      case "bltz": need(2); rw("blt", [O[0], "zero", O[1]]); break;
      case "bgtz": need(2); rw("blt", ["zero", O[0], O[1]]); break;
      case "bgt": need(3); rw("blt", [O[1], O[0], O[2]]); break;
      case "ble": need(3); rw("bge", [O[1], O[0], O[2]]); break;
      case "bgtu": need(3); rw("bltu", [O[1], O[0], O[2]]); break;
      case "bleu": need(3); rw("bgeu", [O[1], O[0], O[2]]); break;
      case "j": need(1); rw("jal", ["zero", O[0]]); break;
      case "jr": need(1); rw("jalr", ["zero", O[0], "0"]); break;
      case "ret": need(0); rw("jalr", ["zero", "ra", "0"]); break;
      case "jal": if (O.length === 1) rw("jal", ["ra", O[0]]); break;
      case "jalr": if (O.length === 1) rw("jalr", ["ra", O[0], "0"]); else if (O.length === 2 && /\(/.test(O[1])) { const mm = /^(.*)\((.*)\)$/.exec(O[1]); rw("jalr", [O[0], mm[2], mm[1] || "0"]); } break;
      case "fmv.s": case "fmv.d": need(2); rw("fsgnj." + op.slice(-1), [O[0], O[1], O[1]]); break;
      case "fneg.s": case "fneg.d": need(2); rw("fsgnjn." + op.slice(-1), [O[0], O[1], O[1]]); break;
      case "fabs.s": case "fabs.d": need(2); rw("fsgnjx." + op.slice(-1), [O[0], O[1], O[1]]); break;
      case "rdcycle": case "rdtime": case "rdinstret": need(1); rw("csrrs", [O[0], { rdcycle: "0xc00", rdtime: "0xc01", rdinstret: "0xc02" }[op], "zero"]); break;
      case "csrr": need(2); rw("csrrs", [O[0], O[1], "zero"]); break;
      case "frflags": case "frcsr": case "frrm": need(1); rw("csrrs", [O[0], { frflags: "1", frrm: "2", frcsr: "3" }[op], "zero"]); break;
    }
    if (op === "li") { it.expand.forEach(([o2, rd, rs, v], k) => emitBasic(o2, rd, rs, v, k)); return; }
    function emitBasic(o2, rd, rs, v, k) {
      if (o2 === "lui") emit(encU(v, 0x37, rd), { x: "lui", rd, imm: s64(v << 12n) });
      else if (o2 === "slli") emit(encR(0, 1, 0x13, rd, rs, Number(v) & 31) | ((Number(v) >> 5) << 25), { x: "slli", rd, rs1: rs, imm: v });
      else { const f = I[o2]; emit(encI(v, f[0], f[1], rd, rs), { x: o2, rd, rs1: rs, imm: v }); }
      void k;
    }
    if (op === "la" || op === "lla") {
      need(2); const rd = reg(O[0], fail); const v = ev(O[1]); const d = v - addr;
      const hi = BigInt.asIntN(20, (d + 0x800n) >> 12n), lo = BigInt.asIntN(12, d);
      emit(encU(hi, 0x17, rd), { x: "auipc", rd, imm: s64(hi << 12n) });
      emit(encI(lo, 0, 0x13, rd, rd), { x: "addi", rd, rs1: rd, imm: lo });
      return;
    }
    if (op === "call" || op === "tail") {
      need(1); const v = ev(O[0]); const d = v - addr; const rd = op === "call" ? 1 : 6;
      const hi = BigInt.asIntN(20, (d + 0x800n) >> 12n), lo = BigInt.asIntN(12, d);
      emit(encU(hi, 0x17, rd), { x: "auipc", rd, imm: s64(hi << 12n) });
      emit(encI(lo, 0, 0x67, op === "call" ? 1 : 0, rd), { x: "jalr", rd: op === "call" ? 1 : 0, rs1: rd, imm: lo });
      return;
    }
    if (R[op]) { need(3); const [f7, f3, opc] = R[op]; const rd = reg(O[0], fail), rs1 = reg(O[1], fail), rs2 = reg(O[2], fail); emit(encR(f7, f3, opc, rd, rs1, rs2), { x: op, rd, rs1, rs2 }); return; }
    if (SH[op]) { need(3); const [f7, f3, opc, bits] = SH[op]; const rd = reg(O[0], fail), rs1 = reg(O[1], fail); const sh = ev(O[2]); if (sh < 0n || sh >= 1n << BigInt(bits)) fail(`shift amount ${sh} out of range 0…${(1 << bits) - 1}`);
      emit((((f7 << (bits === 6 ? 26 : 25)) >>> 0) | (Number(sh) << 20) | (rs1 << 15) | (f3 << 12) | (rd << 7) | opc) >>> 0, { x: op, rd, rs1, imm: sh }); return; }
    if (UNARY_ZBB[op] !== undefined) { need(2); const rd = reg(O[0], fail), rs1 = reg(O[1], fail); const f = UNARY_ZBB[op]; emit(((f << 20) | (rs1 << 15) | ((op === "rev8" || op === "orc.b" ? 5 : 1) << 12) | (rd << 7) | 0x13) >>> 0, { x: op, rd, rs1 }); return; }
    if (I[op]) {
      need(3); const rd = reg(O[0], fail), rs1 = reg(O[1], fail); const v = imm(O[2], 12);
      emit(encI(v, I[op][0], I[op][1], rd, rs1), { x: op, rd, rs1, imm: v }); return;
    }
    if (LD[op] !== undefined) {
      const fl = op[0] === "f"; need(2); const rd = fl ? freg(O[0], fail) : reg(O[0], fail);
      const mo = memop(O[1]);
      if (!mo) {   // load from a symbol: auipc rd, hi; l? rd, lo(rd)
        if (fl) fail(`${op} from a symbol needs a temporary register: use la t0, sym; ${op} ${O[0]}, 0(t0)`);
        const v = ev(O[1]); const d = v - addr; const hi = BigInt.asIntN(20, (d + 0x800n) >> 12n), lo = BigInt.asIntN(12, d);
        emit(encU(hi, 0x17, rd), { x: "auipc", rd, imm: s64(hi << 12n) });
        emit(encI(lo, LD[op], 0x03, rd, rd), { x: op, rd, rs1: rd, imm: lo }); return;
      }
      if (!fits(mo.off, 12)) fail(`offset ${mo.off} does not fit in 12 signed bits`);
      emit(encI(mo.off, LD[op], fl ? 0x07 : 0x03, rd, mo.base), { x: op, rd, rs1: mo.base, imm: mo.off }); return;
    }
    if (ST[op] !== undefined) {
      const fl = op[0] === "f"; const rs2 = fl ? freg(O[0], fail) : reg(O[0], fail);
      const mo = O[1] && memop(O[1]);
      if (!mo) {
        if (O.length !== 3) fail(`${op} to a symbol needs a temporary register: ${op} ${O[0]}, ${O[1]}, t0`);
        const tmp = reg(O[2], fail); const v = ev(O[1]); const d = v - addr; const hi = BigInt.asIntN(20, (d + 0x800n) >> 12n), lo = BigInt.asIntN(12, d);
        emit(encU(hi, 0x17, tmp), { x: "auipc", rd: tmp, imm: s64(hi << 12n) });
        emit(encS(lo, ST[op], fl ? 0x27 : 0x23, tmp, rs2), { x: op, rs1: tmp, rs2, imm: lo }); return;
      }
      need(2); if (!fits(mo.off, 12)) fail(`offset ${mo.off} does not fit in 12 signed bits`);
      emit(encS(mo.off, ST[op], fl ? 0x27 : 0x23, mo.base, rs2), { x: op, rs1: mo.base, rs2, imm: mo.off }); return;
    }
    if (BR[op] !== undefined) { need(3); const rs1 = reg(O[0], fail), rs2 = reg(O[1], fail); const d = target(O[2], 13); emit(encB(d, BR[op], rs1, rs2), { x: op, rs1, rs2, imm: d }); return; }
    if (op === "jal") { need(2); const rd = reg(O[0], fail); const d = target(O[1], 21); emit(encJ(d, rd), { x: "jal", rd, imm: d }); return; }
    if (op === "lui" || op === "auipc") {
      need(2); const rd = reg(O[0], fail);
      const v = ev(O[1], hiLoHook(addr));
      if (v < -(1n << 19n) || v >= 1n << 20n) fail(`${op} immediate ${v} does not fit in 20 bits`);
      if (op === "auipc" && /%pcrel_hi\s*\(/.test(O[1])) { const sym = /%pcrel_hi\s*\((.*)\)/.exec(O[1])[1]; pcrelTargets.set(Number(addr), ev(sym)); }
      emit(encU(v, op === "lui" ? 0x37 : 0x17, rd), { x: op, rd, imm: s64(BigInt.asIntN(20, v) << 12n) }); return;
    }
    let am;
    if ((am = /^(lr|sc|amoswap|amoadd|amoxor|amoand|amoor|amomin|amomax|amominu|amomaxu)\.([wd])(\.aqrl|\.aq|\.rl)?$/.exec(op))) {
      const f5 = { lr: 2, sc: 3, amoswap: 1, amoadd: 0, amoxor: 4, amoand: 12, amoor: 8, amomin: 16, amomax: 20, amominu: 24, amomaxu: 28 }[am[1]];
      const aq = am[3] && am[3].includes("aq") ? 1 : 0, rl = am[3] && am[3].includes("rl") ? 1 : 0;
      const rd = reg(O[0], fail); let rs2 = 0, memS;
      if (am[1] === "lr") { need(2); memS = O[1]; } else { need(3); rs2 = reg(O[1], fail); memS = O[2]; }
      const mo = memop(memS); if (!mo || mo.off !== 0n) fail(`${op} needs an address operand of the form (reg) or 0(reg)`);
      emit(encR((f5 << 2) | (aq << 1) | rl, am[2] === "d" ? 3 : 2, 0x2f, rd, mo.base, rs2), { x: "amo", amo: am[1], w: am[2] === "w", rd, rs1: mo.base, rs2 });
      return;
    }
    if (op === "ecall") { need(0); emit(0x73, { x: "ecall" }); return; }
    if (op === "ebreak") { need(0); emit(0x100073, { x: "ebreak" }); return; }
    if (op === "fence" || op === "fence.i" || op === "pause") { emit(op === "fence.i" ? 0x100f : 0x0ff0000f, { x: "fence" }); return; }
    if (op === "csrrs" || op === "csrrw" || op === "csrrc") {
      need(3); const rd = reg(O[0], fail); const csr = Number(ev(O[1])); const rs1 = reg(O[2], fail);
      emit(((csr << 20) | (rs1 << 15) | ({ csrrw: 1, csrrs: 2, csrrc: 3 }[op] << 12) | (rd << 7) | 0x73) >>> 0, { x: op, rd, rs1, csr }); return;
    }
    // floating point
    let mm;
    if ((mm = /^(\w+)\.([sd])$/.exec(op)) && FOPS[mm[1]]) {
      const [f7b, rs2f, f3] = FOPS[mm[1]]; const dbl = mm[2] === "d" ? 1 : 0;
      const toX = ["feq", "flt", "fle", "fclass"].includes(mm[1]);
      const nsrc = rs2f === null ? 2 : 1; need(1 + nsrc);
      const rd = toX ? reg(O[0], fail) : freg(O[0], fail), rs1 = freg(O[1], fail), rs2 = nsrc === 2 ? freg(O[2], fail) : rs2f;
      emit(encR(f7b | dbl, f3 === null ? 7 : f3, 0x53, rd, rs1, rs2), { x: mm[1], dbl: !!dbl, rd, rs1, rs2, toX }); return;
    }
    if ((mm = /^(\w+)\.([sd])$/.exec(op)) && FMA[mm[1]]) {
      need(4); const dbl = mm[2] === "d" ? 1 : 0; const rd = freg(O[0], fail), rs1 = freg(O[1], fail), rs2 = freg(O[2], fail), rs3 = freg(O[3], fail);
      emit(((rs3 << 27) | (dbl << 25) | (rs2 << 20) | (rs1 << 15) | (7 << 12) | (rd << 7) | FMA[mm[1]]) >>> 0, { x: mm[1], dbl: !!dbl, rd, rs1, rs2, rs3 }); return;
    }
    if ((mm = /^fcvt\.(w|wu|l|lu|s|d)\.(w|wu|l|lu|s|d)$/.exec(op))) {
      const [, to, from] = mm; const fp = (k) => k === "s" || k === "d";
      need(O.length === 3 ? 3 : 2);
      const rm = O[2] ? { rne: 0, rtz: 1, rdn: 2, rup: 3, rmm: 4, dyn: 7 }[O[2].trim()] : to === "d" && (from === "s" || from === "w" || from === "wu") ? 0 : 7;
      if (rm === undefined) fail(`unknown rounding mode ${O[2]}`);
      const rd = fp(to) ? freg(O[0], fail) : reg(O[0], fail), rs1 = fp(from) ? freg(O[1], fail) : reg(O[1], fail);
      const ik = { w: 0, wu: 1, l: 2, lu: 3 };
      let f7, rs2;
      if (fp(to) && fp(from)) { f7 = to === "s" ? 0x20 : 0x21; rs2 = from === "s" ? 0 : 1; }
      else if (fp(to)) { f7 = to === "s" ? 0x68 : 0x69; rs2 = ik[from]; }
      else { f7 = from === "s" ? 0x60 : 0x61; rs2 = ik[to]; }
      emit(encR(f7, rm, 0x53, rd, rs1, rs2), { x: "fcvt", to, from, rd, rs1, rm: fp(to) || rm !== 7 ? rm : 1 }); return;
    }
    if ((mm = /^fmv\.(x\.w|x\.d|w\.x|d\.x)$/.exec(op))) {
      need(2); const toX = mm[1][0] === "x"; const dbl = /d/.test(mm[1]);
      const rd = toX ? reg(O[0], fail) : freg(O[0], fail), rs1 = toX ? freg(O[1], fail) : reg(O[1], fail);
      emit(encR((toX ? 0x70 : 0x78) | (dbl ? 1 : 0), 0, 0x53, rd, rs1, 0), { x: "fmv", toX, dbl, rd, rs1 }); return;
    }
    if (/^v/.test(op)) fail(`vector instruction "${op}" is not simulated (the course covers RVV conceptually)`);
    fail(`unknown instruction "${op}"`);
  }
  const pcrelTargets = new Map();

  /* ------------------------------------------------------------ machine */
  const STACK_TOP = 0x7ffff000n, STACK_SIZE = 0x100000n;
  const f32 = new Float32Array(1), u32a = new Uint32Array(f32.buffer), f64 = new Float64Array(1), u64a = new BigUint64Array(f64.buffer);
  const boxS = (x) => { f32[0] = x; return 0xffffffff00000000n | BigInt(u32a[0]); };
  const unboxS = (b) => { if (b >> 32n !== 0xffffffffn) return NaN; u32a[0] = Number(b & 0xffffffffn); return f32[0]; };
  const boxD = (x) => { f64[0] = x; return u64a[0]; };
  const unboxD = (b) => { u64a[0] = b; return f64[0]; };

  class Fault extends Error { constructor(msg, code) { super(msg); this.code = code; } }

  class Machine {
    constructor(prog, opts = {}) {
      this.p = prog;
      this.x = new Array(32).fill(0n); this.f = new Array(32).fill(0n);
      this.regions = [];
      for (const s of ["text", "rodata", "data", "bss"]) {
        const size = Number((prog.sizes[s] + 0xfffn) & ~0xfffn) || 0;
        if (!size) continue;
        const mem = new Uint8Array(size); mem.set(prog.image[s]);
        this.regions.push({ name: s, lo: prog.base[s], hi: prog.base[s] + BigInt(size), mem, w: s === "data" || s === "bss" });
      }
      const heapBase = this.regions.length ? this.regions[this.regions.length - 1].hi + 0x10000n : 0x200000n;
      this.heap = { name: "heap", lo: heapBase, hi: heapBase, mem: new Uint8Array(0), w: true };
      this.regions.push(this.heap);
      this.stack = { name: "stack", lo: STACK_TOP - STACK_SIZE, hi: STACK_TOP, mem: new Uint8Array(Number(STACK_SIZE)), w: true };
      this.regions.push(this.stack);
      // initial stack: argc = 1, argv[0] -> "prog", NULL, envp NULL, auxv AT_NULL
      let sp = STACK_TOP - 64n;
      this.store(STACK_TOP - 16n, 8, 0x676f7270n);   // "prog"
      [1n, STACK_TOP - 16n, 0n, 0n, 0n, 0n].forEach((v, k) => this.store(sp + BigInt(8 * k), 8, v));
      this.x[2] = sp;
      this.pc = prog.start; this.out = ""; this.err = ""; this.stdin = opts.stdin || ""; this.inPos = 0;
      this.steps = 0; this.exited = null; this.trapLog = null; this.fflags = 0;
    }
    region(a, n) { for (const r of this.regions) if (a >= r.lo && a + BigInt(n) <= r.hi) return r; return null; }
    load(a, n) {
      a = u64(a); const r = this.region(a, n);
      if (!r) throw new Fault(`segmentation fault: read of ${n} byte${n > 1 ? "s" : ""} at 0x${a.toString(16)}, which is not mapped`, 139);
      const o = Number(a - r.lo); let v = 0n;
      for (let k = n - 1; k >= 0; k--) v = (v << 8n) | BigInt(r.mem[o + k]);
      return v;
    }
    store(a, n, v) {
      a = u64(a); const r = this.region(a, n);
      if (!r) throw new Fault(`segmentation fault: write of ${n} byte${n > 1 ? "s" : ""} at 0x${a.toString(16)}, which is not mapped`, 139);
      if (!r.w && this.pc !== null && this.steps) throw new Fault(`segmentation fault: write to read-only ${r.name} memory at 0x${a.toString(16)}`, 139);
      const o = Number(a - r.lo);
      if (this.trapLog) { const old = []; for (let k = 0; k < n; k++) old.push(r.mem[o + k]); this.trapLog.push([r, o, old]); }
      for (let k = 0; k < n; k++) { r.mem[o + k] = Number(v & 0xffn); v >>= 8n; }
    }
    setX(rd, v) { if (rd) this.x[rd] = u64(v); }
    step() {
      if (this.exited !== null) return;
      const pc = this.pc;
      const d = this.p.code.get(Number(pc));
      if (!d) {
        if (pc === null) throw new Fault("there is no _start symbol: the program needs a .globl _start entry point", 1);
        if (this.region(pc, 4)) throw new Fault(`illegal instruction at 0x${pc.toString(16)} (execution ran past your code into data, or into padding: a missing ret or exit?)`, 132);
        throw new Fault(`segmentation fault: jumped to 0x${pc.toString(16)}, which is not code${pc === 0n ? " (a ret with ra = 0? did a call overwrite ra without saving it?)" : ""}`, 139);
      }
      this.steps++;
      let next = pc + 4n;
      const X = this.x, rs1 = X[d.rs1 ?? 0], rs2 = X[d.rs2 ?? 0];
      const S1 = s64(rs1), S2 = s64(rs2);
      const sh6 = rs2 & 63n, sh5 = rs2 & 31n;
      switch (d.x) {
        case "add": this.setX(d.rd, rs1 + rs2); break; case "sub": this.setX(d.rd, rs1 - rs2); break;
        case "sll": this.setX(d.rd, rs1 << sh6); break; case "srl": this.setX(d.rd, rs1 >> sh6); break; case "sra": this.setX(d.rd, S1 >> sh6); break;
        case "slt": this.setX(d.rd, S1 < S2 ? 1n : 0n); break; case "sltu": this.setX(d.rd, rs1 < rs2 ? 1n : 0n); break;
        case "xor": this.setX(d.rd, rs1 ^ rs2); break; case "or": this.setX(d.rd, rs1 | rs2); break; case "and": this.setX(d.rd, rs1 & rs2); break;
        case "addw": this.setX(d.rd, s32(rs1 + rs2)); break; case "subw": this.setX(d.rd, s32(rs1 - rs2)); break;
        case "sllw": this.setX(d.rd, s32(rs1 << sh5)); break; case "srlw": this.setX(d.rd, s32((rs1 & 0xffffffffn) >> sh5)); break; case "sraw": this.setX(d.rd, s32(s32(rs1) >> sh5)); break;
        case "mul": this.setX(d.rd, rs1 * rs2); break;
        case "mulh": this.setX(d.rd, (S1 * S2) >> 64n); break; case "mulhu": this.setX(d.rd, (rs1 * rs2) >> 64n); break; case "mulhsu": this.setX(d.rd, (S1 * rs2) >> 64n); break;
        case "div": this.setX(d.rd, S2 === 0n ? -1n : S1 === -(1n << 63n) && S2 === -1n ? S1 : S1 / S2); break;
        case "divu": this.setX(d.rd, rs2 === 0n ? M64 : rs1 / rs2); break;
        case "rem": this.setX(d.rd, S2 === 0n ? S1 : S1 === -(1n << 63n) && S2 === -1n ? 0n : S1 % S2); break;
        case "remu": this.setX(d.rd, rs2 === 0n ? rs1 : rs1 % rs2); break;
        case "mulw": this.setX(d.rd, s32(rs1 * rs2)); break;
        case "divw": { const a = s32(rs1), b = s32(rs2); this.setX(d.rd, b === 0n ? -1n : a === -(1n << 31n) && b === -1n ? a : s32(a / b)); break; }
        case "divuw": { const a = rs1 & 0xffffffffn, b = rs2 & 0xffffffffn; this.setX(d.rd, b === 0n ? -1n : s32(a / b)); break; }
        case "remw": { const a = s32(rs1), b = s32(rs2); this.setX(d.rd, b === 0n ? a : a === -(1n << 31n) && b === -1n ? 0n : s32(a % b)); break; }
        case "remuw": { const a = rs1 & 0xffffffffn, b = rs2 & 0xffffffffn; this.setX(d.rd, b === 0n ? s32(a) : s32(a % b)); break; }
        case "sh1add": this.setX(d.rd, (rs1 << 1n) + rs2); break; case "sh2add": this.setX(d.rd, (rs1 << 2n) + rs2); break; case "sh3add": this.setX(d.rd, (rs1 << 3n) + rs2); break;
        case "andn": this.setX(d.rd, rs1 & ~rs2); break; case "orn": this.setX(d.rd, rs1 | ~rs2); break; case "xnor": this.setX(d.rd, ~(rs1 ^ rs2)); break;
        case "min": this.setX(d.rd, S1 < S2 ? rs1 : rs2); break; case "max": this.setX(d.rd, S1 > S2 ? rs1 : rs2); break;
        case "minu": this.setX(d.rd, rs1 < rs2 ? rs1 : rs2); break; case "maxu": this.setX(d.rd, rs1 > rs2 ? rs1 : rs2); break;
        case "rol": this.setX(d.rd, (rs1 << sh6) | (rs1 >> ((64n - sh6) & 63n) & (sh6 ? M64 : 0n))); break;
        case "ror": this.setX(d.rd, (rs1 >> sh6) | ((rs1 << ((64n - sh6) & 63n)) & (sh6 ? M64 : 0n))); break;
        case "rori": { const k = d.imm; this.setX(d.rd, (rs1 >> k) | (k ? rs1 << (64n - k) : 0n)); break; }
        case "clz": { let n = 0n; for (let b = 63n; b >= 0n && !((rs1 >> b) & 1n); b--) n++; this.setX(d.rd, n); break; }
        case "ctz": { let n = 0n; for (let b = 0n; b < 64n && !((rs1 >> b) & 1n); b++) n++; this.setX(d.rd, n); break; }
        case "cpop": { let n = 0n, v = rs1; while (v) { n += v & 1n; v >>= 1n; } this.setX(d.rd, n); break; }
        case "sext.b": this.setX(d.rd, BigInt.asIntN(8, rs1)); break; case "sext.h": this.setX(d.rd, BigInt.asIntN(16, rs1)); break;
        case "rev8": { let v = rs1, r = 0n; for (let k = 0; k < 8; k++) { r = (r << 8n) | (v & 0xffn); v >>= 8n; } this.setX(d.rd, r); break; }
        case "orc.b": { let r = 0n; for (let k = 0n; k < 8n; k++) if ((rs1 >> (8n * k)) & 0xffn) r |= 0xffn << (8n * k); this.setX(d.rd, r); break; }
        case "addi": this.setX(d.rd, rs1 + d.imm); break; case "addiw": this.setX(d.rd, s32(rs1 + d.imm)); break;
        case "slti": this.setX(d.rd, S1 < d.imm ? 1n : 0n); break; case "sltiu": this.setX(d.rd, rs1 < u64(d.imm) ? 1n : 0n); break;
        case "xori": this.setX(d.rd, rs1 ^ u64(d.imm)); break; case "ori": this.setX(d.rd, rs1 | u64(d.imm)); break; case "andi": this.setX(d.rd, rs1 & u64(d.imm)); break;
        case "slli": this.setX(d.rd, rs1 << d.imm); break; case "srli": this.setX(d.rd, rs1 >> d.imm); break; case "srai": this.setX(d.rd, S1 >> d.imm); break;
        case "slliw": this.setX(d.rd, s32(rs1 << d.imm)); break; case "srliw": this.setX(d.rd, s32((rs1 & 0xffffffffn) >> d.imm)); break; case "sraiw": this.setX(d.rd, s32(s32(rs1) >> d.imm)); break;
        case "lui": this.setX(d.rd, d.imm); break; case "auipc": this.setX(d.rd, pc + d.imm); break;
        case "jal": this.setX(d.rd, pc + 4n); next = pc + d.imm; break;
        case "jalr": { const t = (rs1 + d.imm) & ~1n; this.setX(d.rd, pc + 4n); next = u64(t); break; }
        case "beq": if (rs1 === rs2) next = pc + d.imm; break; case "bne": if (rs1 !== rs2) next = pc + d.imm; break;
        case "blt": if (S1 < S2) next = pc + d.imm; break; case "bge": if (S1 >= S2) next = pc + d.imm; break;
        case "bltu": if (rs1 < rs2) next = pc + d.imm; break; case "bgeu": if (rs1 >= rs2) next = pc + d.imm; break;
        case "lb": this.setX(d.rd, BigInt.asIntN(8, this.load(rs1 + d.imm, 1))); break; case "lbu": this.setX(d.rd, this.load(rs1 + d.imm, 1)); break;
        case "lh": this.setX(d.rd, BigInt.asIntN(16, this.load(rs1 + d.imm, 2))); break; case "lhu": this.setX(d.rd, this.load(rs1 + d.imm, 2)); break;
        case "lw": this.setX(d.rd, s32(this.load(rs1 + d.imm, 4))); break; case "lwu": this.setX(d.rd, this.load(rs1 + d.imm, 4)); break;
        case "ld": this.setX(d.rd, this.load(rs1 + d.imm, 8)); break;
        case "sb": this.store(rs1 + d.imm, 1, rs2); break; case "sh": this.store(rs1 + d.imm, 2, rs2); break;
        case "sw": this.store(rs1 + d.imm, 4, rs2); break; case "sd": this.store(rs1 + d.imm, 8, rs2); break;
        case "flw": this.f[d.rd] = 0xffffffff00000000n | this.load(rs1 + d.imm, 4); break;
        case "fld": this.f[d.rd] = this.load(rs1 + d.imm, 8); break;
        case "fsw": this.store(rs1 + d.imm, 4, this.f[d.rs2] & 0xffffffffn); break;
        case "fsd": this.store(rs1 + d.imm, 8, this.f[d.rs2]); break;
        case "ecall": this.syscall(); if (this.exited !== null) next = pc; break;
        case "ebreak": throw new Fault("ebreak: breakpoint trap (SIGTRAP)", 133);
        case "fence": break;
        case "amo": {
          const n = d.w ? 4 : 8, a = rs1, ext = (v) => (d.w ? s32(v) : v);
          if (a % BigInt(n)) throw new Fault(`misaligned atomic access at 0x${a.toString(16)} (atomics need ${n}-byte alignment)`, 135);
          if (d.amo === "lr") { this.setX(d.rd, ext(this.load(a, n))); this.resv = a; break; }
          if (d.amo === "sc") { if (this.resv === a) { this.store(a, n, rs2 & (d.w ? 0xffffffffn : M64)); this.setX(d.rd, 0n); } else this.setX(d.rd, 1n); this.resv = null; break; }
          const old = this.load(a, n), so = d.w ? s32(old) : BigInt.asIntN(64, old), sb = d.w ? s32(rs2) : BigInt.asIntN(64, rs2);
          const ub = d.w ? rs2 & 0xffffffffn : rs2;
          let nv;
          switch (d.amo) {
            case "amoswap": nv = rs2; break; case "amoadd": nv = old + rs2; break;
            case "amoxor": nv = old ^ rs2; break; case "amoand": nv = old & rs2; break; case "amoor": nv = old | rs2; break;
            case "amomin": nv = so < sb ? old : rs2; break; case "amomax": nv = so > sb ? old : rs2; break;
            case "amominu": nv = old < ub ? old : ub; break; case "amomaxu": nv = old > ub ? old : ub; break;
          }
          this.store(a, n, BigInt.asUintN(n * 8, nv)); this.setX(d.rd, ext(old)); break;
        }
        case "csrrs": case "csrrw": case "csrrc": {
          const v = d.csr === 0xc00 || d.csr === 0xc02 ? BigInt(this.steps) : d.csr === 0xc01 ? BigInt(this.steps) : d.csr === 1 ? BigInt(this.fflags) : 0n;
          this.setX(d.rd, v); if (d.csr === 1 && d.x === "csrrw") this.fflags = Number(rs1 & 31n); break;
        }
        default: this.fp(d);
      }
      this.pc = next;
    }
    fp(d) {
      const rd = (dbl) => (dbl ? unboxD : unboxS);
      const get = (r) => (d.dbl ? unboxD(this.f[r]) : unboxS(this.f[r]));
      const put = (v) => { this.f[d.rd] = d.dbl ? boxD(v) : boxS(Math.fround(v)); };
      const fr = d.dbl ? (v) => v : Math.fround;
      void rd;
      switch (d.x) {
        case "fadd": put(fr(get(d.rs1) + get(d.rs2))); break; case "fsub": put(fr(get(d.rs1) - get(d.rs2))); break;
        case "fmul": put(fr(get(d.rs1) * get(d.rs2))); break; case "fdiv": put(fr(get(d.rs1) / get(d.rs2))); break;
        case "fsqrt": put(Math.sqrt(get(d.rs1))); break;
        case "fmin": { const a = get(d.rs1), b = get(d.rs2); put(Number.isNaN(a) ? b : Number.isNaN(b) ? a : Math.min(a, b)); break; }
        case "fmax": { const a = get(d.rs1), b = get(d.rs2); put(Number.isNaN(a) ? b : Number.isNaN(b) ? a : Math.max(a, b)); break; }
        case "fsgnj": case "fsgnjn": case "fsgnjx": {
          const sb = d.dbl ? 63n : 31n; const a = this.f[d.rs1], b = this.f[d.rs2];
          let s = (b >> sb) & 1n; if (d.x === "fsgnjn") s ^= 1n; if (d.x === "fsgnjx") s ^= (a >> sb) & 1n;
          const v = (a & ~(1n << sb)) | (s << sb); this.f[d.rd] = d.dbl ? v : 0xffffffff00000000n | (v & 0xffffffffn); break;
        }
        case "feq": this.setX(d.rd, get(d.rs1) === get(d.rs2) ? 1n : 0n); break;
        case "flt": this.setX(d.rd, get(d.rs1) < get(d.rs2) ? 1n : 0n); break;
        case "fle": this.setX(d.rd, get(d.rs1) <= get(d.rs2) ? 1n : 0n); break;
        case "fclass": { const v = get(d.rs1); let c;
          if (v === -Infinity) c = 0; else if (v === Infinity) c = 7; else if (Number.isNaN(v)) c = 9; else if (Object.is(v, -0)) c = 3; else if (v === 0) c = 4;
          else { const sub = Math.abs(v) < (d.dbl ? 2.2250738585072014e-308 : 1.1754943508222875e-38); c = v < 0 ? (sub ? 2 : 1) : (sub ? 5 : 6); }
          this.setX(d.rd, 1n << BigInt(c)); break; }
        case "fmadd": put(fr(get(d.rs1) * get(d.rs2) + get(d.rs3))); break; case "fmsub": put(fr(get(d.rs1) * get(d.rs2) - get(d.rs3))); break;
        case "fnmsub": put(fr(-(get(d.rs1) * get(d.rs2)) + get(d.rs3))); break; case "fnmadd": put(fr(-(get(d.rs1) * get(d.rs2)) - get(d.rs3))); break;
        case "fmv": if (d.toX) this.setX(d.rd, d.dbl ? this.f[d.rs1] : s32(this.f[d.rs1] & 0xffffffffn)); else this.f[d.rd] = d.dbl ? this.x[d.rs1] : 0xffffffff00000000n | (this.x[d.rs1] & 0xffffffffn); break;
        case "fcvt": {
          const isF = (k) => k === "s" || k === "d";
          if (isF(d.to) && isF(d.from)) { const v = d.from === "d" ? unboxD(this.f[d.rs1]) : unboxS(this.f[d.rs1]); this.f[d.rd] = d.to === "d" ? boxD(v) : boxS(Math.fround(v)); }
          else if (isF(d.to)) { const xv = this.x[d.rs1]; const n = d.from === "w" ? Number(s32(xv)) : d.from === "wu" ? Number(xv & 0xffffffffn) : d.from === "l" ? Number(s64(xv)) : Number(xv); this.f[d.rd] = d.to === "d" ? boxD(n) : boxS(Math.fround(n)); }
          else {
            const v = d.from === "d" ? unboxD(this.f[d.rs1]) : unboxS(this.f[d.rs1]);
            const rnd = [(x) => { const r = Math.round(x); return Math.abs(x % 1) === 0.5 ? 2 * Math.round(x / 2) : r; }, Math.trunc, Math.floor, Math.ceil, (x) => Math.sign(x) * Math.round(Math.abs(x))][d.rm] || Math.trunc;
            const lim = { w: [-(2 ** 31), 2 ** 31 - 1], wu: [0, 2 ** 32 - 1], l: [-(2 ** 63), 2 ** 63], lu: [0, 2 ** 64] }[d.to];
            let r;
            if (Number.isNaN(v)) r = { w: 2n ** 31n - 1n, wu: 2n ** 32n - 1n, l: 2n ** 63n - 1n, lu: M64 }[d.to];
            else { const q = rnd(v); if (q < lim[0]) r = BigInt(lim[0]); else if (q >= lim[1] && (d.to === "l" || d.to === "lu")) r = d.to === "l" ? 2n ** 63n - 1n : M64; else if (q > lim[1]) r = BigInt(lim[1]); else r = BigInt(q); }
            this.setX(d.rd, d.to === "w" || d.to === "wu" ? s32(r) : r);
          }
          break;
        }
        default: throw new Fault(`instruction ${d.x} is not implemented in the simulator`, 132);
      }
    }
    syscall() {
      const n = Number(this.x[17]), a0 = this.x[10], a1 = this.x[11], a2 = this.x[12];
      switch (n) {
        case 64: {  // write(fd, buf, len)
          const len = Number(a2); let s = "";
          if (len < 0 || len > 1 << 24) { this.setX(10, -14n); break; }
          const bytes = []; for (let k = 0; k < len; k++) bytes.push(Number(this.load(a1 + BigInt(k), 1)));
          try { s = new TextDecoder().decode(new Uint8Array(bytes)); } catch (e) { s = String.fromCharCode(...bytes); }
          if (a0 === 1n) this.out += s; else if (a0 === 2n) this.err += s; else { this.setX(10, -9n); break; }
          if (this.out.length > 1 << 20) throw new Fault("output limit (1 MB) exceeded: an infinite printing loop?", 1);
          this.setX(10, BigInt(len)); break;
        }
        case 63: {  // read(fd, buf, len)
          if (a0 !== 0n) { this.setX(10, -9n); break; }
          const bytes = typeof TextEncoder !== "undefined" ? new TextEncoder().encode(this.stdin) : Buffer.from(this.stdin);
          const len = Math.min(Number(a2), bytes.length - this.inPos);
          for (let k = 0; k < len; k++) this.store(a1 + BigInt(k), 1, BigInt(bytes[this.inPos + k]));
          this.inPos += len; this.setX(10, BigInt(len)); break;
        }
        case 93: case 94: this.exited = Number(a0 & 0xffn); break;
        case 214: {  // brk
          const h = this.heap;
          if (a0 === 0n || a0 < h.lo) { this.setX(10, h.hi); break; }
          const want = Number(a0 - h.lo); if (want > 64 << 20) { this.setX(10, h.hi); break; }
          const mem = new Uint8Array(want); mem.set(h.mem.subarray(0, Math.min(want, h.mem.length))); h.mem = mem; h.hi = a0; this.setX(10, a0); break;
        }
        case 172: this.setX(10, 4242n); break;     // getpid
        case 57: this.setX(10, 0n); break;         // close
        default: this.setX(10, -38n);              // ENOSYS
      }
    }
  }

  /* ------------------------------------------------------------ public helpers */
  const backend = "RISC-V RV64IMFD · course simulator in your browser";
  function diagOf(e) { return e instanceof AsmError ? `${e.file}:${e.line}: Error: ${e.message}` : String(e.message || e); }
  function exec(units, stdin, maxSteps) {
    let prog;
    pcrelTargets.clear();
    try { prog = assemble(units); } catch (e) { return { compiled: false, diag: diagOf(e), backend }; }
    if (prog.start === null) return { compiled: false, diag: `${units[0].name}: Error: no _start label. A program for the simulator starts at a global _start:\n    .globl _start\n_start:`, backend };
    const m = new Machine(prog, { stdin });
    const limit = maxSteps || 50000000;
    try {
      while (m.exited === null) { m.step(); if (m.steps > limit) { return { compiled: true, diag: "", out: m.out, err: m.err + `\n[simulator] stopped after ${limit.toLocaleString()} instructions: an infinite loop?`, code: 124, timedOut: true, backend, steps: m.steps }; } }
    } catch (e) {
      if (!(e instanceof Fault)) throw e;
      const d = prog.code.get(Number(m.pc));
      return { compiled: true, diag: "", out: m.out, err: m.err + `[simulator] ${e.message}${d ? `\n  at ${d.file}:${d.line}: ${d.src}` : ""}`, code: e.code, backend, steps: m.steps };
    }
    return { compiled: true, diag: "", out: m.out, err: m.err, code: m.exited, backend, steps: m.steps };
  }
  let HARN = null;
  async function harness() {
    if (HARN) return HARN;
    if (typeof root.RVSIM_HARNESS === "string") return (HARN = root.RVSIM_HARNESS);
    const base = (typeof document !== "undefined" && document.querySelector('script[src*="rvsim.js"]')) ? document.querySelector('script[src*="rvsim.js"]').src.replace(/rvsim\.js.*$/, "") : "assets/";
    const r = await fetch(base + "harness_rv.s"); HARN = await r.text(); return HARN;
  }
  const API = {
    assemble, Machine, AsmError, Fault,
    runProgram(src, { stdin = "", maxSteps } = {}) { return exec([{ name: "program.s", src }], stdin, maxSteps); },
    async runTests(code, tests) { const h = await harness(); return exec([{ name: "your_code.s", src: code }, { name: "harness_rv.s", src: h }, { name: "tests.s", src: tests }], "", 200000000); },
    runTestsSync(code, tests, h) { return exec([{ name: "your_code.s", src: code }, { name: "harness_rv.s", src: h }, { name: "tests.s", src: tests }], "", 200000000); },
    listing(src) {
      pcrelTargets.clear();
      let prog; try { prog = assemble([{ name: "program.s", src }]); } catch (e) { return diagOf(e); }
      const out = []; let last = -1;
      for (const d of prog.listing) {
        const hex = d.word.toString(16).padStart(8, "0");
        const text = disasm(d);
        out.push(`${d.addr.toString(16).padStart(6, " ")}:  ${hex}   ${text.padEnd(28)}${d.line !== last ? `# line ${d.line}: ${d.src}` : ""}`);
        last = d.line;
      }
      return out.join("\n") || "(no instructions)";
    },
    debugger: mountDebugger,
  };
  function disasm(d) {
    const r = (i) => ABI[i], fr = (i) => FABI[i];
    const im = (v) => (v === undefined ? "" : s64(BigInt(v)).toString());
    switch (d.x) {
      case "lui": case "auipc": return `${d.x} ${r(d.rd)}, 0x${BigInt.asUintN(20, d.imm >> 12n).toString(16)}`;
      case "jal": return `jal ${r(d.rd)}, ${(d.addr + d.imm).toString(16)}`;
      case "jalr": return `jalr ${r(d.rd)}, ${im(d.imm)}(${r(d.rs1)})`;
      case "beq": case "bne": case "blt": case "bge": case "bltu": case "bgeu": return `${d.x} ${r(d.rs1)}, ${r(d.rs2)}, ${(d.addr + d.imm).toString(16)}`;
      case "lb": case "lh": case "lw": case "ld": case "lbu": case "lhu": case "lwu": return `${d.x} ${r(d.rd)}, ${im(d.imm)}(${r(d.rs1)})`;
      case "flw": case "fld": return `${d.x} ${fr(d.rd)}, ${im(d.imm)}(${r(d.rs1)})`;
      case "sb": case "sh": case "sw": case "sd": return `${d.x} ${r(d.rs2)}, ${im(d.imm)}(${r(d.rs1)})`;
      case "fsw": case "fsd": return `${d.x} ${fr(d.rs2)}, ${im(d.imm)}(${r(d.rs1)})`;
      case "ecall": case "ebreak": case "fence": return d.x;
      case "csrrs": case "csrrw": case "csrrc": return `${d.x} ${r(d.rd)}, 0x${d.csr.toString(16)}, ${r(d.rs1)}`;
      case "fmv": return d.toX ? `fmv.x.${d.dbl ? "d" : "w"} ${r(d.rd)}, ${fr(d.rs1)}` : `fmv.${d.dbl ? "d" : "w"}.x ${fr(d.rd)}, ${r(d.rs1)}`;
      case "fcvt": { const isF = (k) => k === "s" || k === "d"; return `fcvt.${d.to}.${d.from} ${isF(d.to) ? fr(d.rd) : r(d.rd)}, ${isF(d.from) ? fr(d.rs1) : r(d.rs1)}`; }
    }
    if (d.dbl !== undefined) {
      const suf = d.dbl ? ".d" : ".s";
      if (d.rs3 !== undefined) return `${d.x}${suf} ${fr(d.rd)}, ${fr(d.rs1)}, ${fr(d.rs2)}, ${fr(d.rs3)}`;
      const dst = d.toX ? r(d.rd) : fr(d.rd);
      return ["fsqrt", "fclass"].includes(d.x) ? `${d.x}${suf} ${dst}, ${fr(d.rs1)}` : `${d.x}${suf} ${dst}, ${fr(d.rs1)}, ${fr(d.rs2)}`;
    }
    if (d.rs2 !== undefined) return `${d.x} ${r(d.rd)}, ${r(d.rs1)}, ${r(d.rs2)}`;
    if (d.imm !== undefined) return `${d.x} ${r(d.rd)}, ${r(d.rs1)}, ${im(d.imm)}`;
    return `${d.x} ${r(d.rd)}, ${r(d.rs1)}`;
  }

  /* ------------------------------------------------------------ step debugger UI */
  function mountDebugger(outEl, src, stdin) {
    const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
    pcrelTargets.clear();
    let prog;
    try { prog = assemble([{ name: "program.s", src }]); } catch (e) { outEl.hidden = false; outEl.className = "output err"; outEl.innerHTML = `<div class="o-sec o-cerr"><div class="o-title">✗ Assembly failed</div><pre>${esc(diagOf(e))}</pre></div>`; return; }
    if (prog.start === null) { outEl.hidden = false; outEl.className = "output err"; outEl.textContent = "No _start label: the debugger starts at a global _start."; return; }
    let m, hist, err, prevX, prevF, bps = new Set();
    const lines = src.split("\n");
    outEl.hidden = false; outEl.className = "output rvdbg";
    outEl.innerHTML = `<div class="tr-head"><span class="tr-tag">RISC-V debugger</span><span class="tr-title">Click a line number to set a breakpoint</span></div>
      <div class="tr-body"><div class="tr-code"></div><div class="tr-side"><div class="tr-regs"></div><div class="tr-stack"></div></div></div>
      <div class="tr-ctl"><button class="btn small ghost d-reset">⏮ Reset</button><button class="btn small ghost d-back">◀ Back</button><button class="btn small d-step">Step ▶</button>
      <button class="btn small ghost d-cont">Continue ⏩</button><label class="d-allregs"><input type="checkbox"> all registers</label><span class="tr-status"></span></div><div class="tr-out" hidden></div>`;
    const q = (s) => outEl.querySelector(s);
    const usedX = new Set([1, 2, 10]);
    prog.listing.forEach((d) => ["rd", "rs1", "rs2"].forEach((k) => { if (d[k] !== undefined && !(d.dbl !== undefined && k !== "rd" && !d.toX) && d.x !== "fmv") usedX.add(d[k]); }));
    usedX.delete(0);
    const usedF = new Set(); prog.listing.forEach((d) => { if (d.dbl !== undefined || /^f(l|s)[wd]$/.test(d.x) || d.x === "fcvt" || d.x === "fmv") ["rd", "rs1", "rs2", "rs3"].forEach((k) => { if (d[k] !== undefined && (k !== "rd" || !d.toX)) usedF.add(d[k]); }); });
    function reset() { m = new Machine(prog, { stdin }); hist = []; err = ""; prevX = m.x.slice(); prevF = m.f.slice(); render(); }
    function snapshot() { m.trapLog = []; return { x: m.x.slice(), f: m.f.slice(), pc: m.pc, out: m.out.length, err: m.err.length, steps: m.steps, exited: m.exited, inPos: m.inPos, log: m.trapLog, heapHi: m.heap.hi, heapMem: m.heap.mem }; }
    function stepOnce() {
      const s = snapshot(); prevX = m.x.slice(); prevF = m.f.slice();
      try { m.step(); } catch (e) { if (!(e instanceof Fault)) throw e; err = e.message; }
      m.trapLog = null; hist.push(s); if (hist.length > 20000) hist.shift();
    }
    function back() {
      const s = hist.pop(); if (!s) return;
      for (let k = s.log.length - 1; k >= 0; k--) { const [r, o, old] = s.log[k]; old.forEach((b, i) => (r.mem[o + i] = b)); }
      m.x = s.x; m.f = s.f; m.pc = s.pc; m.out = m.out.slice(0, s.out); m.err = m.err.slice(0, s.err); m.steps = s.steps; m.exited = s.exited; m.inPos = s.inPos; m.heap.hi = s.heapHi; m.heap.mem = s.heapMem;
      err = ""; prevX = m.x.slice(); prevF = m.f.slice(); render();
    }
    const hex = (v) => "0x" + v.toString(16).padStart(16, "0").replace(/(.{4})(?=.)/g, "$1_");
    function render() {
      const d = prog.code.get(Number(m.pc));
      const curLine = m.exited === null && d ? d.line : -1;
      q(".tr-code").innerHTML = lines.map((l, i) => `<div class="tr-line${i + 1 === curLine ? " cur" : ""}${bps.has(i + 1) ? " bp" : ""}"><span class="tr-ln" data-l="${i + 1}">${i + 1}</span><span>${esc(l) || "&nbsp;"}</span></div>`).join("");
      outEl.querySelectorAll(".tr-ln").forEach((el) => (el.onclick = () => { const l = +el.dataset.l; bps.has(l) ? bps.delete(l) : bps.add(l); render(); }));
      const cur = q(".tr-line.cur"); if (cur) { const box = q(".tr-code"); const top = cur.offsetTop - box.offsetTop; if (top < box.scrollTop || top > box.scrollTop + box.clientHeight - 30) box.scrollTop = top - 60; }
      const all = q(".d-allregs input").checked;
      const xs = all ? [...Array(31).keys()].map((k) => k + 1) : [...usedX].sort((a, b) => a - b);
      let h = `<table><tr class="${m.pc !== null ? "" : ""}"><th>pc</th><td class="hx">${hex(m.pc)}</td><td>${d ? `line ${d.line}${d.parts > 1 ? ` (${d.part + 1}/${d.parts})` : ""}` : ""}</td></tr>`;
      h += xs.map((k) => `<tr class="${m.x[k] !== prevX[k] ? "chg" : ""}"><th>${ABI[k]}<span class="muted"> x${k}</span></th><td class="hx">${hex(m.x[k])}</td><td>${s64(m.x[k])}</td></tr>`).join("");
      const fs = all ? [...Array(32).keys()] : [...usedF].sort((a, b) => a - b);
      h += fs.map((k) => `<tr class="${m.f[k] !== prevF[k] ? "chg" : ""}"><th>${FABI[k]}</th><td class="hx">${hex(m.f[k])}</td><td>${unboxD(m.f[k]) === unboxD(m.f[k]) && m.f[k] >> 32n !== 0xffffffffn ? unboxD(m.f[k]) : unboxS(m.f[k])}</td></tr>`).join("");
      q(".tr-regs").innerHTML = h + "</table>";
      const sp = m.x[2]; const rows = [];
      for (let k = 0; k < 10; k++) { const a = sp + BigInt(8 * k); if (a >= STACK_TOP) break; let v; try { v = m.load(a, 8); } catch (e) { break; } rows.push(`<tr><th>0x${a.toString(16)}</th><td>${s64(v)}</td><td class="muted">${k === 0 ? "← sp" : `sp+${8 * k}`}${a === m.x[8] ? " ← s0/fp" : ""}</td></tr>`); }
      q(".tr-stack").innerHTML = `<div class="tr-sub">Stack (8-byte slots from sp upwards)</div><table>${rows.join("")}</table>`;
      const st = err ? `⚠ ${err}` : m.exited !== null ? `■ exit(${m.exited}) after ${m.steps} instructions` : `${m.steps} instructions executed`;
      q(".tr-status").textContent = st; q(".tr-status").className = "tr-status" + (err ? " bad" : m.exited !== null ? " good" : "");
      if (m.out || m.err) { q(".tr-out").hidden = false; q(".tr-out").innerHTML = `<div class="tr-sub">Program output</div><pre>${esc(m.out)}${m.err ? `<span class="bad">${esc(m.err)}</span>` : ""}</pre>`; } else q(".tr-out").hidden = true;
      const stop = m.exited !== null || !!err;
      q(".d-step").disabled = stop; q(".d-cont").disabled = stop; q(".d-back").disabled = !hist.length;
    }
    q(".d-step").onclick = () => { stepOnce(); render(); };
    q(".d-back").onclick = back;
    q(".d-reset").onclick = reset;
    q(".d-allregs input").onchange = render;
    q(".d-cont").onclick = () => {
      let k = 0; const startLine = (prog.code.get(Number(m.pc)) || {}).line;
      do { stepOnce(); k++; const d = prog.code.get(Number(m.pc)); if (d && bps.has(d.line) && d.part === 0 && !(k === 0 && d.line === startLine)) break; } while (m.exited === null && !err && k < 200000);
      if (k >= 200000 && m.exited === null && !err) err = "paused after 200,000 instructions (an infinite loop?)";
      prevX = hist.length ? hist[hist.length - 1].x : prevX; render();
    };
    reset();
  }

  root.RVSim = API;
  if (typeof module !== "undefined" && module.exports) module.exports = API;
})(typeof window !== "undefined" ? window : globalThis);
