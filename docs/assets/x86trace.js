/* Assembly Mastery – x86-64 step-by-step tracer.
 * A small interpreter for the subset of x86-64 (Intel syntax, GNU as style) used in the course's walkthroughs.
 * Blocks rendered by the site look like
 *   <div class="x86trace" data-title="..."><textarea hidden>code</textarea></div>
 * Code may contain `@` directives:
 *   @ rdi=5 rsi=-3          initial register values (decimal or 0x hex)
 *   @ show rax rdi rsi rcx  registers to display (default: the ones the code uses)
 *   @ stack                 show the stack panel
 *   @ mem arr               show the memory starting at label arr
 * Supported: mov movzx movsx movsxd lea add sub adc sbb inc dec neg cmp mul imul div idiv and or xor not test
 * shl sal shr sar rol ror push pop call ret jmp jcc cmovcc setcc xchg cqo cdq cdqe cwde nop leave syscall(write, exit)
 * bt popcnt lzcnt tzcnt bsr bsf bswap, data directives .byte .word .short .long .int .quad .ascii .asciz .string .zero .space .fill .align. */
(function () {
  "use strict";
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const M64 = (1n << 64n) - 1n;
  const mask = (w) => (1n << BigInt(w)) - 1n;
  const sx = (v, w) => { v &= mask(w); return v & (1n << BigInt(w - 1)) ? v - (1n << BigInt(w)) : v; };
  const NAMES64 = ["rax", "rcx", "rdx", "rbx", "rsp", "rbp", "rsi", "rdi", "r8", "r9", "r10", "r11", "r12", "r13", "r14", "r15"];
  const REG = {};
  const legacy = { rax: ["eax", "ax", "al", "ah"], rbx: ["ebx", "bx", "bl", "bh"], rcx: ["ecx", "cx", "cl", "ch"], rdx: ["edx", "dx", "dl", "dh"],
                   rsi: ["esi", "si", "sil"], rdi: ["edi", "di", "dil"], rbp: ["ebp", "bp", "bpl"], rsp: ["esp", "sp", "spl"] };
  NAMES64.forEach((r) => {
    REG[r] = { r, w: 64, hi: false };
    if (legacy[r]) {
      const [d, w, b, h] = legacy[r];
      REG[d] = { r, w: 32 }; REG[w] = { r, w: 16 }; REG[b] = { r, w: 8 }; if (h) REG[h] = { r, w: 8, hi: true };
    } else {
      REG[r + "d"] = { r, w: 32 }; REG[r + "w"] = { r, w: 16 }; REG[r + "b"] = { r, w: 8 };
    }
  });
  const SIZES = { byte: 8, word: 16, dword: 32, qword: 64 };
  const CC = {
    e: (f) => f.ZF, z: (f) => f.ZF, ne: (f) => !f.ZF, nz: (f) => !f.ZF,
    l: (f) => f.SF !== f.OF, nge: (f) => f.SF !== f.OF, ge: (f) => f.SF === f.OF, nl: (f) => f.SF === f.OF,
    le: (f) => f.ZF || f.SF !== f.OF, ng: (f) => f.ZF || f.SF !== f.OF, g: (f) => !f.ZF && f.SF === f.OF, nle: (f) => !f.ZF && f.SF === f.OF,
    b: (f) => f.CF, c: (f) => f.CF, nae: (f) => f.CF, ae: (f) => !f.CF, nb: (f) => !f.CF, nc: (f) => !f.CF,
    be: (f) => f.CF || f.ZF, na: (f) => f.CF || f.ZF, a: (f) => !f.CF && !f.ZF, nbe: (f) => !f.CF && !f.ZF,
    s: (f) => f.SF, ns: (f) => !f.SF, o: (f) => f.OF, no: (f) => !f.OF, p: (f) => f.PF, pe: (f) => f.PF, np: (f) => !f.PF, po: (f) => !f.PF,
  };
  const parity = (v) => { let x = Number(v & 0xffn), p = 1; while (x) { p ^= x & 1; x >>= 1; } return !!p; };

  function parseNum(s) {
    s = s.trim();
    let m;
    if ((m = /^'(\\?.)'$/.exec(s))) { const c = m[1]; return BigInt(c.length === 2 ? ({ n: 10, t: 9, 0: 0, "\\": 92, "'": 39 }[c[1]] ?? c.charCodeAt(1)) : c.charCodeAt(0)); }
    if (/^-?0x[0-9a-f]+$/i.test(s)) return s[0] === "-" ? -BigInt(s.slice(1)) : BigInt(s);
    if (/^-?0b[01]+$/i.test(s)) return s[0] === "-" ? -BigInt(s.slice(1)) : BigInt(s);
    if (/^-?\d+$/.test(s)) return BigInt(s);
    return null;
  }

  /* ------------------------------------------------------------ assembler (to an internal form) */
  function assemble(src) {
    const lines = src.split("\n");
    const prog = [], labels = {}, init = {}, show = [], memShow = [];
    let stackPanel = false, section = "text";
    const data = []; let dataAddr = 0x404000;
    const dataBytes = new Map();
    const pendingData = [];
    const numeric = []; let seq = 0;
    lines.forEach((raw, idx) => {
      let line = raw.replace(/\s+#.*$/, "").replace(/^#.*$/, "").replace(/\/\*.*?\*\//g, "");
      const t = line.trim();
      if (!t) return;
      if (t.startsWith("@")) {
        const d = t.slice(1).trim();
        if (/^show\b/.test(d)) show.push(...d.slice(4).trim().split(/[\s,]+/).filter(Boolean));
        else if (/^stack\b/.test(d)) stackPanel = true;
        else if (/^mem\b/.test(d)) memShow.push(...d.slice(3).trim().split(/[\s,]+/).filter(Boolean));
        else d.split(/\s+/).forEach((kv) => { const [k, v] = kv.split("="); if (k && v !== undefined) init[k.toLowerCase()] = parseNum(v); });
        return;
      }
      let rest = t;
      let m;
      while ((m = /^([A-Za-z_.$][\w.$]*|\d+):\s*/.exec(rest))) {
        if (/^\d+$/.test(m[1])) { numeric.push({ n: m[1], at: section === "text" ? prog.length : dataAddr, kind: section === "text" ? "code" : "data", seq: seq++ }); rest = rest.slice(m[0].length); continue; }
        if (section === "text") labels[m[1]] = { kind: "code", at: prog.length };
        else labels[m[1]] = { kind: "data", at: dataAddr };
        rest = rest.slice(m[0].length);
      }
      if (!rest) return;
      if (rest.startsWith(".")) {
        const [dir, ...argv] = rest.split(/\s+/);
        const args = rest.slice(dir.length).trim();
        if (/^\.(text)$/.test(dir) || (dir === ".section" && /\.text/.test(args))) { section = "text"; return; }
        if (/^\.(data|bss|rodata)$/.test(dir) || dir === ".section") { section = "data"; return; }
        if (section !== "data") return;   // .globl, .intel_syntax, .type ... are ignored
        const put = (v, n) => { pendingData.push({ addr: dataAddr, v, n }); dataAddr += n; };
        const vals = () => args.split(",").map((s) => s.trim()).filter(Boolean);
        if (dir === ".byte") vals().forEach((v) => put(v, 1));
        else if (dir === ".word" || dir === ".short" || dir === ".2byte") vals().forEach((v) => put(v, 2));
        else if (dir === ".long" || dir === ".int" || dir === ".4byte") vals().forEach((v) => put(v, 4));
        else if (dir === ".quad" || dir === ".8byte") vals().forEach((v) => put(v, 8));
        else if (dir === ".ascii" || dir === ".asciz" || dir === ".string") {
          const sm = /^"((?:[^"\\]|\\.)*)"$/.exec(args);
          if (!sm) throw new Error(`line ${idx + 1}: bad string`);
          const s = sm[1].replace(/\\n/g, "\n").replace(/\\t/g, "\t").replace(/\\"/g, '"').replace(/\\0/g, "\0").replace(/\\\\/g, "\\");
          for (const ch of s) put(String(ch.charCodeAt(0)), 1);
          if (dir !== ".ascii") put("0", 1);
        } else if (dir === ".zero" || dir === ".space" || dir === ".skip") { const n = Number(parseNum(vals()[0])); for (let i = 0; i < n; i++) put("0", 1); }
        else if (dir === ".fill") { const [n, sz, v] = vals(); for (let i = 0; i < Number(parseNum(n)); i++) put(v || "0", Number(parseNum(sz || "1"))); }
        else if (dir === ".align" || dir === ".balign" || dir === ".p2align") { let a = Number(parseNum(vals()[0])); if (dir === ".p2align") a = 1 << a; while (dataAddr % a) put("0", 1); }
        return;
      }
      if (section !== "text") return;
      const sp = rest.search(/\s/);
      const op = (sp < 0 ? rest : rest.slice(0, sp)).toLowerCase();
      const opsTxt = sp < 0 ? "" : rest.slice(sp + 1).trim();
      const ops = [];
      let depth = 0, cur = "";
      for (const ch of opsTxt) {
        if (ch === "[") depth++; if (ch === "]") depth--;
        if (ch === "," && !depth) { ops.push(cur.trim()); cur = ""; } else cur += ch;
      }
      if (cur.trim()) ops.push(cur.trim());
      prog.push({ op, ops, line: idx, text: rest, seq: seq++ });
    });
    // numeric local labels: `1:` defines, `1b` / `1f` refer to the nearest one backwards / forwards
    prog.forEach((p) => {
      p.ops = p.ops.map((o) => o.replace(/\b(\d+)([bf])\b/g, (all, n, dir) => {
        const c = numeric.filter((x) => x.n === n && (dir === "b" ? x.seq < p.seq : x.seq > p.seq));
        if (!c.length) return all;
        const pick = dir === "b" ? c[c.length - 1] : c[0];
        const name = `.L${n}${dir}_${pick.seq}`;
        labels[name] = { kind: pick.kind, at: pick.at };
        return name;
      }));
    });
    pendingData.forEach(({ addr, v, n }) => {
      let val = parseNum(v);
      if (val === null) { if (labels[v]) val = BigInt(labels[v].at); else throw new Error(`unknown value ${v}`); }
      val = BigInt.asUintN(n * 8, val);
      for (let i = 0; i < n; i++) dataBytes.set(addr + i, Number((val >> BigInt(8 * i)) & 0xffn));
    });
    return { prog, labels, init, show, memShow, stackPanel, lines, dataBytes, dataEnd: dataAddr };
  }

  /* ------------------------------------------------------------ machine */
  const STACK_TOP = 0x7ffffffde000;
  class Machine {
    constructor(asm) {
      this.a = asm;
      this.reg = {}; NAMES64.forEach((r) => (this.reg[r] = 0n));
      this.reg.rsp = BigInt(STACK_TOP);
      this.changed = new Set(); this.memChanged = new Set();
      for (const [k, v] of Object.entries(asm.init)) {
        if (REG[k]) this.write(k, v);
      }
      this.f = { CF: false, ZF: false, SF: false, OF: false, PF: false, DF: false };
      this.mem = new Map(asm.dataBytes);
      this.pc = asm.labels.main && asm.labels.main.kind === "code" ? asm.labels.main.at : asm.labels._start ? asm.labels._start.at : 0;
      this.out = ""; this.done = false; this.status = ""; this.steps = 0;
      this.changed = new Set(); this.memChanged = new Set();
      this.retDepth = 0;
      // a return address for a top-level `ret`
      this.push64(0xdeadn);
      this.baseRsp = this.reg.rsp;
    }
    clone() {
      const m = Object.create(Machine.prototype);
      Object.assign(m, this); m.reg = { ...this.reg }; m.f = { ...this.f }; m.mem = new Map(this.mem);
      m.changed = new Set(); m.memChanged = new Set();
      return m;
    }
    read(name) {
      const R = REG[name]; const v = this.reg[R.r];
      if (R.hi) return (v >> 8n) & 0xffn;
      return v & mask(R.w);
    }
    write(name, val) {
      const R = REG[name]; let v = this.reg[R.r];
      val = BigInt.asUintN(R.w, BigInt(val));
      if (R.w === 64) v = val;
      else if (R.w === 32) v = val;                        // a 32-bit write zero-extends into the full register
      else if (R.hi) v = (v & ~0xff00n) | (val << 8n);
      else v = (v & ~mask(R.w)) | val;
      this.reg[R.r] = v & M64; this.changed.add(R.r);
    }
    loadN(addr, bytes) { let v = 0n; for (let i = bytes - 1; i >= 0; i--) v = (v << 8n) | BigInt(this.mem.get(addr + i) || 0); return v; }
    storeN(addr, bytes, val) { val = BigInt.asUintN(bytes * 8, val); for (let i = 0; i < bytes; i++) { this.mem.set(addr + i, Number((val >> BigInt(8 * i)) & 0xffn)); this.memChanged.add(addr + i); } }
    push64(v) { this.reg.rsp = (this.reg.rsp - 8n) & M64; this.storeN(Number(this.reg.rsp), 8, v); this.changed.add("rsp"); }
    pop64() { const v = this.loadN(Number(this.reg.rsp), 8); this.reg.rsp = (this.reg.rsp + 8n) & M64; this.changed.add("rsp"); return v; }

    /* operand decoding */
    opnd(s, sizeHint) {
      let t = s.trim(), m;
      const low = t.toLowerCase();
      if (REG[low]) return { k: "r", name: low, w: REG[low].w };
      let w = null;
      if ((m = /^(byte|word|dword|qword)\s+(ptr\s+)?(.*)$/i.exec(t))) { w = SIZES[m[1].toLowerCase()]; t = m[3].trim(); }
      if ((m = /^(?:\w+:)?\[(.*)\]$/.exec(t)) || (m = /^(?:offset\s+)?([A-Za-z_.$][\w.$]*)$/.exec(t) && this.a.labels[t] && this.a.labels[t].kind === "data" && !/^offset/i.test(s) ? [null, t] : null)) {
        return { k: "m", addr: this.ea(m[1]), w: w || sizeHint || null };
      }
      if ((m = /^offset\s+([A-Za-z_.$][\w.$]*)$/i.exec(t)) && this.a.labels[m[1]]) return { k: "i", v: BigInt(this.a.labels[m[1]].at), w: null };
      const n = parseNum(t);
      if (n !== null) return { k: "i", v: n, w: null };
      if (this.a.labels[t]) return { k: "l", name: t };
      throw new Error(`cannot understand operand "${s}"`);
    }
    ea(expr) {
      let sum = 0n;
      const e = expr.replace(/\s+/g, "").replace(/-/g, "+-");
      for (let term of e.split("+").filter(Boolean)) {
        let neg = false;
        if (term[0] === "-") { neg = true; term = term.slice(1); }
        let v;
        const mm = /^(\w+)\*(\d)$/.exec(term) || /^(\d)\*(\w+)$/.exec(term);
        if (mm) {
          const [r, s] = REG[mm[1].toLowerCase()] ? [mm[1], mm[2]] : [mm[2], mm[1]];
          v = this.read(r.toLowerCase()) * BigInt(s);
        } else if (term.toLowerCase() === "rip") v = 0n;
        else if (REG[term.toLowerCase()]) v = this.read(term.toLowerCase());
        else if (this.a.labels[term]) v = BigInt(this.a.labels[term].at);
        else { v = parseNum(term); if (v === null) throw new Error(`cannot understand address term "${term}"`); }
        sum += neg ? -v : v;
      }
      return Number(BigInt.asUintN(64, sum));
    }
    get(o, w) {
      if (o.k === "r") return this.read(o.name);
      if (o.k === "i") return BigInt.asUintN(w, o.v);
      if (o.k === "m") { const v = this.loadN(o.addr, (o.w || w) / 8); return v; }
      throw new Error("bad source operand");
    }
    put(o, w, v) {
      if (o.k === "r") return this.write(o.name, v);
      if (o.k === "m") return this.storeN(o.addr, (o.w || w) / 8, v);
      throw new Error("cannot write to that operand");
    }
    width(a, b) { const w = (a && a.k === "r" ? a.w : a && a.w) || (b && b.k === "r" ? b.w : b && b.w); if (!w) throw new Error("operand size is ambiguous: add qword ptr / dword ptr / byte ptr"); return w; }
    setZS(r, w) { r &= mask(w); this.f.ZF = r === 0n; this.f.SF = !!(r >> BigInt(w - 1)); this.f.PF = parity(r); }
    addFlags(a, b, carry, w, sub) {
      const mw = mask(w);
      let r;
      if (!sub) { const full = a + b + carry; r = full & mw; this.f.CF = full > mw; this.f.OF = sx(a, w) >= 0n === sx(b, w) >= 0n && sx(r, w) >= 0n !== sx(a, w) >= 0n; }
      else { const full = a - b - carry; r = full & mw; this.f.CF = full < 0n; this.f.OF = sx(a, w) >= 0n !== sx(b, w) >= 0n && sx(r, w) >= 0n !== sx(a, w) >= 0n; }
      this.setZS(r, w); return r;
    }
    jumpTarget(o) {
      if (o.k === "l" && this.a.labels[o.name].kind === "code") return this.a.labels[o.name].at;
      throw new Error("jump target must be a code label");
    }

    /* movs/stos/lods/scas/cmps with b/w/d/q suffixes; probe = only check whether op is one */
    stringOp(op, probe) {
      const m = /^(movs|stos|lods|scas|cmps)([bwdq])$/.exec(op || "");
      if (!m) return false;
      if (probe) return true;
      const n = { b: 1, w: 2, d: 4, q: 8 }[m[2]], w = n * 8, step = BigInt(this.f.DF ? -n : n);
      const acc = { 1: "al", 2: "ax", 4: "eax", 8: "rax" }[n];
      const rsi = Number(this.reg.rsi), rdi = Number(this.reg.rdi);
      switch (m[1]) {
        case "movs": this.storeN(rdi, n, this.loadN(rsi, n)); break;
        case "stos": this.storeN(rdi, n, this.read(acc)); break;
        case "lods": this.write(acc, this.loadN(rsi, n)); break;
        case "scas": this.addFlags(this.read(acc), this.loadN(rdi, n), 0n, w, true); break;
        case "cmps": this.addFlags(this.loadN(rsi, n), this.loadN(rdi, n), 0n, w, true); break;
      }
      if (m[1] !== "stos" && m[1] !== "scas") { this.reg.rsi = (this.reg.rsi + step) & M64; this.changed.add("rsi"); }
      if (m[1] !== "lods") { this.reg.rdi = (this.reg.rdi + step) & M64; this.changed.add("rdi"); }
      return true;
    }
    step() {
      if (this.done) return;
      this.changed = new Set(); this.memChanged = new Set();
      const ins = this.a.prog[this.pc];
      if (!ins) { this.done = true; this.status = "reached the end of the code"; return; }
      this.steps++;
      let next = this.pc + 1;
      const op = ins.op, O = ins.ops;
      const o = (i, hint) => this.opnd(O[i], hint);
      let m;
      const arith = (fn) => { const d = o(0), s = O.length > 1 ? o(1) : null; const w = this.width(d, s); fn(d, s, w); };
      switch (op) {
        case "nop": case "endbr64": break;
        case "mov": arith((d, s, w) => this.put(d, w, this.get(s, w))); break;
        case "movabs": arith((d, s, w) => this.put(d, w, this.get(s, w))); break;
        case "movzx": { const d = o(0), s = o(1); const sw = s.k === "r" ? s.w : s.w || 8; this.put(d, d.w, this.get(s, sw)); break; }
        case "movsx": case "movsxd": { const d = o(0), s = o(1); const sw = s.k === "r" ? s.w : s.w || (op === "movsxd" ? 32 : 8); this.put(d, d.w, BigInt.asUintN(d.w, sx(this.get(s, sw), sw))); break; }
        case "cdqe": this.write("rax", BigInt.asUintN(64, sx(this.read("eax"), 32))); break;
        case "cwde": this.write("eax", BigInt.asUintN(32, sx(this.read("ax"), 16))); break;
        case "cqo": this.write("rdx", sx(this.read("rax"), 64) < 0n ? M64 : 0n); break;
        case "cdq": this.write("edx", sx(this.read("eax"), 32) < 0n ? 0xffffffffn : 0n); break;
        case "lea": { const d = o(0); const mm = /\[(.*)\]/.exec(O[1]); this.put(d, d.w, BigInt(this.ea(mm[1]))); break; }
        case "add": case "adc": arith((d, s, w) => this.put(d, w, this.addFlags(this.get(d, w), this.get(s, w), op === "adc" && this.f.CF ? 1n : 0n, w, false))); break;
        case "sub": case "sbb": arith((d, s, w) => this.put(d, w, this.addFlags(this.get(d, w), this.get(s, w), op === "sbb" && this.f.CF ? 1n : 0n, w, true))); break;
        case "cmp": arith((d, s, w) => this.addFlags(this.get(d, w), this.get(s, w), 0n, w, true)); break;
        case "inc": case "dec": arith((d, s, w) => { const cf = this.f.CF; this.put(d, w, this.addFlags(this.get(d, w), 1n, 0n, w, op === "dec")); this.f.CF = cf; }); break;
        case "neg": arith((d, s, w) => { const v = this.get(d, w); this.put(d, w, this.addFlags(0n, v, 0n, w, true)); this.f.CF = v !== 0n; }); break;
        case "not": arith((d, s, w) => this.put(d, w, ~this.get(d, w) & mask(w))); break;
        case "and": case "or": case "xor": case "test":
          arith((d, s, w) => {
            const a = this.get(d, w), b = this.get(s, w);
            const r = op === "or" ? a | b : op === "xor" ? a ^ b : a & b;
            this.f.CF = this.f.OF = false; this.setZS(r, w);
            if (op !== "test") this.put(d, w, r);
          }); break;
        case "shl": case "sal": case "shr": case "sar": case "rol": case "ror":
          arith((d, s, w) => {
            const cnt = Number(this.get(s, 8) & (w === 64 ? 63n : 31n));
            if (!cnt) return;
            let a = this.get(d, w), r;
            const W = BigInt(w), c = BigInt(cnt);
            if (op === "shl" || op === "sal") { r = (a << c) & mask(w); this.f.CF = !!((a >> (W - c)) & 1n); this.f.OF = !!(r >> (W - 1n)) !== this.f.CF; }
            else if (op === "shr") { r = a >> c; this.f.CF = !!((a >> (c - 1n)) & 1n); this.f.OF = !!(a >> (W - 1n)); }
            else if (op === "sar") { r = BigInt.asUintN(w, sx(a, w) >> c); this.f.CF = !!((sx(a, w) >> (c - 1n)) & 1n); this.f.OF = false; }
            else if (op === "rol") { const k = c % W; r = ((a << k) | (a >> (W - k))) & mask(w); this.f.CF = !!(r & 1n); this.put(d, w, r); return; }
            else { const k = c % W; r = ((a >> k) | (a << (W - k))) & mask(w); this.f.CF = !!(r >> (W - 1n)); this.put(d, w, r); return; }
            this.setZS(r, w); this.put(d, w, r);
          }); break;
        case "imul": {
          if (O.length === 1) {
            const s = o(0); const w = this.width(s); const a = sx(this.read(w === 64 ? "rax" : w === 32 ? "eax" : w === 16 ? "ax" : "al"), w);
            const p = a * sx(this.get(s, w), w);
            if (w === 8) this.write("ax", p); else { this.write(w === 64 ? "rax" : w === 32 ? "eax" : "ax", p); this.write(w === 64 ? "rdx" : w === 32 ? "edx" : "dx", p >> BigInt(w)); }
            this.f.CF = this.f.OF = sx(BigInt.asUintN(w, p), w) !== p;
          } else {
            const d = o(0), s = o(1); const w = d.w;
            const a = O.length === 3 ? sx(this.get(s, w), w) : sx(this.get(d, w), w);
            const b = O.length === 3 ? sx(this.get(o(2), w), w) : sx(this.get(s, w), w);
            const p = a * b; this.put(d, w, p); this.f.CF = this.f.OF = sx(BigInt.asUintN(w, p), w) !== p;
          }
          break;
        }
        case "mul": { const s = o(0); const w = this.width(s); const p = this.read(w === 64 ? "rax" : w === 32 ? "eax" : w === 16 ? "ax" : "al") * this.get(s, w);
          if (w === 8) this.write("ax", p); else { this.write(w === 64 ? "rax" : w === 32 ? "eax" : "ax", p); this.write(w === 64 ? "rdx" : w === 32 ? "edx" : "dx", p >> BigInt(w)); }
          this.f.CF = this.f.OF = (p >> BigInt(w)) !== 0n; break; }
        case "div": case "idiv": {
          const s = o(0); const w = this.width(s);
          const A = w === 64 ? ["rax", "rdx"] : w === 32 ? ["eax", "edx"] : ["ax", "dx"];
          let dividend = (this.read(A[1]) << BigInt(w)) | this.read(A[0]);
          let divisor = this.get(s, w);
          if (divisor === 0n) throw new Error("#DE: division by zero (the program would crash with SIGFPE)");
          let q, r;
          if (op === "idiv") { dividend = sx(dividend, 2 * w); divisor = sx(divisor, w); q = dividend / divisor; r = dividend % divisor; if (sx(BigInt.asUintN(w, q), w) !== q) throw new Error("#DE: quotient too large (the program would crash with SIGFPE)"); }
          else { q = dividend / divisor; r = dividend % divisor; if (q > mask(w)) throw new Error("#DE: quotient too large: did you forget to clear rdx (the program would crash with SIGFPE)?"); }
          this.write(A[0], q); this.write(A[1], r); break;
        }
        case "xchg": arith((d, s, w) => { const a = this.get(d, w), b = this.get(s, w); this.put(d, w, b); this.put(s, w, a); }); break;
        case "bswap": { const d = o(0); let v = this.get(d, d.w), r = 0n; for (let i = 0; i < d.w / 8; i++) { r = (r << 8n) | (v & 0xffn); v >>= 8n; } this.put(d, d.w, r); break; }
        case "popcnt": case "lzcnt": case "tzcnt": case "bsr": case "bsf": {
          const d = o(0), s = o(1); const w = d.w; const v = this.get(s, w);
          let r;
          if (op === "popcnt") { r = 0n; let x = v; while (x) { r += x & 1n; x >>= 1n; } this.f.ZF = v === 0n; this.f.CF = false; }
          else if (op === "lzcnt") { r = 0n; for (let i = w - 1; i >= 0 && !((v >> BigInt(i)) & 1n); i--) r++; this.f.CF = v === 0n; this.f.ZF = r === 0n; }
          else if (op === "tzcnt") { r = 0n; for (let i = 0; i < w && !((v >> BigInt(i)) & 1n); i++) r++; this.f.CF = v === 0n; this.f.ZF = r === 0n; }
          else { this.f.ZF = v === 0n; if (v === 0n) break; if (op === "bsr") { r = BigInt(v.toString(2).length - 1); } else { r = 0n; while (!((v >> r) & 1n)) r++; } }
          this.put(d, w, r); break;
        }
        case "bt": case "bts": case "btr": case "btc": arith((d, s, w) => {
          const k = (s.k === "i" ? BigInt.asUintN(8, s.v) : this.get(s, w)) % BigInt(w), v = this.get(d, w), bit = 1n << k;
          this.f.CF = !!(v & bit);
          if (op === "bts") this.put(d, w, v | bit); else if (op === "btr") this.put(d, w, v & ~bit); else if (op === "btc") this.put(d, w, v ^ bit);
        }); break;
        case "push": { const s = o(0, 64); this.push64(s.k === "i" ? BigInt.asUintN(64, s.v) : this.get(s, 64)); break; }
        case "pop": { const d = o(0, 64); this.put(d, 64, this.pop64()); break; }
        case "leave": this.reg.rsp = this.reg.rbp; this.write("rbp", this.pop64()); break;
        case "call": {
          const tgt = O[0].replace(/@plt$/i, "");
          if (this.a.labels[tgt] && this.a.labels[tgt].kind === "code") { this.push64(BigInt(1000000 + next)); next = this.a.labels[tgt].at; }
          else throw new Error(`call to "${O[0]}": only functions defined in this listing can be traced`);
          break;
        }
        case "ret": {
          const v = this.pop64();
          if (v === 0xdeadn) { this.done = true; this.status = `returned to the caller: rax = ${sx(this.reg.rax, 64)} (0x${this.reg.rax.toString(16)})`; next = this.pc; }
          else next = Number(v) - 1000000;
          break;
        }
        case "jmp": next = this.jumpTarget(o(0)); break;
        case "syscall": {
          const n = Number(this.reg.rax);
          if (n === 1) {
            const buf = Number(this.reg.rsi), len = Number(this.reg.rdx);
            let s = ""; for (let i = 0; i < len; i++) s += String.fromCharCode(this.mem.get(buf + i) || 0);
            this.out += s; this.write("rax", BigInt(len));
          } else if (n === 60 || n === 231) { this.done = true; this.status = `exit(${sx(this.reg.rdi, 32)})`; next = this.pc; }
          else throw new Error(`system call ${n} is not simulated here (write = 1 and exit = 60 are)`);
          this.changed.add("rcx"); this.changed.add("r11");
          break;
        }
        case "hlt": this.done = true; this.status = "hlt"; next = this.pc; break;
        case "cld": this.f.DF = false; break;
        case "std": this.f.DF = true; break;
        case "rep": case "repe": case "repz": case "repne": case "repnz": {
          const inner = (O[0] || "").trim().toLowerCase().split(/\s+/)[0];
          if (!this.stringOp(inner, true)) throw new Error(`"${op} ${inner}" is not supported by the tracer`);
          let guard = 0;
          while (this.reg.rcx !== 0n) {
            this.stringOp(inner, false);
            this.write("rcx", this.reg.rcx - 1n);
            if (/^(scas|cmps)/.test(inner)) { if ((op === "repe" || op === "repz") && !this.f.ZF) break; if ((op === "repne" || op === "repnz") && this.f.ZF) break; }
            if (++guard > 1000000) throw new Error("rep ran for more than a million iterations");
          }
          break;
        }
        default:
          if (this.stringOp(op, true)) { this.stringOp(op, false); break; }
          if ((m = /^j(\w+)$/.exec(op)) && CC[m[1]]) { if (CC[m[1]](this.f)) next = this.jumpTarget(o(0)); }
          else if ((m = /^cmov(\w+)$/.exec(op)) && CC[m[1]]) { const d = o(0), s = o(1); if (CC[m[1]](this.f)) this.put(d, d.w, this.get(s, d.w)); else if (d.w === 32) this.write(d.name, this.read(d.name)); }
          else if ((m = /^set(\w+)$/.exec(op)) && CC[m[1]]) { const d = o(0, 8); this.put(d, 8, CC[m[1]](this.f) ? 1n : 0n); }
          else if (op === "loop") { this.write("rcx", this.reg.rcx - 1n); if (this.reg.rcx !== 0n) next = this.jumpTarget(o(0)); }
          else throw new Error(`instruction "${op}" is not supported by the tracer`);
      }
      this.pc = next;
      if (!this.done && this.pc >= this.a.prog.length) { this.done = true; this.status = "reached the end of the code"; }
    }
  }

  /* ------------------------------------------------------------ user interface */
  const hex = (v, w = 64) => "0x" + BigInt.asUintN(w, v).toString(16).padStart(w / 4, "0").replace(/(.{4})(?=.)/g, "$1_");
  function usedRegs(asm) {
    const seen = new Set();
    asm.prog.forEach((p) => p.ops.forEach((o) => (o.toLowerCase().match(/\b[a-z0-9]+\b/g) || []).forEach((t) => { if (REG[t]) seen.add(REG[t].r); })));
    Object.keys(asm.init).forEach((k) => REG[k] && seen.add(REG[k].r));
    return NAMES64.filter((r) => seen.has(r));
  }
  function mount(el) {
    const code = el.querySelector("textarea").value;
    let asm;
    try { asm = assemble(code); } catch (e) { el.innerHTML = `<div class="muted">Tracer: ${esc(e.message)}</div>`; return; }
    const regs = asm.show.length ? asm.show.map((r) => (REG[r] ? REG[r].r : r)).filter((r, i, a) => REG[r] && a.indexOf(r) === i) : usedRegs(asm);
    if (!regs.includes("rsp") && asm.stackPanel) regs.push("rsp");
    let hist = [], M = null, err = "";
    const title = el.dataset.title || "Step through the code";
    el.innerHTML = `<div class="tr-head"><span class="tr-tag">Tracer</span><span class="tr-title">${esc(title)}</span></div>
      <div class="tr-body"><div class="tr-code"></div><div class="tr-side"><div class="tr-regs"></div><div class="tr-flags"></div><div class="tr-stack"></div><div class="tr-mem"></div></div></div>
      <div class="tr-ctl"><button class="btn small ghost tr-reset">⏮ Reset</button><button class="btn small ghost tr-back">◀ Back</button>
      <button class="btn small tr-step">Step ▶</button><button class="btn small ghost tr-run">Run to end ⏭</button><span class="tr-status"></span></div>
      <div class="tr-out" hidden></div>`;
    const q = (s) => el.querySelector(s);
    const visibleLines = asm.lines.map((l, i) => ({ l, i })).filter(({ l }) => !/^\s*@/.test(l));
    function reset() { M = new Machine(asm); hist = []; err = ""; render(); }
    function render() {
      const cur = M.done ? -1 : (asm.prog[M.pc] || {}).line;
      q(".tr-code").innerHTML = visibleLines.map(({ l, i }, k) => `<div class="tr-line${i === cur ? " cur" : ""}"><span class="tr-ln">${k + 1}</span><span>${esc(l) || "&nbsp;"}</span></div>`).join("");
      const curEl = q(".tr-line.cur"); if (curEl) { const box = q(".tr-code"); const top = curEl.offsetTop - box.offsetTop; if (top < box.scrollTop || top > box.scrollTop + box.clientHeight - 30) box.scrollTop = top - 60; }
      q(".tr-regs").innerHTML = `<table>${regs.map((r) => `<tr class="${M.changed.has(r) ? "chg" : ""}"><th>${r}</th><td class="hx">${hex(M.reg[r])}</td><td>${sx(M.reg[r], 64)}</td></tr>`).join("")}</table>`;
      q(".tr-flags").innerHTML = ["CF", "ZF", "SF", "OF", "PF"].map((k) => `<span class="flag ${M.f[k] ? "on" : ""}" title="${{ CF: "carry (unsigned overflow)", ZF: "zero", SF: "sign", OF: "signed overflow", PF: "parity of the low byte" }[k]}">${k}=${M.f[k] ? 1 : 0}</span>`).join("");
      if (asm.stackPanel || asm.prog.some((p) => /^(push|pop|call|ret|leave)$/.test(p.op) || /rsp|rbp/.test(p.ops.join()))) {
        const rsp = Number(M.reg.rsp), rows = [];
        const lo = Math.min(rsp, Number(M.baseRsp)), hi = Math.max(Number(M.baseRsp), rsp);
        for (let a = hi; a >= lo - 8 * 0 && rows.length < 14; a -= 8) {
          const v = M.loadN(a, 8);
          const tag = [a === rsp ? "← rsp" : "", a === Number(M.reg.rbp) ? "← rbp" : "", a === Number(M.baseRsp) ? "(return address of the caller)" : ""].filter(Boolean).join(" ");
          const shown = v >= 1000000n && v < 1100000n ? `return to line ${asm.prog[Number(v) - 1000000] ? asm.prog[Number(v) - 1000000].line + 1 : "?"}` : v === 0xdeadn ? "caller" : `${sx(v, 64)}`;
          rows.push(`<tr class="${[...M.memChanged].some((x) => x >= a && x < a + 8) ? "chg" : ""}"><th>${"0x" + a.toString(16)}</th><td>${esc(shown)}</td><td class="muted">${tag}</td></tr>`);
        }
        q(".tr-stack").innerHTML = `<div class="tr-sub">Stack (8-byte slots, high addresses on top)</div><table>${rows.join("")}</table>`;
      }
      if (asm.memShow.length) {
        q(".tr-mem").innerHTML = asm.memShow.map((lab) => {
          const L = asm.labels[lab]; if (!L) return "";
          const start = L.at, end = Math.min(asm.dataEnd, start + 64);
          let cells = ""; for (let a2 = start; a2 < end; a2++) cells += `<span class="mb ${M.memChanged.has(a2) ? "chg" : ""}" title="0x${a2.toString(16)}">${(M.mem.get(a2) || 0).toString(16).padStart(2, "0")}</span>`;
          return `<div class="tr-sub">${esc(lab)} @ 0x${start.toString(16)} (bytes, lowest address first)</div><div class="tr-bytes">${cells}</div>`;
        }).join("");
      }
      const st = err ? `⚠ ${err}` : M.done ? `■ ${M.status} · ${M.steps} instructions` : `${M.steps} instructions executed · next: line ${visibleLines.findIndex((v) => v.i === (asm.prog[M.pc] || {}).line) + 1}`;
      q(".tr-status").textContent = st; q(".tr-status").className = "tr-status" + (err ? " bad" : M.done ? " good" : "");
      if (M.out) { q(".tr-out").hidden = false; q(".tr-out").innerHTML = `<div class="tr-sub">Output (write system calls)</div><pre>${esc(M.out)}</pre>`; } else q(".tr-out").hidden = true;
      q(".tr-back").disabled = !hist.length; q(".tr-step").disabled = M.done || !!err; q(".tr-run").disabled = M.done || !!err;
    }
    function step() { if (M.done || err) return; hist.push(M); const n = M.clone(); try { n.step(); } catch (e) { err = e.message; } M = n; render(); }
    q(".tr-step").onclick = step;
    q(".tr-back").onclick = () => { if (hist.length) { M = hist.pop(); err = ""; render(); } };
    q(".tr-reset").onclick = reset;
    q(".tr-run").onclick = () => { let k = 0; while (!M.done && !err && k++ < 5000) { hist.push(M); const n = M.clone(); try { n.step(); } catch (e) { err = e.message; } M = n; } if (k >= 5000 && !M.done) err = "stopped after 5000 instructions (an infinite loop?)"; render(); };
    reset();
  }
  window.X86Trace = { assemble, Machine, mount };
  function init() { document.querySelectorAll(".x86trace").forEach((el) => { try { mount(el); } catch (e) { console.error(e); el.innerHTML = '<div class="muted">The tracer failed to load.</div>'; } }); }
  if (typeof document !== "undefined") { if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init(); }
})();
