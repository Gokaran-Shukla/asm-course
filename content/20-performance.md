---
title: "Performance: Pipelines, Latency and Measurement"
part: Part III · Tools and Techniques
focus: ★★★ Core
time: 14 h
summary: Why some code is fast. How an out-of-order core executes - fetch, decode, µops, renaming, schedulers and ports, retirement; latency versus throughput and the critical path; measuring correctly with rdtsc and rdtscp, serialisation, the TSC versus the core clock, best-of-N timing and perf stat counters (cycles, instructions, IPC, branch and cache misses); breaking dependency chains with several accumulators; unrolling and its limits; the memory hierarchy in cycles, prefetching, store-to-load forwarding and alignment; branch misprediction versus conditional moves; micro-architectural traps - partial registers, false dependencies, denormals, 4K aliasing; static analysers (llvm-mca, uiCA) and instruction tables. Project - a micro-benchmark harness that measures instruction latency and throughput on your own processor.
tag: Find out what your code is waiting for, then remove the wait.
first: 1,2,3,5,6
---

A modern core can execute 4–8 instructions per cycle, but typical code achieves 1–2. The gap is the subject of this module: what limits the speed of a sequence of instructions, how to measure it without fooling yourself, and how to rewrite code so the processor can do more at once. All measurements quoted here were made on the course's test machine, an Intel Xeon server core (Ice Lake class) with a 2.1 GHz time-stamp counter; your numbers will differ, which is why the project builds a tool to measure them.

:::start
plain: Picture a kitchen with eight cooks. If each dish needs the previous one to be finished, seven cooks stand around. Fast code gives all the cooks something to do. This module teaches you to see who is waiting, and for what.
can: measure a piece of code without fooling yourself
can: tell latency from throughput, and find the longest chain
can: decide whether memory, branches or arithmetic is the bottleneck
words: latency, throughput, IPC, dependency chain, µops, out-of-order, misprediction, cache line, unrolling, speculative execution
:::

## 20.1 How an out-of-order core executes

1. **Fetch and decode**: instructions are read in program order, 16–32 bytes per cycle, and decoded into **µops** (micro-operations). Most instructions are one µop; `add [mem], reg` is several; `div` is many. Recently decoded µops are cached (the µop cache) so hot loops skip decoding.
2. **Rename**: architectural registers (`rax` …) are mapped onto a large physical register file (~200–300 entries). Every write gets a fresh physical register, which removes false dependencies: two independent uses of `rax` in sequence can run in parallel.
3. **Schedule and execute**: µops wait in a scheduler until their inputs are ready, then issue to an **execution port** that can perform them (Intel cores have 8–12 ports: several ALUs, 2–3 load ports, store ports, vector units). This is the "out of order" part: any ready µop can go, regardless of program order.
4. **Retire**: results are committed in program order from the reorder buffer (~200–500 entries), so exceptions and interrupts appear precise.

Two numbers describe each instruction:

- **Latency**: cycles from when its inputs are ready until its result is available to the next instruction. `add`: 1, `imul`: 3, L1 load: 4–5, `mulsd`/`addsd`: 4, `divsd`: 13–15, 64-bit `div`: 15–40 (strongly processor-dependent).
- **Throughput**: how many can *start* per cycle when independent (or its inverse, cycles per instruction). `add`: 4 per cycle, `imul`: 1 per cycle, loads: 2–3 per cycle, FMA: 2 per cycle.

A loop's speed is set by the tightest of: the **critical path** (the longest chain of dependent latencies per iteration), the **port throughput** (µops per port per iteration), and the **front end** (µops per cycle issued, usually 4–6).

:::quiz single
A loop iteration contains one `imul rax, rax` (latency 3, throughput 1/cycle), where each iteration uses the previous `rax`, plus 6 independent `add` instructions. About how many cycles does an iteration take?
- [ ] 1
- [ ] 2
- [x] 3
- [ ] 7
> The `imul` chain carries from iteration to iteration: one iteration can't finish before 3 cycles after the previous one. The 6 adds and the loop overhead fit in parallel (≈ 2 cycles of issue bandwidth), so latency is the bound.
:::

:::quiz multi
Which statements about register renaming are true?
- [x] it removes write-after-write and write-after-read hazards on architectural registers
- [x] `xor eax, eax` is recognised as independent of the old `eax` value
- [ ] it removes true data dependencies (read-after-write)
- [ ] it means the number of architectural registers doesn't matter at all
> Renaming eliminates false dependencies; a true dependency (an instruction needs another's result) remains. Architectural registers still matter: with too few, the compiler must spill to memory, adding loads and stores.
:::

## 20.2 Measuring correctly

The **time-stamp counter** (TSC) counts at a constant rate (the processor's nominal frequency, here 2.1 GHz) regardless of the actual core clock, which varies with turbo and power saving. `rdtsc` puts it in `edx:eax`; `rdtscp` also waits until previous instructions have executed (and returns the core ID in `ecx`); `lfence` before `rdtsc` gives the same ordering. Because the core usually runs faster than the TSC under load (here about 1.3×), divide by a measured 1-cycle reference (a chain of dependent `add`s) to convert ticks into core cycles, as the project does.

Rules for trustworthy measurements:

- **Repeat and take the minimum** (or the median) of many runs: noise (interrupts, other processes, frequency changes) only ever adds time.
- **Warm up**: the first run pays for page faults, cold caches and frequency ramp-up.
- **Make the result observable**, or the compiler deletes the work (Module 18).
- **Measure enough work** that the timer's overhead (~20–40 cycles for `rdtsc`) is negligible.
- **Check what you measured**: read the listing of the benchmark loop.

**`perf stat ./prog`** reads the hardware performance counters: cycles, instructions, **IPC** (instructions per cycle), branches and branch misses, cache references and misses (`-e L1-dcache-load-misses,LLC-load-misses`). **`perf record` + `perf annotate`** samples where cycles are spent, instruction by instruction. In virtual machines and containers the counters may be unavailable.

:::quiz multi
Which practices make a micro-benchmark more trustworthy?
- [x] reporting the minimum or median of many repetitions
- [x] running the code once before timing it
- [ ] timing a single execution of a 10-instruction function with `rdtsc`
- [x] printing or otherwise using the computed result
> A single short execution is dominated by the timer's own overhead and by noise. Warm-up removes one-time costs; using the result prevents dead-code elimination.
:::

:::exercise Read the time-stamp counter
Write `unsigned long tsc(void)` in x86-64 returning the full 64-bit time-stamp counter.
```asm starter
    .intel_syntax noprefix
    .text
    .globl tsc
tsc:
    rdtsc
    or rax, rdx
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl tsc
tsc:
    rdtsc                     # edx:eax = TSC (upper halves of rax and rdx are cleared)
    shl rdx, 32               # high half into place
    or rax, rdx               # rax = high:low
    ret
```
```c tests
unsigned long tsc(void);
int main(void) {
    unsigned long t1 = tsc();
    volatile long x = 0;
    for (int i = 0; i < 1000; i++) x += i;
    unsigned long t2 = tsc();
    CHECK(t2 > t1);
    CHECK(t2 - t1 < 100000000UL);
    CHECK(t1 > 0xFFFFFFFFUL);
    return CM_DONE();
}
```
- **L5** `rdtsc` writes the low 32 bits to `eax` and the high 32 bits to `edx`, zeroing the upper halves of `rax` and `rdx`.
- **L6–L7** Combine them: `(rdx << 32) | rax`. The starter OR-ed the two halves on top of each other, producing a meaningless 32-bit value (the third check fails because a counter running at GHz rates passes 2³² within seconds of boot, and the first check fails whenever the low half wraps).
- In C: `__rdtsc()` from `<x86intrin.h>`.
:::

## 20.3 Dependency chains and multiple accumulators

A sum written the obvious way,

```asm norun
1:  add rax, qword ptr [rdi + rcx*8]
    inc rcx
    cmp rcx, rsi
    jb 1b
```

has a loop-carried chain through `rax`: each addition waits for the previous one. With integer adds (latency 1) that's already near the front-end limit, but for floating point (`addsd`, latency 4) the loop runs at one element per 4 cycles while the adder could start 2 per cycle. The fix is **several independent accumulators**, summed once at the end: the chains interleave and the processor executes them in parallel. The number needed to saturate the units is latency × throughput (4 × 2 = 8 for floating-point adds, Module 15).

For floating point, reassociating the sum changes rounding, which is why compilers do it only with `-ffast-math` (or `-fassociative-math`); for integers it is always allowed and compilers do it at -O3 with vectorisation.

:::exercise Four accumulators
Write `long sum4(const long *a, long n)` in x86-64 with four independent accumulators (elements i, i+1, i+2, i+3 go to different registers), combined at the end. `n` is a multiple of 4.
```asm starter
    .intel_syntax noprefix
    .text
    .globl sum4
sum4:
    xor eax, eax
    xor ecx, ecx
    xor edx, edx
    xor r8d, r8d
    xor r9d, r9d
1:  cmp r9, rsi
    jae 2f
    add rax, qword ptr [rdi + r9*8]
    add rcx, qword ptr [rdi + r9*8 + 8]
    add rdx, qword ptr [rdi + r9*8 + 16]
    add r8, qword ptr [rdi + r9*8 + 24]
    add r9, 4
    jmp 1b
2:  add rax, rcx
    add rax, rdx
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl sum4
sum4:
    xor eax, eax                              # accumulator 0
    xor ecx, ecx                              # accumulator 1
    xor edx, edx                              # accumulator 2
    xor r8d, r8d                              # accumulator 3
    xor r9d, r9d                              # i
1:  cmp r9, rsi
    jae 2f
    add rax, qword ptr [rdi + r9*8]           # four independent chains:
    add rcx, qword ptr [rdi + r9*8 + 8]       # none waits for another
    add rdx, qword ptr [rdi + r9*8 + 16]
    add r8, qword ptr [rdi + r9*8 + 24]
    add r9, 4
    jmp 1b
2:  add rax, rcx                              # combine as a tree:
    add rdx, r8                               # (a0 + a1) + (a2 + a3)
    add rax, rdx
    ret
```
```c tests
long sum4(const long *a, long n);
int main(void) {
    long a[12];
    for (int i = 0; i < 12; i++) a[i] = 1L << i;
    CHECK_INT(sum4(a, 12), 4095);
    CHECK_INT(sum4(a, 4), 15);
    CHECK_INT(sum4(a, 0), 0);
    return CM_DONE();
}
```
- **L5–L9** Four accumulators and the index, all zeroed with `xor` (which also breaks any dependency on their old values).
- **L12–L15** Each `add` depends only on its own accumulator's previous value: four chains progress in parallel.
- **L18–L20** The final combination. The starter forgot `r8`, losing every fourth element (4095 − 2184 = 1911 for the first test); combining as a tree (two independent adds, then one) also shortens the final chain.
- On the test machine, with a compiler barrier forcing the simple loop to keep one accumulator, the single-accumulator loop took 0.95 TSC ticks per element and this one 0.30, about 3× faster: the four-accumulator loop is limited by loads (2–3 per cycle), not by additions.
:::

## 20.4 Unrolling and the front end

**Unrolling** (processing several elements per iteration) reduces loop overhead (the `inc`/`cmp`/`jb` per element) and creates room for multiple accumulators. It has limits: a large loop body may no longer fit in the µop cache or the loop buffer, and compilers already unroll at -O3. Unrolled loops need a **remainder** (tail) for `n mod k` elements.

The **front end** delivers 4–6 µops per cycle. Long instructions (many prefixes, 10–15 bytes), instructions that decode to many µops (`div`, `rep movs`, `xchg` with memory), and jumps that split fetch blocks can make it the bottleneck. Aligning hot loop entries to 16 or 32 bytes (`.p2align 4`, as compilers do) helps fetch.

:::exercise Unroll by two, with a tail
Write `long sum_u2(const long *a, long n)` in x86-64: process two elements per iteration into two accumulators, then handle a possible last element when `n` is odd.
```asm starter
    .intel_syntax noprefix
    .text
    .globl sum_u2
sum_u2:
    xor eax, eax
    xor edx, edx
    xor ecx, ecx
    lea r8, [rsi - 1]
1:  cmp rcx, r8
    jge 2f
    add rax, qword ptr [rdi + rcx*8]
    add rdx, qword ptr [rdi + rcx*8 + 8]
    add rcx, 2
    jmp 1b
2:  add rax, rdx
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl sum_u2
sum_u2:
    xor eax, eax                              # accumulator 0
    xor edx, edx                              # accumulator 1
    xor ecx, ecx                              # i
    lea r8, [rsi - 1]                         # pairs exist while i < n - 1
1:  cmp rcx, r8
    jge 2f
    add rax, qword ptr [rdi + rcx*8]
    add rdx, qword ptr [rdi + rcx*8 + 8]
    add rcx, 2
    jmp 1b
2:  cmp rcx, rsi                              # one element left (n odd)?
    jge 3f
    add rax, qword ptr [rdi + rcx*8]
3:  add rax, rdx
    ret
```
```c tests
long sum_u2(const long *a, long n);
int main(void) {
    long a[8] = {1, 2, 3, 4, 5, 6, 7, 1000};
    CHECK_INT(sum_u2(a, 7), 28);
    CHECK_INT(sum_u2(a, 6), 21);
    CHECK_INT(sum_u2(a, 1), 1);
    CHECK_INT(sum_u2(a, 0), 0);
    return CM_DONE();
}
```
- **L8–L10** The pair loop runs while i < n − 1, i.e. while two elements remain. Signed comparisons (`jge`) make n = 0 safe: n − 1 = −1 and the loop doesn't start.
- **L15–L17** The tail: if i < n after the pairs, one element remains. The starter had no tail and dropped the last element of odd-length arrays (21 instead of 28 for n = 7; 0 instead of 1 for n = 1).
- **L18** Combine the accumulators.
:::

## 20.5 The memory hierarchy

| Level | Size (typical server core) | Latency | Bandwidth per core |
|---|---|---|---|
| registers | 16 GPR + 16–32 vector | 0 | — |
| L1 data cache | 32–48 KiB | 4–5 cycles | 2–3 loads + 1–2 stores per cycle |
| L2 | 1–2 MiB | 12–16 cycles | ~64 B/cycle |
| L3 (shared) | 1.5–4 MiB per core | 40–70 cycles | ~20–30 B/cycle |
| DRAM | GBs | 80–120 ns (250–350 cycles) | ~10–20 GB/s per core |

Consequences:

- **Locality**: access memory sequentially and reuse data while it's cached. The hardware **prefetcher** detects sequential and strided streams and loads ahead; pointer chasing (Module 3's project) defeats it.
- **Memory-level parallelism**: independent cache misses overlap (10–20 outstanding per core), so a loop over an array that misses the cache can still approach bandwidth limits, while a linked list pays full latency per node.
- **Store-to-load forwarding**: a load that reads what a recent store wrote gets the value from the store buffer in ~4–5 cycles, if it reads the same or a contained range. A wider load covering a narrower store (store a byte, load a qword) can't forward and stalls ~10–15 cycles.
- **Alignment**: misaligned accesses are cheap unless they cross a cache line (64 bytes) or, worse, a page (4 KiB).
- **4K aliasing**: a load whose address equals a preceding store's address modulo 4096 may be falsely assumed to depend on it, costing a few cycles: relevant for buffers offset by exact multiples of 4 KiB.

:::quiz single
A loop sums a 1 GiB array of `long` sequentially and runs at about 10 GB/s. What limits it?
- [ ] the add latency
- [ ] branch mispredictions
- [x] memory bandwidth: 8-byte elements arriving from DRAM
- [ ] the µop cache
> At 10 GB/s the loop processes ~1.25 G elements per second, far below what the core could add. The data doesn't fit in any cache, so DRAM bandwidth sets the speed; more accumulators or SIMD won't help.
:::

:::quiz single
A function stores a byte to `[rsp + 8]` and immediately loads the qword at `[rsp + 8]`. What happens on most x86 cores?
- [ ] the load gets the full value from the store buffer immediately
- [x] store-to-load forwarding fails because the load is wider than the store; the load waits until the store reaches the cache (a stall of roughly 10–15 cycles)
- [ ] the processor raises an exception
- [ ] the load reads stale data
> Results are always correct, but forwarding only works when the store covers the whole load. Writing parts of a value and reading it back as a whole is a common hidden cost in code that builds structures field by field.
:::

## 20.6 Branches

A correctly predicted branch costs about 0–1 cycle; a **misprediction** discards all speculative work after it, costing 15–20 cycles (Module 9's lab measured 8.8 versus 0.7 cycles per element for random versus sorted data). Predictors learn patterns (loop exits, alternating sequences, correlations between branches); they fail on random data-dependent decisions.

- **Branch-free code** (`cmov`, `setcc`, masks, `min`/`max` instructions) has no misprediction cost but always executes both sides and adds a data dependency: good for unpredictable conditions, worse for predictable ones.
- Sorting or partitioning data so the same branch outcome repeats can make the branchy version faster than any branch-free one.

:::exercise Minimum and maximum without branches
Write `void minmax(const long *a, long n, long *mn, long *mx)` in x86-64: store the smallest and largest of `a[0..n-1]` (n ≥ 1) in `*mn` and `*mx`, using `cmov` instead of conditional branches in the loop body.
```asm starter
    .intel_syntax noprefix
    .text
    .globl minmax
minmax:
    mov r8, qword ptr [rdi]
    mov r9, r8
    mov eax, 1
1:  cmp rax, rsi
    jae 2f
    mov r10, qword ptr [rdi + rax*8]
    cmp r10, r8
    cmovg r8, r10
    cmp r10, r9
    cmovg r9, r10
    inc rax
    jmp 1b
2:  mov qword ptr [rdx], r8
    mov qword ptr [rcx], r9
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl minmax
minmax:
    mov r8, qword ptr [rdi]               # min = a[0]
    mov r9, r8                            # max = a[0]
    mov eax, 1
1:  cmp rax, rsi
    jae 2f
    mov r10, qword ptr [rdi + rax*8]
    cmp r10, r8
    cmovl r8, r10                         # a[i] < min: new min
    cmp r10, r9
    cmovg r9, r10                         # a[i] > max: new max
    inc rax
    jmp 1b
2:  mov qword ptr [rdx], r8
    mov qword ptr [rcx], r9
    ret
```
```c tests
void minmax(const long *a, long n, long *mn, long *mx);
int main(void) {
    long a[6] = {5, -3, 9, 0, 9, -7}, mn, mx;
    minmax(a, 6, &mn, &mx);
    CHECK_INT(mn, -7);
    CHECK_INT(mx, 9);
    minmax(a, 1, &mn, &mx);
    CHECK_INT(mn, 5);
    CHECK_INT(mx, 5);
    return CM_DONE();
}
```
- **L11–L12** `cmp r10, r8` / `cmovl` takes the new value when it's smaller. The starter used `cmovg` for both, so its "minimum" was also a maximum (9 instead of −7).
- **L13–L14** The maximum. Each `cmov` depends on the comparison and both values, but no branch can be mispredicted, so random data costs the same as sorted data.
- The loop control (`jae`, `jmp`) still branches, but those branches are perfectly predictable.
:::

## 20.7 Micro-architectural traps

- **Partial registers**: writing `al` or `ax` merges with the rest of `rax`, creating a dependency on its old value (and on some older cores a merge µop). Prefer `movzx` to load bytes, and 32-bit writes (`mov eax, …`), which clear the upper half.
- **False output dependencies**: on several Intel generations `popcnt`, `lzcnt`, `tzcnt` wait for the old value of their *destination*; `cvtsi2sd xmm0, rax` merges into `xmm0`'s upper half. Zeroing the destination first (`xor eax, eax`, `pxor xmm0, xmm0`) breaks the false dependency; compilers do this.
- **Denormals** (subnormal floats): arithmetic producing or consuming them can take 100+ cycles per operation on many cores; FTZ/DAZ (Module 14) avoids it when accuracy near zero doesn't matter.
- **AVX–SSE transitions** without `vzeroupper` (Module 15), and on some processors frequency reduction under heavy 512-bit code (Module 16).
- **Self-modifying code** and data written near executing code flush the pipeline.

:::quiz single
A loop computes `popcnt rax, [rdi + rcx*8]` and adds the result to a sum. On some Intel cores it runs 3× slower than expected. Which fix do compilers apply?
- [ ] replace `popcnt` with a lookup table
- [x] `xor eax, eax` before `popcnt` to break its false dependency on the old `rax`
- [ ] align the loop to 64 bytes
- [ ] use `lzcnt` instead
> On those cores `popcnt` waits for its destination register's previous value. In the loop, `rax` was written by the previous iteration's `popcnt`, creating a 3-cycle chain. Zeroing `rax` first is recognised as dependency-breaking.
:::

:::quiz single
Why do compilers load a byte with `movzx eax, byte ptr [rdi]` rather than `mov al, byte ptr [rdi]`?
- [ ] `mov al` is not a valid instruction
- [x] writing only `al` keeps a dependency on the rest of `rax`; `movzx` writes the whole register and starts a fresh value
- [ ] `movzx` is shorter
- [ ] `mov al` triggers an alignment check
> Partial-register writes merge with the old value, so the instruction must wait for whoever last wrote `rax`. A full 32-bit write (which also clears the top 32 bits) has no such dependency.
:::

## 20.8 Static analysis tools and tables

- **uops.info** and **Agner Fog's instruction tables**: measured latency, throughput and ports of every instruction on every recent micro-architecture.
- **llvm-mca** (`llvm-mca -mcpu=icelake-server loop.s`) and **uiCA** (uops.info's simulator) predict a loop's cycles per iteration from its instructions and show the bottleneck (ports, dependencies, front end). Their predictions ignore cache misses and branch mispredictions: use them for loops whose data is in L1.
- **perf** on real hardware remains the final word.

On ARM64 and RISC-V the same principles hold (out-of-order cores from Apple, Arm Neoverse and SiFive P-series, with similar latencies); the cycle counter is `cntvct_el0` (a constant-rate timer) on ARM64 and `rdcycle`/`rdtime` on RISC-V (often restricted for user code).

:::exercise ARM64: a dot product with two accumulators
Write `long dot2(const long *a, const long *b, long n)` in ARM64 using two accumulators updated with `madd` (multiply-add), combined at the end. `n` is even.
```arm64 starter
    .text
    .globl dot2
dot2:
    mov x3, #0
    mov x4, #0
    cbz x2, 2f
1:  ldp x5, x6, [x0], #16
    ldp x7, x8, [x1], #16
    madd x3, x5, x7, x3
    madd x4, x6, x8, x4
    subs x2, x2, #2
    b.ne 1b
2:  mov x0, x3
    ret
```
```arm64 solution
    .text
    .globl dot2
dot2:
    mov x3, #0                 // accumulator 0 (even elements)
    mov x4, #0                 // accumulator 1 (odd elements)
    cbz x2, 2f
1:  ldp x5, x6, [x0], #16      // a[i], a[i+1]; a += 2
    ldp x7, x8, [x1], #16      // b[i], b[i+1]; b += 2
    madd x3, x5, x7, x3        // acc0 += a[i] * b[i]
    madd x4, x6, x8, x4        // acc1 += a[i+1] * b[i+1]: independent of acc0
    subs x2, x2, #2
    b.ne 1b
2:  add x0, x3, x4             // combine
    ret
```
```c tests
long dot2(const long *a, const long *b, long n);
int main(void) {
    long a[4] = {1, 2, 3, 4}, b[4] = {10, 20, 30, 40};
    CHECK_INT(dot2(a, b, 4), 300);
    CHECK_INT(dot2(a, b, 2), 50);
    CHECK_INT(dot2(a, b, 0), 0);
    return CM_DONE();
}
```
- **L7–L8** `ldp` loads a pair of registers and post-increments the pointer: two elements per load instruction.
- **L9–L10** `madd xd, xn, xm, xa` computes xa + xn × xm. The two chains (`x3` and `x4`) don't depend on each other, so a 3–4-cycle multiply-add latency is overlapped.
- **L13** The starter returned only `x3`, the even-indexed products (100 instead of 300).
:::

:::exercise RISC-V: two accumulators and a tail
Write `sum2(a, n)` in RISC-V returning the sum of `n` 64-bit values at `a`, using two accumulators (pairs of elements) and handling an odd last element.
```riscv starter
    .globl sum2
    .text
sum2:
    li t0, 0
    li t1, 0
1:  li t4, 2
    blt a1, t4, 2f
    ld t2, 0(a0)
    ld t3, 8(a0)
    add t0, t0, t2
    add t1, t1, t3
    addi a0, a0, 16
    addi a1, a1, -2
    j 1b
2:  add a0, t0, t1
    ret
```
```riscv solution
    .globl sum2
    .text
sum2:
    li t0, 0                   # accumulator 0
    li t1, 0                   # accumulator 1
1:  li t4, 2
    blt a1, t4, 2f             # fewer than 2 elements left
    ld t2, 0(a0)
    ld t3, 8(a0)
    add t0, t0, t2             # two independent chains
    add t1, t1, t3
    addi a0, a0, 16
    addi a1, a1, -2
    j 1b
2:  beqz a1, 3f                # no element left
    ld t2, 0(a0)               # the odd last element
    add t0, t0, t2
3:  add a0, t0, t1
    ret
```
```riscv tests
    .globl tests
    .data
arr: .dword 1, 2, 3, 4, 5, 1000
    .text
tests:
    addi sp, sp, -16
    sd ra, 8(sp)
    la a0, arr
    li a1, 5
    call sum2
    CHECK_EQ a0, 15, "sum of 5 elements"
    la a0, arr
    li a1, 4
    call sum2
    CHECK_EQ a0, 10, "sum of 4 elements"
    la a0, arr
    li a1, 0
    call sum2
    CHECK_EQ a0, 0, "empty"
    ld ra, 8(sp)
    addi sp, sp, 16
    ret
```
- **L6–L14** The pair loop. RISC-V has no flags, so the "at least 2 left" test compares with a register holding 2.
- **L15–L17** The tail: one element remains when n was odd. The starter skipped it (10 instead of 15).
- **L18** Combine the two accumulators.
:::

:::quiz multi
Which changes typically help a loop whose bottleneck is a floating-point addition chain (one accumulator)?
- [x] using several accumulators
- [x] using SIMD with several vector accumulators
- [ ] adding `nop` instructions to the loop
- [ ] replacing `addsd` with `addss` while keeping one accumulator
> Both of the first options create independent chains. Single precision has the same latency, so one accumulator remains latency-bound.
:::

:::quiz single
`llvm-mca` predicts 1.0 cycle per iteration for a loop, but `perf` shows 12 cycles per iteration. What's the most likely explanation?
- [ ] llvm-mca has a bug
- [x] the loop's loads miss the caches (or its branches mispredict), which llvm-mca doesn't model
- [ ] perf counts TSC ticks instead of cycles
- [ ] the loop is limited by the front end
> Static analysers assume all data is in L1 and all branches are predicted. A large gap points to memory or branch effects; check with `perf stat -e cache-misses,branch-misses`.
:::

## 20.9 First ask "where do the cycles go?"

The commonest mistake in optimisation is to improve something that wasn't the problem. Performance engineers therefore start with one question, and modern processors can answer it. The **top-down method** sorts every chance to issue an instruction into four boxes:

| Box | What it means | Typical cure |
|---|---|---|
| **Retiring** | useful work | do less work: SIMD, a better algorithm |
| **Bad speculation** | work thrown away after wrong guesses | make branches predictable, or remove them |
| **Front-end bound** | the core couldn't fetch instructions fast enough | smaller, better-aligned code |
| **Back-end bound** | instructions waited, for data (*memory*) or for execution units (*core*) | better locality, shorter dependency chains |

On Linux, `perf stat --topdown ./prog` prints the percentages on many Intel processors, and `perf stat -d ./prog` gives cache and branch numbers nearly everywhere. Then follow the largest box only. If 60 % is waiting for memory, the cleverest instruction sequence in the world won't help.

**Amdahl's law** is the other half of the discipline. If a part takes a fraction *f* of the time and you make it *s* times faster, the whole becomes 1 / ((1 − f) + f/s) times faster. Making 20 % of a program *infinitely* fast speeds it up by only 1.25×.

:::widget amdahl
:::

:::quiz single
A function takes 50 % of the run time. You make it 5 times faster. How much faster is the whole program?
- [ ] 5×
- [ ] 2.5×
- [x] about 1.67×
- [ ] 1.1×
> 1 / (0.5 + 0.5/5) = 1 / 0.6 = 1.67. Even an infinitely fast version would give only 2×, because the other half is untouched.
:::

## 20.10 Predicting a loop's speed with pencil and paper

You can often predict the cycles per element before you measure. There are two limits, and the slower one wins:

- **The latency bound.** Find the chain that runs from one iteration into the next, and add up its latencies.
- **The throughput bound.** Count the instructions of each kind, and divide by how many the core can start in a cycle.

Take a product of doubles, `p *= a[i]`, on a core where a multiplication has a latency of 4 cycles and two can start in each cycle:

| Version | Chain per iteration | Latency bound | Throughput bound |
|---|---|---|---|
| `p = p * a[i]` | 1 multiplication | 4 cycles per element | 0.5 |
| two elements: `p = (p * a[i]) * a[i+1]` | 2 multiplications | still 4 | 0.5 |
| two elements: `p = p * (a[i] * a[i+1])` | 1 multiplication | **2** | 0.5 |

The last two rows contain the same operations. Only the brackets moved! In the third version, `a[i] * a[i+1]` doesn't depend on `p`, so it can be worked out early, and only one multiplication per *two* elements is left on the chain. This is called **reassociation**. Compilers do it for integers. For floating point they need your permission, because rounding changes slightly.

:::exercise Move the brackets
Write `double product(const double *a, long n)` in x86-64, handling two elements per iteration with `p = p * (a[i] * a[i+1])`. `n` may be odd, or 0 (then return 1.0).
:::hint
Load `a[i]`, multiply it by `a[i+1]` from memory, then multiply `p` by that. After the loop, check whether one element is left.
:::
```asm starter
    .intel_syntax noprefix
    .section .rodata
    .balign 8
one: .double 1.0
    .text
    .globl product
product:
    movsd xmm0, qword ptr [rip + one]
1:  sub rsi, 2
    jl 2f
    movsd xmm1, qword ptr [rdi]
    mulsd xmm1, qword ptr [rdi + 8]
    mulsd xmm0, xmm1
    add rdi, 16
    jmp 1b
2:  ret
```
```asm solution
    .intel_syntax noprefix
    .section .rodata
    .balign 8
one: .double 1.0
    .text
    .globl product
product:
    movsd xmm0, qword ptr [rip + one]
1:  sub rsi, 2
    jl 2f
    movsd xmm1, qword ptr [rdi]
    mulsd xmm1, qword ptr [rdi + 8]      # independent of p: can run early
    mulsd xmm0, xmm1                     # the only link of the chain
    add rdi, 16
    jmp 1b
2:  add rsi, 2                           # 0 or 1 elements remain
    jz 3f
    mulsd xmm0, qword ptr [rdi]
3:  ret
```
```c tests
double product(const double *a, long n);
int main(void) {
    double a[] = {2, 3, 4, 5, 0.5};
    CHECK_DBL(product(a, 0), 1.0, 0);
    CHECK_DBL(product(a, 1), 2.0, 0);
    CHECK_DBL(product(a, 2), 6.0, 0);
    CHECK_DBL(product(a, 5), 60.0, 0);
    return CM_DONE();
}
```
- **L11–L12** This product uses only array elements. The core can calculate several of them in advance.
- **L13** One dependent multiplication for every two elements: half the latency bound.
- **L16–L18** The leftover element. The starter lost it, and only an odd `n` shows that.
- To reach the throughput bound of 0.5, combine this with several accumulators (section 20.3) and SIMD.
:::

## 20.11 The iron law, and why clocks stopped rising

All of performance fits into one formula, the **iron law**:

**time = instructions × cycles per instruction ÷ clock rate**

Each factor has its owner. The algorithm and the compiler determine the number of instructions. The processor's design and your dependency chains determine the cycles per instruction. Physics determines the clock. Whoever improves one factor must watch the others: SIMD reduces the instructions, but may lower the clock, and unrolling adds instructions in order to reduce the cycles.

It also warns against quoting a single number. "3 instructions per cycle" says nothing if the program executes twice as many instructions as necessary.

**Why not simply 10 GHz?** The power that a chip consumes grows roughly like

**power ∝ capacitance × voltage² × frequency**

and a higher frequency needs a higher voltage. So power grows almost with the *third* power of the clock. Around 2005 chips reached the limit of what can be cooled (about 100 to 200 watts), and since then the clock has hardly moved. The extra transistors became cores and wider vectors instead. That is the reason for Modules 15, 16, 21 and 41.

:::quiz single
Version A executes 10 billion instructions at 2 instructions per cycle, and version B 4 billion at 1 per cycle, on the same clock. Which one is faster?
- [ ] A, because its IPC is higher
- [x] B: 4 billion cycles against 5 billion
- [ ] They are equal
- [ ] It can't be decided without the clock rate
> A: 10 / 2 = 5 billion cycles. B: 4 / 1 = 4 billion. The clock is the same, so it cancels out. A lower IPC with much less work wins.
:::

:::quiz single
A chip lowers its voltage and its frequency by 20 % each. By how much does the power fall, approximately?
- [ ] 20 %
- [ ] 40 %
- [x] 50 %
- [ ] 80 %
> 0.8² × 0.8 = 0.51. For 20 % less speed you use half the power, so two slower cores can do more than one fast core with the same energy. That sentence explains the multi-core era.
:::

## This module on one page

- Measure before you change anything, and again afterwards. Use the best of many runs.
- **Latency** is how long one takes. **Throughput** is how many can start per cycle.
- A loop can't be faster than its longest chain from one iteration to the next.
- Break a chain with several accumulators, or by moving brackets.
- A cache miss to memory costs about 200 cycles, and a misprediction 15 to 20.
- Follow the biggest box: memory, branches, front end or arithmetic.

**Rough costs to remember** (typical modern x86 core)

| Operation | Cycles |
|---|---|
| add, logic, shift | 1 |
| integer multiply | 3 |
| floating-point add or multiply | 4 |
| load from L1 / L2 / L3 / memory | 5 / 14 / 50 / 200+ |
| 64-bit divide | 10 to 40 |
| mispredicted branch | 15 to 20 |

## Challenge questions

1. **Latency or throughput?** A loop of 8 × `imul rax, rax` measures 3 cycles per multiplication; a loop of `imul rax, rax` / `imul rcx, rcx` / … on 8 different registers measures 1 cycle per multiplication. Explain both results, and give the smallest number of independent registers that would still reach 1 per cycle.

:::answer Answer
In the first loop every `imul` reads the `rax` written by the previous one, so each must wait for its predecessor's result: the loop measures **latency**, 3 cycles. In the second loop the 8 multiplications within an iteration don't depend on each other; each register forms its own chain advancing one `imul` per iteration. The multiplier can start one `imul` per cycle (its **throughput**), so with enough independent chains it starts a new one every cycle. The number of chains needed is latency × throughput = 3 × 1 = **3**: with 3 registers, by the time the third chain's `imul` has started, the first chain's result is ready. With 2, the unit would idle one cycle in three. The same rule gives 8 accumulators for floating-point FMA (latency 4, 2 per cycle).
:::

2. **The 1-cycle reference.** Why does the project measure a chain of dependent `add` instructions to convert TSC ticks into core cycles, instead of using the nominal 2.1 GHz?

:::answer Answer
The TSC runs at a constant nominal rate, but the core clock changes with turbo, temperature, power limits and the number of active cores: on the test machine the core ran about 1.3× faster than the TSC. A dependent `add` chain takes exactly 1 core cycle per instruction on every modern x86 core, so measuring it in TSC ticks gives the ratio between the two clocks *under the same conditions* as the other measurements. The ratio can drift between runs, which is why each run measures it afresh; using hardware cycle counters (`perf stat -e cycles`) avoids the conversion when they're available.
:::

3. **Sum of a linked list.** A linked list of 10⁶ nodes, allocated in random order, is summed in 80 ms; the same values in an array in 0.5 ms. Explain the ratio, and propose a change to the list loop that helps without changing the data structure.

:::answer Answer
Each list node is a dependent load (the next address comes from the current node) and, being randomly placed, usually misses all caches: ~80 ns per node × 10⁶ = 80 ms of pure latency, with no overlap. The array is sequential: the prefetcher streams it at memory bandwidth (8 MB at ~16 GB/s ≈ 0.5 ms), and independent loads overlap. Without changing the list, you can't break the dependency, but you can overlap *several lists*: if the work allows, traverse k independent lists (or k segments, if pointers to segment starts are known) in the same loop, interleaving their loads so k misses are outstanding at once (memory-level parallelism). Software prefetching (`prefetcht0 [next->next]`) helps only if the address is known early enough, which in a plain list it isn't. The structural fix is to allocate nodes contiguously in list order (or use an array).
:::

## Plan your project: an instruction-timing harness

Build a small benchmark that measures, on your machine, the **latency** of `add`, `imul`, `div` and an L1 load, and the **throughput** of `imul`, in core cycles.

**Design**

- *Kernels in assembly*, one per measurement, each running n iterations of 8 instructions. A latency kernel makes each instruction depend on the previous one (same register in and out); a throughput kernel uses 8 independent registers. Use `.rept 8` to repeat instructions.
- *The load latency kernel* chases a pointer that points to itself: `mov rax, [rax]` repeated, so every load depends on the previous one and always hits L1.
- *The division kernel* must keep its dividend from collapsing to 0 (which some cores divide faster): OR the quotient with the divisor to keep it large and non-zero. The extra `xor` and `or` add 1–2 cycles to the chain: report it as "div + xor + or".
- *Timing* with `__rdtsc()`, best of 5 runs of 10⁷ iterations, converted to cycles by dividing by the dependent-`add` result (1 cycle by definition).
- *Results must be used*: each kernel returns a value derived from its registers, and the driver accumulates them into a printed sink.

**Milestones**: (1) the add kernel and the timing loop; (2) the conversion to cycles; (3) the other kernels; (4) check the results against uops.info for your processor; (5) explain any discrepancy.

**Extensions**: `addsd`/`mulsd`/`divsd`/`sqrtsd` latencies; loads from L2/L3/DRAM by chasing pointers through larger buffers with random order (Module 3's project); throughput of loads and stores; branch misprediction cost with a random branch.

:::answer Full solution with line-by-line explanation
```asm norun
    .intel_syntax noprefix
    .section .note.GNU-stack,"",@progbits
    .text
# Each kernel runs rdi iterations of 8 instructions and returns a value
# that depends on all of them (so nothing can be skipped).

    .globl lat_add
lat_add:                       # 8 dependent adds per iteration
    mov rax, 1
1:  .rept 8
    add rax, rax
    .endr
    dec rdi
    jnz 1b
    ret

    .globl lat_imul
lat_imul:                      # 8 dependent multiplications
    mov rax, 3
1:  .rept 8
    imul rax, rax
    .endr
    dec rdi
    jnz 1b
    ret

    .globl thr_imul
thr_imul:                      # 8 independent multiplications
    mov eax, 3
    mov ecx, 3
    mov edx, 3
    mov esi, 3
    mov r8d, 3
    mov r9d, 3
    mov r10d, 3
    mov r11d, 3
1:  imul rax, rax
    imul rcx, rcx
    imul rdx, rdx
    imul rsi, rsi
    imul r8, r8
    imul r9, r9
    imul r10, r10
    imul r11, r11
    dec rdi
    jnz 1b
    add rax, rcx
    add rax, rdx
    add rax, rsi
    add rax, r8
    add rax, r9
    add rax, r10
    add rax, r11
    ret

    .globl lat_div
lat_div:                       # 8 dependent 64-bit divisions
    mov rax, -1
    mov rcx, 3
1:  .rept 8
    xor edx, edx
    div rcx
    or rax, rcx                # keep the dividend large: rax = q | 3
    .endr
    dec rdi
    jnz 1b
    ret

    .globl lat_load
lat_load:                      # 8 dependent loads (pointer chasing in L1)
    mov rax, rsi               # rsi = address of a pointer to itself
1:  .rept 8
    mov rax, qword ptr [rax]
    .endr
    dec rdi
    jnz 1b
    ret
```

- **L2** Non-executable stack note (this file is linked with C).
- **L7–L15** `lat_add`: 8 `add rax, rax` per iteration, each needing the previous result. The loop overhead (`dec`/`jnz`) runs in parallel with the chain. (The value overflows to 0 quickly; additions on 0 still take 1 cycle.)
- **L17–L25** `lat_imul`: the same with `imul rax, rax`.
- **L27–L54** `thr_imul`: 8 multiplications on 8 different registers per iteration. Within an iteration they are independent, and each register's chain advances by one `imul` per iteration (3 cycles of latency hidden behind 8 instructions' worth of throughput). L47–L53 combine the registers so all 8 chains contribute to the result.
- **L56–L67** `lat_div`: each step clears `rdx` (the high half of the dividend), divides, and ORs the quotient with 3 so the next dividend stays non-zero. The chain per step is `div` + `or` (the `xor edx, edx` is independent).
- **L69–L77** `lat_load`: `rsi` points to a variable that contains its own address; each `mov rax, [rax]` loads the same address again, but only after the previous load has delivered it.

The driver:

```c norun
#include <stdio.h>
#include <x86intrin.h>

long lat_add(long n), lat_imul(long n), thr_imul(long n), lat_div(long n);
long lat_load(long n, void *p);

static void *self;
static long load_kernel(long n) { return lat_load(n, &self); }

/* best of 5 runs, in TSC ticks per instruction */
static double measure(long (*f)(long), long *sink) {
    long n = 10000000;
    double best = 1e30;
    for (int rep = 0; rep < 5; rep++) {
        unsigned long t0 = __rdtsc();
        *sink += f(n);
        unsigned long t1 = __rdtsc();
        double t = (double)(t1 - t0) / n / 8;
        if (t < best) best = t;
    }
    return best;
}

int main(void) {
    long sink = 0;
    self = &self;                                  /* a pointer to itself */
    struct { const char *name; long (*f)(long); } k[] = {
        {"add, dependent (latency)", lat_add},
        {"imul, dependent (latency)", lat_imul},
        {"imul, independent (throughput)", thr_imul},
        {"div r64 + xor + or, dependent", lat_div},
        {"load, dependent (L1 latency)", load_kernel},
    };
    double add = measure(lat_add, &sink);          /* 1 cycle by definition: the unit */
    printf("%-32s %8s %8s\n", "", "ticks", "cycles");
    for (int i = 0; i < 5; i++) {
        double t = measure(k[i].f, &sink);
        printf("%-32s %8.2f %8.2f\n", k[i].name, t, t / add);
    }
    printf("(core clock / TSC clock = %.2f; sink %ld)\n", 1 / add, sink & 1);
    return 0;
}
```

Output on the test machine (gcc -O2, two consecutive runs):

```text
                                    ticks   cycles
add, dependent (latency)             0.77     1.00
imul, dependent (latency)            2.24     2.91
imul, independent (throughput)       0.75     0.97
div r64 + xor + or, dependent       11.13    14.47
load, dependent (L1 latency)         3.70     4.81
(core clock / TSC clock = 1.30; sink 0)
                                    ticks   cycles
add, dependent (latency)             0.76     1.02
imul, dependent (latency)            2.25     3.05
imul, independent (throughput)       0.77     1.05
div r64 + xor + or, dependent       11.10    15.01
load, dependent (L1 latency)         3.79     5.13
(core clock / TSC clock = 1.35; sink 0)
```

Interpretation: `imul` has a latency of 3 cycles and a throughput of 1 per cycle; an L1 load takes about 5 cycles (Ice Lake's documented 5 for this addressing form); a 64-bit division with these operands plus the `or` takes about 14–15 cycles. The `add` row is ~1.0 by construction (it's measured twice: once as the reference and once as a row). The second run shows the noise level: a few percent, because the core frequency changed slightly between measuring the reference and the kernels. These values match the uops.info tables for Ice Lake within that noise.
:::

## Five books, one chapter

:::merge
all: Measure, find the bottleneck, change one thing, and measure again.
csapp | takes one tiny loop from about ten cycles per element to below one, step by step, and explains each step. It is a masterpiece of teaching.
cod | supplies the laws: time = instructions × CPI / clock, Amdahl, and the power wall (sections 20.9 and 20.11).
kusswurm | ends with a list of guidelines for instructions, memory and branches.
armsmith | optimises loops for ARM64.
differ: The books measure on different processors, so their *numbers* disagree. The *order* of the costs doesn't: register, L1, L2, L3, memory. Trust the ratios, and measure the rest on your machine.
:::

**Further reading on this topic**

:::books
perfbook | Chapters 2 to 6, then 8 to 11 | Measuring, the top-down method, and one chapter for each kind of bottleneck
agner | Manuals 2, 3 and 4 | Assembly optimisation, microarchitecture and instruction tables
caqa | Chapter 3 | How out-of-order execution works inside
:::
