---
title: "Atomics and Concurrency"
part: Part III · Tools and Techniques
focus: ★★ Advanced
time: 11 h
summary: What happens when several cores run your instructions at once. Data races at the instruction level; the lock prefix and the atomic read-modify-write instructions (xchg, lock xadd, lock cmpxchg, lock inc/add/or/and, cmpxchg16b); compare-and-swap loops and the ABA problem; the x86 memory model (TSO) - which reorderings exist, store buffers, mfence, and why a plain store releases a lock; acquire and release semantics and how C11 atomics map to instructions; spinlocks with pause, ticket locks, futexes; cache coherence (MESI), contention and false sharing; ARM64's weak memory model - ldaxr/stlxr exclusive pairs, ldar/stlr, LSE atomics, dmb; RISC-V's A extension - lr/sc, AMOs and fence. Project - measuring racy, atomic and locked counters and false sharing with two threads.
tag: What several cores see when they touch the same memory, and the few instructions that keep them honest.
first: 1,2,3,5
---

Two threads incrementing the same counter can lose updates even though `inc` is one instruction; a flag set by one core can be seen by another *before* the data it guards. Concurrency bugs live at the level of individual loads and stores, which makes assembly the clearest place to understand them. This module explains what each processor guarantees and which instructions give stronger guarantees.

:::start
plain: Two people edit the same shopping list at the same moment. Each reads "3 eggs", each adds one, and each writes "4 eggs". One egg is lost. Threads do exactly this to a shared counter. Atomic instructions are a rule that says "whoever holds the pencil finishes the change first".
can: spot a data race in a short piece of assembly
can: build a counter, a lock and a queue that work with several threads
can: explain why ARM64 needs ordering instructions that x86 seems to do without
words: atomic, data race, compare-and-swap, memory model, memory barrier, store buffer, false sharing, cache line
:::

## 21.1 Races at the instruction level

`inc qword ptr [rdi]` looks indivisible, but a core executes it as **load, add, store**. If two cores do this to the same address at the same time, both may load the same old value, and one increment is lost:

| Core 0 | Core 1 | memory |
|---|---|---|
| load 5 | | 5 |
| | load 5 | 5 |
| store 6 | | 6 |
| | store 6 | 6 (one increment lost) |

The project measures it: two threads each adding 1 to a shared counter 10⁷ times end with about 10–11 million instead of 20 million.

Single-core interleaving (threads time-sliced on one core) can't split a single instruction, because interrupts arrive between instructions; that's why such races often hide on one core and appear on many.

:::quiz single
A program's two threads each execute `inc qword ptr [counter]` (no `lock`) one million times. On a machine with one core (threads time-sliced), what is the final value?
- [x] exactly 2 000 000: an interrupt can't split a single instruction, so time-slicing alone can't interleave the load and store of one `inc`
- [ ] about 1 000 000
- [ ] it's undefined and usually much less
- [ ] the program crashes
> Context switches happen between instructions. With one core, each `inc` completes before another thread runs. On two or more cores the load and store of different cores interleave and updates are lost. (A load/inc/store sequence of *three* instructions can lose updates even on one core.)
:::

## 21.2 The lock prefix and atomic instructions

The **`lock` prefix** makes a read-modify-write instruction atomic: the core holds the cache line exclusively from the load to the store, so no other core can access it in between. It applies to `add`, `sub`, `inc`, `dec`, `and`, `or`, `xor`, `not`, `neg`, `adc`, `sbb`, `bts`, `btr`, `btc`, `xadd`, `cmpxchg`, `cmpxchg8b`/`cmpxchg16b`, with a **memory destination**.

| Instruction | Atomic operation |
|---|---|
| `lock add qword ptr [rdi], rsi` | `*p += v` |
| `lock xadd qword ptr [rdi], rax` | `tmp = *p; *p += rax; rax = tmp` (fetch-and-add) |
| `xchg rax, qword ptr [rdi]` | swap; **always locked** when one operand is memory, even without the prefix |
| `lock cmpxchg qword ptr [rdi], rcx` | if `*p == rax` then `*p = rcx`, ZF = 1; else `rax = *p`, ZF = 0 (compare-and-swap) |
| `lock cmpxchg16b xmmword ptr [rdi]` | 16-byte CAS of `rdx:rax` with `rcx:rbx` (address 16-aligned) |
| `lock bts qword ptr [rdi], rsi` | atomically set a bit, old value in CF |

Locked instructions cost about 20 cycles uncontended on Intel cores, and much more when cores fight over the line (the project measures ~30 ns per increment with two contending threads). They also act as **full memory barriers** (21.4).

:::exercise Fetch and add
Write `long fetch_add(long *p, long v)` in x86-64: atomically add `v` to `*p` and return the value `*p` had **before** the addition.
```asm starter
    .intel_syntax noprefix
    .text
    .globl fetch_add
fetch_add:
    mov rax, rsi
    lock xadd qword ptr [rdi], rax
    add rax, rsi
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl fetch_add
fetch_add:
    mov rax, rsi                          # the amount to add
    lock xadd qword ptr [rdi], rax        # atomically: tmp = *p; *p += rax; rax = tmp
    ret                                   # rax = the old value
```
```c tests
long fetch_add(long *p, long v);
int main(void) {
    long x = 10;
    CHECK_INT(fetch_add(&x, 5), 10);
    CHECK_INT(x, 15);
    CHECK_INT(fetch_add(&x, -20), 15);
    CHECK_INT(x, -5);
    return CM_DONE();
}
```
- **L6** `lock xadd` exchanges the register with the memory operand and stores their sum in memory, as one atomic operation: afterwards `rax` holds the old value. This is `atomic_fetch_add` in C11 and the building block of counters, reference counts and ticket locks.
- The starter added `v` again, returning the *new* value. That's `atomic_add_fetch`, a different (and equally useful) operation, but not the one asked: callers that use the old value as a unique ticket or index would get duplicates.
:::

:::quiz multi
Which instructions are atomic read-modify-writes on memory?
- [x] `lock add qword ptr [rdi], 1`
- [x] `xchg eax, dword ptr [rdi]`
- [ ] `add qword ptr [rdi], 1` on a multi-core machine
- [x] `lock bts qword ptr [rdi], 3`
- [ ] `lock mov qword ptr [rdi], rax`
> `lock` only applies to read-modify-write instructions with a memory destination; `lock mov` is invalid (#UD). `xchg` with memory is implicitly locked. A plain store is already atomic for aligned sizes up to 8 bytes, but it isn't a read-modify-write.
:::

## 21.3 Compare-and-swap loops

`cmpxchg` is the universal primitive: any atomic update `*p = f(*p)` can be written as a loop:

```asm norun
    mov rax, qword ptr [rdi]          # expected = current value
1:  mov rcx, rax
    <compute rcx = f(rax)>
    lock cmpxchg qword ptr [rdi], rcx # if *p still == rax: *p = rcx, done
    jne 1b                            # else rax = the new current value: retry
```

If another core changed `*p` between the load and the `cmpxchg`, the comparison fails, `rax` receives the current value, and the loop retries with fresh data. No lock is held, so a thread can't block others by being descheduled: this is **lock-free** programming.

The **ABA problem**: CAS only checks that the value is equal, not that it hasn't changed. If a pointer goes from A to B and back to A (a node freed and reallocated at the same address), a CAS expecting A succeeds wrongly. Fixes: a version counter next to the pointer updated with `cmpxchg16b`, or safe memory reclamation (hazard pointers, epochs).

:::exercise Compare-and-swap
Write `int cas(long *p, long expected, long desired)` in x86-64: if `*p == expected`, store `desired` and return 1; otherwise leave `*p` unchanged and return 0.
```asm starter
    .intel_syntax noprefix
    .text
    .globl cas
cas:
    mov rax, rsi
    lock cmpxchg qword ptr [rdi], rdx
    setne al
    movzx eax, al
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl cas
cas:
    mov rax, rsi                          # cmpxchg compares *p with rax
    lock cmpxchg qword ptr [rdi], rdx     # equal: *p = rdx, ZF = 1; else rax = *p, ZF = 0
    sete al                               # 1 on success
    movzx eax, al
    ret
```
```c tests
int cas(long *p, long expected, long desired);
int main(void) {
    long x = 7;
    CHECK_INT(cas(&x, 7, 9), 1);
    CHECK_INT(x, 9);
    CHECK_INT(cas(&x, 7, 100), 0);
    CHECK_INT(x, 9);
    return CM_DONE();
}
```
- **L5** The expected value goes in `rax`, the implicit comparand of `cmpxchg`.
- **L6** One atomic operation compares and conditionally stores; ZF reports the outcome.
- **L7** `sete` turns ZF = 1 (success) into 1. The starter's `setne` inverted the result: callers would retry after success and give up after failure.
:::

:::exercise An atomic maximum with a CAS loop
Write `long atomic_max(long *p, long v)` in x86-64: atomically set `*p = max(*p, v)` (signed) and return the value `*p` had before. Use a `lock cmpxchg` loop; if `*p` is already ≥ `v`, don't write at all.
```asm starter
    .intel_syntax noprefix
    .text
    .globl atomic_max
atomic_max:
    mov rax, qword ptr [rdi]
1:  cmp rax, rsi
    jle 2f
    lock cmpxchg qword ptr [rdi], rsi
    jne 1b
2:  ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl atomic_max
atomic_max:
    mov rax, qword ptr [rdi]              # current value
1:  cmp rax, rsi
    jge 2f                                # already >= v: nothing to do
    lock cmpxchg qword ptr [rdi], rsi     # if *p == rax: *p = v
    jne 1b                                # changed meanwhile: rax = new value, decide again
2:  ret                                   # rax = the value before our update (or the current one)
```
```c tests
long atomic_max(long *p, long v);
int main(void) {
    long x = 5;
    CHECK_INT(atomic_max(&x, 9), 5);
    CHECK_INT(x, 9);
    CHECK_INT(atomic_max(&x, 3), 9);
    CHECK_INT(x, 9);
    CHECK_INT(atomic_max(&x, -100), 9);
    return CM_DONE();
}
```
- **L5** Read the current value once; the loop keeps `rax` up to date.
- **L6–L7** If the current value is already at least `v`, return without writing (writing would cost a locked operation and invalidate other cores' copies of the line for nothing). The starter tested the opposite condition (`jle`), so it skipped exactly the updates it should make and wrote when the value was already larger.
- **L8–L9** Try to replace exactly the value we compared. If another thread changed it in between, `cmpxchg` loads the new value into `rax` and clears ZF, and the loop decides again with that value. Jumping to the exit on failure instead would silently lose the update under contention, a bug no single-threaded test can reveal.
- **L10** `rax` holds the value seen just before our update (or the current value when no update was needed).
:::

## 21.4 Memory ordering on x86: TSO

Atomicity is about one location; **ordering** is about how a core's accesses to *different* locations appear to other cores. x86 implements **Total Store Order** (TSO), a strong model:

- loads are not reordered with other loads; stores are not reordered with other stores;
- stores are not reordered with earlier loads;
- **a load may be reordered before an earlier store to a different address** (store → load reordering), because stores wait in the core's **store buffer** while later loads go ahead.

The classic consequence (Dekker's example): core 0 does `x = 1; r0 = y`, core 1 does `y = 1; r1 = x`. Both can read 0, because each store is still in its own store buffer when the other core's load executes. `mfence` (or any locked instruction, or `xchg`) between the store and the load drains the store buffer and forbids it.

What this means in practice:

- An ordinary **store releases** and an ordinary **load acquires** on x86: a lock can be released with a plain `mov dword ptr [lock], 0` (as in the project), and a flag published after data is seen after the data.
- Only **sequentially consistent stores** (C11 `memory_order_seq_cst`) need extra cost: compilers emit `xchg` (or `mov` + `mfence`).
- The *compiler* can still reorder memory accesses unless told not to: C11 atomics or `asm volatile("" ::: "memory")` constrain it.

| C11 operation | x86-64 | ARM64 | RISC-V |
|---|---|---|---|
| load, relaxed / acquire | `mov` | `ldr` / `ldar` | `ld` / `ld` + `fence r,rw` |
| store, relaxed / release | `mov` | `str` / `stlr` | `sd` / `fence rw,w` + `sd` |
| store, seq_cst | `xchg` | `stlr` | `fence rw,w` + `sd` (+ conventions) |
| fetch_add | `lock xadd` | `ldaddal` or `ldaxr`/`stlxr` loop | `amoadd.d.aqrl` |
| compare_exchange | `lock cmpxchg` | `casal` or exclusive loop | `lr.d`/`sc.d` loop |
| fence seq_cst | `mfence` | `dmb ish` | `fence rw,rw` |

:::quiz single
On x86, which reordering can a single thread's memory accesses show to another core?
- [ ] two stores becoming visible in the opposite order
- [ ] a load executing after a later load
- [x] a load completing before an earlier store (to a different address) becomes visible
- [ ] none: x86 is sequentially consistent
> Stores sit in the store buffer; later loads don't wait for them. That's the only reordering TSO allows, and `mfence` or a locked instruction prevents it.
:::

:::quiz multi
Which of these are full memory barriers on x86?
- [x] `mfence`
- [x] `lock add qword ptr [rsp], 0`
- [x] `xchg rax, qword ptr [rdi]`
- [ ] `mov qword ptr [rdi], rax`
- [ ] `lfence`
> Locked instructions and `xchg` with memory serialise memory accesses like `mfence` (and are often faster). `lfence` orders instruction execution (used with `rdtsc`), not stores against loads; a plain `mov` store is just a release.
:::

## 21.5 Locks

A **spinlock** with `xchg`:

```asm norun
lock_acquire:                       # rdi = &lock (an int, 0 = free)
1:  mov eax, 1
    xchg eax, dword ptr [rdi]       # atomically take it; old value in eax
    test eax, eax
    jz 3f                           # was free: acquired
2:  pause                           # spin-wait hint: saves power, helps the other hyperthread
    cmp dword ptr [rdi], 0          # read-only spinning: no bus locking while waiting
    jne 2b
    jmp 1b
3:  ret
lock_release:
    mov dword ptr [rdi], 0          # a plain store is a release on x86
    ret
```

The inner loop **only reads** the lock while it's taken ("test-and-test-and-set"): spinning with `xchg` would bounce the cache line between cores on every attempt. `pause` tells the core it's in a spin loop.

Refinements: a **ticket lock** (`lock xadd` hands out tickets; each waiter spins until the "now serving" counter reaches its ticket) gives first-come-first-served fairness. Real mutexes (`pthread_mutex_lock`) spin briefly, then ask the kernel to put the thread to sleep with the **futex** system call, so a long wait costs no CPU.

:::exercise Try to take a lock
Write `int try_lock(int *l)` in x86-64: if the lock (0 = free, 1 = taken) is free, take it and return 1; otherwise return 0, leaving it taken. Use `xchg`.
```asm starter
    .intel_syntax noprefix
    .text
    .globl try_lock
try_lock:
    mov eax, 1
    xchg eax, dword ptr [rdi]
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl try_lock
try_lock:
    mov eax, 1
    xchg eax, dword ptr [rdi]     # atomically: lock = 1, eax = old value
    xor eax, 1                    # old 0 (was free) -> 1 = acquired; old 1 -> 0
    ret
```
```c tests
int try_lock(int *l);
int main(void) {
    int l = 0;
    CHECK_INT(try_lock(&l), 1);
    CHECK_INT(l, 1);
    CHECK_INT(try_lock(&l), 0);
    CHECK_INT(l, 1);
    l = 0;
    CHECK_INT(try_lock(&l), 1);
    return CM_DONE();
}
```
- **L6** `xchg` with a memory operand is atomic without a `lock` prefix: it writes 1 and returns the previous state.
- **L7** The previous state is 0 when we acquired the lock, so the result is its inverse. The starter returned the old value directly: 0 on success and 1 on failure, the opposite of the contract (a caller would think it failed and never release the lock it actually holds).
:::

:::quiz single
Why does the spin-wait loop read the lock with `cmp` instead of retrying `xchg` immediately?
- [ ] `xchg` can't be used in loops
- [x] reading keeps a shared copy of the line in the cache without invalidating other cores' copies; repeated `xchg` would demand the line exclusively on every iteration and slow down the lock holder
- [ ] `cmp` is atomic and `xchg` isn't
- [ ] to make the lock fair
> Test-and-test-and-set spins on a cached read and only attempts the expensive atomic when the lock looks free. It reduces coherence traffic but doesn't make the lock fair (a ticket lock does).
:::

:::quiz single
What does the `pause` instruction do in a spin loop?
- [ ] it releases the lock
- [ ] it puts the thread to sleep until the lock is free
- [x] it tells the core this is a spin-wait: it delays briefly, saves power, avoids a costly pipeline flush when the loop exits, and gives resources to the sibling hyperthread
- [ ] it's a memory barrier
> `pause` is a hint, not a synchronisation instruction. Its delay varies a lot between micro-architectures (about 10 to 140 cycles), which is why spin loops shouldn't count iterations to measure time.
:::

## 21.6 Cache coherence, contention and false sharing

Cores keep caches coherent with a protocol like **MESI**: a line can be Modified or Exclusive in one core's cache, or Shared by several. To write, a core needs the line exclusively, so other copies are invalidated. Consequences:

- **Contention**: when several cores write the same line, it travels between their caches on every write (~50–100 ns across sockets, ~20–40 ns within a chip). The project's contended `lock inc` takes ~30 ns per increment.
- **False sharing**: two *different* variables in the same 64-byte line behave as if shared. The project's per-thread counters packed into one line are as slow as a single shared counter; padding each to its own line makes them ~5× faster.
- **Read-mostly data** is cheap: many cores can hold Shared copies.

Align per-thread data to 64 bytes (`alignas(64)` in C, `.balign 64` in assembly), and keep frequently written fields away from read-mostly ones.

:::quiz single
Two threads each update their own counter in `long c[2]` (adjacent, same cache line) with `lock inc`. What is the effect compared with putting each counter in its own 64-byte line?
- [ ] the results become wrong
- [x] the results are correct but much slower, because the line bounces between the cores (false sharing)
- [ ] no difference: the counters are different variables
- [ ] the second thread deadlocks
> Coherence works on whole lines, so writes to different words of one line still invalidate the other core's copy. The project measured ~31 ns versus ~7 ns per increment.
:::

## 21.7 ARM64 and RISC-V

**ARM64** has a weak memory model: loads and stores to different addresses may be reordered in almost any way unless ordered by barriers or acquire/release instructions.

- **Exclusive pairs**: `ldxr x1, [x0]` loads and marks the address; `stxr w2, x3, [x0]` stores only if nobody wrote it in between, setting `w2` = 0 on success, 1 on failure (retry). `ldaxr`/`stlxr` add acquire/release ordering.
- **`ldar`/`stlr`**: acquire load / release store.
- **LSE atomics** (ARMv8.1, all recent cores): single instructions `ldadd`, `ldclr`, `ldset`, `swp`, `cas`, with `a`/`l`/`al` suffixes for ordering; much faster under contention than exclusive loops.
- **`dmb ish`**: a full barrier.

**RISC-V** (A extension): `lr.d`/`sc.d` (load-reserved / store-conditional, like ARM's exclusives; `sc` writes 0 on success), AMOs (`amoadd.d`, `amoswap.d`, `amoor.d`, `amomax.d` …, returning the old value), all with optional `.aq`/`.rl` ordering bits, and `fence` for explicit ordering. RISC-V's default model (RVWMO) is weak like ARM's; the optional Ztso extension provides x86-like TSO. The course's simulator implements the A extension on its single hart.

:::exercise ARM64: fetch and add with exclusives
Write `long fetch_add_arm(long *p, long v)` in ARM64 with an exclusive load/store loop (`ldaxr` / `stlxr`), returning the old value.
```arm64 starter
    .text
    .globl fetch_add_arm
fetch_add_arm:
1:  ldaxr x2, [x0]
    add x3, x2, x1
    stlxr w4, x3, [x0]
    cbnz w4, 1b
    mov x0, x3
    ret
```
```arm64 solution
    .text
    .globl fetch_add_arm
fetch_add_arm:
1:  ldaxr x2, [x0]             // old = *p, and mark the address (acquire)
    add x3, x2, x1             // new = old + v
    stlxr w4, x3, [x0]         // store if still marked (release); w4 = 0 on success
    cbnz w4, 1b                // someone else wrote *p: retry
    mov x0, x2                 // return the old value
    ret
```
```c tests
long fetch_add_arm(long *p, long v);
int main(void) {
    long x = 100;
    CHECK_INT(fetch_add_arm(&x, 1), 100);
    CHECK_INT(x, 101);
    CHECK_INT(fetch_add_arm(&x, -201), 101);
    CHECK_INT(x, -100);
    return CM_DONE();
}
```
- **L4** `ldaxr` loads `*p` and sets the exclusive monitor for that address; the `a` makes it an acquire.
- **L6–L7** `stlxr` succeeds only if no other core wrote the location since the `ldaxr`; on failure (`w4` = 1) the whole read-modify-write is retried with a fresh value.
- **L8** Return the old value. The starter returned the new one (`x3`).
- With LSE the loop is one instruction: `ldaddal x1, x0, [x0]` (old value into `x0`). Compilers use it when targeting ARMv8.1 or later (`-march=armv8.1-a`, or with run-time detection through `-moutline-atomics`).
:::

:::exercise RISC-V: increment with lr/sc
Write `fetch_inc(p)` in RISC-V: atomically increment the 64-bit value at `p` with an `lr.d`/`sc.d` loop and return the value it had before.
```riscv starter
    .globl fetch_inc
    .text
fetch_inc:
1:  lr.d t0, (a0)
    addi t1, t0, 1
    sc.d t2, t1, (a0)
    bnez t2, 1b
    mv a0, t1
    ret
```
```riscv solution
    .globl fetch_inc
    .text
fetch_inc:
1:  lr.d t0, (a0)              # old value, and reserve the address
    addi t1, t0, 1             # new value
    sc.d t2, t1, (a0)          # store if the reservation holds; t2 = 0 on success
    bnez t2, 1b                # reservation lost: retry
    mv a0, t0                  # return the old value
    ret
```
```riscv tests
    .globl tests
    .data
    .balign 8
cnt: .dword 41
    .text
tests:
    addi sp, sp, -16
    sd ra, 8(sp)
    la a0, cnt
    call fetch_inc
    CHECK_EQ a0, 41, "returns the old value"
    la t0, cnt
    ld t1, 0(t0)
    CHECK_EQ t1, 42, "the counter was incremented"
    ld ra, 8(sp)
    addi sp, sp, 16
    ret
```
- **L4** `lr.d` loads and reserves the doubleword.
- **L6–L7** `sc.d` writes `t1` only if the reservation is still valid and reports 0 on success; otherwise the loop retries.
- **L8** The old value is in `t0`; the starter returned the new one.
- A single AMO does the same: `li t1, 1` / `amoadd.d a0, t1, (a0)` (the old value lands in `a0`). LR/SC loops are for updates with no matching AMO, like the maximum with a condition or a CAS.
:::

:::quiz single
Why must the address of a `lock cmpxchg16b` (or RISC-V `lr.d`) be aligned?
- [ ] for speed only
- [x] atomic operations are only guaranteed on naturally aligned locations (and `cmpxchg16b` faults if misaligned)
- [ ] because the assembler requires it
- [ ] they don't need to be
> Atomicity is implemented on cache lines; an access split across two lines can't be atomic cheaply. x86 does support split locked accesses for ordinary sizes, at a huge cost (a "bus lock", which recent kernels can detect and penalise); `cmpxchg16b` requires 16-byte alignment, and RISC-V and ARM atomics require natural alignment.
:::

:::quiz multi
Which statements about the ABA problem are true?
- [x] a CAS can succeed although the value changed and changed back in between
- [x] a version counter updated together with the value (double-width CAS) detects it
- [ ] it can't happen with `lock cmpxchg` because the instruction is atomic
- [ ] it only affects ARM64
> The CAS itself is atomic, but it checks only the current value, not the history. Tagging the value with a counter, or delaying reuse of freed memory, avoids it.
:::

## 21.8 A queue without locks

One thread produces data and one consumes it: audio, network packets, log messages. For exactly one producer and one consumer you need no lock and not even an atomic read-modify-write. A **ring buffer** and two counters are enough:

```text
        tail (consumer reads here)       head (producer writes here)
          ▼                                ▼
 [ . | . | D | E | F | G | H | . ]        count = head − tail
```

- The producer alone writes `head`, and the consumer alone writes `tail`. Nobody else changes your counter, so there is nothing to race for.
- The counters only ever grow. The slot is `counter mod size`, a simple AND when the size is a power of two.
- **Empty** means `head == tail`. **Full** means `head − tail == size`.

The order of the stores is the whole secret. The producer writes the *data* first and `head` second, so that a consumer who sees the new `head` is certain to find the data. On x86, ordinary stores already become visible in order. On ARM64 and RISC-V you must ask for it: `stlr` for the counter's store and `ldar` for its load (or `fence` on RISC-V). In C11 these are `memory_order_release` and `memory_order_acquire`.

:::exercise Push and pop
The queue is `struct ring { unsigned long head; char pad1[56]; unsigned long tail; char pad2[56]; long slot[8]; }`: `head` at offset 0, `tail` at 64 and the slots at 128. Write `int push(struct ring *r, long v)` and `int pop(struct ring *r, long *out)` in x86-64. They return 1, or 0 if the queue is full or empty.
:::hint
The counters are not reduced: use `and reg, 7` only to find the slot. The queue is full if head − tail is 8.
:::
```asm starter
    .intel_syntax noprefix
    .text
    .globl push, pop
push:
    mov rax, qword ptr [rdi]
    mov rcx, rax
    and ecx, 7
    mov qword ptr [rdi + 128 + rcx*8], rsi
    inc rax
    mov qword ptr [rdi], rax
    mov eax, 1
    ret
pop:
    mov rax, qword ptr [rdi + 64]
    cmp rax, qword ptr [rdi]
    je 9f
    mov rcx, rax
    and ecx, 7
    mov rdx, qword ptr [rdi + 128 + rcx*8]
    mov qword ptr [rsi], rdx
    inc rax
    mov qword ptr [rdi + 64], rax
    mov eax, 1
    ret
9:  xor eax, eax
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl push, pop
push:
    mov rax, qword ptr [rdi]                  # head: only we write it
    mov rcx, rax
    sub rcx, qword ptr [rdi + 64]             # head - tail = elements inside
    cmp rcx, 8
    je 9f                                     # full
    mov rcx, rax
    and ecx, 7                                # the slot
    mov qword ptr [rdi + 128 + rcx*8], rsi    # first the data ...
    inc rax
    mov qword ptr [rdi], rax                  # ... then announce it
    mov eax, 1
    ret
pop:
    mov rax, qword ptr [rdi + 64]             # tail: only we write it
    cmp rax, qword ptr [rdi]
    je 9f                                     # empty
    mov rcx, rax
    and ecx, 7
    mov rdx, qword ptr [rdi + 128 + rcx*8]    # first take the data ...
    mov qword ptr [rsi], rdx
    inc rax
    mov qword ptr [rdi + 64], rax             # ... then free the slot
    mov eax, 1
    ret
9:  xor eax, eax
    ret
```
```c tests
// gcc-flags: -pthread
#include <pthread.h>
#include <sched.h>
struct ring { unsigned long head; char pad1[56]; unsigned long tail; char pad2[56]; long slot[8]; };
int push(struct ring *r, long v);
int pop(struct ring *r, long *out);
static struct ring q, z;
static void *producer(void *arg) {
    (void)arg;
    for (long i = 1; i <= 5000; i++)
        while (!push(&z, i)) sched_yield();        /* full: let the other thread run */
    return 0;
}
int main(void) {
    long v = -1;
    CHECK_INT(pop(&q, &v), 0);
    int ok = 1;
    for (long i = 0; i < 8; i++) ok &= push(&q, 10 + i);
    CHECK_INT(ok, 1);
    CHECK_INT(push(&q, 99), 0);
    CHECK_INT(pop(&q, &v), 1);
    CHECK_INT(v, 10);
    CHECK_INT(push(&q, 18), 1);
    for (long i = 1; i <= 8; i++) ok &= pop(&q, &v) && v == 10 + i;
    CHECK_INT(ok, 1);
    CHECK_INT(pop(&q, &v), 0);
    pthread_t t;
    pthread_create(&t, 0, producer, 0);
    long sum = 0, tries = 0;
    for (long i = 1; i <= 5000 && tries < 20000000; tries++)
        if (pop(&z, &v)) { sum += v; i++; } else sched_yield();
    pthread_join(t, 0);
    CHECK_INT(sum, 12502500);
    return CM_DONE();
}
```
- **L5–L9** The difference of two ever-growing counters is the number of elements, even after they wrap around at 2⁶⁴. The starter never tested for "full", so it overwrote data that nobody had read.
- **L12, L14** Data before counter. Swap these two lines, and the consumer can read an empty slot.
- **L23–L26** The mirror image: copy the value out before you free the slot.
- `head` and `tail` lie on different cache lines (64 bytes apart), so the two threads don't slow each other down by false sharing.
:::

## 21.9 Readers that never wait: the sequence lock

Some data is read a million times for each time it is written: the current time, a configuration, a mouse position. A normal lock makes all the readers queue up. A **sequence lock** lets them read freely and *notice* if they were disturbed.

There is one extra counter:

- **Writer:** add 1 (the counter is now odd, meaning "work in progress"), change the data, add 1 again (even).
- **Reader:** read the counter, read the data, read the counter again. If the counter was odd, or has changed, throw the data away and try again.

Readers write nothing at all, so a hundred cores can read without disturbing each other. The Linux kernel uses exactly this to publish the time to programs through the vDSO (Module 13), which is why `clock_gettime` takes only some 20 nanoseconds.

:::quiz multi
A reader sees the counter as 6, reads the data, then sees the counter as 8. What does that mean?
- [x] A writer changed the data in the meantime
- [x] The reader must throw away what it read and start again
- [ ] The data is fine, because 8 is even
- [ ] Two writers are active at the same time
> Even means that nobody is writing *now*. But the counter moved from 6 to 8, so a complete write happened in between, and the reader may hold a mixture of old and new data.
:::

## This module on one page

- `inc [mem]` is three steps: load, add, store. Another core can slip in between.
- `lock` makes it one step. `xchg` with memory is always locked.
- **CAS loop**: read the old value, work out the new one, `lock cmpxchg`, repeat if someone was faster.
- x86 keeps stores in order and loads in order. Only "store, then a load from elsewhere" can swap. `mfence` or a locked instruction prevents that.
- ARM64 and RISC-V reorder much more: use `ldar`/`stlr`, or `fence`.
- Keep variables of different threads on different cache lines.

**Common mistakes**

| Mistake | Remedy |
|---|---|
| "It's one instruction, so it's atomic" | only with `lock` (or `xchg`) |
| Testing on x86 only | the same C code can fail on ARM64: use C11 atomics |
| Spinning without `pause` | `pause` saves power and leaves the loop faster |
| Forgetting that `cmpxchg` changes `rax` on failure | it loads the current value: use that for the next try |

## Challenge questions

1. **Why does `inc_plain` lose about half of the updates?** In the project, two threads each run 10⁷ unsynchronised `load; inc; store` sequences on the same counter and the total is about 10–11 million. Explain why the loss is so large and why it isn't always exactly half.

:::answer Answer
Both threads run the tight loop simultaneously on two cores. Each iteration loads the counter, adds 1 and stores it, and the counter's cache line ping-pongs between the cores. Whenever both cores load the same value before either store arrives, one increment is lost, and with stores sitting in store buffers and the line in flight most of the time, the two threads constantly overwrite each other's progress: often a whole run of one thread's increments is overwritten by the other thread's older value. The exact loss depends on timing (when each thread starts, how long each holds the line, interrupts), so it varies from run to run: 11.3 million and 10.0 million in the two runs shown. The only reliable property is that the result is wrong.
:::

2. **The spinlock is slower than the atomic.** In the project the spinlock costs ~115 ns per increment and `lock inc` ~31 ns. Why, and when is a lock still the right tool?

:::answer Answer
Each spinlock-protected increment needs an `xchg` (a locked operation that pulls the lock's line exclusively), the increment of the counter (whose line must also move between cores), and a store to release the lock (another transfer of the lock's line to the core that wants it next). That's several cache-line transfers per increment plus waiting time when the other thread holds the lock, against one transfer for `lock inc`. A lock is still right when the critical section updates **several** locations that must change together (a linked-list insertion with a size field, a balance transfer between two accounts): no single atomic instruction covers them, and lock-free designs for them are complex. Keep critical sections short, and prefer per-thread data combined at the end (as the padded counters show) over sharing.
:::

3. **Publishing data.** One thread writes a 64-byte structure and then sets `ready = 1`; another waits for `ready == 1` and reads the structure. Is this correct with plain `mov` instructions on x86? On ARM64? What do you need in C?

:::answer Answer
On **x86** the hardware keeps stores in order and loads in order, so if the reader sees `ready == 1` it also sees the structure: plain stores and loads are release and acquire. On **ARM64** the stores to the structure and to `ready` may become visible in any order, and the reader's loads may also be reordered: it needs `stlr` (store-release) for `ready` and `ldar` (load-acquire) for reading it, or `dmb` barriers. In **C**, plain variables are a data race (undefined behaviour) on every architecture, and the compiler may reorder or cache them: declare `ready` as `_Atomic int` and use `atomic_store_explicit(&ready, 1, memory_order_release)` and `atomic_load_explicit(&ready, memory_order_acquire)`. The compiler then emits plain `mov`s on x86 and `stlr`/`ldar` on ARM64.
:::

## Plan your project: counters under contention

Measure, with two threads on two cores, how different ways of incrementing a shared counter behave: correctness and cost.

**Design**

- Kernels in assembly, each running `n` increments: `inc_plain` (load, add, store: racy), `inc_lock` (`lock inc`), and `inc_spin` (a test-and-test-and-set spinlock with `xchg` and `pause` around a plain increment).
- A C driver with pthreads runs each kernel in 2 threads × 10⁷ increments and reports the total (it should be 2 × 10⁷) and the time.
- Two more runs use **per-thread counters**: once adjacent in one cache line, once padded to 64 bytes each, both with `lock inc`, to show false sharing.

**Milestones**: (1) the racy kernel and the driver; (2) the atomic kernel; (3) the spinlock; (4) per-thread counters, packed and padded; (5) explain each number.

**Extensions**: a ticket lock with `lock xadd`; `pthread_mutex` for comparison; 4 or more threads; per-thread counters without `lock` at all (only one thread writes each) and summed at the end.

:::answer Full solution with line-by-line explanation
```asm norun
    .intel_syntax noprefix
    .section .note.GNU-stack,"",@progbits
    .text

# void inc_plain(long *p, long n): n non-atomic increments (racy)
    .globl inc_plain
inc_plain:
1:  mov rax, qword ptr [rdi]
    inc rax
    mov qword ptr [rdi], rax
    dec rsi
    jnz 1b
    ret

# void inc_lock(long *p, long n): n atomic increments
    .globl inc_lock
inc_lock:
1:  lock inc qword ptr [rdi]
    dec rsi
    jnz 1b
    ret

# void inc_spin(long *p, long n, int *lock): n increments under a spinlock
    .globl inc_spin
inc_spin:
1:  mov eax, 1
2:  xchg eax, dword ptr [rdx]        # try to take the lock (xchg with memory is atomic)
    test eax, eax
    jz 4f                            # it was 0: we own the lock
3:  pause                            # spin politely until it looks free
    cmp dword ptr [rdx], 0
    jne 3b
    jmp 1b
4:  inc qword ptr [rdi]              # critical section
    mov dword ptr [rdx], 0           # release: a plain store suffices on x86
    dec rsi
    jnz 1b
    ret
```

- **L2** Non-executable stack note.
- **L5–L13** `inc_plain`: an explicit load, increment and store per iteration. Written this way (instead of `inc qword ptr [rdi]`) to make the three steps visible; the single-instruction form races in exactly the same way without `lock`.
- **L15–L21** `inc_lock`: one `lock inc` per iteration: atomic.
- **L23–L38** `inc_spin`: take the lock with `xchg` (L26–L29); if it was taken, spin reading it with `pause` until it looks free (L30–L33), then try again. The critical section (L34) is a plain increment, and the release (L35) a plain store, which is enough on x86 because stores are not reordered with earlier loads or stores.

The driver:

```c norun
#include <stdio.h>
#include <pthread.h>
#include <time.h>

void inc_plain(long *p, long n), inc_lock(long *p, long n), inc_spin(long *p, long n, int *lock);

#define T 2
#define N 10000000L

static long shared;
static int lock;
static struct { long v; char pad[56]; } padded[T];   /* one counter per cache line */
static long packed[T];                                 /* counters in the same line */

static int mode;
static void *worker(void *arg) {
    long id = (long)arg;
    switch (mode) {
    case 0: inc_plain(&shared, N); break;
    case 1: inc_lock(&shared, N); break;
    case 2: inc_spin(&shared, N, &lock); break;
    case 3: inc_lock(&packed[id], N); break;
    case 4: inc_lock(&padded[id].v, N); break;
    }
    return 0;
}

static double now(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec + 1e-9 * t.tv_nsec; }

int main(void) {
    const char *names[] = {"plain inc (racy)", "lock inc, shared", "spinlock (xchg)",
                           "lock inc, same cache line", "lock inc, padded"};
    for (mode = 0; mode < 5; mode++) {
        shared = 0;
        pthread_t th[T];
        double t0 = now();
        for (long i = 0; i < T; i++) pthread_create(&th[i], 0, worker, (void *)i);
        for (int i = 0; i < T; i++) pthread_join(th[i], 0);
        double t1 = now();
        long total = mode < 3 ? shared : mode == 3 ? packed[0] + packed[1] : padded[0].v + padded[1].v;
        printf("%-28s total %9ld of %ld  %6.1f ns per increment\n", names[mode], total, T * N, 1e9 * (t1 - t0) / N);
    }
    return 0;
}
```

Built with `gcc -O2 -pthread -o atom main.c atom.s`, on the 2-core test machine, two runs:

```text
plain inc (racy)             total  11260650 of 20000000     0.5 ns per increment
lock inc, shared             total  20000000 of 20000000    31.7 ns per increment
spinlock (xchg)              total  20000000 of 20000000   121.5 ns per increment
lock inc, same cache line    total  20000000 of 20000000    31.2 ns per increment
lock inc, padded             total  20000000 of 20000000     6.4 ns per increment
plain inc (racy)             total  10027940 of 20000000     0.5 ns per increment
lock inc, shared             total  20000000 of 20000000    30.4 ns per increment
spinlock (xchg)              total  20000000 of 20000000   111.9 ns per increment
lock inc, same cache line    total  20000000 of 20000000    33.3 ns per increment
lock inc, padded             total  20000000 of 20000000     7.8 ns per increment
```

(The time column is wall-clock time divided by the 10⁷ increments each thread performs.)

- The **racy** version is fast and wrong: about half the increments are lost.
- **`lock inc` on a shared counter** is correct but ~60× slower: every increment needs the cache line exclusively, and the line moves between the cores constantly.
- The **spinlock** is correct and ~4× slower still: lock acquisition, the counter update and the release each move cache lines.
- **Per-thread counters in one cache line** are as slow as the shared counter: false sharing.
- **Padded per-thread counters** are ~5× faster: each core keeps its own line. The remaining cost is the `lock` itself (~20 cycles), which a design with one writer per counter could drop entirely.
:::

## Five books, one chapter

:::merge
all: Shared data needs one indivisible step or a lock, and an agreement about order. Give each thread its own data whenever you can.
csapp | explains races with progress graphs, then semaphores, producers and consumers (section 21.8 here).
cod | shows synchronisation on RISC-V with reserved loads and conditional stores, and how caches keep a common view.
differ: CS:APP lives on x86-64, where most stores stay in order, so it rarely needs to mention fences. Patterson and Hennessy use RISC-V, where you need them. Code that was tested only on x86-64 often breaks on ARM64 for exactly this reason.
:::

**Further reading on this topic**

:::books
bos | Chapters 3, 4 and 7 | Memory ordering, a spin lock, and what the processor really does
ostep | Chapters 26 to 31 | Locks and condition variables, starting from the problem
caqa | Chapter 5 | Cache coherence and memory consistency in hardware
:::
