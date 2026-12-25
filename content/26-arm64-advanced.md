---
title: "ARM64 II: Floating Point, NEON and the Memory Model"
part: Part V · Other Architectures
focus: ★★ Advanced
time: 13 h
summary: The rest of AArch64 for real programs. Scalar floating point - d, s and h registers, fadd/fmul/fdiv/fsqrt, fused multiply-add (fmadd, fmsub, fnmadd), conversions with explicit rounding (fcvtzs, fcvtns, fcvtas, scvtf), fcmp and fcsel, FPCR; NEON in depth - arrangements, lane access (ins, umov, dup), widening and narrowing (uaddl, uaddw, xtn, sqxtn), saturating arithmetic, across-vector reductions (addv, umaxv), table lookup (tbl, tbx), permutes (zip, uzp, trn, ext), structure loads ld2/ld3/ld4; the weak memory model, acquire/release, LSE atomics; differences between Linux, macOS and Windows on ARM64; SVE and SVE2 in brief; reading clang and gcc output for ARM64. Project - a NEON hexadecimal encoder built on tbl and zip, verified against sprintf.
tag: Fractions, vectors and safe sharing between cores on ARM64.
first: 1,2,3,7
---

Module 25 covered the integer core of AArch64. This module adds floating point, the NEON SIMD unit (part of every ARMv8-A processor, so always available), and the concurrency rules, then compares the platforms that run ARM64 code.

:::start
plain: NEON is ARM64's version of the hole punch for a stack of sheets, and every 64-bit ARM processor has it. Its instructions are unusually readable: `add v0.4s, v1.4s, v2.4s` says "add four single words". Once you know what `.4s` and `.16b` mean, you can read most of them aloud.
can: write floating-point and NEON code for ARM64
can: sum up a vector without overflowing its lanes
can: use the acquire and release instructions correctly
words: SIMD, lane, vector register, FMA, saturating, reduction, memory model, memory barrier, atomic
:::

## 26.1 Scalar floating point

The 32 SIMD/FP registers `v0`–`v31` are 128 bits wide; scalar code uses their low parts: `d0` (double), `s0` (float), `h0` (half precision, FP16). Arguments and results of floating-point type go in `d0`–`d7` / `s0`–`s7` (AAPCS64), and the low 64 bits of `v8`–`v15` are callee-saved.

| Instruction | Effect |
|---|---|
| `fadd`, `fsub`, `fmul`, `fdiv`, `fsqrt`, `fabs`, `fneg`, `fmin`, `fmax` | arithmetic, `fadd d0, d1, d2` |
| `fmadd d0, d1, d2, d3` | d3 + d1 × d2 with one rounding (`fmsub`: d3 − d1 × d2; `fnmadd`, `fnmsub`: negated) |
| `fmov d0, #1.5`, `fmov d0, x1`, `fmov x1, d0` | small immediates; move bits between register files |
| `scvtf d0, x1` / `ucvtf` | signed / unsigned integer → floating point |
| `fcvtzs x0, d0` | → integer, rounding toward zero (C's cast) |
| `fcvtns`, `fcvtas`, `fcvtms`, `fcvtps` | rounding to nearest-even, nearest-away (C's `round`), down, up |
| `frintn`, `frinta`, `frintz`, `frintm`, `frintp` | round to an integral value, staying floating point |
| `fcvt d0, s0` | float ↔ double |
| `fcmp d0, d1` / `fcmp d0, #0.0` | set NZCV (unordered sets C and V) |
| `fcsel d0, d1, d2, cond` | conditional select |

Compared with x86: rounding modes are part of the conversion instruction instead of a control register setting, and fused multiply-add has always been available (ARMv8 requires it).

:::exercise A cubic with fused multiply-add
Write `double horner3(double x, double a, double b, double c, double d)` in ARM64 returning a·x³ + b·x² + c·x + d with three `fmadd` instructions, Horner style: ((a·x + b)·x + c)·x + d. Arguments arrive in `d0` (x), `d1` … `d4`.
```arm64 starter
    .text
    .globl horner3
horner3:
    fmadd d1, d1, d0, d2
    fmsub d1, d1, d0, d3
    fmadd d0, d1, d0, d4
    ret
```
```arm64 solution
    .text
    .globl horner3
horner3:
    fmadd d1, d1, d0, d2       // a*x + b
    fmadd d1, d1, d0, d3       // (a*x + b)*x + c
    fmadd d0, d1, d0, d4       // ((a*x + b)*x + c)*x + d, the result in d0
    ret
```
```c tests
double horner3(double x, double a, double b, double c, double d);
int main(void) {
    CHECK_DBL(horner3(2.0, 1, 2, 3, 4), 26.0, 0);
    CHECK_DBL(horner3(0.5, 8, 0, 0, 1), 2.0, 0);
    CHECK_DBL(horner3(-1.0, 1, 1, 1, 1), 0.0, 0);
    return CM_DONE();
}
```
- **L4–L6** `fmadd Dd, Dn, Dm, Da` computes Da + Dn·Dm with a single rounding. The starter's `fmsub` subtracted in the second step, computing (c − (ax + b)·x)·x + d.
- Three dependent FMAs (4 cycles each on typical cores) make this a latency-bound chain; for many polynomials at once, NEON's `fmla` processes 2 doubles per instruction.
:::

:::exercise Round to nearest
Write `long round_div(double a, double b)` in ARM64 returning a / b rounded to the nearest integer, with halfway cases rounded **away from zero** (like C's `lround`).
```arm64 starter
    .text
    .globl round_div
round_div:
    fdiv d0, d0, d1
    fcvtzs x0, d0
    ret
```
```arm64 solution
    .text
    .globl round_div
round_div:
    fdiv d0, d0, d1
    fcvtas x0, d0              // round to nearest, ties away from zero, to a 64-bit integer
    ret
```
```c tests
long round_div(double a, double b);
int main(void) {
    CHECK_INT(round_div(7, 3), 2);
    CHECK_INT(round_div(5, 2), 3);
    CHECK_INT(round_div(-5, 2), -3);
    CHECK_INT(round_div(8, 3), 3);
    return CM_DONE();
}
```
- **L5** `fcvtas` rounds to nearest with ties away from zero (2.5 → 3, −2.5 → −3). The starter's `fcvtzs` truncates (8/3 = 2.67 → 2, 2.5 → 2), like a C cast. `fcvtns` would round ties to even (2.5 → 2), the IEEE default.
- Out-of-range values saturate to the minimum or maximum 64-bit integer, and NaN converts to 0; x86's `cvtsd2si` instead returns 0x8000000000000000 for all of them.
:::


:::quiz single
Which conversion implements C's cast `(long)d` for a double `d`?
- [x] `fcvtzs x0, d0` (round toward zero)
- [ ] `fcvtns x0, d0`
- [ ] `fcvtas x0, d0`
- [ ] `scvtf d0, x0`
> C truncates toward zero. `fcvtns` rounds to nearest-even, `fcvtas` to nearest with ties away (like `lround`), and `scvtf` converts the other way.
:::

## 26.2 NEON: arrangements and lanes

A vector register is viewed through an **arrangement**: `v0.16b` (16 bytes), `v0.8b` (low 8 bytes), `v0.8h` (8 halfwords), `v0.4s`, `v0.2s`, `v0.2d`; and scalar lanes `v0.s[2]`, `v0.d[1]`. Writing a 64-bit arrangement (`.8b`, `.4h`, `.2s`) clears the upper 64 bits.

| Kind | Examples |
|---|---|
| lane-wise arithmetic | `add`, `sub`, `mul`, `mla` (multiply-accumulate), `fadd`, `fmla`, `abs`, `neg` |
| saturating | `uqadd`, `sqadd`, `uqsub`, `sqsub`, `sqdmulh` |
| comparisons → masks | `cmeq`, `cmgt`, `cmhi` (unsigned), `cmtst`, `fcmgt` |
| bitwise and select | `and`, `orr`, `eor`, `bic`, `bsl`/`bit`/`bif` (bitwise select) |
| widening / narrowing | `uaddl` (8b + 8b → 8h), `uaddw` (8h + 8b → 8h), `umull`, `xtn` (truncate), `sqxtn`/`uqxtn` (saturate) |
| shifts | `shl`, `ushr`, `sshr`, `ushl` (per-lane variable), `usra` (shift and accumulate) |
| across-vector | `addv`, `umaxv`, `sminv`, `faddp`, `uaddlv` |
| permutes | `zip1`/`zip2` (interleave), `uzp1`/`uzp2` (de-interleave), `trn1`/`trn2`, `ext` (concatenate and extract), `rev64`/`rev32`/`rev16` |
| table lookup | `tbl v0.16b, {v1.16b–v4.16b}, v5.16b` (up to 64-byte table; out-of-range indices give 0), `tbx` (out-of-range keeps the destination) |
| lanes | `dup v0.4s, w1` (broadcast), `ins v0.s[1], w2`, `umov w0, v0.b[3]`, `smov` |
| structure loads | `ld2`/`ld3`/`ld4` de-interleave into 2–4 registers; `st2`/`st3`/`st4` interleave |

:::quiz single
What does `uaddl v2.8h, v0.8b, v1.8b` do?
- [ ] adds 16 bytes and keeps the low 8 bits of each sum
- [x] adds the low 8 bytes of `v0` and `v1` as unsigned values, producing eight 16-bit sums
- [ ] adds 8 halfwords with saturation
- [ ] adds the high halves of the registers
> The `l` (long) suffix widens: 8-bit inputs, 16-bit results, so no sum can overflow. `uaddl2` does the same for the upper 8 bytes.
:::

:::quiz single
After `tbl v0.16b, {v1.16b}, v2.16b`, what is byte i of `v0` when `v2.b[i]` = 20?
- [ ] byte 4 of `v1` (20 mod 16)
- [x] 0, because the index is outside the 16-byte table
- [ ] unchanged
- [ ] the instruction faults
> `tbl` returns 0 for out-of-range indices; `tbx` would leave the destination byte unchanged. With 2–4 table registers the valid range grows to 32–64.
:::

:::exercise Saturating byte addition
Write `void add_sat(unsigned char *d, const unsigned char *a, const unsigned char *b, long n)` in ARM64 with NEON: `d[i] = min(a[i] + b[i], 255)`, 16 bytes per iteration (`n` a multiple of 16, possibly 0).
```arm64 starter
    .text
    .globl add_sat
add_sat:
    cbz x3, 2f
1:  ld1 {v0.16b}, [x1], #16
    ld1 {v1.16b}, [x2], #16
    add v0.16b, v0.16b, v1.16b
    st1 {v0.16b}, [x0], #16
    subs x3, x3, #16
    b.ne 1b
2:  ret
```
```arm64 solution
    .text
    .globl add_sat
add_sat:
    cbz x3, 2f
1:  ld1 {v0.16b}, [x1], #16
    ld1 {v1.16b}, [x2], #16
    uqadd v0.16b, v0.16b, v1.16b   // unsigned saturating add: clamps at 255
    st1 {v0.16b}, [x0], #16
    subs x3, x3, #16
    b.ne 1b
2:  ret
```
```c tests
void add_sat(unsigned char *d, const unsigned char *a, const unsigned char *b, long n);
int main(void) {
    unsigned char a[32], b[32], d[32];
    for (int i = 0; i < 32; i++) { a[i] = (unsigned char)(i * 8); b[i] = 100; }
    add_sat(d, a, b, 32);
    CHECK_INT(d[0], 100);
    CHECK_INT(d[19], 252);
    CHECK_INT(d[20], 255);
    CHECK_INT(d[31], 255);
    add_sat(d, a, b, 0);
    CHECK_INT(d[0], 100);
    return CM_DONE();
}
```
- **L7** `uqadd` saturates each byte at 255. The starter's `add` wrapped modulo 256 (160 + 100 = 4).
- This is the NEON equivalent of SSE2's `paddusb` (Module 15).
:::

:::exercise The maximum byte with umaxv
Write `unsigned max_u8(const unsigned char *p, long n)` in ARM64: the largest of `n` bytes (`n` a positive multiple of 16). Keep 16 running maxima with `umax`, then reduce them with `umaxv`.
```arm64 starter
    .text
    .globl max_u8
max_u8:
    movi v0.16b, #0
1:  ld1 {v1.16b}, [x0], #16
    umax v0.16b, v0.16b, v1.16b
    subs x1, x1, #16
    b.ne 1b
    umaxv b0, v1.16b
    umov w0, v0.b[0]
    ret
```
```arm64 solution
    .text
    .globl max_u8
max_u8:
    movi v0.16b, #0                // 16 running maxima
1:  ld1 {v1.16b}, [x0], #16
    umax v0.16b, v0.16b, v1.16b    // lane-wise maximum
    subs x1, x1, #16
    b.ne 1b
    umaxv b0, v0.16b               // maximum across the 16 lanes
    umov w0, v0.b[0]               // lane 0 to a general register
    ret
```
```c tests
unsigned max_u8(const unsigned char *p, long n);
int main(void) {
    unsigned char a[48];
    for (int i = 0; i < 48; i++) a[i] = (unsigned char)(i % 40);
    a[7] = 200;
    CHECK_INT(max_u8(a, 48), 200);
    CHECK_INT(max_u8(a, 16), 200);
    a[7] = 0;
    CHECK_INT(max_u8(a + 16, 16), 31);
    return CM_DONE();
}
```
- **L5–L8** The loop keeps the maximum of each lane position across all blocks.
- **L9** `umaxv` reduces across the vector in one instruction (on x86 this takes the shuffle ladder of Module 15). The starter reduced `v1`, the **last block only**, so the 200 in the first block was missed.
- **L10** `umov` extracts a lane, zero-extended.
:::

:::exercise De-interleave pixels with ld3
`rgb` holds `n` pixels as R, G, B bytes (`n` a multiple of 8). Write `void rgb_sum(unsigned short *out, const unsigned char *rgb, long n)` in ARM64 storing R + G + B (up to 765, so 16 bits) for each pixel. Use `ld3` to separate the channels, then a widening add (`uaddl`) and a widening accumulate (`uaddw`).
```arm64 starter
    .text
    .globl rgb_sum
rgb_sum:
    cbz x2, 2f
1:  ld1 {v0.8b, v1.8b, v2.8b}, [x1], #24
    uaddl v3.8h, v0.8b, v1.8b
    uaddw v3.8h, v3.8h, v2.8b
    st1 {v3.8h}, [x0], #16
    subs x2, x2, #8
    b.ne 1b
2:  ret
```
```arm64 solution
    .text
    .globl rgb_sum
rgb_sum:
    cbz x2, 2f
1:  ld3 {v0.8b, v1.8b, v2.8b}, [x1], #24   // 8 pixels: v0 = R, v1 = G, v2 = B
    uaddl v3.8h, v0.8b, v1.8b              // R + G, widened to 16 bits
    uaddw v3.8h, v3.8h, v2.8b              // + B
    st1 {v3.8h}, [x0], #16                 // 8 sums
    subs x2, x2, #8
    b.ne 1b
2:  ret
```
```c tests
void rgb_sum(unsigned short *out, const unsigned char *rgb, long n);
int main(void) {
    unsigned char px[48];
    for (int i = 0; i < 16; i++) { px[3 * i] = (unsigned char)i; px[3 * i + 1] = 100; px[3 * i + 2] = 255; }
    unsigned short out[16];
    rgb_sum(out, px, 16);
    CHECK_INT(out[0], 355);
    CHECK_INT(out[5], 360);
    CHECK_INT(out[15], 370);
    return CM_DONE();
}
```
- **L5** `ld3` reads 24 bytes and **de-interleaves** them: byte 0, 3, 6 … to `v0`, 1, 4, 7 … to `v1`, 2, 5, 8 … to `v2`. The starter's `ld1` with three registers just loaded 24 consecutive bytes, so each "channel" mixed R, G and B of different pixels.
- **L6–L7** `uaddl` adds two 8-bit vectors into 16-bit lanes; `uaddw` adds an 8-bit vector to a 16-bit one. No overflow is possible: 3 × 255 = 765.
- x86 needs a sequence of `pshufb` shuffles for the same de-interleave (Module 15's challenge).
:::

## 26.3 The memory model and atomics

ARM64's memory model is **weak** (Module 21): without barriers, a core may make its stores visible in a different order than it executed them, and loads may be satisfied out of order. The tools:

- **acquire/release instructions**: `ldar` (load-acquire: later accesses can't move before it), `stlr` (store-release: earlier accesses can't move after it), and `ldapr` (RCpc acquire, slightly weaker and faster). Release–acquire pairs are enough for publishing data and for locks.
- **barriers**: `dmb ish` (data memory barrier, inner shareable: all CPUs), `dmb ishld` (orders loads), `dmb ishst` (orders stores), `dsb` (waits for completion, used with system operations), `isb` (refetches instructions, after modifying code or system registers).
- **atomics**: exclusive pairs `ldxr`/`stxr` (and acquire/release forms `ldaxr`/`stlxr`), or **LSE** (ARMv8.1) single instructions: `ldadd`, `ldclr`, `ldeor`, `ldset`, `ldsmax`, `ldumin` …, `swp`, `cas`, `casp`, each with `a`, `l` or `al` ordering suffixes. LSE atomics are much faster under contention because the operation can be performed at the cache or interconnect instead of retrying exclusives.

Code that targets ARMv8.0 but wants LSE when available uses **outline atomics** (gcc's `-moutline-atomics`, the default on many distributions): small library helpers check a hardware capability flag once and use LSE or the exclusive loop.

:::exercise An LSE fetch-and-add
Write `long fetch_add_lse(long *p, long v)` in ARM64 with the LSE instruction `ldaddal`, returning the old value. The file needs `.arch armv8.1-a` so the assembler accepts LSE instructions.
```arm64 starter
    .arch armv8.1-a
    .text
    .globl fetch_add_lse
fetch_add_lse:
    ldaddal x1, x2, [x0]
    mov x0, x1
    ret
```
```arm64 solution
    .arch armv8.1-a
    .text
    .globl fetch_add_lse
fetch_add_lse:
    ldaddal x1, x2, [x0]       // atomically: x2 = *p; *p = x2 + x1 (acquire + release)
    mov x0, x2                 // return the old value
    ret
```
```c tests
long fetch_add_lse(long *p, long v);
int main(void) {
    long x = 40;
    CHECK_INT(fetch_add_lse(&x, 2), 40);
    CHECK_INT(x, 42);
    CHECK_INT(fetch_add_lse(&x, -50), 42);
    CHECK_INT(x, -8);
    return CM_DONE();
}
```
- **L1** `.arch armv8.1-a` enables LSE in the assembler (equivalently, `-march=armv8.1-a`).
- **L5** `ldaddal Xs, Xt, [Xn]`: the old memory value goes to `Xt`, memory receives old + `Xs`. `al` gives acquire and release ordering, the `memory_order_seq_cst` mapping. One instruction replaces the 4-instruction exclusive loop of Module 21.
- **L6** The starter returned `x1`, the increment, instead of the old value in `x2`.
:::

:::quiz single
On ARM64, thread A writes `data = 42` and then `ready = 1` with plain `str`; thread B spins on `ready` with plain `ldr` and then reads `data`. What can B observe?
- [ ] always 42
- [x] possibly the old value of `data`, because without release/acquire ordering the stores and loads may be reordered
- [ ] a crash
- [ ] always 0
> ARM64 may reorder both A's stores and B's loads. `stlr` for `ready` in A and `ldar` in B (or `dmb ish` barriers) make it correct. On x86 the plain version happens to work (Module 21).
:::

:::quiz multi
Which instructions order memory accesses on ARM64?
- [x] `dmb ish`
- [x] `ldar`
- [x] `stlr`
- [ ] `nop`
- [ ] `isb` alone, for ordinary data accesses
> `dmb` is a full or partial barrier; `ldar` and `stlr` give one-directional (acquire, release) ordering. `isb` flushes the instruction pipeline (needed after code or system-register changes) but doesn't order data accesses between cores.
:::

## 26.4 Platforms: Linux, macOS, Windows

The instruction set is the same; the conventions differ:

| | Linux (AAPCS64) | macOS / iOS (Apple arm64) | Windows on ARM |
|---|---|---|---|
| `x18` | free temporary (reserved by some kernels and shadow-call-stack builds) | reserved: don't touch | reserved (TEB pointer) |
| variadic arguments | in registers like named ones | **on the stack**, always | in general registers (even floats) |
| frame pointer | optional | always maintained | always maintained |
| symbol names | `f` | `_f` (leading underscore) | `f` |
| system calls | `svc #0`, number in `x8` | `svc #0x80`, number in `x16` (unstable ABI: use libc) | through ntdll only |
| page size | usually 4 KiB (64 KiB on some servers) | 16 KiB | 4 KiB |
| object format | ELF | Mach-O | PE/COFF |

The variadic difference matters for hand-written assembly calling `printf`: on Apple platforms every argument after the format string goes on the stack, 8-byte aligned. Apple's assembler also uses `@PAGE` / `@PAGEOFF` instead of `:lo12:`.

:::quiz multi
Which statements about calling `printf("%ld %ld\n", a, b)` from ARM64 assembly are true?
- [x] on Linux, `a` and `b` go in `x1` and `x2`
- [x] on macOS, `a` and `b` go on the stack
- [ ] on both, the number of vector registers used must be passed in `w8`, like `al` on x86-64
- [x] on both, the format string's address goes in `x0`
> AAPCS64 has no equivalent of x86-64's `al` count. Apple's ABI puts all variadic arguments on the stack, which is why some ARM64 code calling `printf` works on Linux but prints garbage on a Mac.
:::


:::quiz single
Why does Apple's arm64 ABI pass all variadic arguments on the stack?
- [ ] the hardware has too few registers
- [x] it simplifies `va_arg` (all variadic values are in one contiguous area) at the cost of incompatibility with code that assumes AAPCS64 register passing
- [ ] for security
- [ ] because macOS doesn't support `printf`
> It's an ABI design choice. Assembly calling variadic functions must follow the target platform's rule.
:::

## 26.5 SVE and SVE2 in brief

The **Scalable Vector Extension** (Neoverse V1/V2, Graviton 3/4, Fujitsu A64FX, ARMv9 cores) adds registers `z0`–`z31` whose length is a hardware property from 128 to 2048 bits, and predicate registers `p0`–`p15`. Code doesn't know the length: a loop uses `whilelo p0.s, x1, x2` to make a predicate covering the elements still to process (so the tail needs no special case), operates under the predicate (`ld1w {z0.s}, p0/z, [x0, x1, lsl #2]`, `fadd z0.s, p0/m, z0.s, z1.s`), and advances with `incw x1` (adds the number of 32-bit elements per vector). SVE2 extends this to the integer and DSP operations of NEON. QEMU emulates SVE with a choice of vector lengths (`-cpu max,sve-default-vector-length=64`), which is a convenient way to test length-agnostic code.

## 26.6 Reading ARM64 compiler output

Idioms to recognise in `gcc -O2` / `clang -O2` output for AArch64:

- `adrp x0, sym` + `add x0, x0, :lo12:sym` (or `ldr x0, [x0, #:lo12:sym]`): accessing a global.
- `mov`/`movk` sequences for constants; `mov x0, #-1` is `movn`.
- `madd`/`msub` after `udiv`/`sdiv` for `%`; `umulh` + shifts for division by constants (the magic numbers of Module 18).
- `csel`, `cset`, `cinc`, `cneg` for `?:`, comparisons and `abs`.
- `ubfx`, `sbfx`, `bfi`, `and` with bitmask immediates for bit-field code.
- `stp x29, x30, [sp, #-N]!` / `ldp … [sp], #N` frame records; `ret`; tail calls as `b f`.
- `paciasp`/`autiasp` (`hint #25`/`hint #29`) and `bti c` in hardened builds (Module 24).
- `fmov`, `scvtf`, `fcvtzs` around floating-point code; vectorised loops with `ld1`/`fmla`/`st1` and a scalar tail.

:::quiz single
What does the compiler-generated pair `udiv w2, w0, w1` / `msub w0, w2, w1, w0` compute in `w0`?
- [ ] w0 / w1
- [x] w0 % w1 (unsigned)
- [ ] w0 × w1
- [ ] w1 − w0
> The quotient times the divisor, subtracted from the dividend, is the remainder: C's `%` for unsigned operands.
:::

## 26.7 Widening: when the answer needs more room than the inputs

Add up a thousand bytes, and the total won't fit in a byte. On x86 you unpack by hand or use special instructions such as `psadbw`. NEON has a whole family for this problem, and the letter tells you what happens:

| Letter | Name | Example | Meaning |
|---|---|---|---|
| `l` | long | `uaddl v0.8h, v1.8b, v2.8b` | small + small = wide |
| `w` | wide | `uaddw v0.8h, v0.8h, v1.8b` | wide + small = wide |
| `n` | narrow | `xtn v0.8b, v1.8h` | keep the lower half of each lane |
| `p` | pairwise | `uaddlp v0.8h, v1.16b` | add neighbours, into lanes twice as wide |
| `v` | across | `uaddlv h0, v1.16b` | the whole vector into one number |

With `uadalp` ("add pairwise and accumulate") you can build a neat ladder: 16 bytes become 8 half-words, and those are added into 4 words. No step can overflow, and there are no shuffles.

Newer processors go further. The dot-product instructions `udot` and `sdot` multiply groups of four bytes and add the products into 32-bit lanes, all in one step. Neural networks with 8-bit weights live on them, but they are an optional extension, so test for it at run time.

:::exercise Add up all the bytes
Write `unsigned long sum_u8(const unsigned char *p, long n)` in ARM64 NEON: the sum of `n` bytes, where `n` is a multiple of 16 below one million (or 0).
:::hint
Keep four 32-bit totals in one register. In each round: `uaddlp` from `.16b` to `.8h`, then `uadalp` into `.4s`. At the end, `addv s0, v0.4s`.
:::
```arm64 starter
    .text
    .globl sum_u8
sum_u8:
    movi v0.16b, 0
1:  subs x1, x1, 16
    b.lt 2f
    ldr q1, [x0], 16
    add v0.16b, v0.16b, v1.16b
    b 1b
2:  uaddlv h0, v0.16b
    fmov w0, s0
    ret
```
```arm64 solution
    .text
    .globl sum_u8
sum_u8:
    movi v0.4s, 0                   // four 32-bit totals
1:  subs x1, x1, 16
    b.lt 2f
    ldr q1, [x0], 16
    uaddlp v1.8h, v1.16b            // 16 bytes -> 8 sums of two
    uadalp v0.4s, v1.8h             // -> added in pairs to the 4 totals
    b 1b
2:  addv s0, v0.4s                  // the 4 totals -> one
    fmov w0, s0                     // 32-bit move: clears the top half of x0
    ret
```
```c tests
unsigned long sum_u8(const unsigned char *p, long n);
int main(void) {
    static unsigned char a[4096];
    CHECK_UINT(sum_u8(a, 0), 0);
    for (int i = 0; i < 16; i++) a[i] = (unsigned char)(i + 1);
    CHECK_UINT(sum_u8(a, 16), 136);
    memset(a, 255, sizeof a);
    CHECK_UINT(sum_u8(a, 32), 8160);
    CHECK_UINT(sum_u8(a, 4096), 1044480);
    return CM_DONE();
}
```
- **L8** The largest pair is 255 + 255 = 510, which fits easily in 16 bits.
- **L9** Each 32-bit lane collects four bytes per round. It could do that for more than four million rounds before overflowing.
- **L11** `addv` adds across the vector: once, at the end.
- The starter kept *byte* totals. They wrap at 256, so it is right for small sums and wrong for anything longer.
:::

## 26.8 Counting with sixteen little counters

Here is a trick that works on every SIMD machine. A comparison sets a matching lane to all ones, and all ones is −1. So if you **subtract** the mask from a vector of counters, every match adds 1:

```arm64 norun
    cmeq v2.16b, v1.16b, v3.16b     // 0xff where the byte matches, 0 elsewhere
    sub  v0.16b, v0.16b, v2.16b     // counter - (-1) = counter + 1
```

There is one danger: each counter is only a byte, so it can count to 255 and no further. The solution is two nested loops. The inner one runs at most 255 times. The outer one then empties the small counters into a wide total, with `uaddlv` or the ladder from section 26.7, and starts again from zero.

This "count small, then widen now and then" idea keeps nearly all of the work at full width, and the best byte-counting code on x86 uses it as well.

:::quiz single
You subtract the mask in every round, without ever emptying the counters. On what input does it first go wrong?
- [ ] On any input longer than 255 bytes
- [x] When one lane has seen 256 matches, which needs at least 4096 bytes
- [ ] When there are 256 matches in total
- [ ] Never, because the lanes saturate
> Each lane sees only every sixteenth byte, so 256 matches in one lane need 256 × 16 = 4096 bytes. That is why a test with a short text would pass. `sub` wraps around. The saturating version would be `uqsub`, and it doesn't help here.
:::

## This module on one page

- Scalar floating point: `d0` and `s0`. Vectors: `v0.2d`, `v0.4s`, `v0.8h`, `v0.16b`.
- `v0`–`v7` carry arguments. Of `v8`–`v15`, preserve the lower 64 bits.
- `fmadd d0, d1, d2, d3` = d1 × d2 + d3, rounded once.
- To reduce: `addv`, `umaxv`, `uaddlv`, or `faddp` for floating point.
- Sharing between threads: `ldar` to look, `stlr` to publish. Or use the LSE atomics, such as `ldadd`.
- macOS and Linux differ in details: names start with `_`, `x18` is reserved, and variadic arguments go on the stack.

**Common mistakes**

| Mistake | Remedy |
|---|---|
| Overflowing byte or half-word sums | widen with `uaddlp` and `uadalp` |
| Using `v8`–`v15` without saving them | prefer `v16`–`v31`, which are free |
| Plain `str` to publish data to another thread | `stlr` |
| Expecting `movmskb` | it doesn't exist: use `umaxv`, or `shrn` to make a 64-bit mask |

## Challenge questions

1. **tbl as a universal shuffle.** How would you reverse the 16 bytes of `v0` with `tbl`, and which single NEON instructions do the same for smaller reversals?

:::answer Answer
Load an index vector containing 15, 14, …, 0 into `v1` (from a constant in memory) and execute `tbl v0.16b, {v0.16b}, v1.16b`: each output byte i takes input byte v1[i]. For fixed patterns NEON has dedicated instructions: `rev64 v0.16b, v0.16b` reverses the bytes within each 64-bit half, then `ext v0.16b, v0.16b, v0.16b, #8` swaps the halves, giving the full reversal in two instructions without a table register. `rev32` and `rev16` reverse within 32- and 16-bit groups (byte-swapping 4 or 8 values at once).
:::

2. **Saturation and widening.** For an image brightness filter `p = min(p * 3 / 2, 255)` on bytes, why not just use `mul` on `.16b` lanes, and what's the NEON way?

:::answer Answer
`p * 3` overflows 8 bits for any p ≥ 86, so the multiplication must happen in wider lanes. NEON way: `umull v1.8h, v0.8b, v3.8b` and `umull2 v2.8h, v0.16b, v3.16b` (with `v3` = 3 in every byte) produce 16-bit products for the low and high halves; `ushr v1.8h, v1.8h, #1` divides by 2; then `uqxtn v0.8b, v1.8h` and `uqxtn2 v0.16b, v2.8h` narrow back to bytes **with unsigned saturation**, clamping at 255. Widening, arithmetic, and saturating narrowing is the standard NEON pattern for pixel arithmetic.
:::

3. **Why not `.arch armv8.1-a` everywhere?** The exercise's `ldaddal` needs ARMv8.1. What happens if a program built with LSE runs on an ARMv8.0 core (such as a Raspberry Pi 3 or 4), and how do distributions deal with it?

:::answer Answer
An LSE instruction is undefined on an ARMv8.0 core: the program dies with SIGILL at the first atomic operation. Distributions targeting all ARMv8 hardware therefore compile for ARMv8.0 but enable outline atomics (`-moutline-atomics`): each atomic operation calls a small helper in libgcc that checks the `HWCAP_ATOMICS` bit (from `getauxval(AT_HWCAP)`) once and then uses either LSE instructions or an exclusive-pair loop. Code for a known platform (Graviton 2 and later, Apple M-series, ARMv8.1+ phones) can use `-march=armv8.1-a` or later directly.
:::

## Plan your project: a NEON hexadecimal encoder

Encode a byte buffer as lowercase hexadecimal text, 16 input bytes (32 output characters) per iteration, using NEON table lookups, and check the result against `sprintf`.

**Design**

1. Keep the 16 digit characters `"0123456789abcdef"` in a vector register: it is the lookup table for `tbl`.
2. For each block of 16 bytes: the high nibbles are `ushr #4`, the low nibbles `and` with 0x0F.
3. `tbl` turns both nibble vectors into characters (16 lookups per instruction).
4. Interleave high and low characters: `zip1` gives hi₀ lo₀ hi₁ lo₁ … for bytes 0–7, `zip2` for bytes 8–15.
5. Store the 32 characters with one `st1` of two registers.

A C driver encodes 4 096 pseudo-random bytes with both the NEON function and a reference `sprintf("%02x")` loop and compares the strings, then encodes a recognisable string including the bytes 00, 7F, 80 and FF.

**Build and run**: `aarch64-linux-gnu-gcc -O2 -static -o hex main.c hex.s && qemu-aarch64 ./hex`.

**Extensions**: a tail for lengths that aren't multiples of 16; uppercase output by changing only the table; the reverse direction (hex text to bytes), validating input characters with comparisons; an x86 version with `pshufb` and `punpcklbw`.

:::answer Full solution with line-by-line explanation
```arm64 norun
// hex_neon(char *out, const unsigned char *in, long n): write 2n lowercase
// hex digits for n input bytes (n a multiple of 16), 16 bytes per iteration.
    .text
    .globl hex_neon
hex_neon:
    adr x3, digits
    ld1 {v31.16b}, [x3]               // the 16 digit characters, a lookup table
    movi v30.16b, #0x0f               // low-nibble mask in every byte
    cbz x2, 2f
1:  ld1 {v0.16b}, [x1], #16           // 16 input bytes
    ushr v1.16b, v0.16b, #4           // high nibble of each byte (0..15)
    and v2.16b, v0.16b, v30.16b       // low nibble of each byte
    tbl v1.16b, {v31.16b}, v1.16b     // nibble -> character, 16 lookups at once
    tbl v2.16b, {v31.16b}, v2.16b
    zip1 v3.16b, v1.16b, v2.16b       // interleave: hi0 lo0 hi1 lo1 ... (bytes 0-7)
    zip2 v4.16b, v1.16b, v2.16b       // the same for bytes 8-15
    st1 {v3.16b, v4.16b}, [x0], #32   // 32 output characters
    subs x2, x2, #16
    b.ne 1b
2:  ret
digits:
    .ascii "0123456789abcdef"
```

- **L6–L7** `adr` forms the address of the digit table (it's in `.text`, within ±1 MiB) and `ld1` loads its 16 bytes into `v31`.
- **L8** The constant 0x0F in every byte, created once outside the loop.
- **L9** Nothing to do for an empty buffer.
- **L10** Load 16 bytes and advance the input pointer.
- **L11–L12** Split every byte into its high nibble (logical shift right by 4) and its low nibble (AND with 0x0F): 16 values from 0 to 15 in each register.
- **L13–L14** `tbl` looks each value up in the 16-byte table in `v31`: nibble values become ASCII digits.
- **L15–L16** `zip1` interleaves the low halves of the two vectors (hi₀, lo₀, hi₁, lo₁, … hi₇, lo₇); `zip2` the high halves. Together they are the 32 output characters in order.
- **L17** One `st1` stores both registers (32 bytes) and advances the output pointer.
- **L18–L19** Next block.
- **L21–L22** The table, placed after the code.

The driver:

```c norun
#include <stdio.h>
#include <string.h>

void hex_neon(char *out, const unsigned char *in, long n);

static void hex_ref(char *out, const unsigned char *in, long n) {
    for (long i = 0; i < n; i++) sprintf(out + 2 * i, "%02x", in[i]);
}

int main(void) {
    enum { N = 4096 };
    static unsigned char in[N];
    static char a[2 * N + 1], b[2 * N + 1];
    unsigned s = 1;
    for (int i = 0; i < N; i++) { s = s * 1664525u + 1013904223u; in[i] = s >> 24; }
    hex_ref(a, in, N);
    hex_neon(b, in, N);
    b[2 * N] = 0;
    printf("first 32 bytes: %.64s\n", b);
    printf("%s for all %d bytes\n", strcmp(a, b) == 0 ? "matches sprintf" : "MISMATCH", N);
    const unsigned char t[16] = "Hello, NEON!\x00\x7f\x80\xff";
    hex_neon(b, t, 16);
    printf("\"Hello, NEON!\" + 00 7f 80 ff -> %.32s\n", b);
    return 0;
}
```

Output (`qemu-aarch64 ./hex`):

```text
first 32 bytes: 3c5e81b40c5ec68e04a3406c97d63cfbdc53ae88371a125121b5956143c0ee2d
matches sprintf for all 4096 bytes
"Hello, NEON!" + 00 7f 80 ff -> 48656c6c6f2c204e454f4e21007f80ff
```

The bytes of "Hello, NEON!" are 48 65 6C 6C 6F 2C 20 4E 45 4F 4E 21, followed by the four test bytes, exactly as printed. Each iteration does the work of 16 `sprintf` calls in 8 NEON instructions plus the loop control.
:::

## Five books, one chapter

:::merge
all: NEON is always there. Use the widening instructions against overflow, and acquire and release for sharing.
armsmith | contributes floating point, vector distances and 3 × 3 matrices, reading compiler output, and calling from mobile apps.
differ: Smith stops before atomics and the memory model. Sections 26.3 and 26.5 fill the gap, because every phone has several cores today.
:::

**Further reading on this topic**

:::books
bos | Chapter 7 | The best explanation of ARM64's ordering instructions beside x86's
:::
