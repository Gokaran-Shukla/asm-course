---
title: "Debugging and Reverse Engineering Your Own Programs"
part: Part III · Tools and Techniques
focus: ★★★ Core
time: 11 h
summary: Finding out what a program actually does. gdb at the instruction level - starti, stepi and nexti, breakpoints on addresses, display of registers and memory with x/, watchpoints, conditional breakpoints, catch syscall, the TUI assembly layout, core dumps and post-mortem backtraces; reading a crash - signal, faulting address, the instruction at rip; strace and ltrace; the static tools - file, readelf, objdump, nm, strings; reconstructing source from a stripped binary you built - finding main through _start, recognising inlined functions and constants, checking the reconstruction; a debugging method for assembly bugs, with the classic bugs as exercises. Ethics and scope - your own programs and open-source software. Project - recover the algorithm of a stripped program and verify the reconstruction.
tag: Find bugs by method instead of luck, and use the same skills to understand programs without source code.
first: 1,2,3,6
---

Assembly bugs rarely announce themselves politely: a wrong flag, a register the caller needed, a scale factor of 4 instead of 8 just make the program compute something else, or crash somewhere far away. This module turns debugging from guesswork into a method, and teaches the same skills applied in the other direction: reconstructing what a compiled program does when you don't have (or don't trust) its source.

**Scope.** Everything here is applied to programs you build yourself, or open-source software you're allowed to inspect. The same tools are used to analyse malware and to audit closed software; the legal and ethical rules for those (licences, anti-circumvention laws, responsible disclosure) are outside this course.

:::start
plain: A detective doesn't guess who did it. They look at the scene, form a theory, and test it. Debugging works the same way. The crash is the scene, the registers are the witnesses, and gdb lets you replay the crime one instruction at a time.
can: go from "it crashes" to the exact faulty instruction
can: check that a function keeps the promises of the calling convention
can: work out what an unknown function does
words: gdb, segmentation fault, calling convention, callee-saved, basic block, symbol, stack frame, idiom
:::

## 19.1 gdb at the instruction level

The essential commands (most have short forms):

| Command | Effect |
|---|---|
| `starti` / `starti args` | start the program and stop at its very first instruction (in the dynamic loader) |
| `break *0x401136`, `break *main+12` | stop at an address |
| `break f if $rdi == 0` | conditional breakpoint |
| `stepi` (`si`), `nexti` (`ni`) | execute one instruction; `ni` steps *over* calls |
| `finish` | run until the current function returns |
| `info registers` (`i r`), `p $rax`, `p/x $rax`, `p (char)$al` | registers, in any format |
| `x/8gx $rsp`, `x/16bx $rdi`, `x/s $rsi`, `x/10i $pc` | examine memory: count, format (x hex, d decimal, s string, i instruction), size (b, h, w, g) |
| `display/i $pc`, `display/x $rax` | print automatically after every step |
| `watch *(long *)0x404040`, `watch -l var` | stop when a memory location changes (hardware watchpoint) |
| `catch syscall write` | stop at a system call |
| `layout asm`, `layout regs` | full-screen views of disassembly and registers (TUI; `tui disable` to leave) |
| `set disassembly-flavor intel` | Intel syntax (put it in `~/.gdbinit`) |
| `bt`, `frame 2`, `info frame` | the call stack |

In a position-independent executable (the default on Linux), addresses in `objdump` are offsets; when gdb runs the program it maps it at `0x555555554000` (with address randomisation disabled, as gdb does by default), so offset `0x1089` becomes `0x555555555089`.

:::quiz single
Which command shows the next 5 instructions starting at the current one?
- [ ] `x/5s $pc`
- [x] `x/5i $pc`
- [ ] `info registers 5`
- [ ] `stepi 5`
> `x` with format `i` disassembles memory. `stepi 5` would *execute* 5 instructions.
:::

:::quiz multi
You're stopped on a `call` instruction. Which commands leave you on the instruction after the call, with the called function fully executed?
- [x] `nexti`
- [ ] `stepi`
- [x] `stepi` then `finish`
- [ ] `continue`
> `stepi` enters the called function; `finish` then runs until it returns. `nexti` does both at once. `continue` runs until the next breakpoint, which may be much later.
:::

## 19.2 Reading a crash

When a program dies with SIGSEGV (or SIGBUS, SIGILL, SIGFPE), three facts locate almost any bug:

1. **Which instruction?** `rip` at the time of the signal: in gdb the program stops there automatically (`x/i $pc`); without gdb, the kernel log (`dmesg`) records `segfault at <address> ip <rip> sp <rsp> error <code> in prog[base+size]`.
2. **Which address?** The memory address that faulted (gdb: `p $_siginfo._sifields._sigfault.si_addr`). Address 0 or a small number: a NULL pointer plus an offset. An address just past a mapped region: overrun. A non-canonical or garbage address: an uninitialised or corrupted pointer.
3. **How did we get here?** `bt` (backtrace). If the backtrace is garbage, the stack itself is corrupted, often by a buffer overflow that overwrote a return address or by unbalanced `push`/`pop`: the crash then happens at `ret`, with `rip` holding a value that was never code.

Other signals: **SIGFPE** on x86 is integer division by zero *or* overflow (`idiv` of INT_MIN by −1, or a quotient that doesn't fit, e.g. `rdx` not cleared before `div`); **SIGILL** is an unsupported instruction (AVX-512 on a machine without it, Module 16) or executing data; **SIGBUS** is usually a misaligned access with alignment checking or a truncated memory-mapped file.

**Core dumps** let you do this after the fact: `ulimit -c unlimited`, run until it crashes, then `gdb prog core` (on systemd distributions: `coredumpctl gdb`).

:::quiz single
A program crashes at `ret` and gdb shows `rip = 0x4141414141414141`. What's the most likely cause?
- [ ] a division by zero
- [x] the return address on the stack was overwritten with data (here the bytes "AAAAAAAA")
- [ ] the function was compiled without a frame pointer
- [ ] an unsupported instruction
> `ret` pops whatever is at `[rsp]`. 0x41 is ASCII "A": a string was copied over the return address, the classic stack buffer overflow. Module 24 covers how stack protectors and CET detect this.
:::

:::quiz single
`div rcx` raises SIGFPE even though `rcx` = 10. What should you check first?
- [ ] whether `rax` is negative
- [x] whether `rdx` was zeroed: `div` divides the 128-bit `rdx:rax`, and a quotient that doesn't fit in 64 bits faults
- [ ] whether the stack is aligned
- [ ] whether SSE is enabled
> If `rdx` ≥ divisor, the quotient of `rdx:rax / rcx` exceeds 64 bits: the processor raises the same #DE exception as for division by zero. Use `xor edx, edx` before `div`, or `cqo` before `idiv`.
:::

## 19.3 A method for assembly bugs

1. **Reproduce with the smallest input** that fails. Write it down as a test (the course's `CHECK` harness, or the project of Module 17).
2. **State the expectation per instruction**: for the failing input, what should each register hold after each step? Writing this for a loop's first iteration finds most bugs.
3. **Step and compare**: `display/x` the registers that matter, `si` through the code, and stop at the first instruction whose result differs from your expectation. The bug is at that instruction or in the assumptions feeding it.
4. **Check the contracts**: is every callee-saved register (`rbx`, `rbp`, `r12`–`r15`) saved and restored? Is `rsp` 16-byte aligned at every `call`? Are argument registers assumed to survive a call? Is the flag you test the one the previous instruction set?
5. **Check widths and signedness**: `movzx` vs `movsx`, `ja` vs `jg`, 32-bit writes zeroing the upper half, scale factors matching element sizes.

The tracer in this course is a lightweight version of step 3. Here is a buggy sum loop; step through it and find the first instruction that goes wrong (the array has 3 elements, so the loop should run 3 times):

:::trace Find the off-by-one: the loop should add 3 elements
@ mem arr
    .intel_syntax noprefix
    .data
arr: .quad 10, 20, 30, 999
    .text
    .globl main
main:
    lea rdi, [rip + arr]
    mov rsi, 3                  # n = 3
    xor eax, eax                # sum
    xor ecx, ecx                # i
1:  add rax, qword ptr [rdi + rcx*8]
    inc rcx
    cmp rcx, rsi
    jbe 1b                      # bug: loops while i <= n
    ret
:::

The fourth iteration adds `arr[3]` = 999 (whatever follows the array in memory): the comparison `jbe` should be `jb`.

:::exercise Fix the off-by-one
This function should return the sum of `a[0..n-1]`, but its result is wrong. Find and fix the bug.
```asm starter
    .intel_syntax noprefix
    .text
    .globl sum_arr
sum_arr:
    xor eax, eax
    xor ecx, ecx
    test rsi, rsi
    jz 2f
1:  add rax, qword ptr [rdi + rcx*8]
    inc rcx
    cmp rcx, rsi
    jbe 1b
2:  ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl sum_arr
sum_arr:
    xor eax, eax                          # sum = 0
    xor ecx, ecx                          # i = 0
    test rsi, rsi
    jz 2f                                 # n == 0: nothing to add
1:  add rax, qword ptr [rdi + rcx*8]      # sum += a[i]
    inc rcx
    cmp rcx, rsi
    jb 1b                                 # continue while i < n
2:  ret
```
```c tests
long sum_arr(const long *a, long n);
int main(void) {
    long a[5] = {1, 2, 3, 4, 1000};       /* a[4] is a sentinel outside the range */
    CHECK_INT(sum_arr(a, 4), 10);
    CHECK_INT(sum_arr(a, 1), 1);
    CHECK_INT(sum_arr(a, 0), 0);
    return CM_DONE();
}
```
- **L12** `jb` continues while i < n. The starter's `jbe` ran one extra iteration with i = n and added the element after the array (the sentinel 1000 in the test). In a real program that element is whatever happens to follow, so the bug might go unnoticed for years or crash only when the array ends at a page boundary.
- The test places a recognisable value after the range on purpose: sentinels make out-of-bounds reads visible.
:::

:::exercise Fix the sign
This function should return the sum of `n` **signed** bytes, but it fails for negative values. Fix it.
```asm starter
    .intel_syntax noprefix
    .text
    .globl sum_bytes
sum_bytes:
    xor eax, eax
    xor ecx, ecx
1:  cmp rcx, rsi
    jae 2f
    movzx rdx, byte ptr [rdi + rcx]
    add rax, rdx
    inc rcx
    jmp 1b
2:  ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl sum_bytes
sum_bytes:
    xor eax, eax
    xor ecx, ecx
1:  cmp rcx, rsi
    jae 2f
    movsx rdx, byte ptr [rdi + rcx]       # sign-extend: 0xFF becomes -1
    add rax, rdx
    inc rcx
    jmp 1b
2:  ret
```
```c tests
long sum_bytes(const signed char *p, long n);
int main(void) {
    signed char a[5] = {10, -1, -128, 127, 5};
    CHECK_INT(sum_bytes(a, 5), 13);
    CHECK_INT(sum_bytes(a, 2), 9);
    CHECK_INT(sum_bytes(a, 0), 0);
    return CM_DONE();
}
```
- **L9** `movsx` copies the byte's sign bit into the upper bits, so 0xFF becomes −1 and 0x80 becomes −128. The starter's `movzx` turned them into 255 and 128: the sum of `{10, −1}` came out as 265.
- In C terms: the bug is treating `signed char` as `unsigned char`. In a debugger the symptom is a value that is exactly 256 too large per negative element, a strong hint at sign extension.
:::

:::quiz single
In the trace above, at which instruction does the program first deviate from what it should do for n = 3?
- [ ] `xor ecx, ecx`
- [ ] `inc rcx` in the first iteration
- [x] `jbe 1b` when rcx = 3: it jumps back although all 3 elements were added
- [ ] `ret`
> The first three iterations are correct. After the third, rcx = 3 = n, and `jbe` (≤) continues the loop; `jb` (<) would exit. The wrong value appears one instruction later, when `add` reads `arr[3]`.
:::

## 19.4 System-call and library tracing

Before reaching for a debugger, ask the operating system what the program does:

- **`strace ./prog`** prints every system call with arguments and results: which files it opens (and fails to open: `ENOENT`), what it reads and writes, how it exits. `strace -f` follows child processes; `-e trace=openat,read` filters; `-k` prints a stack trace per call.
- **`ltrace ./prog`** prints calls to shared-library functions (`strlen("hello") = 5`).
- **`LD_DEBUG=bindings ./prog`** shows how the dynamic loader resolves each symbol (Module 22).

For a program written without libc (Module 13), `strace` shows each `write` and `exit` your code makes, which is the quickest way to check system-call arguments.

:::quiz single
A program prints nothing and exits with status 1. Which tool most quickly shows that it failed to open its configuration file?
- [x] `strace ./prog`, looking for an `openat` returning `-1 ENOENT`
- [ ] `objdump -d ./prog`
- [ ] `nm ./prog`
- [ ] `gdb` with a breakpoint on every instruction
> strace shows every system call with its result, so a failed `openat` and the path it tried are visible immediately, without reading any code.
:::

## 19.5 Static analysis: what's in the file

| Tool | Answers |
|---|---|
| `file prog` | format, architecture, linking, stripped or not |
| `readelf -h prog` | ELF header: entry point, type (EXEC, DYN for PIE and libraries) |
| `readelf -S`, `readelf -l` | sections; segments with permissions (Module 22) |
| `nm prog`, `nm -D prog` | symbols; dynamic symbols (still present after `strip`) |
| `objdump -d -M intel prog` | disassembly; `--no-show-raw-insn` hides the bytes |
| `objdump -s -j .rodata prog` | raw contents of a section (strings, tables) |
| `strings -t x prog` | printable strings with their file offsets |
| `readelf -r`, `objdump -R` | relocations: which library functions the program calls |

A **stripped** binary (`strip prog`) has no static symbol table: `objdump` shows code but no function names. What remains is enough: the entry point, the dynamic symbols of the library functions it calls (`puts@plt`, `printf@plt`), the strings, and the code. Finding `main`: the entry point `_start` loads the address of `main` into `rdi` and calls `__libc_start_main`, so the `lea rdi, [rip + …]` just before that call names it.

:::quiz multi
Which information survives `strip` in a dynamically linked executable?
- [x] the entry point address
- [x] the names of imported library functions such as `puts`
- [ ] the names of the program's own static functions
- [x] string literals in `.rodata`
- [ ] the source line numbers
> `strip` removes `.symtab` and debug sections. Code, data, the ELF headers and the dynamic symbol table remain.
:::

## 19.6 Reading machine code back into source

Reconstruction is reading compiler output (Module 18) without the labels. The steps:

1. Find the function's boundaries (entry from a `call`, end at `ret`/`jmp`).
2. Identify arguments from the ABI registers used before being written (`rdi`, `rsi`, …) and the result in `rax`.
3. Name every register by its role (counter, pointer, accumulator).
4. Decode constants: magic numbers for division (Module 18), well-known constants (0x811C9DC5 and 0x01000193 are the FNV hash's, 0x5A827999 is SHA-1's, 0x9E3779B9 the golden ratio used in many hashes), string addresses.
5. Write C, compile it with the same compiler and options, and **compare the output**. Equal (or equivalent) code is strong evidence; test inputs confirm.

:::quiz single
You see `imul edx, edx, 0x1000193` and `mov edx, 0x811c9dc5` in a loop over a string's bytes. What is it most likely to be?
- [ ] a CRC-32
- [x] the 32-bit FNV-1a (or FNV-1) hash
- [ ] a division by a constant
- [ ] SHA-1
> 0x811C9DC5 is FNV's 32-bit offset basis and 0x01000193 its prime. Whether the XOR comes before the multiplication distinguishes FNV-1a from FNV-1. Searching for unfamiliar constants is one of the fastest ways to identify algorithms.
:::

:::exercise Read raw machine code
A function `int f(int a, int b)` was compiled to these 6 bytes:

```text
8d 04 7f    01 f0    c3
```

`8d` is `lea r32, m`; ModRM 0x04 means "register eax, address given by a SIB byte"; SIB 0x7f is scale 2 (bits 7–6 = 01), index 7 (`rdi`), base 7 (`rdi`). `01 f0` is `add eax, esi`; `c3` is `ret`. Write `f` in C.
```c starter
int f(int a, int b) {
    return 2 * a + b;
}
```
```c solution
int f(int a, int b) {
    /* lea eax, [rdi + rdi*2] = 3a; add eax, esi = 3a + b */
    return 3 * a + b;
}
```
```c tests
int f(int a, int b);
int main(void) {
    CHECK_INT(f(0, 0), 0);
    CHECK_INT(f(1, 0), 3);
    CHECK_INT(f(5, 7), 22);
    CHECK_INT(f(-4, 2), -10);
    return CM_DONE();
}
```
- **L2** Base `rdi` plus index `rdi` × 2 is 3 × a: `lea` multiplies by 3, 5 or 9 using base + index × scale with the same register. The starter missed the base register and computed 2a.
- Press **Compiler output** on your solution: gcc -O2 produces exactly `lea eax, [rdi+rdi*2]` / `add eax, esi` / `ret`.
:::

:::exercise Read a loop
A function `int g(unsigned long x)` disassembles to:

```asm norun
    xor    edx, edx
    test   rdi, rdi
    je     2f
1:  lea    rax, [rdi - 1]
    add    edx, 1
    and    rdi, rax
    jne    1b
2:  mov    eax, edx
    ret
```

Write `g` in C. What does it compute?
```c starter
int g(unsigned long x) {
    int n = 0;
    while (x) { x >>= 1; n++; }
    return n;
}
```
```c solution
int g(unsigned long x) {
    int n = 0;                /* edx */
    while (x) {               /* test rdi, rdi / jne: until x is 0 */
        x &= x - 1;           /* lea rax, [rdi - 1] / and rdi, rax: clear the lowest set bit */
        n++;                  /* add edx, 1 */
    }
    return n;                 /* the number of 1 bits: popcount */
}
```
```c tests
int g(unsigned long x);
int main(void) {
    CHECK_INT(g(0), 0);
    CHECK_INT(g(1), 1);
    CHECK_INT(g(5), 2);
    CHECK_INT(g(0x8000000000000000UL), 1);
    CHECK_INT(g(0xFFFFFFFFFFFFFFFFUL), 64);
    return CM_DONE();
}
```
- **L4** `x & (x − 1)` clears the lowest set bit (the trick from Module 8), so the loop runs once per 1 bit: g is the population count (Kernighan's method). The starter shifted right instead, which counts the position of the highest bit (5 gave 3 instead of 2).
- **L5** The flags from `and` drive `jne`: the loop exits when x becomes 0. The first test (`test rdi, rdi` / `je`) handles x = 0 before entering the rotated loop.
:::

## 19.7 Debugging on ARM64 and RISC-V

The same gdb commands work (`gdb-multiarch` with `qemu-aarch64 -g 1234 ./prog` and `target remote :1234` for cross-built programs); the registers are `$x0`…`$x30`, `$sp`, `$pc` on ARM64 and `$a0`, `$sp`, `$ra` on RISC-V. The course's RISC-V runner has a built-in **⏯ Step** debugger. The classic bugs are the same: wrong width, wrong signedness, wrong condition.

:::exercise ARM64: fix the width
This function should return the sum of `n` longs, but it's wrong for large values. Fix it.
```arm64 starter
    .text
    .globl sum_long
sum_long:
    mov x2, #0
    cbz x1, 2f
1:  ldr w3, [x0], #8
    add x2, x2, x3
    subs x1, x1, #1
    b.ne 1b
2:  mov x0, x2
    ret
```
```arm64 solution
    .text
    .globl sum_long
sum_long:
    mov x2, #0
    cbz x1, 2f
1:  ldr x3, [x0], #8          // load all 64 bits, then advance by 8
    add x2, x2, x3
    subs x1, x1, #1
    b.ne 1b
2:  mov x0, x2
    ret
```
```c tests
long sum_long(const long *a, long n);
int main(void) {
    long a[3] = {1, 0x100000000L, 7};
    CHECK_INT(sum_long(a, 3), 0x100000008L);
    CHECK_INT(sum_long(a, 1), 1);
    CHECK_INT(sum_long(a, 0), 0);
    return CM_DONE();
}
```
- **L6** `ldr x3` loads 8 bytes. The starter's `ldr w3` loaded only the low 4 bytes (and zero-extended them), so 0x100000000 counted as 0 and the sum was 8. The pointer still advanced by 8, so nothing crashed: a typical width bug, invisible on small positive test values.
:::

:::exercise RISC-V: fix the comparison
This function should return the largest of `n` **unsigned** 64-bit values (n ≥ 1), but it fails for values with the top bit set. Fix it.
```riscv starter
    .globl max_u64
    .text
max_u64:
    ld t0, 0(a0)
1:  addi a1, a1, -1
    beqz a1, 3f
    addi a0, a0, 8
    ld t1, 0(a0)
    blt t1, t0, 1b
    mv t0, t1
    j 1b
3:  mv a0, t0
    ret
```
```riscv solution
    .globl max_u64
    .text
max_u64:
    ld t0, 0(a0)               # best = a[0]
1:  addi a1, a1, -1
    beqz a1, 3f                # no more elements
    addi a0, a0, 8
    ld t1, 0(a0)
    bltu t1, t0, 1b            # unsigned: keep best if a[i] < best
    mv t0, t1                  # new best
    j 1b
3:  mv a0, t0
    ret
```
```riscv tests
    .globl tests
    .data
arr: .dword 5, 0xFFFFFFFFFFFFFFFF, 7
    .text
tests:
    addi sp, sp, -16
    sd ra, 8(sp)
    la a0, arr
    li a1, 3
    call max_u64
    CHECK_EQ a0, -1, "max is 0xFFFFFFFFFFFFFFFF"
    la a0, arr
    li a1, 1
    call max_u64
    CHECK_EQ a0, 5, "one element"
    ld ra, 8(sp)
    addi sp, sp, 16
    ret
```
- **L9** `bltu` compares as unsigned. The starter's signed `blt` treated 0xFFFFFFFFFFFFFFFF as −1, smaller than 5, and returned 7. RISC-V has separate signed and unsigned branches (`blt`/`bltu`, `bge`/`bgeu`), just as x86 has `jl`/`jb`.
:::

:::quiz single
Your stripped program calls `printf`. Why does `objdump -d` still show `call ... <printf@plt>`?
- [ ] `strip` never removes anything from dynamically linked programs
- [x] the dynamic symbol table (`.dynsym`) is needed at run time to link against libc, so `strip` keeps it
- [ ] objdump guesses names from the code
- [ ] printf is inlined
> `strip` removes the static symbol table and debug information, not what the dynamic loader needs. Imported functions (and exported ones, for libraries) keep their names.
:::

:::quiz multi
Which are good first steps when an assembly function returns a wrong value only for some inputs?
- [x] find the smallest failing input and write it as a test
- [x] step through the first loop iteration with `display` on the relevant registers, comparing each result with your expectation
- [x] check signedness (`movzx`/`movsx`, `jb`/`jl`) and widths
- [ ] rewrite the function in C and stop investigating
> Minimal reproduction, step-and-compare, and checking the usual width/sign/condition suspects find nearly all such bugs. A C version is useful as a *reference* to compare against, not as a substitute for understanding the bug.
:::

## 19.8 Test the promise, not only the result

Some of the worst assembly bugs give *correct results*. A function returns the right number, but it has destroyed `rbx` on the way. The program crashes much later, in innocent code, and only when the caller happened to keep something in `rbx`.

You can't see such a bug by testing return values, so test the **calling convention itself**. The idea is simple:

1. Fill every callee-saved register with a value you know.
2. Call the function under test.
3. Check that all the values are still there.

A tool like this takes ten minutes to write and lasts for years. Serious assembly projects (video codecs and cryptographic libraries, for instance) run every routine through one.

:::exercise A detector for broken promises
Write `int keeps_promises(void (*f)(void))` in x86-64: call `f`, and return 1 if it preserved `rbx`, `rbp`, `r12`, `r13`, `r14` and `r15`, otherwise 0. Your function must keep its own promises too, even if `f` doesn't.
:::hint
Push all six registers, then load each with a different constant. After the call, XOR each with its constant and OR the results together: the total is 0 only if all of them survived.
:::
```asm starter
    .intel_syntax noprefix
    .text
    .globl keeps_promises
keeps_promises:
    push rbx
    mov ebx, 0x1111
    call rdi
    xor eax, eax
    cmp rbx, 0x1111
    sete al
    pop rbx
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl keeps_promises
keeps_promises:
    push rbx                    # keep the caller's values safe
    push rbp
    push r12
    push r13
    push r14
    push r15
    sub rsp, 8                  # 56 bytes: rsp is aligned for the call
    mov ebx, 0x1111             # known values
    mov ebp, 0x2222
    mov r12d, 0x3333
    mov r13d, 0x4444
    mov r14d, 0x5555
    mov r15d, 0x6666
    call rdi
    xor rbx, 0x1111             # 0 if it survived
    xor rbp, 0x2222
    xor r12, 0x3333
    xor r13, 0x4444
    xor r14, 0x5555
    xor r15, 0x6666
    or rbx, rbp                 # collect the differences
    or rbx, r12
    or rbx, r13
    or rbx, r14
    or rbx, r15
    xor eax, eax
    test rbx, rbx
    sete al                     # 1 if there was no difference
    add rsp, 8
    pop r15                     # the caller's values again
    pop r14
    pop r13
    pop r12
    pop rbp
    pop rbx
    ret
```
```c tests
int keeps_promises(void (*f)(void));
void good(void); void bad_rbx(void); void bad_r12(void); void bad_r15(void); void bad_rbp(void);
__asm__(".text\n"
        "good:    push %rbx\n xor %ebx, %ebx\n pop %rbx\n ret\n"
        "bad_rbx: xor %ebx, %ebx\n ret\n"
        "bad_r12: inc %r12\n ret\n"
        "bad_r15: mov $0, %r15\n ret\n"
        "bad_rbp: lea 8(%rbp), %rbp\n ret\n");
int main(void) {
    CHECK_INT(keeps_promises(good), 1);
    CHECK_INT(keeps_promises(bad_rbx), 0);
    CHECK_INT(keeps_promises(bad_r12), 0);
    CHECK_INT(keeps_promises(bad_r15), 0);
    CHECK_INT(keeps_promises(bad_rbp), 0);
    return CM_DONE();
}
```
- **L5–L11** Six pushes and 8 bytes make 56, and the return address makes 64: `rsp` is aligned at the call.
- **L12–L17** Small, different constants. If two registers were *swapped*, equal constants would hide it.
- **L19–L29** XOR gives 0 for equal values, and OR collects every difference in one register. There is no branch, and no long list of comparisons.
- **L34–L39** Popping restores the real values, whatever `f` did. The starter watched only `rbx`, and it called `f` with a register that it never saved.
:::

## 19.9 A lock without a key: working backwards from the answer

A famous exercise at Carnegie Mellon University, the "bomb lab", gives students a program without its source code. It asks for passwords, and the only way to find them is to read the machine code. Here is a small, friendly version.

The skill is to **work backwards**: find the instruction that decides "yes", ask what must be true for it, then ask what must be true for *that*.

:::exercise Open the lock
This function returns 1 only for the right five-character text. Find the text by reading the code, and return it from `answer`.

```asm norun
lock:                                  # rdi = text
    lea rsi, [rip + secret]
    xor ecx, ecx
1:  movzx eax, byte ptr [rdi + rcx]
    xor eax, 5
    cmp al, byte ptr [rsi + rcx]
    jne no
    inc ecx
    cmp ecx, 5
    jne 1b
    cmp byte ptr [rdi + 5], 0
    jne no
    mov eax, 1
    ret
no: xor eax, eax
    ret
secret: .byte 0x76, 0x71, 0x64, 0x66, 0x6e
```
:::hint
The loop demands `(text[i] ^ 5) == secret[i]`. XOR undoes itself: if `a ^ 5 = b`, then `a = b ^ 5`. Convert each byte, then look it up in the ASCII table: 0x61 is `a`.
:::
```c starter
const char *answer(void) {
    return "vqdfn";      /* the secret bytes, read directly as text */
}
```
```c solution
const char *answer(void) {
    return "stack";      /* 0x76^5=0x73 's', 0x71^5=0x74 't', 0x64^5=0x61 'a', 0x66^5=0x63 'c', 0x6e^5=0x6b 'k' */
}
```
```c tests
int lock(const char *text);
__asm__(".text\n"
        "lock: lea secret(%rip), %rsi\n xor %ecx, %ecx\n"
        "1: movzbl (%rdi,%rcx), %eax\n xor $5, %eax\n cmp (%rsi,%rcx), %al\n jne 2f\n"
        "inc %ecx\n cmp $5, %ecx\n jne 1b\n cmpb $0, 5(%rdi)\n jne 2f\n mov $1, %eax\n ret\n"
        "2: xor %eax, %eax\n ret\n"
        "secret: .byte 0x76, 0x71, 0x64, 0x66, 0x6e\n");
int main(void) {
    CHECK_INT((int)strlen(answer()), 5);
    CHECK_INT(lock(answer()), 1);
    return CM_DONE();
}
```
- **L2** Work backwards. The function returns 1 only if every comparison matches and the sixth byte is 0, so the text has exactly five characters.
- Each comparison says `text[i] ^ 5 == secret[i]`, so `text[i] = secret[i] ^ 5`.
- The starter read the stored bytes as text. In gdb you could also set a breakpoint at the `cmp` and watch both sides.
- "Encrypting" with a constant XOR hides text from a quick look with `strings`, and from nothing else.
:::

## This module on one page

- Reproduce first, then make the case smaller, then look.
- In gdb: `starti`, `si`, `ni`, `info registers`, `x/8gx $rsp`, `x/5i $rip`, `watch`.
- For a crash, look at the instruction at `rip` and the registers in its operand.
- `strace` shows the system calls. `objdump -d` and `readelf` show the file.
- To understand a function: arguments, skeleton, details (Module 18).
- Test the calling convention, not only the result.

**From symptom to suspect**

| Symptom | First suspects |
|---|---|
| Crash at `ret` | unbalanced stack, or a buffer that ran over the return address |
| Crash inside a library function | stack alignment, or a bad pointer passed in |
| Wrong only for large values | a 32-bit register where 64 bits were needed, or a signed/unsigned mix-up |
| Wrong only for negative values | `movzx` instead of `movsx`, or `shr` instead of `sar` |
| Works alone, fails in the program | a callee-saved register was destroyed |
| Works in gdb, fails outside | an uninitialised register or variable, or timing |

## Challenge questions

1. **A crash in a different function.** Function `a` calls `b`; the program crashes inside `a`, after `b` returns, when `a` uses `rbx` as a pointer. `b` looks correct. What do you suspect, and how do you confirm it in gdb?

:::answer Answer
`b` probably modifies `rbx` (a callee-saved register) without saving and restoring it, or restores it from the wrong stack slot (unbalanced push/pop). Confirm: break at the `call b` in `a`, `p/x $rbx`, then `ni` over the call and print it again: if it changed, `b` broke the contract. To find where, `si` into `b` and `watch $rbx` (a software watchpoint: slow, but fine for one function), which stops at the instruction that changes it; or `display/x $rbx` and step through `b`, or search `b`'s disassembly for writes to `rbx`/`ebx`/`bl`. The fix is a `push rbx` / `pop rbx` pair in `b` (or using a caller-saved register).
:::

2. **Heisenbug.** A function works under gdb but crashes when run normally. Give two assembly-level reasons.

:::answer Answer
(1) **Uninitialised registers or memory**: the program depends on a value left over from earlier code, and gdb's environment (different stack contents, environment variables, `LINES`/`COLUMNS`, the auxiliary vector) changes it; for example a register that happens to be 0 under gdb. (2) **Stack alignment or layout**: gdb runs the program with a slightly different environment size, so `rsp` at `main` differs by some bytes; code that misaligns the stack can then crash in `movaps` only in one of the two cases. (3) **Address randomisation**: gdb disables ASLR, so bugs that depend on addresses (pointer truncated to 32 bits works when addresses are small) appear only outside gdb; `set disable-randomization off` reproduces them under gdb.
:::

3. **Is it the same function?** You reconstructed C for a function from a stripped binary, compiled it, and the assembly differs in register names and instruction order. How do you decide whether your reconstruction is right?

:::answer Answer
Register allocation and scheduling vary with compiler versions and surrounding code, so differences in names and order prove nothing. Compare **behaviour**: run both on many inputs, including edge cases (0, negative, maximum, empty, long) and random ones, and compare outputs exactly (differential testing). Compare **structure**: the same loops, branches, constants and calls in the same relationship. If the original compiler and options are known (`.comment` section: `readelf -p .comment`), compile with them: matching code is strong evidence. For full confidence on small functions, an SMT-based equivalence checker can prove equality for all inputs.
:::

## Plan your project: recover a stripped program

Write a small C program with a non-trivial computation, compile it with optimisation and **strip** it. Then forget the source: using only the binary and the tools of this module, recover the algorithm, write a reconstruction, and verify it.

The program used here (`mystery.c`, built with `gcc -O2 -fcf-protection=none -fno-asynchronous-unwind-tables -o mystery mystery.c && strip mystery`) prints a hexadecimal value and "odd" or "even" for a word given on the command line.

**Method**

1. `file`, `readelf -h` (entry point), `objdump -s -j .rodata` (strings), `objdump -d` from the entry point.
2. Find `main` from `_start`.
3. Read `main`: arguments, the loop, the constants, the calls.
4. Confirm the reading in gdb: break inside the loop and check the registers against your hypothesis for a known input.
5. Write the reconstruction in C and compare its output with the binary's on many inputs.

:::answer Full solution with line-by-line explanation
The reconstruction:

```c norun
#include <stdio.h>

int main(int argc, char **argv) {
    if (argc < 2) { puts("usage: mystery WORD"); return 2; }
    unsigned h = 0x811c9dc5;                           /* FNV-1a offset basis */
    for (const unsigned char *p = (const unsigned char *)argv[1]; *p; p++) {
        h ^= *p;                                       /* xor edx, eax */
        h *= 0x01000193;                               /* imul edx, edx, 0x1000193 */
    }
    printf("%08x %s\n", h, (h & 1) ? "odd" : "even");
    return 0;
}
```

- **L4** The argument check and usage message (from the strings and the `cmp edi, 1` / `jle` path).
- **L5** The 32-bit constant 0x811C9DC5, loaded into `edx` before the loop: the FNV-1a hash's starting value.
- **L6–L9** The loop over the bytes of `argv[1]`: XOR the byte, then multiply by 0x01000193 (the 32-bit FNV prime). The order (XOR first, then multiply) distinguishes FNV-1a from FNV-1.
- **L10** The output format string from `.rodata` and the odd/even choice made with `test dl, 1` and `cmovne`.

**The evidence.** The ELF header gives the entry point:

```text
  Entry point address:               0x10e0
```

`objdump -d -M intel --no-show-raw-insn mystery` at `0x10e0` is `_start`; just before its call to `__libc_start_main` (through the GOT) it loads `main`'s address:

```text
    10f8:	lea    rdi,[rip+0xffffffffffffff61]        # 1060 <__cxa_finalize@plt+0x10>
    10ff:	call   QWORD PTR [rip+0x2ed3]        # 3fd8 <__cxa_finalize@plt+0x2f88>
```

So `main` starts at `0x1060` (objdump labels it relative to the nearest symbol it knows, `__cxa_finalize@plt`, which means nothing):

```text
    1060:	sub    rsp,0x8
    1064:	cmp    edi,0x1
    1067:	jle    10cb <__cxa_finalize@plt+0x7b>
    1069:	mov    rcx,QWORD PTR [rsi+0x8]
    106d:	mov    edx,0x811c9dc5
    1072:	movzx  eax,BYTE PTR [rcx]
    1075:	test   al,al
    1077:	je     10c2 <__cxa_finalize@plt+0x72>
    1079:	nop    DWORD PTR [rax+0x0]
    1080:	add    rcx,0x1
    1084:	xor    edx,eax
    1086:	movzx  eax,BYTE PTR [rcx]
    1089:	imul   edx,edx,0x1000193
    108f:	test   al,al
    1091:	jne    1080 <__cxa_finalize@plt+0x30>
    1093:	test   dl,0x1
    1096:	lea    rcx,[rip+0xf6b]        # 2008 <__cxa_finalize@plt+0xfb8>
    109d:	lea    rax,[rip+0xf60]        # 2004 <__cxa_finalize@plt+0xfb4>
    10a4:	cmovne rcx,rax
    10a8:	lea    rsi,[rip+0xf72]        # 2021 <__cxa_finalize@plt+0xfd1>
    10af:	mov    edi,0x2
    10b4:	xor    eax,eax
    10b6:	call   1040 <__printf_chk@plt>
    10bb:	xor    eax,eax
    10bd:	add    rsp,0x8
    10c1:	ret
    10c2:	lea    rcx,[rip+0xf3b]        # 2004 <__cxa_finalize@plt+0xfb4>
    10c9:	jmp    10a8 <__cxa_finalize@plt+0x58>
    10cb:	lea    rdi,[rip+0xf3b]        # 200d <__cxa_finalize@plt+0xfbd>
    10d2:	call   1030 <puts@plt>
    10d7:	mov    eax,0x2
    10dc:	jmp    10bd <__cxa_finalize@plt+0x6d>
```

Reading it: `edi` = argc, `rsi` = argv; `[rsi+0x8]` = argv[1] goes to `rcx`. The hash loop (0x1080–0x1091) was inlined from a helper function: there is no `call` for it. The strings it references are in `.rodata`:

```text
 2000 01000200 6f646400 6576656e 00757361  ....odd.even.usa
 2010 67653a20 6d797374 65727920 574f5244  ge: mystery WORD
 2020 00253038 78202573 0a00               .%08x %s..
```

0x2004 is "odd", 0x2008 "even", 0x200d the usage message, 0x2021 the format "%08x %s\n". The empty-string path (0x10c2) picks "odd": the hash of an empty word is 0x811C9DC5, which is odd, so the compiler evaluated `h & 1` at compile time for that case.

**Checking in gdb** (`starti hello`, then a breakpoint on the `imul` at offset 0x1089, i.e. `0x555555555089`):

```text
Breakpoint 1, 0x0000555555555089 in ?? ()
rdx            0x811c9dad          2166136237
rax            0x65                101
rcx            0x7fffffffa3a6      140737488331686
0x7fffffffa3a5:	"hello"
```

Before the first multiplication, `edx` = 0x811C9DC5 XOR 0x68 ('h') = 0x811C9DAD, as predicted; `eax` already holds the *next* byte 'e' (0x65), loaded early by the scheduler; `rcx` points one past the current character. After the loop (breakpoint at 0x1093), gdb prints `h = 4f9f2cab`.

**Verification**: the original and the reconstruction both print `4f9f2cab odd` for `hello` and `23dabd65 odd` for `assembly`, and `usage: mystery WORD` with exit status 2 without an argument. A loop over a word list comparing the two programs' outputs finds no differences.
:::

## Five books, one chapter

:::merge
all: Reproduce, narrow it down, look, understand, and only then change something.
csapp | uses gdb for out-of-bounds writes, and its Bomb Lab made "defusing" a program famous (section 19.9 has a small one).
armsmith | introduces gdb step by step, and later takes programs apart with it.
differ: CS:APP looks for *your* bug, Smith also explores *foreign* code. The method is the same. Only the permission is different.
:::

**Further reading on this topic**

:::books
yurichev | Throughout | Reverse engineering by example, from one-line functions upwards
andriesse | Chapters 1 to 6 | The ELF format, disassembly and simple analysis tools
:::
