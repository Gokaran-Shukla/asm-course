---
title: "Floating Point: SSE Scalar Arithmetic"
part: Part II · x86-64 Core
focus: ★★★ Core
time: 11 h
summary: Real-number arithmetic in assembly. IEEE 754 in depth (formats, special values, subnormals, rounding, exceptions); the SSE scalar instructions x86-64 uses for float and double (movsd/movss, add/sub/mul/div/sqrt, min/max, ucomisd/comisd and their flags, conversions with truncation and rounding, roundsd); constants from memory, negation and absolute value with bit masks; floating-point arguments and results in the ABI; comparisons, NaN and the parity flag; rounding errors, cancellation and Kahan summation; MXCSR, rounding modes, FTZ/DAZ and FMA; the legacy x87 stack; floating point on ARM64 and RISC-V (F/D extensions). Project - numerical integration of π and Newton's square root, compared with the exact values.
tag: Real numbers in a machine are rounded. Learn the instructions, and how to keep the rounding harmless.
first: 1,2,3,4,5
---

Integers are exact; real numbers in a computer are not. Floating-point arithmetic is fast (an addition or multiplication takes about 4 cycles and modern cores do two per cycle, more with SIMD), and it's standardised: every processor in this course implements IEEE 754, so the same operations give bit-identical results everywhere. But its rules (rounding at every step, special values like infinity and NaN, comparisons that can be "unordered") are full of traps. This module teaches the instructions and the traps.

:::start
plain: Floating point is scientific notation in binary: a sign, about 16 significant digits, and an exponent. Just as 1/3 can't be written exactly in decimal, 1/10 can't be written exactly in binary. So nearly every result is rounded, and the skill lies in knowing when that matters.
can: calculate with `double` and `float` in assembly
can: explain why 0.1 + 0.2 isn't 0.3, and compare numbers sensibly
can: avoid the classic traps: NaN, cancellation, and slow conversions
words: NaN, ulp, FMA, vector register, flags, reduction, calling convention
:::

## 14.1 IEEE 754 in depth

| Format | C type | Bits | Sign | Exponent | Fraction | Precision | Largest | Smallest normal |
|---|---|---|---|---|---|---|---|---|
| binary32 | `float` | 32 | 1 | 8 (bias 127) | 23 | ~7 decimal digits | 3.4 × 10³⁸ | 1.2 × 10⁻³⁸ |
| binary64 | `double` | 64 | 1 | 11 (bias 1023) | 52 | ~16 decimal digits | 1.8 × 10³⁰⁸ | 2.2 × 10⁻³⁰⁸ |

A normal number is (−1)ˢ × 1.fraction × 2^(exponent − bias): the leading 1 is implicit. The exponent field's extreme values encode the special cases:

| Exponent field | Fraction | Meaning |
|---|---|---|
| all zeros | 0 | ±0 (there are two zeros, which compare equal) |
| all zeros | ≠ 0 | **subnormal**: 0.fraction × 2^(1 − bias), filling the gap between 0 and the smallest normal number |
| all ones | 0 | ±∞ (overflow, or 1/0) |
| all ones | ≠ 0 | **NaN** ("not a number": 0/0, ∞ − ∞, √−1); quiet NaNs propagate through arithmetic |

Every operation is computed **as if exactly, then rounded** to the nearest representable value (by default to nearest, ties to even). So a single operation has at most half a unit in the last place of error, but errors accumulate across operations, and algebra rules fail: `(a + b) + c` may differ from `a + (b + c)`.

Five **exceptions** can be raised (normally just recorded in status flags, not trapped): invalid (NaN produced), division by zero, overflow, underflow, inexact.

:::widget floatbits value=0.1
:::

:::quiz multi
Which statements about IEEE 754 doubles are true?
- [x] 0.1 + 0.2 is not exactly 0.3
- [x] There are two zeros, +0 and −0, and they compare equal
- [ ] NaN == NaN is true
- [x] 1.0 / 0.0 gives +∞ (and sets the divide-by-zero flag) rather than crashing
- [ ] Every integer up to 2⁶⁴ is exactly representable
> 0.1 + 0.2 = 0.30000000000000004. NaN compares unequal to everything, including itself (that's how `x != x` detects NaN). Doubles represent every integer exactly only up to 2⁵³; above that, gaps appear (2⁵³ + 1 isn't representable).
:::

:::quiz single
What is the double with bits `0x7FF0000000000000`?
- [ ] The largest finite double
- [x] +∞
- [ ] A NaN
- [ ] 2¹⁰²³
> Exponent all ones (0x7FF) with a zero fraction is infinity; a non-zero fraction would make it a NaN. The largest finite double is `0x7FEFFFFFFFFFFFFF`.
:::

## 14.2 SSE scalar instructions

On x86-64, scalar floating point uses the low element of the 16 **XMM registers** (`xmm0`–`xmm15`, 128 bits each) with SSE/SSE2 instructions. The suffix gives the type: **`sd`** = scalar double, **`ss`** = scalar single (float).

| Instruction | Operation |
|---|---|
| `movsd xmm0, qword ptr [rdi]` / `movsd qword ptr [rdi], xmm0` | load / store a double |
| `movsd xmm1, xmm0` | copy the low double (keeps the upper half of `xmm1`) |
| `movapd xmm1, xmm0` | copy the whole register (the usual register-to-register move) |
| `addsd`, `subsd`, `mulsd`, `divsd` | arithmetic: `xmm0 = xmm0 op src` (src: register or memory) |
| `sqrtsd xmm0, xmm1` | square root |
| `minsd`, `maxsd` | minimum / maximum (with a NaN operand, returns the *second* operand) |
| `ucomisd xmm0, xmm1` / `comisd` | compare, set ZF, PF, CF (see 14.4) |
| `cvtsi2sd xmm0, rax` | 64-bit integer → double (rounding if needed) |
| `cvttsd2si rax, xmm0` | double → 64-bit integer, **truncating** toward zero (C's cast) |
| `cvtsd2si rax, xmm0` | double → integer, rounding with the current mode (to nearest, ties to even) |
| `cvtss2sd`, `cvtsd2ss` | float ↔ double |
| `roundsd xmm0, xmm1, imm` (SSE4.1) | round to an integral value: 0 nearest, 1 floor, 2 ceil, 3 truncate |
| `xorpd`, `andpd`, `orpd`, `andnpd` | bitwise operations on the whole register |
| `movq rax, xmm0` / `movq xmm0, rax` | move the raw 64 bits between integer and XMM registers |

There are **no floating-point immediates**: constants live in `.rodata` and are loaded or used as memory operands (`mulsd xmm0, qword ptr [rip + two]`). Zero is `xorpd xmm0, xmm0` (or `pxor`). **Negation** flips the sign bit with `xorpd` against a mask with only bit 63 set, and **absolute value** clears it with `andpd`; both are exact and work on NaN and ±0.

Conversions that can't be represented (NaN, or a value out of the 64-bit range) produce the "integer indefinite" value `0x8000000000000000`.

:::quiz single
What do `cvttsd2si rax, xmm0` and `cvtsd2si rax, xmm0` give for `xmm0` = −2.5 (default rounding mode)?
- [ ] −3 and −3
- [x] −2 and −2
- [ ] −2 and −3
- [ ] −3 and −2
> Truncation gives −2. Round-to-nearest with ties to *even* rounds −2.5 to −2 as well (2.5 → 2, 3.5 → 4, −2.5 → −2): this "banker's rounding" avoids a systematic upward bias. C's `lround` rounds ties away from zero instead (−3), so it's implemented differently.
:::

:::quiz multi
Which instruction sequences correctly negate the double in `xmm0`?
- [x] `xorpd xmm0, xmmword ptr [rip + signmask]` with a 16-byte constant whose doubles are `0x8000000000000000`
- [ ] `neg xmm0`
- [x] `movq rax, xmm0` / `btc rax, 63` / `movq xmm0, rax`
- [ ] `mulsd xmm0, -1`
- [x] Loading −0.0 into `xmm1` and computing `xorpd xmm0, xmm1`
> Flipping the sign bit negates any double, including zeros, infinities and NaN. `neg` is an integer instruction, and `mulsd` has no immediate form (multiplying by a −1.0 loaded from memory would work for numbers, but differs from negation for NaN payloads). −0.0 has exactly the sign bit set.
:::

:::exercise Hypotenuse
Write `double hyp(double x, double y)` in x86-64 returning √(x² + y²). The arguments arrive in `xmm0` and `xmm1`; return the result in `xmm0`.
```asm starter
    .intel_syntax noprefix
    .text
    .globl hyp
hyp:
    mulsd xmm0, xmm0
    addsd xmm0, xmm1
    sqrtsd xmm0, xmm0
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl hyp
hyp:
    mulsd xmm0, xmm0       # x * x
    mulsd xmm1, xmm1       # y * y
    addsd xmm0, xmm1       # x*x + y*y
    sqrtsd xmm0, xmm0      # square root, in the return register
    ret
```
```c tests
double hyp(double x, double y);
int main(void) {
    CHECK_DBL(hyp(3, 4), 5, 0);
    CHECK_DBL(hyp(-5, 12), 13, 0);
    CHECK_DBL(hyp(1, 1), 1.4142135623730951, 1e-15);
    CHECK_DBL(hyp(0, 0), 0, 0);
    return CM_DONE();
}
```
- **L5–L6** Square both arguments in place. Double arguments are numbered separately from integer arguments: the first `double` is in `xmm0`, the second in `xmm1`, whatever integer arguments there may be. The starter forgot to square `y`, computing √(x² + y).
- **L7–L8** Sum and square root. All `xmm` registers are caller-saved, so they can be used freely.
- For huge or tiny inputs, x² can overflow to ∞ or underflow to 0 even when the result is representable. The C library's `hypot` avoids that by scaling: a reminder that the naive formula isn't the robust one.
:::

:::exercise Constants and Horner's rule
Write `double poly(double x)` returning 3x³ − 2x + 5, using **Horner's rule**: ((3·x + 0)·x − 2)·x + 5. The constants must come from `.rodata` (`.double`), because there are no floating-point immediates.
```asm starter
    .intel_syntax noprefix
    .section .rodata
c3: .double 3.0
cm2: .double -2.0
c5: .double 5.0
    .text
    .globl poly
poly:
    movsd xmm1, qword ptr [rip + c3]
    mulsd xmm1, xmm0
    addsd xmm1, qword ptr [rip + cm2]
    mulsd xmm1, xmm0
    addsd xmm1, qword ptr [rip + c5]
    movapd xmm0, xmm1
    ret
```
```asm solution
    .intel_syntax noprefix
    .section .rodata
    .balign 8
c3: .double 3.0
cm2: .double -2.0
c5: .double 5.0
    .text
    .globl poly
poly:
    movsd xmm1, qword ptr [rip + c3]   # p = 3
    mulsd xmm1, xmm0                   # p = 3x
    mulsd xmm1, xmm0                   # p = 3x^2 (the x^2 coefficient is 0)
    addsd xmm1, qword ptr [rip + cm2]  # p = 3x^2 - 2
    mulsd xmm1, xmm0                   # p = 3x^3 - 2x
    addsd xmm1, qword ptr [rip + c5]   # p = 3x^3 - 2x + 5
    movapd xmm0, xmm1                  # result in xmm0
    ret
```
```c tests
double poly(double x);
int main(void) {
    CHECK_DBL(poly(0), 5, 0);
    CHECK_DBL(poly(1), 6, 0);
    CHECK_DBL(poly(2), 25, 0);
    CHECK_DBL(poly(-1), 4, 0);
    CHECK_DBL(poly(0.5), 4.375, 0);
    return CM_DONE();
}
```
- **L3–L6** The coefficients as 8-byte doubles in read-only data, aligned to 8.
- **L11–L13** Horner's rule evaluates a degree-n polynomial with n multiplications and n additions, starting from the highest coefficient. The x² coefficient is zero, so its multiply happens without an add. The starter skipped that multiplication, computing 3x² − 2x + 5 (a polynomial one degree too low).
- **L14–L16** The remaining steps, with the constants used directly as memory operands.
- **L17** `movapd` copies the whole register; the result must end up in `xmm0`. Horner's rule is also the most accurate simple way to evaluate polynomials, and every `libm` function (`sin`, `exp`) ends with one.
:::

## 14.3 Floating point in the calling convention

| Item | System V AMD64 |
|---|---|
| `float`/`double` arguments | `xmm0`–`xmm7`, in order, independently of the integer registers |
| Return value | `xmm0` (`xmm0` + `xmm1` for some structures) |
| Callee-saved | **none**: all XMM registers are caller-saved |
| Variadic calls | `al` = number of XMM registers used; `float`s are promoted to `double` |

So `double f(int n, double x, long *p, double y)` receives `n` in `edi`, `p` in `rsi`, `x` in `xmm0` and `y` in `xmm1`. Calling `printf("%f %d\n", x, n)` needs `xmm0` = x, `esi` = n, `rdi` = format, `eax` = 1. Since no XMM register survives a call, a function that keeps a double across a call must store it on the stack (8 bytes, or 16 if you `movapd` the whole register).

:::quiz single
`double g(double a, long b, double c, int d)` is called. Where are `c` and `d`?
- [ ] `c` in `xmm2`, `d` in `ecx`
- [x] `c` in `xmm1`, `d` in `esi`
- [ ] `c` in `rdx`, `d` in `rcx`
- [ ] `c` on the stack, `d` in `esi`
> Integer and floating-point arguments are counted separately: `a` → `xmm0`, `b` → `rdi`, `c` → `xmm1`, `d` → `esi`.
:::

:::quiz single
A function keeps a double in `xmm6` across a call to `printf`. What happens?
- [ ] Nothing: `xmm6` is callee-saved
- [x] The value may be lost: on System V, every XMM register is caller-saved, so it must be stored to the stack (or kept in an integer register with `movq`) around the call
- [ ] `printf` saves it because `al` says so
- [ ] Only `xmm0` is clobbered
> Unlike Windows x64 (where `xmm6`–`xmm15` are callee-saved), the System V ABI preserves no XMM register across calls.
:::

## 14.4 Comparisons, NaN and the parity flag

`ucomisd a, b` compares two doubles and sets the flags **as an unsigned integer comparison would** (ZF and CF), plus PF for the unordered case:

| Result | ZF | PF | CF | Taken jumps |
|---|---|---|---|---|
| a > b | 0 | 0 | 0 | `ja`, `jae`, `jne` |
| a < b | 0 | 0 | 1 | `jb`, `jbe`, `jne` |
| a = b | 1 | 0 | 0 | `je`, `jae`, `jbe` |
| unordered (a or b is NaN) | 1 | 1 | 1 | `jp`, and also `je`, `jb`, `jbe`! |

So floating-point comparisons use the **unsigned** conditions (`ja`, `jb`), never `jg`/`jl`. And because NaN sets ZF and CF too, a plain `je` would treat NaN as equal: correct code tests `jp` first (or uses conditions that are false for unordered: `ja` and `jae` are safe for "greater"; for "less", swap the operands and use `ja`). `comisd` is identical except that it raises the invalid exception for quiet NaNs too (C's `<` uses `comisd`, `==` uses `ucomisd`).

:::exercise Compare with NaN awareness
Write `int dcompare(double a, double b)` in x86-64 returning −1 if a < b, 0 if a = b, 1 if a > b, and 2 if the comparison is unordered (a NaN is involved).
```asm starter
    .intel_syntax noprefix
    .text
    .globl dcompare
dcompare:
    ucomisd xmm0, xmm1
    mov eax, 0
    je 1f
    mov eax, 1
    jg 1f
    mov eax, -1
1:  ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl dcompare
dcompare:
    mov eax, 2
    ucomisd xmm0, xmm1
    jp 1f                  # unordered: a NaN is involved
    mov eax, 0
    je 1f                  # equal (safe now that unordered is excluded)
    mov eax, 1
    ja 1f                  # above = greater, for floating point
    mov eax, -1            # otherwise less
1:  ret
```
```c tests
#include <math.h>
int dcompare(double a, double b);
int main(void) {
    CHECK_INT(dcompare(1, 2), -1);
    CHECK_INT(dcompare(2, 1), 1);
    CHECK_INT(dcompare(-0.0, 0.0), 0);
    CHECK_INT(dcompare(-5, -7), 1);
    CHECK_INT(dcompare(NAN, 1), 2);
    CHECK_INT(dcompare(1, NAN), 2);
    CHECK_INT(dcompare(INFINITY, 1e308), 1);
    return CM_DONE();
}
```
- **L5–L7** Test for unordered first. `mov` doesn't change the flags, so it can set up the return value before or after the comparison. The starter had no NaN test: NaN sets ZF, so `je` reported NaN as "equal".
- **L8–L9** Equal. −0.0 and +0.0 compare equal.
- **L10–L11** `ja` ("above", CF = 0 and ZF = 0) means greater for floating point. The starter used `jg`, which tests SF and OF: `ucomisd` clears them, so `jg` behaves as `jne` (ZF = 0), here making every non-equal result "greater", including 1 < 2.
- **L12** Otherwise less.
:::

:::quiz single
After `ucomisd xmm0, xmm1` with `xmm0` = NaN, which jump is taken?
- [ ] `ja`
- [x] `jp`
- [ ] `jne`
- [ ] None
> Unordered sets ZF, PF and CF. So `jp`, `je`, `jb` and `jbe` are taken; `ja`, `jae`, `jne` and `jnp` aren't. Always handle the parity case first when NaN is possible.
:::

## 14.5 Precision, rounding errors and summation

Some consequences of rounding at every step:

- **Accumulation**: adding 0.1 ten times gives 0.99999999999999989, not 1.
- **Cancellation**: subtracting nearly equal numbers loses relative precision: (1 + 10⁻¹⁵) − 1 gives 1.11 × 10⁻¹⁵, an 11% error.
- **Absorption**: adding a small number to a large one can lose it entirely: 10¹⁶ + 1 = 10¹⁶ in double precision (the spacing between doubles near 10¹⁶ is 2).
- **Non-associativity**: the order of a sum changes its result, which is why compilers don't reorder floating-point arithmetic unless you allow it (`-ffast-math`), and why parallel and SIMD sums can differ in the last bits from serial ones.

**Kahan summation** compensates: it carries a running correction term `c` holding the low-order bits lost in each addition:

```text
sum = 0; c = 0
for each x:
    y = x - c          # corrected next term
    t = sum + y        # big + small: low bits of y are lost ...
    c = (t - sum) - y  # ... recover them (algebraically 0)
    sum = t
```

:::exercise Kahan summation
Write `double kahan_sum(const double *a, long n)` in x86-64 using the algorithm above. The tests add 10¹⁶ followed by many 1.0s, where naive summation loses every 1.
```asm starter
    .intel_syntax noprefix
    .text
    .globl kahan_sum
kahan_sum:
    xorpd xmm0, xmm0
    test rsi, rsi
    jle 2f
1:  addsd xmm0, qword ptr [rdi]
    add rdi, 8
    dec rsi
    jnz 1b
2:  ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl kahan_sum
kahan_sum:
    xorpd xmm0, xmm0               # sum = 0
    xorpd xmm1, xmm1               # c = 0 (the lost low bits)
    test rsi, rsi
    jle 2f
1:  movsd xmm2, qword ptr [rdi]
    subsd xmm2, xmm1               # y = x - c
    movapd xmm3, xmm0
    addsd xmm3, xmm2               # t = sum + y
    movapd xmm1, xmm3
    subsd xmm1, xmm0               # (t - sum)
    subsd xmm1, xmm2               # c = (t - sum) - y
    movapd xmm0, xmm3              # sum = t
    add rdi, 8
    dec rsi
    jnz 1b
2:  ret
```
```c tests
#include <stdlib.h>
double kahan_sum(const double *a, long n);
int main(void) {
    double a[3] = {1.5, 2.25, -0.75};
    CHECK_DBL(kahan_sum(a, 3), 3.0, 0);
    CHECK_DBL(kahan_sum(a, 0), 0.0, 0);
    long n = 100001;
    double *b = malloc(n * sizeof(double));
    b[0] = 1e16;
    for (long i = 1; i < n; i++) b[i] = 1.0;
    CHECK_DBL(kahan_sum(b, n), 1e16 + 100000, 0);   /* naive summation gives 1e16 */
    double t[10];
    for (int i = 0; i < 10; i++) t[i] = 0.1;
    CHECK_DBL(kahan_sum(t, 10), 1.0, 0);            /* naive gives 0.9999999999999999 */
    free(b);
    return CM_DONE();
}
```
- **L5–L8** Two accumulators: the sum and the compensation `c`, both zeroed with `xorpd`.
- **L9–L10** `y = x − c`: the next term corrected by what was lost last time.
- **L11–L12** `t = sum + y`. When `sum` is 10¹⁶ and `y` is 1, the exact result isn't representable and `t` rounds to 10¹⁶ (or 10¹⁶ + 2).
- **L13–L15** `(t − sum) − y` is exactly the rounding error of that addition, with its sign flipped; it becomes the next `c`. Algebraically it's 0, which is why a compiler must never simplify floating-point expressions algebraically.
- **L16** `sum = t`. The starter was the naive loop: 10¹⁶ + 1 + 1 + … stayed at 10¹⁶, losing all 100 000 ones, and ten 0.1s summed to 0.9999999999999999.
:::

## 14.6 MXCSR, FMA and the x87 legacy

The **MXCSR** register controls SSE arithmetic: the rounding mode (nearest, down, up, toward zero), masks for the five exceptions (all masked by default, so they set flags instead of trapping), the sticky exception flags, and two non-IEEE modes, **FTZ** (flush results to zero instead of producing subnormals) and **DAZ** (treat subnormal inputs as zero). Subnormal arithmetic can be 100 times slower on some cores, which is why audio and graphics code often enables FTZ/DAZ (`-ffast-math` does at program start). `stmxcsr`/`ldmxcsr` save and load it; C's `<fenv.h>` wraps it.

**FMA** (fused multiply-add, with AVX2-era processors): `vfmadd231sd xmm0, xmm1, xmm2` computes `xmm0 + xmm1 × xmm2` with a **single** rounding, more accurate and as fast as a multiplication alone. The numbers 1, 2, 3 in the name say which operands are multiplied and which is added. ARM64 and RISC-V have had FMA from the start (`fmadd`).

**x87** is the original floating-point unit (8087, 1980): eight 80-bit registers used as a stack (`st(0)`…`st(7)`), with instructions like `fld`, `fadd`, `fstp`. Its 80-bit extended precision (64-bit significand) survives as C's `long double` on x86-64 Linux, and 32-bit code used it for everything. In 64-bit code SSE replaced it: SSE registers are directly addressable, compilers generate much better code for them, and results don't depend on when values are spilled from 80-bit registers to 64-bit memory (a notorious source of irreproducible results). You'll meet x87 mainly in `long double` code and old binaries.

:::quiz single
Why can the same C function compiled with and without `-ffast-math` give slightly different floating-point results?
- [ ] `-ffast-math` uses lower-precision instructions
- [x] It allows the compiler to reassociate and reorder operations (and to vectorise reductions), which changes how rounding errors accumulate; it also enables FTZ/DAZ and assumes no NaN or infinity
- [ ] It replaces doubles with floats
- [ ] It disables the SSE unit and uses x87
> Each individual operation is still correctly rounded, but a different order of operations gives different intermediate roundings. `-ffast-math` trades bit-reproducibility (and correct NaN/infinity handling) for speed.
:::

:::quiz multi
Which statements about rounding errors are true?
- [x] In double precision, 1e16 + 1.0 == 1e16
- [x] Summing the same numbers in a different order can give a different double result
- [ ] Kahan summation makes floating-point addition associative
- [x] Multiplying by 0.5 is exact (barring underflow), while dividing by 3 is not
- [ ] Each operation's rounding error grows with the number of operations before it
> Near 10¹⁶ the gap between doubles is 2, so +1 is absorbed. Kahan summation reduces the *accumulated* error dramatically but doesn't change the rules of each addition. Each operation's own error is at most half an ulp; it's the *accumulated* error that grows.
:::

## 14.7 Floating point on ARM64 and RISC-V

| Operation | ARM64 | RISC-V (F/D) |
|---|---|---|
| registers | `d0`–`d31` (double), `s0`–`s31` (float): views of `v0`–`v31` | `f0`–`f31` (`ft`, `fs`, `fa` ABI names) |
| arguments / return | `d0`–`d7` / `d0` | `fa0`–`fa7` / `fa0` |
| callee-saved | low 64 bits of `v8`–`v15` | `fs0`–`fs11` |
| load / store | `ldr d0, [x0]`, `str d0, [x0]` | `fld fa0, 0(a0)`, `fsd` |
| arithmetic | `fadd d0, d1, d2`, `fsub`, `fmul`, `fdiv`, `fsqrt`, `fmadd d0, d1, d2, d3` | `fadd.d`, `fsub.d`, `fmul.d`, `fdiv.d`, `fsqrt.d`, `fmadd.d` |
| compare | `fcmp d0, d1` + `b.mi`/`b.gt`/`b.vs` (unordered) | `feq.d`, `flt.d`, `fle.d` → 0/1 in an integer register (false for NaN) |
| convert | `fcvtzs x0, d0` (truncate), `scvtf d0, x0` | `fcvt.l.d a0, fa0, rtz`, `fcvt.d.l` |
| move bits | `fmov x0, d0`, `fmov d0, x0` | `fmv.x.d`, `fmv.d.x` |
| constants | `fmov d0, 2.5` (a small set of immediates) or a load | load from memory, or `fmv.d.x` from integer bits |

ARM64's `fmov` immediate covers simple values (±(1 + n/16) × 2^k for small k: 0.5, 1.0, 2.5, 10.0 …); others come from a literal pool. RISC-V compares produce an integer 0/1, so NaN handling is explicit and simple: every comparison with NaN is false.

:::exercise ARM64: dot product of 3-vectors
Write `double dot3(const double *a, const double *b)` in ARM64 returning a[0]·b[0] + a[1]·b[1] + a[2]·b[2], using `fmul` for the first product and `fmadd` (fused multiply-add) for the others.
```arm64 starter
    .text
    .globl dot3
dot3:
    ldr d0, [x0]
    ldr d1, [x1]
    fmul d0, d0, d1
    ldr d2, [x0, 8]
    ldr d3, [x1, 8]
    fmul d0, d2, d3
    ret
```
```arm64 solution
    .text
    .globl dot3
dot3:
    ldr d0, [x0]
    ldr d1, [x1]
    fmul d0, d0, d1          // a0 * b0
    ldr d2, [x0, 8]
    ldr d3, [x1, 8]
    fmadd d0, d2, d3, d0     // + a1 * b1, with one rounding
    ldr d2, [x0, 16]
    ldr d3, [x1, 16]
    fmadd d0, d2, d3, d0     // + a2 * b2
    ret                      // result in d0
```
```c tests
double dot3(const double *a, const double *b);
int main(void) {
    double a[3] = {1, 2, 3}, b[3] = {4, -5, 6};
    CHECK_DBL(dot3(a, b), 12, 0);
    double c[3] = {0.5, 0.25, 0.125}, d[3] = {2, 4, 8};
    CHECK_DBL(dot3(c, d), 3, 0);
    return CM_DONE();
}
```
- **L4–L6** Load the first elements (`d` registers are the 64-bit views of the vector registers) and multiply.
- **L7–L9** `fmadd d0, d2, d3, d0` computes `d0 + d2 × d3` with a single rounding. The starter overwrote the running sum with the second product instead of adding it, and never used the third elements.
- **L10–L12** The third term. The result is returned in `d0`, the first floating-point argument/return register.
:::

:::exercise RISC-V: average of two doubles
Write `rv_avg(a, b)` in RISC-V returning (a + b) / 2 for doubles in `fa0` and `fa1`, result in `fa0`. Multiply by 0.5 (exact) instead of dividing. The tests check the result's bits with `fmv.x.d`.
```riscv starter
    .globl rv_avg
    .text
rv_avg:
    fadd.d fa0, fa0, fa1
    ret
```
```riscv solution
    .globl rv_avg
    .text
rv_avg:
    fadd.d fa0, fa0, fa1   # a + b
    la t0, half
    fld ft0, 0(t0)         # 0.5 from memory
    fmul.d fa0, fa0, ft0   # (a + b) * 0.5
    ret
    .section .rodata
    .balign 8
half: .double 0.5
```
```riscv tests
    .globl tests
    .text
tests:
    addi sp, sp, -16
    sd ra, 8(sp)
    li t0, 0x3FF0000000000000      # 1.0
    fmv.d.x fa0, t0
    li t0, 0x4000000000000000      # 2.0
    fmv.d.x fa1, t0
    call rv_avg
    fmv.x.d t1, fa0
    CHECK_EQ t1, 0x3FF8000000000000, "avg(1.0, 2.0) == 1.5"
    li t0, 0xC024000000000000      # -10.0
    fmv.d.x fa0, t0
    li t0, 0x4024000000000000      # 10.0
    fmv.d.x fa1, t0
    call rv_avg
    fmv.x.d t1, fa0
    CHECK_EQ t1, 0, "avg(-10.0, 10.0) == +0.0"
    ld ra, 8(sp)
    addi sp, sp, 16
    ret
```
- **L4** Add the arguments (`fa0`, `fa1`, the floating-point argument registers).
- **L5–L7** Load the constant 0.5 from `.rodata` and multiply. Multiplying by a power of two is exact, and faster than dividing by 2. The starter returned the sum without halving it.
- **L10** The constant: `.double` emits the 8 IEEE bytes.
- The tests build doubles from their bit patterns (`0x3FF0000000000000` is 1.0) with `fmv.d.x` and compare the result's bits as integers: there's no floating-point `CHECK` in the RISC-V harness.
:::

:::quiz single
On RISC-V, what does `flt.d a0, fa0, fa1` return when `fa0` is NaN?
- [ ] An exception is raised
- [x] 0 (every ordered comparison with NaN is false), and the invalid flag is set
- [ ] 1
- [ ] −1
> RISC-V comparisons write 0 or 1 to an integer register; `flt` and `fle` are "signaling" comparisons that set the invalid-operation flag for NaN, `feq` is quiet. There's no unordered result to test separately: the program checks for NaN explicitly when it matters (`feq.d t0, fa0, fa0` is 0 only for NaN).
:::

## 14.8 "Equal enough": measuring the distance in ulps

`0.1 + 0.2 == 0.3` is false, because the two sides differ in the last bit. The usual advice is to test `fabs(a - b) < 1e-9`. But is 1e-9 small? For numbers around 1 it is. For distances in metres between stars it is absurdly strict, and for the masses of atoms in kilograms *everything* is equal.

A better question: **how many representable numbers lie between them?** The gap from one floating-point number to the next is called an **ulp** (*unit in the last place*), and it grows with the size of the number.

There is a beautiful trick for counting ulps. IEEE 754 was designed so that positive doubles, read as *integers*, are in the same order as the numbers themselves. The next double is the next integer! So for two positive doubles, the distance is just the difference of their bit patterns:

```asm norun
    movq rax, xmm0          # the same 64 bits, now in an integer register
    movq rcx, xmm1
    sub rax, rcx            # how many doubles lie between them
```

Negative numbers need one correction, since they use sign and magnitude: a larger pattern means a *smaller* number. If the sign bit is set, replace the pattern `x` by `0x8000000000000000 − x`. Then −0.0 and +0.0 both become 0, and everything is in one long line.

:::exercise Distance in ulps
Write `long ulps(double a, double b)` in x86-64: how many steps from one representable double to the next it takes to get from `b` to `a`, as a positive number. Assume that neither is NaN and the distance fits in a signed 64-bit integer.
:::hint
Do the correction for each number separately. To take the absolute value of the difference, `neg` it if it is negative.
:::
```asm starter
    .intel_syntax noprefix
    .text
    .globl ulps
ulps:
    movq rax, xmm0
    movq rcx, xmm1
    sub rax, rcx
    jns 1f
    neg rax
1:  ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl ulps
ulps:
    movabs rdx, 0x8000000000000000
    movq rax, xmm0                  # the bits of a
    test rax, rax
    jns 1f
    neg rax                         # negative: 0x8000... - x
    add rax, rdx
1:  movq rcx, xmm1                  # the bits of b
    test rcx, rcx
    jns 2f
    neg rcx
    add rcx, rdx
2:  sub rax, rcx                    # the signed distance
    jns 3f
    neg rax
3:  ret
```
```c tests
long ulps(double a, double b);
int main(void) {
    volatile double x = 0.1, y = 0.2;
    CHECK_INT(ulps(x + y, 0.3), 1);
    CHECK_INT(ulps(1.0, 1.0), 0);
    CHECK_INT(ulps(0.0, -0.0), 0);
    CHECK_INT(ulps(1.0, nextafter(1.0, 2.0)), 1);
    CHECK_INT(ulps(-4.0, nextafter(-4.0, 0.0)), 1);
    CHECK_INT(ulps(5e-324, -5e-324), 2);
    return CM_DONE();
}
```
- **L6** `movq` copies bits and converts nothing. (`cvttsd2si` would turn 0.3 into 0.)
- **L8–L10** For negative numbers, `−x + 0x8000…` turns "sign and magnitude" into ordinary order.
- **L16** Now the subtraction counts the doubles in between. The starter gets positive numbers right, and breaks as soon as a sign bit appears.
- 0.1 + 0.2 and 0.3 are 1 ulp apart: as close as two *different* doubles can be. A sensible test is "at most 4 ulps", or a relative tolerance.
:::

## 14.9 Between integers and floating point

A `double` has 53 significant bits, so it represents **every** integer up to 2⁵³ = 9 007 199 254 740 992 exactly. Beyond that it can only hold the even ones, then every fourth, and so on. A 64-bit counter or ID that passes through a `double` (as in JavaScript or in many spreadsheets) can therefore change silently.

The way back has its own traps:

| Case | `cvttsd2si rax, xmm0` gives |
|---|---|
| 2.9 | 2 (it cuts off the fraction) |
| −2.9 | −2 |
| 1e300, infinity or NaN | `0x8000000000000000`, the "integer indefinite" value |

There is no crash and no flag that you would notice, only a strange number, −9223372036854775808. If you ever see it in a log file, think "bad conversion from floating point". ARM64 and RISC-V behave differently: they **saturate**, so 1e300 becomes the largest integer. (NaN becomes 0 on ARM64 and the largest integer on RISC-V.) C calls the out-of-range case undefined, and this disagreement is the reason.

:::quiz multi
Which of these survive a trip from `long` to `double` and back unchanged?
- [x] 9 007 199 254 740 992 (2⁵³)
- [ ] 9 007 199 254 740 993 (2⁵³ + 1)
- [x] 2⁶² 
- [x] −1
> 2⁵³ + 1 needs 54 significant bits, so it is rounded to an even neighbour. 2⁶² is large but has only one significant bit. What counts is the distance between the highest and the lowest 1, not the size.
:::

## This module on one page

- A `double` is a sign, an 11-bit exponent and 52 stored fraction bits: about 16 decimal digits.
- Use `movsd`, `addsd`, `mulsd`, `divsd`, `sqrtsd` with `xmm` registers. All `xmm` registers are caller-saved on Linux.
- `ucomisd` sets the flags like an **unsigned** comparison: use `ja` and `jb`. PF = 1 means NaN.
- Each operation rounds once, and FMA rounds once for two operations.
- Subtracting nearly equal numbers uncovers earlier rounding errors.
- Compare with a tolerance, in ulps or relative to the size.

**Common mistakes**

| Mistake | Remedy |
|---|---|
| `jl` after `ucomisd` | `jb`: floating-point comparisons use the unsigned conditions |
| `mov xmm0, 1.5` | there are no floating-point immediates: load from memory |
| `printf` prints 0.000000 | `al` must be 1 for one vector argument |
| Mixing `float` and `double` | convert with `cvtss2sd` or `cvtsd2ss` |

## Challenge questions

1. **Why are float comparisons unsigned?** Explain why `ucomisd` sets the flags so that `ja`/`jb` (unsigned conditions) give the right answers, and why a bit-level trick lets you compare non-negative doubles as integers.

:::answer Answer
`ucomisd` was designed to report its result through ZF and CF only (with PF for unordered), exactly the pattern of an unsigned integer `cmp`, so the existing unsigned conditional jumps could be reused; SF and OF are simply cleared. That's a design choice, not a deep property.

The deep property: for **non-negative** doubles, the bit pattern read as a 64-bit integer increases monotonically with the value, because the exponent is in the high bits (biased so that larger exponents are larger unsigned numbers) and the fraction below it. So comparing two non-negative doubles as unsigned integers gives the same order as comparing them as reals. Negative doubles are sign-magnitude, so their integer patterns go the wrong way; radix sorts of floats flip all the bits of negatives and just the sign bit of positives to make the whole range monotonic. This is also why `nextafter` can be implemented by adding 1 to the bit pattern.
:::

2. **The 0.1 problem in money.** A shop adds prices like 19.99 using doubles and finds totals like 59.970000000000006. Explain, and say what an assembly programmer (or anyone) should use instead.

:::answer Answer
19.99 has no exact binary representation (like 1/3 in decimal), so each price is stored with a tiny error, and each addition rounds again. The errors are around 10⁻¹⁵ relative, invisible to customers until a total is printed with too many digits, compared with `==`, or summed over millions of transactions.

Money should be stored as **integers of the smallest unit** (cents, or tenths of a cent): integer addition is exact, and `div`/`mul` with explicit rounding rules handle percentages. Alternatives are decimal floating point (IEEE 754 also defines decimal formats; some IBM processors implement them in hardware) or arbitrary-precision decimal libraries. Binary floating point is the right tool for measurements and simulations, where values are approximate anyway, not for exact decimal bookkeeping.
:::

3. **Comparing with a tolerance.** Write x86-64 code for `int approx_equal(double a, double b, double tol)` that returns 1 if |a − b| ≤ tol, using `andpd` with a mask for the absolute value. What does it return when a or b is NaN?

:::answer Answer
```asm norun
    .section .rodata
    .balign 16
absmask: .quad 0x7FFFFFFFFFFFFFFF, 0x7FFFFFFFFFFFFFFF
    .text
approx_equal:
    subsd xmm0, xmm1                         # a - b
    andpd xmm0, xmmword ptr [rip + absmask]  # clear the sign bit: |a - b|
    xor eax, eax
    ucomisd xmm2, xmm0                       # tol vs |a - b|
    setae al                                 # tol >= |a - b|: CF = 0
    ret
```

`andpd` takes a 16-byte memory operand that must be 16-byte aligned (it's a packed instruction), hence the two-quadword mask with `.balign 16`. If a or b is NaN, `a − b` is NaN and its absolute value is still NaN; `ucomisd` reports unordered with CF = 1, so `setae` gives 0: "not equal". That's the right answer for a tolerance test, and it falls out naturally because `ae` is false on unordered results. A relative tolerance (`|a − b| ≤ tol × max(|a|, |b|)`) is usually more appropriate for values far from 1.
:::

## Plan your project: π by integration and √ by Newton

Write an x86-64 program that computes:

1. **π** with the midpoint rule: π = ∫₀¹ 4/(1 + x²) dx ≈ h · Σ 4/(1 + xᵢ²), with xᵢ = (i + 0.5)·h, h = 1/N, for N = 10, 1 000 and 1 000 000; print each estimate and its error relative to the exact value.
2. **√2** with Newton's method: start from x = 1 and iterate x ← (x + 2/x)/2, printing each iterate until it stops changing; compare with `sqrtsd`.

**Design decisions**

- *Converting the loop index.* `cvtsi2sd xmm, rcx` converts the integer `i` to a double each iteration (or keep x in a register and add h each time, which accumulates rounding error: compare both).
- *Constants* (0.5, 1.0, 2.0, 4.0, and π itself for the error) in `.rodata`.
- *Printing* doubles with `printf`: arguments in `xmm0`, `xmm1`, … and `al` = the number of XMM registers used; the stack aligned at every call; no XMM value survives the call, so loop state lives in memory or integer registers between `printf`s.
- *Stopping Newton*: when an iterate equals the previous one exactly (`ucomisd` + `je`, which works because no NaN can appear), or after a fixed number of iterations as a safeguard.

**Milestones**: (1) print one double with `printf`; (2) the integration for one N; (3) the loop over three values of N; (4) Newton's iteration; (5) interpret how the error decreases with N and per Newton step.

**Extensions**: Simpson's rule (error ~ h⁴ instead of h²); single precision (`ss` instructions) and compare the errors; the SIMD version with two doubles per instruction (Module 15).

:::answer Full solution with line-by-line explanation
```asm
    .intel_syntax noprefix
    .section .rodata
    .balign 8
d_half: .double 0.5
d_one:  .double 1.0
d_two:  .double 2.0
d_four: .double 4.0
d_pi:   .double 3.141592653589793
fmt_pi:   .asciz "N = %8ld   pi ~ %.15f   error % .3e\n"
fmt_newt: .asciz "Newton step %ld: %.17f\n"
fmt_sqrt: .asciz "sqrtsd:        %.17f\n"
Ns: .quad 10, 1000, 1000000

    .text
# double integrate(long n): midpoint rule for 4/(1+x^2) on [0, 1]
integrate:
    cvtsi2sd xmm2, rdi                 # n as a double
    movsd xmm3, qword ptr [rip + d_one]
    divsd xmm3, xmm2                   # h = 1/n
    xorpd xmm0, xmm0                   # sum = 0
    xor ecx, ecx                       # i = 0
1:  cvtsi2sd xmm1, rcx                 # (double) i
    addsd xmm1, qword ptr [rip + d_half]
    mulsd xmm1, xmm3                   # x = (i + 0.5) * h
    mulsd xmm1, xmm1                   # x^2
    addsd xmm1, qword ptr [rip + d_one]    # 1 + x^2
    movsd xmm4, qword ptr [rip + d_four]
    divsd xmm4, xmm1                   # 4 / (1 + x^2)
    addsd xmm0, xmm4                   # sum += f(x)
    inc rcx
    cmp rcx, rdi
    jl 1b
    mulsd xmm0, xmm3                   # pi ~ h * sum
    ret

    .globl main
main:
    push rbx
    push r12
    sub rsp, 24                        # 8 for alignment + 16 of scratch for a double
    xor ebx, ebx                       # index into Ns
2:  lea rax, [rip + Ns]
    mov r12, qword ptr [rax + rbx*8]   # N
    mov rdi, r12
    call integrate                     # xmm0 = estimate
    movapd xmm1, xmm0
    subsd xmm1, qword ptr [rip + d_pi] # error = estimate - pi
    lea rdi, [rip + fmt_pi]
    mov rsi, r12
    mov eax, 2                         # two XMM arguments
    call printf@PLT
    inc rbx
    cmp rbx, 3
    jb 2b
    movsd xmm0, qword ptr [rip + d_one]    # Newton: x = 1
    xor ebx, ebx                       # step counter
3:  movsd qword ptr [rsp], xmm0        # keep x across printf (no XMM register survives)
    lea rdi, [rip + fmt_newt]
    mov rsi, rbx
    mov eax, 1
    call printf@PLT
    movsd xmm0, qword ptr [rsp]        # x
    movsd xmm1, qword ptr [rip + d_two]
    divsd xmm1, xmm0                   # 2/x
    addsd xmm1, xmm0                   # x + 2/x
    mulsd xmm1, qword ptr [rip + d_half]   # new x = (x + 2/x) / 2
    inc rbx
    ucomisd xmm1, xmm0
    movapd xmm0, xmm1
    je 4f                              # no change: converged
    cmp rbx, 10
    jb 3b                              # safeguard: at most 10 steps
4:  movsd xmm0, qword ptr [rip + d_two]
    sqrtsd xmm0, xmm0
    lea rdi, [rip + fmt_sqrt]
    mov eax, 1
    call printf@PLT
    xor eax, eax
    add rsp, 24
    pop r12
    pop rbx
    ret
```

- **L3–L8** The constants, as 8-byte doubles aligned to 8. π itself is there only to measure the error.
- **L9–L12** The format strings, and the three values of N.
- **L17–L21** `integrate` converts `n` to a double, computes h = 1/n, and zeroes the sum. Everything stays in XMM registers: the function calls nothing.
- **L22–L24** xᵢ = (i + 0.5)·h, recomputed from the integer `i` each time (`cvtsi2sd`), which avoids accumulating rounding errors in x.
- **L25–L29** f(x) = 4/(1 + x²), added to the sum. Constants are memory operands of `addsd`; the 4.0 has to be loaded into a register first because it's the *dividend*.
- **L30–L33** Loop, then multiply by h once at the end.
- **L37–L40** `main` saves two callee-saved registers and reserves 24 bytes: 8 + 16 + 24 = 48 ≡ 0 (mod 16), aligned, with 16 bytes of scratch at `[rsp]`.
- **L41–L54** For each N: call `integrate`, compute the error, and print N (`rsi`), the estimate (`xmm0`) and the error (`xmm1`); `al` = 2 XMM arguments.
- **L55–L62** Newton's loop: x is stored in the scratch slot before `printf`, because the call may destroy every XMM register.
- **L63–L66** x ← (x + 2/x) · 0.5.
- **L67–L72** Stop when the new iterate equals the old one exactly (`ucomisd` + `je`; no NaN can appear here), or after 10 steps. `movapd` between the compare and the jump doesn't affect the flags.
- **L73–L82** Print the hardware square root for comparison, and return.

Output:

```text
N =       10   pi ~ 3.142425985001099   error  8.333e-04
N =     1000   pi ~ 3.141592736923123   error  8.333e-08
N =  1000000   pi ~ 3.141592653589764   error -2.887e-14
Newton step 0: 1.00000000000000000
Newton step 1: 1.50000000000000000
Newton step 2: 1.41666666666666652
Newton step 3: 1.41421568627450966
Newton step 4: 1.41421356237468987
Newton step 5: 1.41421356237309492
sqrtsd:        1.41421356237309515
```

The midpoint rule's error falls as h²: 100 times more points give 10 000 times less error (8.3 × 10⁻⁴ → 8.3 × 10⁻⁸), until at N = 10⁶ the rounding errors of a million additions dominate and the error stops following the formula. Newton's method roughly doubles the number of correct digits at each step (1, 3, 6, 12, 16 digits); step 6 produced the same value as step 5, so the loop stopped without printing it. Its fixed point, 1.41421356237309492, differs from `sqrtsd`'s correctly rounded 1.41421356237309515 in the last bit: the iteration settles on a value whose own rounding errors balance, one unit in the last place away. Hardware `sqrtsd` is required by IEEE 754 to be exactly rounded, which is why libraries use it rather than iterating.
:::

## Five books, one chapter

:::merge
all: Nearly every operation rounds. Compare with a tolerance, beware of subtracting almost equal numbers, and know where NaN goes.
csapp | derives the format from fractions in base 2, and reads compiled floating-point code.
hyde | covers the old x87 unit as well as SSE, and translates whole formulas.
kusswurm | works through scalar AVX code: conversions, comparisons, means.
armsmith | does the same on ARM64, rounding errors included.
cod | shows the algorithm *inside* the adder and the multiplier (Module 34).
differ: Kusswurm writes three-operand AVX forms (`vaddsd xmm0, xmm1, xmm2`), and this module starts with two-operand SSE (`addsd xmm0, xmm1`). They calculate the same. Don't mix both styles with 256-bit code unless you use `vzeroupper`.
:::

**Further reading on this topic**

:::books
goldberg | The first half | Why rounding happens, and what you can still rely on
higham | Chapters 1, 2 and 4 | Error analysis and summation, for people who compute for a living
hackers | Chapter 17 | Floating-point numbers seen as bit patterns
:::
