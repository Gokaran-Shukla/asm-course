---
title: "Macros, Directives, AT&T Syntax and NASM"
part: Part III · Tools and Techniques
focus: ★★ Advanced
time: 10 h
summary: The assembler as a programming language. GNU as directives - sections and section flags, data directives, alignment, symbols and their binding and type, the location counter and computed lengths, constants with .equ and .set, assembly-time expressions and conditionals; repetition with .rept, .irp and .irpc; macros with parameters, defaults, varargs and unique labels; .include and .incbin; push/pop of sections; CFI directives for unwinding; the C preprocessor in .S files. AT&T syntax in full, so you can read compiler output and other people's code. NASM - its syntax, macros and output formats, with a side-by-side translation table. Project - a self-registering unit-test framework built from macros and a custom section.
tag: Let the assembler do the boring work: constants, tables, macros, and reading the other syntaxes.
first: 1,2,4,6,9
---

Up to now the assembler has been a translator from mnemonics to bytes. It is also a small programming language that runs *at assembly time*: it evaluates expressions, repeats and conditionally includes text, expands macros, and lays out sections the linker will combine. This module covers that language for GNU as, teaches AT&T syntax fully (the default syntax of GNU tools, of compiler output and of most Linux kernel and glibc code), and introduces NASM, the other assembler you'll meet often.

:::start
plain: The assembler is a clerk who can also calculate, repeat and fill in forms *before* the program runs. A **macro** is a form with blanks: you write it once, then fill in the blanks wherever you need it. None of this costs any time when the program runs.
can: compute sizes and offsets instead of typing numbers
can: write a macro with parameters and private labels
can: read AT&T and NASM code when you meet it
words: directive, macro, label, symbol, assembler, immediate, idiom
:::

## 17.1 Sections and data directives

A section is a named stream of bytes with attributes; the linker concatenates sections with the same name from all object files and the loader maps them with permissions.

| Directive | Section | Permissions | Typical contents |
|---|---|---|---|
| `.text` | `.text` | read + execute | code |
| `.data` | `.data` | read + write | initialised variables |
| `.section .rodata` | `.rodata` | read | constants, strings, jump tables |
| `.bss` | `.bss` | read + write, no file space | zero-initialised variables |
| `.section name, "flags", @type` | any name | from flags: `a` allocatable, `w` writable, `x` executable, `M` mergeable, `S` strings | custom sections (Module 22) |

Data directives emit bytes into the current section:

| Directive | Emits |
|---|---|
| `.byte 1, 2, 'A'` | 1 byte each |
| `.word` / `.short` (2), `.long` / `.int` (4), `.quad` (8) | integers, little-endian |
| `.float 1.5`, `.double 2.5` | IEEE 754 values |
| `.ascii "ab"` | the characters, no terminator |
| `.asciz "ab"` / `.string "ab"` | the characters plus a zero byte |
| `.zero 64` / `.skip 64, 0xFF` | 64 bytes of 0 (or of the fill value) |
| `.balign 16` / `.p2align 4` | pad to a 16-byte boundary (code sections pad with `nop`s) |
| `.incbin "file.bin"` | the raw contents of a file |

**Symbols** have a binding and a type: `.globl f` (visible to the linker), `.local`, `.weak f` (may be overridden by a strong definition; an undefined weak symbol resolves to 0), `.type f, @function` and `.size f, . - f` (used by debuggers, profilers and `objdump`), `.hidden f` (global within the shared library, not exported).

:::quiz single
A program declares `big: .zero 1048576` in `.bss`. How much does this add to the size of the executable file?
- [x] almost nothing: `.bss` records only its size, and the loader provides zero-filled pages
- [ ] 1 MiB
- [ ] 1 MiB, but compressed
- [ ] it depends on the optimisation level
> `.bss` has type NOBITS: the file stores its size, not its contents. The same array in `.data` (or `.rodata`) would add 1 MiB to the file.
:::

:::quiz multi
Which statements about `.weak` symbols are true?
- [x] a strong definition elsewhere takes precedence over a weak one, without a "multiple definition" error
- [x] an undefined weak symbol resolves to address 0 instead of causing a link error
- [ ] a weak symbol is never visible outside its object file
- [ ] `.weak` makes a function run in a separate thread
> Weak symbols provide overridable defaults (glibc uses them so applications can replace `malloc` hooks) and optional features (`if (&optional_fn) optional_fn();`).
:::

## 17.2 The location counter, constants and expressions

`.` is the **location counter**: the current offset in the current section. Assembly-time arithmetic on it computes sizes:

```asm norun
msg:    .ascii "Hello\n"
        .equ msglen, . - msg      # 6: computed by the assembler, no instruction executed
```

`.equ name, expr` (or `name = expr`) defines a constant; `.set` does the same but may be redefined, which makes it a variable of the assembly-time language. Expressions support `+ - * / % << >> & | ^ ~ !`, comparisons and parentheses on integers. Two rules:

- the difference of two labels **in the same section** is a constant; anything else involving a label (e.g. `msg + 4`) is a *relocatable* value, resolved by the linker;
- expressions are evaluated with 64-bit integer arithmetic at assembly time; they have nothing to do with the run-time flags or registers.

**Conditional assembly**: `.if expr` / `.elseif` / `.else` / `.endif`, `.ifdef sym`, `.ifndef`, `.ifc str1, str2` (compare strings, useful inside macros), `.err` and `.error "msg"` to stop assembly with a message.

:::quiz single
What value does `len` get?
```asm norun
s:   .asciz "abc"
     .byte 10
     .equ len, . - s
```
- [ ] 3
- [ ] 4
- [x] 5
- [ ] it's a relocation, not a constant
> `.asciz` emits 4 bytes ("abc" plus the terminator) and `.byte` one more: the location counter is 5 bytes past `s`. Both labels are in the same section, so the difference is a constant.
:::

:::exercise A computed length
Write `long greeting(const char **p)` in x86-64: store the address of the string `Hello, world!` in `*p` and return its length (13, without any terminator), computed by the assembler from the location counter, not counted at run time.
```asm starter
    .intel_syntax noprefix
    .section .rodata
msg:    .asciz "Hello, world!"
        .equ msglen, . - msg
    .text
    .globl greeting
greeting:
    lea rax, [rip + msg]
    mov qword ptr [rdi], rax
    mov eax, msglen
    ret
```
```asm solution
    .intel_syntax noprefix
    .section .rodata
msg:    .ascii "Hello, world!"
        .equ msglen, . - msg          # 13: the location counter minus the start
        .byte 0                       # a terminator after the measured part, for C callers
    .text
    .globl greeting
greeting:
    lea rax, [rip + msg]
    mov qword ptr [rdi], rax          # *p = msg
    mov eax, msglen                   # an immediate: the assembler computed it
    ret
```
```c tests
#include <string.h>
long greeting(const char **p);
int main(void) {
    const char *s = 0;
    long n = greeting(&s);
    CHECK_INT(n, 13);
    CHECK_STR(s, "Hello, world!");
    CHECK_INT((long)strlen(s), n);
    return CM_DONE();
}
```
- **L3–L4** `.ascii` emits the 13 characters without a terminator, so `. − msg` right after it is exactly 13. The starter used `.asciz` before measuring: the length included the zero byte (14).
- **L5** The terminator is emitted *after* the measurement, so the string is still a valid C string.
- **L11** `msglen` is a constant at assembly time: `mov eax, 13` in the machine code. Press **Machine code** to see the immediate.
:::

## 17.3 Repetition: .rept, .irp, .irpc

| Directive | Expands to |
|---|---|
| `.rept 4` … `.endr` | the body 4 times |
| `.irp r, rbx, r12, r13` … `.endr` | the body once per value, with `\r` replaced |
| `.irpc c, 0123` … `.endr` | the body once per character |

Combined with `.set`, `.rept` generates tables at assembly time:

```asm norun
        .set i, 0
squares:
        .rept 16
        .long i * i
        .set i, i + 1
        .endr
```

:::exercise A generated lookup table
Write `int nibble_pop(int x)` in x86-64: the number of 1 bits in the low 4 bits of `x`, by looking it up in a 16-entry byte table. Generate the table with `.rept` and `.set` and an assembly-time expression; don't write the 16 values by hand.
```asm starter
    .intel_syntax noprefix
    .section .rodata
    .set i, 0
tab:
    .rept 16
    .byte (i & 1) + ((i >> 1) & 1) + ((i >> 2) & 1) + ((i >> 3) & 1)
    .endr
    .text
    .globl nibble_pop
nibble_pop:
    and edi, 15
    lea rax, [rip + tab]
    movzx eax, byte ptr [rax + rdi]
    ret
```
```asm solution
    .intel_syntax noprefix
    .section .rodata
    .set i, 0                                 # assembly-time variable
tab:
    .rept 16
    .byte (i & 1) + ((i >> 1) & 1) + ((i >> 2) & 1) + ((i >> 3) & 1)
    .set i, i + 1                             # next entry
    .endr
    .text
    .globl nibble_pop
nibble_pop:
    and edi, 15                               # low nibble; also zero-extends into rdi
    lea rax, [rip + tab]
    movzx eax, byte ptr [rax + rdi]
    ret
```
```c tests
int nibble_pop(int x);
int main(void) {
    CHECK_INT(nibble_pop(0), 0);
    CHECK_INT(nibble_pop(1), 1);
    CHECK_INT(nibble_pop(6), 2);
    CHECK_INT(nibble_pop(7), 3);
    CHECK_INT(nibble_pop(15), 4);
    CHECK_INT(nibble_pop(0x1F8), 1);
    return CM_DONE();
}
```
- **L3** `.set i, 0` creates an assembly-time variable.
- **L5–L8** The body is repeated 16 times; each copy emits the popcount of the current `i` (computed by the assembler) and increments `i`. The starter didn't increment it: all 16 bytes were popcount(0) = 0.
- **L12** `and edi, 15` keeps the low nibble and, as a 32-bit operation, clears the upper half of `rdi`, so it can be used as an index.
- Check the generated bytes with **Machine code** or `objdump -s -j .rodata`: `00 01 01 02 01 02 02 03 01 02 02 03 02 03 03 04`.
:::

:::quiz single
How many bytes does this emit?
```asm norun
    .irp r, 1, 2, 3
    .rept \r
    .byte \r
    .endr
    .endr
```
- [ ] 3
- [x] 6
- [ ] 9
- [ ] 27
> For r = 1, 2, 3 the inner `.rept` emits r bytes: 1 + 2 + 3 = 6 bytes (01 02 02 03 03 03).
:::

## 17.4 Macros

```asm norun
    .macro SAVE regs:vararg
    .irp r, \regs
    push \r
    .endr
    .endm

    .macro ADDI dst, src, imm=1      # imm defaults to 1
    lea \dst, [\src + \imm]
    .endm
```

- Parameters are referenced as `\name`; `name=default` gives a default; `name:req` makes it required; `name:vararg` collects the rest of the arguments.
- `\@` expands to a counter that's different in every expansion: labels like `.Lskip\@` stay unique when the macro is used several times. Numeric local labels (`1:` with `1f`) also work inside macros.
- `\()` separates a parameter name from following text: `\name\()_end`.
- Macro names are **case-insensitive** and are checked before instruction names: a macro named `TEST` replaces the `test` instruction everywhere after its definition. Prefer distinctive names.
- `.exitm` leaves a macro early; `.purgem name` deletes it.

Macros are textual: arguments are substituted as text and the result is assembled. That makes them powerful and easy to misuse, exactly like C preprocessor macros. The classic bug is a macro that uses a scratch register its caller passes as an argument; the project shows one.

:::exercise The maximum of three with a macro
Write `long max3(long a, long b, long c)` in x86-64 using a macro `MAX dst, src` that sets `dst = max(dst, src)` (signed) with `cmp` and a conditional move. Call the macro twice.
```asm starter
    .intel_syntax noprefix
    .macro MAX dst, src
    cmp \dst, \src
    cmovg \dst, \src
    .endm
    .text
    .globl max3
max3:
    mov rax, rdi
    MAX rax, rsi
    MAX rax, rdx
    ret
```
```asm solution
    .intel_syntax noprefix
    .macro MAX dst, src
    cmp \dst, \src                # flags from dst - src
    cmovl \dst, \src              # dst < src (signed): take src
    .endm
    .text
    .globl max3
max3:
    mov rax, rdi
    MAX rax, rsi                  # rax = max(a, b)
    MAX rax, rdx                  # rax = max(max(a, b), c)
    ret
```
```c tests
long max3(long a, long b, long c);
int main(void) {
    CHECK_INT(max3(1, 2, 3), 3);
    CHECK_INT(max3(3, 2, 1), 3);
    CHECK_INT(max3(-5, -2, -9), -2);
    CHECK_INT(max3(7, 7, 7), 7);
    CHECK_INT(max3(-1, 0x7FFFFFFFFFFFFFFF, 5), 0x7FFFFFFFFFFFFFFF);
    return CM_DONE();
}
```
- **L2–L5** The macro body: `cmp dst, src` then `cmovl dst, src` moves `src` when dst < src. The starter used `cmovg` and computed the minimum instead.
- **L10–L11** Each use expands to two instructions; the machine code contains 4 instructions and no call.
- A macro has no cost at run time, but it also isn't a function: it can't be called through a pointer, and every use duplicates the code.
:::

:::quiz single
A macro is defined as `.macro INC2 r` / `inc \r` / `inc \r` / `.endm`. What does `INC2 qword ptr [rdi]` produce?
- [x] two `inc qword ptr [rdi]` instructions
- [ ] an error: macro arguments must be registers
- [ ] one `add qword ptr [rdi], 2`
- [ ] `inc` of the address in `rdi`
> Arguments are substituted as text, so any operand text works, including a memory operand with spaces (as long as it contains no unbracketed comma). The macro doesn't optimise anything.
:::

## 17.5 Organising larger programs

- `.include "file.s"` inserts another file (search path with `-I`); `.incbin` embeds binary data.
- `.pushsection name` / `.popsection` switch temporarily to another section and come back, which lets a macro emit code in `.text` and a table entry in another section at the same time (the project uses it).
- **CFI directives** (`.cfi_startproc`, `.cfi_def_cfa_offset 16`, `.cfi_offset rbx, -24`, `.cfi_endproc`) describe how to find the return address and saved registers at each instruction. The assembler turns them into `.eh_frame`, which debuggers, profilers and C++ exceptions use to unwind the stack. Compiler output is full of them; hand-written functions that push registers should have them if they will be debugged or unwound through.
- **`.S` files** (capital S) go through the C preprocessor first, so `#include`, `#define` and `#ifdef` work. Large assembly code bases (the Linux kernel, glibc, OpenSSL) use `.S` files with C-preprocessor macros for constants shared with C headers.

:::quiz multi
Which statements about GNU as macros are true?
- [x] `\@` gives a different number in each expansion
- [x] a macro named `push` would replace the `push` instruction after its definition
- [ ] macro arguments are evaluated as expressions before substitution
- [x] the same macro can emit lines into two different sections using `.pushsection`
- [ ] macros cost a call and return at run time
> Arguments are substituted as text (like the C preprocessor); evaluation, if any, happens afterwards when the expanded lines are assembled. Macros cost nothing at run time.
:::

## 17.6 AT&T syntax

GNU tools default to AT&T syntax (`gcc -S`, `objdump -d`, gdb), so reading it is essential even if you write Intel syntax. The differences:

| Feature | Intel | AT&T |
|---|---|---|
| operand order | `mov dst, src` | `mov src, dst` |
| registers | `rax` | `%rax` |
| immediates | `5` | `$5` |
| size | from operands or `qword ptr` | instruction suffix `b w l q`: `movq`, `addl`, `movb` |
| memory | `[base + index*scale + disp]` | `disp(base, index, scale)` |
| RIP-relative | `[rip + x]` | `x(%rip)` |
| symbol address | `lea rax, [rip + x]` / `offset x` | `leaq x(%rip), %rax` / `$x` |
| indirect jump/call | `jmp rax`, `call qword ptr [rax]` | `jmp *%rax`, `call *(%rax)` |
| sign/zero extension | `movsx rax, byte ptr [x]`, `movzx` | `movsbq x, %rax`, `movzbl`, `movslq` (also `movsx`/`movzx` with suffixes) |
| conversions | `cdqe`, `cqo` | `cltq`, `cqto` |
| 64-bit immediate move | `mov rax, imm64` | `movabsq $imm64, %rax` |

Examples:

```asm norun
# Intel                                  # AT&T
mov rax, qword ptr [rdi + rcx*8 + 16]    movq 16(%rdi,%rcx,8), %rax
add dword ptr [rip + count], 1           addl $1, count(%rip)
sub rsp, 24                              subq $24, %rsp
cmp byte ptr [rsi], 0                    cmpb $0, (%rsi)
movzx eax, byte ptr [rsi + 1]            movzbl 1(%rsi), %eax
```

Watch out for operand order with non-commutative instructions: AT&T `sub %rax, %rcx` means `rcx = rcx − rax`, and `cmp %rax, %rcx` sets flags from `rcx − rax`, so `jl` after it jumps when `rcx < rax`. This is the most common source of bugs when translating between the two.

:::quiz single
What does the AT&T instruction `leaq -8(%rbp,%rax,4), %rdx` compute?
- [ ] rax = rbp + rdx·4 − 8
- [x] rdx = rbp + rax·4 − 8
- [ ] rdx = memory at rbp + rax·4 − 8
- [ ] rbp = rdx·4 − 8
> AT&T memory operands are `disp(base, index, scale)`, and the destination comes last. `lea` computes the address without accessing memory.
:::

:::quiz single
After `cmpq %rsi, %rdi` (AT&T), which jump is taken when `rdi < rsi` (signed)?
- [x] `jl`
- [ ] `jg`
- [ ] `jb`
- [ ] `jge`
> AT&T `cmp src, dst` computes dst − src = rdi − rsi, the same as Intel `cmp rdi, rsi`. `jl` tests the signed "less than" of that subtraction.
:::

:::exercise Write AT&T syntax
Write `long dot3(const long *a, const long *b)` (a[0]·b[0] + a[1]·b[1] + a[2]·b[2]) in **AT&T syntax** (no `.intel_syntax` directive). The arrays must not be modified.
```asm starter
    .text
    .globl dot3
dot3:
    movq (%rdi), %rax
    imulq (%rsi), %rax
    movq 8(%rdi), %rcx
    imulq 8(%rsi), %rcx
    addq %rcx, %rax
    movq %rcx, 16(%rdi)
    imulq 16(%rsi), %rcx
    addq %rcx, %rax
    ret
```
```asm solution
    .text
    .globl dot3
dot3:
    movq (%rdi), %rax          # rax = a[0]
    imulq (%rsi), %rax         # rax *= b[0]
    movq 8(%rdi), %rcx         # rcx = a[1]
    imulq 8(%rsi), %rcx        # rcx *= b[1]
    addq %rcx, %rax            # rax += rcx
    movq 16(%rdi), %rcx        # rcx = a[2]: source first, destination last
    imulq 16(%rsi), %rcx       # rcx *= b[2]
    addq %rcx, %rax
    ret
```
```c tests
long dot3(const long *a, const long *b);
int main(void) {
    long a[3] = {1, 2, 3}, b[3] = {4, 5, 6};
    CHECK_INT(dot3(a, b), 32);
    CHECK_INT(a[2], 3);
    long c[3] = {-1, 0, 10}, d[3] = {7, 100, -2};
    CHECK_INT(dot3(c, d), -27);
    return CM_DONE();
}
```
- **L4–L5** `movq (%rdi), %rax`: load from the address in `rdi` into `rax`; `imulq (%rsi), %rax` multiplies `rax` by the memory operand.
- **L9** The starter wrote `movq %rcx, 16(%rdi)` with Intel operand order in mind ("rcx ← a[2]"). In AT&T that's a **store**: it overwrote `a[2]` with a[1]·b[1] and then used the wrong value. The correct load is `movq 16(%rdi), %rcx`.
- The test checks that `a[2]` is unchanged, which catches the accidental store.
- Press **Machine code** to see that both syntaxes produce identical bytes: syntax is only notation.
:::

## 17.7 NASM

NASM (and its fork YASM) is the other widely used x86 assembler, common in Windows code, operating-system tutorials and multimedia libraries (FFmpeg, x264). It uses Intel operand order with its own directives:

| Concept | GNU as (Intel syntax) | NASM |
|---|---|---|
| sections | `.text`, `.section .rodata` | `section .text`, `section .rodata` |
| export | `.globl f` | `global f` |
| import | (implicit) | `extern printf` |
| data | `.byte`, `.word`, `.long`, `.quad`, `.ascii` | `db`, `dw`, `dd`, `dq`, `db "text"` |
| reserve | `.zero 64` in `.bss` | `resb 64`, `resq 8` |
| constants | `.equ N, 10` | `N equ 10` |
| size | `qword ptr [rax]` | `qword [rax]` |
| RIP-relative | `[rip + x]` | `[rel x]`, or `default rel` once |
| repetition | `.rept 4` … `.endr` | `times 4 db 0`, `%rep 4` … `%endrep` |
| macros | `.macro M a, b` … `\a` … `.endm` | `%macro M 2` … `%1` … `%endmacro` |
| local labels | `.Lx`, `1:` / `1f` | `.x` (local to the previous non-local label), `%%x` inside macros |
| comments | `#` | `;` |

The program of Module 1 in NASM:

```asm norun
; nasm -f elf64 hello.asm && ld hello.o -o hello
        default rel
        section .rodata
msg:    db "Hello from NASM", 10
len     equ $ - msg            ; $ is NASM's location counter
        section .text
        global _start
_start: mov eax, 1             ; write
        mov edi, 1
        lea rsi, [msg]         ; RIP-relative because of 'default rel'
        mov edx, len
        syscall
        mov eax, 60            ; exit
        xor edi, edi
        syscall
```

NASM produces object files for many formats (`-f elf64`, `-f win64`, `-f macho64`, `-f bin` for raw boot sectors), but it only assembles x86. For ARM64 and RISC-V, GNU as (and LLVM's integrated assembler, which accepts the same syntax) is the standard.

:::quiz multi
Which NASM lines are correct equivalents of GNU as `.quad 5` and `mov rax, qword ptr [rip + x]`?
- [x] `dq 5`
- [ ] `.dq 5`
- [x] `mov rax, [rel x]`
- [ ] `mov rax, qword ptr [rel x]`
- [x] `mov rax, qword [rel x]`
> NASM data directives have no dot, the size keyword has no `ptr`, and `[rel x]` requests RIP-relative addressing. The size is optional when a register operand already implies it.
:::

## 17.8 Macros on ARM64 and RISC-V

GNU as works the same way for every architecture: the directives and macros of this module are identical, only the instructions inside change (and the comment character: `//` on ARM64, `#` on RISC-V and x86).

:::exercise ARM64: a table built with .irp
Write `int days_in_month(int m)` in ARM64 for m = 1 … 12 (a non-leap year), using a byte table emitted with `.irp` over the 12 values.
```arm64 starter
    .section .rodata
days:
    .irp d, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31
    .byte \d
    .endr
    .text
    .globl days_in_month
days_in_month:
    adrp x1, days
    add x1, x1, :lo12:days
    ldrb w0, [x1, w0, sxtw]
    ret
```
```arm64 solution
    .section .rodata
days:
    .irp d, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31
    .byte \d                   // one byte per month
    .endr
    .text
    .globl days_in_month
days_in_month:
    adrp x1, days
    add x1, x1, :lo12:days     // x1 = address of the table
    sub w0, w0, #1             // months 1..12 -> index 0..11
    ldrb w0, [x1, w0, sxtw]    // load the byte at x1 + index
    ret
```
```c tests
int days_in_month(int m);
int main(void) {
    CHECK_INT(days_in_month(1), 31);
    CHECK_INT(days_in_month(2), 28);
    CHECK_INT(days_in_month(4), 30);
    CHECK_INT(days_in_month(12), 31);
    CHECK_INT(days_in_month(9), 30);
    return CM_DONE();
}
```
- **L3–L5** `.irp` expands `.byte \d` once per value: the same 12 bytes as writing them by hand, but the pattern generalises (e.g. `.irp` over register names to save them).
- **L9–L10** `adrp` + `:lo12:` forms the table's address (Module 11).
- **L11** Months start at 1, the table at index 0. The starter indexed with `m` directly, so February returned March's 31 and December read one byte past the table.
- **L12** `ldrb` with a sign-extended 32-bit index register (`sxtw`) loads one byte.
:::

:::exercise RISC-V: unique labels with \@
Write `sum_abs3(a, b, c)` in RISC-V returning |a| + |b| + |c|, using a macro `ABS reg` that replaces `reg` with its absolute value with a branch. The macro is used three times, so its label must be unique per expansion: use `\@`.
```riscv starter
    .macro ABS reg
    bltz \reg, .Lpos\@
    neg \reg, \reg
.Lpos\@:
    .endm
    .globl sum_abs3
    .text
sum_abs3:
    ABS a0
    ABS a1
    ABS a2
    add a0, a0, a1
    add a0, a0, a2
    ret
```
```riscv solution
    .macro ABS reg
    bgez \reg, .Lpos\@         # already >= 0: skip
    neg \reg, \reg             # reg = -reg
.Lpos\@:                       # \@ makes the label unique in each expansion
    .endm
    .globl sum_abs3
    .text
sum_abs3:
    ABS a0
    ABS a1
    ABS a2
    add a0, a0, a1
    add a0, a0, a2
    ret
```
```riscv tests
    .globl tests
    .text
tests:
    addi sp, sp, -16
    sd ra, 8(sp)
    li a0, 3
    li a1, -4
    li a2, 5
    call sum_abs3
    CHECK_EQ a0, 12, "|3| + |-4| + |5|"
    li a0, -10
    li a1, -20
    li a2, 0
    call sum_abs3
    CHECK_EQ a0, 30, "|-10| + |-20| + |0|"
    ld ra, 8(sp)
    addi sp, sp, 16
    ret
```
- **L2** `bgez` skips the negation for values that are already non-negative. The starter's `bltz` did the opposite: it negated the positive values and kept the negative ones (−3 + −4 + −5 = −12 instead of 12).
- **L4** Without `\@`, the three expansions would define `.Lpos` three times and the assembler would stop with "symbol already defined". With it, they become `.Lpos0`, `.Lpos1`, `.Lpos2` (the numbers depend on how many macros were expanded before).
- **L9–L11** Three expansions of three-line text; `neg` is itself a pseudo-instruction for `sub reg, zero, reg`.
:::

:::quiz single
A `.S` file contains `#define N 16` and `.rept N`. What processes `N`?
- [x] the C preprocessor, before the assembler sees the file
- [ ] the assembler's `.equ` mechanism
- [ ] the linker
- [ ] nothing: `.S` files don't support `#define`
> `gcc -c file.S` runs `cpp` first, which replaces `N` by `16`; the assembler then sees `.rept 16`. A lowercase `.s` file is passed to the assembler directly.
:::

:::quiz single
Which GNU as directive should follow a hand-written function `f` so that `objdump` and profilers know its size?
- [ ] `.align f`
- [x] `.size f, . - f`
- [ ] `.equ f_end, .`
- [ ] `.globl f`
> `.size` records the symbol's size in the symbol table (with `.type f, @function` for the type). Without it, tools see a zero-size symbol and can't attribute samples or disassemble the function precisely.
:::

## 17.9 Name your offsets: structures in assembly

`mov eax, dword ptr [rdi + 24]` is hard to read, and harder to change. What is at 24? If somebody adds a field to the structure, every such number must be found and corrected by hand.

Let the assembler count instead. The directive `.struct 0` opens an imaginary section that starts at address 0 and produces no bytes. Labels inside it are simply offsets:

```asm norun
    .struct 0
item.name:   .space 8          # char *name     -> 0
item.count:  .space 4          # int count      -> 8
             .space 4          # padding
item.price:  .space 8          # long price     -> 16
item.size:                     #                -> 24
    .text
```

Now `[rdi + item.price]` explains itself, `add rdi, item.size` steps to the next element, and inserting a field updates everything at once. NASM has the same idea as `struc` … `endstruc`, and MASM as `STRUCT`.

:::warn Padding is still your job
`.struct` counts exactly what you write. C inserts padding so that each field is aligned, and you must repeat it by hand (the `.space 4` above). When you share a structure with C, let C check you: `_Static_assert(offsetof(struct item, price) == 16, "layout");`
:::

:::exercise The value of a stock list
The C structure is `struct item { char *name; int count; long price; }`. Write `long stock_value(const struct item *p, long n)` in x86-64: the sum of `count × price` over `n` items. Use the named offsets from above.
:::hint
`count` is a signed 32-bit `int`, so load it with `movsxd`. Move to the next element with `add rdi, item.size`.
:::
```asm starter
    .intel_syntax noprefix
    .struct 0
item.name:   .space 8
item.count:  .space 4
item.price:  .space 8
item.size:
    .text
    .globl stock_value
stock_value:
    xor eax, eax
1:  dec rsi
    js 2f
    movsxd rdx, dword ptr [rdi + item.count]
    imul rdx, qword ptr [rdi + item.price]
    add rax, rdx
    add rdi, item.size
    jmp 1b
2:  ret
```
```asm solution
    .intel_syntax noprefix
    .struct 0
item.name:   .space 8
item.count:  .space 4
             .space 4                          # padding, as C inserts it
item.price:  .space 8
item.size:
    .text
    .globl stock_value
stock_value:
    xor eax, eax
1:  dec rsi
    js 2f
    movsxd rdx, dword ptr [rdi + item.count]   # a 32-bit int
    imul rdx, qword ptr [rdi + item.price]
    add rax, rdx
    add rdi, item.size                         # the next element
    jmp 1b
2:  ret
```
```c tests
struct item { char *name; int count; long price; };
long stock_value(const struct item *p, long n);
int main(void) {
    struct item s[3] = {{"bolt", 100, 3}, {"gear", 5, 250}, {"returned gear", -1, 250}};
    CHECK_INT(sizeof(struct item), 24);
    CHECK_INT(stock_value(s, 0), 0);
    CHECK_INT(stock_value(s, 1), 300);
    CHECK_INT(stock_value(s, 3), 1300);
    return CM_DONE();
}
```
- **L2–L7** Only names for numbers: this part adds nothing to the program.
- **L5** `price` is a `long`, so C places it at a multiple of 8. Without the padding, the starter read half of one field and half of the next.
- **L14** `count` has 4 bytes and a sign.
- **L17** `item.size` is 24. If the structure grows, this line stays correct.
:::

## 17.10 Good macros and bad macros

Macros make it tempting to invent your own language. Experienced programmers follow a few rules:

- **Say what it changes.** A macro that quietly destroys `rax` causes bugs that are very hard to find. Write a comment: `# clobbers rax, rdx`.
- **Use private labels** (`\@`, or local numbers such as `1:`), or the second use will fail.
- **Beware of the caller's operands.** In `MAX a, b`, what happens if `b` *is* your scratch register? Check it, or choose the scratch register as a parameter.
- **Prefer a function if the body is long.** A macro of 30 instructions, used 20 times, is 600 instructions in the cache. A function is 30.
- **Look at the result.** `as -alm` lists the expanded macros, and `objdump -d` shows the bytes.

A simple test: a good macro makes the code *shorter to read* and no harder to debug.

:::quiz single
You define `.macro SWAP a, b` as `mov rax, \a` / `mov \a, \b` / `mov \b, rax`. Which use gives a wrong result?
- [ ] `SWAP rbx, rcx`
- [ ] `SWAP rdi, rsi`
- [x] `SWAP rcx, rax`
- [ ] `SWAP r8, r9`
> The first `mov` overwrites `rax`, which is the second operand, before it has been read. Both registers end up with the old `rcx`. A comment "clobbers rax" would have warned the user, and `xchg \a, \b` avoids the problem.
:::

## This module on one page

- **Directives** speak to the assembler, instructions speak to the processor.
- `.` is the current address: `len = . - msg` measures the text before it.
- `.rept`, `.irp` and `.irpc` repeat lines. `.macro name a, b` defines a form, and `\a` is a blank in it.
- `\@` is a different number at each use, which makes labels unique.
- AT&T syntax: **source first**, `%` before registers, `$` before constants, a size letter on the mnemonic, and `disp(base, index, scale)`.

**Translate in your head**

| Intel | AT&T |
|---|---|
| `mov rax, 5` | `movq $5, %rax` |
| `mov eax, dword ptr [rdi + rcx*4 + 8]` | `movl 8(%rdi,%rcx,4), %eax` |
| `movzx eax, byte ptr [rdi]` | `movzbl (%rdi), %eax` |
| `cmp rax, rbx` / `jg` | `cmpq %rbx, %rax` / `jg` |

## Challenge questions

1. **Macro or function?** You need the same 12-instruction sequence (a bounds check and a table lookup) in 40 places in a hot loop body and 200 places in cold error-handling code. What do you use where, and why?

:::answer Answer
In the **hot loop**, a macro: no call/return overhead, the code can be scheduled together with the surrounding instructions, and 12 instructions × a few uses don't threaten the instruction cache. In the **cold code**, a function: 200 copies of 12 instructions (~50 bytes each) is about 10 KB of code that will rarely run but still occupies cache lines and pages, and the call overhead doesn't matter in error handling. A common hybrid is a macro that emits only the fast path inline and calls an out-of-line function (`.pushsection .text.unlikely` in the macro) for the slow path, which is what kernels do with their assertion and tracing macros.
:::

2. **Translate.** Translate this AT&T line to Intel syntax and say what it does: `movslq -4(%rbp,%rdx,4), %rax`.

:::answer Answer
`movsxd rax, dword ptr [rbp + rdx*4 - 4]`: load the 32-bit int at `rbp + 4·rdx − 4` and sign-extend it to 64 bits in `rax`. The suffix `slq` reads "sign-extend long to quad". This is what a compiler emits for `long x = arr[i - 1];` with an `int` array at `rbp` and `i` in `rdx`.
:::

3. **Assembly-time vs run time.** Why can't you write `.rept n` where `n` is a register value, and what do you do when you want "repeat n times" with n known only at run time?

:::answer Answer
`.rept` runs while the assembler is processing the file; registers exist only when the program runs, long after. The count must be an expression the assembler can evaluate (constants, `.equ`/`.set` symbols, label differences in the same section). For a run-time count, write a loop. If you want unrolling, combine both: a loop whose body is `.rept 4` copies (processing 4 elements per iteration) plus code for the remainder, or a computed jump into the middle of a `.rept`-generated sequence ("Duff's device" in assembly).
:::

## Plan your project: a self-registering unit-test framework

Build a minimal test framework in which writing a test is just:

```asm norun
    TESTCASE add
    mov rax, 2
    add rax, 3
    EXPECT_EQ rax, 5
    ret
```

and a `main` in the same file discovers and runs every test, printing a line per test and a summary, and exits with status 1 if any test failed.

**Design decisions**

- *Registration without a list.* The `TESTCASE` macro starts the test's code in `.text` and, using `.pushsection`, appends a record (function address, name address) to a custom section called `tests`. The linker concatenates these records from everywhere and defines the symbols `__start_tests` and `__stop_tests` around them automatically (it does this for any section whose name is a valid C identifier). The runner loops from start to stop. This is how the Linux kernel registers init functions and how frameworks such as Criterion find tests.
- *Names.* Store each test name as a string in a mergeable string section, with a unique local label from `\@`.
- *Assertions.* `EXPECT_EQ reg, value` compares and increments a global failure counter without changing any register (so a test can check several values). It needs a scratch register for 64-bit immediates; choose it carefully (see the line-by-line notes).
- *Pass/fail per test*: the runner records the failure count before calling a test and compares afterwards.
- *Section permissions*: the records contain absolute addresses, which a position-independent executable must relocate when it loads; make the section writable (`"aw"`), as compilers do for such tables (`.data.rel.ro`).

**Milestones**: (1) one test function called directly from `main`; (2) the `tests` section and the loop over it; (3) names; (4) `EXPECT_EQ` with the failure counter; (5) a deliberately failing test and the exit status.

**Extensions**: `EXPECT_NE`, `EXPECT_MEM`; recording the source line with `.line` or a `__LINE__` passed in a `.S` file; running each test in a child process (`fork`) so a crash in one test doesn't stop the others; timing each test with `rdtsc`.

:::answer Full solution with line-by-line explanation
```asm norun
    .intel_syntax noprefix
    .section .note.GNU-stack,"",@progbits

# TESTCASE name: start a test function and register it in the "tests" section
    .macro TESTCASE name
    .pushsection .rodata.str, "aMS", @progbits, 1
.Lname_\@: .asciz "\name"
    .popsection
    .pushsection tests, "aw"
    .balign 8
    .quad test_\name, .Lname_\@
    .popsection
    .text
test_\name:
    .endm

# EXPECT_EQ reg, value: count a failure unless reg == value
# (keeps all registers; reg must not be r11, the macro's scratch register)
    .macro EXPECT_EQ reg, value
    push r11
    mov r11, \value
    cmp \reg, r11
    pop r11
    je .Lok_\@
    inc qword ptr [rip + failures]
.Lok_\@:
    .endm

    .bss
    .balign 8
failures: .zero 8

    .section .rodata
fmt:  .asciz "%-12s %s\n"
pass: .asciz "ok"
fail: .asciz "FAILED"
sum:  .asciz "%ld tests, %ld failed\n"

# ---------------- tests ----------------
    TESTCASE add
    mov rax, 2
    add rax, 3
    EXPECT_EQ rax, 5
    ret

    TESTCASE shifts
    mov rax, 1
    shl rax, 10
    EXPECT_EQ rax, 1024
    sar rax, 3
    EXPECT_EQ rax, 128
    ret

    TESTCASE signed_div
    mov rax, -7
    cqo
    mov rcx, 2
    idiv rcx
    EXPECT_EQ rax, -3
    EXPECT_EQ rdx, -1
    ret

    TESTCASE broken
    mov rax, 6
    imul rax, rax, 7
    EXPECT_EQ rax, 43          # wrong on purpose: shows a failure
    ret

# ---------------- runner ----------------
    .text
    .globl main
main:
    push rbx
    push r12
    push r13
    push r14
    sub rsp, 8                         # 4 pushes + 8: rsp is 16-byte aligned for calls
    lea rbx, [rip + __start_tests]     # first (function, name) pair
    xor r12d, r12d                     # tests run
    xor r13d, r13d                     # tests failed
1:  lea rax, [rip + __stop_tests]
    cmp rbx, rax
    jae 3f
    mov r14, qword ptr [rip + failures]   # failures before this test
    call qword ptr [rbx]               # run the test
    lea rdx, [rip + pass]
    cmp r14, qword ptr [rip + failures]
    je 2f
    lea rdx, [rip + fail]              # the count went up: this test failed
    inc r13
2:  lea rdi, [rip + fmt]
    mov rsi, qword ptr [rbx + 8]       # the test's name
    xor eax, eax
    call printf@PLT
    inc r12
    add rbx, 16                        # next (function, name) pair
    jmp 1b
3:  lea rdi, [rip + sum]
    mov rsi, r12
    mov rdx, r13
    xor eax, eax
    call printf@PLT
    xor eax, eax
    test r13, r13
    setnz al                           # exit status 1 if any test failed
    add rsp, 8
    pop r14
    pop r13
    pop r12
    pop rbx
    ret
```

- **L2** A non-executable stack note, since this file is the whole program.
- **L5–L15** The `TESTCASE` macro. It switches temporarily to a mergeable string section (`"aMS"`, entry size 1) to emit the name with a label made unique by `\@`, then to the `tests` section to emit a 16-byte record (the test function's address and the name's address), then back to `.text` to define the label `test_<name>` where the test's code follows. The name `TESTCASE` (rather than `TEST`) matters: macro names are case-insensitive and take precedence over instructions, so a macro called `TEST` would capture the `test r13, r13` instruction later in the file, and the assembler would report "too many positional arguments" there.
- **L9** `"aw"`: allocated and writable. The records hold absolute addresses that the dynamic loader must patch in a PIE; with a read-only section the linker warns about text relocations.
- **L19–L27** `EXPECT_EQ` loads the expected value into a scratch register (needed because `cmp` can't take a 64-bit immediate), compares, restores the scratch register (`pop` doesn't change flags), and increments the global counter on a mismatch. The scratch register is `r11`, not `rax`: with `rax` as scratch, `EXPECT_EQ rax, 43` would overwrite `rax` with 43 before comparing, compare 43 with itself and *always pass*. This is the classic macro-hygiene bug, and the reason for the comment on L18.
- **L29–L31** The failure counter, zero-initialised.
- **L33–L37** Format strings for each result line and the summary.
- **L40–L67** Four tests. Each starts with `TESTCASE`, runs ordinary code and assertions, and returns. `broken` checks a wrong value on purpose.
- **L73–L77** `main` saves four callee-saved registers and subtracts 8 more so `rsp` is 16-byte aligned at every `call`.
- **L78–L80** `rbx` walks the records from `__start_tests`; `r12` and `r13` count tests and failures. The linker defines `__start_tests` and `__stop_tests` because the section name is a C identifier.
- **L81–L83** Stop at `__stop_tests`.
- **L84–L90** Remember the failure count, call the test through the function pointer in the record, and choose "ok" or "FAILED" depending on whether the count changed.
- **L91–L94** Print the name (the record's second field) and the result.
- **L95–L97** Next record.
- **L98–L105** Print the summary and set the exit status: `setnz al` gives 1 if any test failed.
- **L106–L111** Restore the stack and registers.

Output (`gcc -o tests tests.s && ./tests; echo $?`):

```text
add          ok
shifts       ok
signed_div   ok
broken       FAILED
4 tests, 1 failed
1
```

`objdump -s -j tests tests` shows the four 16-byte records the macros emitted, in source order, between `__start_tests` and `__stop_tests`.
:::

## Five books, one chapter

:::merge
all: Let the assembler calculate. Every number that you type by hand can become wrong. Name it, or derive it.
hyde | treats the assembler as a programming language with loops, conditions and functions, and shows how far one can go.
kusswurm | writes the same programs for MASM and NASM, a practical dictionary.
armsmith | uses GNU macros on ARM64 to keep functions readable.
differ: `EQU`, `%define` and `.equ` are three spellings of one idea. MASM knows the types of variables, NASM doesn't, and GNU `as` only checks sizes. The translation tables in 17.6 and 17.7 take you from one book to the next.
:::

**Further reading on this topic**

:::books
duntemann | Chapter 10 | Procedures and macros in NASM, and when to choose which
:::
