---
title: "Assembly in Practice: Inline Assembly, Intrinsics, Dispatch and Testing"
part: Part VI · Putting It Together
focus: ★★★ Core
time: 11 h
summary: How assembly is actually used in real projects. Choosing between separate .s/.S files, intrinsics and inline assembly; GCC extended inline asm in depth - templates, output and input operands, constraints (r, m, i, a, b, c, d, +, =, &), named operands, clobbers ("cc", "memory"), volatile, asm goto; the classic inline-asm bugs; run-time CPU dispatch with function pointers and GNU IFUNC; keeping ABIs and toolchains happy across x86-64, ARM64 and RISC-V; testing assembly - reference implementations, known-answer tests, edge cases, differential random testing, mutation testing, sanitizers, running other architectures under QEMU in CI; documentation and maintenance; when not to write assembly. Project - a small checksum library with x86-64 and ARM64 implementations, IFUNC dispatch and a differential test suite that catches a subtle mutant.
tag: Bring assembly into a real project so that colleagues can trust it, test it and maintain it.
first: 1,2,3,5,7,8
---

Most assembly in the world isn't standalone programs but small, critical pieces inside large C, C++ or Rust code bases: a cryptographic primitive, a `memcpy`, a context switch, an atomic, a SIMD kernel. This module is about doing that well: choosing the form, writing inline assembly the compiler can't misunderstand, selecting the right implementation at run time, and above all **testing** it, because assembly bugs don't announce themselves.

:::start
plain: Writing a fast routine is half the job. The other half is making it a good neighbour: easy to build, easy to test, easy to replace, and safe on machines that you've never seen. This module is about that other half.
can: choose between intrinsics, inline assembly and a separate file
can: test an assembly routine against a simple C version
can: write documentation that a colleague can use without reading the code
words: inline assembly, intrinsic, ABI, symbol, variadic, position-independent code, callee-saved, throughput
:::

## 31.1 Three ways to put assembly in a project

| Form | Strengths | Weaknesses | Used for |
|---|---|---|---|
| separate `.s` / `.S` files | full control of every instruction, registers and layout; readable; reusable across compilers | must follow the ABI by hand; no inlining; per-architecture files | crypto (OpenSSL's perlasm), codecs (FFmpeg, dav1d), context switches, startup code |
| intrinsics (`<immintrin.h>`, `<arm_neon.h>`) | the compiler allocates registers, schedules and inlines; type-checked; portable across compilers | the compiler may not generate exactly what you intended; verbose | most SIMD code |
| inline assembly (`asm`) | single special instructions inside C (`rdtsc`, `cpuid`, `pause`, barriers, `xgetbv`) | easy to get subtly wrong; blocks optimisation; GCC/Clang-specific syntax (MSVC x64 has none) | wrappers around one or two instructions |

A good rule: intrinsics first, inline assembly only for an instruction without an intrinsic, separate files for whole functions where the last bit of control matters.

:::quiz single
You need an AVX2 loop that the compiler should inline into several callers. Which form is usually best?
- [ ] a separate `.s` file
- [x] intrinsics in C
- [ ] one big inline `asm` statement
- [ ] hand-written machine code in a byte array
> Intrinsics let the compiler inline, allocate registers and schedule around the caller's code, while you still choose the instructions. A separate file can't be inlined; a large inline asm block hides everything from the optimiser.
:::

## 31.2 GCC extended inline assembly

```c norun
asm [volatile] ( "template"
                 : outputs        /* "=r"(var), "+m"(mem) ...            */
                 : inputs         /* "r"(expr), "i"(constant) ...        */
                 : clobbers );    /* "cc", "memory", "rcx" ...           */
```

The compiler treats the template as an opaque string: it substitutes operands (`%0`, `%1`, or `%[name]`), and trusts the constraints to tell it what the code reads, writes and destroys. It doesn't read the instructions. Everything therefore hinges on the constraints:

| Constraint | Meaning |
|---|---|
| `r` | any general-purpose register |
| `a`, `b`, `c`, `d`, `S`, `D` | specifically `rax`, `rbx`, `rcx`, `rdx`, `rsi`, `rdi` (x86) |
| `m` | a memory operand |
| `i`, `n` | an immediate constant |
| `x` | an SSE register (x86); `w` a NEON/FP register (ARM64), `f` (RISC-V) |
| `=` | output, written only (its old value isn't an input) |
| `+` | input and output (read and written) |
| `&` | early-clobber: written before all inputs are consumed, so it must not share a register with an input |
| `0`, `1` … | "same location as operand N" |

Clobbers: `"cc"` (the flags are changed), `"memory"` (the code reads or writes memory not listed in the operands, so the compiler must not cache memory values across it: also the standard **compiler barrier** `asm volatile("" ::: "memory")`), and register names for registers used internally. `volatile` prevents the compiler from deleting or moving the statement when its outputs look unused (required for `rdtsc`, `pause`, I/O). `asm goto` may jump to C labels listed after the clobbers.

GCC's default inline-asm syntax on x86 is **AT&T** (Module 17), with `%%` for register names when operands are present: `"addq %2, %0"` or `"add %%rcx, %0"`. (Compiling with `-masm=intel` switches it.)

Example: the time-stamp counter.

```c norun
static inline unsigned long rdtsc(void) {
    unsigned lo, hi;
    asm volatile("rdtsc" : "=a"(lo), "=d"(hi));   /* outputs in eax and edx */
    return ((unsigned long)hi << 32) | lo;
}
```

:::exercise Add with carry-out in inline assembly
Write `unsigned long add_carry(unsigned long a, unsigned long b, int *carry)` in C with one inline `asm` statement: add `b` to `a` with `add`, and capture the carry flag into a byte with `setc`. Store the carry (0 or 1) in `*carry` and return the sum.
```c starter
unsigned long add_carry(unsigned long a, unsigned long b, int *carry) {
    unsigned char c;
    asm("addq %2, %0\n\t"
        "setnc %1"
        : "+r"(a), "=q"(c)
        : "r"(b)
        : "cc");
    *carry = c;
    return a;
}
```
```c solution
unsigned long add_carry(unsigned long a, unsigned long b, int *carry) {
    unsigned char c;
    asm("addq %2, %0\n\t"      /* a += b, sets CF on unsigned overflow */
        "setc %1"              /* c = CF */
        : "+r"(a), "=q"(c)     /* a is read and written; c is a byte register */
        : "r"(b)
        : "cc");               /* the flags are modified */
    *carry = c;
    return a;
}
```
```c tests
unsigned long add_carry(unsigned long a, unsigned long b, int *carry);
int main(void) {
    int c = 7;
    CHECK_UINT(add_carry(5, 7, &c), 12);
    CHECK_INT(c, 0);
    CHECK_UINT(add_carry(0xFFFFFFFFFFFFFFFFUL, 2, &c), 1);
    CHECK_INT(c, 1);
    return CM_DONE();
}
```
- **L3–L4** The template in AT&T syntax: `%0` is `a`, `%1` is `c`, `%2` is `b`. `setc` stores CF as 0 or 1. The starter's `setnc` stored the inverted carry.
- **L5** `"+r"(a)`: `a` is both input and output. `"=q"(c)`: an output in a register with an addressable low byte (`al`, `bl`, `cl`, `dl` … any on x86-64).
- **L7** `"cc"`: the asm modifies the flags (on x86 GCC assumes it anyway, but stating it is correct and portable).
- In real code, `__builtin_add_overflow(a, b, &sum)` or `_addcarry_u64` express this without inline assembly and let the compiler optimise around it.
:::

:::exercise The highest set bit with bsr
Write `int highest_bit(unsigned long x)` in C with inline `asm` using `bsr` (bit scan reverse), which puts the index of the highest set bit of its source in its destination. `x` is never 0.
```c starter
int highest_bit(unsigned long x) {
    unsigned long r;
    asm("bsfq %1, %0" : "=r"(r) : "rm"(x) : "cc");
    return (int)r;
}
```
```c solution
int highest_bit(unsigned long x) {
    unsigned long r;
    asm("bsrq %1, %0"          /* r = index of the highest 1 bit of x */
        : "=r"(r)              /* output: any register */
        : "rm"(x)              /* input: register or memory, the compiler chooses */
        : "cc");               /* bsr sets ZF */
    return (int)r;
}
```
```c tests
int highest_bit(unsigned long x);
int main(void) {
    CHECK_INT(highest_bit(1), 0);
    CHECK_INT(highest_bit(12), 3);
    CHECK_INT(highest_bit(0x8000000000000001UL), 63);
    return CM_DONE();
}
```
- **L3** `bsr` scans from the top; the starter's `bsf` scans from the bottom (lowest set bit: 2 for 12).
- **L5** `"rm"` lets the compiler pass `x` in a register or straight from memory, whichever is cheaper.
- For x = 0 `bsr` leaves the destination undefined, hence the precondition. `__builtin_clzl` / `63 - __builtin_clzl(x)` is the portable form, and compiles to `bsr` or `lzcnt`.
:::

:::exercise Multiple fixed-register outputs: cpuid
Write `unsigned max_leaf(void)` in C with inline `asm` executing `cpuid` with `eax` = 0 and returning the highest supported standard leaf, which `cpuid` returns in `eax`. Declare all four registers `cpuid` writes as outputs.
```c starter
unsigned max_leaf(void) {
    unsigned a, b, c, d;
    asm volatile("cpuid" : "=a"(a), "=b"(b), "=c"(c), "=d"(d) : "a"(0));
    return b;
}
```
```c solution
unsigned max_leaf(void) {
    unsigned a, b, c, d;
    asm volatile("cpuid"
                 : "=a"(a), "=b"(b), "=c"(c), "=d"(d)   /* all four are written */
                 : "a"(0));                            /* leaf 0 in eax */
    return a;                                          /* eax: the highest standard leaf */
}
```
```c tests
#include <cpuid.h>
unsigned max_leaf(void);
int main(void) {
    unsigned a = 0, b = 0, c = 0, d = 0;
    __cpuid(0, a, b, c, d);
    CHECK_INT(max_leaf(), a);
    CHECK(max_leaf() >= 1);
    return CM_DONE();
}
```
- **L4–L5** `"=a"` etc. bind each output to its fixed register, and `"a"(0)` loads the input into `eax` before the instruction. Declaring `ebx` as an output tells the compiler it's overwritten (forgetting it would corrupt a callee-saved register the compiler relies on).
- **L6** Leaf 0 returns the maximum leaf in `eax` and the vendor string in `ebx`, `edx`, `ecx` (Module 23). The starter returned `ebx` ("Genu" or "Auth" as a number).
- `volatile` is appropriate because the result depends on the processor, not on the inputs alone (and the compiler mustn't hoist it out of code that runs once).
:::

:::exercise asm goto
Write `int is_zero(long x)` in C using `asm goto`: test `x` against itself and jump to a C label when it's zero.
```c starter
int is_zero(long x) {
    asm goto("testq %0, %0\n\t"
             "jnz %l[zero]"
             : : "r"(x) : "cc" : zero);
    return 0;
zero:
    return 1;
}
```
```c solution
int is_zero(long x) {
    asm goto("testq %0, %0\n\t"     /* ZF = (x == 0) */
             "jz %l[zero]"          /* jump to the C label if zero */
             : /* asm goto: no outputs in older compilers */
             : "r"(x)
             : "cc"
             : zero);               /* the labels the asm may jump to */
    return 0;
zero:
    return 1;
}
```
```c tests
int is_zero(long x);
int main(void) {
    CHECK_INT(is_zero(0), 1);
    CHECK_INT(is_zero(5), 0);
    CHECK_INT(is_zero(-1), 0);
    return CM_DONE();
}
```
- **L3** `jz` jumps when ZF = 1, i.e. when x is zero. The starter's `jnz` inverted the result.
- **L4** `%l[zero]` refers to a label listed in the fourth section; the compiler emits its assembly name. The Linux kernel uses `asm goto` for static keys (branches patched at run time) and for exception-table based user-memory accesses.
:::

:::quiz single
Why does the `rdtsc` wrapper need `volatile`?
- [ ] `rdtsc` is a privileged instruction
- [x] without it, the compiler may treat two calls with no inputs as returning the same value and merge them, or move the instruction out of the timed region
- [ ] `volatile` makes the counter more precise
- [ ] to mark `eax` and `edx` as clobbered
> A non-volatile asm is assumed to be a pure function of its inputs. `rdtsc` has no inputs and a different result each time, so it must be volatile.
:::

## 31.3 The classic inline-asm bugs

1. **Missing outputs or clobbers**: the asm writes a register the compiler thinks is unchanged; the program breaks only at some optimisation levels or after unrelated edits.
2. **Missing `"memory"`**: the asm reads or writes memory not described by its operands, and the compiler keeps a stale value in a register across it.
3. **Missing early-clobber `&`**: the template writes an output before reading all inputs, and the compiler had allocated the same register to both.
4. **Missing `volatile`**: an asm with unused outputs (or no outputs) is deleted or hoisted out of a loop.
5. **Wrong operand size**: `%0` with a 32-bit variable in a 64-bit instruction (or `%k0`, `%q0`, `%b0` modifiers forgotten), producing assembler errors or wrong code.
6. **Changing the stack or the red zone**: x86-64 code may keep data below `rsp` (the 128-byte red zone); a `push` inside inline asm overwrites it.

When the asm grows beyond a few lines, move it to a separate file with a proper function interface.

:::quiz multi
An inline asm statement executes `rep movsb` to copy `n` bytes from `src` to `dst`. Which constraint and clobber choices are needed?
- [x] `"+D"(dst), "+S"(src), "+c"(n)` as outputs, because the instruction advances all three registers
- [x] a `"memory"` clobber, because it writes memory not described by an operand
- [ ] nothing: the compiler can see that `movsb` writes memory
- [x] `volatile` or a used output, so it isn't removed
> The compiler never inspects the template. The register updates, the memory side effects and the need to keep the statement must all be declared.
:::

:::quiz single
What does `asm volatile("" ::: "memory")` do?
- [ ] it emits a memory fence instruction
- [x] nothing at run time; it stops the compiler from caching memory values in registers or reordering memory accesses across it
- [ ] it flushes the caches
- [ ] it's a syntax error
> It's a pure compiler barrier: zero instructions, but the compiler must assume all memory may have been read and written. For ordering between cores you need a real fence or atomics (Module 21).
:::

## 31.4 Run-time dispatch

A program distributed as one binary must run on processors with different features. The usual structure (Module 16) is several implementations and a choice made once:

- **Function pointers** set during initialisation after `__builtin_cpu_supports` / `cpuid` checks.
- **GNU IFUNC**: a symbol whose address is computed by a **resolver** function that the dynamic loader calls once (during relocation processing, before `main`), binding calls through the PLT/GOT to the chosen implementation (Module 22). glibc selects `memcpy`, `strlen` and dozens of other functions this way. In C: `__attribute__((ifunc("resolver")))`; in assembly: `.type sym, @gnu_indirect_function`. The resolver runs very early, so it must not depend on anything not yet initialised (it may call `__builtin_cpu_init()`; on ARM64 glibc passes the hardware capabilities to it).
- **Multi-versioning** in the compiler: `__attribute__((target_clones("avx2", "default")))` compiles a function several times and generates the IFUNC automatically.

:::quiz multi
Which statements about GNU IFUNC are true?
- [x] the resolver runs once, during dynamic relocation, before `main`
- [x] calls go through the PLT/GOT to the implementation the resolver returned
- [ ] the resolver runs on every call
- [x] glibc uses it to choose optimised `memcpy` and `strlen` variants
> The binding happens once; afterwards calls cost the same as any call through the PLT.
:::

## 31.5 Testing assembly

Assembly has no type system, no bounds checks and no compiler warnings about logic errors, so tests are the only safety net. A good test suite for an assembly function has:

1. **A reference implementation** in plain C (or another language), simple enough to be obviously correct, even if slow.
2. **Known-answer tests** from specifications or other libraries (test vectors for CRCs, hashes, ciphers).
3. **Edge cases**: empty input, one element, the largest values, values that hit thresholds exactly (a modulus, a vector width, a page boundary), misaligned pointers, lengths that are and aren't multiples of the unroll or vector width.
4. **Differential random testing**: thousands of random inputs compared with the reference. Cheap and effective, but random inputs rarely hit exact thresholds, as the project demonstrates.
5. **Mutation testing**: deliberately introduce small changes (`jb` → `jbe`, `cmovae` → `cmova`, an off-by-one offset) and check that some test fails. A surviving mutant shows either a missing test or an *equivalent mutant* that can't change behaviour.
6. **Sanitizers and tools**: AddressSanitizer catches out-of-bounds reads by assembly called from instrumented C only partially (assembly accesses aren't instrumented), so place guard pages after buffers (`mmap` + `mprotect`) to catch overreads; Valgrind's memcheck does see assembly accesses.
7. **Every target architecture in CI**: cross-compile and run the same tests under `qemu-aarch64`, `qemu-riscv64` (and SDE or QEMU for x86 features the CI machine lacks, like AVX-512).

:::quiz single
A random-input test suite passes 2 000 cases, yet a mutant changing `cmovae` to `cmova` in a modular reduction survives. What's the most likely reason?
- [ ] random testing can't find any bugs
- [x] the difference only matters when a value equals the modulus exactly, which random inputs almost never produce at the moment it's observable
- [ ] the mutant is always equivalent
- [ ] the reference implementation has the same bug
> The project shows this case: the mutant differs only when the running value lands exactly on 65 521 at the end of the input. A targeted edge-case test kills it.
:::

## 31.6 ABI discipline across architectures

When the same function exists in several architectures' assembly:

- Keep a single C prototype in a header, and document per architecture which registers hold the arguments.
- Respect each ABI's callee-saved registers, stack alignment and red zone (x86-64 has one, Windows x64 doesn't; ARM64 Linux has none).
- Mark functions with `.type`/`.size`, add CFI directives (or `.cfi_startproc`/`.cfi_endproc` at least) so debuggers and profilers can unwind through them, mark the stack non-executable, add CET/BTI landing pads when the build enables them (Module 24).
- Name the files by architecture (`foo_x86_64.S`, `foo_aarch64.S`) and let the build system pick one, with the C reference as the fallback for other architectures.

:::exercise ARM64: dispatch through a table of function pointers
Write `long dispatch(long op, long a, long b)` in ARM64 that calls one of three functions through a table of 8-byte pointers in `.data.rel.ro` (op 0: add, 1: sub, 2: mul; op is always valid) and returns its result. Each table entry is an absolute address, so load it with a 64-bit `ldr`.
```arm64 starter
    .section .data.rel.ro, "aw"
    .balign 8
table: .quad op_add, op_sub, op_mul
    .text
op_add: add x0, x0, x1
    ret
op_sub: sub x0, x0, x1
    ret
op_mul: mul x0, x0, x1
    ret
    .globl dispatch
dispatch:
    adrp x3, table
    add x3, x3, :lo12:table
    ldr w4, [x3, x0, lsl #2]
    mov x0, x1
    mov x1, x2
    br x4
```
```arm64 solution
    .section .data.rel.ro, "aw"
    .balign 8
table: .quad op_add, op_sub, op_mul          // absolute addresses, relocated at load time
    .text
op_add: add x0, x0, x1
    ret
op_sub: sub x0, x0, x1
    ret
op_mul: mul x0, x0, x1
    ret
    .globl dispatch
dispatch:
    adrp x3, table
    add x3, x3, :lo12:table                  // x3 = &table
    ldr x4, [x3, x0, lsl #3]                 // x4 = table[op]: 8-byte entries
    mov x0, x1                               // the callee's arguments: a, b
    mov x1, x2
    br x4                                    // tail call: the callee returns to our caller
```
```c tests
long dispatch(long op, long a, long b);
int main(void) {
    CHECK_INT(dispatch(0, 6, 7), 13);
    CHECK_INT(dispatch(1, 6, 7), -1);
    CHECK_INT(dispatch(2, 6, 7), 42);
    return CM_DONE();
}
```
- **L1–L3** The table holds absolute code addresses; in a position-independent program they need dynamic relocations, so it lives in `.data.rel.ro` (writable during relocation, read-only afterwards with RELRO, Module 22).
- **L15** Entries are 8 bytes: scale the index by 8 (`lsl #3`). The starter loaded 32-bit words with a 4-byte scale: op 0 got only the low half of the address (zero-extended), so `br` jumped to a truncated address and crashed.
- **L16–L18** Shift the arguments into place and **tail-call** with `br` (not `blr`): `x30` still holds our caller's return address, so the callee returns directly there.
:::

:::exercise RISC-V: a ninth argument on the stack
The RISC-V calling convention passes the first 8 integer arguments in `a0`–`a7` and the rest on the stack, the 9th at `0(sp)` on entry. Write `sum9(a, b, c, d, e, f, g, h, i)` returning the sum of all nine.
```riscv starter
    .globl sum9
    .text
sum9:
    add a0, a0, a1
    add a0, a0, a2
    add a0, a0, a3
    add a0, a0, a4
    add a0, a0, a5
    add a0, a0, a6
    add a0, a0, a7
    ld t0, 8(sp)
    add a0, a0, t0
    ret
```
```riscv solution
    .globl sum9
    .text
sum9:
    add a0, a0, a1
    add a0, a0, a2
    add a0, a0, a3
    add a0, a0, a4
    add a0, a0, a5
    add a0, a0, a6
    add a0, a0, a7
    ld t0, 0(sp)               # the 9th argument: first stack slot of the caller's frame
    add a0, a0, t0
    ret
```
```riscv tests
    .globl tests
    .text
tests:
    addi sp, sp, -32
    sd ra, 24(sp)
    li t0, 9
    sd t0, 0(sp)               # 9th argument at 0(sp) at the call
    li t0, 777
    sd t0, 8(sp)               # something else just above it
    li a0, 1
    li a1, 2
    li a2, 3
    li a3, 4
    li a4, 5
    li a5, 6
    li a6, 7
    li a7, 8
    call sum9
    CHECK_EQ a0, 45, "1 + 2 + ... + 9"
    ld ra, 24(sp)
    addi sp, sp, 32
    ret
```
- **L11** On entry, `sp` points at the caller's outgoing argument area: the 9th argument is at `0(sp)`, the 10th at `8(sp)`, and so on. The starter read `8(sp)`, picking up whatever the caller had there (777 in the test).
- A function that adjusts `sp` in its prologue must add the frame size to these offsets.
:::

:::quiz single
A RISC-V function has the prologue `addi sp, sp, -32`. Where is its 9th integer argument afterwards?
- [ ] `0(sp)`
- [x] `32(sp)`: the caller placed it at the old `0(sp)`, which is now 32 bytes higher relative to the new `sp`
- [ ] `-8(sp)`
- [ ] in `a8`
> Stack arguments live in the caller's frame; after the callee allocates its own frame, their offsets grow by the frame size. There is no `a8` register.
:::

## 31.7 When not to write assembly

- When the compiler already generates good code: check the listing first (Module 18).
- When intrinsics express it: you get inlining, register allocation and portability across compilers.
- When the bottleneck is elsewhere: measure (Module 20) before optimising.
- When the code must be maintained by people who don't read assembly, unless it's isolated behind a clear interface with a C reference and tests.
- When correctness is subtle and the gain is small: a 5 % speedup isn't worth a security bug.

And when to write it: special instructions (CRC, AES, carry chains, `rdtsc`, barriers), guarantees the compiler can't give (constant time, exact instruction sequences, no stack use), the last factor of 2–5 in a hot kernel (Module 30), bootstrapping and context switching, and understanding: reading compiler output and crashes requires knowing all of the above.

## 31.8 The label on the box: documenting an assembly function

A C prototype tells the reader a lot: types, `const`, names. An assembly function tells nothing, so you write it down. The best-kept assembly projects put a short, fixed header above every function:

```asm norun
# uint32_t adler32_avx2(const uint8_t *p, size_t n)
#
#   In:        rdi = p (any alignment), rsi = n (0 allowed)
#   Out:       eax = checksum
#   Clobbers:  rcx, rdx, r8, ymm0-ymm6, flags. Stack: none
#   Needs:     AVX2 (the caller has checked)
#   Reads:     exactly p[0 .. n-1], never beyond
#   Method:    32 bytes per round; the sums are reduced every 5552 bytes
#   Tested:    against adler32_c, n = 0..4096, all alignments (test_adler.c)
    .globl adler32_avx2
    .type  adler32_avx2, @function
adler32_avx2:
    ...
    .size  adler32_avx2, . - adler32_avx2
```

Each line answers a question that somebody will ask at the worst possible moment. "Reads exactly" matters most for SIMD code. "Method" explains the one clever idea, so the comments inside the function can stay short.

`.type` and `.size` aren't decoration: gdb, `perf` and backtraces use them to name your function. Without them, a profile shows your time under the wrong name.

**Inside the code**, don't write what the instruction does (`# add 8 to rdi`). Write what it *means* (`# next element`). And give registers a role at the top of the loop: `# rbx = row, r12 = end`.

:::quiz single
Which comment helps the next reader most on the line `add rdi, 24`?
- [ ] `# add 24 to rdi`
- [ ] `# rdi += 24`
- [x] `# next struct item`
- [ ] `# important!`
> The first two repeat the instruction. The third gives the reason, and it shows the reader what else would have to change if the structure grew.
:::

## 31.9 Describing a string instruction to the compiler

Inline assembly goes wrong when the description and the reality differ. String instructions are the best training, because they use *fixed* registers and also *change* them.

`rep movsb` copies `rcx` bytes from `[rsi]` to `[rdi]`. Afterwards `rcx` is 0, and both pointers have moved. The compiler must know all of that:

| Fact | How to say it |
|---|---|
| uses `rdi`, `rsi`, `rcx` | the constraint letters `D`, `S` and `c` |
| reads **and changes** them | `+` instead of `=`, in the *output* list |
| writes memory that isn't an operand | the clobber `"memory"` |
| must not disappear | an output that is used, or `volatile` |

A tempting mistake is to list the three registers as plain inputs. The compiler then believes that they still hold the old values afterwards, and it uses them again. The code works in a small test, and it fails after an unrelated change elsewhere.

:::exercise Copy with rep movsb
Write `void *copy(void *dst, const void *src, unsigned long n)` in C, with one inline `rep movsb`. It returns the original `dst`.
:::hint
Keep a copy of `dst` before the statement, because the constraint `"+D"(d)` changes the variable.
:::
```c starter
void *copy(void *dst, const void *src, unsigned long n) {
    __asm__ volatile("rep movsb" : "+D"(dst), "+S"(src), "+c"(n) : : "memory");
    return dst;
}
```
```c solution
void *copy(void *dst, const void *src, unsigned long n) {
    void *d = dst;                                  // rdi will move: work on a copy
    __asm__ volatile("rep movsb"
                     : "+D"(d), "+S"(src), "+c"(n)  // all three are read and changed
                     :
                     : "memory");                   // it writes to memory behind the compiler's back
    return dst;                                     // still the original pointer
}
```
```c tests
void *copy(void *dst, const void *src, unsigned long n);
int main(void) {
    char a[20] = "...................", b[] = "assembly";
    CHECK(copy(a, b, 9) == (void *)a);
    CHECK_STR(a, "assembly");
    CHECK_INT(a[9], '.');
    CHECK(copy(a + 3, b, 0) == (void *)(a + 3));
    CHECK_STR(a, "assembly");
    int x = 5, y = 9;
    copy(&x, &y, sizeof x);
    CHECK_INT(x, 9);
    return CM_DONE();
}
```
- **L2** After `rep movsb`, `rdi` points *behind* the copied block. The starter returned that moved pointer.
- **L4** `+` says "input and output". The compiler will not trust the old values again.
- **L6** Without `"memory"`, the compiler might keep `x` in a register and never see the new value: exactly what the last test looks for.
- In real code, call `memcpy`. The compiler knows it, and for small sizes it replaces it with two or three `mov`s.
:::

## This module on one page

- First choice: plain C with `-O2`. Then intrinsics, then a separate `.s` file. Inline assembly is for single instructions.
- Every input, output and clobber must be declared. When in doubt, add `"memory"` and `"cc"`.
- Choose the version at run time with `cpuid`, once, and through a function pointer or IFUNC.
- Keep a simple C version for ever: it is the documentation, the fallback and the test oracle.
- Test all small lengths, all alignments, random data, and the end of a page.
- Put a header on every function.

**Before you merge: a checklist**

| Question | Check |
|---|---|
| Is it really faster? | benchmark at realistic sizes, on two machines |
| Is it correct at the edges? | n = 0, 1, width − 1, width, width + 1 |
| Does it keep the ABI? | the detector from section 19.8 |
| Does it work everywhere? | a fallback for processors without the extension |
| Can someone else maintain it? | ask a colleague to explain it back to you |

## Challenge questions

1. **Find the bug.** `asm("movq %1, %0\n\taddq %2, %0" : "=r"(r) : "r"(a), "r"(b));` sometimes returns 2·a instead of a + b. Why, and what's the fix?

:::answer Answer
The output `r` has no early-clobber marker, so the compiler may assign it the same register as the input `b`: it assumes outputs are written only after all inputs have been read. When `%0` and `%2` are the same register, `movq %1, %0` overwrites `b` with `a`, and `addq %2, %0` then adds that register to itself: 2·a. Whether it happens depends on register allocation, so the bug appears and disappears with unrelated changes. Fix: mark the output early-clobber, `"=&r"(r)`, or restructure so no early write is needed: `asm("addq %2, %0" : "=r"(r) : "0"(a), "r"(b))` ties `a` to the output register. Best of all, write `r = a + b;` in C.
:::

2. **IFUNC resolver pitfalls.** Why must an IFUNC resolver avoid calling functions like `getenv` or `malloc`, and how does glibc give resolvers the CPU information they need?

:::answer Answer
Resolvers run while the dynamic loader is still processing relocations, before constructors and before libc is fully initialised; other IFUNC-resolved functions (including parts of libc itself) may not be bound yet, so calling arbitrary library functions can crash or recurse. They should only inspect CPU features. glibc initialises its CPU-features structure in the loader before running resolvers; on x86 `__builtin_cpu_init()` makes GCC's feature data available; on ARM64 the resolver receives `AT_HWCAP` (and `AT_HWCAP2`) as arguments. Feature choices that depend on configuration (environment variables) belong in ordinary initialisation code with function pointers, not in IFUNCs (glibc's own tunables are read by the loader before relocation, which is why it can use them).
:::

3. **Equivalent mutants.** In the project, the mutant `cmovae` → `cmova` in the `a` reduction survives 2 000 random tests. Is the analogous mutant in the `b` reduction (`cmovae edx, ecx` → `cmova edx, ecx`) equivalent, i.e. undetectable by any input?

:::answer Answer
No. With `cmova`, a running value of exactly 65 521 stays unreduced instead of becoming 0. If that happens to `b` in the middle of the input, the next step repairs it: b + a ≥ 65 521 is reduced once (b + a < 2 × 65 521 still holds), giving a, the same as the correct 0 + a (the only exception, a = 65 521 unreduced too, is the `a` mutant, not this one). So intermediate differences vanish. But if b ends **exactly** at 65 521 after the last byte, the mutant returns 0xFFF1 in the upper 16 bits where the correct result has 0: a test with that final state detects it. Equivalent mutants do exist (e.g. replacing `xor edx, edx` by `mov edx, 0`), but equivalence must be shown, not assumed; here the lesson is the same as for `a`: test every threshold exactly.
:::

## Plan your project: a tested multi-architecture checksum library

Build a small library computing the **Adler-32** checksum (used by zlib): a = 1 + Σ bytes, b = Σ a after each byte, both mod 65 521; result = b·65 536 + a.

**Deliverables**

1. `adler_x86.s`: an x86-64 implementation without division (each running sum stays below 2 × 65 521, so one conditional subtraction with `cmov` reduces it).
2. `adler_arm64.s`: the same with `subs`/`csel`.
3. `adler.c`: a portable C reference `adler32_c` and the public `adler32`, which on x86-64 is an **IFUNC** choosing the assembly version (it requires `cmov`, present on every x86-64 CPU, as a stand-in for a real feature test) and elsewhere calls the assembly version.
4. `test.c`: known answers (empty input = 1; "Wikipedia" = 0x11E60398), 64 KiB of 0xFF bytes, ~2 000 random inputs with random misalignment compared with the reference, and an edge case where `a` lands exactly on the modulus.
5. Runs on x86-64 natively and on ARM64 under QEMU; a mutation check.

**Extensions**: a fast version deferring the modulus (5 552 bytes can be summed in 32 bits without overflow) with SIMD; a RISC-V port tested with `qemu-riscv64`; guard-page tests that catch any overread; fuzzing with libFuzzer comparing against the reference.

:::answer Full solution with line-by-line explanation
The x86-64 implementation:

```asm norun
    .intel_syntax noprefix
    .section .note.GNU-stack,"",@progbits
    .text
# uint32_t adler32_asm(const unsigned char *p, size_t n)
    .globl adler32_asm
    .type adler32_asm, @function
adler32_asm:
    mov eax, 1                    # a = 1
    xor edx, edx                  # b = 0
    mov r8d, 65521                # the modulus (largest prime below 2^16)
1:  test rsi, rsi
    jz 2f
    movzx ecx, byte ptr [rdi]
    add eax, ecx                  # a += byte  (a < 65521 + 255: one subtraction reduces it)
    lea ecx, [rax - 65521]
    cmp eax, r8d
    cmovae eax, ecx               # a %= 65521 without div
    add edx, eax                  # b += a     (b < 2 * 65521)
    lea ecx, [rdx - 65521]
    cmp edx, r8d
    cmovae edx, ecx               # b %= 65521
    inc rdi
    dec rsi
    jmp 1b
2:  shl edx, 16
    or eax, edx                   # (b << 16) | a
    ret
    .size adler32_asm, . - adler32_asm
```

- **L2** Non-executable stack note; **L5–L6** symbol and type for tools.
- **L8–L10** a = 1, b = 0, and the modulus in a register for the comparisons.
- **L11–L12** Stop at the end of the input.
- **L13–L17** a += byte; since a < 65 521 and a byte < 256, the sum is below 2 × 65 521, so subtracting the modulus once when a ≥ 65 521 (`cmovae`) completes the reduction, branch-free.
- **L18–L21** The same for b += a.
- **L22–L24** Next byte.
- **L25–L27** Combine (b << 16) | a and return; **L28** `.size` for tools.

The ARM64 implementation (same algorithm; `subs` computes the reduced value and sets the flags, `csel … hs` keeps it when no borrow occurred):

```arm64 norun
    .text
// uint32_t adler32_asm(const unsigned char *p, size_t n)
    .globl adler32_asm
    .type adler32_asm, %function
adler32_asm:
    mov w2, #1                    // a = 1
    mov w3, #0                    // b = 0
    mov w4, #65521
    cbz x1, 2f
1:  ldrb w5, [x0], #1
    add w2, w2, w5                // a += byte
    subs w6, w2, w4
    csel w2, w6, w2, hs           // a >= 65521: subtract
    add w3, w3, w2                // b += a
    subs w6, w3, w4
    csel w3, w6, w3, hs
    subs x1, x1, #1
    b.ne 1b
2:  orr w0, w2, w3, lsl #16       // (b << 16) | a
    ret
    .size adler32_asm, . - adler32_asm
```

The C side, with the reference and the IFUNC:

```c norun
#include <stddef.h>
#include <stdint.h>

uint32_t adler32_asm(const unsigned char *p, size_t n);

/* portable reference */
uint32_t adler32_c(const unsigned char *p, size_t n) {
    uint32_t a = 1, b = 0;
    for (size_t i = 0; i < n; i++) { a = (a + p[i]) % 65521; b = (b + a) % 65521; }
    return (b << 16) | a;
}

#if defined(__x86_64__)
/* IFUNC: the dynamic loader calls the resolver once and binds adler32 to its result */
static uint32_t (*resolve_adler32(void))(const unsigned char *, size_t) {
    __builtin_cpu_init();
    return __builtin_cpu_supports("cmov") ? adler32_asm : adler32_c;
}
uint32_t adler32(const unsigned char *p, size_t n) __attribute__((ifunc("resolve_adler32")));
#else
uint32_t adler32(const unsigned char *p, size_t n) { return adler32_asm(p, n); }
#endif
```

The test suite:

```c norun
#include <stdio.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

uint32_t adler32(const unsigned char *p, size_t n);
uint32_t adler32_c(const unsigned char *p, size_t n);

static int fails;
static void check(const char *what, uint32_t got, uint32_t want) {
    if (got != want) { fails++; printf("FAIL %s: got %08x want %08x\n", what, got, want); }
}

int main(void) {
    /* known values */
    check("empty", adler32((const unsigned char *)"", 0), 0x00000001);
    check("Wikipedia", adler32((const unsigned char *)"Wikipedia", 9), 0x11E60398);
    /* edge cases: all 0xFF bytes push a and b through the modulus often */
    static unsigned char buf[1 << 16];
    memset(buf, 0xFF, sizeof buf);
    check("64 KiB of 0xFF", adler32(buf, sizeof buf), adler32_c(buf, sizeof buf));
    /* a lands exactly on the modulus: 1 + 256 * 255 + 240 = 65521 */
    memset(buf, 0xFF, 256); buf[256] = 240;
    check("a == 65521", adler32(buf, 257), adler32_c(buf, 257));
    /* differential random testing against the C reference */
    srand(12345);
    int cases = 0;
    for (int t = 0; t < 2000; t++) {
        size_t n = rand() % 5000;
        for (size_t i = 0; i < n; i++) buf[i] = rand();
        size_t off = rand() % 8;                        /* misaligned starts too */
        if (n > off) { check("random", adler32(buf + off, n - off), adler32_c(buf + off, n - off)); cases++; }
    }
    printf("%d random cases + 4 fixed cases: %s\n", cases, fails ? "FAILURES" : "all pass");
    return fails != 0;
}
```

Build and run:

```text
$ gcc -O2 -o test_x86 test.c adler.c adler_x86.s && ./test_x86
1998 random cases + 4 fixed cases: all pass
$ aarch64-linux-gnu-gcc -O2 -static -o test_arm64 test.c adler.c adler_arm64.s && qemu-aarch64 ./test_arm64
1998 random cases + 4 fixed cases: all pass
$ nm test_x86 | grep adler
0000000000002500 i adler32
000000000000252d T adler32_asm
0000000000002480 T adler32_c
0000000000002500 t resolve_adler32
```

`nm` shows `adler32` as type `i`, an indirect function: its address is the resolver's, and the loader binds callers to the function the resolver returns.

**The mutation check.** Changing `cmovae eax, ecx` to `cmova eax, ecx` (reducing only when a > 65 521) passes the three original fixed tests and all 1 998 random cases: the mutant's results differ only when `a` equals 65 521 exactly at the end of the input. The fourth fixed test (256 bytes of 0xFF and one byte of 240, making a = 1 + 65 280 + 240 = 65 521) was added for this reason, and kills the mutant:

```text
$ ./test_mut
FAIL a == 65521: got 0800fff1 want 08000000
1998 random cases + 4 fixed cases: FAILURES
```
:::

## Five books, one chapter

:::merge
all: Small, documented, tested and replaceable. Assembly that nobody dares to touch is a debt.
hyde | shows how to organise many files, and how libraries keep programs small.
kusswurm | gives development guidelines, and processor detection with `cpuid`.
armsmith | asks what is worth optimising before it optimises anything.
differ: Hyde writes entire programs in assembly, Kusswurm single functions for C++. Today the second is normal, and the first is the better school.
:::

**Further reading on this topic**

:::books
agner | Manuals 1, 2 and 5 | When to optimise, how to do it, and the binary interface
perfbook | Chapters 9 and 12 | Intrinsics, vectorisation and other tuning areas
:::
