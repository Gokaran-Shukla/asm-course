---
title: "The Toolchain: Assembler, Linker, ELF and Debugger"
part: Part I · Foundations
focus: ★★★ Core
time: 11 h
summary: The tools that turn assembly text into a running process, and the tools that let you look inside. What gcc does for you (as, collect2, ld) and how to drive the assembler and linker by hand; the assembler's model (sections, the location counter, symbols, directives, expressions, local labels); ELF object files and executables with readelf, nm and objdump (headers, sections, symbols, relocations, segments); what the linker does (symbol resolution, relocation, entry point) and how to read its errors; how a process starts (execve, the stack at _start, the C runtime's path to main); debugging at the instruction level with gdb; Makefiles and cross-building for ARM64 and RISC-V. Project - a two-file program built with as and ld and a Makefile, inspected with readelf and nm, and a planted bug found with gdb.
tag: From a text file to a running program: what the assembler, the linker and the debugger each do.
first: 1,2,3,4,6
---

Module 1 hid the toolchain behind the ▶ Run button. Real assembly work happens on your own machine with the GNU tools, and when something goes wrong (a symbol the linker can't find, a crash in the middle of a function) you need to know what each tool does and how to look inside its output. All the tool output in this module is real, captured on an x86-64 Linux machine.

:::start
plain: Making a program is like printing a book. The **assembler** typesets each chapter, the **linker** binds the chapters together and fills in the page references, and the **loader** opens the finished book on your desk. When something goes wrong, the first question is always: which of the three is complaining?
can: build a program by hand, one tool at a time
can: tell an assembler error from a linker error, and know where to look
can: stop a program in gdb and look at its registers
words: assembler, linker, loader, object file, symbol, relocation, ELF, entry point, directive, gdb
:::

## 4.1 What `gcc` does with an assembly file

`gcc prog.s -o prog` is a *driver*: it runs other programs. `gcc -v` shows them:

```text
 as -v --64 -o /tmp/ccMVKWbA.o hello.s
 /usr/libexec/gcc/x86_64-linux-gnu/13/collect2 -plugin ... -dynamic-linker /lib64/ld-linux-x86-64.so.2 ... crt1.o crti.o crtbegin.o /tmp/ccMVKWbA.o -lc ... crtend.o crtn.o
```

1. **The assembler** `as` turns `hello.s` into an **object file** (`.o`): machine code and data, plus tables describing symbols and the places that still need addresses.
2. **The linker** (`collect2` is a wrapper around `ld`) combines your object file with the C runtime's start-up objects (`crt1.o` contains `_start`, which calls `main`) and the C library, assigns final addresses, and writes an **executable**.

For a `.c` file there is one more step first, the compiler proper (`cc1`), which produces assembly; `gcc -S prog.c` stops there and lets you read it. A file ending in capital `.S` is passed through the C preprocessor before `as`, so it can use `#define` and `#include`.

You can run the two steps yourself, which is the normal way to build programs that don't use the C library:

```text
$ as hello.s -o hello.o          # assemble (add -g for debugging information)
$ ld hello.o -o hello            # link: entry point _start, no C library
$ ./hello
Hello, toolchain!
```

Useful variants:

| Command | Effect |
|---|---|
| `gcc -c prog.s` | assemble only, producing `prog.o` |
| `gcc -nostdlib -static prog.s -o prog` | assemble and link without the C library (your `_start`) |
| `gcc prog.s -o prog` | assemble and link with the C library (your `main`) |
| `gcc -g prog.s -o prog` | include debugging information (line numbers for gdb) |
| `gcc -S -O2 -masm=intel prog.c` | compile C to Intel-syntax assembly in `prog.s` |
| `gcc main.c helpers.s -o prog` | mix C and assembly in one program |
| `as -al=prog.lst prog.s` | also write a listing: addresses, bytes and source side by side |

:::quiz single
Your program defines `_start` instead of `main`. Which command builds it correctly?
- [ ] `gcc prog.s -o prog`
- [x] `as prog.s -o prog.o && ld prog.o -o prog`
- [ ] `gcc -c prog.s -o prog`
- [ ] `as prog.s -o prog`
> `gcc prog.s` links the C runtime, whose `crt1.o` already defines `_start` (the linker reports "multiple definition of `_start`") and expects a `main`. `gcc -c` and `as` alone stop at the object file, which can't be run. `ld` alone, or `gcc -nostdlib -static`, links just your code.
:::

## 4.2 The assembler's model

The assembler reads your file top to bottom and keeps, for each **section**, a **location counter**: the offset where the next byte will go. Each instruction or data directive appends bytes to the current section and advances its counter. Labels record the current location.

- **Sections.** `.text` (code), `.data` (initialised writable data), `.rodata` (read-only data), `.bss` (zero-initialised data, takes no space in the file), or any name with `.section name, "flags"`. Switching sections with `.text` / `.data` / `.section` and back is allowed at any time; the pieces of each section are concatenated.
- **Symbols.** A label `name:` defines a symbol whose value is the current location. `name = expr` or `.equ name, expr` (or `.set`) defines a symbol with an arbitrary value, such as a length or a constant. Symbols are **local** to the file unless declared `.globl` (`.global`). Labels beginning with `.L` aren't even put in the object file's symbol table.
- **The dot.** `.` is the current location. `len = . - msg` right after a string is its length.
- **Expressions** of constants and symbols are evaluated by the assembler: `+ - * / % << >> & | ^ ~`, parentheses. The difference of two labels in the same section is a constant; a label plus a constant is a relocatable address.
- **Numeric local labels** `1:` … `9:` (any number, in fact) can be defined many times; `1b` refers to the nearest previous `1:`, `1f` to the next one.

The data directives you'll use constantly:

| Directive | Emits | Notes |
|---|---|---|
| `.byte 1, 2, 'A'` | 1 byte each | |
| `.short` / `.2byte` / `.hword` | 2 bytes each | `.word` is also 2 bytes on x86 (4 on ARM64/RISC-V) |
| `.long` / `.int` / `.4byte` | 4 bytes each | |
| `.quad` / `.8byte` | 8 bytes each | ARM64 also accepts `.xword`, RISC-V `.dword` |
| `.float 1.5` / `.double 2.5` | IEEE 754 single / double | |
| `.ascii "text"` | the characters, no terminator | escapes: `\n \t \\ \" \0 \x41` |
| `.asciz "text"` / `.string` | the characters plus a 0 byte | |
| `.zero n` / `.space n` / `.skip n` | n zero bytes (or a fill value) | |
| `.fill count, size, value` | count copies of a size-byte value | |
| `.balign n` | pad to a multiple of n bytes | `.p2align k` pads to 2ᵏ; `.align` means different things on different targets, avoid it |
| `.globl sym` | export a symbol | |
| `.type sym, @function` / `.size sym, n` | metadata for debuggers and the dynamic linker | used by compilers; optional for us |
| `.include "file.s"` | insert another file | |

:::quiz multi
After these lines, which statements are true?
```text
    .data
a:  .byte 1, 2, 3
b:  .quad 7
c:  .asciz "ok"
    n = c - a
```
- [x] `b` is at offset 3 of `.data`, so it is not 8-byte aligned
- [x] `n` equals 11
- [ ] `c` occupies 2 bytes
- [x] `n` is a constant computed by the assembler: it occupies no memory
- [ ] `.quad 7` is placed at offset 8 automatically
> The assembler never pads unless you ask (`.balign 8` before `b`). `a` takes 3 bytes, `b` 8, so `c` is at offset 11 and `n = 11`. `.asciz "ok"` emits 3 bytes, including the terminator.
:::

:::exercise Define data with directives
Write a data-only assembly file (no instructions) that defines these **global** symbols for the C tests:

- `primes`: the five 32-bit integers 2, 3, 5, 7, 11 (C sees `int primes[5]`), in `.data`;
- `shorts`: three 16-bit integers −1, 300, 7 (`short shorts[3]`), in `.data`;
- `big`: the 64-bit integer 2⁴⁰ (`long big`), 8-byte aligned, in `.data`;
- `greeting`: the C string `"hi there"` (`const char greeting[]`), in `.rodata`;
- `zeros`: 16 zero bytes (`unsigned char zeros[16]`), in `.bss`.
```asm starter
    .intel_syntax noprefix
    .globl primes, shorts, big, greeting, zeros
    .data
primes: .quad 2, 3, 5, 7, 11
shorts: .byte -1, 300, 7
big:    .quad 1 << 40
    .section .rodata
greeting: .ascii "hi there"
    .bss
zeros:  .zero 16
```
```asm solution
    .intel_syntax noprefix
    .globl primes, shorts, big, greeting, zeros
    .data
primes: .long 2, 3, 5, 7, 11          # 5 x 4 bytes
shorts: .short -1, 300, 7             # 3 x 2 bytes
    .balign 8                         # align big to 8 bytes
big:    .quad 1 << 40                 # computed by the assembler
    .section .rodata
greeting: .asciz "hi there"           # characters plus the 0 terminator
    .bss
zeros:  .zero 16                      # 16 bytes, zero when the program starts
```
```c tests
extern int primes[5];
extern short shorts[3];
extern long big;
extern const char greeting[];
extern unsigned char zeros[16];
int main(void) {
    CHECK_INT(primes[0], 2);
    CHECK_INT(primes[1], 3);
    CHECK_INT(primes[4], 11);
    CHECK_INT(shorts[0], -1);
    CHECK_INT(shorts[1], 300);
    CHECK_INT(shorts[2], 7);
    CHECK_INT(big, 1099511627776L);
    CHECK_INT((unsigned long)&big % 8, 0);
    CHECK_STR(greeting, "hi there");
    int nz = 0;
    for (int i = 0; i < 16; i++) nz += zeros[i] != 0;
    CHECK_INT(nz, 0);
    return CM_DONE();
}
```
- **L2** One `.globl` line exports all five names; without it, the C tests' `extern` declarations would produce "undefined reference" link errors.
- **L4** C's `int` is 4 bytes, so `.long`. The starter's `.quad` stored each prime in 8 bytes: C read `primes[1]` from the upper half of the first `.quad`, which is 0.
- **L5** `.short` emits 2-byte values; −1 becomes `ff ff`. With `.byte`, 300 doesn't fit (the assembler warns and truncates it to 44) and the sizes are wrong anyway.
- **L6** `primes` (20 bytes) and `shorts` (6 bytes) end at offset 26, so `big` would be misaligned; `.balign 8` pads to offset 32. x86 would tolerate the misalignment, but the ABI promises that a `long` is 8-byte aligned, and the test checks it.
- **L7** `1 << 40` is evaluated by the assembler: 1 099 511 627 776.
- **L9** C strings need the terminating zero byte: `.asciz`. The starter's `.ascii` left `greeting` unterminated, so `strcmp` ran on into the following bytes.
- **L11** `.bss` occupies no space in the file; the loader provides zeroed memory.
:::

:::quiz single
A program needs a 1 MiB zero-initialised buffer. Why put it in `.bss` (`.zero 1048576`) rather than in `.data`?
- [ ] `.data` can't hold more than 64 KiB
- [x] `.bss` only records the size: the file doesn't grow by 1 MiB, and the loader provides zeroed pages
- [ ] Memory in `.bss` is faster to access
- [ ] `.data` is read-only
> In `.data`, a megabyte of zeros would be stored in the executable file. A `.bss` section is `NOBITS`: the file records its size, and the kernel maps zero-filled pages (allocated physically only when touched).
:::

## 4.3 Object files and executables: ELF

Linux object files, executables and shared libraries all use the **ELF** format (Executable and Linkable Format). Take this program:

```asm
# gcc-flags: -nostdlib -static
    .intel_syntax noprefix
    .section .rodata
msg:    .ascii "Hello, toolchain!\n"
    len = . - msg
    .data
counter: .quad 0
    .bss
buffer: .zero 64
    .text
    .globl _start
_start:
    inc qword ptr [rip + counter]
    mov eax, 1
    mov edi, 1
    lea rsi, [rip + msg]
    mov edx, len
    syscall
    mov eax, 60
    xor edi, edi
    syscall
```

After `as hello.s -o hello.o`, `readelf` shows the parts of the object file. The **ELF header** (`readelf -h`) identifies the file:

```text
  Magic:   7f 45 4c 46 02 01 01 00 00 00 00 00 00 00 00 00
  Class:                             ELF64
  Data:                              2's complement, little endian
  Type:                              REL (Relocatable file)
  Machine:                           Advanced Micro Devices X86-64
  Entry point address:               0x0
```

The magic number is `7f` followed by the letters `ELF`. `REL` means a relocatable object: not yet linked, all addresses still 0. The **section headers** (`readelf -S`):

```text
  [Nr] Name              Type            Address          Off    Size   ES Flg Lk Inf Al
  [ 1] .text             PROGBITS        0000000000000000 000040 000028 00  AX  0   0  1
  [ 2] .rela.text        RELA            0000000000000000 000168 000030 18   I  6   1  8
  [ 3] .data             PROGBITS        0000000000000000 000068 000008 00  WA  0   0  1
  [ 4] .bss              NOBITS          0000000000000000 000070 000040 00  WA  0   0  1
  [ 5] .rodata           PROGBITS        0000000000000000 000070 000012 00   A  0   0  1
  [ 6] .symtab           SYMTAB          0000000000000000 000088 0000c0 18      7   7  8
  [ 7] .strtab           STRTAB          0000000000000000 000148 00001f 00      0   0  1
```

Each section has a size (`.text` is 0x28 = 40 bytes of code, `.rodata` 0x12 = 18 bytes of string) and flags: **A**lloc (loaded into memory), **W**rite, e**X**ecute. `.bss` is `NOBITS`: 64 bytes in memory, none in the file. The other sections are tables for the linker. The **symbol table** (`readelf -s`):

```text
   Num:    Value          Size Type    Bind   Vis      Ndx Name
     3: 0000000000000000     0 NOTYPE  LOCAL  DEFAULT    5 msg
     4: 0000000000000012     0 NOTYPE  LOCAL  DEFAULT  ABS len
     5: 0000000000000000     0 NOTYPE  LOCAL  DEFAULT    3 counter
     6: 0000000000000000     0 NOTYPE  LOCAL  DEFAULT    4 buffer
     7: 0000000000000000     0 NOTYPE  GLOBAL DEFAULT    1 _start
```

Each symbol has a value (its offset in its section), a binding (`LOCAL` or `GLOBAL`: only `_start` was declared `.globl`) and a section index (`Ndx`: 5 = `.rodata`, 1 = `.text`; `ABS` for the constant `len` = 0x12 = 18). `nm` shows the same in compact form, with a letter for the section: `T` text, `D`/`d` data, `B`/`b` bss, `R`/`r` read-only data, `A`/`a` absolute, `U` undefined; capital letters mean global.

```text
$ nm hello.o
0000000000000000 T _start
0000000000000000 b buffer
0000000000000000 d counter
0000000000000012 a len
0000000000000000 r msg
```

Finally the **relocations** (`readelf -r`, or `objdump -d -r`): the places in the code that need an address the assembler didn't know.

```text
$ objdump -d -r -M intel hello.o
0000000000000000 <_start>:
   0:	48 ff 05 00 00 00 00 	inc    QWORD PTR [rip+0x0]
			3: R_X86_64_PC32	.data-0x4
   7:	b8 01 00 00 00       	mov    eax,0x1
   c:	bf 01 00 00 00       	mov    edi,0x1
  11:	48 8d 35 00 00 00 00 	lea    rsi,[rip+0x0]
			14: R_X86_64_PC32	.rodata-0x4
  18:	ba 12 00 00 00       	mov    edx,0x12
  ...
```

The `inc` instruction's 4-byte displacement (at offset 3) is still 0. The relocation says: "when you know the addresses, store here (address of `.data` + 0 − 4) − (address of this field)", a PC-relative offset (`R_X86_64_PC32`). The −4 is because `rip` points to the *end* of the instruction, 4 bytes after the start of the displacement field. `mov edx, 0x12` needed no relocation: `len` was a known constant.

:::quiz single
In the object file above, why is `inc QWORD PTR [rip+0x0]` encoded with a zero displacement?
- [ ] `counter` really is at address 0
- [x] The assembler doesn't know where `.data` will be placed relative to `.text`, so it leaves 0 and records a relocation for the linker
- [ ] RIP-relative instructions are always encoded with 0 and computed at run time
- [ ] `counter` is local, so it has no address
> The relative distance between sections is decided by the linker. The assembler records a relocation (`R_X86_64_PC32 .data-0x4`) and the linker patches in the real displacement, `0x200b` in the executable below.
:::

:::quiz multi
Which statements about this object file are correct?
- [x] `.bss` takes 64 bytes of memory but no bytes in the file
- [x] `msg` is a local symbol, so another object file can't refer to it
- [ ] `len` is stored in `.rodata`
- [x] `_start` is the only global symbol
- [ ] The code is executable as it is, because `.text` has the X flag
> `len` is an absolute symbol, a number known to the assembler; it's used as an immediate (`ba 12 00 00 00`). A relocatable object must be linked before it can run: its addresses are all relative to 0 and some instructions still contain placeholder zeros.
:::

## 4.4 The linker

`ld` reads one or more object files (and libraries) and produces an executable. Its jobs:

1. **Symbol resolution.** Every reference to a global symbol must match exactly one definition among all the inputs. A reference with no definition is an **undefined reference**; two global definitions of the same name are a **multiple definition** error:

```text
$ ld a.o -o a
ld: a.o: in function `_start':
(.text+0x1): undefined reference to `helper'

$ ld a.o b.o c.o -o a
ld: c.o: in function `helper':
(.text+0x0): multiple definition of `helper'; b.o:(.text+0x0): first defined here
```

The usual causes: a missing `.globl` on the definition, a typo, a missing object file or library on the command line (`-lm` for the math library), or the same function defined in two files.

2. **Layout.** The linker concatenates the sections of the same name from all inputs (all `.text` together, all `.data` together…), chooses addresses for them and groups them into **segments** that the loader will map with permissions.

3. **Relocation.** With the final addresses known, it patches every relocation. In the executable, the `inc` is now complete:

```text
$ objdump -d -M intel hello
0000000000401000 <_start>:
  401000:	48 ff 05 0b 20 00 00 	inc    QWORD PTR [rip+0x200b]        # 403012 <counter>
  ...
  401011:	48 8d 35 e8 0f 00 00 	lea    rsi,[rip+0xfe8]        # 402000 <msg>
```

`0x401007` (the address after the `inc`) + `0x200b` = `0x403012`, where `counter` now lives.

4. **Entry point.** The executable's header records where execution starts: the address of `_start` (change it with `ld -e name`).

The executable's **program headers** (`readelf -l`) are what the loader actually uses:

```text
  Type           Offset   VirtAddr           FileSiz  MemSiz   Flg Align
  LOAD           0x000000 0x0000000000400000 0x000120 0x000120 R   0x1000
  LOAD           0x001000 0x0000000000401000 0x000028 0x000028 R E 0x1000
  LOAD           0x002000 0x0000000000402000 0x000012 0x000012 R   0x1000
  LOAD           0x002012 0x0000000000403012 0x000008 0x00004e RW  0x1000

 Section to Segment mapping:
   01     .text
   02     .rodata
   03     .data .bss
```

Each `LOAD` segment is mapped into memory at its address with its permissions: code read+execute, constants read-only, data read+write. The last one has a file size of 8 (`.data`) but a memory size of 0x4e, because `.bss` is added as zero-filled memory.

**Static and dynamic linking.** Linked with `ld` as above, or with `-static`, everything is in the executable. By default `gcc` links the C library **dynamically**: the executable contains only references to `printf` and friends, and the **dynamic linker** (`/lib64/ld-linux-x86-64.so.2`) loads `libc.so.6` at start-up and connects the calls through the **PLT** and **GOT** (procedure linkage table, global offset table). That's what `call printf@PLT` asks for. Module 22 covers this machinery and position-independent code.

:::quiz single
A program assembles without errors but `ld` reports "undefined reference to `sum_array`", although `sum_array` is defined in `sum.s`, which was assembled and linked too. What is the most likely cause?
- [x] `sum.s` doesn't declare `.globl sum_array`, so the symbol is local to `sum.o`
- [ ] `sum_array` is in `.text` instead of `.data`
- [ ] The linker needs `-lm`
- [ ] The function is too long to be linked
> Labels are local by default. A local symbol is invisible to other object files, so the reference stays unresolved. `nm sum.o` shows the difference: `t sum_array` (local) versus `T sum_array` (global).
:::

:::exercise Calling a function in another file
The tests (a C file, linked with your assembly) define `long square(long x)` and count how many times it's called. Write `long sum_of_squares(long a, long b)` in assembly that returns `square(a) + square(b)` by **calling** `square` twice. The linker resolves your `call square` to the C function. Remember: `a` and `b` arrive in `rdi` and `rsi`, which `square` may overwrite, so save what you need in callee-saved registers, and keep the stack 16-byte aligned at each `call`.
```asm starter
    .intel_syntax noprefix
    .text
    .globl sum_of_squares
sum_of_squares:
    call square
    mov rdi, rsi
    call square
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl sum_of_squares
sum_of_squares:
    push rbx                  # save the callee-saved registers we use ...
    push r12                  # ... rsp is now 8 bytes past a 16-byte boundary
    sub rsp, 8                # one more 8-byte adjustment: aligned for the calls
    mov rbx, rsi              # keep b safe across the first call
    call square               # rax = square(a)  (a is already in rdi)
    mov r12, rax              # keep square(a) safe across the second call
    mov rdi, rbx
    call square               # rax = square(b)
    add rax, r12              # square(a) + square(b)
    add rsp, 8
    pop r12
    pop rbx
    ret
```
```c tests
static int calls;
long square(long x) { calls++; return x * x; }
long sum_of_squares(long a, long b);
int main(void) {
    CHECK_INT(sum_of_squares(3, 4), 25);
    CHECK_INT(calls, 2);
    CHECK_INT(sum_of_squares(-5, 0), 25);
    CHECK_INT(sum_of_squares(100000, 1), 10000000001L);
    CHECK_INT(calls, 6);
    return CM_DONE();
}
```
- **L5–L7** Two callee-saved registers are saved, then the stack is adjusted once more. At entry, `rsp` is 8 bytes past a 16-byte boundary (the caller's `call` pushed the return address); three 8-byte adjustments (two pushes and `sub rsp, 8`) make 24 + 8 = 32 bytes, a multiple of 16, so `rsp` is aligned at our `call`s. Simple C functions like `square` usually don't care, but library functions that use SSE instructions do, and the ABI requires it.
- **L8** `b` arrives in `rsi`, a caller-saved register: `square` may destroy it. `rbx` survives calls.
- **L9** `a` is already in `rdi`, the first-argument register, so it's passed unchanged. The linker turns `call square` into a call to the C function's address.
- **L10** The result comes back in `rax`, which the second call will overwrite: keep it in `r12`. The starter kept nothing: it called `square(b)` with `rdi = rsi` *after* the first call had already been free to change `rsi`, and returned only the second result.
- **L11–L13** Second call, then the sum in `rax`.
- **L14–L16** Undo the adjustments in reverse order. Every `push` must have its `pop` and every `sub rsp` its `add rsp`, or `ret` would pop a wrong return address.
:::

:::quiz multi
Which statements about static and dynamic linking are true?
- [x] A statically linked executable contains copies of the library functions it uses
- [x] A dynamically linked program needs the dynamic linker and the shared libraries at run time
- [ ] `call printf@PLT` jumps directly into `printf` with no indirection
- [x] Security fixes to a shared library reach dynamically linked programs without relinking them
- [ ] Static executables can't make system calls
> With dynamic linking, calls go through the PLT, which jumps through an address in the GOT filled in by the dynamic linker (Module 22). Static executables are self-contained and start a little faster, but every program carries its own copy of the library code.
:::

:::quiz single
You link with `ld -e main_entry prog.o -o prog`. What does `-e` change?
- [ ] The name of the output file
- [x] The entry point: execution starts at the symbol `main_entry` instead of `_start`
- [ ] It enables debugging information
- [ ] It exports `main_entry` to other programs
> The ELF header's entry-point field (`readelf -h`, "Entry point address") is what the kernel jumps to. `ld` uses `_start` by default; `-e` chooses another symbol or address.
:::

## 4.5 How a process starts

When you run `./hello`, the shell calls the `execve` system call. The kernel reads the ELF program headers, maps the `LOAD` segments with their permissions, sets up a stack, and (for a dynamically linked program) also maps the dynamic linker. Then it starts the process at the entry point: your `_start` (static) or the dynamic linker's entry (dynamic), which later jumps to the program's `_start`.

At that moment the registers are mostly zero, and the stack holds the program's arguments and environment:

```text
          rsp → argc                     (8 bytes)
                argv[0]  → "./hello"
                argv[1]  …
                NULL
                envp[0]  → "PATH=..."
                …
                NULL
                auxv     (key, value) pairs: AT_PAGESZ, AT_ENTRY, AT_RANDOM, …, AT_NULL
                … the strings themselves, higher up
```

With the C runtime, `_start` (from `crt1.o`) passes these to `__libc_start_main`, which initialises the library (stdio buffers, thread-local storage, constructors), calls `main(argc, argv, envp)`, and passes `main`'s return value to `exit`. `exit` flushes `stdout`'s buffer before calling the `exit_group` system call. This matters: if your assembly program prints with `printf` and then ends with a raw `exit` system call instead of returning from `main` (or calling `exit`), the buffered output can be lost when stdout is a pipe or a file. Module 13 reads `argc` and `argv` directly from the stack.

:::quiz single
A program calls `printf("done")` (without a newline) and then makes the `exit` system call directly (`mov eax, 60; syscall`). When its output goes to a pipe, nothing appears. Why?
- [ ] `printf` requires a newline to work
- [x] `printf` only stored the text in the C library's buffer; the raw system call ends the process without flushing it
- [ ] System call 60 discards the process's open files
- [ ] The pipe was closed before `printf` ran
> stdio buffers output (fully, when stdout is not a terminal). The library flushes the buffers in `exit()`, the C function, which is what returning from `main` calls. The raw `exit` system call skips the library entirely. Call `exit` (the function), return from `main`, or `fflush(stdout)` first.
:::

## 4.6 Debugging at the instruction level with gdb

`gdb` is the standard debugger on Linux. Assemble with `-g` so that it knows the source lines. Essential commands for assembly:

| Command | Effect |
|---|---|
| `starti` | start the program and stop at its very first instruction |
| `break _start`, `break *0x40101d` | breakpoint at a symbol or an address |
| `run`, `continue` (`c`) | start / resume until a breakpoint |
| `stepi` (`si`), `nexti` (`ni`) | execute one instruction (`ni` steps over calls) |
| `info registers` (`i r`), `i r rax rdi` | show registers |
| `p $rax`, `p/x $rax`, `p (long)$rax` | print a register as decimal, hex, signed |
| `x/4i $rip` | examine memory as 4 instructions at the PC |
| `x/8gx $rsp` | 8 "giant" (8-byte) values in hex at the stack pointer |
| `x/s &msg`, `x/18xb &msg` | memory as a string, as 18 bytes in hex |
| `disassemble`, `layout asm`, `layout regs` | show code; text-mode UI with registers |
| `display/i $pc` | show the next instruction after every step |
| `set disassembly-flavor intel` | Intel syntax (put it in `~/.gdbinit`) |
| `bt` | backtrace (works best with frame pointers or debug info) |

A real session with the program above (`as -g hello.s -o hello.o && ld hello.o -o hello && gdb ./hello`):

```text
(gdb) starti
_start () at hello.s:12
12	    inc qword ptr [rip + counter]
(gdb) info registers rip rsp
rip            0x401000            0x401000 <_start>
rsp            0x7fffffff9a60      0x7fffffff9a60
(gdb) stepi
13	    mov eax, 1
(gdb) x/gx &counter
0x403012:	0x0000000000000001
(gdb) x/s &msg
0x402000:	"Hello, toolchain!\n"
(gdb) break *0x40101d
Breakpoint 1 at 0x40101d: file hello.s, line 17.
(gdb) continue
Breakpoint 1, _start () at hello.s:17
17	    syscall
(gdb) info registers rax rdi rsi rdx
rax            0x1                 1
rdi            0x1                 1
rsi            0x402000            4202496
rdx            0x12                18
```

Just before the `syscall` you can verify all four arguments of `write`. Most assembly bugs become obvious within a few `stepi`s: a register that doesn't hold what you assumed, a load from the wrong address, a stack that isn't where you think. When a program crashes, `run` it under gdb: it stops at the faulting instruction, and `x/i $rip` plus `info registers` usually tell the whole story. Module 19 is a full debugging module.

:::quiz multi
You're stopped in gdb inside a function. Which commands show the 8-byte value at the top of the stack (for example a return address)?
- [x] `x/gx $rsp`
- [x] `p/x *(long *)$rsp`
- [ ] `p $rsp`
- [ ] `x/s $rsp`
> `p $rsp` prints the stack pointer itself, an address, not what it points to. `x/gx $rsp` examines one 8-byte ("giant") word in hex at that address; the C-style cast in `p` does the same. `x/s` would interpret the bytes as a string.
:::

:::quiz single
What is the difference between `si` and `ni` when the next instruction is `call square`?
- [ ] There is none in assembly
- [x] `si` stops at the first instruction inside `square`; `ni` runs the whole call and stops after it returns
- [ ] `ni` skips the call without executing it
- [ ] `si` only works with debug information
> "Step instruction" follows the control flow into the callee; "next instruction" treats the call as one step. Neither skips execution.
:::

## 4.7 Makefiles and cross-building

For anything bigger than one file, a Makefile records how to build:

```make norun
AS = as
LD = ld
ASFLAGS = -g
OBJS = main.o print.o

prog: $(OBJS)
	$(LD) $(OBJS) -o $@

%.o: %.s
	$(AS) $(ASFLAGS) $< -o $@

clean:
	rm -f prog $(OBJS)
```

`make` rebuilds only what changed. (Recipe lines must start with a tab character.)

The same GNU tools exist for the other architectures, with a target prefix, and `qemu-user` runs foreign executables directly:

```text
$ aarch64-linux-gnu-as prog.s -o prog.o && aarch64-linux-gnu-ld prog.o -o prog && qemu-aarch64 ./prog
$ riscv64-linux-gnu-as prog.s -o prog.o && riscv64-linux-gnu-ld prog.o -o prog && qemu-riscv64 ./prog
$ aarch64-linux-gnu-gcc -static prog.s -o prog && qemu-aarch64 ./prog        # with the C library
$ qemu-riscv64 -g 1234 ./prog &  gdb-multiarch ./prog -ex "target remote :1234"   # debug a foreign program
```

:::exercise ARM64: data and a function that reads it
On ARM64, define a global array `vals` of three **32-bit** integers 10, −20, 30 (careful: on ARM64, `.word` is 4 bytes) and a function `long vals_sum(void)` that returns their sum as a 64-bit value. Load the array's address with `adrp` + `add :lo12:`, and the elements with `ldrsw`.
```arm64 starter
    .data
    .globl vals
vals: .quad 10, -20, 30
    .text
    .globl vals_sum
vals_sum:
    adrp x1, vals
    add x1, x1, :lo12:vals
    ldrsw x0, [x1]
    ret
```
```arm64 solution
    .data
    .globl vals
vals: .word 10, -20, 30          // .word is 4 bytes on ARM64
    .text
    .globl vals_sum
vals_sum:
    adrp x1, vals                // the 4 KiB page containing vals ...
    add x1, x1, :lo12:vals       // ... plus its offset in the page
    ldrsw x0, [x1]               // vals[0], sign-extended
    ldrsw x2, [x1, 4]            // vals[1]
    add x0, x0, x2
    ldrsw x2, [x1, 8]            // vals[2]
    add x0, x0, x2
    ret
```
```c tests
extern int vals[3];
long vals_sum(void);
int main(void) {
    CHECK_INT(vals[0], 10);
    CHECK_INT(vals[1], -20);
    CHECK_INT(vals[2], 30);
    CHECK_INT(vals_sum(), 20);
    vals[1] = -2000000000;
    vals[2] = -2000000000;
    CHECK_INT(vals_sum(), -3999999990L);
    return CM_DONE();
}
```
- **L3** On ARM64 (and RISC-V) `.word` emits 4 bytes, matching C's `int`. The starter's `.quad` used 8 bytes per value, so C saw `vals[1]` = 0 (the upper half of the first `.quad`).
- **L7–L8** ARM64 instructions are 32 bits, too short to hold a 64-bit address. `adrp` loads the address of the 4 KiB page containing `vals`, relative to the PC (±4 GiB range); `add … :lo12:vals` adds the low 12 bits of the address. The linker fills in both parts with relocations. This pair is how ARM64 code reaches any global.
- **L9–L14** `ldrsw` with an immediate offset loads each 4-byte element and sign-extends it, so −20 and the large negative values in the last test are added correctly as 64-bit numbers. The starter returned only `vals[0]`.
:::

:::exercise RISC-V: a lookup table
In RISC-V assembly, define a table of six 64-bit values 1, 1, 2, 6, 24, 120 (the factorials 0! … 5!) labelled `fact_table` in `.rodata`, and a function `fact_lookup(n)` that returns `fact_table[n]` for 0 ≤ n ≤ 5. Get the table's address with `la`, compute the element's address with a shift and an add, and load it with `ld`.
```riscv starter
    .section .rodata
fact_table: .dword 1, 1, 2, 6, 24, 120
    .text
    .globl fact_lookup
fact_lookup:
    la t0, fact_table
    add t0, t0, a0
    ld a0, 0(t0)
    ret
```
```riscv solution
    .section .rodata
    .balign 8
fact_table: .dword 1, 1, 2, 6, 24, 120
    .text
    .globl fact_lookup
fact_lookup:
    la t0, fact_table      # t0 = address of the table
    slli t1, a0, 3         # byte offset = n * 8
    add t0, t0, t1         # address of fact_table[n]
    ld a0, 0(t0)           # load the 8-byte element
    ret
```
```riscv tests
    .globl tests
    .text
tests:
    addi sp, sp, -16
    sd ra, 8(sp)
    li a0, 0
    call fact_lookup
    CHECK_EQ a0, 1, "fact_lookup(0) == 1"
    li a0, 3
    call fact_lookup
    CHECK_EQ a0, 6, "fact_lookup(3) == 6"
    li a0, 5
    call fact_lookup
    CHECK_EQ a0, 120, "fact_lookup(5) == 120"
    ld ra, 8(sp)
    addi sp, sp, 16
    ret
```
- **L2** `.balign 8` guarantees the table is 8-byte aligned, which RISC-V `ld` prefers (misaligned loads may trap or be emulated slowly).
- **L3** `.dword` emits 8-byte values on RISC-V.
- **L7** `la` (load address) is a pseudo-instruction: `auipc` (PC + upper 20 bits) followed by `addi`, both patched by the linker.
- **L8–L9** Scale the index by the element size. RISC-V has no scaled addressing mode: loads only take `register + 12-bit constant`, so the address arithmetic is explicit. The starter added `n` without scaling, reading at byte offset 3 instead of 24. (With the Zba extension, `sh3add t0, a0, t0` does the shift and add in one instruction.)
- **L10** `ld a0, 0(t0)`: load 8 bytes from `t0 + 0` into the return register.
:::

## 4.8 The listing: see what the assembler saw

When you aren't sure what a line turned into, ask for a **listing**. It shows the offset, the bytes and your source side by side:

```bash
as -al=prog.lst -o prog.o prog.s      # or add -Wa,-al=prog.lst to a gcc command
```

```text
   1                    .intel_syntax noprefix
   2                    .text
   3                    .globl twice
   4                twice:
   5 0000 488D043F      lea rax, [rdi + rdi]
   6 0004 C3            ret
   7                    .data
   8 0000 0A000000      nums: .long 10, 20
   8      14000000
```

The columns are the line number, the offset *within the current section*, the bytes, and your text. Three things to notice:

- Labels and most directives produce **no bytes**. They only change what the assembler knows.
- The offset starts again at 0 in `.data`, because each section has its own counter. The linker decides later where the sections go.
- `10` appears as `0A 00 00 00`: a 4-byte little-endian number, exactly as it will sit in memory.

:::quiz single
In a listing, a line shows no offset and no bytes. What kind of line could it be?
- [ ] `ret`
- [ ] `.long 0`
- [x] `.globl main`
- [ ] `nop`
> `.globl` only marks a symbol as visible to the linker. `ret` and `nop` are one byte each, and `.long 0` is four zero bytes.
:::

## 4.9 Reading error messages without panic

Error messages name the tool that is unhappy, the place and the reason. Read them in that order, and fix the **first** one before you look at the rest, since later errors are often consequences.

| Message (GNU tools) | Who | What it means | Usual fix |
|---|---|---|---|
| `Error: no such instruction: 'movl …'` | assembler | the mnemonic isn't known in this syntax | check the spelling, or the `.intel_syntax noprefix` line |
| `Error: ambiguous operand size for 'mov'` | assembler | nothing says how many bytes to move | add `byte ptr`, `dword ptr` … |
| `Error: operand size mismatch for 'add'` | assembler | the two operands differ in size | use registers of the same size, or widen one |
| `Error: symbol 'loop' is already defined` | assembler | the same label twice | use local labels: `1:` with `1b` and `1f` |
| `undefined reference to 'foo'` | linker | nobody defined `foo` | link the missing file, add `.globl foo`, check the spelling |
| `multiple definition of 'foo'` | linker | two files define it | rename one, or remove its `.globl` |
| `relocation R_X86_64_32S … can not be used when making a PIE object` | linker | an absolute address in position-independent code | write `[rip + name]` |
| `Segmentation fault` | the kernel, at run time | the program touched memory it doesn't own | gdb: look at the instruction at `rip` (4.6) |

:::quiz single
`gcc main.o sum.o` says "undefined reference to `sum`", yet `sum.s` clearly contains a label `sum:`. What is the likeliest cause?
- [ ] `sum.s` has a syntax error
- [x] `sum.s` has no `.globl sum`, so the label is private to that file
- [ ] The files are in the wrong order
- [ ] `sum` is a reserved word
> Labels are local to their file unless you export them with `.globl`. The order of `.o` files doesn't matter. It matters only for libraries (`.a` files). `nm sum.o` would show a lower-case `t` next to `sum`, meaning a local text symbol.
:::

:::exercise A counter that remembers
Write `long next_ticket(void)` in x86-64. The first call returns 1, the next one 2, and so on. The count must survive between calls, so it can't live in a register. Reserve 8 zero bytes for it in the `.bss` section and address it relative to `rip`.
:::hint
`.bss` holds data that starts as zero: `.zero 8` reserves 8 bytes. `inc qword ptr [rip + count]` adds 1 in memory.
:::
```asm starter
    .intel_syntax noprefix
    .bss
count:
    .zero 8
    .text
    .globl next_ticket
next_ticket:
    mov rax, qword ptr [rip + count]
    inc rax
    ret
```
```asm solution
    .intel_syntax noprefix
    .bss
    .balign 8
count:
    .zero 8                             # 8 bytes that start as zero
    .text
    .globl next_ticket
next_ticket:
    mov rax, qword ptr [rip + count]    # load the old value
    inc rax                             # the new ticket number
    mov qword ptr [rip + count], rax    # store it for the next call
    ret
```
```c tests
long next_ticket(void);
int main(void) {
    CHECK_INT(next_ticket(), 1);
    CHECK_INT(next_ticket(), 2);
    CHECK_INT(next_ticket(), 3);
    for (int i = 0; i < 96; i++) next_ticket();
    CHECK_INT(next_ticket(), 100);
    return CM_DONE();
}
```
- **L2–L5** `.bss` takes no space in the file. The loader provides zero-filled memory when the program starts.
- **L8** `count` has no `.globl`, so it is private to this file, like a `static` variable in C. `next_ticket` is exported.
- **L9** `[rip + count]` gives the distance from the next instruction to `count`, so the code works wherever it is loaded.
- **L11** The starter forgot this store, so every call returned 1. Changing a register never changes memory.
:::

## This module on one page

- **Assembler**: one `.s` file in, one `.o` file out. It leaves gaps for addresses it doesn't know.
- **Linker**: joins `.o` files and libraries, gives every section an address, and fills the gaps.
- **Loader**: maps the file into memory, then jumps to the entry point `_start`.
- `.text` holds code, `.rodata` constants, `.data` variables with a value, `.bss` variables that start as zero.
- `nm` lists symbols, `objdump -d` shows code, `readelf` shows everything else, and gdb shows the running program.

**Which tool do I need?**

| Question | Command |
|---|---|
| Which bytes did this line become? | `as -al` or `objdump -d` |
| Is my symbol exported? | `nm file.o` (capital letter = yes) |
| Why doesn't it link? | read the first linker message, then `nm` on each file |
| Where did it crash? | `gdb ./prog`, `run`, then `x/i $rip` |

## Challenge questions

1. **Where did 9 KB come from?** The `hello` executable above is 9088 bytes, but its code, data and constants total only 40 + 8 + 18 = 66 bytes. Explain where the rest of the size comes from, and how you could make the file much smaller.

:::answer Answer
Most of the file is **padding for page alignment**: each `LOAD` segment must start at a file offset congruent to its virtual address modulo the page size (0x1000), so the segments sit at offsets 0x0, 0x1000 and 0x2000, with zeros in between. The rest is the ELF header (64 bytes), the program headers (4 × 56 bytes), the section headers (64 bytes each), and the symbol and string tables.

To shrink it: strip symbols (`strip hello` or `ld -s`), and pack the segments with `ld -n` (`--nmagic`: no page alignment of segments in the file) or `ld -N` (`--omagic`: text and data in one writable segment, not recommended), which brings the file under 1 KB. Hand-crafting the ELF headers (merging them with code) gets "hello world" below 200 bytes, a well-known stunt. For real programs the padding doesn't matter: it costs disk space, not memory, since only the pages actually used are loaded.
:::

2. **Two definitions, no error.** Two assembly files both define a *local* (non-`.globl`) label called `helper`, and both are linked into one program. Why is there no "multiple definition" error, and what does each file's `call helper` call?

:::answer Answer
Local symbols are not visible outside their object file: they take no part in symbol resolution, which only matches global references to global definitions. In fact, for a call to a local label in the same section, the assembler doesn't even emit a relocation: it computes the relative offset itself. So each file's `call helper` goes to its own `helper`, and the linker never compares them. This is exactly C's `static` functions. Problems only arise when one of them is declared `.globl` and the other file *expected* to call its own local copy but forgot to define it: then the call silently binds to the other file's global function. Making helpers local unless they must be shared is good hygiene in assembly too.
:::

3. **Decode a relocation.** In the executable, the instruction at `0x401011` is `48 8d 35 e8 0f 00 00` (`lea rsi, [rip+0xfe8]`) and `msg` is at `0x402000`. Check that the linker computed the displacement correctly, and explain what would go wrong if it had forgotten the −4 addend from the relocation.

:::answer Answer
The instruction is 7 bytes long, so when it executes, `rip` = 0x401011 + 7 = 0x401018. The displacement field (bytes 3–6) holds `e8 0f 00 00` = 0x0fe8 (little-endian). 0x401018 + 0xfe8 = 0x402000 = `msg`. ✓

The relocation `R_X86_64_PC32 .rodata − 4` is applied to the field at offset 0x14 in the object file (0x401014 in the executable): value = S + A − P = 0x402000 + (−4) − 0x401014 = 0xfe8. Without the −4, the linker would have computed 0x402000 − 0x401014 = 0xfec, and the `lea` would point 4 bytes past the start of the string: the program would print "o, toolchain!\n" plus 4 bytes of whatever followed. The addend compensates for the fact that the displacement is relative to the *next* instruction, not to the displacement field. With an immediate operand after the displacement (as in `mov dword ptr [rip + x], 5`), the addend would be −8.
:::

## Plan your project: a program built by hand

Build a small program from **two source files** with `as` and `ld` directly and a Makefile, then investigate it with the tools of this module.

- `print.s` exports two functions: `print_str(rdi = NUL-terminated string)`, which computes the length and calls `write`, and `print_udec(rdi = unsigned value)`, which prints a number in decimal (reuse Module 2's method).
- `main.s` contains `_start`. It prints a banner, the numbers 1 to 10 and their running sum, then exits with status 0. A global variable `total` in `.data` holds the running sum.

**Design decisions**

- *The interface between the files.* Decide which symbols are global (only `print_str`, `print_udec`, `_start`, and `total` if you want to inspect it) and which registers the helpers may destroy. Following the System V conventions (arguments in `rdi`, caller-saved `rax`, `rcx`, `rdx`, `rsi`, `rdi`, `r8`–`r11`) means the helpers could later be called from C too.
- *Where the conversion buffer lives*: in `print.s`'s `.bss`, local to that file.
- *The build*: a Makefile with `ASFLAGS = -g`, a pattern rule for `.o` files, and a `clean` target.
- *Inspection*: predict, then check with `nm`, `readelf -S`, `readelf -r` and `objdump -d -r`, which symbols are global, which sections each file has, and which instructions need relocations in `main.o` (every reference to a symbol in `print.o` and to `.rodata`).
- *Debugging*: plant a bug (for example forget to save a register the caller relies on, or forget to clear `rdx` before `div`), run under gdb, find it with `starti`, breakpoints and `stepi`, and write down the commands that revealed it.

**Milestones**: (1) `print_str` with a test banner; (2) `print_udec`; (3) the loop in `main.s`; (4) the Makefile; (5) the inspection report; (6) the planted bug and the gdb session.

**Extensions**: make `print.s` an archive (`ar rcs libprint.a print.o`) and link with `-L. -lprint`; build an ARM64 version of `print.s` and run it with `qemu-aarch64`; write a linker script that puts `.rodata` and `.text` in the same segment.

:::answer Full solution with line-by-line explanation
The program as one file, so you can run it here (the two-file version follows):

```asm
# gcc-flags: -nostdlib -static
    .intel_syntax noprefix
    .globl _start, total
    .section .rodata
banner: .asciz "i and running sum\n"
sep:    .asciz " "
nl:     .asciz "\n"
    .data
total:  .quad 0
    .bss
numbuf: .zero 24
    .text
print_str:
    mov rsi, rdi
    xor edx, edx
1:  cmp byte ptr [rsi + rdx], 0
    je 2f
    inc rdx
    jmp 1b
2:  mov eax, 1
    mov edi, 1
    syscall
    ret
print_udec:
    mov rax, rdi
    lea rsi, [rip + numbuf + 24]
    mov ecx, 10
1:  xor edx, edx
    div rcx
    add dl, '0'
    dec rsi
    mov byte ptr [rsi], dl
    test rax, rax
    jnz 1b
    lea rdx, [rip + numbuf + 24]
    sub rdx, rsi
    mov eax, 1
    mov edi, 1
    syscall
    ret
_start:
    lea rdi, [rip + banner]
    call print_str
    mov ebx, 1
.Lloop:
    add qword ptr [rip + total], rbx
    mov rdi, rbx
    call print_udec
    lea rdi, [rip + sep]
    call print_str
    mov rdi, qword ptr [rip + total]
    call print_udec
    lea rdi, [rip + nl]
    call print_str
    inc rbx
    cmp rbx, 10
    jbe .Lloop
    mov eax, 60
    xor edi, edi
    syscall
```

Line by line:

- **L3** `_start` must be global for the linker to use it as the entry point; `total` is exported only so that `nm` and gdb show it as a global.
- **L4–L7** Constant strings, NUL-terminated because `print_str` finds the length by scanning for the 0 byte.
- **L8–L9** `total` in `.data`, initialised to 0 (`.bss` would also start at 0; `.data` makes it visible in `readelf -x .data`).
- **L10–L11** The conversion buffer: 2⁶⁴ − 1 has 20 decimal digits, so 24 bytes leave room.
- **L13–L23** `print_str`: count bytes until the 0 terminator with the base + index addressing mode `[rsi + rdx]`, then `write(1, rsi, rdx)`. The `syscall` instruction overwrites `rcx` and `r11`, so the documented clobber list includes them.
- **L24–L40** `print_udec`, Module 2's method: divide by 10 with `rdx` cleared before every `div`, store the digits from the end of the buffer, then write them. The `1:` label here is a different label from the `1:` in `print_str`: `1b` always means the nearest one backwards.
- **L41–L43** Print the banner. Calls need no stack alignment here because no C code is involved; with `-nostdlib`, `_start` begins with `rsp` 16-byte aligned anyway.
- **L44** `rbx` holds `i`. The helpers only touch `rax`, `rcx`, `rdx`, `rsi`, `rdi` (and the kernel's `rcx`, `r11`), so `rbx` survives, as it would under the C convention.
- **L46** `add qword ptr [rip + total], rbx` updates the global directly in memory: a read-modify-write in one x86 instruction.
- **L47–L54** Print `i`, a space, the running total and a newline.
- **L55–L57** Loop while `i <= 10`. `jbe` (unsigned "below or equal") works here because `i` is positive.
- **L58–L60** `exit(0)`.

The output:

```text
i and running sum
1 1
2 3
3 6
4 10
5 15
6 21
7 28
8 36
9 45
10 55
```

:::

:::answer The two-file version, the Makefile, the inspection and the debugging session
The two files and the Makefile, for your own machine:

```asm norun
# ---------------- print.s ----------------
    .intel_syntax noprefix
    .globl print_str, print_udec
    .bss
numbuf: .zero 24                   # local to this file: 20 digits are enough for 2^64-1
    .text
# print_str(rdi = NUL-terminated string). Clobbers rax, rcx, rdx, rsi, rdi, r11.
print_str:
    mov rsi, rdi                   # write's buffer argument
    xor edx, edx                   # length = 0
1:  cmp byte ptr [rsi + rdx], 0    # find the terminator
    je 2f
    inc rdx
    jmp 1b
2:  mov eax, 1                     # write(1, rsi, rdx)
    mov edi, 1
    syscall
    ret
# print_udec(rdi = unsigned value). Clobbers rax, rcx, rdx, rsi, rdi, r11.
print_udec:
    mov rax, rdi
    lea rsi, [rip + numbuf + 24]   # fill from the end
    mov ecx, 10
1:  xor edx, edx
    div rcx                        # rax = quotient, rdx = digit
    add dl, '0'
    dec rsi
    mov byte ptr [rsi], dl
    test rax, rax
    jnz 1b
    lea rdx, [rip + numbuf + 24]
    sub rdx, rsi                   # length
    mov eax, 1
    mov edi, 1
    syscall
    ret
```

```asm norun
# ---------------- main.s ----------------
    .intel_syntax noprefix
    .globl _start, total
    .section .rodata
banner: .asciz "i and running sum\n"
sep:    .asciz " "
nl:     .asciz "\n"
    .data
total:  .quad 0
    .text
_start:
    lea rdi, [rip + banner]
    call print_str
    mov ebx, 1                     # i (rbx: not touched by the helpers)
.Lloop:
    add qword ptr [rip + total], rbx
    mov rdi, rbx
    call print_udec
    lea rdi, [rip + sep]
    call print_str
    mov rdi, qword ptr [rip + total]
    call print_udec
    lea rdi, [rip + nl]
    call print_str
    inc rbx
    cmp rbx, 10
    jbe .Lloop
    mov eax, 60                    # exit(0)
    xor edi, edi
    syscall
```

```make norun
ASFLAGS = -g
prog: main.o print.o
	ld main.o print.o -o $@
%.o: %.s
	as $(ASFLAGS) $< -o $@
clean:
	rm -f prog *.o
```

**What the inspection shows** (two-file version): `nm main.o` lists `T _start`, `D total`, `U print_str` and `U print_udec` (undefined: resolved by the linker from `print.o`), and the local `r banner` etc.; `nm print.o` shows `T print_str`, `T print_udec` and `b numbuf`. `readelf -r main.o` lists `R_X86_64_PLT32` relocations for the two calls (the x86-64 assembler uses PLT32 for calls to undefined functions; when linking statically, `ld` resolves them to direct calls) and `R_X86_64_PC32` relocations for every `[rip + …]` reference to `.rodata` and `.data`. `print.o` needs relocations only for `numbuf`, since its calls are internal.

**The planted bug**: deleting `xor edx, edx` from `print_udec` makes the program die with "Floating point exception" while printing the first number. Under gdb, `run` stops at the faulting `div rcx`; `info registers rdx` shows a large value left over from the previous `write` (the length of the banner, 18, so `rdx:rax` = 18 × 2⁶⁴ + 1), and the quotient of that by 10 doesn't fit in 64 bits, which raises the #DE divide error. The fix is the missing line. The session, in four commands: `run`, `x/i $rip`, `info registers rax rdx rcx`, and a look at the source.
:::

## Five books, one chapter

:::merge
all: Assembling and linking are separate jobs. Let `make` remember the commands, and learn the debugger on the first day, not on the day of the first disaster.
csapp | explains what the linker really does with symbols and addresses.
hyde | shows how to split a growing project into files and automate the build.
armsmith | covers make, gdb, cross-compiling and version control for ARM.
differ: The tools have different names: `ml64` and `link` on Windows, `as` and `ld` on Linux. The steps are identical, and error messages fall into the same three groups (section 4.9).
:::

**Further reading on this topic**

:::books
duntemann | Chapters 5 and 6 | Edit, assemble, link and debug, described at walking pace
levine | Chapters 1–3 | The history and the details, for the curious
:::
