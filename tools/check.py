#!/usr/bin/env python3
"""Verify every example and exercise in the Assembly Mastery course.

Runnable blocks:
  ```asm     x86-64 assembly (GNU as, Intel syntax). Built exactly as the website builds it: a one-line C unit
             `__asm__(".include \"program.s\"")` compiled and linked by gcc, then run natively.
  ```arm64   AArch64 assembly, built the same way with aarch64-linux-gnu-gcc (-static) and run under qemu-aarch64.
  ```riscv   RISC-V assembly, run with the course's own simulator (node tools/rvrun.js, the same code as the page)
             AND assembled with riscv64-linux-gnu-gcc and run under qemu-riscv64: both outputs must agree.
  ```c       C (inline assembly, intrinsics), compiled with gcc -O2 -Wall.
Modes: "" (assembles/compiles cleanly, exit 0), error (must fail to build), warn (must warn), exit (non-zero exit),
       perf (exit 0, output not compared), norun.

Exercises: ```asm|arm64|riscv|c starter + solution, ```c tests (```riscv tests for RISC-V). The solution must pass
every check, the starter must build and fail at least one check in each of two runs.

usage: tools/check.py [glob]
"""
from __future__ import annotations
import os, re, subprocess, sys, tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
HARNESS = (ROOT / "assets" / "harness.h").read_text()
RVHARNESS = ROOT / "assets" / "harness_rv.s"
ENV = dict(os.environ)
SAFE = re.compile(r"^(-O[0-3s]|-Ofast|-march=(native|x86-64-v[234]|haswell|skylake|znver[34]|armv8(\.\d)?-a(\+\w+)*)|-mavx2?|"
                  r"-mavx512(f|bw|vl|dq)|-mfma|-mbmi2?|-mpopcnt|-mlzcnt|-msse4\.[12]|-ffast-math|-fno-tree-vectorize|-fno-pie|"
                  r"-no-pie|-static|-nostdlib|-nostartfiles|-fno-omit-frame-pointer|-fomit-frame-pointer|-fno-stack-protector|"
                  r"-fstack-protector-strong|-fcf-protection(=none|=full)?|-masm=(intel|att)|-g|-D[A-Za-z_]\w*(=[\w.]+)?|-lm|"
                  r"-pthread|-funroll-loops|-Wextra|-fsanitize=(address|undefined))$")
def UNIT(f: str, lang: str = "asm") -> str:
    tail = "\\n.att_syntax prefix" if lang == "asm" else ""
    return f'__asm__(".include \\"{f}\\"{tail}\\n.text\\n");\n'
TOOLS = {"asm": (["gcc", "-Wa,--noexecstack"], []), "arm64": (["aarch64-linux-gnu-gcc", "-static", "-Wa,--noexecstack"], ["qemu-aarch64"]),
         "c": (["gcc", "-O2", "-std=gnu17", "-Wall"], [])}


def extra_flags(src: str) -> list[str]:
    m = re.search(r"^\s*(?:#|//|;)\s*gcc-flags:\s*(.+)$", src, re.M)
    return [f for f in (m.group(1).split() if m else []) if SAFE.match(f)]


def build(lang: str, d: str, name: str, main_src: str, files: dict, flags: list[str]) -> dict:
    for fn, txt in files.items():
        (Path(d) / fn).write_text(txt)
    c = Path(d) / f"{name}.c"
    c.write_text(main_src)
    exe = str(Path(d) / name)
    cc, _ = TOOLS[lang]
    cmd = cc + flags + [c.name, "-o", exe, "-lm"]
    cp = subprocess.run(cmd, capture_output=True, text=True, cwd=d)
    err = cp.stderr.replace(str(d) + "/", "")
    return {"ok": cp.returncode == 0, "err": err, "warn": bool(re.search(r"[Ww]arning:", err)), "exe": exe}


def run(lang: str, exe: str, stdin: str = "", timeout: int = 30) -> dict:
    cmd = TOOLS[lang][1] + [exe]
    try:
        cp = subprocess.run(cmd, input=stdin, capture_output=True, text=True, errors="replace", timeout=timeout, env=ENV)
        return {"code": cp.returncode, "out": cp.stdout, "err": cp.stderr}
    except subprocess.TimeoutExpired:
        return {"code": "timeout", "out": "", "err": "timeout"}


def build_program(lang, d, name, code):
    if lang == "c":
        return build("c", d, name, code, {}, extra_flags(code))
    return build(lang, d, name, UNIT("program.s", lang), {"program.s": code.rstrip("\n") + "\n"}, extra_flags(code))


def rv_sim(code: str, stdin: str = "", tests: str | None = None) -> dict:
    with tempfile.TemporaryDirectory() as d:
        (Path(d) / "a.s").write_text(code)
        args = ["node", str(ROOT / "tools" / "rvrun.js"), str(Path(d) / "a.s")]
        if tests is not None:
            (Path(d) / "t.s").write_text(tests); args.append(str(Path(d) / "t.s"))
        try:
            cp = subprocess.run(args, input=stdin, capture_output=True, text=True, timeout=60)
        except subprocess.TimeoutExpired:
            return {"code": "timeout", "out": "", "err": "timeout"}
        return {"code": cp.returncode, "out": cp.stdout, "err": cp.stderr}


def rv_qemu(sources: list[str], stdin: str = "") -> dict:
    with tempfile.TemporaryDirectory() as d:
        names = []
        for k, s in enumerate(sources):
            (Path(d) / f"s{k}.s").write_text(s); names.append(f"s{k}.s")
        exe = str(Path(d) / "rv")
        cp = subprocess.run(["riscv64-linux-gnu-gcc", "-nostdlib", "-static", "-march=rv64gc", "-Wa,--noexecstack"] + names + ["-o", exe],
                            capture_output=True, text=True, cwd=d)
        if cp.returncode:
            return {"code": "build", "out": "", "err": cp.stderr}
        try:
            r = subprocess.run(["qemu-riscv64", exe], input=stdin, capture_output=True, text=True, timeout=30)
        except subprocess.TimeoutExpired:
            return {"code": "timeout", "out": "", "err": "timeout"}
        return {"code": r.returncode, "out": r.stdout, "err": r.stderr}


def blocks(text: str):
    lines = text.splitlines()
    i = 0
    out, exercises = [], []
    while i < len(lines):
        l = lines[i]
        if l.startswith(":::exercise"):
            j = i + 1; parts = {}; depth = 0          # :::hint blocks may be nested in the prompt
            while depth or lines[j].strip() != ":::":
                if re.match(r"^:::\w+", lines[j]):
                    depth += 1
                elif lines[j].strip() == ":::":
                    depth -= 1
                m = re.match(r"^```(c|asm|arm64|riscv)\s+(starter|solution|tests)\s*$", lines[j])
                if m:
                    k = j + 1; body = []
                    while not lines[k].startswith("```"):
                        body.append(lines[k]); k += 1
                    parts[m.group(2)] = "\n".join(body); parts[m.group(2) + "_lang"] = m.group(1); j = k + 1; continue
                j += 1
            exercises.append((l[11:].strip(), parts, i + 1))
            i = j + 1; continue
        m = re.match(r"^```(\w+)?\s*(\w+)?\s*$", l)
        if m:
            lang, mode = m.group(1) or "", m.group(2) or ""
            j = i + 1; body = []
            while not lines[j].startswith("```"):
                body.append(lines[j]); j += 1
            stdin = ""
            if j + 1 < len(lines) and lines[j + 1].strip() == "```stdin":
                k = j + 2; sb = []
                while not lines[k].startswith("```"):
                    sb.append(lines[k]); k += 1
                stdin = "\n".join(sb) + "\n"
            out.append((lang, mode, "\n".join(body), i + 1, stdin))
            i = j + 1; continue
        i += 1
    return out, exercises


def check_refs(fname: str, text: str) -> list[str]:
    warns = []
    text = re.sub(r"^:::hint[^\n]*\n.*?^:::[ ]*\n", "", text, flags=re.S | re.M)
    for m in re.finditer(r"^:::(answer|exercise)[^\n]*\n(.*?)^:::\s*$", text, re.S | re.M):
        body = m.group(2)
        if m.group(1) == "exercise":
            cm = re.search(r"```\w+ solution\n(.*?)\n```", body, re.S)
        else:
            cm = re.search(r"```(?:c|asm|arm64|riscv)(?: \w+)?\n(.*?)\n```", body, re.S)
        if not cm:
            continue
        tail = body[cm.end():]
        code = cm.group(1).split("\n")
        for r in re.finditer(r"\*\*L(\d+)(?:[–-]L?(\d+))?\*\*", tail):
            a = int(r.group(1)); b = int(r.group(2) or a)
            for n in (a, b):
                if n < 1 or n > len(code):
                    warns.append(f"{fname}: L{n} out of range ({len(code)} lines) in block '{code[0][:40]}'")
                elif not code[n - 1].strip():
                    warns.append(f"{fname}: L{n} -> blank line in block '{code[0][:40]}'")
    return warns


def check_block(args):
    fname, lang, mode, code, ln, stdin = args
    where = f"{fname}:{ln} ({lang})"
    if lang == "riscv":
        r = rv_sim(code, stdin)
        if mode == "error":
            return None if r["code"] == 200 else f"{where}: expected an assembly error in the simulator (exit {r['code']})\n{r['err'][-500:]}"
        if r["code"] == 200:
            return f"{where}: simulator assembly error\n{r['err'][-1500:]}"
        q = rv_qemu([code], stdin)
        if q["code"] == "build":
            return f"{where}: the simulator accepts it but GNU as does not\n{q['err'][-1500:]}"
        if mode == "exit":
            return None if r["code"] not in (0, "timeout") and q["code"] == r["code"] else f"{where}: expected the same non-zero exit (sim {r['code']}, qemu {q['code']})"
        if r["code"] != 0 or q["code"] != 0:
            return f"{where}: run failed (sim exit {r['code']}, qemu exit {q['code']})\n{r['out'][-500:]}{r['err'][-800:]}\n{q['err'][-500:]}"
        if mode == "" and r["out"] != q["out"]:
            return f"{where}: the simulator and qemu print different output\n--- sim\n{r['out'][-700:]}\n--- qemu\n{q['out'][-700:]}"
        return None
    with tempfile.TemporaryDirectory() as d:
        c = build_program(lang, d, "b", code)
        if mode == "error":
            return None if not c["ok"] else f"{where}: expected a build error"
        if not c["ok"]:
            return f"{where}: build error\n{c['err'][:3000]}"
        if mode == "warn" and not c["warn"]:
            return f"{where}: expected a warning"
        if mode != "warn" and c["warn"]:
            return f"{where}: unexpected warning\n{c['err'][:2000]}"
        r = run(lang, c["exe"], stdin)
        if mode == "exit":
            return None if r["code"] not in (0, "timeout") else f"{where}: expected a non-zero exit, got {r['code']}"
        if r["code"] != 0:
            return f"{where}: run failed (exit {r['code']})\n{r['out'][-800:]}\n{r['err'][-1200:]}"
    return None


def passes(r: dict) -> bool:
    return r["code"] == 0 and "@@CM:FAIL@@" not in r["out"] and "@@CM:END@@" in r["out"]


def run_exercise(lang, d, name, user, tests):
    if lang == "riscv":
        r = rv_sim(user, "", tests)
        if r["code"] == 200:
            return {"ok": False, "err": r["err"]}, None
        q = rv_qemu([user, RVHARNESS.read_text() + "\n" + tests])
        return {"ok": True, "err": ""}, (r, q)
    if lang == "c":
        src = f"{HARNESS}\n#line 1 \"your_code.c\"\n{user}\n#line 1 \"tests.c\"\n{tests}\n"
        c = build("c", d, name, src, {}, extra_flags(user) + extra_flags(tests))
    else:
        src = f"{HARNESS}\n{UNIT(name + '.s', lang)}#line 1 \"tests.c\"\n{tests}\n"
        c = build(lang, d, name, src, {name + ".s": user.rstrip("\n") + "\n"}, ["-O1", "-std=gnu17", "-Wall"] + extra_flags(user) + extra_flags(tests))
    if not c["ok"]:
        return c, None
    return c, run(lang, c["exe"])


def check_trace(args):
    fname, ln, code = args
    with tempfile.TemporaryDirectory() as d:
        (Path(d) / "t.s").write_text(code)
        cp = subprocess.run(["node", str(ROOT / "tools" / "tracerun.js"), str(Path(d) / "t.s")], capture_output=True, text=True, timeout=60)
    return None if cp.returncode == 0 else f"{fname}:{ln} trace: {cp.stderr.strip()[:500]}"


def check_ex(args):
    fname, title, parts, ln = args
    where = f"{fname}:{ln} exercise '{title}'"
    if not all(k in parts for k in ("starter", "solution", "tests")):
        return f"{where}: missing parts"
    lang = parts["starter_lang"]
    with tempfile.TemporaryDirectory() as d:
        c, r = run_exercise(lang, d, "sol", parts["solution"], parts["tests"])
        if not c["ok"]:
            return f"{where}: solution does not build\n{c['err'][:3000]}"
        if c.get("warn"):
            return f"{where}: solution builds with warnings\n{c['err'][:2000]}"
        if lang == "riscv":
            sim, q = r
            if not passes(sim):
                return f"{where}: solution fails its tests in the simulator (exit {sim['code']})\n{sim['out'][-1500:]}\n{sim['err'][-800:]}"
            if not passes(q):
                return f"{where}: solution fails its tests under qemu (exit {q['code']})\n{q['out'][-1500:]}\n{q['err'][-800:]}"
        elif not passes(r):
            return f"{where}: solution fails its tests (exit {r['code']})\n{r['out'][-1500:]}\n{r['err'][-800:]}"
        for _ in range(2):
            c2, r2 = run_exercise(lang, d, "sta", parts["starter"], parts["tests"])
            if not c2["ok"]:
                return f"{where}: the STARTER must build\n{c2['err'][:2000]}"
            if lang == "riscv":
                if passes(r2[0]) or passes(r2[1]):
                    return f"{where}: the STARTER passes all tests"
            elif passes(r2):
                return f"{where}: the STARTER passes all tests (it must fail at least one, every time)"
    return None


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    pat = args[0] if args else "*"
    files = sorted((ROOT / "content").glob(f"{pat}.md"))
    bjobs, ejobs, tjobs, warns = [], [], [], []
    for f in files:
        if f.name.startswith("_"):
            continue
        text = f.read_text()
        bl, exs = blocks(text)
        for lang, mode, code, ln, stdin in bl:
            if lang in ("c", "asm", "arm64", "riscv") and mode != "norun":
                bjobs.append((f.name, lang, mode, code, ln, stdin))
        for title, parts, ln in exs:
            ejobs.append((f.name, title, parts, ln))
        warns += check_refs(f.name, text)
        for m in re.finditer(r"^:::trace[^\n]*\n(.*?)^:::\s*$", text, re.S | re.M):
            tjobs.append((f.name, text[:m.start()].count("\n") + 1, m.group(1)))
    with ThreadPoolExecutor(max_workers=3) as ex:
        bres = list(ex.map(check_block, bjobs))
        eres = list(ex.map(check_ex, ejobs))
        tres = list(ex.map(check_trace, tjobs))
    fails = [x for x in bres + eres + tres if x]
    for x in fails:
        print("✗", x, "\n")
    for w in warns:
        print("⚠", w)
    print(f"{sum(1 for x in eres if not x)}/{len(ejobs)} exercises validated")
    print(f"{sum(1 for x in bres if not x)}/{len(bjobs)} code blocks OK, {sum(1 for x in tres if not x)}/{len(tjobs)} traces OK, {len(warns)} line-ref warnings")
    sys.exit(1 if fails else 0)


if __name__ == "__main__":
    main()
