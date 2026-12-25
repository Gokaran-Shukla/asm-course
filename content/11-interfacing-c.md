---
title: "Assembly and C Together"
part: Part II · x86-64 Core
focus: ★★★ Core
time: 11 h
summary: Mixing assembly with C in both directions, which is how assembly is used in practice. Calling C library functions from assembly (printf, malloc, strlen, qsort, snprintf), variadic calls and al; writing assembly functions that C calls (prototypes, how C types map to registers, globals shared both ways, extern "C"); callbacks in both directions; GNU extended inline assembly in detail (templates, outputs, inputs, constraints, clobbers, early clobbers, volatile, the memory clobber, Intel syntax with -masm=intel) and its pitfalls; top-level asm blocks; when to prefer intrinsics. Project - a growable vector library written in assembly (new, push with realloc, get, sum, free) and used from a C program.
tag: Use C from assembly and assembly from C, which is how nearly all real assembly is written.
first: 1,2,3
---

Almost nobody writes whole programs in assembly. Real assembly lives inside C, C++ or Rust programs: a hot function written by hand, a few instructions the compiler can't express, start-up code. That requires following the calling convention exactly in both directions, and knowing how to embed assembly inside C. This module covers both.

:::start
plain: C and assembly are two colleagues who speak different languages and share one form to fill in: the calling convention. If both fill it in properly, neither can tell which language the other speaks.
can: call `printf`, `malloc` and `qsort` from assembly
can: write an assembly function and use it from a C program
can: put two instructions inside a C function, and describe them honestly to the compiler
words: calling convention, ABI, inline assembly, intrinsic, callee, caller, callee-saved, variadic, context switch, symbol
:::

## 11.1 Calling C from assembly

Any C function, including the whole C library, can be called from assembly by following the ABI of Module 10:

1. Put the arguments in `rdi`, `rsi`, `rdx`, `rcx`, `r8`, `r9` (and the stack), floating-point ones in `xmm0`–`xmm7`.
2. For a **variadic** function (`printf`, `snprintf`, `open`…), set `al` to the number of vector registers used (0 if none).
3. Make sure `rsp` is 16-byte aligned at the `call`.
4. Use `call name@PLT` (or just `call name`) so that the linker routes the call to the shared library.
5. Assume every caller-saved register is destroyed afterwards; the result is in `rax` (or `xmm0`).

C types map onto registers by size: `char`, `short`, `int`, `long` and pointers use the low 8, 16, 32 or 64 bits of the integer registers; `float` and `double` use `xmm` registers; `_Bool` is a byte holding 0 or 1. A `size_t` or pointer is 64 bits. An `int` return value is in `eax` (the upper half of `rax` is unspecified), so widen it with `movsxd` or `cdqe` before using it as a 64-bit number.

:::quiz single
An assembly function calls `int strcmp(const char *, const char *)` and wants to test whether the result is negative. Which test is correct?
- [ ] `test rax, rax` / `js less`
- [x] `test eax, eax` / `js less`
- [ ] `cmp rax, 0` / `jb less`
- [ ] `test al, al` / `js less`
> An `int` result is defined only in `eax`; the upper half of `rax` is unspecified. Testing the full `rax` could see a garbage sign bit. `jb` is an unsigned condition, and `al` holds only the low byte.
:::

:::quiz multi
Which steps are required before `call printf@PLT` from assembly with one `double` argument and a format string?
- [x] The format string's address in `rdi`
- [x] The `double` in `xmm0`
- [x] `mov eax, 1` (one vector register carries an argument)
- [x] `rsp` 16-byte aligned at the `call`
- [ ] The `double` in `rsi`
> Floating-point arguments go in `xmm` registers, numbered separately from the integer ones. For a variadic function, `al` tells the callee how many vector registers to save.
:::

:::exercise Format with snprintf
Write `int format_pair(char *buf, long a, long b)` in x86-64: call `snprintf(buf, 64, "(%ld, %ld)", a, b)` and return its result. Remember: five arguments, a variadic call (set `al`), and an aligned stack.
```asm starter
    .intel_syntax noprefix
    .section .rodata
fmt: .asciz "(%ld, %ld)"
    .text
    .globl format_pair
format_pair:
    sub rsp, 8
    mov rcx, rdx
    mov r8, rsi
    lea rdx, [rip + fmt]
    mov esi, 64
    xor eax, eax
    call snprintf@PLT
    add rsp, 8
    ret
```
```asm solution
    .intel_syntax noprefix
    .section .rodata
fmt: .asciz "(%ld, %ld)"
    .text
    .globl format_pair
format_pair:
    sub rsp, 8                 # align the stack for the call
    mov rcx, rsi               # 4th argument: a
    mov r8, rdx                # 5th argument: b
    lea rdx, [rip + fmt]       # 3rd argument: the format
    mov esi, 64                # 2nd argument: the buffer size (rdi = buf is already the 1st)
    xor eax, eax               # variadic call: no vector registers used
    call snprintf@PLT
    add rsp, 8
    ret                        # snprintf's int result is already in eax
```
```c tests
#include <string.h>
int format_pair(char *buf, long a, long b);
int main(void) {
    char buf[64];
    CHECK_INT(format_pair(buf, 3, -4), 7);
    CHECK_STR(buf, "(3, -4)");
    CHECK_INT(format_pair(buf, 1234567890123L, 0), 18);
    CHECK_STR(buf, "(1234567890123, 0)");
    return CM_DONE();
}
```
- **L7** At entry `rsp ≡ 8 (mod 16)`: one 8-byte adjustment aligns it for the call.
- **L8–L11** The arguments are shuffled into place in an order that doesn't overwrite anything still needed: `a` (in `rsi`) and `b` (in `rdx`) are copied to `rcx` and `r8` before `rsi` and `rdx` receive their new values. `buf` is already in `rdi`. The starter copied them crosswise (`rcx` = b, `r8` = a), so it printed "(-4, 3)": the register order *is* the argument order.
- **L12** `al` = 0: the variadic-call convention. Leaving `al` with whatever `rax` happened to hold, or calling with a misaligned stack, often works by luck with integer-only arguments, which is exactly why such bugs survive. With a garbage `al`, glibc saves the vector registers with aligned stores, and on a misaligned stack those stores fault.
- **L14–L15** Undo the adjustment; the `int` result is already in `eax`.
:::

## 11.2 Being called from C

To make an assembly function callable from C: export it with `.globl`, follow the ABI (arguments, return value, callee-saved registers, stack alignment if it calls anything), and give C a prototype that matches what the assembly actually does:

```c norun
/* sum.h */
long sum_array(const long *a, long n);       /* implemented in sum.s */
extern long call_count;                       /* a global defined in sum.s */
```

The prototype is a promise the compiler can't check: if it says `int` but the assembly returns a 64-bit value, the caller will truncate it; if it says `long` but the assembly only sets `eax`, the caller sees garbage in the upper half. From C++, wrap the declarations in `extern "C" { … }`, otherwise C++ name mangling looks for a symbol like `_Z9sum_arrayPKll`.

Globals work in both directions: data defined in assembly with `.globl` is visible to C through `extern`, and C globals are reachable from assembly as `[rip + name]` (for globals in a shared library, through the GOT: `mov rax, qword ptr [rip + name@GOTPCREL]`, Module 22).

:::exercise Sorting with qsort and an assembly comparator
Write two x86-64 functions:

- `int cmp_long(const void *a, const void *b)`: compare the `long`s that `a` and `b` point to; return −1, 0 or 1 (it will be called by `qsort`);
- `void sort_longs(long *arr, long n)`: call `qsort(arr, n, 8, cmp_long)`.

The comparator must not use subtraction (`*a − *b` overflows for large values): compare, then build −1/0/1 with `setg` and `setl`.
```asm starter
    .intel_syntax noprefix
    .text
    .globl cmp_long, sort_longs
cmp_long:
    mov rax, qword ptr [rdi]
    sub rax, qword ptr [rsi]
    ret
sort_longs:
    lea rcx, [rip + cmp_long]
    mov edx, 8
    call qsort@PLT
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl cmp_long, sort_longs
cmp_long:
    mov rax, qword ptr [rdi]
    cmp rax, qword ptr [rsi]
    setg al                    # 1 if *a > *b
    setl cl                    # 1 if *a < *b
    sub al, cl                 # 1, 0 or -1
    movsx eax, al              # sign-extend to an int
    ret
sort_longs:
    sub rsp, 8                 # align the stack for qsort
    lea rcx, [rip + cmp_long]  # 4th argument: the comparator's address
    mov edx, 8                 # 3rd: element size; rdi = arr, rsi = n already in place
    call qsort@PLT
    add rsp, 8
    ret
```
```c tests
long arr[8] = {5, -3, 9223372036854775807L, 0, -9223372036854775807L - 1, 42, -3, 7};
int cmp_long(const void *a, const void *b);
void sort_longs(long *arr, long n);
int main(void) {
    long x = 1, y = 2, big = 9223372036854775807L, small = -9223372036854775807L - 1;
    CHECK_INT(cmp_long(&x, &y), -1);
    CHECK_INT(cmp_long(&y, &x), 1);
    CHECK_INT(cmp_long(&x, &x), 0);
    CHECK_INT(cmp_long(&big, &small), 1);
    sort_longs(arr, 8);
    CHECK_INT(arr[0], -9223372036854775807L - 1);
    CHECK_INT(arr[1], -3);
    CHECK_INT(arr[2], -3);
    CHECK_INT(arr[3], 0);
    CHECK_INT(arr[7], 9223372036854775807L);
    return CM_DONE();
}
```
- **L5–L6** Compare the two values. The starter returned the difference truncated to an `int`: for LONG_MAX and LONG_MIN the subtraction overflows and the sign comes out wrong, so the test `cmp_long(&big, &small)` failed and the sort misplaced the extremes. (Even without overflow, returning a 64-bit difference as an `int` keeps only the low 32 bits.)
- **L7–L10** `setg`/`setl` turn the comparison into two 0/1 bytes; their difference is 1, 0 or −1; `movsx` makes it a proper 32-bit `int`.
- **L12** `sort_longs` calls a C function, so it aligns the stack: the starter didn't, which `qsort` may or may not tolerate.
- **L13–L14** Pass the comparator's address (`lea` with RIP-relative addressing gives a position-independent function pointer) and the element size. `arr` and `n` arrived in `rdi` and `rsi`, which are exactly `qsort`'s first two parameters.
- `qsort` calls `cmp_long` back many times: assembly calling C calling assembly. Each side only has to respect the convention.
:::

:::exercise Calling the C library: strlen, malloc and memcpy
Write `char *dup_upper(const char *s)` in x86-64: allocate `strlen(s) + 1` bytes with `malloc`, copy the string converting ASCII lower-case letters to upper case, and return the new string (the tests `free` it). Values needed across calls must live in callee-saved registers.
```asm starter
    .intel_syntax noprefix
    .text
    .globl dup_upper
dup_upper:
    push rbx
    mov rbx, rdi
    call strlen@PLT
    lea rdi, [rax + 1]
    call malloc@PLT
    xor ecx, ecx
1:  movzx edx, byte ptr [rbx + rcx]
    mov byte ptr [rax + rcx], dl
    inc rcx
    test dl, dl
    jnz 1b
    pop rbx
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl dup_upper
dup_upper:
    push rbx                          # rbx = s (survives the calls)
    mov rbx, rdi
    call strlen@PLT                   # rax = length (one push: the stack is aligned)
    lea rdi, [rax + 1]                # room for the terminator
    call malloc@PLT                   # rax = new buffer (NULL check omitted for brevity)
    xor ecx, ecx
1:  movzx edx, byte ptr [rbx + rcx]   # c = s[i]
    lea esi, [rdx - 'a']
    cmp esi, 'z' - 'a'
    ja 2f                             # not a lower-case letter: copy as is
    sub edx, 32                       # to upper case
2:  mov byte ptr [rax + rcx], dl
    inc rcx
    test dl, dl
    jnz 1b                            # stop after copying the 0 terminator
    pop rbx
    ret
```
```c tests
#include <stdlib.h>
char *dup_upper(const char *s);
int main(void) {
    char *p = dup_upper("Hello, World! abc-xyz");
    CHECK_STR(p, "HELLO, WORLD! ABC-XYZ");
    free(p);
    p = dup_upper("");
    CHECK_STR(p, "");
    free(p);
    p = dup_upper("{az}`AZ@");
    CHECK_STR(p, "{AZ}`AZ@");
    free(p);
    return CM_DONE();
}
```
- **L5–L6** `s` must survive both calls, so it goes in `rbx`, which is saved first. The single push also aligns the stack for the calls.
- **L7–L9** `strlen(s)` and `malloc(len + 1)`. The new pointer comes back in `rax`, and the loop doesn't call anything, so `rax` and `rcx` are safe there.
- **L11–L15** The unsigned range check of Module 2: `c − 'a'` ≤ 25 means lower case. The starter copied the string unchanged.
- **L16–L19** Store and advance; the `test` after the store means the terminating 0 is copied before the loop ends.
- **L20–L21** Restore `rbx`, return the buffer in `rax`. A production version would check for `NULL` after `malloc` (and return `NULL`).
:::

:::quiz single
C++ code declares `long sum_array(const long *, long);` and links with an assembly file that defines `sum_array`. The link fails with "undefined reference to `sum_array(long const*, long)`". Why?
- [ ] The assembly must be compiled with g++
- [x] C++ mangles the name (to something like `_Z9sum_arrayPKll`); the declaration needs `extern "C"` so that it refers to the plain symbol
- [ ] Assembly functions can't be called from C++
- [ ] The symbol needs a leading underscore
> C++ encodes parameter types into symbol names to support overloading. `extern "C"` turns that off for the declarations it encloses, matching the plain name the assembly defines.
:::

:::quiz single
An assembly file defines `.globl counter` / `counter: .quad 0` in `.data`. How does C access it?
- [ ] `#include "counter.s"`
- [x] `extern long counter;` and then use `counter` normally
- [ ] `long counter;` (a second definition)
- [ ] Only through a function call
> `extern` declares without defining; the linker resolves the reference to the assembly's global symbol. A second definition would produce a "multiple definition" error (or silently merge as a "common" symbol with old compilers).
:::

## 11.3 Inline assembly in C

GCC and Clang let you put assembly *inside* a C function with **extended asm**:

```c norun
__asm__ [volatile] ( "template"
                     : outputs           /* "=r"(var), "+r"(var), "=m"(var) ... */
                     : inputs            /* "r"(expr), "i"(constant), "m"(lvalue) ... */
                     : clobbers );       /* "cc", "memory", "rax", ... */
```

The compiler doesn't understand the template: it substitutes the operands (`%0`, `%1`, … in order: outputs first, then inputs) and pastes the text into its own assembly output. Everything it needs to know must be declared in the constraints:

| Constraint | Meaning |
|---|---|
| `r` | any general-purpose register |
| `a`, `b`, `c`, `d`, `S`, `D` | the specific register `rax`, `rbx`, `rcx`, `rdx`, `rsi`, `rdi` |
| `m` | a memory operand |
| `rm` | register or memory, compiler's choice |
| `i` / `n` | an immediate constant |
| `q` | a register with an 8-bit low part (`a`, `b`, `c`, `d` in 32-bit code; any in 64-bit) |
| `x` | an SSE register |
| `=` | output (write-only) |
| `+` | input and output (read-write) |
| `&` | early clobber: written before all inputs are read, so it can't share a register with an input |
| `0`, `1`, … | "same location as operand N" |

Clobbers: `"cc"` (the flags change; always assumed on x86, but harmless to state), `"memory"` (the asm reads or writes memory not listed as operands, so the compiler must not cache memory values in registers across it), and any register the template uses without declaring it as an operand.

`volatile` (`__asm__ volatile`) tells the compiler the asm has side effects: it must not delete it even if the outputs are unused, nor move it out of loops or merge identical copies. Use it for `rdtsc`, I/O, barriers; outputs-only computations don't need it.

By default the template is in **AT&T syntax** (`%%rax` for registers, operands reversed). Compile with `-masm=intel` (or put `.intel_syntax noprefix` … `.att_syntax prefix` inside the template) to write Intel syntax; the operand substitutions follow the chosen syntax. This course uses `// gcc-flags: -masm=intel` in C blocks.

```c
// gcc-flags: -masm=intel
#include <stdio.h>

static inline unsigned long bswap64(unsigned long x) {
    __asm__("bswap %0" : "+r"(x));                 /* x is read and written in one register */
    return x;
}

static inline unsigned long long rdtsc(void) {
    unsigned lo, hi;
    __asm__ volatile("rdtsc" : "=a"(lo), "=d"(hi)); /* results in eax and edx */
    return ((unsigned long long)hi << 32) | lo;
}

static inline int add_overflows(long a, long b, long *sum) {
    unsigned char ovf;
    __asm__("add %0, %2\n\tseto %1"
            : "=r"(*sum), "=q"(ovf)                 /* outputs: %0, %1 */
            : "r"(b), "0"(a)                        /* inputs: %2 = b, and a in the same place as %0 */
            : "cc");
    return ovf;
}

int main(void) {
    long s;
    printf("%#lx\n", bswap64(0x1122334455667788UL));
    int o = add_overflows(0x7fffffffffffffffL, 1, &s);
    printf("overflow %d, sum %ld\n", o, s);
    unsigned long long t0 = rdtsc(), t1 = rdtsc();
    printf("rdtsc advanced: %s\n", t1 > t0 ? "yes" : "no");
    return 0;
}
```

The common mistakes, all silent:

- **Forgetting a clobber.** If the template uses `rcx` without listing it, the compiler may have kept a live value there: corrupted silently.
- **`=` instead of `+`.** With `=r`, the compiler assumes the old value is dead and may hand the asm a register holding something else.
- **Missing early clobber.** If an output is written before the last input is read, mark it `=&r`, or the compiler may put both in the same register.
- **Forgetting `"memory"`** when the asm reads or writes memory through a pointer it was given in a register: the compiler may keep stale copies in registers.
- **Missing `volatile`** on an asm with side effects but unused outputs: the compiler deletes it.

Because of these traps, prefer **compiler intrinsics** (`__builtin_bswap64`, `__builtin_popcountl`, `<immintrin.h>`'s `_mm_add_ps`, `__rdtsc()`) when they exist: the compiler understands them, schedules them and allocates their registers. Reserve inline asm for instructions with no intrinsic, and write whole functions in `.s` files when the routine is substantial.

:::quiz single
What's wrong with `__asm__("mov rcx, %1\n\tshl %0, cl" : "=r"(x) : "r"(n));` (with `-masm=intel`)?
- [ ] Nothing
- [x] `x` should be `"+r"` (its old value is shifted, so it's an input too), and `rcx` must be listed as a clobber (or `n` given the constraint `"c"`)
- [ ] `shl` can't shift by `cl`
- [ ] Inline asm can't use `rcx`
> With `"=r"`, the compiler doesn't put the old `x` in `%0`, so the shift operates on garbage. And the template overwrites `rcx` without telling the compiler, which may have a live value there. The idiomatic form is `__asm__("shl %0, cl" : "+r"(x) : "c"(n));`.
:::

:::quiz multi
When is `volatile` needed on an inline `asm`?
- [x] For `rdtsc`, whose result changes every time although its inputs don't
- [x] For an asm with side effects whose outputs are never used (a fence, an I/O port write)
- [ ] For every asm that uses a register
- [ ] For `bswap` on a value that is used afterwards
> Without `volatile`, GCC treats the asm as a pure function of its inputs: it may delete it when the outputs are unused, hoist it out of loops, or merge two identical calls into one. That's fine for `bswap`, wrong for `rdtsc` or a memory barrier.
:::

:::quiz single
Why should you usually prefer `__builtin_popcountl(x)` (with `-mpopcnt`) over `__asm__("popcnt %0, %1" : "=r"(r) : "r"(x))`?
- [ ] The builtin is more accurate
- [x] The compiler understands the builtin: it can constant-fold it, schedule it, choose registers freely, and fall back to a software version on targets without `popcnt`
- [ ] Inline asm can't use `popcnt`
- [ ] The builtin avoids the function call overhead of inline asm
> Inline asm is opaque: the compiler can't optimise across it, and it hard-wires one instruction for one architecture. Builtins and intrinsics compile to the same instruction while staying visible to the optimiser.
:::

:::quiz multi
Which constraints and clobbers are needed for `__asm__("cpuid" : … )`, given that `cpuid` reads `eax` (and `ecx`) and writes `eax`, `ebx`, `ecx` and `edx`?
- [x] Outputs `"=a"(a), "=b"(b), "=c"(c), "=d"(d)`
- [x] Inputs `"a"(leaf), "c"(subleaf)` (or `"0"`/`"2"` to tie them to the outputs)
- [ ] No outputs: `cpuid` only reads registers
- [x] `volatile` if the result could vary between calls (it usually doesn't for a given leaf, but some leaves do)
- [ ] A `"memory"` clobber, because `cpuid` writes to memory
> Every register the instruction touches must be described: as an output, an input, or a clobber. `cpuid` doesn't access memory. This is exactly what `<cpuid.h>`'s `__cpuid` macro does.
:::

:::exercise Inline assembly: bswap and popcnt
This exercise is in **C**. Using GNU inline assembly (Intel syntax, enabled by the `gcc-flags` line), write:

- `unsigned long my_bswap(unsigned long x)` with the `bswap` instruction;
- `long my_popcount(unsigned long x)` with the `popcnt` instruction (destination first in Intel syntax).

Get the constraints right: `bswap` reads and writes its operand; `popcnt` writes its destination and reads its source.
```c starter
// gcc-flags: -masm=intel -mpopcnt
unsigned long my_bswap(unsigned long x) {
    __asm__("bswap %0" : "=r"(x));
    return x;
}
long my_popcount(unsigned long x) {
    long r = 0;
    __asm__("popcnt %1, %0" : "=r"(r) : "r"(x));
    return r;
}
```
```c solution
// gcc-flags: -masm=intel -mpopcnt
unsigned long my_bswap(unsigned long x) {
    __asm__("bswap %0" : "+r"(x));                 /* "+": x is both read and written */
    return x;
}
long my_popcount(unsigned long x) {
    long r;
    __asm__("popcnt %0, %1" : "=r"(r) : "rm"(x));  /* Intel order: destination, source */
    return r;
}
```
```c tests
int main(void) {
    CHECK_HEX(my_bswap(0x1122334455667788UL), 0x8877665544332211UL);
    CHECK_HEX(my_bswap(0xFF), 0xFF00000000000000UL);
    CHECK_INT(my_popcount(0), 0);
    CHECK_INT(my_popcount(0xFF00FF), 16);
    CHECK_INT(my_popcount(0xFFFFFFFFFFFFFFFFUL), 64);
    return CM_DONE();
}
```
- **L1** `-masm=intel` makes GCC emit (and substitute operands in) Intel syntax; `-mpopcnt` tells it the target supports `popcnt` (not strictly needed for inline asm, which GCC doesn't check, but documents the requirement).
- **L3** `"+r"(x)`: x goes into a register, `bswap` reverses it in place, and the result is written back to `x`. The starter's `"=r"` told GCC that the old value was irrelevant, so the register given to `bswap` didn't hold `x` at all.
- **L8** `popcnt %0, %1`: in Intel syntax the destination comes first. The starter wrote AT&T order (`%1, %0`), which assembles to `popcnt x, r`: it overwrote the input register with the count of the uninitialised `r`. `"rm"` lets GCC pass `x` in a register or straight from memory.
- In real code `__builtin_bswap64(x)` and `__builtin_popcountl(x)` produce the same instructions, and GCC can optimise around them.
:::

## 11.4 Top-level asm and mixing files

Besides inline asm inside functions, GCC accepts **top-level** `__asm__("…")` blocks outside any function: their text is pasted into the assembly file as is. That's a convenient way to put a whole assembly function into a C file (as Module 3's project did), but there are no operands or constraints: it's raw assembly that must follow the ABI on its own, and it must restore the assembler's syntax mode if it changes it (`.intel_syntax noprefix` … `.att_syntax prefix`, because GCC's own output is AT&T unless `-masm=intel`).

For anything substantial, keep assembly in its own `.s` (or `.S`, preprocessed) file and link it: `gcc main.c vec.s -o prog`. The `.S` form lets you share constants with C through `#include` and `#define`.

:::quiz single
What happens if a top-level `__asm__` block switches to `.intel_syntax noprefix` and doesn't switch back, in a file compiled without `-masm=intel`?
- [ ] Nothing: GCC resets the syntax automatically
- [x] GCC's own AT&T-syntax output that follows is assembled as Intel syntax, producing errors (or, worse, wrong code)
- [ ] The block is ignored
- [ ] Only the next function is affected
> GCC pastes the block's text into its output without interpreting it. The assembler's syntax mode stays switched until something switches it back, so every block that changes the mode must restore it.
:::

## 11.5 Callbacks on ARM64 and RISC-V

The same rules apply on the other architectures: arguments in `x0`–`x7` / `a0`–`a7`, a call through a register with `blr x` / `jalr reg`, and values that must survive a call in callee-saved registers.

:::exercise ARM64: map and sum with a callback
Write `long map_sum(const long *a, long n, long (*f)(long))` in ARM64: return `f(a[0]) + … + f(a[n−1])`. Call the function pointer with `blr`. Keep everything that must survive the calls (the pointer, the count, `f`, the running sum) in callee-saved registers `x19`–`x22`, and save them (and `x29`, `x30`) in the prologue.
```arm64 starter
    .text
    .globl map_sum
map_sum:
    stp x29, x30, [sp, -48]!
    mov x29, sp
    stp x19, x20, [sp, 16]
    stp x21, x22, [sp, 32]
    mov x19, x0
    mov x20, x1
    mov x21, x2
    mov x22, 0
    cmp x20, 0
    b.le 2f
1:  ldr x0, [x19], 8
    add x22, x22, x0
    blr x21
    subs x20, x20, 1
    b.ne 1b
2:  mov x0, x22
    ldp x21, x22, [sp, 32]
    ldp x19, x20, [sp, 16]
    ldp x29, x30, [sp], 48
    ret
```
```arm64 solution
    .text
    .globl map_sum
map_sum:
    stp x29, x30, [sp, -48]!
    mov x29, sp
    stp x19, x20, [sp, 16]
    stp x21, x22, [sp, 32]
    mov x19, x0                // pointer to the current element
    mov x20, x1                // elements left
    mov x21, x2                // f
    mov x22, 0                 // sum
    cmp x20, 0
    b.le 2f
1:  ldr x0, [x19], 8           // argument: *a, then a++
    blr x21                    // x0 = f(*a)
    add x22, x22, x0
    subs x20, x20, 1
    b.ne 1b
2:  mov x0, x22
    ldp x21, x22, [sp, 32]
    ldp x19, x20, [sp, 16]
    ldp x29, x30, [sp], 48
    ret
```
```c tests
static long sq(long x) { return x * x; }
static long neg(long x) { return -x; }
long map_sum(const long *a, long n, long (*f)(long));
int main(void) {
    long a[5] = {1, 2, 3, 4, 5};
    CHECK_INT(map_sum(a, 5, sq), 55);
    CHECK_INT(map_sum(a, 3, neg), -6);
    CHECK_INT(map_sum(a, 0, sq), 0);
    return CM_DONE();
}
```
- **L4–L7** A 48-byte frame (a multiple of 16) holds `x29`/`x30` and the four callee-saved registers. Without saving `x30`, the `blr` would overwrite the return address and the final `ret` would jump back into the loop.
- **L8–L11** Everything the loop needs across calls moves into `x19`–`x22`; caller-saved registers such as `x1`–`x3` could be destroyed by `f`.
- **L12–L13** Nothing to do for `n ≤ 0`.
- **L14–L18** Load `a[i]` straight into the argument register `x0` (post-indexed, advancing the pointer), call `f`, then accumulate its *result*, which comes back in `x0`. The starter added `x0` before the call, i.e. the element itself: it returned 15 instead of 55 for `sq`.
- **L19–L23** Return the sum and restore the saved registers in reverse.
:::

:::exercise RISC-V: map and sum with a callback
Write the same `map_sum(a, n, f)` in RISC-V: return the sum of `f(a[i])`. Call through the register with `jalr ra, 0(s2)` (or the pseudo-instruction `jalr s2`). The tests pass a function `square` written in RISC-V.
```riscv starter
    .globl map_sum
    .text
map_sum:
    addi sp, sp, -16
    sd ra, 8(sp)
    mv t5, a0
    mv t6, a1
    li t3, 0
    blez t6, 2f
1:  ld a0, 0(t5)
    jalr a2
    add t3, t3, a0
    addi t5, t5, 8
    addi t6, t6, -1
    bnez t6, 1b
2:  mv a0, t3
    ld ra, 8(sp)
    addi sp, sp, 16
    ret
```
```riscv solution
    .globl map_sum
    .text
map_sum:
    addi sp, sp, -48
    sd ra, 40(sp)
    sd s0, 32(sp)
    sd s1, 24(sp)
    sd s2, 16(sp)
    sd s3, 8(sp)
    mv s0, a0              # pointer
    mv s1, a1              # elements left
    mv s2, a2              # f
    li s3, 0               # sum
    blez s1, 2f
1:  ld a0, 0(s0)           # argument: *a
    jalr s2                # a0 = f(*a); ra = return address
    add s3, s3, a0
    addi s0, s0, 8
    addi s1, s1, -1
    bnez s1, 1b
2:  mv a0, s3
    ld ra, 40(sp)
    ld s0, 32(sp)
    ld s1, 24(sp)
    ld s2, 16(sp)
    ld s3, 8(sp)
    addi sp, sp, 48
    ret
```
```riscv tests
    .globl tests
    .text
square:                    # the callback: a0 = a0 * a0 (it also trashes t registers on purpose)
    mul a0, a0, a0
    li t3, -1
    li t4, -1
    ret
tests:
    addi sp, sp, -16
    sd ra, 8(sp)
    la a0, data
    li a1, 4
    la a2, square
    call map_sum
    CHECK_EQ a0, 30, "map_sum(1..4, square) == 30"
    la a0, data
    li a1, 0
    la a2, square
    call map_sum
    CHECK_EQ a0, 0, "map_sum with n = 0"
    ld ra, 8(sp)
    addi sp, sp, 16
    ret
    .data
    .balign 8
data: .dword 1, 2, 3, 4
```
- **L4–L9** A 48-byte frame saves `ra` (the `jalr` overwrites it) and four callee-saved registers.
- **L10–L13** The loop state lives in `s0`–`s3`. The starter saved `ra` but kept the sum in `t3` and `f` in `a2`, all caller-saved: the test's `square` deliberately overwrites `t3` (so the sum was ruined), and nothing guarantees `a2` survives either.
- **L14** `blez` handles `n ≤ 0`.
- **L15–L20** Load the element into `a0`, call `f` through `s2` (`jalr s2` means `jalr ra, 0(s2)`), accumulate, advance.
- **L21–L28** Return the sum, restore, release the frame.
:::

:::quiz single
A RISC-V function calls a callback with `jalr s2` in a loop. Which register must it have saved in its prologue for the final `ret` to work?
- [ ] `s2`
- [x] `ra`
- [ ] `a0`
- [ ] `sp`
> `jalr s2` (= `jalr ra, 0(s2)`) writes the return address into `ra`, destroying the function's own return address. It must save `ra` on entry and restore it before `ret` (it must also save `s2` if it uses it, since `s2` is callee-saved, but that's for its caller's sake, not for the `ret`).
:::

## 11.6 Jumping out of a function: setjmp and longjmp

Sometimes an error is found ten calls deep, and you want to go straight back to the top. C++ has exceptions. C has `setjmp` and `longjmp`, and they look like magic until you see that they are about thirty simple instructions.

What does "being at this place in the program" consist of? By the calling convention, a caller may rely on eight things after a call: the six callee-saved registers, `rsp`, and the address to continue at. (The control bits of the floating-point unit are preserved too, but few programs ever change them.) So:

- **`setjmp(buf)`** stores those eight values in `buf` and returns 0.
- **`longjmp(buf, v)`** loads them back and jumps to the saved address, with `v` in `eax`. To the program it looks as if `setjmp` had returned *a second time*, now with `v`.

The function that called `setjmp` must still be running. If it has returned, its stack frame is gone and the saved `rsp` points at rubbish.

:::exercise Write your own setjmp
Write `int save_point(long buf[8])` and `void go_back(long buf[8], int v)` in x86-64. They work as described above. If `v` is 0, `save_point` must appear to return 1, so that the caller can tell the two cases apart (the C library does the same).
:::hint
On entry to `save_point`, the return address is at `[rsp]`. After its `ret`, the caller's `rsp` will be `rsp + 8`, so that is the value to save.
:::
```asm starter
    .intel_syntax noprefix
    .text
    .globl save_point, go_back
save_point:
    mov qword ptr [rdi], rbx
    mov qword ptr [rdi + 8], rbp
    mov qword ptr [rdi + 48], rsp
    mov rax, qword ptr [rsp]
    mov qword ptr [rdi + 56], rax
    xor eax, eax
    ret
go_back:
    mov rbx, qword ptr [rdi]
    mov rbp, qword ptr [rdi + 8]
    mov eax, esi
    mov rsp, qword ptr [rdi + 48]
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl save_point, go_back
save_point:
    mov qword ptr [rdi], rbx            # the six callee-saved registers
    mov qword ptr [rdi + 8], rbp
    mov qword ptr [rdi + 16], r12
    mov qword ptr [rdi + 24], r13
    mov qword ptr [rdi + 32], r14
    mov qword ptr [rdi + 40], r15
    lea rax, [rsp + 8]                  # rsp as the caller will see it
    mov qword ptr [rdi + 48], rax
    mov rax, qword ptr [rsp]            # where to continue
    mov qword ptr [rdi + 56], rax
    xor eax, eax                        # the first return gives 0
    ret
go_back:
    mov eax, esi
    test eax, eax
    jnz 1f
    inc eax                             # never return 0 the second time
1:  mov rbx, qword ptr [rdi]
    mov rbp, qword ptr [rdi + 8]
    mov r12, qword ptr [rdi + 16]
    mov r13, qword ptr [rdi + 24]
    mov r14, qword ptr [rdi + 32]
    mov r15, qword ptr [rdi + 40]
    mov rsp, qword ptr [rdi + 48]       # drop every frame in between
    jmp qword ptr [rdi + 56]            # "return" from save_point again
```
```c tests
int save_point(long buf[8]) __attribute__((returns_twice));
void go_back(long buf[8], int v);
static long buf[8];
static __attribute__((noinline)) void deep(int n, int v) {
    if (n == 0) { go_back(buf, v); return; }
    deep(n - 1, v);
    __asm__ volatile("" ::: "memory");
}
static __attribute__((noinline)) int attempt(int v) {
    volatile int visits = 0;
    int r = save_point(buf);
    visits++;
    if (r == 0) deep(10, v);
    return r * 10 + visits;
}
int main(void) {
    CHECK_INT(attempt(4), 42);
    CHECK_INT(attempt(0), 12);
    CHECK_INT(attempt(-1), -8);
    long total = 0;
    for (int i = 1; i <= 100; i++) total += attempt(i);
    CHECK_INT(total, 50700);
    return CM_DONE();
}
```
- **L5–L10** Everything a function must preserve is exactly what has to be saved. The caller-saved registers may be lost across any call, so nobody misses them.
- **L11–L14** `[rsp]` holds the return address now. After `ret`, `rsp` is 8 higher, and `go_back` has to recreate that state.
- **L18–L21** `inc` turns a 0 into 1.
- **L28–L29** Setting `rsp` abandons all the frames above in one move, and `jmp` completes the second return. The starter forgot 0 → 1 and `r12`–`r15`, which is the dangerous kind of bug: it works until a caller happens to use them.
:::

## 11.7 Two functions that take turns: coroutines

Go one step further. If saving eight values lets you return to a place, then *swapping* two such sets lets two functions take turns, each with its own stack. That is a **coroutine**. Python generators, Go's goroutines and the kernel's own thread switch all rest on this idea.

Pushing the callee-saved registers makes the switch very short, since the return address is already on the stack:

```asm norun
# void switch_to(void **save_rsp, void *load_rsp)
switch_to:
    push rbx
    push rbp
    push r12
    push r13
    push r14
    push r15
    mov qword ptr [rdi], rsp      # leave my stack here
    mov rsp, rsi                  # continue on the other stack
    pop r15
    pop r14
    pop r13
    pop r12
    pop rbp
    pop rbx
    ret                           # returns into the OTHER function
```

Read the last line twice. The function was called by A and returns to B, because `ret` pops whatever stack `rsp` points to. B once called `switch_to` too, and for B that call returns now.

To start a new coroutine, prepare a stack that looks as if it had just called `switch_to`: six dummy register values, with the address of the start function above them.

:::quiz multi
Why does `switch_to` save only six registers, and not all sixteen?
- [x] To the compiler it is an ordinary call, so the caller has already given up the caller-saved registers
- [ ] The processor saves the others automatically
- [x] `rsp` is saved as well, through the pointer in `rdi`
- [ ] The other registers are always zero at that point
> An interrupt can strike between any two instructions, so a kernel must save everything. A coroutine switch happens only at a call, where the convention has already done half the work. That is why it takes a few nanoseconds.
:::

## This module on one page

- Assembly that calls C: arguments in registers, `al` = number of vector arguments for variadic functions, stack aligned, `call name@PLT`.
- C that calls assembly: `.globl name`, a prototype in C, and keep the callee-saved registers.
- **Inline assembly** is a contract: outputs, inputs, and everything else you change (the clobbers).
- If you can use an **intrinsic**, do. The compiler understands it and can optimise around it.
- `setjmp`, coroutines and threads all come down to saving the callee-saved registers and `rsp`.

**Common mistakes**

| Mistake | Remedy |
|---|---|
| The compiler "removes" your inline assembly | it has no used output: add `volatile`, or give it an output |
| Wrong results only with `-O2` | a missing clobber: `"memory"`, `"cc"` or a register |
| A crash in a C callback | `rsp` wasn't aligned when you called it |
| `int` arguments with rubbish in the upper half | only the low 32 bits are defined: sign-extend yourself |

## Challenge questions

1. **A wrong prototype.** C declares `int checksum(const char *buf, long n);` but the assembly returns a 64-bit sum in `rax` (for example 5 000 000 000). What does the caller see, and what if the declaration says `long` but the assembly only writes `eax` with `mov eax, …` (and the sum is negative)?

:::answer Answer
With `int` declared, the caller uses only `eax`: 5 000 000 000 = 0x12A05F200, so it sees 0x2A05F200 = 705 032 704. If it then assigns the result to a `long`, it sign-extends `eax` (`cdqe`/`movsxd`), still 705 032 704. The compiler can't detect the mismatch: the prototype is all it knows.

With `long` declared and `mov eax, -5` in the assembly, the 32-bit write zero-extends: `rax` = 0x00000000FFFFFFFB = 4 294 967 291, and the caller uses all of `rax`. The fix is to make the assembly produce exactly what the prototype promises: `movsxd rax, eax` (or `cdqe`) before returning a negative `int` as a `long`, or declare `int` and return `eax`. Keeping a header with the prototypes next to the `.s` file, and testing from C, is the defence.
:::

2. **The memory clobber.** Why does `__asm__ volatile("" ::: "memory");` (an empty template!) matter, and what does it not do?

:::answer Answer
It's a **compiler barrier**: the `"memory"` clobber tells GCC that the (empty) asm may read or write any memory, so GCC must write back values it was keeping in registers before it, and reload memory values after it, and it can't move memory accesses across it. It's used to stop the compiler from reordering or caching memory accesses: in hand-written synchronisation, around code that is timed, or to make sure a store to a buffer that's about to be wiped (a key) isn't optimised away.

What it does **not** do is emit any instruction: the *processor* can still reorder memory operations as its memory model allows. For ordering between threads you need a real fence (`mfence`, `lock`-prefixed instructions, ARM64 `dmb`, RISC-V `fence`) or C11 atomics, which combine both barriers (Module 21).
:::

3. **Who aligns the stack for a callback?** `qsort` calls your assembly comparator. Must the comparator align the stack? Under what condition?

:::answer Answer
`qsort` is ABI-conforming C code, so when it calls the comparator, `rsp` was 16-byte aligned before its `call`, and at the comparator's entry `rsp ≡ 8 (mod 16)`, as for any function. A **leaf** comparator (like `cmp_long`) never calls anything and needs no alignment work. If the comparator itself calls a function (`strcmp` to compare strings, say), it must realign before that call (one push or an 8-byte `sub rsp`), like any non-leaf function. The rule doesn't depend on who calls you: every function may assume the ABI's state at entry and must establish it at each call it makes.
:::

## Plan your project: a vector library in assembly

Write a growable array of `long` in x86-64 assembly, used from C:

```c norun
struct vec { long *data; long len; long cap; };
struct vec *vec_new(void);                    /* empty vector, capacity 4 */
int  vec_push(struct vec *v, long x);         /* append; double the capacity when full; 0 on success, -1 if realloc fails */
long vec_get(const struct vec *v, long i);    /* element i (no bounds check) */
long vec_sum(const struct vec *v);
void vec_free(struct vec *v);
```

**Design decisions**

- *Layout*: the structure is 24 bytes; offsets 0 (`data`), 8 (`len`), 16 (`cap`). Define them with `.equ` so the assembly reads like C.
- *Allocation*: `vec_new` calls `malloc(24)` for the header and `malloc(4 * 8)` for the data; `vec_push` calls `realloc(data, 2 * cap * 8)` when `len == cap`, and only updates `data` and `cap` if `realloc` succeeds (on failure the old block is still valid).
- *Callee-saved registers* hold `v` and `x` across the `realloc` call.
- *Testing from C*: push 1 … 1000, check the length, a few elements and the sum (500 500), and that the capacity grew to 1024.
- *Mixing*: for this page, the assembly goes in a top-level `__asm__` block of the C file; on your machine, put it in `vec.s` and link with `gcc main.c vec.s`.

**Milestones**: (1) `vec_new` and `vec_free`; (2) `vec_push` without growth; (3) growth with `realloc`; (4) `vec_get` and `vec_sum`; (5) the C test program.

**Extensions**: `vec_pop`; a bounds-checked `vec_get` returning an error code; `vec_sort` calling `qsort` with Module 11's `cmp_long`; run the test under Valgrind to check for leaks.

:::answer Full solution with line-by-line explanation
```c
#include <stdio.h>
#include <stdlib.h>

struct vec { long *data; long len; long cap; };
struct vec *vec_new(void);
int vec_push(struct vec *v, long x);
long vec_get(const struct vec *v, long i);
long vec_sum(const struct vec *v);
void vec_free(struct vec *v);

__asm__(
".intel_syntax noprefix\n"
"    .equ V_DATA, 0\n"
"    .equ V_LEN, 8\n"
"    .equ V_CAP, 16\n"
"    .text\n"
"    .globl vec_new, vec_push, vec_get, vec_sum, vec_free\n"
"vec_new:\n"
"    push rbx\n"
"    mov edi, 24\n"
"    call malloc@PLT\n"                 /* the header */
"    test rax, rax\n"
"    jz 1f\n"
"    mov rbx, rax\n"
"    mov edi, 32\n"
"    call malloc@PLT\n"                 /* room for 4 elements */
"    mov qword ptr [rbx + V_DATA], rax\n"
"    mov qword ptr [rbx + V_LEN], 0\n"
"    mov qword ptr [rbx + V_CAP], 4\n"
"    mov rax, rbx\n"
"1:  pop rbx\n"
"    ret\n"
"vec_push:\n"
"    push rbx\n"
"    push r12\n"
"    sub rsp, 8\n"
"    mov rbx, rdi\n"                    /* v */
"    mov r12, rsi\n"                    /* x */
"    mov rax, qword ptr [rbx + V_LEN]\n"
"    cmp rax, qword ptr [rbx + V_CAP]\n"
"    jb 2f\n"                           /* room left: no growth */
"    mov rdi, qword ptr [rbx + V_DATA]\n"
"    mov rsi, qword ptr [rbx + V_CAP]\n"
"    shl rsi, 4\n"                      /* new size in bytes = 2 * cap * 8 */
"    call realloc@PLT\n"
"    test rax, rax\n"
"    jz 3f\n"                           /* failure: the old block is untouched */
"    mov qword ptr [rbx + V_DATA], rax\n"
"    shl qword ptr [rbx + V_CAP], 1\n"  /* cap *= 2 */
"2:  mov rax, qword ptr [rbx + V_LEN]\n"
"    mov rcx, qword ptr [rbx + V_DATA]\n"
"    mov qword ptr [rcx + rax*8], r12\n"
"    inc rax\n"
"    mov qword ptr [rbx + V_LEN], rax\n"
"    xor eax, eax\n"
"    jmp 4f\n"
"3:  mov eax, -1\n"
"4:  add rsp, 8\n"
"    pop r12\n"
"    pop rbx\n"
"    ret\n"
"vec_get:\n"
"    mov rax, qword ptr [rdi + V_DATA]\n"
"    mov rax, qword ptr [rax + rsi*8]\n"
"    ret\n"
"vec_sum:\n"
"    mov rcx, qword ptr [rdi + V_DATA]\n"
"    mov rdx, qword ptr [rdi + V_LEN]\n"
"    xor eax, eax\n"
"    test rdx, rdx\n"
"    jz 6f\n"
"5:  add rax, qword ptr [rcx]\n"
"    add rcx, 8\n"
"    dec rdx\n"
"    jnz 5b\n"
"6:  ret\n"
"vec_free:\n"
"    push rbx\n"
"    mov rbx, rdi\n"
"    mov rdi, qword ptr [rbx + V_DATA]\n"
"    call free@PLT\n"
"    mov rdi, rbx\n"
"    call free@PLT\n"
"    pop rbx\n"
"    ret\n"
".att_syntax prefix\n");

int main(void) {
    struct vec *v = vec_new();
    for (long i = 1; i <= 1000; i++)
        if (vec_push(v, i) != 0) { puts("out of memory"); return 1; }
    printf("len %ld, cap %ld\n", v->len, v->cap);
    printf("v[0] = %ld, v[499] = %ld, v[999] = %ld\n", vec_get(v, 0), vec_get(v, 499), vec_get(v, 999));
    printf("sum = %ld\n", vec_sum(v));
    vec_free(v);
    return 0;
}
```

- **L4–L9** The C side: the structure (24 bytes, matching the assembly offsets) and the prototypes. They are the contract the assembly must honour.
- **L11–L17** A top-level asm block in Intel syntax; the offsets as `.equ` constants; one `.globl` line exports all five functions.
- **L18–L32** `vec_new`: one push aligns the stack for both `malloc` calls and saves `rbx`, which holds the header across the second call. If the first `malloc` fails, `rax` = 0 is returned as `NULL`. (A complete version would also check the second allocation.)
- **L33–L38** `vec_push` saves two callee-saved registers and aligns the stack (2 pushes + 8 = 24 bytes, plus the return address = 32), then keeps `v` and `x` in them: both are needed after `realloc`.
- **L39–L41** If `len < cap` (unsigned), there's room: skip the growth.
- **L42–L49** Grow: `realloc(data, cap * 16)` doubles the byte size (`cap * 8 * 2` = `cap << 4`). Only on success are `data` and `cap` updated; `shl qword ptr [rbx + V_CAP], 1` doubles `cap` in memory. On failure, return −1 and leave the vector unchanged: the old block is still valid and owned by `v`.
- **L50–L55** Store `x` at `data[len]`, increment `len`, return 0.
- **L56–L61** The common epilogue.
- **L62–L65** `vec_get`: two dependent loads, no bounds check (like C's `[]`).
- **L66–L76** `vec_sum` walks the array with a pointer.
- **L77–L85** `vec_free` frees the data, then the header. `rbx` keeps the header pointer across the first `free`; the push also aligns the stack.
- **L86** Restore AT&T syntax for the rest of the file GCC generates.
- **L88–L97** The C test program uses the library like any C library.

Output:

```text
len 1000, cap 1024
v[0] = 1, v[499] = 500, v[999] = 1000
sum = 500500
```

The capacity went 4 → 8 → … → 1024 in 8 doublings, so 1000 pushes caused only 8 `realloc` calls: amortised constant time per push, the same strategy as C++'s `std::vector` and Python's lists.
:::

## Five books, one chapter

:::merge
all: Real assembly lives inside larger programs. Follow the convention exactly, tell the compiler the truth, and keep the assembly part small.
csapp | contributes nonlocal jumps: `setjmp`, built from saved registers (section 11.6 here).
hyde | calls the C library from the first chapter on, and covers functions as parameters.
kusswurm | pairs *every* assembly function in the book with a C++ caller, a habit worth copying.
armsmith | covers inline assembly and library calls on ARM64.
differ: Microsoft's 64-bit compiler has no inline assembly, so Hyde and Kusswurm use separate files. GCC has it, and Smith uses it. A separate file works everywhere.
:::

**Further reading on this topic**

:::books
duntemann | Chapter 12 | Heading out to C: the C library from NASM
agner | Manual 2, the chapters on inline assembly and intrinsics | When to use which
:::
