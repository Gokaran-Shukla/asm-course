---
title: "Caches in Depth, Reliable Memory and Virtual Machines"
part: Part VII · The Complete Picture
focus: ★★ Deeper
time: 8 h
tag: How a cache decides what to keep, how memory repairs its own errors, and how one computer pretends to be many.
first: 1,2,3
summary: The memory system behind a load instruction. Tags, sets and offsets; direct-mapped, set-associative and fully associative caches; replacement; write-through and write-back; cache-friendly loops and blocking, counted miss by miss; parity, Hamming codes and SEC-DED memory; RAID and rebuilding a lost disk with XOR; virtual machines, trap and emulate, and nested page tables. Project - a cache simulator that explains why the order of three loops changes the speed.
---

Module 3 introduced the cache as "a small, fast copy". That is enough to write decent code. To predict which loop is slow, and by how much, you need to know how the cache *finds* things and what it throws away.

:::start
plain: Think of a cloakroom with 64 rows of 8 hooks. The last two digits of your ticket tell you the row, so the attendant never searches the whole room. But if nine guests have tickets for the same row, someone's coat goes back to the car park, even if the rest of the room is empty. A cache works like this.
can: split an address into tag, set and offset
can: count the misses of a loop with pencil and paper
can: explain how a computer corrects a flipped bit
words: cache, cache line, latency, virtual memory, page table, TLB, false sharing, kernel
:::

## 35.1 Where can a line live?

A cache is divided into **sets**, and each set has a few places, called **ways**. A line may go only into one particular set, but there it may use any way. An address splits into three parts:

| Part | Purpose | 32 KiB, 8 ways, 64-byte lines |
|---|---|---|
| **offset** | which byte in the line | bits 0–5 (64 bytes) |
| **set index** | which set | bits 6–11 (64 sets) |
| **tag** | which line is it really? | bits 12 and up |

Number of sets = size / (ways × line size) = 32768 / (8 × 64) = 64.

To look something up, the hardware goes to the set, compares all 8 tags *at the same time*, and picks the way that matches. One way per set is a **direct-mapped** cache: simple and fast, with frequent collisions. A single set with all the lines is **fully associative**: no collisions, but too many comparisons for anything large. Eight or twelve ways are the usual compromise.

:::exercise Do two addresses collide?
Write `int same_set(unsigned long a, unsigned long b)` in x86-64: return 1 if the two addresses belong to *different* lines that compete for the *same* set of a 32 KiB, 8-way cache with 64-byte lines. Otherwise return 0.
:::hint
XOR shows where two numbers differ. Same set: bits 6–11 of the XOR are all 0. Different line: some bit from 6 upwards is 1.
:::
```asm starter
    .intel_syntax noprefix
    .text
    .globl same_set
same_set:
    xor rdi, rsi
    xor eax, eax
    test edi, 0xfc0
    sete al
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl same_set
same_set:
    xor rdi, rsi            # a 1 wherever the addresses differ
    xor eax, eax
    test edi, 0xfc0         # bits 6 to 11: the set
    jnz 1f                  # different sets
    shr rdi, 6              # the line number: do they differ at all?
    setne al
1:  ret
```
```c tests
int same_set(unsigned long a, unsigned long b);
int main(void) {
    CHECK_INT(same_set(0x1000, 0x2000), 1);
    CHECK_INT(same_set(0x1000, 0x1040), 0);
    CHECK_INT(same_set(0x1000, 0x1008), 0);
    CHECK_INT(same_set(0x12340, 0x99940 + 0x400), 0);
    CHECK_INT(same_set(0x7f0000000040UL, 0x55000000007fUL), 1);
    return CM_DONE();
}
```
- **L5** One XOR compares all the fields at once.
- **L7** `0xfc0` is six ones, starting at bit 6. `test` with a 32-bit register is enough, because the mask is small.
- **L9–L10** `shr` sets ZF if nothing is left, so `setne` says "different lines". The starter called two bytes of the *same* line a collision.
- The conclusion for programmers: addresses that differ by a multiple of 4096 fight for one set. That is why matrices with rows of exactly 4096 bytes are slow by columns, and why adding a little padding helps.
:::

## 35.2 What to throw out, and when to write

**Replacement.** When a set is full, one line must go. The ideal victim is the one that won't be needed for the longest time, but nobody can see the future. *Least recently used* (LRU) is a good guess, and hardware uses cheap approximations of it.

LRU has a famous bad day: walk in a circle through *nine* lines of a set with *eight* ways. Each new line throws out exactly the one you'll need next, and every access misses. With eight lines, every access would hit. Speed falls off a cliff at the moment the data no longer fits.

**Writing.** What happens on a store?

| Question | Option A | Option B |
|---|---|---|
| The line is in the cache | **write-through**: also write to the next level at once | **write-back**: mark it *dirty*, and write it when it is thrown out |
| It isn't | **write-allocate**: load it first, then change it | write around the cache |

Nearly all processors use write-back with write-allocate. This has a consequence that few people know: *storing* to a new line first **reads** it from memory. Filling a large array costs twice the bandwidth that you'd expect. Non-temporal stores (Module 38) exist to avoid that.

:::exercise A cache with two ways
Complete `long misses(const unsigned long *addr, long n)` in C: simulate a small cache with 4 sets, 2 ways, 64-byte lines and true LRU replacement, starting empty. Return the number of misses. In each set, way 0 is the most recently used line, and way 1 the older one. The starter replaces, but it forgets to update the order on a hit.
```c starter
long misses(const unsigned long *addr, long n) {
    unsigned long set[4][2];
    long miss = 0;
    memset(set, 0xff, sizeof set);
    for (long i = 0; i < n; i++) {
        unsigned long line = addr[i] / 64, *s = set[line % 4];
        if (s[0] == line || s[1] == line) continue;
        s[1] = s[0];
        s[0] = line;
        miss++;
    }
    return miss;
}
```
```c solution
long misses(const unsigned long *addr, long n) {
    unsigned long set[4][2];
    long miss = 0;
    memset(set, 0xff, sizeof set);                        // no address has this line number
    for (long i = 0; i < n; i++) {
        unsigned long line = addr[i] / 64, *s = set[line % 4];
        if (s[0] == line) continue;                       // hit, and already the newest
        if (s[1] != line) miss++;                         // in neither way: a miss
        s[1] = s[0];                                      // hit in way 1 or miss: both end the same way,
        s[0] = line;                                      // with this line as the newest
    }
    return miss;
}
```
```c tests
int main(void) {
    unsigned long a[] = {0, 8, 63, 64, 0};
    CHECK_INT(misses(a, 5), 2);
    unsigned long b[] = {0, 256, 0, 512, 0};              /* 0 is used again and again: it must stay */
    CHECK_INT(misses(b, 5), 3);
    unsigned long c[] = {0, 256, 512, 0, 256, 512};       /* three lines, two ways: always wrong */
    CHECK_INT(misses(c, 6), 6);
    unsigned long d[] = {0, 256, 0, 256, 0, 256};
    CHECK_INT(misses(d, 6), 2);
    return CM_DONE();
}
```
- **L6** Line number, then set: the two divisions are the shifts from section 35.1.
- **L7–L8** Three cases: newest, older, absent.
- **L9–L10** The neat part: a hit in way 1 and a miss change the set in the same way. The starter left the order alone on a hit, which is not LRU but "first in, first out", and it threw out line 0 although it had just been used.
- The third test is the cliff: three lines in rotation, two ways, no hit at all.
:::

## 35.3 Counting misses, and blocking

Take the product of two n × n matrices of doubles, too large for the cache, with 8 doubles in each line. In the textbook order the inner loop runs along a row of A and down a column of B:

| Order of the loops | Misses in one round of the inner loop | Why |
|---|---|---|
| i, j, k | 1/8 + 1 | A along a row, B down a column: a new line every time |
| i, k, j | 1/8 + 1/8 | B and C both along rows |
| j, k, i | 1 + 1 | two columns: the worst choice |

The same arithmetic, the same result, and up to nine times as many misses.

**Blocking** goes further. Even in the best order, a row of B is read again for each i, and by then it has left the cache. So cut the matrices into tiles small enough that three of them fit into the cache together, and finish the work on them before moving on. For tiles of size b the misses fall to roughly n³ / b, instead of n³ / 8. The rule of thumb is 3 · b² · 8 bytes ≤ the cache size.

:::quiz single
Three tiles of b × b doubles should fit in a 32 KiB cache. Which is the largest sensible b?
- [ ] 16
- [x] 32
- [ ] 64
- [ ] 128
> 3 · 32² · 8 = 24 KiB fits. 3 · 64² · 8 = 96 KiB doesn't. In practice one stays a little below the limit, since other data and collisions need room too.
:::

## 35.4 Memory that repairs itself

Bits flip. Cosmic rays, heat and ageing change about one bit now and then in a large memory, and servers run for years with terabytes of it. How do you *notice*, and how do you *repair*?

**Parity**: one extra bit that makes the number of ones even. A single flipped bit makes it odd, so you notice. But you don't know which bit it was.

**Hamming code**: use several parity bits, each guarding a different group. The groups are chosen so cleverly that the set of failed checks spells out the *position* of the error in binary.

There is a wonderfully short way to see it. Number the positions from 1. Store the data in such a way that **the XOR of the positions of all the ones is 0**. (The positions 1, 2, 4, 8 … are free, and they are used to make it so.) If one bit at position p flips, then p enters the XOR, or leaves it. Either way the result is now exactly **p**.

One more parity bit over everything distinguishes one error from two. Such memory **corrects one error and detects two** (SEC-DED). It needs 8 extra bits for 64, which is why server memory modules have nine chips instead of eight.

:::exercise Find and repair the flipped bit
Write `unsigned hamming_fix(unsigned w)` in x86-64. In a correct word, the XOR of the positions (1 to 31) of all ones is 0. At most one bit has flipped. Return the repaired word. Bit 0 isn't used.
:::hint
Visit every set bit with `bsf` and clear it with `x & (x − 1)`, collecting the XOR of the positions. If the result is not 0, flip that bit with `btc`.
:::
```asm starter
    .intel_syntax noprefix
    .text
    .globl hamming_fix
hamming_fix:
    mov eax, edi
    xor edx, edx
1:  test edi, edi
    jz 2f
    bsf ecx, edi
    add edx, ecx
    lea ecx, [rdi - 1]
    and edi, ecx
    jmp 1b
2:  test edx, edx
    jz 3f
    btc eax, edx
3:  ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl hamming_fix
hamming_fix:
    mov eax, edi
    xor edx, edx                # the XOR of the positions ("syndrome")
1:  test edi, edi
    jz 2f
    bsf ecx, edi                # the position of the lowest 1
    xor edx, ecx
    lea ecx, [rdi - 1]
    and edi, ecx                # remove it
    jmp 1b
2:  test edx, edx
    jz 3f                       # 0: nothing is wrong
    btc eax, edx                # flip the bit that the syndrome names
3:  ret
```
```c tests
unsigned hamming_fix(unsigned w);
static unsigned encode(unsigned data) {                   /* 26 data bits in the positions that aren't powers of two */
    unsigned w = 0, x = 0;
    for (int p = 3, k = 0; p < 32; p++) if (p & (p - 1)) { if (data >> k++ & 1) { w |= 1u << p; x ^= p; } }
    for (int b = 0; b < 5; b++) if (x >> b & 1) w |= 1u << (1 << b);
    return w;
}
int main(void) {
    unsigned good = encode(0x2ABCDE);
    CHECK_HEX(hamming_fix(good), good);
    CHECK_HEX(hamming_fix(good ^ 1u << 13), good);
    CHECK_HEX(hamming_fix(good ^ 1u << 31), good);
    int bad = 0;
    for (unsigned d = 0; d < 1000; d++)
        for (int p = 1; p < 32; p++) bad += hamming_fix(encode(d * 65537) ^ 1u << p) != encode(d * 65537);
    CHECK_INT(bad, 0);
    return CM_DONE();
}
```
- **L6** In a correct word this ends at 0.
- **L9–L12** The "visit every set bit" loop from section 8.7.
- **L10** XOR, not addition: a position that appears twice must cancel. The starter's sum is almost never 0, so it "repaired" good words.
- **L16** `btc` flips one bit. If the check bits themselves are hit, the same code repairs them, because they have positions as well.
:::

## 35.5 Disks: rebuilding what was lost

Disks fail as a whole. **RAID 5** protects a group of disks with a single extra one. Each block of the extra disk is the XOR of the corresponding blocks of the others: P = A ⊕ B ⊕ C. If disk B dies, then B = A ⊕ C ⊕ P, because everything else cancels. Any one disk can be lost.

A small write needs four disk operations (read the old data and the old parity, write the new data and the new parity), but not all the disks: P_new = P_old ⊕ B_old ⊕ B_new.

RAID isn't a backup. It protects against a broken disk, and not against a deleted file.

:::exercise ARM64: rebuild a block with NEON
Write `void rebuild(unsigned char *out, const unsigned char *a, const unsigned char *b, const unsigned char *p, long n)` in ARM64: out = a ⊕ b ⊕ p, for n bytes, where n is a multiple of 16.
```arm64 starter
    .text
    .globl rebuild
rebuild:
1:  subs x4, x4, 16
    b.lt 2f
    ldr q0, [x1], 16
    ldr q1, [x2], 16
    ldr q2, [x3], 16
    eor v0.16b, v0.16b, v1.16b
    str q0, [x0], 16
    b 1b
2:  ret
```
```arm64 solution
    .text
    .globl rebuild
rebuild:
1:  subs x4, x4, 16
    b.lt 2f
    ldr q0, [x1], 16
    ldr q1, [x2], 16
    ldr q2, [x3], 16
    eor v0.16b, v0.16b, v1.16b
    eor v0.16b, v0.16b, v2.16b      // the parity as well
    str q0, [x0], 16
    b 1b
2:  ret
```
```c tests
void rebuild(unsigned char *out, const unsigned char *a, const unsigned char *b, const unsigned char *p, long n);
int main(void) {
    unsigned char a[64], b[64], c[64], p[64], r[64];
    for (int i = 0; i < 64; i++) { a[i] = i * 7; b[i] = i * i; c[i] = 200 - i; p[i] = a[i] ^ b[i] ^ c[i]; }
    rebuild(r, a, b, p, 64);
    CHECK_MEM(r, c, 64);
    rebuild(r, b, c, p, 48);
    CHECK_MEM(r, a, 48);
    CHECK_INT(r[63], c[63]);
    return CM_DONE();
}
```
- **L6–L8** Three streams, each with post-indexing.
- **L9–L10** The order doesn't matter, and any block can take the place of any other: XOR treats them all alike. The starter forgot the parity, and that is where the information about the lost block is.
- Newer cores have `eor3`, which XORs three registers in one instruction, for exactly this job.
:::

## 35.6 A computer inside a computer

A **virtual machine** makes an operating system believe that it owns the hardware. The *hypervisor* underneath keeps control with three ideas:

1. **Run the guest directly.** Ordinary instructions run at full speed on the real processor. Nothing is translated.
2. **Trap and emulate.** When the guest kernel does something privileged (changes `CR3`, talks to a device), the processor stops it and calls the hypervisor. The hypervisor does what is safe, pretends that it worked, and continues the guest.
3. **Translate twice.** The guest's page tables turn guest-virtual into guest-physical addresses. A second set, controlled by the hypervisor, turns those into real ones. The hardware follows both.

Double translation has a price. On a TLB miss, each of the four guest levels needs a walk through the four host levels, so up to 24 memory reads instead of 4. This is why large pages matter so much in the cloud.

A **container** is something else: an ordinary process with a restricted view of files, processes and network. It has no second kernel and no second translation, so it is lighter, and separated less strictly.

:::quiz multi
Which of these make the processor leave the guest and enter the hypervisor?
- [ ] An `add` in a guest program
- [x] The guest kernel accesses a (pretended) network card
- [ ] A system call from a guest program to its guest kernel
- [x] The guest touches a guest-physical page that the hypervisor hasn't provided yet
> Guest programs and the guest kernel talk to each other directly. Only what concerns the *real* machine leads outside. That is why computing in a virtual machine costs almost nothing, and heavy input and output costs more.
:::

## This module on one page

- Address = tag | set | offset. Sets = size / (ways × line).
- Distances that are multiples of 4 KiB compete for the same set.
- Write-back, write-allocate: a store to a new line reads it first.
- Go along rows in the inner loop. Then block, so that 3 · b² elements fit.
- The Hamming syndrome *is* the position of the error.
- RAID: lost block = XOR of all the others.
- Virtual machines: run directly, trap the privileged, translate twice.

| Symptom | Likely cause |
|---|---|
| Slow for n = 512, fast for n = 500 | conflict misses from power-of-two strides |
| Sudden slowdown when the data grows | it no longer fits a cache level |
| `memset` slower than the memory bandwidth suggests | write-allocate reads |
| Everything slower in a virtual machine, with random access | nested TLB misses |

## Challenge questions

1. **Reverse-engineer a cache.** You can time single loads. How do you find out the number of ways of the L1 cache?

:::answer Answer
Choose addresses that all belong to one set, for example with a distance of 4096 bytes (for 64 sets of 64 bytes). Load k such addresses in a circle many times, and measure the average time. As long as k is at most the number of ways, all of them stay in the cache, and a load takes about 5 cycles. With one more, LRU throws out exactly the next one needed, and the time jumps to the L2 latency. The largest fast k is the number of ways. Use a chain of pointers (each load gives the address of the next), so that the processor can't overlap the loads, and shuffle the order against the prefetcher.
:::

2. **Two errors.** What does the Hamming decoder without the extra parity bit do if *two* bits have flipped, and how does the extra bit help?

:::answer Answer
The syndrome is the XOR of the two positions, p ⊕ q. It isn't 0, and it names some third position. The decoder "repairs" that one, and now three bits are wrong: worse than before. With a parity bit over the whole word, one error makes the total parity odd, and two errors leave it even. So: syndrome ≠ 0 and parity odd means one error, repair it. Syndrome ≠ 0 and parity even means two errors: report them, and don't touch anything. A server then stops the affected program instead of continuing with wrong data.
:::

## Plan your project: a cache simulator

Write a program that imitates a 32 KiB, 8-way cache with LRU, and feed it the memory accesses of a matrix product in three versions: the textbook order i-j-k, the order i-k-j, and i-k-j with 16 × 16 blocks. No numbers are calculated, only addresses.

**Design decisions**

- *Time stamps for LRU.* Each access gets a number, and the victim is the way with the oldest one.
- *Tags.* Store line number + 1, so that 0 means "empty".
- *Addresses.* Give the three matrices made-up starting addresses that are far apart.
- *Prediction first.* Work out the expected miss rates from section 35.3 before you run it.

**Extensions**: count write-backs; make the size and the number of ways parameters, and plot the curve; add a second level; compare with `perf stat -e L1-dcache-load-misses` on a real run.

:::answer Full solution with line-by-line explanation
```c norun
#include <stdio.h>
#include <string.h>

enum { SETS = 64, WAYS = 8, LINE = 64 };                 // 32 KiB, like a typical L1 cache
static unsigned long tag[SETS][WAYS], stamp[SETS][WAYS], now, misses, refs;

static void touch(unsigned long addr) {
    unsigned long line = addr / LINE, s = line % SETS;   // which set?
    int lru = 0;
    refs++; now++;
    for (int w = 0; w < WAYS; w++) {
        if (tag[s][w] == line + 1) { stamp[s][w] = now; return; }   // hit
        if (stamp[s][w] < stamp[s][lru]) lru = w;
    }
    misses++;
    tag[s][lru] = line + 1; stamp[s][lru] = now;         // replace the oldest
}
static void reset(void) { memset(tag, 0, sizeof tag); memset(stamp, 0, sizeof stamp); now = misses = refs = 0; }

enum { N = 128 };
#define A(i, j) (0x100000 + 8UL * ((i) * N + (j)))
#define B(i, j) (0x200000 + 8UL * ((i) * N + (j)))
#define C(i, j) (0x300000 + 8UL * ((i) * N + (j)))
static void report(const char *name) {
    printf("%-22s %8lu accesses  %7lu misses  %5.2f %%\n", name, refs, misses, 100.0 * misses / refs);
    reset();
}
int main(void) {
    for (int i = 0; i < N; i++) for (int j = 0; j < N; j++) { for (int k = 0; k < N; k++) { touch(A(i, k)); touch(B(k, j)); } touch(C(i, j)); }
    report("i-j-k (textbook)");
    for (int i = 0; i < N; i++) for (int k = 0; k < N; k++) { touch(A(i, k)); for (int j = 0; j < N; j++) { touch(B(k, j)); touch(C(i, j)); } }
    report("i-k-j (reordered)");
    enum { T = 16 };
    for (int ii = 0; ii < N; ii += T) for (int kk = 0; kk < N; kk += T) for (int jj = 0; jj < N; jj += T)
        for (int i = ii; i < ii + T; i++) for (int k = kk; k < kk + T; k++) { touch(A(i, k)); for (int j = jj; j < jj + T; j++) { touch(B(k, j)); touch(C(i, j)); } }
    report("blocked, 16 x 16");
    return 0;
}
```

- **L4–L5** 64 sets, 8 ways: tags, and the time of the last use.
- **L8** Line number, then set.
- **L11–L14** Look at all the ways. On the way through, remember the oldest one, in case it is needed.
- **L15–L16** A miss replaces the oldest line.
- **L20–L23** Macros that calculate addresses, exactly as `lea` would.
- **L29–L32** The two orders. In the second one, B and C are read along rows.
- **L33–L36** The blocked version: six loops, but the inner three stay within three small tiles.

Output:

```text
i-j-k (textbook)        4210688 accesses  2133024 misses  50.66 %
i-k-j (reordered)       4210688 accesses   266240 misses   6.32 %
blocked, 16 x 16        4325376 accesses    37336 misses   0.86 %
```

Compare with the prediction. In i-j-k, half of the accesses go down a column of B and nearly all of them miss: about 50 %. In i-k-j everything runs along rows. One access in eight would be 12.5 %, but the simulator reports half of that, because one of the two rows (the one of C) stays in the cache from round to round. Blocking makes misses rare: 57 times fewer than the textbook version, for the same calculation.
:::

## Twenty books, one chapter

:::merge
all: Go along rows, work in blocks, and avoid strides that are powers of two.
csapp | explains the parts of a cache by hand-simulated examples, and measures a "memory mountain" on a real machine.
cod | goes further: writing strategies, error correction, disks, virtual machines, all in a common framework with four questions.
differ: CS:APP asks "how do I write fast code for this cache?", Patterson and Hennessy ask "how do I build a good cache?". Sections 35.1 to 35.3 belong to both, and 35.4 to 35.6 come from the second question.
:::
