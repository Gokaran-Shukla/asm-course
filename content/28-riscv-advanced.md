---
title: "RISC-V II: Floating Point, Extensions and Multi-Precision"
part: Part V · Other Architectures
focus: ★★ Advanced
time: 11 h
summary: Beyond the base ISA. The F and D extensions in practice - registers, NaN-boxing, fused multiply-add, comparisons that write integer registers, conversions with explicit rounding modes, fclass, fcsr; the bit-manipulation extensions Zba (shifted adds for indexing), Zbb (clz, ctz, cpop, min/max, rotates, rev8, orc.b, andn) and Zbs (single-bit operations), enabled with .option arch; multi-precision arithmetic without a carry flag - sltu carries, mul/mulhu; the A extension recap; the vector extension's programming model (vsetvli, LMUL, tail and mask policies, strip-mining) as reading material; position independence, gp and linker relaxation; reading RISC-V compiler output. Project - 100! computed exactly with 64-bit limbs and printed in hexadecimal, verified against Python.
tag: Fractions, bit tricks, huge numbers and vectors on RISC-V, plus a look at running without an operating system.
first: 1,2,3,8
---

Module 27 covered RV64I and M. Real RISC-V code also uses floating point, bit manipulation, atomics and, on application processors, vectors. This module covers them, together with the technique RISC-V's flag-less design makes most distinctive: arithmetic on numbers wider than a register.

:::start
plain: The RISC-V core is deliberately tiny, and everything else comes as an extension with a one-letter name: M for multiplication, F and D for fractions, A for atomics, V for vectors. It works like a kitchen machine with attachments. This module goes through the box.
can: write floating-point code for RISC-V
can: carry between limbs without a carry flag
can: say which extension a piece of code needs
words: FMA, SWAR, atomic, memory model, vector register, interrupt, exception, position-independent code
:::

## 28.1 Floating point (F and D)

The F and D extensions add 32 registers `f0`–`f31` (ABI names `ft0`–`ft11` temporaries, `fs0`–`fs11` saved, `fa0`–`fa7` arguments and results) and a control/status register `fcsr` (rounding mode `frm` and exception flags `fflags`).

| Instruction | Effect |
|---|---|
| `fld`/`fsd`, `flw`/`fsw` | load/store double/single |
| `fadd.d`, `fsub.d`, `fmul.d`, `fdiv.d`, `fsqrt.d`, `fmin.d`, `fmax.d` | arithmetic (`.s` for single) |
| `fmadd.d fd, fa, fb, fc` | a·b + c, one rounding (`fmsub`, `fnmadd`, `fnmsub`) |
| `feq.d rd, fa, fb`, `flt.d`, `fle.d` | comparisons writing **0 or 1 to an integer register** (no flags) |
| `fcvt.l.d rd, fs, rtz` | double → 64-bit integer with an explicit rounding mode (`rne`, `rtz`, `rdn`, `rup`, `rmm`, or `dyn` from `frm`) |
| `fcvt.d.l fd, rs` | integer → double |
| `fmv.x.d rd, fs`, `fmv.d.x` | move bits between integer and FP registers |
| `fsgnj.d`, `fsgnjn.d`, `fsgnjx.d` | sign injection: the basis of `fmv.d`, `fneg.d`, `fabs.d` |
| `fclass.d rd, fs` | a one-hot classification: −∞, negative normal, subnormal, −0, +0, …, signalling/quiet NaN |

Two details: single-precision values in 64-bit registers are **NaN-boxed** (upper 32 bits all ones), and comparisons with NaN simply return 0 (`feq`, `flt`, `fle` are all false), so `x != x` detects NaN.

:::exercise Distance between two points
Write `dist(x1, y1, x2, y2)` in RISC-V: the doubles arrive in `fa0`–`fa3`; return √((x2 − x1)² + (y2 − y1)²) in `fa0`, using `fmul.d` for one square and `fmadd.d` to add the other.
```riscv starter
    .globl dist
    .text
dist:
    fsub.d ft0, fa2, fa0
    fsub.d ft1, fa3, fa1
    fmul.d ft2, ft0, ft0
    fmadd.d ft2, ft1, ft1, ft2
    fmv.d fa0, ft2
    ret
```
```riscv solution
    .globl dist
    .text
dist:
    fsub.d ft0, fa2, fa0          # dx
    fsub.d ft1, fa3, fa1          # dy
    fmul.d ft2, ft0, ft0          # dx^2
    fmadd.d ft2, ft1, ft1, ft2    # dy^2 + dx^2
    fsqrt.d fa0, ft2              # the result goes back in fa0
    ret
```
```riscv tests
    .globl tests
    .data
    .balign 8
pts: .double 0.0, 0.0, 3.0, 4.0, 1.0, 1.0, 7.0, 9.0
    .text
tests:
    addi sp, sp, -16
    sd ra, 8(sp)
    la t0, pts
    fld fa0, 0(t0)
    fld fa1, 8(t0)
    fld fa2, 16(t0)
    fld fa3, 24(t0)
    call dist
    fcvt.l.d a0, fa0
    CHECK_EQ a0, 5, "distance (0,0)-(3,4) = 5"
    la t0, pts
    fld fa0, 32(t0)
    fld fa1, 40(t0)
    fld fa2, 48(t0)
    fld fa3, 56(t0)
    call dist
    fcvt.l.d a0, fa0
    CHECK_EQ a0, 10, "distance (1,1)-(7,9) = 10"
    ld ra, 8(sp)
    addi sp, sp, 16
    ret
```
- **L4–L5** The differences.
- **L6–L7** dx² with `fmul.d`, then dy·dy + dx² with a single rounding.
- **L8** `fsqrt.d` writes the result into `fa0`, the return register. The starter returned the squared distance (25 instead of 5).
:::

:::exercise The sign of a double
Write `fsign(x)` in RISC-V returning, in `a0`, −1 if the double in `fa0` is negative, 1 if it's positive, and 0 for ±0 or NaN, using the comparison instructions (which write integer registers).
```riscv starter
    .globl fsign
    .text
fsign:
    fmv.d.x ft0, zero
    fle.d t0, ft0, fa0
    flt.d t1, fa0, ft0
    sub a0, t0, t1
    ret
```
```riscv solution
    .globl fsign
    .text
fsign:
    fmv.d.x ft0, zero          # 0.0 (all-zero bits)
    flt.d t0, ft0, fa0         # 1 if 0 < x
    flt.d t1, fa0, ft0         # 1 if x < 0
    sub a0, t0, t1             # 1, -1 or 0; both are 0 for NaN
    ret
```
```riscv tests
    .globl tests
    .data
    .balign 8
v: .double 2.5, -0.001, 0.0
    .text
tests:
    addi sp, sp, -16
    sd ra, 8(sp)
    la t0, v
    fld fa0, 0(t0)
    call fsign
    CHECK_EQ a0, 1, "fsign(2.5)"
    la t0, v
    fld fa0, 8(t0)
    call fsign
    CHECK_EQ a0, -1, "fsign(-0.001)"
    la t0, v
    fld fa0, 16(t0)
    call fsign
    CHECK_EQ a0, 0, "fsign(0.0)"
    ld ra, 8(sp)
    addi sp, sp, 16
    ret
```
- **L4** `fmv.d.x` copies the bits of `zero` into an FP register: +0.0.
- **L5–L6** Two strict comparisons. The starter used `fle.d` (≤) for the first, so `fsign(0.0)` returned 1.
- **L7** Subtracting the two booleans gives the sign; for NaN both comparisons are false and the result is 0.
:::

:::quiz single
What does `fcvt.l.d a0, fa0, rtz` produce for `fa0` = −2.7?
- [x] −2
- [ ] −3
- [ ] 3
- [ ] it depends on `frm`
> `rtz` (round toward zero) truncates, like a C cast. `rdn` would give −3 and `rne`/`rmm` −3 as well; with an explicit mode the `frm` register is ignored.
:::

## 28.2 Bit manipulation: Zba, Zbb, Zbs

The B extensions (ratified 2021, part of the RVA22 profile) add the operations the base ISA builds from several instructions:

| Extension | Instructions |
|---|---|
| Zba | `sh1add`, `sh2add`, `sh3add` (rd = (rs1 << k) + rs2: indexing arrays of 2-, 4-, 8-byte elements), `add.uw`, `slli.uw` (zero-extend a 32-bit index) |
| Zbb | `clz`, `ctz`, `cpop` (and W forms), `min`, `max`, `minu`, `maxu`, `andn`, `orn`, `xnor`, `rol`, `ror`, `rori`, `rev8` (byte swap), `orc.b` (each byte → 0x00 or 0xFF, for string scanning), `sext.b`, `sext.h`, `zext.h` |
| Zbs | `bset`, `bclr`, `binv`, `bext` (and immediate forms): single-bit operations |

Assemblers accept them when the target includes them: `-march=rv64gc_zba_zbb_zbs`, or in the file `.option arch, +zba, +zbb` (used in the exercises below; the course's simulator implements Zba and Zbb).

:::exercise Index with sh3add
Write `get(p, i)` in RISC-V returning the i-th 64-bit element of the array at `p`, forming the address with a single Zba instruction.
```riscv starter
    .option arch, +zba
    .globl get
    .text
get:
    sh2add t0, a1, a0
    ld a0, 0(t0)
    ret
```
```riscv solution
    .option arch, +zba
    .globl get
    .text
get:
    sh3add t0, a1, a0          # t0 = p + i * 8
    ld a0, 0(t0)
    ret
```
```riscv tests
    .globl tests
    .data
arr: .dword 100, 200, 300, 400
    .text
tests:
    addi sp, sp, -16
    sd ra, 8(sp)
    la a0, arr
    li a1, 0
    call get
    CHECK_EQ a0, 100, "arr[0]"
    la a0, arr
    li a1, 3
    call get
    CHECK_EQ a0, 400, "arr[3]"
    ld ra, 8(sp)
    addi sp, sp, 16
    ret
```
- **L1** Enables Zba for this file.
- **L5** `sh3add rd, rs1, rs2` = (rs1 << 3) + rs2: one instruction instead of `slli` + `add`. The starter's `sh2add` scaled by 4 (for 32-bit elements): for i = 3 it read the 8 bytes at offset 12, the upper half of `arr[1]` and the lower half of `arr[2]`, which combine into 300 × 2³². Index 0 worked by luck, which is why tests need more than one index.
:::

:::exercise Integer log2 with clz
Write `ilog2(x)` in RISC-V returning ⌊log₂ x⌋ for x ≥ 1 (the position of the highest set bit), using Zbb's `clz`.
```riscv starter
    .option arch, +zbb
    .globl ilog2
    .text
ilog2:
    ctz t0, a0
    li a0, 63
    sub a0, a0, t0
    ret
```
```riscv solution
    .option arch, +zbb
    .globl ilog2
    .text
ilog2:
    clz t0, a0                 # leading zeros: 63 - position of the highest 1
    li a0, 63
    sub a0, a0, t0
    ret
```
```riscv tests
    .globl tests
    .text
tests:
    addi sp, sp, -16
    sd ra, 8(sp)
    li a0, 1
    call ilog2
    CHECK_EQ a0, 0, "ilog2(1)"
    li a0, 1000
    call ilog2
    CHECK_EQ a0, 9, "ilog2(1000)"
    li a0, -1
    call ilog2
    CHECK_EQ a0, 63, "ilog2(2^64 - 1)"
    ld ra, 8(sp)
    addi sp, sp, 16
    ret
```
- **L5–L7** For x ≥ 1, the highest set bit is at position 63 − clz(x). The starter counted **trailing** zeros, which locates the lowest set bit: ilog2(1000) came out as 63 − 3 = 60.
- Without Zbb this takes a loop or a binary search of shifts; on x86 it's `lzcnt` (or `bsr`), on ARM64 `clz`.
:::

:::exercise Byte-swap a 32-bit value
Write `bswap32(x)` in RISC-V returning the low 32 bits of `x` with their byte order reversed, **zero-extended** to 64 bits (e.g. 0x11223344 → 0x44332211). Use Zbb's `rev8`, which reverses all 8 bytes of a register.
```riscv starter
    .option arch, +zbb
    .globl bswap32
    .text
bswap32:
    rev8 a0, a0
    srai a0, a0, 32
    ret
```
```riscv solution
    .option arch, +zbb
    .globl bswap32
    .text
bswap32:
    rev8 a0, a0                # bytes 0-3 move to bytes 7-4 (reversed)
    srli a0, a0, 32            # bring them down, filling with zeros
    ret
```
```riscv tests
    .globl tests
    .text
tests:
    addi sp, sp, -16
    sd ra, 8(sp)
    li a0, 0x11223344
    call bswap32
    CHECK_EQ a0, 0x44332211, "bswap32(0x11223344)"
    li a0, 0x000000F1
    call bswap32
    CHECK_EQ a0, 0xF1000000, "bswap32(0xF1): zero-extended"
    ld ra, 8(sp)
    addi sp, sp, 16
    ret
```
- **L5** `rev8` reverses all 8 bytes: the four low bytes end up, reversed, in the upper half.
- **L6** A **logical** shift moves them down and zero-fills. The starter's arithmetic `srai` sign-extended: 0xF1000000 became 0xFFFFFFFFF1000000. (For a 32-bit `int` result, sign extension would be what the ABI wants: always know which one your caller expects.)
:::

:::quiz multi
Which single Zbb instructions replace multi-instruction sequences of the base ISA?
- [x] `cpop` (population count)
- [x] `rev8` (byte swap)
- [x] `max` (signed maximum)
- [ ] `mulhu` (high half of a product)
> `mulhu` belongs to the M extension, not Zbb. The other three each replace a loop or several instructions.
:::

## 28.3 Multi-precision arithmetic without flags

Numbers wider than 64 bits are arrays of 64-bit **limbs**. On x86 the carry flag and `adc` chain the additions (Module 7's 50! project); RISC-V computes each carry as a value:

```riscv norun
    add  t0, a0, a2      # low limbs
    sltu t1, t0, a0      # carry: the sum wrapped iff it's below an operand
    add  t2, a1, a3      # high limbs
    add  t2, t2, t1      # plus the carry
```

Multiplication: `mul` gives the low 64 bits of a 64 × 64-bit product and `mulhu` the high 64 bits (`mulh`, `mulhsu` for signed operands), so a limb times a small number produces a 128-bit partial result in two instructions. More instructions than on x86, but they have no hidden dependency through a flags register, and wide cores execute them in parallel.

:::exercise 128-bit addition
Write `add128(a_lo, a_hi, b_lo, b_hi)` in RISC-V returning the 128-bit sum with the low half in `a0` and the high half in `a1`.
```riscv starter
    .globl add128
    .text
add128:
    add a0, a0, a2
    add a1, a1, a3
    ret
```
```riscv solution
    .globl add128
    .text
add128:
    add t0, a0, a2             # low limb
    sltu t1, t0, a0            # carry out of the low limb
    add a1, a1, a3             # high limb
    add a1, a1, t1             # plus the carry
    mv a0, t0
    ret
```
```riscv tests
    .globl tests
    .text
tests:
    addi sp, sp, -16
    sd ra, 8(sp)
    sd s1, 0(sp)
    li a0, -1
    li a1, 0
    li a2, 1
    li a3, 0
    call add128
    mv s1, a1                  # keep the high half: the checks use a0-a2
    CHECK_EQ a0, 0, "low: (2^64 - 1) + 1 wraps to 0"
    CHECK_EQ s1, 1, "high: the carry"
    li a0, 5
    li a1, 7
    li a2, 6
    li a3, 8
    call add128
    mv s1, a1
    CHECK_EQ a0, 11, "low without carry"
    CHECK_EQ s1, 15, "high without carry"
    ld s1, 0(sp)
    ld ra, 8(sp)
    addi sp, sp, 16
    ret
```
- **L4–L5** The low sum goes to `t0` so that the original `a0` is still available for the carry test: the sum is (unsigned) below an operand exactly when it wrapped.
- **L6–L7** The high limbs plus the carry. The starter dropped the carry: (2⁶⁴ − 1) + 1 gave high half 0.
- Writing the low sum straight into `a0` (as the starter did) would have destroyed the operand needed for `sltu`, a classic ordering bug in flag-less carry code.
:::

## 28.4 Atomics and the memory model (recap)

The A extension (Module 21): `lr.w/d` and `sc.w/d` (load-reserved / store-conditional), the AMOs (`amoswap`, `amoadd`, `amoand`, `amoor`, `amoxor`, `amomin[u]`, `amomax[u]`), each with `.aq`, `.rl` or `.aqrl` ordering bits, and `fence` with predecessor and successor sets (`fence rw, rw` is a full barrier; `fence r, rw` an acquire; `fence rw, w` a release). RVWMO is a weak model like ARM's; Ztso (x86-style TSO) is an optional extension. The Zacas extension adds `amocas` (compare-and-swap); Zabha adds byte and halfword AMOs.

## 28.5 The vector extension (RVV 1.0)

RVV is part of the RVA23 profile and shipping in recent application cores. Its model differs from fixed-width SIMD:

- 32 vector registers whose length `VLEN` (128, 256, 512 … bits) is a property of the hardware.
- **`vsetvli t0, a0, e32, m1, ta, ma`** requests processing of `a0` elements of 32 bits (`e32`), using one register per operand (`m1`; `m2`/`m4`/`m8` group registers for longer vectors, `mf2` uses half), with *tail agnostic* and *mask agnostic* policies. It returns `vl`, the number of elements the following instructions process: min(a0, VLMAX).
- A loop **strip-mines**: `vsetvli` → `vle32.v` → compute → `vse32.v` → advance the pointers by `vl` elements → subtract `vl` from the count, until zero. The last iteration processes a shorter `vl`: no scalar tail.
- Masks live in `v0`; most instructions accept `v0.t` to operate only on active elements.

```riscv norun
# void vadd(int *c, const int *a, const int *b, long n)
vadd:
    vsetvli t0, a3, e32, m1, ta, ma   # t0 = elements this round
    vle32.v v1, (a1)                  # load t0 ints from a
    vle32.v v2, (a2)
    vadd.vv v3, v1, v2
    vse32.v v3, (a0)
    sh2add a1, t0, a1                 # a += t0 (4-byte elements)
    sh2add a2, t0, a2
    sh2add a0, t0, a0
    sub a3, a3, t0
    bnez a3, vadd
    ret
```

The course's simulator doesn't implement RVV; QEMU does (`qemu-riscv64 -cpu rv64,v=true,vlen=256`), so the same binary can be tested at several vector lengths.

:::quiz single
In the loop above, the hardware's vectors hold 8 ints and n = 19. How many iterations run, with which `vl` values?
- [ ] 2 iterations: 8 and 11
- [x] 3 iterations: 8, 8 and 3
- [ ] 3 iterations: 8, 8 and 8 (the last one reading past the end)
- [ ] 19 iterations of 1
> `vsetvli` returns min(remaining, VLMAX): 8, 8, then 3. The final short iteration replaces the scalar tail of fixed-width SIMD. (The specification also allows an implementation to split the last 11 as 6 + 5, but never to exceed the remaining count.)
:::

:::quiz single
What does `vsetvli t0, a0, e64, m2, ta, ma` mean on a core with VLEN = 256?
- [ ] process `a0` elements of 64 bytes each
- [x] process up to 8 elements of 64 bits (2 registers × 256 bits / 64), with the actual count min(a0, 8) returned in `t0`
- [ ] set the vector length to 2
- [ ] use 64 vector registers
> `e64` is the element width, `m2` groups two registers per operand (LMUL = 2), so VLMAX = 2 × 256 / 64 = 8. `ta`/`ma` allow the hardware to leave inactive elements in any state.
:::

## 28.6 Position independence, gp and relaxation

`la`, `call` and `tail` expand to `auipc` + `addi`/`jalr` pairs with `%pcrel_hi`/`%pcrel_lo` relocations (Module 22). The linker **relaxes** them: if a call target is within ±1 MiB, `auipc` + `jalr` becomes a single `jal`; data within ±2 KiB of the **global pointer** `gp` (set by the startup code to the middle of the small-data area via `__global_pointer$`) is accessed with one `ld rd, offset(gp)`. Relaxation shrinks code but means the final instruction sequence differs from the object file; `-mno-relax` disables it, and hand-written startup code must initialise `gp` with relaxation disabled (`.option norelax`).

## 28.7 Reading RISC-V compiler output

Idioms in gcc/clang `-O2` output for RV64GC:

- `addiw`/`sext.w` around `int` arithmetic; `slli` + `srli` 32 (or `zext.w`) for `unsigned int` → `unsigned long`.
- `lui` + `addi(w)` for constants, with the +1 correction when bit 11 is set.
- `slt`/`sltu`/`seqz`/`snez` for comparisons producing values; branches compare registers directly.
- `mulhu` + shifts for division by constants; `remu`/`divu` otherwise.
- `srai` 63 masks for branch-free `abs`/`sign` (no conditional move without Zicond: `czero.eqz`/`czero.nez`).
- `sh1add`/`sh2add`/`sh3add` and `clz`/`ctz`/`cpop` when compiling with Zba/Zbb.
- Frames: `addi sp, sp, -N` / `sd ra, …(sp)` / `sd s0, …(sp)`; `tail f` for tail calls.

:::quiz multi
Which statements about RISC-V floating point are true?
- [x] `flt.d t0, fa0, fa1` writes 0 or 1 into an integer register
- [x] all comparisons involving NaN produce 0
- [ ] there is a floating-point flags register that branches test
- [x] the rounding mode can be given in each conversion instruction
> There are no condition codes anywhere in RISC-V; comparisons produce integers. Conversions take a static rounding mode or `dyn` (from `frm`).
:::

:::quiz single
Which instruction checks whether any byte of `a0` is zero, as a building block of a fast `strlen`?
- [ ] `clz a1, a0`
- [x] `orc.b a1, a0` followed by a comparison with −1: a zero byte makes the corresponding byte of `a1` 0x00
- [ ] `rev8 a1, a0`
- [ ] `cpop a1, a0`
> `orc.b` maps every nonzero byte to 0xFF and every zero byte to 0x00. If `a1` isn't all ones, the word contains a terminator, and `ctz` of its inverse locates it. It's Zbb's replacement for the SWAR has-zero-byte trick (Module 12).
:::

:::quiz single
Why does `-mno-relax` or `.option norelax` matter for the code that sets `gp` at program start?
- [ ] it makes the code faster
- [x] while `gp` isn't set yet, the linker must not rewrite address computations into gp-relative accesses, including the `la gp, __global_pointer$` itself
- [ ] relaxation is incompatible with `_start`
- [ ] it disables compressed instructions
> Linker relaxation would turn the `auipc`/`addi` that loads `gp` into an access relative to `gp`, which isn't initialised yet.
:::

## 28.8 An integer square root, two ways

How do you take a square root without a floating-point unit, as on a small controller? The task is a good test of thinking in RISC-V. We want the largest r with r² ≤ n.

**Method 1: digit by digit.** Decide the bits of r from the top down. Try setting a bit. If the square is still at most n, keep it. For a 64-bit n that means 32 rounds. It is simple, predictable, and clearly correct, because it has a clear invariant: *r is the best answer that uses only the bits tried so far*.

**Method 2: Newton's iteration.** Start with a guess x that is certainly too large, and repeat x ← (x + n/x)/2 until it stops falling. Near the end the number of correct digits doubles in each round, but every round needs a slow division.

On a core whose divider takes many cycles, method 1 often wins even though it runs more rounds. It is a nice reminder that the count of iterations isn't the running time.

:::exercise isqrt, one bit at a time
Write `isqrt` in RISC-V: `a0` = n (unsigned, below 2⁶²). Return the largest r with r × r ≤ n, using method 1.
:::hint
Start with the bit 1 << 30. In each round: t = r OR bit; if t × t ≤ n (unsigned), then r = t. Shift the bit right until it is zero.
:::
```riscv starter
    .globl isqrt
    .text
isqrt:
    li t0, 0
    li t1, 1
    slli t1, t1, 30
1:  or t2, t0, t1
    mul t3, t2, t2
    bgeu t3, a0, 2f
    mv t0, t2
2:  srli t1, t1, 1
    bnez t1, 1b
    mv a0, t0
    ret
```
```riscv solution
    .globl isqrt
    .text
isqrt:
    li t0, 0                    # r: the best answer so far
    li t1, 1
    slli t1, t1, 30             # the bit to try
1:  or t2, t0, t1               # r with that bit set
    mul t3, t2, t2
    bgtu t3, a0, 2f             # the square is too large: leave the bit out
    mv t0, t2                   # otherwise keep it
2:  srli t1, t1, 1
    bnez t1, 1b
    mv a0, t0
    ret
```
```riscv tests
    .globl tests
    .text
tests:
    addi sp, sp, -16
    sd ra, 8(sp)
    li a0, 0
    call isqrt
    CHECK_EQ a0, 0, "isqrt(0)"
    li a0, 15
    call isqrt
    CHECK_EQ a0, 3, "isqrt(15)"
    li a0, 16
    call isqrt
    CHECK_EQ a0, 4, "isqrt(16)"
    li a0, 1000000
    call isqrt
    CHECK_EQ a0, 1000, "isqrt(1000000)"
    li a0, 999999999999
    call isqrt
    CHECK_EQ a0, 999999, "isqrt(10^12 - 1)"
    ld ra, 8(sp)
    addi sp, sp, 16
    ret
```
- **L5–L6** The answer is below 2³¹, so bit 30 is the highest candidate.
- **L7** `or` sets the bit. It was clear before, so `add` would do the same.
- **L9** "Greater than", not "greater or equal": 4 × 4 = 16 is allowed for n = 16. The starter used `bgeu` and failed exactly on perfect squares, which is why the tests include two of them.
- `bgtu` is a pseudo-instruction: the assembler swaps the operands and writes `bltu`.
:::

## 28.9 Without an operating system: the first instructions of a small board

Millions of RISC-V chips run no Linux at all. They sit in earphones, disks and sensors. There is no kernel to load your program, no stack until you make one, and no `ecall` that prints. You are the operating system.

A minimal start-up does five things, and a working trap handler makes it complete:

```riscv norun
    .section .text.start
    .globl _start
_start:
    la sp, stack_top            # 1. make a stack
    la t0, bss_start            # 2. clear .bss, as C expects
    la t1, bss_end
1:  bgeu t0, t1, 2f
    sd zero, 0(t0)
    addi t0, t0, 8
    j 1b
2:  la t0, trap                 # 3. say where exceptions and interrupts go
    csrw mtvec, t0
    call main                   # 4. run the program
3:  wfi                         # 5. nothing left to do: sleep
    j 3b
```

The new instructions talk to **control and status registers** (CSRs), the processor's settings:

| CSR | What it holds |
|---|---|
| `mtvec` | the address of the trap handler |
| `mepc` | where the program was when the trap happened |
| `mcause` | why: the top bit says interrupt or exception, the rest is the number |
| `mtval` | extra information, such as the bad address |
| `mstatus`, `mie` | which interrupts are allowed |

The handler saves *all* the registers that it uses, because the interrupted code didn't expect to be interrupted. Then it reads `mcause`, deals with the event, restores the registers, and leaves with `mret`. To print a character, such programs simply store it at the address of the serial port.

You can try this in QEMU: `qemu-system-riscv64 -machine virt -bios none -nographic -kernel prog.elf`, where the serial port is at address `0x10000000`.

:::quiz single
Why must a trap handler save even the `t` registers, which an ordinary function may destroy freely?
- [ ] Because `mret` checks them
- [x] Because the interrupted code didn't make a call, so it didn't get ready to lose them
- [ ] Because interrupts use a different set of registers
- [ ] It doesn't have to
> The calling convention is an agreement between a caller and a callee. An interrupt can strike between any two instructions, and the code there still relies on all of its registers.
:::

## This module on one page

- The name says it all: RV64GC = 64-bit, G = IMAFD with the standard extras, C = compressed instructions.
- Floating point: registers `f0`–`f31`, instructions `fadd.d`, `fmul.d`, `fmadd.d`. Comparisons write 0 or 1 to an integer register.
- Carry: after `add t0, a0, a1`, the carry is `sltu t1, t0, a0`.
- Zba (address calculation), Zbb (basic bit operations) and Zbs (single bits) fill the gaps in the core.
- RVV asks the hardware "how many elements can you take?" with `vsetvli`, so the same program fits every vector length.

**Common mistakes**

| Mistake | Remedy |
|---|---|
| Two carries from one limb, but only one handled | adding the incoming carry can overflow as well: OR the two |
| `fcvt.l.d` rounds when you wanted to cut off | give the rounding mode: `fcvt.l.d a0, fa0, rtz` |
| "Illegal instruction" on real hardware | the extension is missing: check `/proc/cpuinfo` |
| Comparing with NaN | `feq`, `flt` and `fle` all give 0 |

## Challenge questions

1. **Why no carry flag?** RISC-V's designers left out condition codes deliberately. Give two benefits and one cost, with the multi-precision addition as the example.

:::answer Answer
Benefits: (1) no implicit state shared between instructions, so out-of-order cores don't need to rename a flags register or track which instructions write which flags, and instruction scheduling is unconstrained (any instruction may sit between a compare and its branch); (2) simpler, more regular encodings, since branches compare registers directly and no instruction has a hidden output. Cost: some idioms take more instructions; a multi-limb addition needs `add` + `sltu` + `add` + `add` per limb with carry propagation instead of one `adc`, so cryptographic and bignum code is longer (wide cores can still run the independent parts in parallel, and fused-instruction ideas in some implementations recover part of the gap).
:::

2. **sh3add's other use.** Besides array indexing, how can `sh1add` and `sh2add` speed up multiplication by constants?

:::answer Answer
`sh1add rd, x, x` = 2x + x = 3x; `sh2add rd, x, x` = 5x; `sh3add rd, x, x` = 9x. Chains build other constants: 15x = `sh1add t, x, x` (3x) then `sh2add rd, t, t` (5 · 3x), all single-cycle operations instead of a multiply (often 3–5 cycles). This is the RISC-V equivalent of x86's `lea rax, [rdi + rdi*4]` (Module 18), and compilers use it when Zba is available.
:::

3. **Verifying the project independently.** The project's output is checked against Python's `math.factorial`. Which bugs in `mul_small` would a single test of 100! catch, and which might it miss?

:::answer Answer
A wrong carry (missing `sltu`, using `mulh` instead of `mulhu`, losing the carry between limbs) changes 100! completely, since almost every multiplication by k produces carries across all limbs: the comparison catches it. It could miss bugs that only matter for situations 100! doesn't reach: a carry out of the **top** limb (the result needs 525 bits of the 640 available, so overflow of the array is never exercised), multipliers above 2³² (k ≤ 100 here, so the high product is small), or a bug in `print_hex` for numbers whose top limb has a specific digit pattern. Testing several factorials (1!, 20!, 21! where one limb overflows into the next for the first time, 170!) and a case that fills the array would cover those.
:::

## Plan your project: 100! with 64-bit limbs

Compute 100! = 1 × 2 × … × 100 exactly (158 decimal digits, 525 bits) and print it in hexadecimal, using only RV64IM and system calls.

**Design**

- The number lives in `num`, an array of 10 little-endian 64-bit limbs in `.bss` (640 bits), initialised to 1.
- `mul_small(k)` multiplies it by k in place: for each limb, `mul` and `mulhu` give the 128-bit product, the incoming carry is added to the low half with `sltu` detecting the overflow, and high half + that overflow is the next carry.
- `print_hex` finds the top nonzero limb, then emits 16 hex digits per limb from the top, skipping leading zero digits of the first limb, through a table lookup, and writes the text with one system call.

**Check**: `python3 -c "import math; print(hex(math.factorial(100))[2:])"`.

**Extensions**: print in decimal (repeated division of the bignum by 10¹⁹, limb by limb, needs a 128-by-64 division; on RISC-V you can split limbs into 32-bit halves and use `divu` on 64-bit values); compute 1000! (8 530 bits); compare the instruction count reported by the simulator with an x86 version using `mul` and `adc`.

:::answer Full solution with line-by-line explanation
```riscv norun
# fact100.s: compute 100! exactly with 64-bit limbs (mul/mulhu and
# explicit carries) and print it in hexadecimal. No libc.
    .equ LIMBS, 10                   # 10 x 64 bits = 640 bits > log2(100!) = 525
    .text
    .globl _start
_start:
    la s0, num                       # s0 = little-endian array of limbs
    li t0, 1
    sd t0, 0(s0)                     # num = 1
    li s1, 2                         # k = 2
    li s2, 100
1:  mv a0, s1
    call mul_small                   # num *= k
    addi s1, s1, 1
    bleu s1, s2, 1b
    call print_hex
    li a0, 0
    li a7, 93                        # exit(0)
    ecall

# mul_small(a0 = k): num = num * k, limb by limb with a carry
mul_small:
    la t0, num
    li t1, LIMBS
    li t2, 0                         # carry
2:  ld t3, 0(t0)
    mul t4, t3, a0                   # low 64 bits of limb * k
    mulhu t5, t3, a0                 # high 64 bits
    add t4, t4, t2                   # + carry in
    sltu t6, t4, t2                  # carry out of that addition
    add t2, t5, t6                   # next carry = high + carry out
    sd t4, 0(t0)
    addi t0, t0, 8
    addi t1, t1, -1
    bnez t1, 2b
    ret

# print_hex: most significant nonzero limb first, without leading zeros
print_hex:
    la t0, num
    addi t1, t0, (LIMBS - 1) * 8     # t1 = address of the top limb
3:  ld t2, 0(t1)                     # skip zero limbs at the top
    bnez t2, 4f
    addi t1, t1, -8
    j 3b
4:  la a1, buf                       # a1 = output cursor
    li t3, 1                         # 1 = still skipping leading zero digits
5:  ld t2, 0(t1)
    li t4, 60                        # shift for the top nibble
6:  srl t5, t2, t4
    andi t5, t5, 15
    beqz t3, 7f
    beqz t5, 8f                      # leading zero: skip
    li t3, 0
7:  la t6, digits
    add t6, t6, t5
    lbu t6, 0(t6)
    sb t6, 0(a1)
    addi a1, a1, 1
8:  addi t4, t4, -4
    bgez t4, 6b
    addi t1, t1, -8                  # next lower limb
    bgeu t1, t0, 5b
    li t6, '\n'
    sb t6, 0(a1)
    addi a1, a1, 1
    la t0, buf
    sub a2, a1, t0                   # length
    mv a1, t0
    li a0, 1
    li a7, 64                        # write(1, buf, length)
    ecall
    ret

    .section .rodata
digits: .ascii "0123456789abcdef"
    .bss
    .balign 8
num: .zero LIMBS * 8
buf: .zero LIMBS * 16 + 1
```

- **L3** The number of limbs as an assembly-time constant, used for the loop count and the buffer sizes.
- **L7–L9** `num` = 1 (the rest of `.bss` is zero).
- **L10–L15** Multiply by k = 2 … 100: `s1` and `s2` are callee-saved, so they survive the calls.
- **L16–L19** Print and exit.
- **L22–L25** `mul_small`: `t0` walks the limbs, `t1` counts them, `t2` is the carry.
- **L26–L28** The 128-bit product of the limb and k in `t5:t4`.
- **L29–L31** Add the incoming carry to the low half; `sltu` gives 1 if that addition wrapped. The next carry is the high half plus that bit (it can't overflow: the high half of limb × k is at most k − 1 < 2⁶⁴ − 1).
- **L32–L35** Store the low half, next limb.
- **L39–L45** `print_hex`: start at the top limb and move down past zero limbs (there's always a nonzero limb, since the number is at least 1).
- **L46–L47** `a1` is the output cursor; `t3` = 1 while leading zero digits are being skipped.
- **L48–L49** For each limb, start with the shift of its top nibble (60).
- **L50–L54** Extract a nibble; skip it while it's a leading zero.
- **L55–L59** Convert the nibble with the digit table and append it.
- **L60–L61** Next nibble, down to shift 0.
- **L62–L63** Next lower limb, until the bottom limb has been printed (`bgeu` compares addresses).
- **L64–L73** Append a newline and write the buffer.
- **L75–L80** The digit table, the limbs (8-byte aligned) and the output buffer.

Output from the course's simulator and from QEMU (`riscv64-linux-gnu-gcc -nostdlib -static -o f fact100.s && qemu-riscv64 ./f`), identical to Python's `hex(math.factorial(100))`:

```text
1b30964ec395dc24069528d54bbda40d16e966ef9a70eb21b5b2943a321cdf10391745570cca9420c6ecb3b72ed2ee8b02ea2735c61a000000000000000000000000
```

The 24 trailing hexadecimal zeros are 96 factors of 2: 100! contains 2⁹⁷, and the last nonzero digit (a) contributes one more.
:::

## Five books, one chapter

:::merge
all: What the core lacks, an extension adds, or a few instructions of your own calculate it.
cod | explains multiplication, division and floating point on RISC-V, and how vectors differ from fixed-width SIMD.
differ: The book was printed before the bit-manipulation and vector extensions had spread widely. For Zba, Zbb and RVV 1.0 use this module and the official specification.
:::

**Further reading on this topic**

:::books
rvreader | Chapters 4 to 10 | One short chapter for each extension, then the privileged architecture
caqa | Chapter 4 | Vector architectures, with the RISC-V vector extension as its example
hackers | Chapter 11 | Integer square roots and other elementary functions
:::
