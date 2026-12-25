---
title: "Reading Compiler Output"
part: Part III · Tools and Techniques
focus: ★★★ Core
time: 10 h
summary: How to read what gcc and clang produce, the skill you'll use most often after this course. Producing assembly listings (-S, -masm=intel, objdump, Compiler Explorer) and filtering the noise; what changes between -O0, -O2 and -O3; the idioms optimisers use - xor zeroing, lea arithmetic, multiplication by magic constants instead of division, signed division by powers of two, branch-free abs, min, max and sign with cmov and setcc, switch as jump table, rotated loops with the test at the bottom, strength reduction, unrolling and vectorisation, inlining and tail calls, frame-pointer omission; why undefined behaviour and aliasing change the code; mapping assembly back to source with -g and objdump -S. Project - a line-by-line annotation of real gcc -O2 output for a digit-sum loop and a switch.
tag: Read what the compiler wrote. It is the skill you will use most after this course.
first: 1,2,3,5,8
---

You will read far more assembly than you write. Every time you ask "why is this slow?", "did the compiler vectorise this loop?", "what does this crash address correspond to?" or "is this constant-time?", the answer is in the compiler's output. This module teaches you to read it fluently. Every listing here is real output of gcc 13.3 with `-O2 -masm=intel -fno-asynchronous-unwind-tables -fcf-protection=none` (the last two options remove CFI directives and `endbr64` instructions, which are important but clutter listings).

:::start
plain: Reading compiler output is like reading a letter from someone who hates wasting paper. Nothing is written the way you would write it, but the same abbreviations come back all the time. Learn twenty of them and the letter becomes easy.
can: produce a clean listing of any C function
can: recognise the standard tricks for division, `if` and `switch`
can: rebuild the C code of a small function from its assembly
words: idiom, basic block, inline assembly, jump table, tail call, unrolling, vectorisation, undefined behaviour, aliasing, frame pointer
:::

## 18.1 Getting listings and removing the noise

| Command | Gives |
|---|---|
| `gcc -O2 -S -masm=intel f.c -o -` | assembly as the compiler emits it, to the terminal |
| `gcc -O2 -c f.c && objdump -d -M intel --no-show-raw-insn f.o` | the disassembled object file (after the assembler) |
| `gcc -O2 -g -c f.c && objdump -d -S -M intel f.o` | disassembly interleaved with the C source lines |
| `gcc -O2 -fverbose-asm -S` | comments naming the C variables held in registers |
| `gcc -O2 -fopt-info-vec-optimized` | which loops were vectorised, and why others weren't (`-fopt-info-vec-missed`) |
| Compiler Explorer (godbolt.org) | the same, with colour mapping between source and assembly lines, for hundreds of compilers |

In the course's playground, the **Compiler output** button on C code shows exactly this. When reading, skip:

- directives other than labels and data: `.file`, `.ident`, `.p2align` (alignment padding for loop entries), `.type`, `.size`, `.cfi_*`;
- `endbr64` at function entries (Intel CET, Module 24);
- labels like `.LFB0`/`.LFE0` (function begin/end markers for debug info).

What remains: function labels, local labels `.L2` (jump targets), data labels `.LC0` (constants), and instructions.

## 18.2 -O0, -O2, -O3

The same function at three optimisation levels:

```c norun
long sum(const long *a, long n) {
    long s = 0;
    for (long i = 0; i < n; i++) s += a[i];
    return s;
}
```

- **-O0** keeps every variable in memory on the stack (`s` and `i` live at `[rbp-8]` and `[rbp-16]`): each statement loads its operands and stores its result. It's easy to map back to the source and useless for performance analysis. Never draw conclusions about speed from `-O0` code.
- **-O2** keeps `s`, `i` and the pointer in registers, rotates the loop so the test is at the bottom, and removes redundant work. This is the level most software ships with.
- **-O3** adds aggressive inlining, unrolling and **auto-vectorisation**: the loop above becomes a `paddq` loop over XMM registers with a scalar tail. (gcc 12 and later also vectorise some loops at `-O2`, with a cheaper cost model.)

Press **Compiler output** on this block, then edit the `// gcc-flags` line between `-O0`, `-O2` and `-O3` to compare:

```c
// gcc-flags: -O2
#include <stdio.h>
long sum(const long *a, long n) {
    long s = 0;
    for (long i = 0; i < n; i++) s += a[i];
    return s;
}
int main(void) {
    long a[100];
    for (int i = 0; i < 100; i++) a[i] = i;
    printf("%ld\n", sum(a, 100));
    return 0;
}
```

:::quiz single
In `-O0` code, why does every statement begin with loads from `[rbp - …]` and end with a store?
- [ ] the processor requires variables in memory
- [x] without optimisation, gcc keeps each variable in its stack slot so a debugger can inspect and modify it at any statement
- [ ] the frame pointer makes register allocation impossible
- [ ] `-O0` uses the x87 stack for integers
> Unoptimised code gives every variable a home in memory and treats each statement independently. It's predictable and debuggable; optimisation moves values into registers and across statements.
:::

## 18.3 Arithmetic idioms

| You see | It means |
|---|---|
| `xor eax, eax` | `eax = 0` (shorter than `mov eax, 0`; also clears the upper 32 bits and breaks dependencies) |
| `lea eax, [rdi + rdi*4]` | `eax = edi * 5` (lea computes addresses but is used as a 3-operand add/multiply) |
| `lea eax, [rdi + rsi - 1]` | `a + b - 1` without changing flags |
| `add eax, eax`, `shl` | multiplication by 2, by a power of 2 |
| `imul eax, edi, 37` | multiplication by other constants (or a `lea` sequence when shorter) |
| `movabs rax, <big constant>` + `mul` + `shr rdx, k` | **division by a constant** (next section) |
| `test edi, edi` / `cmovs` / `sar` | signed division by a power of two, abs, sign |
| `movzx`, `movsx`, `cdqe` (`cltq`) | C's integer promotions and conversions |
| `mov eax, edi` with no operation | zero-extends a 32-bit unsigned to 64 bits (writing a 32-bit register clears the top) |

:::quiz single
Which instruction computes `eax = edi * 9` in one instruction without `imul`?
- [ ] `lea eax, [rdi*9]`
- [x] `lea eax, [rdi + rdi*8]`
- [ ] `shl eax, 3` followed by nothing
- [ ] `add eax, edi*8`
> Scale factors are limited to 1, 2, 4 and 8, so 9x is written as x + 8x. Likewise 3x = x + 2x and 5x = x + 4x.
:::

:::quiz single
gcc emits `mov eax, edi` as the only instruction of `unsigned long widen(unsigned x) { return x; }`. Why is that enough?
- [ ] `ret` clears the upper half of `rax`
- [x] writing a 32-bit register zeroes bits 32–63 of the 64-bit register
- [ ] the caller ignores the upper half
- [ ] it isn't enough: the result is wrong for large x
> Every instruction that writes a 32-bit register zero-extends into the full 64-bit register, so a 32-bit `mov` is the zero extension.
:::

### Division by a constant

Division costs 20–90 cycles; multiplication 3. So `x / 10` for unsigned 64-bit x compiles to a multiplication by a "magic" approximation of 2⁶⁷ / 10 and a shift:

```asm norun
    movabs  rax, -3689348814741910323   # 0xCCCCCCCCCCCCCCCD = ceil(2^67 / 10)
    mul     rdi                         # rdx:rax = x * magic
    shr     rdx, 3                      # rdx = floor(x * magic / 2^67) = x / 10
```

Taking the high 64 bits of the product (`rdx`) divides by 2⁶⁴; the extra shift by 3 makes 2⁶⁷. The constant is chosen (rounded up) so the result is exact for every 64-bit x. Recognise it by the `movabs` of a strange constant followed by `mul` or `imul` and shifts; gdb prints the constant in decimal, so it helps to know a few in hex: `0xCCCCCCCCCCCCCCCD` (÷10, ÷5), `0xAAAAAAAAAAAAAAAB` (÷3, ÷6), `0x8888888888888889` (÷15, ÷30). Remainders follow as `x − q·10`, computed with `lea` and `add` (see the project).

:::exercise Recognise the function
gcc -O2 compiled a function `unsigned long mystery1(unsigned long x)` to:

```asm norun
mystery1:
    movabs rax, 2951479051793528259
    shr rdi, 2
    mul rdi
    mov rax, rdx
    shr rax, 2
    ret
```

Write it in C. (Hint: 2951479051793528259 = 0x28F5C28F5C28F5C3 ≈ 2⁶⁶ / 25. Count every shift.)
```c starter
unsigned long mystery1(unsigned long x) {
    return x / 25;
}
```
```c solution
unsigned long mystery1(unsigned long x) {
    /* shr 2 (÷4), multiply by ~2^66/25 and keep the high half (÷2^64), shr 2 (÷4):
       overall x / 4 / 25 = x / 100 */
    return x / 100;
}
```
```c tests
unsigned long mystery1(unsigned long x);
int main(void) {
    CHECK_UINT(mystery1(0), 0);
    CHECK_UINT(mystery1(99), 0);
    CHECK_UINT(mystery1(100), 1);
    CHECK_UINT(mystery1(123456789), 1234567);
    CHECK_UINT(mystery1(0xFFFFFFFFFFFFFFFFUL), 184467440737095516UL);
    return CM_DONE();
}
```
- **L2–L3** The listing divides by 4 first (`shr rdi, 2`), multiplies by about 2⁶⁶ / 25 and keeps the high half, then shifts by 2 more. That is x / 4 × (2⁶⁶ / 25) / 2⁶⁴ / 4 = x / 100. The pre-shift makes a smaller magic constant exact (100 = 4 × 25 and 25 is odd). The starter's `x / 25` missed the factor 4.
- Press **Compiler output** on your solution to confirm gcc produces the same instructions.
:::

:::exercise Divide by 10 without div
Write `unsigned long div10(unsigned long x)` in x86-64 without `div`: multiply by the magic constant 0xCCCCCCCCCCCCCCCD, keep the high half of the 128-bit product and shift it right by 3.
```asm starter
    .intel_syntax noprefix
    .text
    .globl div10
div10:
    movabs rax, 0xCCCCCCCCCCCCCCCD
    mul rdi
    mov rax, rdx
    shr rax, 2
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl div10
div10:
    movabs rax, 0xCCCCCCCCCCCCCCCD    # ceil(2^67 / 10)
    mul rdi                           # rdx:rax = x * magic (unsigned 128-bit product)
    mov rax, rdx                      # high half: x * magic / 2^64
    shr rax, 3                        # / 8 more: x * magic / 2^67 = floor(x / 10)
    ret
```
```c tests
unsigned long div10(unsigned long x);
int main(void) {
    CHECK_UINT(div10(0), 0);
    CHECK_UINT(div10(9), 0);
    CHECK_UINT(div10(10), 1);
    CHECK_UINT(div10(1234567890), 123456789);
    CHECK_UINT(div10(0xFFFFFFFFFFFFFFFFUL), 1844674407370955161UL);
    return CM_DONE();
}
```
- **L5** The magic constant is ⌈2⁶⁷ / 10⌉: 2⁶⁷ / 10 = 14757395258967641292.8, rounded up to 14757395258967641293 = 0xCCCCCCCCCCCCCCCD.
- **L6** `mul` (unsigned) puts the full 128-bit product in `rdx:rax`.
- **L7–L8** Taking `rdx` divides by 2⁶⁴; the shift by 3 completes the division by 2⁶⁷. The starter shifted by 2, which computes x / 5 (the same magic constant serves ÷5 with shift 2: try it).
- The rounding error of the magic constant is smaller than 1/10 of a unit for every 64-bit x, which is why the floor is exact. The proof (Granlund and Montgomery, 1994) is the basis of every compiler's division-by-constant code; `libdivide` applies the same method to divisors known only at run time.
:::

### Signed division by a power of two

`x / 4` for **signed** x must round toward zero, while `sar` rounds toward −∞ (−1 >> 2 = −1, but −1 / 4 = 0). Compilers add 3 (the divisor minus one) to negative values first:

```asm norun
sdiv4:
    test    rdi, rdi
    lea     rax, [rdi + 3]       # x + 3
    cmovns  rax, rdi             # not negative: use x unchanged
    sar     rax, 2
    ret
```

That's why `x / 4` on a signed integer is longer than `x >> 2`, and why `unsigned` loop counters and array indices sometimes produce shorter code.

:::exercise Signed division by 8
Write `long sdiv8(long x)` in x86-64 without `idiv`, returning x / 8 with C semantics (rounding toward zero).
```asm starter
    .intel_syntax noprefix
    .text
    .globl sdiv8
sdiv8:
    mov rax, rdi
    sar rax, 3
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl sdiv8
sdiv8:
    test rdi, rdi             # SF = sign of x
    lea rax, [rdi + 7]        # x + (8 - 1), for negative x
    cmovns rax, rdi           # x >= 0: no adjustment
    sar rax, 3                # arithmetic shift: now rounds toward zero
    ret
```
```c tests
long sdiv8(long x);
int main(void) {
    CHECK_INT(sdiv8(17), 2);
    CHECK_INT(sdiv8(16), 2);
    CHECK_INT(sdiv8(-1), 0);
    CHECK_INT(sdiv8(-8), -1);
    CHECK_INT(sdiv8(-17), -2);
    CHECK_INT(sdiv8(-9223372036854775807L - 1), -1152921504606846976L);
    return CM_DONE();
}
```
- **L5** `test` sets the sign flag from x; `lea` doesn't change flags, so the `cmov` on L7 still sees it.
- **L6** For negative x, adding 7 before the arithmetic shift turns floor division into truncation: −1 + 7 = 6 >> 3 = 0; −17 + 7 = −10 >> 3 = −2.
- **L7** For non-negative x the bias would be wrong (16 + 7 = 23 >> 3 = 2 is still right, but 1 + 7 = 8 >> 3 = 1 isn't), so `cmovns` keeps x.
- The starter's plain `sar` gave −1 for −1 / 8 and −3 for −17 / 8.
:::

:::quiz single
In `sdiv4` above, why is `lea rax, [rdi + 3]` placed between `test` and `cmovns`?
- [x] `lea` doesn't modify flags, so the flags from `test` survive until `cmovns`
- [ ] `lea` sets the sign flag for `cmovns`
- [ ] `cmovns` requires its source operand to come from `lea`
- [ ] it's arbitrary; any order works
> The scheduler interleaves independent instructions, but only those that don't clobber the flags can go between a flag-setting instruction and its consumer. `add rax, 3` there would destroy the sign of x.
:::

## 18.4 Branch-free selection

Optimisers turn simple conditionals into flag-based instructions:

| C | gcc -O2 |
|---|---|
| `x < 0 ? -x : x` (long) | `mov rax, rdi` / `neg rax` / `cmovs rax, rdi` |
| `(x > 0) - (x < 0)` (int) | `xor eax, eax` / `test edi, edi` / `setg al` / `shr edi, 31` / `sub eax, edi` |
| `a < b ? a : b` | `cmp` / `cmovl` |
| `c == ' '` as an integer | `cmp al, 32` / `sete al` / `movzx eax, al` |

`setcc` writes 0 or 1 into a byte register, hence the `movzx` (or a prior `xor eax, eax`, which is why that zeroing instruction often appears *before* the `test`: it must come before the flags are set, since `xor` changes them). `shr edi, 31` extracts the sign bit: 1 for negative values.

:::exercise Recognise a loop
gcc -O2 compiled `long mystery2(const char *s)` to:

```asm norun
mystery2:
    movzx eax, BYTE PTR [rdi]
    xor edx, edx
    test al, al
    je .L3
.L5:
    cmp al, 32
    sete al
    add rdi, 1
    movzx eax, al
    add rdx, rax
    movzx eax, BYTE PTR [rdi]
    test al, al
    jne .L5
.L3:
    mov rax, rdx
    ret
```

Write it in C.
```c starter
long mystery2(const char *s) {
    long n = 0;
    for (; *s; s++) n++;
    return n;
}
```
```c solution
long mystery2(const char *s) {
    long n = 0;                          /* rdx */
    for (; *s; s++)                      /* test al, al / jne: until the terminator */
        n += (*s == ' ');                /* cmp al, 32 / sete / add: count spaces */
    return n;
}
```
```c tests
long mystery2(const char *s);
int main(void) {
    CHECK_INT(mystery2(""), 0);
    CHECK_INT(mystery2("abc"), 0);
    CHECK_INT(mystery2("a b c"), 2);
    CHECK_INT(mystery2("   "), 3);
    CHECK_INT(mystery2(" x\ty "), 2);
    return CM_DONE();
}
```
- **L2–L3** `n` lives in `rdx` (zeroed by `xor edx, edx` in the listing), `s` in `rdi`. The listing tests `*s` once before the loop (`je .L3`) and again at the bottom: this is a **rotated loop**, the standard shape of `for` and `while` loops at -O2.
- **L4** `cmp al, 32` / `sete al` / `add rdx, rax` adds 1 exactly when the character is a space (ASCII 32). The starter counted every character (it computed `strlen`).
:::

## 18.5 Control flow: loops, switches and calls

**Loops.** A `for (i = 0; i < n; i++)` loop at -O2 typically looks like: a guard (`test rsi, rsi` / `jle .Lend`), the body, the increment, and a compare-and-branch back at the bottom. Expect **strength reduction** (an index `i` multiplied by 8 becomes a pointer advancing by 8), **induction variable elimination** (the loop counts down to zero, or compares the pointer with an end pointer), and at -O3 **unrolling** (the body repeated 2–8 times) and vectorisation (a SIMD main loop, a scalar remainder loop, and often a run-time check that arrays don't overlap).

**Switches.** Dense `case` values become a **jump table**: a bounds check, then an indirect jump through a table of offsets (the project shows one). Sparse values become a binary tree of comparisons; a switch that maps values to constants may become a lookup table of the results with no jump at all.

**Calls.** Small functions are **inlined** (no `call` at all; their code is merged into the caller and optimised with it). A call in tail position becomes **`jmp`** (a tail call: the callee returns directly to our caller). `call __stack_chk_fail` at the end of a function is the stack protector's failure path (Module 24). Calls to `memcpy`/`memset` may appear for loops you wrote by hand, because the compiler recognised the idiom.

**Frames.** At -O2, `rbp` is an ordinary register (`-fomit-frame-pointer`); locals are addressed from `rsp`, and functions that need no stack space don't adjust `rsp` at all. Some distributions now compile with `-fno-omit-frame-pointer` to make profiling cheaper.

:::quiz single
A function ends with `jmp printf@PLT` instead of `call printf@PLT` followed by `ret`. What is this?
- [ ] a bug: printf never returns to the caller
- [x] a tail call: printf will return directly to this function's caller
- [ ] a jump table entry
- [ ] a sign that printf was inlined
> When a call is the last thing a function does and no cleanup is needed, the compiler jumps to the callee with the stack exactly as it was on entry, so the callee's `ret` returns to our caller. This saves a return and stack space (and makes tail-recursive functions iterate).
:::

:::quiz multi
Which features do you expect in gcc -O3 output for a simple loop summing an int array?
- [x] SIMD instructions such as `paddd` on XMM registers
- [x] a scalar loop or sequence for the remaining elements
- [ ] a `call` to a vectorisation library
- [x] a horizontal reduction after the main loop
- [ ] the loop variable kept in memory
> The vectoriser produces a SIMD main loop with several partial sums, a reduction (shuffles and adds), and scalar code for the remainder. No library call is involved.
:::

## 18.6 Why the compiler did that: UB, aliasing and volatile

Some surprises in compiler output come from the C rules rather than from the processor:

- **Signed overflow is undefined behaviour**, so the compiler may assume it never happens: `for (int i = 0; i <= n; i++)` can be treated as running exactly n + 1 times, and `x + 1 > x` becomes `true`. Unsigned arithmetic wraps by definition and gets no such assumptions.
- **Aliasing**: if two pointers might point to the same memory, the compiler must reload after every store through either. `restrict` promises they don't overlap, and lets the compiler keep values in registers and vectorise without run-time overlap checks. Type-based aliasing rules say an `int *` and a `float *` don't alias.
- **`volatile`** forces every access to happen as written, in order (for device registers and signal handlers); it does **not** make accesses atomic or ordered with respect to other threads (Module 21).
- **Dead code**: computations whose results are unused disappear entirely, which is why benchmarks must consume their results (print them, or pass them to an opaque function).

In this function, gcc 13 -O2 re-reads `*n` from memory in every iteration (`cmp DWORD PTR [rsi], eax` inside the loop). Why, and what removes the reload?

```c norun
void fill(int *a, const int *n) { for (int i = 0; i < *n; i++) a[i] = 1; }
```

:::quiz single
Which explanation is right?
- [ ] `const` forbids keeping `*n` in a register
- [x] the store to `a[i]` might modify `*n` (both are `int`, they may alias); declaring `int *restrict a` lets gcc load `*n` once
- [ ] `-O2` never hoists loads out of loops; `-O3` does
- [ ] the reload is needed because `i` is signed
> `const int *n` only means *this function* doesn't write through `n`; another pointer can. With `restrict` on `a`, gcc 13 loads `*n` once before the loop and even unrolls the loop by two.
:::

## 18.7 Reading ARM64 and RISC-V compiler output

The same idioms appear with different instructions. gcc -O2 for `(x > 0) - (x < 0)` on ARM64 and for signed `x / 4` on RISC-V:

```asm norun
// ARM64
sign:
    cmp     w0, 0
    cset    w1, gt              // w1 = (x > 0)
    sub     w0, w1, w0, lsr 31  // minus the sign bit (shift of the operand, free)
    ret

# RISC-V
sdiv4:
    srai    a5, a0, 63          # all ones if negative, else 0
    andi    a5, a5, 3           # bias 3 or 0
    add     a0, a5, a0
    srai    a0, a0, 2
    ret
```

ARM64 folds shifts into arithmetic operands and has `cset`/`csel`/`csinc`/`csneg` for selection; RISC-V has no flags, so it builds masks with `srai` by 63 and `slt`/`sltu` comparisons.

:::exercise ARM64: the sign function
Write `int sign(int x)` in ARM64 returning −1, 0 or 1, branch-free, with `cmp`, `cset` and a subtraction of the sign bit (as in the listing above).
```arm64 starter
    .text
    .globl sign
sign:
    cmp w0, #0
    cset w1, ge
    sub w0, w1, w0, lsr #31
    ret
```
```arm64 solution
    .text
    .globl sign
sign:
    cmp w0, #0
    cset w1, gt                // 1 if x > 0, else 0
    sub w0, w1, w0, lsr #31    // minus 1 if x < 0 (the sign bit)
    ret
```
```c tests
int sign(int x);
int main(void) {
    CHECK_INT(sign(5), 1);
    CHECK_INT(sign(0), 0);
    CHECK_INT(sign(-3), -1);
    CHECK_INT(sign(-2147483647 - 1), -1);
    CHECK_INT(sign(2147483647), 1);
    return CM_DONE();
}
```
- **L5** `cset w1, gt` sets 1 for strictly positive values. The starter used `ge`, so sign(0) was 1.
- **L6** `w0, lsr #31` is the sign bit (1 for negative values); ARM64 applies the shift to the second operand for free. The result is (x > 0) − (x < 0).
:::

:::exercise RISC-V: branch-free absolute value
Write `abs64(x)` in RISC-V without branches: m = x >> 63 (arithmetic: all ones for negative x, else 0), then (x ^ m) − m. This is what compilers emit on cores without a conditional move.
```riscv starter
    .globl abs64
    .text
abs64:
    srai t0, a0, 63
    xor a0, a0, t0
    add a0, a0, t0
    ret
```
```riscv solution
    .globl abs64
    .text
abs64:
    srai t0, a0, 63            # m = -1 if x < 0, else 0
    xor a0, a0, t0             # x ^ m: unchanged, or ~x = -x - 1
    sub a0, a0, t0             # minus m: unchanged, or -x - 1 + 1 = -x
    ret
```
```riscv tests
    .globl tests
    .text
tests:
    addi sp, sp, -16
    sd ra, 8(sp)
    li a0, 42
    call abs64
    CHECK_EQ a0, 42, "abs(42)"
    li a0, -42
    call abs64
    CHECK_EQ a0, 42, "abs(-42)"
    li a0, 0
    call abs64
    CHECK_EQ a0, 0, "abs(0)"
    ld ra, 8(sp)
    addi sp, sp, 16
    ret
```
- **L4** `srai` by 63 copies the sign bit into every bit: a mask of all ones (−1) or zeros.
- **L5–L6** For negative x, `x ^ −1` is `~x` = −x − 1, and subtracting −1 adds 1: −x. For non-negative x both steps do nothing. The starter added the mask instead of subtracting it: −42 became 41 − 1 = 40.
- As in C, abs of the most negative value overflows (and returns itself).
:::

:::quiz single
You compile with `-g` and run `objdump -d -S`. What does `-S` add?
- [ ] the assembly source before assembly
- [x] the C source lines interleaved with the disassembly they produced
- [ ] symbol sizes
- [ ] the stack layout
> With debug information, objdump can print each source line before its instructions. At -O2 the mapping is approximate: lines appear out of order, repeated or interleaved, because the optimiser moves and merges code.
:::

:::quiz multi
Which of these are typical results of optimisation that make -O2 code hard to map back to source lines?
- [x] instructions from different statements interleaved by the scheduler
- [x] a small function's code merged into its caller (inlining)
- [x] a variable that exists in no register at some points because its value is no longer needed
- [ ] the compiler reordering the program's observable output
> Optimisation preserves observable behaviour (output, volatile accesses) but freely moves, merges and deletes computations, which is why debuggers show "<optimized out>" variables and jumpy line numbers at -O2.
:::

## 18.8 A method for reading any function

Don't read from top to bottom. Work in passes, and write on the listing (or in a text editor) as you go:

1. **Mark the arguments.** Write `rdi = p`, `rsi = n` at the top. How the code uses them tells you the types: `[rdi + rcx*4]` with `dword` means `int *`.
2. **Find the skeleton.** Draw an arrow for each jump. A backward jump is a loop, and a forward one is an `if` or an exit.
3. **Name the registers.** What does each hold *in the loop*? "`eax` = sum, `rcx` = i".
4. **Translate line by line** into simple C, one statement per instruction, with ugly names.
5. **Tidy up.** Merge the statements, choose good names, and turn `goto`s into `while` and `if`.
6. **Check it.** Compile your version and compare the listings, or run both on a few inputs.

An example, with the notes already added:

```asm norun
f:                                # rdi = p, rsi = n
    test rsi, rsi                 # if (n <= 0) return 0
    jle .L4
    lea rdx, [rdi + rsi*4]        # end = p + n          -> p is int * (or unsigned *)
    xor eax, eax                  # r = 0
    xor r8d, r8d                  # a zero, kept for later
.L3:                              # do {
    mov ecx, dword ptr [rdi]      #   x = *p
    add rdi, 4                    #   p++
    test ecx, ecx
    cmovs ecx, r8d                #   if (x < 0) x = 0
    add eax, ecx                  #   r += x
    cmp rdi, rdx
    jne .L3                       # } while (p != end)
    ret
.L4:
    xor eax, eax
    ret
```

After step 5 it reads: *add up the positive elements of an int array*. The scale factor gave the type, the `cmovs` the condition, and the pointer comparison the loop.

:::exercise Rebuild the source
Read this function, and write a C version of it. The arguments are in `rdi` and `rsi`.

```asm norun
mystery:
    xor eax, eax
    test rsi, rsi
    je .L1
.L2:
    imul rax, rax, 31
    movzx edx, byte ptr [rdi]
    inc rdi
    add rax, rdx
    dec rsi
    jne .L2
.L1:
    ret
```
:::hint
`movzx … byte ptr` gives the type of the first argument. The register `rax` is multiplied by 31 *before* the new value is added.
:::
```c starter
unsigned long mystery(const unsigned char *p, unsigned long n) {
    unsigned long r = 0;
    while (n--) r = (r + *p++) * 31;
    return r;
}
```
```c solution
unsigned long mystery(const unsigned char *p, unsigned long n) {
    unsigned long h = 0;                 // xor eax, eax
    for (unsigned long i = 0; i < n; i++)
        h = h * 31 + p[i];               // imul by 31, then add the byte
    return h;
}
```
```c tests
int main(void) {
    CHECK_UINT(mystery((const unsigned char *)"", 0), 0);
    CHECK_UINT(mystery((const unsigned char *)"a", 1), 97);
    CHECK_UINT(mystery((const unsigned char *)"ab", 2), 97 * 31 + 98);
    CHECK_UINT(mystery((const unsigned char *)"hash", 4), 3195150);
    CHECK_UINT(mystery((const unsigned char *)"\xff\xff", 2), 255 * 32);
    return CM_DONE();
}
```
- **L1** `movzx` from a byte means `unsigned char`. For a signed `char` the compiler would have used `movsx`. The length counts down to zero.
- **L4** The order matters: multiply, then add. The starter added first, which gives a different function.
- This is the well-known "times 31" string hash. Compilers often turn the multiplication into `(h << 5) - h`, which you may recognise as `sal`/`sub`.
:::

## 18.9 A field guide to common shapes

Birdwatchers learn silhouettes. These are the silhouettes of compiled code:

| You see | It is probably |
|---|---|
| `imul` by a strange large constant, then `shr` | division by a constant (18.3) |
| that, then `imul` by the divisor and `sub` | the remainder, `% n` |
| `lea` with scale 1, 2, 4 or 8, then an `add` or `shl` | multiplication by a small constant |
| `mov`, `sar 31`, `xor`, `sub` | absolute value |
| `cmp` with a constant, `ja`, then a load from a table and `jmp rax` | a `switch` |
| `lea eax, [rdi - 48]`, `cmp al, 9`, `jbe` | "is it a digit?" |
| `pxor xmm0, xmm0` right before `cvtsi2sd` | breaking a false dependency, not arithmetic |
| `mov rax, qword ptr fs:40` | a stack canary: ignore it while you read |
| `endbr64` | a landing pad for indirect jumps: ignore it as well |
| `ud2` after a call | the compiler believes that the call never returns |
| `nop word ptr [rax + rax]` | alignment padding |

:::quiz single
You find `lea eax, [rdi - 97]` / `cmp eax, 25` / `setbe al`. What is being tested?
- [ ] Whether the argument is above 25
- [x] Whether the argument is a lower-case letter
- [ ] Whether the argument is negative
- [ ] Whether two characters are equal
> 97 is `'a'` and there are 26 letters. After subtracting 97, the letters lie between 0 and 25, and everything else is larger as an unsigned number. Two comparisons became one.
:::

## This module on one page

- `gcc -O2 -S -masm=intel` gives a listing. Compiler Explorer gives one in colour.
- Read `-O1` or `-O2`. `-O0` is noise, and `-O3` adds vectorised copies of every loop.
- Constants give functions away: division, hashes, character ranges.
- A backward jump is a loop. `cmov` or `setcc` is an `if`.
- The compiler may assume that undefined behaviour never happens, so "impossible" checks can disappear.
- Arguments first, skeleton second, details last.

**When the output surprises you**

| Surprise | Usual reason |
|---|---|
| The function is missing | it was inlined, or it was `static` and unused |
| The loop is gone | the compiler worked out the result |
| The code is enormous | unrolled and vectorised: try `-O1` or `-fno-tree-vectorize` |
| Two loads of the same variable | possible aliasing, or `volatile` |

## Challenge questions

1. **Find the magic.** Without a compiler, explain why `0xAAAAAAAAAAAAAAAB` followed by `shr rdx, 1` divides an unsigned 64-bit value by 3.

:::answer Answer
0xAAAAAAAAAAAAAAAB = (2⁶⁵ + 1) / 3 (2⁶⁵ = 36893488147419103232, plus 1, divided by 3 is 12297829382473034411 = 0xAAAAAAAAAAAAAAAB, an integer because 2⁶⁵ ≡ 2 mod 3). Then `mul` + taking `rdx` + `shr 1` computes ⌊x · (2⁶⁵ + 1) / 3 / 2⁶⁵⌋ = ⌊x/3 + x/(3·2⁶⁵)⌋. The error term x / (3·2⁶⁵) is less than 1/6 for every x < 2⁶⁴, while the fractional part of x/3 is 0, 1/3 or 2/3: adding less than 1/6 never pushes it to the next integer, so the floor equals ⌊x / 3⌋ exactly.
:::

2. **Explain the switch.** For a dense switch of 6 cases, gcc emitted `cmp edi, 5` / `ja .Ldefault` before using the table. Why `ja` (unsigned) and not `jg`, and what happens to negative case values?

:::answer Answer
`ja` treats `edi` as unsigned: a negative value like −1 is 0xFFFFFFFF, far above 5, so one unsigned comparison rejects both `c < 0` and `c > 5`. A signed `jg` would let negative values through, and they'd index before the table. This "one unsigned compare for a range check" trick works for any range `[lo, hi]`: subtract lo first, then compare with hi − lo using `ja`.
:::

3. **Where did my code go?** A benchmark of `for (i = 0; i < N; i++) x = sqrt(i);` reports 0 ns per iteration at -O2. Look at what the compiler must have generated, and fix the benchmark.

:::answer Answer
Only the last value of `x` is observable, and only if `x` is used afterwards; if not, the whole loop is dead code and is removed (the listing shows no loop at all). Even if `x` is printed, the compiler may compute only `sqrt(N − 1)`. Fix it by making every iteration's result matter: accumulate (`sum += sqrt(i)`) and print the sum, or pass each result to a function the compiler can't see through (`asm volatile("" :: "x"(x))`, a barrier that tells the compiler the value is used). Then check the listing to see that the loop and the `sqrtsd` are really there.
:::

## Plan your project: annotate real compiler output

Take a small C program, compile it with `gcc -O2 -S -masm=intel`, and write a line-by-line annotation of the output that maps every instruction back to the source. Choose a program with several idioms. The one used here:

```c
#include <stdio.h>
#include <stdlib.h>

unsigned digit_sum(unsigned long x) {
    unsigned s = 0;
    do { s += x % 10; x /= 10; } while (x);
    return s;
}

const char *kind(int c) {
    switch (c) {
    case 0: return "zero";
    case 1: return "one";
    case 2: return "two";
    case 3: return "three";
    case 4: return "four";
    case 5: return "five";
    default: return "many";
    }
}

int main(int argc, char **argv) {
    unsigned long x = argc > 1 ? strtoul(argv[1], 0, 10) : 1234567890UL;
    printf("digit_sum(%lu) = %u, %s\n", x, digit_sum(x), kind((int)(x % 7)));
    return 0;
}
```

**Method**

1. Generate the listing: `gcc -O2 -S -masm=intel -fno-asynchronous-unwind-tables -fcf-protection=none ds.c`.
2. Find each function's label; strip alignment and metadata directives in your head.
3. Identify where each variable lives (registers at function entry come from the ABI: `rdi` = first argument, …).
4. Identify the shape of each loop (rotated? unrolled?) and each branch.
5. Decode every constant (magic numbers, table offsets, string labels).
6. Check your understanding by predicting the output for an input and running the program.
7. Then look at `main`: what did the compiler inline?

**Extensions**: compare with clang (`clang -O2 -S -masm=intel`); compile at -O0 and -O3 and describe the differences; do the same for an ARM64 build (`aarch64-linux-gnu-gcc -O2 -S`).

:::answer Full solution with line-by-line explanation
```asm norun
digit_sum:
    movabs r8, -3689348814741910323
    xor ecx, ecx
    .p2align 4,,10
    .p2align 3
.L2:
    mov rax, rdi
    mov rsi, rdi
    mul r8
    shr rdx, 3
    lea rax, [rdx+rdx*4]
    add rax, rax
    sub rsi, rax
    mov rax, rdi
    mov rdi, rdx
    add ecx, esi
    cmp rax, 9
    ja .L2
    mov eax, ecx
    ret
    .size digit_sum, .-digit_sum
    .section .rodata.str1.1,"aMS",@progbits,1
.LC0:
    .string "zero"
.LC1:
    .string "one"
.LC2:
    .string "two"
.LC3:
    .string "three"
.LC4:
    .string "four"
.LC5:
    .string "five"
.LC6:
    .string "many"
    .text
    .p2align 4
    .globl kind
    .type kind, @function
kind:
    cmp edi, 5
    ja .L6
    lea rdx, .L8[rip]
    mov edi, edi
    movsx rax, DWORD PTR [rdx+rdi*4]
    add rax, rdx
    jmp rax
    .section .rodata
    .align 4
    .align 4
.L8:
    .long .L13-.L8
    .long .L14-.L8
    .long .L11-.L8
    .long .L10-.L8
    .long .L9-.L8
    .long .L7-.L8
    .text
    .p2align 4,,10
    .p2align 3
.L14:
    lea rax, .LC1[rip]
    ret
    .p2align 4,,10
    .p2align 3
.L13:
    lea rax, .LC0[rip]
    ret
    .p2align 4,,10
    .p2align 3
.L7:
    lea rax, .LC5[rip]
    ret
    .p2align 4,,10
    .p2align 3
.L11:
    lea rax, .LC2[rip]
    ret
    .p2align 4,,10
    .p2align 3
.L10:
    lea rax, .LC3[rip]
    ret
    .p2align 4,,10
    .p2align 3
.L9:
    lea rax, .LC4[rip]
    ret
.L6:
    lea rax, .LC6[rip]
    ret
    .size kind, .-kind
```

**`digit_sum`**

- **L2** The magic constant for ÷10, `0xCCCCCCCCCCCCCCCD`, printed in decimal as a negative number: gcc prints 64-bit immediates as signed. It's loaded once, outside the loop (loop-invariant code motion), into `r8`.
- **L3** `s` lives in `ecx` (a 32-bit `unsigned`), initialised with `xor`.
- **L4–L5** Alignment padding so the loop starts on a 16-byte boundary (if that costs at most 10 bytes, else 8): ignore when reading.
- **L6** The loop. `x` lives in `rdi`, where the ABI delivered it.
- **L7–L10** q = x / 10: copy x to `rax` for `mul`, keep a copy in `rsi`, multiply by the magic constant, take `rdx` and shift by 3.
- **L11–L13** The remainder x − 10q without a second division: `lea rax, [rdx + rdx*4]` is 5q, `add rax, rax` doubles it to 10q, and `sub rsi, rax` gives x − 10q in `rsi`.
- **L14–L15** Save the old x in `rax` and set x = q (`rdi = rdx`).
- **L16** `s += x % 10` (32-bit addition, because `s` is `unsigned`).
- **L17–L18** The `do … while (x)` test, rewritten: the new x (= old x / 10) is non-zero exactly when the old x was > 9, and the old x is already in a register while the new one has just been produced. The compiler tests `old x > 9` with an unsigned `ja`, which also removes a dependency on the multiplication result.
- **L19–L20** Return `s` in `eax`.

**The strings**

- **L22–L36** The string literals in a mergeable string section (`"aMS"`): the linker may share identical strings between object files. `.string` is `.asciz`.

**`kind`**

- **L42–L43** The range check: `cmp edi, 5` / `ja .L6` sends every value outside 0 … 5, *including negative ones* (as unsigned they are huge), to the default case.
- **L44** `rdx` = address of the jump table `.L8`.
- **L45** `mov edi, edi` zero-extends the 32-bit `c` to 64 bits so it can index (it was proven 0 … 5).
- **L46–L48** Load the 32-bit entry `table[c]`, sign-extend it, add the table's address, and jump. The entries (L53–L58) are **offsets relative to the table** (`.L13 - .L8`), not absolute addresses: the table needs no relocation in a position-independent executable, and each entry takes 4 bytes instead of 8.
- **L49–L58** The table itself, in `.rodata`: entry 0 → `.L13` ("zero"), 1 → `.L14` ("one"), 2 → `.L11`, 3 → `.L10`, 4 → `.L9`, 5 → `.L7`. The order of the case blocks in the code (L62–L89) differs from the source; only the table matters.
- **L62–L89** Each case loads the address of its string (RIP-relative `lea`) and returns: the `return` statements were duplicated into each case instead of jumping to a common exit ("tail duplication").
- **L90–L92** The default case.

In the full listing, `main` contains **no call to `digit_sum`**: the compiler inlined it (the same multiply/`lea`/`add`/`sub` loop appears with different registers). The call to `kind` remains. `x % 7` uses a different magic constant (`2635249153387078803`) with an extra add-and-shift correction, because no 64-bit constant is exact for ÷7 with a plain shift. `printf` became `__printf_chk` because Ubuntu's gcc enables `_FORTIFY_SOURCE` by default.

Output (`gcc -O2 ds.c -o ds && ./ds && ./ds 99999`):

```text
digit_sum(1234567890) = 45, three
digit_sum(99999) = 45, four
```

1 234 567 890 = 7 × 176 366 841 + 3, so `kind(3)` is "three"; 99 999 = 7 × 14 285 + 4.
:::

## Five books, one chapter

:::merge
all: Read the arguments, then the skeleton, then the details. Known patterns save you most of the work.
csapp | is *the* book for this skill: dozens of functions to translate back into C, and a chapter on what optimisers can and can't do.
armsmith | reads gcc's output and uses a decompiler (Ghidra) on ARM64.
differ: CS:APP practises on small, well-behaved functions, and real binaries are optimised and inlined. So this module begins with the first kind and ends with real listings.
:::

**Further reading on this topic**

:::books
yurichev | The first part, on code patterns | Hundreds of tiny C functions beside their machine code
hackers | Chapter 10 | Where the magic division constants come from
agner | Manual 1 | What compilers can and can't optimise
:::
