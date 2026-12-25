---
title: "How the Machine Runs Instructions"
part: Part I · Foundations
focus: ★★★ Core
time: 10 h
summary: The machine model behind every assembly program. The stored-program computer and the fetch-decode-execute cycle; the register files of x86-64, ARM64 and RISC-V side by side (general-purpose, instruction pointer, flags, vector registers) and how x86 registers alias; memory as an array of bytes, addresses, alignment and the layout of a running process; the memory hierarchy (registers, caches, DRAM), cache lines and locality, with real latencies; pipelining, superscalar and out-of-order execution and branch prediction in outline; virtual memory, pages and privilege levels, and what a segmentation fault really is; how instructions are encoded, using RISC-V's regular formats. Project - measure the memory hierarchy of the machine that runs your code with a pointer-chasing benchmark.
tag: What is inside the box: registers, memory, caches, and a processor that works on many instructions at once.
first: 1,2,3,4,6
---

To write good assembly you need a mental model of the machine underneath: where values can live, what an instruction does to them, and what makes some instruction sequences fast and others slow. This module builds that model. It is the module with the most "theory", but every idea is tied to code you can run, and every later module relies on it.

:::start
plain: Imagine cooking. Registers are your hands, the cache is the worktop, memory is the fridge, and the disk is the supermarket. Cooking is quick while everything is on the worktop, and slow when you keep walking to the shop. Most performance advice in this course comes down to staying near the worktop.
can: describe what happens between fetching an instruction and finishing it
can: explain why reading memory in order is much faster than jumping around
can: say what a segmentation fault really is
words: register, cache, cache line, alignment, pipeline, out-of-order, branch prediction, virtual memory, segmentation fault, latency
:::

## 3.1 The stored-program computer

Almost every computer follows the **stored-program** (von Neumann) design: instructions and data live in the same memory, and the processor runs a simple loop forever:

1. **Fetch** the instruction at the address in the **program counter** (PC; `rip` on x86-64, `pc` on ARM64 and RISC-V).
2. **Decode** it: which operation, which registers, which memory address, which immediate.
3. **Execute** it: compute in the ALU (arithmetic logic unit), read or write memory, or change the PC (a jump).
4. **Advance**: unless the instruction was a taken jump, the PC moves to the next instruction (PC + 4 on ARM64 and RISC-V; PC + the instruction's length on x86).

:::flow The basic cycle, repeated billions of times per second
fetch (memory[PC]) -> [decode] -> execute -> [write result] -> next PC
:::

Everything else is optimisation of this loop. A jump is nothing but an instruction that writes the PC; a function call writes the PC *and* remembers where to come back to. Because instructions are just bytes in memory, a program can also *write* instructions and then jump to them: that's how JIT compilers, debuggers and loaders work (and why security features restrict it, Module 24).

:::quiz single
On RISC-V, the instruction at address `0x10010` is `add a0, a0, a1` (not a branch). What is the PC after it executes?
- [ ] `0x10011`
- [x] `0x10014`
- [ ] `0x10018`
- [ ] It depends on the values in `a0` and `a1`
> RISC-V (without the compressed extension) and ARM64 instructions are 4 bytes long, so a non-branching instruction advances the PC by 4. On x86 the increment is the length of the instruction, 1 to 15 bytes.
:::

## 3.2 Registers: the processor's working storage

**Registers** are a small set of named storage locations inside the processor. They are the fastest storage there is (reading one costs nothing beyond the instruction itself), and on RISC architectures they are the only place arithmetic can happen. Here are the programmer-visible registers of our three architectures:

| | x86-64 | ARM64 | RISC-V (RV64) |
|---|---|---|---|
| General-purpose integer | 16 × 64-bit: `rax rbx rcx rdx rsi rdi rbp rsp r8`–`r15` | 31 × 64-bit: `x0`–`x30` (32-bit views `w0`–`w30`) | 32 × 64-bit: `x0`–`x31`, with `x0` = always zero |
| Stack pointer | `rsp` (a general register) | `sp` (special) | `sp` = `x2` (by convention) |
| Program counter | `rip` | `pc` (not directly accessible) | `pc` (not directly accessible) |
| Return address | on the stack | `x30` = `lr` | `ra` = `x1` |
| Condition flags | `rflags`: CF ZF SF OF PF AF, DF | `nzcv`: N Z C V | none |
| Zero register | none (use `xor eax, eax`) | `xzr`/`wzr` (encoding 31 in most instructions) | `x0` = `zero` |
| Floating point / vector | 16 × `xmm` (128-bit), `ymm` (256), with AVX-512 32 × `zmm` (512) and 8 mask registers `k0`–`k7` | 32 × `v0`–`v31` (128-bit; also `q`, `d`, `s`, `h`, `b` views) | 32 × `f0`–`f31` (64-bit), plus vector registers `v0`–`v31` with the V extension |

**x86 register aliasing.** For historical reasons each x86-64 general-purpose register can be accessed in 64-, 32-, 16- and 8-bit pieces, all naming the *same* storage:

| 64-bit | 32-bit (low half) | 16-bit | 8-bit (low) | 8-bit (bits 8–15) |
|---|---|---|---|---|
| `rax` | `eax` | `ax` | `al` | `ah` |
| `rbx` | `ebx` | `bx` | `bl` | `bh` |
| `rcx` | `ecx` | `cx` | `cl` | `ch` |
| `rdx` | `edx` | `dx` | `dl` | `dh` |
| `rsi` | `esi` | `si` | `sil` | — |
| `rdi` | `edi` | `di` | `dil` | — |
| `rbp` | `ebp` | `bp` | `bpl` | — |
| `rsp` | `esp` | `sp` | `spl` | — |
| `r8`–`r15` | `r8d`–`r15d` | `r8w`–`r15w` | `r8b`–`r15b` | — |

Remember the rule from Module 2: a 32-bit write zeroes the top half; an 8- or 16-bit write leaves the rest alone. The names `rax`, `rcx`, `rdx`, `rbx`, `rsp`, `rbp`, `rsi`, `rdi` are historical (accumulator, counter, data, base, stack pointer, base pointer, source index, destination index), and a few instructions still use them implicitly: `mul`/`div` use `rax` and `rdx`, shifts by a variable amount use `cl`, string instructions use `rsi`, `rdi` and `rcx`. Otherwise they are interchangeable.

On RISC-V, the 32 registers have **ABI names** that describe their role in the calling convention: `zero`, `ra` (return address), `sp`, `gp` (global pointer), `tp` (thread pointer), `t0`–`t6` (temporaries), `s0`–`s11` (saved), `a0`–`a7` (arguments and return values). The hardware treats all of them alike except `x0`. ARM64 is similar: `x0`–`x7` carry arguments, `x19`–`x28` are callee-saved, `x29` is the frame pointer and `x30` the link register.

:::quiz multi
Which statements about x86-64 registers are true?
- [x] `al`, `ax`, `eax` and `rax` are parts of the same register
- [x] There are 16 general-purpose 64-bit registers
- [ ] `rip` can be used as the destination of a `mov`
- [x] `r8b` is the low byte of `r8`
- [ ] `ah` exists for every register, including `r8`–`r15`
> `rip` can only be changed by jumps, calls and returns (and read in `[rip + disp]` addresses). The "high byte" registers `ah`, `bh`, `ch`, `dh` exist only for the four original registers, and can't be used in an instruction that needs a REX prefix (for example one that also uses `r8` or `sil`).
:::

:::quiz single
Why can RISC-V write `mv a0, a1` as `addi a0, a1, 0` and `li a0, 5` as `addi a0, zero, 5`?
- [ ] Because RISC-V has no `mov` hardware, so the assembler simulates it in software
- [x] Because register `x0` (`zero`) always reads 0, many operations are special cases of an arithmetic instruction
- [ ] Because RISC-V registers are initialised to zero at every function call
- [ ] Because `addi` is faster than a move
> A hard-wired zero register makes a small instruction set expressive: copying is adding 0, loading a small constant is adding it to zero, discarding a result is writing it to `x0`. The assembler offers the familiar names as **pseudo-instructions**.
:::

## 3.3 Memory: an array of bytes

From a program's point of view, memory is one huge array of bytes indexed by **addresses**: `mem[0]`, `mem[1]`, …, up to 2⁶⁴ − 1. (Current x86-64 and ARM64 processors use 48 or 57 address bits; user programs on Linux live in the lower half.) Multi-byte values occupy consecutive addresses, little-endian on our platforms.

A value is **naturally aligned** if its address is a multiple of its size: an 8-byte `long` at an address divisible by 8, a 4-byte `int` at a multiple of 4. Alignment matters:

- On x86-64, misaligned accesses work but can be slower, especially when a value straddles two cache lines (64-byte blocks, see 3.4) or two pages. Some instructions require alignment: `movaps`/`movdqa` (16-byte SSE loads) fault on misaligned addresses.
- On ARM64, ordinary loads and stores tolerate misalignment, but atomic and exclusive accesses must be aligned.
- On RISC-V, misaligned accesses may be slow (emulated by the operating system in a trap handler) or may fault, depending on the processor.

Compilers align data automatically; in assembly, *you* do it with `.balign 8` (or `.p2align 3`) before the data.

A running process sees its memory in **sections** laid out by the linker and the loader:

:::memmap The address space of a Linux process (simplified)
kernel | kernel memory: not accessible from user mode
stack | function frames: return addresses, saved registers, locals (grows downward)
gap | unused: an access here is a segmentation fault
mmap | shared libraries (libc), memory from mmap, large malloc blocks
heap | malloc'd memory (grows upward)
bss | .bss: zero-initialised global data
data | .data: initialised global data, writable
rodata | .rodata: constants and string literals, read-only
text | .text: the machine code, read-only and executable
:::

The directives you have already used (`.text`, `.data`, `.rodata`, `.bss`) choose which of these regions your bytes go to. The loader maps each region with its own permissions: code is executable but not writable, data is writable but not executable. That's why writing to a string in `.rodata` crashes, and why executing bytes in `.data` crashes.

Here is memory in action: a store, then loads of different sizes from the same place:

:::trace Loads and stores of different sizes
@ mem slot
    .intel_syntax noprefix
    .data
    .balign 8
slot: .quad 0
    .text
    .globl main
main:
    lea rdi, [rip + slot]
    mov rax, 0x1122334455667788
    mov qword ptr [rdi], rax           # store 8 bytes (little-endian: 88 first)
    mov byte ptr [rdi + 1], 0xAA       # overwrite one byte in the middle
    mov rcx, qword ptr [rdi]           # load 8 bytes: 0x112233445566AA88
    mov edx, dword ptr [rdi + 4]       # load the upper 4 bytes: 0x11223344
    movzx esi, word ptr [rdi]          # load the lowest 2 bytes: 0xAA88
    ret
:::

:::quiz multi
Which addresses are naturally aligned for an 8-byte value?
- [x] `0x1000`
- [x] `0x7ffd2a18`
- [ ] `0x1004`
- [ ] `0x2a1c`
- [x] `0x40`
> A multiple of 8 has its three lowest bits clear, so its last hex digit is 0 or 8. `0x1004` and `0x2a1c` end in 4 and c: aligned for 4-byte values only.
:::

:::exercise Is it aligned?
Write `int is_aligned(const void *p, unsigned long a)` in x86-64 assembly: `a` is a power of two; return 1 if `p` is a multiple of `a`, else 0. Avoid division: an address is a multiple of `a` (a power of two) exactly when its low log₂(a) bits are zero, that is, when `p & (a − 1)` is 0.
```asm starter
    .intel_syntax noprefix
    .text
    .globl is_aligned
is_aligned:
    test rdi, rsi
    sete al
    movzx eax, al
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl is_aligned
is_aligned:
    lea rax, [rsi - 1]     # mask = a - 1: the low bits that must be zero
    test rdi, rax          # flags of p & mask (the result is discarded)
    sete al                # 1 if the AND was zero
    movzx eax, al
    ret
```
```c tests
int is_aligned(const void *p, unsigned long a);
int main(void) {
    CHECK_INT(is_aligned((void *)0x1000, 8), 1);
    CHECK_INT(is_aligned((void *)0x1004, 8), 0);
    CHECK_INT(is_aligned((void *)0x1004, 4), 1);
    CHECK_INT(is_aligned((void *)0x7fff1230, 16), 1);
    CHECK_INT(is_aligned((void *)0x7fff1238, 16), 0);
    CHECK_INT(is_aligned((void *)0x1001, 1), 1);
    CHECK_INT(is_aligned((void *)0x40000, 4096), 1);
    return CM_DONE();
}
```
- **L5** For a power of two `a`, `a − 1` is a mask of the bits below it: 8 − 1 = `0b111`. `lea` computes it without changing `rsi` or the flags.
- **L6** `test` performs an AND and sets ZF if the result is zero, without storing it. The starter tested `p & a` (`p & 8` checks only bit 3): it called `0x1000` misaligned for 8 and `0x1004` aligned.
- **L7–L8** `sete al` turns ZF into 0 or 1; `movzx` widens it to the `int` return value.
- Every allocator and every alignment macro (`(x + a − 1) & ~(a − 1)` rounds up) uses this trick, valid only because `a` is a power of two.
:::

## 3.4 The memory hierarchy

Main memory (DRAM) is far slower than the processor. A modern core runs 4 to 5 billion cycles per second and can start several instructions per cycle, but a load that misses all caches takes around 100 ns: 300 to 500 cycles. To hide this, processors put small, fast **caches** between the core and DRAM:

| Level | Typical size | Typical latency | Notes |
|---|---|---|---|
| Registers | 16–32 integer + 16–32 vector | 0 cycles (part of the instruction) | |
| L1 data cache | 32–64 KiB per core | 4–5 cycles (~1 ns) | separate L1 instruction cache of similar size |
| L2 cache | 1–2 MiB per core | 12–16 cycles (~3–4 ns) | |
| L3 cache | 8–100+ MiB shared | 40–70 cycles (~10–20 ns) | shared by all cores of a chip |
| DRAM | gigabytes | 80–120 ns (300+ cycles) | bandwidth 20–100 GB/s per socket |
| SSD / disk | terabytes | 10–100 µs / ms | reached through the operating system |

Caches work because programs have **locality**:

- **Temporal locality**: data used now is likely to be used again soon (loop counters, a small array processed repeatedly).
- **Spatial locality**: data near the data used now is likely to be used soon (the next element of an array).

Caches move data in fixed blocks called **cache lines**, 64 bytes on x86-64 and most ARM cores. The first access to a line is a **miss** (the whole line is fetched from the next level), the following accesses to the same line are **hits**. Sequential access through an array of `long`s therefore misses once per 8 elements; on top of that, the hardware **prefetcher** notices the pattern and fetches lines before they're needed, so sequential access runs at close to full bandwidth. Random access defeats both. The traversal order alone can change performance by an order of magnitude:

:::widget cachesim rows=8 cols=16
:::

The practical rules for assembly programmers: keep hot values in registers, access memory sequentially when you can, keep data that is used together close together, and align data so that values don't straddle cache lines. The project of this module measures the hierarchy of a real machine.

:::quiz single
A loop reads a `long a[1000000]` array sequentially. Roughly what fraction of its loads miss in the L1 cache, if the prefetcher did not exist?
- [ ] All of them
- [ ] Half of them
- [x] About 1 in 8
- [ ] About 1 in 64
> A 64-byte line holds 8 `long`s, so the first access to each line misses and the next 7 hit. (With 1-byte `char`s it would be 1 in 64.) The prefetcher hides most of the remaining misses by fetching lines ahead of the loop.
:::

:::quiz multi
Which access patterns have good spatial locality?
- [x] Reading an array of structures element by element, in order
- [ ] Following the `next` pointers of a linked list whose nodes were allocated at random times
- [x] Reading the bytes of a string from first to last
- [ ] Reading `a[i][0]` for every row `i` of a large row-major 2-D array
- [x] Reading the local variables of the current function on the stack
> Consecutive addresses share cache lines. Linked-list nodes scattered in memory, and column-wise access to a row-major array (each element in a different line), touch a new line at every step. The current stack frame is small and heavily reused: it is almost always in L1.
:::

:::exercise Sum an array
Write `long sum_array(const long *a, long n)` in x86-64 assembly: return `a[0] + … + a[n−1]` (0 if `n ≤ 0`). `a` is in `rdi`, `n` in `rsi`. Element `i` is at address `a + 8*i`, which x86 can write directly as `[rdi + rcx*8]`.
```asm starter
    .intel_syntax noprefix
    .text
    .globl sum_array
sum_array:
    xor eax, eax
    xor ecx, ecx
.Lloop:
    cmp rcx, rsi
    jge .Ldone
    add rax, qword ptr [rdi + rcx]
    inc rcx
    jmp .Lloop
.Ldone:
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl sum_array
sum_array:
    xor eax, eax                      # sum = 0
    xor ecx, ecx                      # i = 0
.Lloop:
    cmp rcx, rsi                      # i < n ?  (signed compare: n <= 0 gives 0 iterations)
    jge .Ldone
    add rax, qword ptr [rdi + rcx*8]  # sum += a[i]: address = a + 8*i
    inc rcx                           # i++
    jmp .Lloop
.Ldone:
    ret
```
```c tests
long sum_array(const long *a, long n);
int main(void) {
    long a[] = {1, 2, 3, 4, 5, -6, 100000000000L};
    CHECK_INT(sum_array(a, 5), 15);
    CHECK_INT(sum_array(a, 7), 100000000009L);
    CHECK_INT(sum_array(a, 0), 0);
    CHECK_INT(sum_array(a, -3), 0);
    CHECK_INT(sum_array(a + 5, 1), -6);
    return CM_DONE();
}
```
- **L5–L6** Two zeroing idioms: the sum in `rax` (the return register) and the index in `rcx`.
- **L8–L9** The loop test at the top: `jge` is the *signed* "greater or equal", so a negative `n` exits immediately, as `for (long i = 0; i < n; i++)` would.
- **L10** The addressing mode `[base + index*scale]` computes `rdi + rcx*8` in the load itself, and `add` can take a memory source operand: one instruction loads and adds. The starter forgot the scale, so it read 8-byte values at byte offsets 0, 1, 2, …: overlapping garbage.
- **L11–L12** Next index, back to the test. Module 9 shows a faster loop shape (test at the bottom, one branch per iteration), and Module 15 a SIMD version that adds 4 values per instruction.
:::

:::exercise ARM64: sum of 32-bit integers
On ARM64, write `long sum32(const int *a, long n)`: the elements are 32-bit *signed* integers, and the sum is 64-bit (so it must not overflow at 32 bits). `ldrsw x2, [x0, x3, lsl 2]` loads the 32-bit value at `x0 + (x3 << 2)` and sign-extends it to 64 bits.
```arm64 starter
    .text
    .globl sum32
sum32:
    mov x2, 0
    mov x3, 0
1:  cmp x3, x1
    b.ge 2f
    ldr w4, [x0, x3, lsl 2]
    add x2, x2, x4
    add x3, x3, 1
    b 1b
2:  mov x0, x2
    ret
```
```arm64 solution
    .text
    .globl sum32
sum32:
    mov x2, 0                  // sum = 0
    mov x3, 0                  // i = 0
1:  cmp x3, x1                 // i < n ?
    b.ge 2f                    // signed >=: done
    ldrsw x4, [x0, x3, lsl 2]  // x4 = (long) a[i]: load 32 bits and sign-extend
    add x2, x2, x4             // sum += a[i]
    add x3, x3, 1              // i++
    b 1b
2:  mov x0, x2                 // return sum
    ret
```
```c tests
long sum32(const int *a, long n);
int main(void) {
    int a[] = {1, 2, 3, -10, 2000000000, 2000000000};
    CHECK_INT(sum32(a, 3), 6);
    CHECK_INT(sum32(a, 4), -4);
    CHECK_INT(sum32(a, 6), 3999999996L);
    CHECK_INT(sum32(a, 0), 0);
    return CM_DONE();
}
```
- **L4–L5** ARM64 has no `xor`-zeroing idiom; `mov x2, 0` (really `movz`) does it.
- **L6–L7** `cmp` sets the NZCV flags; `b.ge` is the signed "greater or equal" branch. `1:`/`1b` and `2:`/`2f` are numeric local labels, as in RISC-V.
- **L8** The addressing mode `[x0, x3, lsl 2]` means `x0 + (x3 << 2)`: index scaled by 4 for 4-byte elements. `ldrsw` loads a signed word and sign-extends it to 64 bits. The starter used `ldr w4`, which zero-extends: −10 became 4 294 967 286 and the second test failed.
- **L9** The addition is 64-bit (`x` registers), so 2 000 000 000 + 2 000 000 000 doesn't overflow. With `w` registers it would wrap at 2³².
- **L12** The result goes back in `x0`.
:::

## 3.5 Pipelining, superscalar and out-of-order execution

A real core doesn't execute one instruction at a time. Its main tricks, which you will meet again in Module 20:

- **Pipelining.** The fetch–decode–execute steps are split into many stages (14–20 on modern x86 cores), and a new instruction enters the pipeline every cycle, like cars on an assembly line. A single instruction still takes many cycles from start to finish (its **latency**), but one completes every cycle (the **throughput**).
- **Superscalar execution.** Several pipelines side by side: modern cores can start 4 to 8 instructions per cycle if they are independent.
- **Out-of-order execution.** The core looks hundreds of instructions ahead, and executes each one as soon as its inputs are ready, not in program order. Results are committed in order, so the program can't tell. A load that misses the cache doesn't stop independent work behind it.
- **Register renaming.** The 16 architectural registers are mapped onto hundreds of physical ones, so that reusing `rax` for an unrelated value doesn't create a false dependency. (That's why `xor eax, eax` breaks dependencies: the renamer knows the result.)
- **Branch prediction.** To keep the pipeline full, the core *guesses* the outcome of each conditional branch and runs ahead speculatively. A correct guess costs nothing; a misprediction throws away the speculative work, about 15–20 cycles. Predictors are very good on regular patterns (loops) and poor on random data, which is where branch-free code like `cmov` (Module 2's `to_upper`) pays off.
- **x86 micro-operations.** x86 instructions are decoded into simpler internal **µops**; `add rax, [rdi]` becomes a load µop and an add µop. Internally an x86 core is a RISC-like machine, which is why the CISC/RISC distinction matters less for speed than for encoding and design simplicity.

The consequence: the speed of a loop is limited by its **dependency chains** (each instruction waiting for the previous result) or by the number of instructions per cycle the core can sustain, rarely by the plain instruction count. A loop that adds into a single accumulator can't go faster than one addition per add latency; with two or four independent accumulators it can.

:::quiz multi
Which statements about modern cores are correct?
- [x] An instruction can complete every cycle even if each instruction takes 15 cycles to pass through the pipeline
- [x] A mispredicted branch costs roughly 15–20 cycles of wasted work
- [ ] Out-of-order execution means the program may observe its instructions' results in a different order
- [x] Independent instructions can execute in the same cycle
- [ ] Register renaming increases the number of registers available to the programmer
> Out-of-order cores commit results in program order, so a single thread never notices (other threads can observe reordered *memory* accesses; Module 21 covers memory ordering). Renaming adds physical registers that the programmer never sees; the architectural registers stay 16 on x86-64.
:::

:::quiz single
A loop computes `sum += a[i]` with one accumulator. Each `add` has a latency of 1 cycle, and the core can execute 4 additions per cycle. What limits the loop if the data is in L1?
- [x] The dependency chain through `sum`: each addition must wait for the previous one, so at most one useful addition per cycle
- [ ] The number of registers
- [ ] Branch mispredictions on every iteration
- [ ] Nothing: it runs 4 additions per cycle
> Every addition needs the previous value of `sum`. With two or four separate partial sums (added together at the end), independent additions can run in parallel, which is exactly what compilers and SIMD code do (Modules 15 and 20). The loop branch is almost always taken, so it is predicted well.
:::

## 3.6 Virtual memory and privilege

The addresses your program uses are **virtual addresses**. The processor's **memory management unit (MMU)** translates each one into a physical address using **page tables** set up by the operating system. Memory is managed in **pages**, normally 4 KiB (also 2 MiB and 1 GiB "huge pages"). Each page has permissions: readable, writable, executable, and accessible from user mode or only from the kernel. A **TLB** (translation lookaside buffer) caches recent translations.

This gives every process its own private address space, lets the OS put pages anywhere in physical memory (or on disk), and enforces protection. An access to an address with no mapping, or one that violates the page's permissions, raises a **page fault**. If the OS can't fix it (by loading a page from disk, say), it kills the process with the signal SIGSEGV: the **segmentation fault**. Common causes in assembly: a null or garbage pointer, a wrong scale in an addressing mode, an unbalanced stack (`ret` jumping to a random value), writing to `.rodata`, or running off the end of the code.

The processor also runs at different **privilege levels**: user mode (ring 3 on x86, EL0 on ARM64, U-mode on RISC-V) for applications, and kernel mode (ring 0, EL1, S-mode) for the operating system. Privileged instructions (changing page tables, disabling interrupts, talking to devices) fault in user mode. A system call (`syscall`, `svc`, `ecall`) is the controlled doorway into the kernel (Modules 13 and 23).

:::quiz single
A program executes `mov qword ptr [rax], 1` with `rax = 0`. What happens?
- [ ] The value is written to physical address 0
- [ ] The instruction is skipped
- [x] The MMU finds no mapping for page 0, raises a page fault, and the OS sends SIGSEGV
- [ ] The processor switches to kernel mode and completes the write there
> Linux never maps the lowest pages of a process precisely so that null-pointer accesses fault. The fault is delivered as a signal; unless the program handles it, it dies with "Segmentation fault".
:::

:::quiz multi
Which events can make a user program receive SIGSEGV?
- [x] Loading from address 0
- [x] Writing to a string defined in `.rodata`
- [x] Executing a `ret` when the top of the stack holds a value that isn't a code address
- [ ] Executing `syscall`
- [x] Reading 8 bytes just past the end of the last mapped page of the heap
> All the others access memory without the permission to do so (no mapping, no write permission, no execute permission at the jump target). `syscall` is the legitimate way into the kernel.
:::

## 3.7 How instructions are encoded

An instruction's bytes encode the operation and its operands in bit fields. RISC-V shows this most clearly: every base instruction is 32 bits, in one of six formats, and the fields sit in the same places in every format wherever possible:

```text
           31        25 24   20 19   15 14  12 11      7 6      0
R-type:  [  funct7    |  rs2  |  rs1  |funct3|    rd    | opcode ]   add a0, a0, a1
I-type:  [      imm[11:0]     |  rs1  |funct3|    rd    | opcode ]   addi a0, a1, -5 ; ld ; jalr
S-type:  [ imm[11:5]  |  rs2  |  rs1  |funct3| imm[4:0] | opcode ]   sd t0, 8(sp)
B-type:  [imm[12|10:5]|  rs2  |  rs1  |funct3|imm[4:1|11]| opcode]  beq a0, a1, label
U-type:  [            imm[31:12]             |    rd    | opcode ]   lui ; auipc
J-type:  [      imm[20|10:1|11|19:12]        |    rd    | opcode ]   jal
```

For example `addi a0, a1, -5` is `0xffb58513`: opcode `0010011` (`0x13`, the OP-IMM group), rd = 10 (`a0`), funct3 = 0 (`addi`), rs1 = 11 (`a1`), and imm = `0xffb`, which is −5 in 12-bit two's complement. Because `rd`, `rs1` and `rs2` are always in the same bit positions, the hardware can read the registers before it has even worked out which instruction it is. The immediate's sign bit is always bit 31 for the same reason. Try the **Machine code** button on any RISC-V example to see these words.

x86 encoding is far more complex (prefixes, opcode bytes, ModRM, SIB, displacement, immediate; Module 18), and ARM64 sits in between: fixed 32-bit words with many formats.

:::quiz single
The RISC-V I-type immediate is 12 bits, sign-extended. What range of constants can `addi` add in one instruction?
- [ ] 0 to 4095
- [x] −2048 to 2047
- [ ] −4096 to 4095
- [ ] Any 32-bit constant
> 12 bits in two's complement give −2¹¹ to 2¹¹ − 1. Larger constants are built with `lui` (upper 20 bits) plus `addi` (lower 12), which the assembler does for you with the `li` pseudo-instruction. ARM64 and x86-64 have their own limits (x86 allows 32-bit immediates in most instructions, 64-bit only in `mov`).
:::

:::exercise RISC-V: decode an instruction word
Write three RISC-V functions that take a 32-bit instruction word in `a0`:

- `rv_opcode(w)`: return bits 6–0.
- `rv_rd(w)`: return bits 11–7 (the destination register number).
- `rv_imm_i(w)`: return the I-type immediate, bits 31–20, **sign-extended** to 64 bits.

Hint for the last one: shift the word left so that bit 31 lands in bit 63, then shift right *arithmetically* (`srai`) so that the sign is copied into the upper bits.
```riscv starter
    .globl rv_opcode, rv_rd, rv_imm_i
    .text
rv_opcode:
    andi a0, a0, 0x7f
    ret
rv_rd:
    andi a0, a0, 31
    ret
rv_imm_i:
    srli a0, a0, 20
    ret
```
```riscv solution
    .globl rv_opcode, rv_rd, rv_imm_i
    .text
rv_opcode:
    andi a0, a0, 0x7f      # keep bits 6..0 (0x7f = 0b1111111)
    ret
rv_rd:
    srli a0, a0, 7         # bring bits 11..7 down to 4..0
    andi a0, a0, 31        # keep 5 bits
    ret
rv_imm_i:
    slli a0, a0, 32        # bit 31 of the word -> bit 63
    srai a0, a0, 52        # arithmetic shift: bits 63..52 -> 11..0, sign copied above
    ret
```
```riscv tests
    .globl tests
    .text
tests:
    addi sp, sp, -16
    sd ra, 8(sp)
    li a0, 0xffb58513      # addi a0, a1, -5
    call rv_opcode
    CHECK_EQ a0, 0x13, "opcode of addi a0,a1,-5 == 0x13"
    li a0, 0xffb58513
    call rv_rd
    CHECK_EQ a0, 10, "rd of addi a0,a1,-5 == 10 (a0)"
    li a0, 0xffb58513
    call rv_imm_i
    CHECK_EQ a0, -5, "immediate of addi a0,a1,-5 == -5"
    li a0, 0x7f813283      # ld t0, 2040(sp)
    call rv_imm_i
    CHECK_EQ a0, 2040, "immediate of ld t0,2040(sp) == 2040"
    li a0, 0x7f813283
    call rv_rd
    CHECK_EQ a0, 5, "rd of ld t0,2040(sp) == 5 (t0)"
    li a0, 0x00b50533      # add a0, a0, a1
    call rv_opcode
    CHECK_EQ a0, 0x33, "opcode of add == 0x33"
    ld ra, 8(sp)
    addi sp, sp, 16
    ret
```
- **L4** `andi` with `0x7f` keeps the low 7 bits. (`andi`'s immediate is 12-bit signed, so masks up to `0x7ff` work directly; larger ones need a register.)
- **L7–L8** Shift the field down to bit 0, then mask it to 5 bits. The starter masked without shifting, so it returned bits 4–0 (part of the opcode) instead.
- **L11** `slli` by 32 moves bit 31 of the word into bit 63 (and discards anything above it, in case the caller passed a sign-extended word).
- **L12** `srai` shifts right while copying the sign bit: bits 63–52 (the old 31–20) end up in 11–0, and bits 63–12 all become copies of the old bit 31. The starter's logical `srli a0, a0, 20` returned 4091 instead of −5. This "shift left, arithmetic shift right" pair is the standard way to sign-extend a bit field on any architecture (x86 has `movsx` only for whole bytes and words).
:::

## 3.8 How long does a memory access take on average?

A cache is only useful if it is usually right. One short formula tells you how good it is, the **average memory access time**:

**average time = hit time + miss rate × miss penalty**

Say a hit takes 5 cycles, and a miss costs 200 more:

| Miss rate | Average time | Compared with "always hit" |
|---|---|---|
| 0 % | 5 cycles | 1× |
| 1 % | 5 + 0.01 × 200 = 7 cycles | 1.4× |
| 5 % | 15 cycles | 3× |
| 20 % | 45 cycles | 9× |

Look at the second row. A cache that is right 99 % of the time already makes memory 40 % slower than a perfect one. That is why people work so hard to remove the last few misses.

**Where misses come from.** Textbooks sort them into three kinds, and each has its own cure:

- **Compulsory**: the first time you touch a line, it can't be there yet. Cure: read in order, so the hardware prefetcher fetches lines before you ask.
- **Capacity**: your data is bigger than the cache. Cure: work on one cache-sized block at a time.
- **Conflict**: too many of your lines want the same few places in the cache, which happens with strides that are large powers of two. Cure: change the stride, often by padding an array.

:::quiz single
A loop reads consecutive 8-byte numbers from an array far larger than the cache. Lines are 64 bytes and there is no prefetching. What is the miss rate?
- [ ] 100 %
- [ ] 50 %
- [x] 12.5 %
- [ ] 1.6 %
> Each miss brings in 64 bytes, which is 8 numbers. The first misses and the next 7 hit, so 1 in 8 misses. Reading only every eighth number would miss every time.
:::

:::quiz single
You make the miss penalty half as large, or the miss rate half as large. Hit time stays the same. Which helps the average more?
- [ ] Halving the penalty
- [ ] Halving the miss rate
- [x] They help equally
- [ ] Neither helps, because hits dominate
> The formula multiplies the two, so halving either gives the same product.
:::

## 3.9 What can stop the pipeline

A **pipeline** works like a laundry: while one load dries, the next one washes. A simple teaching pipeline has five stages, and in the ideal case an instruction finishes on every cycle:

```text
cycle:            1    2    3    4    5    6    7
add x1, x2, x3    IF   ID   EX   MEM  WB
sub x4, x1, x5         IF   ID   EX   MEM  WB
and x6, x7, x8              IF   ID   EX   MEM  WB
```

`IF` fetches the instruction, `ID` decodes it and reads registers, `EX` calculates, `MEM` touches memory, `WB` writes the result back. Three things spoil the rhythm. They are called **hazards**:

- **Data hazard.** `sub` needs `x1`, but `add` writes it back only in cycle 5. The fix is **forwarding**: the result is handed straight from the end of `EX` to the next instruction, without a detour through the register file.
- **Load-use hazard.** Forwarding can't go back in time. A load has its value only after `MEM`, so an instruction right behind it must wait a cycle. Compilers try to put something useful in that gap.
- **Control hazard.** After a branch, which instruction comes next? The processor guesses. A wrong guess throws away everything fetched since.

Modern cores are wider and deeper than this (several instructions per stage, 15 to 20 stages), and they reorder instructions. The three hazards are still exactly what limits them, and Module 20 is about fighting them.

:::quiz multi
Which pairs force a delay in the five-stage pipeline, even with forwarding?
- [x] `ld x1, 0(x2)` then `add x3, x1, x4`
- [ ] `add x1, x2, x3` then `add x4, x1, x1`
- [ ] `ld x1, 0(x2)` then `add x3, x4, x5`
- [x] a conditional branch that was predicted wrongly, then its target
> A load's value arrives after `MEM`, one cycle too late for the next instruction. The result of an `add` can be forwarded in time. Two instructions that share no registers don't care about each other.
:::

## 3.10 Build a processor in 30 lines

Nothing explains a processor as well as writing one. This toy machine has four registers and six instructions, and every instruction is one 16-bit number: four hexadecimal digits that read as *operation, destination, source, constant*.

| Digits | Meaning |
|---|---|
| `0000` | stop |
| `1d0k` | `r[d] = k` |
| `2ds0` | `r[d] = r[d] + r[s]` |
| `3ds0` | `r[d] = r[d] - r[s]` |
| `4d0k` | if `r[d]` is not zero, jump to instruction `k` |
| `5ds0` | `r[d] = r[d] * r[s]` |

The program `1005 1101 1201 5100 3020 4003 0000` calculates 5! = 120: `r0` counts down from 5, `r1` collects the product, and `r2` holds the constant 1.

:::exercise Fetch, decode, execute
Complete `long run(const unsigned short *mem)` in C: run the program in `mem` until it stops, then return `r[1]`. The starter fetches and decodes, but it is missing two instructions.
:::hint
`4d0k` changes the program counter instead of a register. `pc` already points at the next instruction when you execute.
:::
```c starter
long run(const unsigned short *mem) {
    long r[4] = {0};
    int pc = 0;
    for (;;) {
        unsigned ins = mem[pc++];                  // fetch, and move on
        int op = ins >> 12, d = (ins >> 8) & 3;    // decode
        int s = (ins >> 4) & 3, k = ins & 15;
        switch (op) {                              // execute
        case 0: return r[1];
        case 1: r[d] = k; break;
        case 2: r[d] += r[s]; break;
        case 3: r[d] -= r[s]; break;
        default: return -1;
        }
    }
}
```
```c solution
long run(const unsigned short *mem) {
    long r[4] = {0};
    int pc = 0;
    for (;;) {
        unsigned ins = mem[pc++];                  // fetch, and move on
        int op = ins >> 12, d = (ins >> 8) & 3;    // decode
        int s = (ins >> 4) & 3, k = ins & 15;
        switch (op) {                              // execute
        case 0: return r[1];
        case 1: r[d] = k; break;
        case 2: r[d] += r[s]; break;
        case 3: r[d] -= r[s]; break;
        case 4: if (r[d] != 0) pc = k; break;
        case 5: r[d] *= r[s]; break;
        default: return -1;
        }
    }
}
```
```c tests
int main(void) {
    unsigned short fact5[] = {0x1005, 0x1101, 0x1201, 0x5100, 0x3020, 0x4003, 0x0000};
    unsigned short add[] = {0x1107, 0x1208, 0x2120, 0x0000};
    unsigned short sum9[] = {0x1009, 0x1100, 0x1201, 0x2100, 0x3020, 0x4003, 0x0000};
    CHECK_INT(run(add), 15);
    CHECK_INT(run(fact5), 120);
    CHECK_INT(run(sum9), 45);
    return CM_DONE();
}
```
- **L5** *Fetch*: read the instruction and move the program counter forward. Real processors do this too, which is why relative jumps count from the *next* instruction.
- **L6–L7** *Decode*: shifts and masks cut the number into fields. Fixed field positions make this cheap, and it is the reason RISC-V's formats look as they do.
- **L13** A jump is nothing more than writing to `pc`. All loops and `if`s come from this one line.
- **L14** The multiplication reads two registers and writes one, like the other arithmetic instructions.
- The programs and the numbers they work on have the same form. That is the stored-program idea of section 3.1.
:::

## This module on one page

- The processor repeats one cycle: **fetch, decode, execute**.
- Registers are the fastest storage, then L1, L2 and L3 cache, then memory. Each step is several times slower.
- Memory moves in **64-byte lines**. Use everything in a line before you go to the next.
- Average access time = hit time + miss rate × miss penalty.
- A pipeline is slowed by data that isn't ready, by loads, and by wrongly predicted branches.
- Your program sees **virtual** addresses. Touching a page you don't own gives a segmentation fault.

**Common misunderstandings**

| People think | In fact |
|---|---|
| "Fewer instructions is always faster" | one cache miss costs more than a hundred additions |
| "The processor runs my instructions one by one" | it runs dozens at once, and makes it *look* one by one |
| "A 64-bit register is always 64 bits of data" | you can use its lower 32, 16 or 8 bits |

## Challenge questions

1. **Counting cycles.** A loop runs 10⁹ iterations, and each iteration does `add rax, [rdi + rcx*8]`, sweeping a 64 MiB array sequentially over and over. Estimate its running time on a 4 GHz core with 20 GB/s of memory bandwidth. Is it limited by the instructions or by memory?

:::answer Answer
The data: 10⁹ loads of 8 bytes = 8 GB. The array holds only 64 MiB = 8 Mi elements, so the loop sweeps it about 120 times, and since 64 MiB doesn't fit in any cache, every sweep streams from DRAM: 8 GB at 20 GB/s = **0.4 s**.

Instructions: the loop body is about 4 instructions (load-add, increment, compare, branch), and the core can run 4+ per cycle, so 10⁹ iterations at roughly one iteration per cycle take 0.25 s at 4 GHz. But the single accumulator also creates a dependency chain of one add per iteration (1-cycle latency), which is not the bottleneck.

So the loop is **memory-bandwidth bound**: about 0.4 s, set by DRAM, not by the core. Making the instructions faster (SIMD) wouldn't help; shrinking the data would (32-bit integers halve the time), and so would a smaller array that fits in L3 or L2, where bandwidth is several times higher. This is the reasoning of the roofline model.
:::

2. **Why 16 registers?** x86-64 has 16 general-purpose registers, ARM64 and RISC-V have 31–32. Give one advantage of more registers and one cost, and explain why the difference matters less than it seems for an out-of-order core.

:::answer Answer
**Advantage**: more values can live in registers at once, so compilers spill fewer of them to the stack (fewer loads and stores), and loops can keep more independent accumulators or unroll further. **Cost**: more register bits in every instruction (5 bits per register operand instead of 4, so with 32-bit instructions there's less room for immediates and opcodes), more state to save on context switches and interrupts, a bigger register file.

For out-of-order cores the gap is smaller than it looks: register renaming gives the core hundreds of physical registers, and stack spills tend to hit in L1 and are handled by *store-to-load forwarding*, which makes a store immediately followed by a load of the same address cheap. Still, x86-64 code does execute more memory operations than equivalent ARM64 code, and Intel's APX extension (announced 2023) adds 16 more general-purpose registers, `r16`–`r31`, for exactly this reason.
:::

3. **A load that never happens.** In the code below, the branch is almost always taken, so the load almost never executes architecturally. Explain how it can still affect the cache, and why that became a security problem.

```asm norun
    cmp rdi, qword ptr [rip + limit]
    jae .Lskip                      # usually taken: rdi is usually out of bounds
    movzx eax, byte ptr [rsi + rdi] # load a byte using an attacker-chosen index
    shl eax, 12
    mov al, byte ptr [rdx + rax]    # a second load whose ADDRESS depends on that byte
.Lskip:
```

:::answer Answer
While the comparison waits (for example because `limit` misses in the cache), the branch predictor guesses an outcome and the core speculatively executes the predicted path. If it was trained to predict "not taken" (by earlier calls with in-bounds indices), it runs both loads speculatively with an out-of-bounds `rdi`. When the comparison resolves, the core discovers the misprediction and discards the *register* results. But the second load has already brought a cache line into the cache, and which line it was depends on the secret byte. The attacker then times accesses to `rdx + k*4096` for every k: the one that's fast reveals the byte.

This is **Spectre variant 1** (bounds-check bypass, 2018). Mitigations include a speculation barrier (`lfence`) after the bounds check, masking the index so that it's in bounds even speculatively (`cmp; sbb mask; and rdi, mask`, used in the Linux kernel's `array_index_nospec`), and hardware changes. The lesson for this module: the architectural model (instructions take effect in order) and the microarchitectural reality (speculation, caches) differ, and the difference can be observed through timing. Module 24 returns to it.
:::

## Plan your project: measure the memory hierarchy

Write a benchmark that measures the **latency** of a memory access as a function of the working-set size, from 4 KiB to 64 MiB, and find the sizes of the L1, L2 and L3 caches of the machine that runs it.

**The method: pointer chasing.** Fill a buffer with pointers that form one big random cycle, then follow them: `p = *p`. Each load's address depends on the previous load's result, so the loads can't overlap, and the prefetcher can't guess the random order. The time per step is the load latency of whichever level of the hierarchy holds the buffer.

**Design decisions**

- *One pointer per cache line.* Put each pointer at the start of a 64-byte block, so that every step touches a new line.
- *A random cycle* with Sattolo's algorithm (a variant of the Fisher–Yates shuffle that always produces a single cycle): for i from n−1 down to 1, pick j uniformly in [0, i) and swap.
- *The kernel in assembly.* The chase loop is `mov rax, [rax]` repeated; unroll it 8 times so the loop overhead is negligible. Writing it as a top-level `__asm__` block in a C file lets C handle allocation and printing.
- *Timing*: `clock_gettime(CLOCK_MONOTONIC)` around enough steps (millions) to make the timer's resolution negligible.
- *Prevent the compiler from removing the work*: use the final pointer (print it or fold it into the output).

**Milestones**: (1) the assembly `chase(p, steps)` function and a check that it follows a small hand-made cycle correctly; (2) the random cycle builder; (3) timing for one size; (4) the loop over sizes and a table; (5) interpretation: find the jumps in latency.

**Extensions**: compare with sequential access (pointers to the next line, in order), which the prefetcher accelerates; measure bandwidth instead of latency (sum a large array); use 2 MiB huge pages (`madvise(MADV_HUGEPAGE)`) and see the TLB misses disappear from the largest sizes.

:::answer Full solution with line-by-line explanation
```c perf
#include <stdio.h>
#include <stdlib.h>
#include <time.h>

/* void **chase(void **p, long steps): follow the chain p = *p, 8 steps per iteration. */
void **chase(void **p, long steps);
__asm__(
    ".intel_syntax noprefix\n"
    ".text\n"
    ".globl chase\n"
    "chase:\n"
    "    mov rax, rdi\n"
    "    shr rsi, 3\n"                      /* steps / 8 iterations */
    "1:  mov rax, [rax]\n"
    "    mov rax, [rax]\n"
    "    mov rax, [rax]\n"
    "    mov rax, [rax]\n"
    "    mov rax, [rax]\n"
    "    mov rax, [rax]\n"
    "    mov rax, [rax]\n"
    "    mov rax, [rax]\n"
    "    dec rsi\n"
    "    jnz 1b\n"
    "    ret\n"
    ".att_syntax prefix\n");

#define LINE 64                                 /* bytes per cache line */

static double now(void) {
    struct timespec t;
    clock_gettime(CLOCK_MONOTONIC, &t);
    return t.tv_sec + t.tv_nsec * 1e-9;
}

int main(void) {
    unsigned long seed = 12345;
    printf("%10s %12s\n", "size", "ns per load");
    for (long size = 4096; size <= 64L << 20; size *= 2) {
        long n = size / LINE;                   /* number of cache lines = pointers */
        char *buf = aligned_alloc(LINE, size);
        long *order = malloc(n * sizeof(long));
        for (long i = 0; i < n; i++) order[i] = i;
        for (long i = n - 1; i > 0; i--) {      /* Sattolo: one random cycle */
            seed = seed * 6364136223846793005UL + 1442695040888963407UL;
            long j = (long)((seed >> 33) % (unsigned long)i);
            long t = order[i]; order[i] = order[j]; order[j] = t;
        }
        for (long i = 0; i < n; i++)            /* line order[i] points to line order[i+1] */
            *(void **)(buf + order[i] * LINE) = buf + order[(i + 1) % n] * LINE;

        void **p = (void **)(buf + order[0] * LINE);
        p = chase(p, 8 * n);                    /* warm-up: one full lap */
        long steps = 8L << 20;                  /* 8 Mi dependent loads */
        double t0 = now();
        p = chase(p, steps);
        double ns = (now() - t0) * 1e9 / steps;
        printf("%7ld KiB %12.2f%s\n", size >> 10, ns, p ? "" : "!");
        free(order);
        free(buf);
    }
    return 0;
}
```

- **L6** The prototype tells C how to call our assembly function.
- **L7–L25** A top-level `__asm__` block puts assembly into the C file's output. It switches to Intel syntax and **must switch back** (`.att_syntax prefix`, L25), because gcc emits its own code in AT&T syntax after it.
- **L12–L13** `rax = p`; the loop runs `steps / 8` times (`shr rsi, 3` divides by 8).
- **L14–L21** Eight dependent loads: each `mov rax, [rax]` needs the result of the previous one to know its address, so they execute strictly one after another, and the time per load is the latency. Unrolling makes `dec` + `jnz` cost one cycle every 8 loads.
- **L22–L24** Count down and repeat; return the final pointer in `rax`.
- **L27** 64-byte lines: one pointer per line.
- **L29–L33** A monotonic clock, unaffected by changes to the wall-clock time, with nanosecond resolution.
- **L38–L39** Sizes from 4 KiB to 64 MiB, doubling.
- **L40–L41** `aligned_alloc(64, size)` aligns the buffer to a cache line, so each pointer sits at the start of its own line.
- **L42–L47** Sattolo's algorithm turns `0, 1, …, n−1` into a random permutation that forms **one** cycle (`j < i`, never `j = i`), so the chase visits every line before repeating. A simple LCG (linear congruential generator) supplies the random numbers; its high bits are used because the low bits of an LCG are poor.
- **L48–L49** Store in line `order[i]` a pointer to line `order[i+1]`: following the pointers visits the lines in the random order.
- **L51–L52** A warm-up lap loads the buffer into whatever caches it fits in, and the TLB.
- **L53–L57** Time 8 Mi steps and divide. Printing depends on `p` (the `"!"` can never appear, but the compiler doesn't know that), so the chase can't be optimized away.

One run on a cloud virtual machine with an Intel Xeon at 2.1 GHz (`lscpu` reports 48 KiB of L1 data cache and 2 MiB of L2 per core, and a large shared L3). Your numbers will differ, and a shared runner is noisy:

```text
      size  ns per load
      4 KiB         1.80
      8 KiB         1.73
     16 KiB         1.80
     32 KiB         1.91
     64 KiB         5.78
    128 KiB         5.79
    256 KiB         5.55
    512 KiB         6.02
   1024 KiB         7.12
   2048 KiB        20.05
   4096 KiB        36.35
   8192 KiB        37.83
  16384 KiB       135.94
  32768 KiB       135.94
  65536 KiB       133.81
```

Interpretation: about 1.8 ns (4–5 cycles) up to 32 KiB, so the buffer fits in **the L1 cache** (48 KiB here: at 64 KiB it no longer fits). About 6 ns up to 1 MiB: **the L2 cache** (2 MiB, partly shared with page-table data, hence the rise at 1–2 MiB). 20–38 ns from 2 to 8 MiB: **the L3 cache**. Then about 135 ns: **DRAM**. The machine's L3 is nominally 260 MiB, but it is shared by every core of a big server chip and by other virtual machines, and the largest sizes also suffer **TLB misses**: with 4 KiB pages, 16 MiB spans 4096 pages, more than the TLB holds, so many steps also pay for a page-table walk. Measuring with huge pages (the extension) separates the two effects.

The same machine reads a *sequential* array at well under 1 ns per 8-byte element even from DRAM, because the prefetcher overlaps the misses. Latency-bound code (linked lists, trees, hash tables with random access) and bandwidth-bound code (arrays) behave completely differently, and the assembly that runs them can be identical.
:::

## Five books, one chapter

:::merge
all: Fetch, decode, execute, and keep the data close. Speed comes from overlapping instructions and from caches that are nearly always right.
csapp | looks from the program downwards: which habits in your code create locality.
cod | looks from the hardware upwards: how a pipeline and a cache are built, with formulas for their speed.
hyde | explains how x86-64 programs lay out code, constants, variables and stack in memory.
kusswurm | gives a compact tour of the x86-64 registers, flags and data types.
differ: CS:APP designs its own small processor (Y86-64), and Patterson and Hennessy use RISC-V. Both arrive at the same five steps. Section 3.10 lets you write such a machine yourself, and Module 33 goes down to the gates.
:::

**Further reading on this topic**

:::books
caqa | Appendices B and C | The same two topics in more depth
drepper | Sections 2 and 3 | Where the cache numbers come from
:::
