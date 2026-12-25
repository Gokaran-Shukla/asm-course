---
title: "Linkers, Loaders and ELF"
part: Part III · Tools and Techniques
focus: ★★ Advanced
time: 11 h
summary: From object files to a running process. Object files - sections, symbols, relocations (R_X86_64_PC32, PLT32, GOTPCREL, 64) and what the assembler leaves for the linker; static linking - symbol resolution, strong, weak and common symbols, section merging, relocation; ELF executables - program headers, segments and permissions, the entry point; what execve and the dynamic loader do, the auxiliary vector, constructors in .init_array; position-independent code and ASLR; dynamic linking - the GOT, the PLT, lazy and immediate binding, RELRO, copy relocations, symbol interposition and visibility; thread-local storage through fs; linker-generated symbols such as __start_section and linker scripts. Project - a shared library written in assembly, with its relocations, PLT stubs and GOT entries examined before and after the first call.
tag: How separate files become one program, and how that program finds its libraries when it starts.
first: 1,2,3,4,5
---

Every program in this course went through an assembler, a linker and a loader before its first instruction ran. This module opens those boxes. Knowing them explains error messages ("undefined reference", "relocation R_X86_64_32 against … can not be used when making a PIE object"), the `@PLT` and `@GOTPCREL` suffixes you've been writing, how shared libraries share code, and what a program's memory looks like when it starts.

:::start
plain: An object file is a letter with blanks: "please call ______". The linker knows all the addresses and fills in the blanks. For shared libraries, some blanks stay empty until the program starts, and the dynamic linker completes them then.
can: explain every "undefined reference" and "multiple definition"
can: follow a call from your code through the PLT and the GOT
can: read the main parts of an ELF file
words: object file, symbol, relocation, linker, loader, dynamic linker, ELF, GOT, PLT, position-independent code, ASLR
:::

## 22.1 Object files and relocations

`as` (or `gcc -c`) produces a **relocatable object file** (ELF type REL): sections with bytes, a symbol table, and **relocations**, notes that say "at offset X in section S, insert a value computed from symbol Y once addresses are known". The assembler can't know where code and data will end up, or where external symbols are, so every reference to a symbol in another section or file becomes a relocation:

| Relocation (x86-64) | Field | Value inserted | Produced by |
|---|---|---|---|
| `R_X86_64_PC32` | 32-bit | S + A − P (PC-relative) | `lea rax, [rip + data]`, `mov eax, [rip + x]` |
| `R_X86_64_PLT32` | 32-bit | L + A − P (to the PLT entry, or the function itself) | `call f@PLT`, `call f` |
| `R_X86_64_GOTPCREL(X)` | 32-bit | G + GOT + A − P (to the symbol's GOT slot) | `mov rax, [rip + x@GOTPCREL]` |
| `R_X86_64_64` | 64-bit | S + A (absolute address) | `.quad symbol`, `movabs rax, offset symbol` |
| `R_X86_64_32S` | 32-bit signed | S + A (absolute) | `mov eax, offset x` (not allowed in PIE) |

(S = the symbol's address, A = addend, P = the address being patched, L = PLT entry, G = GOT slot.) `objdump -dr file.o` shows each relocation next to the instruction it patches; `readelf -r` lists them.

The `R_X86_64_32S` row explains a common error: absolute 32-bit addresses only work if the program is loaded in the low 2 GiB, which a position-independent executable is not, so the linker refuses them ("recompile with -fPIE"). Use RIP-relative addressing.

:::quiz single
`call printf@PLT` appears in an object file. What does the 4-byte displacement in the `call` instruction contain before linking?
- [ ] printf's address in libc
- [x] a placeholder (usually 0 plus the addend) with an `R_X86_64_PLT32` relocation telling the linker to fill in the distance to printf's PLT entry
- [ ] the address of the GOT
- [ ] nothing: the instruction is incomplete and has fewer bytes
> The assembler emits the full instruction with a placeholder and a relocation. `objdump -dr` shows it as `e8 00 00 00 00` followed by the relocation record.
:::

## 22.2 Static linking

The linker (`ld`, usually invoked by `gcc`) combines object files:

1. **Symbol resolution**: every undefined symbol must be defined by exactly one object (or a library). Two strong definitions of the same symbol: "multiple definition". None: "undefined reference". A **weak** definition loses to a strong one. Archives (`.a`) are searched for members that define still-undefined symbols, in command-line order, which is why `-lm` must come after the files that use it.
2. **Section merging**: all `.text` sections become one output `.text`, all `.data` one `.data`, and so on (a linker script decides the order and placement).
3. **Relocation**: with final addresses known, each relocation is computed and patched into the bytes.

The linker also creates symbols: `_start` comes from `crt1.o`, `__bss_start`, `_end`, and, for every section whose name is a valid C identifier, **`__start_name`** and **`__stop_name`** around its contents (Module 17's project used them to find all registered tests).

:::quiz single
Two object files both define a global function `helper` (strong definitions). What happens at link time?
- [ ] the first one on the command line wins
- [x] "multiple definition of `helper`" error
- [ ] the linker keeps both and picks one at run time
- [ ] the second one wins
> Two strong definitions conflict. A weak definition plus a strong one is allowed (the strong one wins); `static` functions are local to their file and never conflict.
:::

:::exercise Iterate over a custom section
Several places in a program register values by emitting them into a section named `myvals`. Write `long sum_myvals(void)` in x86-64 that adds all of them, from `__start_myvals` to `__stop_myvals` (symbols the linker defines).
```asm starter
    .intel_syntax noprefix
    .section myvals, "aw"
    .quad 5
    .section .text
    .pushsection myvals, "aw"
    .quad 7, 9
    .popsection
    .globl sum_myvals
sum_myvals:
    lea rsi, [rip + __start_myvals]
    lea rdx, [rip + __stop_myvals]
    xor eax, eax
1:  cmp rsi, rdx
    jae 2f
    add rax, qword ptr [rsi]
    add rsi, 4
    jmp 1b
2:  ret
```
```asm solution
    .intel_syntax noprefix
    .section myvals, "aw"
    .quad 5                             # one registration
    .section .text
    .pushsection myvals, "aw"
    .quad 7, 9                          # two more, from another place in the file
    .popsection
    .globl sum_myvals
sum_myvals:
    lea rsi, [rip + __start_myvals]     # first byte of the merged section
    lea rdx, [rip + __stop_myvals]      # one past its last byte
    xor eax, eax
1:  cmp rsi, rdx
    jae 2f
    add rax, qword ptr [rsi]
    add rsi, 8                          # one .quad per entry
    jmp 1b
2:  ret
```
```c tests
long sum_myvals(void);
int main(void) {
    CHECK_INT(sum_myvals(), 21);
    return CM_DONE();
}
```
- **L2–L7** Values are emitted into `myvals` from two places; the linker concatenates all `myvals` input sections (from every object file) into one output section.
- **L10–L11** `__start_myvals` and `__stop_myvals` exist because the section name is a valid C identifier and the section is referenced; they need no declaration.
- **L16** Each entry is 8 bytes. The starter advanced by 4, reading misaligned qwords made of halves of neighbouring entries (5 + 7·2³² + …).
- The pattern scales to registrations spread over many object files and libraries: the kernel's `__initcall` tables, test frameworks, plugin registries.
:::

## 22.3 ELF executables and loading

An executable (ELF type EXEC, or DYN for position-independent ones) adds **program headers** describing **segments**, which is what the loader uses (sections are for linkers and tools):

| Segment (`readelf -l`) | Contains | Permissions |
|---|---|---|
| `LOAD` | ELF header, `.rodata`, `.eh_frame` … | R |
| `LOAD` | `.text`, `.plt` | R E |
| `LOAD` | `.data`, `.got`, `.bss` (memory size > file size) | RW |
| `DYNAMIC` | the `.dynamic` table for the dynamic loader | |
| `INTERP` | the path of the dynamic loader, `/lib64/ld-linux-x86-64.so.2` | |
| `GNU_STACK` | stack permissions (RW, not executable, from `.note.GNU-stack`) | |
| `GNU_RELRO` | data to make read-only after relocation | |
| `TLS` | the template for thread-local storage | |

`execve` maps the `LOAD` segments with their permissions, sets up the stack (argc, argv, envp, then the **auxiliary vector**: page size, the program headers' address, `AT_RANDOM`, the entry point…) and, if there's an `INTERP`, starts the dynamic loader instead of the program. The loader maps the needed libraries, performs relocations, runs constructors (functions listed in **`.init_array`**, e.g. C++ global constructors and `__attribute__((constructor))`), and jumps to `_start`, which calls `__libc_start_main(main, …)`.

:::exercise A constructor
Write a function `setup` in x86-64 that sets the global `init_flag` (defined in your file, initially 0) to 42, and register it so it runs automatically **before** `main`, by putting its address in the `.init_array` section.
```asm starter
    .intel_syntax noprefix
    .data
    .balign 8
    .globl init_flag
init_flag: .quad 0
    .balign 8
    .quad setup
    .text
setup:
    mov qword ptr [rip + init_flag], 42
    ret
```
```asm solution
    .intel_syntax noprefix
    .data
    .balign 8
    .globl init_flag
init_flag: .quad 0
    .section .init_array, "aw"      # array of function pointers run before main
    .balign 8
    .quad setup                     # register setup
    .text
setup:
    mov qword ptr [rip + init_flag], 42
    ret
```
```c tests
extern long init_flag;
int main(void) {
    CHECK_INT(init_flag, 42);
    return CM_DONE();
}
```
- **L6–L8** `.init_array` is an array of 8-byte function pointers; the loader (for libraries) or `__libc_start_main` (for the executable) calls each one before `main`. The starter put the pointer in `.data`, where it's just a number nobody calls, so `init_flag` stayed 0.
- The `.quad setup` is an absolute address, so in a position-independent executable the linker adds an `R_X86_64_RELATIVE` dynamic relocation that the loader applies before calling the constructors.
- `.fini_array` works the same way for functions run after `main` returns (and on `exit`).
:::

:::quiz multi
Which happen before `main` runs in a dynamically linked program?
- [x] the dynamic loader maps the needed shared libraries
- [x] functions listed in `.init_array` are called
- [x] relocations such as `R_X86_64_RELATIVE` and `GLOB_DAT` are applied
- [ ] all PLT entries are resolved, even with lazy binding
> With lazy binding, jump slots are resolved at each function's first call. Everything else in the list happens during start-up.
:::

## 22.4 Position-independent code and ASLR

Modern Linux distributions build executables as **PIE** (position-independent executables) so that the kernel can load them at a random address each run (**ASLR**), together with random stack, heap and library addresses. This makes attacks that need known addresses much harder (Module 24). Position independence means:

- code and data inside the module are addressed **RIP-relative** (`lea rax, [rip + x]`): the distance between them is fixed at link time even though the absolute addresses aren't;
- absolute addresses stored in data (pointer tables, `.init_array`) need **dynamic relocations** (`R_X86_64_RELATIVE`: "add the load base") applied by the loader;
- symbols in **other** modules (libraries) are reached through the **GOT**.

Jump tables avoid relocations by storing **offsets relative to the table** instead of addresses, as gcc does (Module 18's project).

:::exercise A position-independent jump table
Write `long dispatch(long op, long x)` in x86-64 with a jump table of 32-bit **relative** offsets (each entry `.long label - table`): op 0 returns x + 1, op 1 returns 2x, op 2 returns −x; any other op (including negative) returns 0.
```asm starter
    .intel_syntax noprefix
    .text
    .globl dispatch
dispatch:
    cmp rdi, 2
    ja 9f
    lea rdx, [rip + tab]
    movsxd rax, dword ptr [rdx + rdi*4]
    jmp rax
10: lea rax, [rsi + 1]
    ret
11: lea rax, [rsi + rsi]
    ret
12: mov rax, rsi
    neg rax
    ret
9:  xor eax, eax
    ret
    .section .rodata
    .balign 4
tab: .long 10b - tab, 11b - tab, 12b - tab
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl dispatch
dispatch:
    cmp rdi, 2
    ja 9f                                 # unsigned: also rejects negative op
    lea rdx, [rip + tab]                  # table address (RIP-relative: position independent)
    movsxd rax, dword ptr [rdx + rdi*4]   # offset of the target from the table
    add rax, rdx                          # absolute target = table + offset
    jmp rax
10: lea rax, [rsi + 1]
    ret
11: lea rax, [rsi + rsi]
    ret
12: mov rax, rsi
    neg rax
    ret
9:  xor eax, eax
    ret
    .section .rodata
    .balign 4
tab: .long 10b - tab, 11b - tab, 12b - tab   # differences: constants at link time, no relocations
```
```c tests
long dispatch(long op, long x);
int main(void) {
    CHECK_INT(dispatch(0, 10), 11);
    CHECK_INT(dispatch(1, 10), 20);
    CHECK_INT(dispatch(2, 10), -10);
    CHECK_INT(dispatch(3, 10), 0);
    CHECK_INT(dispatch(-1, 10), 0);
    return CM_DONE();
}
```
- **L5–L6** One unsigned comparison handles both out-of-range directions (Module 18).
- **L7–L8** Form the table's address RIP-relative, then load the 32-bit entry and sign-extend it (targets may lie before the table).
- **L9** Add the table's run-time address to turn the offset into an address. The starter jumped to the raw offset, a small number that isn't a mapped address: SIGSEGV.
- **L22** `10b - tab` is a difference between a label in `.text` and one in `.rodata`; both are in the same module, so the linker computes it as a constant. Each entry is 4 bytes instead of 8, and the table needs no dynamic relocation, so it can stay in read-only memory.
:::

## 22.5 Dynamic linking: GOT and PLT

A shared library is loaded at an address unknown until run time, and so is every function it exports. Code is shared between processes and must not be patched, so the patching happens in **data** instead:

- The **Global Offset Table** (GOT) is an array of addresses in a writable data page. Code refers to an external variable `x` with `mov rax, [rip + x@GOTPCREL]` (load the address from the GOT slot, RIP-relative), then accesses `[rax]`. The loader fills the slot (`R_X86_64_GLOB_DAT` relocation).
- The **Procedure Linkage Table** (PLT) is a set of small stubs in the code, one per external function: `call printf@PLT` calls the stub, which jumps through printf's GOT slot (`jmp [rip + printf@GOT]`, `R_X86_64_JUMP_SLOT`).
- **Lazy binding**: initially each function's GOT slot points back into the PLT, to code that pushes the function's index and calls the loader's resolver; the resolver looks up the symbol, writes its real address into the slot, and jumps there. Later calls go straight through. The project shows the slot changing in gdb.
- **Immediate binding** (`-z now`, `LD_BIND_NOW=1`) resolves everything at start-up; with **full RELRO** (`-z relro -z now`, the default on many distributions) the GOT is then made read-only, so it can't be overwritten by a memory-corruption bug. `-fno-plt` makes the compiler call through the GOT directly (`call [rip + f@GOTPCREL]`).

**Copy relocations**: when the main executable (not compiled as PIC code for data) uses a library's variable directly, the linker reserves space for it in the executable's `.bss` and emits `R_X86_64_COPY`: the loader copies the initial value there, and the library's own GOT entry is redirected to the executable's copy. The project shows `greet_count` living in `main`'s `.bss`.

**Interposition**: by default, a global symbol in a shared library can be overridden by a definition in the executable or an earlier library (`LD_PRELOAD`), which is why calls between functions of the same library also go through the PLT. `-fvisibility=hidden` (or `.hidden sym`) makes symbols internal: direct calls, faster code, smaller symbol tables.

:::exercise Read an external variable through the GOT
The C side defines `long ext_var`. Write `long read_ext(void)` in x86-64 that returns its value by loading its address from the GOT (`ext_var@GOTPCREL`), as code in a shared library must.
```asm starter
    .intel_syntax noprefix
    .text
    .globl read_ext
read_ext:
    mov rax, qword ptr [rip + ext_var@GOTPCREL]
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl read_ext
read_ext:
    mov rax, qword ptr [rip + ext_var@GOTPCREL]   # rax = &ext_var (from its GOT slot)
    mov rax, qword ptr [rax]                      # rax = ext_var
    ret
```
```c tests
long ext_var = 1234;
long read_ext(void);
int main(void) {
    CHECK_INT(read_ext(), 1234);
    ext_var = -7;
    CHECK_INT(read_ext(), -7);
    return CM_DONE();
}
```
- **L5** The GOT slot holds the variable's **address**: this load gets `&ext_var`. The starter stopped there and returned the address.
- **L6** A second load gets the value.
- When the variable turns out to be defined in the same executable, the linker may **relax** the first instruction into `lea rax, [rip + ext_var]` (no GOT access at all); `objdump -d` of the final program shows it. The meaning is unchanged.
:::

:::quiz multi
Which statements about the PLT and GOT are true?
- [x] PLT stubs are code; GOT entries are data
- [x] with lazy binding, a function's GOT slot initially points back into the PLT
- [ ] each call through the PLT invokes the dynamic loader
- [x] full RELRO makes the GOT read-only after start-up
- [ ] the GOT is only used for functions, not variables
> Only the first call of each function invokes the resolver (with lazy binding). Variables in other modules are also reached through GOT entries.
:::

:::quiz single
Why do shared libraries use GOT entries instead of patching the code with the final addresses?
- [ ] code pages can't be patched at all
- [x] patching code would make each process's copy of the library's code different, so the pages couldn't be shared between processes (and code pages would have to be writable)
- [ ] the GOT is faster than direct calls
- [ ] to support threads
> Keeping all address-dependent values in a small data area means the code is identical in every process: it's mapped once in physical memory and stays read-only and executable.
:::

:::quiz single
What does `-fvisibility=hidden` change for a shared library?
- [ ] it hides the library from `ldd`
- [x] symbols are not exported unless marked visible, so internal calls can be direct and the dynamic symbol table is smaller
- [ ] it encrypts the code
- [ ] it disables ASLR for the library
> Hidden symbols can't be interposed, so the compiler and linker can bind references to them directly instead of through the PLT/GOT. The public API is marked with `__attribute__((visibility("default")))`.
:::

:::quiz single
Why does a function compiled into an executable with `-fno-pie -no-pie` use `mov eax, offset x` (an `R_X86_64_32S` relocation) without problems, while the same code fails to link into a PIE?
- [x] a non-PIE executable is loaded at a fixed address below 2 GiB, so a 32-bit absolute address is enough; a PIE can be loaded anywhere in the 64-bit space
- [ ] PIE executables don't support the `mov` instruction
- [ ] 32-bit relocations are slower
- [ ] the linker has a bug
> Absolute 32-bit addresses assume the small code model with a low, fixed load address. Position-independent code uses RIP-relative addressing instead.
:::

## 22.6 Thread-local storage

`__thread long counter;` (C11 `_Thread_local`) gives each thread its own copy. On x86-64 Linux the `fs` segment base points to the current thread's control block; thread-local variables sit at fixed offsets from it:

```asm norun
    mov rax, qword ptr fs:counter@tpoff      # local-exec model (in the executable itself)
    mov rax, qword ptr fs:0                  # fs:0 holds the thread pointer itself
```

Code in shared libraries uses the general-dynamic model, which calls `__tls_get_addr` (or the faster TLS descriptors) to find the variable. Each thread creation copies the `TLS` segment's template. ARM64 uses `tpidr_el0` (`mrs x0, tpidr_el0`), RISC-V the `tp` register.

## 22.7 Linker scripts

The linker's default script (`ld --verbose`) places sections into segments; a custom script controls it completely, which is how kernels, bootloaders and firmware are laid out (Module 23):

```text
ENTRY(_start)
SECTIONS {
    . = 0x100000;                 /* load address */
    .text   : { *(.text.boot) *(.text*) }
    .rodata : { *(.rodata*) }
    .data   : { *(.data*) }
    .bss    : { __bss_start = .; *(.bss*) *(COMMON); __bss_end = .; }
}
```

`.` is the location counter, as in the assembler; symbols defined in the script (`__bss_start`) can be used by code, e.g. to clear `.bss` before C code runs.

## 22.8 ARM64 and RISC-V

The same concepts with different relocations: ARM64 code reaches a GOT slot with `adrp x0, :got:sym` / `ldr x0, [x0, :got_lo12:sym]`, and local data with `adrp` / `add :lo12:`; RISC-V uses `auipc` with `%pcrel_hi` / `%pcrel_lo` (local) or `%got_pcrel_hi` (GOT), and `la` expands to the GOT form in position-independent code (Module 11).

:::exercise ARM64: an external variable through the GOT
The C side defines `long ext_var`. Write `long read_ext_arm(void)` in ARM64 that loads its address from the GOT and returns its value.
```arm64 starter
    .text
    .globl read_ext_arm
read_ext_arm:
    adrp x0, :got:ext_var
    ldr x0, [x0, :got_lo12:ext_var]
    ret
```
```arm64 solution
    .text
    .globl read_ext_arm
read_ext_arm:
    adrp x0, :got:ext_var              // the 4 KiB page containing ext_var's GOT slot
    ldr x0, [x0, :got_lo12:ext_var]    // the slot: x0 = &ext_var
    ldr x0, [x0]                       // x0 = ext_var
    ret
```
```c tests
long ext_var = 777;
long read_ext_arm(void);
int main(void) {
    CHECK_INT(read_ext_arm(), 777);
    ext_var = 1;
    CHECK_INT(read_ext_arm(), 1);
    return CM_DONE();
}
```
- **L4–L5** `adrp` + `ldr` with the `:got:` / `:got_lo12:` operators load the GOT slot, which holds the variable's address. The starter returned that address.
- **L6** The value itself.
:::

:::exercise RISC-V: PC-relative addressing with %pcrel_hi and %pcrel_lo
Write `get_entry(i)` in RISC-V returning the i-th doubleword of a table in `.rodata` (provided in the starter). Form the table's address with `auipc` + `%pcrel_hi` and `addi` + `%pcrel_lo` (whose operand is the label of the `auipc`), then index it.
```riscv starter
    .globl get_entry
    .text
get_entry:
1:  auipc t0, %pcrel_hi(table)
    addi t0, t0, %pcrel_lo(1b)
    slli a0, a0, 2
    add t0, t0, a0
    ld a0, 0(t0)
    ret
    .section .rodata
    .balign 8
table: .dword 11, 22, 33, 44
```
```riscv solution
    .globl get_entry
    .text
get_entry:
1:  auipc t0, %pcrel_hi(table)     # t0 = pc + upper part of (table - pc)
    addi t0, t0, %pcrel_lo(1b)     # + lower 12 bits, computed relative to the auipc at 1:
    slli a0, a0, 3                 # i * 8 bytes
    add t0, t0, a0
    ld a0, 0(t0)
    ret
    .section .rodata
    .balign 8
table: .dword 11, 22, 33, 44
```
```riscv tests
    .globl tests
    .text
tests:
    addi sp, sp, -16
    sd ra, 8(sp)
    li a0, 0
    call get_entry
    CHECK_EQ a0, 11, "table[0]"
    li a0, 2
    call get_entry
    CHECK_EQ a0, 33, "table[2]"
    li a0, 3
    call get_entry
    CHECK_EQ a0, 44, "table[3]"
    ld ra, 8(sp)
    addi sp, sp, 16
    ret
```
- **L4–L5** This is exactly what `la t0, table` expands to: the `%pcrel_lo` operand names the `auipc`'s label because the low part must be computed from the same pc as the high part.
- **L6** Entries are 8 bytes. The starter scaled by 4, so `table[2]` read the second entry (22).
:::

:::quiz single
In the project, `main` uses `greet_count` from `libgreet.so`, yet gdb shows the variable in `main`'s `.bss`. Why?
- [ ] the library was linked statically
- [x] a copy relocation: the executable (compiled without PIC data access) reserved space for the variable, the loader copied its initial value there, and the library's GOT entry points to that copy
- [ ] gdb shows the wrong section
- [ ] the variable is thread-local
> Code compiled for an executable addresses its data directly, not through the GOT, so the variable must be at a link-time-known position in the executable. Both modules then use the same copy.
:::

:::quiz single
Which `readelf` option lists the segments with their permissions?
- [ ] `-S`
- [x] `-l`
- [ ] `-s`
- [ ] `-r`
> `-l` (program headers) shows segments; `-S` sections, `-s` symbols, `-r` relocations, `-d` the dynamic section.
:::

## 22.9 Libraries, and why the order on the command line matters

A static library (`libm.a`) is just a bag of object files. The linker doesn't take the whole bag, and its rule explains a famous annoyance. It reads the command line **from left to right** and keeps a list of names that are still missing:

- An object file (`.o`) is always added. Its definitions are taken off the list, and its missing names are put on it.
- For a library (`.a`), the linker looks at the list *as it is at that moment*. It takes only the members that define something on the list.

So `gcc -lm main.o` can fail where `gcc main.o -lm` works. When the library comes first, nothing is missing yet, nothing is taken, and the linker never looks back. The rule of thumb is: **libraries go last**, and a library goes after everything that uses it.

**Putting your own function in between.** Sometimes you want to catch every call to a library function, for instance to log each `malloc`. There are three moments at which you can step in:

| When | How | Needs |
|---|---|---|
| compile time | a header with `#define malloc(n) mymalloc(n)` | the source code |
| link time | `-Wl,--wrap,malloc`: calls go to `__wrap_malloc`, and the original is `__real_malloc` | the object files |
| run time | `LD_PRELOAD=./mylib.so ./prog` | only the program |

The third one works because the dynamic linker searches the libraries in order and takes the first definition it finds. Memory checkers and profilers are built this way. It has no effect on static programs, and the system ignores it for programs with special privileges.

:::quiz single
`libb.a` uses functions from `liba.a`, and `main.o` uses only `libb.a`. Which command works?
- [ ] `gcc liba.a libb.a main.o`
- [ ] `gcc main.o liba.a libb.a`
- [x] `gcc main.o libb.a liba.a`
- [ ] All of them
> `main.o` puts b's functions on the list, then `libb.a` supplies them and adds a's functions, and then `liba.a` supplies those. In the second command the linker visits `liba.a` before anyone has asked for it.
:::

## 22.10 Read an ELF header with your own code

Tools like `file` and `readelf` aren't magic. An ELF file starts with a 64-byte header at fixed offsets:

| Offset | Size | Field | Typical value |
|---|---|---|---|
| 0 | 4 | magic number | `7f 45 4c 46`, which is `\x7fELF` |
| 4 | 1 | class | 1 = 32-bit, 2 = 64-bit |
| 5 | 1 | byte order | 1 = little-endian |
| 16 | 2 | type | 1 = object file, 2 = executable, 3 = shared or PIE |
| 18 | 2 | machine | 62 = x86-64, 183 = AArch64, 243 = RISC-V |
| 24 | 8 | entry point | the address of `_start` |
| 32 | 8 | offset of the program headers | usually 64 |

:::exercise Which processor is this file for?
Write `int elf_machine(const unsigned char *p, long n)` in x86-64. If the `n` bytes at `p` begin with a complete 64-byte header of a 64-bit little-endian ELF file, return its machine number. Otherwise return −1.
:::hint
Check the length before you read anything. The magic number can be compared in one go as a 32-bit little-endian value: `0x464c457f`.
:::
```asm starter
    .intel_syntax noprefix
    .text
    .globl elf_machine
elf_machine:
    mov eax, -1
    cmp dword ptr [rdi], 0x7f454c46
    jne 1f
    movzx eax, word ptr [rdi + 18]
1:  ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl elf_machine
elf_machine:
    mov eax, -1
    cmp rsi, 64                          # is the header complete?
    jl 1f
    cmp dword ptr [rdi], 0x464c457f      # 7f 'E' 'L' 'F', little-endian
    jne 1f
    cmp word ptr [rdi + 4], 0x0102       # class 2, byte order 1
    jne 1f
    movzx eax, word ptr [rdi + 18]       # the machine
1:  ret
```
```c tests
int elf_machine(const unsigned char *p, long n);
int main(void) {
    unsigned char h[64] = {0x7f, 'E', 'L', 'F', 2, 1, 1};
    h[16] = 3; h[18] = 62;
    CHECK_INT(elf_machine(h, 64), 62);
    h[18] = 183;
    CHECK_INT(elf_machine(h, 64), 183);
    CHECK_INT(elf_machine(h, 63), -1);
    h[4] = 1;
    CHECK_INT(elf_machine(h, 64), -1);
    h[4] = 2; h[1] = 'e';
    CHECK_INT(elf_machine(h, 64), -1);
    return CM_DONE();
}
```
- **L6–L7** Never trust a file. A length check comes before the first read.
- **L8** In memory the bytes are `7f 45 4c 46`. As a little-endian number, the *last* byte is the most significant one, so the constant looks reversed. The starter wrote it in reading order, and it never matched.
- **L10** Two one-byte checks in a single 16-bit comparison: class 2 at the lower address, order 1 above it.
- **L12** 62 is `EM_X86_64`. The number is only 16 bits wide, hence `movzx`.
:::

## This module on one page

- **Section** = the linker's view (`.text`, `.data`). **Segment** = the loader's view (what to map, and with which rights).
- A **relocation** says: put the address of symbol S here, calculated in this way.
- Strong beats weak, and two strong definitions are an error.
- Libraries come last on the command line.
- A call to a shared library goes through the **PLT**, which jumps to the address in the **GOT**.
- ASLR works because position-independent code uses only distances, not absolute addresses.

**Which command answers it?**

| Question | Command |
|---|---|
| Which symbols are missing? | `nm -u file.o` |
| Which libraries does it need? | `readelf -d prog`, lines marked NEEDED |
| What will be patched? | `readelf -r file.o` |
| What gets mapped where? | `readelf -l prog` |

## Challenge questions

1. **Undefined reference.** `gcc -lm main.c` fails with "undefined reference to `sqrt`", but `gcc main.c -lm` works. Why?

:::answer Answer
The linker processes inputs left to right and pulls members out of an archive (or, for shared libraries with `--as-needed`, keeps the library) only if they define symbols that are undefined **at that point**. When `-lm` comes first, nothing is undefined yet, so libm contributes nothing; `main.o`, processed afterwards, introduces the undefined `sqrt` but no later input defines it. Put libraries after the objects that use them (and, for archives that depend on each other, in dependency order or inside `--start-group … --end-group`).
:::

2. **Calls inside a library.** In a shared library, function `a` calls function `b` defined in the same library. Why does gcc by default emit `call b@PLT`, and how do you get a direct call?

:::answer Answer
ELF's default rule is symbol interposition: a global `b` may be overridden by a definition in the executable or in an `LD_PRELOAD` library, and calls must then reach the overriding version. Going through the PLT/GOT lets the loader direct the call to whichever `b` wins. To get a direct `call b`: make `b` non-interposable with `__attribute__((visibility("hidden")))` or `-fvisibility=hidden` (exporting only the API), declare it `static`, link with `-Bsymbolic` (bind references within the library to its own definitions), or compile with `-fno-semantic-interposition`.
:::

3. **Where is main?** A static non-PIE executable's `main` is at 0x401136 every run; a PIE's `main` changes every run, but its last three hex digits stay the same. Why those three?

:::answer Answer
ASLR randomises the load base in units of pages (4 KiB = 0x1000), so only the page-number bits change; the offset within the page, the last 12 bits (three hex digits), is fixed by the linker. The same holds for libraries and the stack's page alignment. This is also why tools show offsets like `0x1139` that become `0x555555555139` under gdb (which disables ASLR, using a fixed base).
:::

## Plan your project: a shared library in assembly

Write a shared library in assembly that exports a function and a variable, use it from a C program, and examine every mechanism of this module in the result.

**The library** `libgreet.so` exports `greet(const char *name)`, which increments the exported counter `greet_count` and prints a greeting with the count, calling `printf` from libc.

**Requirements**

- Accesses to the exported variable go through the GOT (`@GOTPCREL`), calls to libc through the PLT (`@PLT`); local data (the format string) RIP-relative.
- `.type` and `.size` for both symbols, and a `.note.GNU-stack` section.
- Build with `gcc -shared -o libgreet.so greet.s` and link the program with `-L. -lgreet -Wl,-rpath,'$ORIGIN'` (so the loader finds the library next to the executable) and `-Wl,-z,lazy` (lazy binding, to observe it).

**Inspection**

1. `readelf -d main`: the needed libraries and the run path.
2. `readelf -r libgreet.so` and `readelf -r main`: which relocations each module asks the loader to apply.
3. `objdump -d -j .plt -j .plt.sec main`: the PLT stubs.
4. gdb: the GOT slot of `greet` before and after the first call; where `greet_count` lives.

**Extensions**: build with `-z now` and observe that the slot is filled before `main`; mark an internal helper `.hidden` and compare relocations; run with `LD_DEBUG=bindings,symbols`; write a second library that defines its own `greet` and preload it with `LD_PRELOAD` to observe interposition.

:::answer Full solution with line-by-line explanation
```asm norun
    .intel_syntax noprefix
    .section .note.GNU-stack,"",@progbits

    .data
    .globl greet_count
    .type greet_count, @object
    .size greet_count, 8
greet_count: .quad 0                   # exported variable

    .section .rodata
fmt: .asciz "hello, %s (call %ld)\n"

    .text
    .globl greet
    .type greet, @function
greet:                                 # void greet(const char *name)
    push rbx                           # also aligns the stack for printf
    mov rsi, rdi                       # name -> second printf argument
    mov rbx, qword ptr [rip + greet_count@GOTPCREL]   # &greet_count, via the GOT
    mov rdx, qword ptr [rbx]
    inc rdx
    mov qword ptr [rbx], rdx           # ++greet_count
    lea rdi, [rip + fmt]               # local data: plain RIP-relative
    xor eax, eax
    call printf@PLT                    # external function: through the PLT
    pop rbx
    ret
    .size greet, . - greet
```

- **L2** The non-executable stack note (without it the linker would mark the library as needing an executable stack).
- **L4–L8** The exported variable, with type and size so that the executable's copy relocation (below) knows how many bytes to copy.
- **L10–L11** The format string: local to the library, so it's addressed RIP-relative, no relocation needed at load time.
- **L13–L16** The exported function, with its type.
- **L17** One push: saves `rbx` (callee-saved, used below) and makes `rsp` 16-byte aligned for the call to `printf`.
- **L18** The name becomes printf's second argument.
- **L19** The variable's address comes from its GOT slot: the library doesn't know where the definition that wins will be (it may be interposed or copied, as happens here).
- **L20–L22** Increment the counter through that address.
- **L23–L25** The format string's address, `eax` = 0 (no vector arguments for the variadic call), and the call through printf's PLT stub.
- **L26–L28** Restore and return; `.size` records the function's length.

The C program:

```c norun
#include <stdio.h>
void greet(const char *name);
extern long greet_count;
int main(void) {
    greet("world");
    greet("ELF");
    printf("main sees greet_count = %ld\n", greet_count);
    return 0;
}
```

Output:

```text
hello, world (call 1)
hello, ELF (call 2)
main sees greet_count = 2
```

`readelf -d main` shows the dependencies and run path:

```text
 0x0000000000000001 (NEEDED)             Shared library: [libgreet.so]
 0x0000000000000001 (NEEDED)             Shared library: [libc.so.6]
 0x000000000000001d (RUNPATH)            Library runpath: [$ORIGIN]
 0x000000006ffffffb (FLAGS_1)            Flags: PIE
```

The library's relocations (`readelf -r libgreet.so`, abbreviated): `R_X86_64_GLOB_DAT` fills the GOT slot for `greet_count`, and `R_X86_64_JUMP_SLOT` the slot for `printf`:

```text
000000003fc8  000600000006 R_X86_64_GLOB_DAT 0000000000004010 greet_count + 0
000000004000  000200000007 R_X86_64_JUMP_SLO 0000000000000000 printf@GLIBC_2.2.5 + 0
```

The executable's (`readelf -r main`, abbreviated): a **copy relocation** for `greet_count` (the variable will live in `main` at 0x4020) and jump slots for `printf` and `greet`:

```text
000000004020  000700000005 R_X86_64_COPY     0000000000004020 greet_count + 0
000000004000  000300000007 R_X86_64_JUMP_SLO 0000000000000000 printf@GLIBC_2.2.5 + 0
000000004008  000400000007 R_X86_64_JUMP_SLO 0000000000000000 greet + 0
```

The PLT of `main` (`objdump -d -M intel --no-show-raw-insn -j .plt -j .plt.sec main`):

```text
0000000000001020 <.plt>:
    1020:	push   QWORD PTR [rip+0x2fca]        # 3ff0 <_GLOBAL_OFFSET_TABLE_+0x8>
    1026:	jmp    QWORD PTR [rip+0x2fcc]        # 3ff8 <_GLOBAL_OFFSET_TABLE_+0x10>
    102c:	nop    DWORD PTR [rax+0x0]
    1030:	endbr64
    1034:	push   0x0
    1039:	jmp    1020 <_init+0x20>
    103e:	xchg   ax,ax
    1040:	endbr64
    1044:	push   0x1
    1049:	jmp    1020 <_init+0x20>
    104e:	xchg   ax,ax

0000000000001070 <greet@plt>:
    1070:	endbr64
    1074:	jmp    QWORD PTR [rip+0x2f8e]        # 4008 <greet@Base>
```

`greet@plt` jumps through the GOT slot at 0x4008. In gdb (base 0x555555554000), at the start of `main` that slot points to 0x…5040, the lazy-binding stub that pushes index 1 (greet's relocation) and jumps to the resolver code at 0x1020; after `main` has called `greet`, the resolver has replaced it with the real address in the library:

```text
0x555555558008 <greet@got.plt>:	0x0000555555555040
...
0x555555558008 <greet@got.plt>:	0x00007ffff7fb7109
greet in section .text of /tmp/q22/libgreet.so
$1 = (<data variable, no debug info> *) 0x555555558020 <greet_count>
greet_count in section .bss of /tmp/q22/main
```

The last two lines confirm the copy relocation: the one `greet_count` both modules use is in the executable's `.bss`, and the library reaches it through its GOT slot, which the loader pointed there.
:::

## Five books, one chapter

:::merge
all: The linker combines sections, resolves names and patches addresses. The loader maps the result. Everything else is detail.
csapp | covers it completely in one chapter: symbols, relocation, shared libraries, interposition (section 22.9 here).
hyde | shows libraries, external symbols and header files in practice, and what they do to the size of a program.
differ: CS:APP describes ELF on Linux, Hyde the PE format on Windows. Sections, symbols and relocations exist in both. The tables have other names: *import table* instead of GOT and PLT.
:::

**Further reading on this topic**

:::books
levine | Chapters 3 to 10 | The complete story: formats, symbols, relocation, shared libraries
andriesse | Chapter 2 | ELF, field by field
ostep | Chapter 13 | What an address space is, before you fill one
:::
