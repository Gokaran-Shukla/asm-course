---
title: "Algorithms in Assembly"
part: Part VI · Putting It Together
focus: ★★★ Core
time: 13 h
summary: Classic algorithms written for the machine. Searching - binary search and its branch-free form with cmov; sorting - insertion sort, partitioning, and radix sort, a non-comparison sort whose inner loops are counting and scattering; hashing and checksums - FNV, CRC-32C with the SSE4.2 crc32 instruction; number theory - Euclid's algorithm and binary GCD with tzcnt; bit sets and population counts (popcnt, ARM64 cnt); how data layout, branches and memory access patterns decide speed more than instruction counts; when an algorithm in assembly beats the C library and when it doesn't. Project - an LSD radix sort in x86-64 assembly against qsort on ten million keys.
tag: Classic algorithms, rebuilt where you can see every comparison and every cache miss.
first: 1,2,6
---

Everything so far comes together here: loops, addressing, flags, conditional moves, SIMD and performance thinking, applied to the algorithms every programmer knows. The goal isn't to beat a good compiler at writing quicksort, but to see what each algorithm asks of the machine (comparisons, branches, memory access patterns) and which instructions express it best. The exercises are implementations you can test; the project is a measurement.

:::start
plain: An algorithm is a plan, and assembly is the building site. The same plan can be built well or badly. Here you take plans that you may know from a textbook (searching, sorting, hashing) and see what the processor likes about them and what it hates.
can: write searching, sorting and hashing routines in assembly
can: explain why the "better" algorithm sometimes loses for small inputs
can: choose data layouts that suit the cache
words: branch-free, misprediction, cache line, dependency chain, loop invariant, throughput, reduction
:::

## 29.1 Searching

Binary search halves the range with each comparison, so it does log₂ n comparisons, but each depends on the previous load and on a **branch that's unpredictable** (50/50 by construction). Two machine-level improvements:

- **Branch-free** search: compute the next base with `cmov` instead of jumping. The loop runs exactly ⌈log₂ n⌉ times, with no mispredictions; the critical path is load latency + compare + cmov per step.
- **Prefetching or a cache-friendly layout** (Eytzinger order, B-trees) for arrays much larger than the cache, where each step's load misses.

```c norun
/* the branch-free lower bound, in C */
long lower_bound(const long *a, long n, long key) {
    long base = 0;
    if (n == 0) return 0;
    while (n > 1) {
        long half = n / 2;
        base = (a[base + half] < key) ? base + half : base;   /* cmov */
        n -= half;
    }
    return base + (a[base] < key);
}
```

:::exercise Branch-free lower bound
Write `long lower_bound(const long *a, long n, long key)` in x86-64: the index of the first element ≥ `key` in the sorted array (n if there is none), following the C code above, with `cmov` for the base update and `setl` for the final step.
```asm starter
    .intel_syntax noprefix
    .text
    .globl lower_bound
lower_bound:
    xor eax, eax
    test rsi, rsi
    jz 3f
1:  cmp rsi, 1
    jbe 2f
    mov rcx, rsi
    shr rcx, 1
    lea r8, [rax + rcx]
    cmp qword ptr [rdi + r8*8], rdx
    cmovle rax, r8
    sub rsi, rcx
    jmp 1b
2:  xor ecx, ecx
    cmp qword ptr [rdi + rax*8], rdx
    setl cl
    add rax, rcx
3:  ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl lower_bound
lower_bound:
    xor eax, eax                          # base = 0
    test rsi, rsi
    jz 3f                                 # empty array: 0
1:  cmp rsi, 1
    jbe 2f
    mov rcx, rsi
    shr rcx, 1                            # half = n / 2
    lea r8, [rax + rcx]                   # base + half
    cmp qword ptr [rdi + r8*8], rdx
    cmovl rax, r8                         # a[base + half] < key: move up (no branch)
    sub rsi, rcx                          # n -= half
    jmp 1b
2:  xor ecx, ecx
    cmp qword ptr [rdi + rax*8], rdx
    setl cl                               # 1 if a[base] < key
    add rax, rcx
3:  ret
```
```c tests
long lower_bound(const long *a, long n, long key);
int main(void) {
    long a[8] = {1, 3, 3, 5, 8, 13, 21, 34};
    CHECK_INT(lower_bound(a, 8, 3), 1);
    CHECK_INT(lower_bound(a, 8, 4), 3);
    CHECK_INT(lower_bound(a, 8, 0), 0);
    CHECK_INT(lower_bound(a, 8, 34), 7);
    CHECK_INT(lower_bound(a, 8, 99), 8);
    CHECK_INT(lower_bound(a, 0, 5), 0);
    return CM_DONE();
}
```
- **L5–L7** `rax` is `base`; an empty array returns 0.
- **L8–L13** While more than one candidate remains: `half` = n / 2, and the element at `base + half` is compared with the key.
- **L14** `cmovl` moves the base up only when that element is **strictly less** than the key, so equal elements stay in range and the first of them is found. The starter's `cmovle` also skipped equal elements, finding the first element **greater** than the key (index 3 for key 3: an upper bound).
- **L15** The range shrinks by `half` whether or not the base moved: the loop count depends only on n.
- **L17–L20** The last candidate: add 1 if it's still less than the key.
:::


:::quiz single
A branch-free lower bound over n = 1000 elements runs how many loop iterations, whatever the key?
- [ ] between 1 and 10, depending on the key
- [x] about 10 (⌈log₂ 1000⌉), always the same number
- [ ] 1000
- [ ] 500 on average
> The range halves each iteration regardless of the comparison results, so the trip count depends only on n. That predictability is what makes the loop branch-free.
:::

## 29.2 Sorting

**Insertion sort** moves each element left past larger ones: O(n²) comparisons, but sequential memory access and tiny code, which makes it the fastest choice for short arrays (≤ 16–32 elements); library sorts switch to it for small partitions.

**Quicksort** partitions around a pivot: the partition loop's branch ("is this element smaller than the pivot?") is unpredictable on random data, so fast implementations write the partition branch-free (compute both destinations, store to one with an index chosen by `setcc`/`adc`), as in pdqsort's block partitioning.

**Radix sort** doesn't compare at all: it distributes keys by digits. For 32-bit keys, four passes over 8-bit digits, each counting digit frequencies, turning counts into positions (a prefix sum) and scattering the keys. It's O(n) with predictable branches, and the project shows it beating `qsort` by a large factor.

:::exercise Insertion sort
Write `void isort(long *a, long n)` in x86-64 sorting `n` longs in ascending order by insertion: for each i from 1, hold `a[i]` aside and shift larger elements of `a[0..i-1]` one place right, then put it in the gap.
```asm starter
    .intel_syntax noprefix
    .text
    .globl isort
isort:
    mov ecx, 1
1:  cmp rcx, rsi
    jae 4f
    mov rax, qword ptr [rdi + rcx*8]
    mov rdx, rcx
2:  cmp rdx, 1
    jbe 3f
    mov r8, qword ptr [rdi + rdx*8 - 8]
    cmp r8, rax
    jle 3f
    mov qword ptr [rdi + rdx*8], r8
    dec rdx
    jmp 2b
3:  mov qword ptr [rdi + rdx*8], rax
    inc rcx
    jmp 1b
4:  ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl isort
isort:
    mov ecx, 1                            # i = 1
1:  cmp rcx, rsi
    jae 4f
    mov rax, qword ptr [rdi + rcx*8]      # key = a[i]
    mov rdx, rcx                          # j = i: the gap
2:  test rdx, rdx
    jz 3f                                 # gap at the front: stop
    mov r8, qword ptr [rdi + rdx*8 - 8]   # a[j - 1]
    cmp r8, rax
    jle 3f                                # not larger than the key: stop (keeps equal keys in order)
    mov qword ptr [rdi + rdx*8], r8       # shift it right
    dec rdx
    jmp 2b
3:  mov qword ptr [rdi + rdx*8], rax      # drop the key into the gap
    inc rcx
    jmp 1b
4:  ret
```
```c tests
void isort(long *a, long n);
int main(void) {
    long a[7] = {5, -2, 9, 0, 5, 100, -50};
    isort(a, 7);
    CHECK_INT(a[0], -50);
    CHECK_INT(a[1], -2);
    CHECK_INT(a[4], 5);
    CHECK_INT(a[6], 100);
    long b[1] = {42};
    isort(b, 1);
    CHECK_INT(b[0], 42);
    isort(b, 0);
    return CM_DONE();
}
```
- **L9–L10** The inner loop stops when the gap reaches index 0. The starter stopped at index 1 (`cmp rdx, 1` / `jbe`), so nothing could ever move into position 0: −50 stayed behind −2.
- **L12–L13** `jle` stops at an element equal to the key, so equal elements keep their order (a **stable** sort).
- **L14–L15** Shift the larger element into the gap and move the gap left.
- **L16** The key fills the gap.
:::

## 29.3 Hashing and checksums

Hash functions mix bits with cheap instructions: FNV-1a (XOR then multiply by a prime, Module 19's project), multiply-shift hashing (`imul` by an odd constant, keep the top bits), and modern designs (xxHash, wyhash) that use 64×64→128-bit multiplications (`mul`, `mulx`) to mix fast.

Checksums detect corruption. **CRC-32C** (Castagnoli polynomial, used by iSCSI, ext4, Btrfs and many network protocols) has a dedicated x86 instruction since SSE4.2: `crc32 eax, byte ptr [rsi]` (also 2-, 4- and 8-byte forms) updates the CRC in one instruction (latency 3, throughput 1 per cycle). The standard convention starts from 0xFFFFFFFF and inverts the final value. ARM64 has `crc32cb`/`crc32cx`, RISC-V uses carry-less multiplication (Zbc `clmul`) for CRCs.

:::exercise CRC-32C with the crc32 instruction
Write `unsigned crc32c(const unsigned char *p, long n)` in x86-64 computing the standard CRC-32C of `n` bytes with the SSE4.2 `crc32` instruction, one byte at a time: start from 0xFFFFFFFF and invert the result.
```asm starter
    .intel_syntax noprefix
    .text
    .globl crc32c
crc32c:
    mov eax, -1
    xor ecx, ecx
1:  cmp rcx, rsi
    jae 2f
    crc32 eax, byte ptr [rdi + rcx]
    inc rcx
    jmp 1b
2:  ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl crc32c
crc32c:
    mov eax, -1                           # initial value 0xFFFFFFFF
    xor ecx, ecx
1:  cmp rcx, rsi
    jae 2f
    crc32 eax, byte ptr [rdi + rcx]       # fold one byte into the CRC
    inc rcx
    jmp 1b
2:  not eax                               # final inversion
    ret
```
```c tests
unsigned crc32c(const unsigned char *p, long n);
int main(void) {
    CHECK_HEX(crc32c((const unsigned char *)"123456789", 9), 0xE3069283);
    CHECK_HEX(crc32c((const unsigned char *)"", 0), 0);
    CHECK_HEX(crc32c((const unsigned char *)"a", 1), 0xC1D04330);
    return CM_DONE();
}
```
- **L5** The CRC register starts with all bits set, so leading zero bytes still change the result.
- **L9** One instruction per byte. A fast version processes 8 bytes per instruction (`crc32 rax, qword ptr [rdi + rcx]`) and interleaves three independent streams to hide the 3-cycle latency.
- **L12** The final inversion. 0xE3069283 for "123456789" is the standard check value of CRC-32C. The starter skipped it and returned its complement, 0x1CF96D7C.
:::


:::quiz multi
Which statements about the SSE4.2 `crc32` instruction are true?
- [x] it computes CRC-32C (Castagnoli polynomial), not the zlib/Ethernet CRC-32
- [x] it has 1-, 2-, 4- and 8-byte source forms
- [ ] it computes a cryptographic hash
- [x] its 3-cycle latency can be hidden by processing several independent streams
> CRC-32C has hardware support on x86 and ARM64; the "classic" CRC-32 (zlib) needs table or carry-less-multiplication methods. CRCs detect accidental errors, not tampering.
:::

## 29.4 Number theory: GCD

Euclid's algorithm repeats (a, b) → (b, a mod b): simple, but each step is a division (20–90 cycles). **Binary GCD** (Stein's algorithm) uses only shifts, subtractions and comparisons: remove common factors of 2 (counted with `tzcnt` on a | b), make both numbers odd, then repeatedly subtract the smaller from the larger and remove the factors of 2 from the difference. With `tzcnt`, each step is a few cycles.

:::exercise Binary GCD
Write `unsigned long gcd(unsigned long a, unsigned long b)` in x86-64 with Stein's algorithm: gcd(0, b) = b, gcd(a, 0) = a; otherwise k = tzcnt(a | b), make a odd, then loop: make b odd, order so that a ≤ b, b −= a, until b = 0; the result is a << k.
```asm starter
    .intel_syntax noprefix
    .text
    .globl gcd
gcd:
    mov rax, rsi
    test rdi, rdi
    jz 9f
    mov rax, rdi
    test rsi, rsi
    jz 9f
    mov rax, rdi
    or rax, rsi
    tzcnt r8, rax
    tzcnt rcx, rdi
    shr rdi, cl
1:  tzcnt rcx, rsi
    shr rsi, cl
    cmp rdi, rsi
    jbe 2f
    xchg rdi, rsi
2:  sub rsi, rdi
    jnz 1b
    mov rax, rdi
9:  ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl gcd
gcd:
    mov rax, rsi
    test rdi, rdi
    jz 9f                     # gcd(0, b) = b
    mov rax, rdi
    test rsi, rsi
    jz 9f                     # gcd(a, 0) = a
    mov rax, rdi
    or rax, rsi
    tzcnt r8, rax             # k = number of common factors of 2
    tzcnt rcx, rdi
    shr rdi, cl               # a becomes odd
1:  tzcnt rcx, rsi
    shr rsi, cl               # b becomes odd
    cmp rdi, rsi
    jbe 2f
    xchg rdi, rsi             # keep a <= b
2:  sub rsi, rdi              # b - a: even (or 0)
    jnz 1b
    mov rax, rdi
    mov rcx, r8
    shl rax, cl               # restore the common factors of 2
9:  ret
```
```c tests
unsigned long gcd(unsigned long a, unsigned long b);
int main(void) {
    CHECK_UINT(gcd(12, 18), 6);
    CHECK_UINT(gcd(17, 5), 1);
    CHECK_UINT(gcd(0, 9), 9);
    CHECK_UINT(gcd(48, 0), 48);
    CHECK_UINT(gcd(1UL << 40, 1UL << 35), 1UL << 35);
    CHECK_UINT(gcd(1071, 462), 21);
    return CM_DONE();
}
```
- **L5–L10** The zero cases (`tzcnt` of 0 is 64, which would break the shifts).
- **L11–L13** gcd(2ᵏ·a′, 2ᵏ·b′) = 2ᵏ·gcd(a′, b′): count the common factors of 2 once.
- **L14–L15** a odd. (The shift count goes in `cl`, so `rcx` is the counting register.)
- **L16–L22** The loop: b odd; swap so that a ≤ b; subtract (odd − odd is even, so the next `tzcnt` removes at least one factor); stop when b reaches 0. The gcd of the odd parts is then in `rdi`.
- **L23–L25** Multiply back the common power of two. The starter forgot it: gcd(12, 18) came out as 3 instead of 6.
:::


:::quiz single
Why does binary GCD remove the common factors of 2 with one `tzcnt` of `a | b` at the start?
- [ ] `tzcnt` is faster than `bsf`
- [x] the number of trailing zeros of `a | b` is the smallest of the two counts: exactly the power of 2 dividing both
- [ ] to make both numbers even
- [ ] it's needed only when a = b
> A bit is zero in `a | b` only if it's zero in both, so the trailing zeros of the OR are the common ones. The result is shifted back by that count at the end.
:::

## 29.5 Bit sets and population counts

A set of small integers as a bitmap: insertion `bts`, removal `btr`, membership `bt` (Module 8); union, intersection and difference are `or`, `and`, `andn` on whole words (or SIMD registers); the set's size is a population count: `popcnt` on x86, `cnt` + `addv` on ARM64 NEON (counting bits per byte, then summing the bytes), `cpop` with RISC-V Zbb.

:::exercise ARM64: the size of a bit set
Write `long popcount_words(const unsigned long *w, long n)` in ARM64 returning the total number of 1 bits in `n` 64-bit words. For each word: load it into `d0`, count the bits of each byte with `cnt v0.8b, v0.8b`, add the 8 byte counts with `addv`, and move the result to a general register.
```arm64 starter
    .text
    .globl popcount_words
popcount_words:
    mov x2, #0
    cbz x1, 2f
1:  ldr d0, [x0], #8
    cnt v0.8b, v0.8b
    umov w3, v0.b[0]
    add x2, x2, x3
    subs x1, x1, #1
    b.ne 1b
2:  mov x0, x2
    ret
```
```arm64 solution
    .text
    .globl popcount_words
popcount_words:
    mov x2, #0
    cbz x1, 2f
1:  ldr d0, [x0], #8           // one word into the low half of v0
    cnt v0.8b, v0.8b           // number of 1 bits in each of the 8 bytes
    addv b0, v0.8b             // sum of the 8 counts (at most 64: fits a byte)
    umov w3, v0.b[0]
    add x2, x2, x3
    subs x1, x1, #1
    b.ne 1b
2:  mov x0, x2
    ret
```
```c tests
long popcount_words(const unsigned long *w, long n);
int main(void) {
    unsigned long w[3] = {0xFFUL, 0x8000000000000001UL, 0xF0F0F0F0F0F0F0F0UL};
    CHECK_INT(popcount_words(w, 3), 8 + 2 + 32);
    CHECK_INT(popcount_words(w + 1, 1), 2);
    CHECK_INT(popcount_words(w, 0), 0);
    return CM_DONE();
}
```
- **L6** `ldr d0` loads 64 bits into the vector register file.
- **L7–L8** `cnt` counts bits per byte; `addv` sums the bytes. The starter skipped `addv` and used only byte 0's count, missing every bit outside the lowest byte (8 + 1 + 4 instead of 42).
- ARM64 has no scalar popcount before the CSSC extension (ARMv8.9), so compilers generate exactly this sequence for `__builtin_popcountll`.
:::

:::exercise RISC-V: Euclid's algorithm
Write `gcd(a, b)` in RISC-V with Euclid's algorithm on unsigned values: while b ≠ 0, (a, b) = (b, a mod b); return a.
```riscv starter
    .globl gcd
    .text
gcd:
1:  beqz a1, 2f
    remu t0, a0, a1
    mv a0, a1
    mv a1, t0
    j 1b
2:  mv a0, a1
    ret
```
```riscv solution
    .globl gcd
    .text
gcd:
1:  beqz a1, 2f                # b == 0: the answer is a
    remu t0, a0, a1            # a mod b
    mv a0, a1                  # a = b
    mv a1, t0                  # b = a mod b
    j 1b
2:  ret                        # the result is already in a0
```
```riscv tests
    .globl tests
    .text
tests:
    addi sp, sp, -16
    sd ra, 8(sp)
    li a0, 1071
    li a1, 462
    call gcd
    CHECK_EQ a0, 21, "gcd(1071, 462)"
    li a0, 9
    li a1, 0
    call gcd
    CHECK_EQ a0, 9, "gcd(9, 0)"
    li a0, 0
    li a1, 9
    call gcd
    CHECK_EQ a0, 9, "gcd(0, 9)"
    ld ra, 8(sp)
    addi sp, sp, 16
    ret
```
- **L4–L8** Each iteration replaces (a, b) by (b, a mod b). The number of iterations is at most about 1.44 log₂ of the smaller input (Lamé's theorem).
- **L9** When b is 0, `a0` already holds the result. The starter copied `a1` (which is 0) into `a0` and always returned 0.
:::

:::quiz single
Why can a branch-free binary search be faster than a branchy one on random queries, even though it never exits early?
- [ ] it does fewer comparisons
- [x] the branchy version mispredicts about half of its branches, costing ~15–20 cycles each, while the branch-free one only waits for loads
- [ ] `cmov` is faster than `cmp`
- [ ] the branch-free version uses SIMD
> Each step's direction is essentially a coin toss, so branch prediction fails half the time. Removing the branch turns mispredictions into a data dependency, which is cheaper when the array is in cache.
:::

:::quiz multi
Which properties make LSD radix sort fast for 32-bit integer keys?
- [x] no comparisons between keys, so no unpredictable comparison branches
- [x] each pass reads the input sequentially
- [x] the counting array (256 counters) fits in L1 cache
- [ ] it sorts in place without extra memory
> It needs an extra buffer of the same size. The scatter step writes to 256 different streams, which is its main cost; with 8-bit digits the streams' write positions stay cache-friendly enough.
:::

:::quiz single
An insertion sort uses `jl` instead of `jle` to stop shifting in its inner loop (shifting while a[j−1] ≥ key). What changes?
- [ ] the result is no longer sorted
- [x] equal elements are moved past each other, so the sort is no longer stable, and it does extra moves
- [ ] it crashes on duplicates
- [ ] nothing at all
> Shifting equal elements reverses their order, which matters when sorting records by a key. The output is still sorted by key.
:::

:::quiz single
Why does CRC-32C start from 0xFFFFFFFF instead of 0?
- [ ] it makes the computation faster
- [x] with 0, leading zero bytes wouldn't change the CRC, so messages differing only in leading zeros would collide
- [ ] the crc32 instruction requires it
- [ ] to produce positive values
> A CRC is linear: starting from 0, a zero byte maps 0 to 0. A nonzero initial value (and the final inversion, which protects against trailing-zero changes) makes the checksum sensitive to them.
:::


:::quiz single
Your hand-written insertion sort beats `qsort` on 20-element arrays but loses badly on 100 000 elements. Why?
- [ ] the assembly is wrong for large arrays
- [x] insertion sort does O(n²) work: cheap per step and great for tiny inputs, but its quadratic cost dominates for large n
- [ ] `qsort` uses SIMD
- [ ] large arrays don't fit in registers
> Algorithmic complexity beats constant factors at scale. Good library sorts switch to insertion sort only for small partitions.
:::

## 29.6 A hash table with open addressing

A hash table finds an entry in about one step, however many there are. Calculate a number from the key (the **hash**), and use it as an index into an array. Two keys can land on the same place. The simplest cure is **linear probing**: if the slot is taken, try the next one, and the next, wrapping around at the end.

Textbooks often show linked lists instead. On real processors, probing usually wins: the next slot is on the same cache line, while the next list node is anywhere (section 6.9).

The details that matter in assembly:

- **The size is a power of two**, so "modulo size" is a single AND.
- **The hash must mix well.** A cheap and good one for integers is to multiply by a large odd constant and keep the *top* bits: `h = (key × 0x9E3779B97F4A7C15) >> (64 − bits)`. The constant is 2⁶⁴ divided by the golden ratio.
- **Never fill the table completely.** At half full, a search takes one or two steps. At 95 % it takes dozens, and in a full table the search for a missing key never ends.

:::exercise Count with a hash table
The table has 16 slots of `struct slot { unsigned long key; long count; }`. Key 0 means "empty". Write `long bump(struct slot *t, unsigned long key)` in x86-64: find the key, or insert it into the first free slot. Add 1 to its count, and return the new count. Hash as described, with 4 bits. The table is never full, and keys are not 0.
:::hint
A slot has 16 bytes, more than the largest scale of 8. Shift the index left by 4, and add it to the base yourself.
:::
```asm starter
    .intel_syntax noprefix
    .text
    .globl bump
bump:
    movabs rax, 0x9E3779B97F4A7C15
    imul rax, rsi
    shr rax, 60
1:  mov rcx, rax
    shl rcx, 4
    add rcx, rdi
    cmp qword ptr [rcx], rsi
    je 2f
    cmp qword ptr [rcx], 0
    je 2f
    inc rax
    jmp 1b
2:  mov qword ptr [rcx], rsi
    inc qword ptr [rcx + 8]
    mov rax, qword ptr [rcx + 8]
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl bump
bump:
    movabs rax, 0x9E3779B97F4A7C15
    imul rax, rsi                    # mix
    shr rax, 60                      # the top 4 bits: 0 to 15
1:  mov rcx, rax
    shl rcx, 4                       # a slot has 16 bytes
    add rcx, rdi
    cmp qword ptr [rcx], rsi
    je 2f                            # found the key
    cmp qword ptr [rcx], 0
    je 2f                            # a free slot: insert here
    inc eax                          # try the next slot ...
    and eax, 15                      # ... and wrap around at the end
    jmp 1b
2:  mov qword ptr [rcx], rsi         # (writes the same key if it was found)
    inc qword ptr [rcx + 8]
    mov rax, qword ptr [rcx + 8]
    ret
```
```c tests
struct slot { unsigned long key; long count; };
long bump(struct slot *t, unsigned long key);
static struct { struct slot t[16]; unsigned long guard[64]; } m;
int main(void) {
    CHECK_INT(bump(m.t, 42), 1);
    CHECK_INT(bump(m.t, 42), 2);
    CHECK_INT(bump(m.t, 7), 1);
    memset(&m, 0, sizeof m);
    int ok = 1, used = 0;
    for (int round = 1; round <= 3; round++)
        for (unsigned long k = 1000; k < 1015; k++) ok &= bump(m.t, k * k) == round;
    CHECK_INT(ok, 1);
    for (int i = 0; i < 16; i++) used += m.t[i].key != 0;
    CHECK_INT(used, 15);
    unsigned long spill = 0;
    for (int i = 0; i < 64; i++) spill |= m.guard[i];
    CHECK_UINT(spill, 0);
    return CM_DONE();
}
```
- **L5–L7** Multiply and keep the top bits. The low bits of a product depend only on the low bits of the key, so they are worse.
- **L8–L10** Three instructions replace the missing scale factor of 16.
- **L11–L14** The two ways to stop, with the frequent one first.
- **L16** The wrap-around. The starter ran off the end of the table and wrote into the memory behind it, which the `guard` test detects.
- **L18** Writing the key in both cases saves a branch.
:::

## 29.7 The heap: a tree without pointers

A **binary heap** always knows its largest element. It is the basis of priority queues, of heapsort, and of event simulations. The beautiful part is the storage: a complete binary tree in a plain array, with no pointers at all. The children of element `i` are at `2i + 1` and `2i + 2`, and in x86 that is one `lea`: `lea rcx, [rax + rax + 1]`.

The one operation that you need is **sift down**: an element that may be too small moves down, changing places with its *larger* child, until it is in order.

:::exercise Sift down
Write `void sift_down(long *a, long n, long i)` in x86-64. Only `a[i]` may be out of order. Move it down until no child is larger than it. The heap has `n` elements, and the largest belongs at the top.
:::hint
Keep the moving value in a register, and move children *up* into the gap. Write the value only once, at the end. Be careful when there is only one child.
:::
```asm starter
    .intel_syntax noprefix
    .text
    .globl sift_down
sift_down:
    mov r8, qword ptr [rdi + rdx*8]
1:  lea rcx, [rdx + rdx + 1]
    cmp rcx, rsi
    jge 3f
    mov rax, qword ptr [rdi + rcx*8]
    cmp rax, r8
    jle 3f
    mov qword ptr [rdi + rdx*8], rax
    mov rdx, rcx
    jmp 1b
3:  mov qword ptr [rdi + rdx*8], r8
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl sift_down
sift_down:
    mov r8, qword ptr [rdi + rdx*8]      # the moving value; a[i] is a gap now
1:  lea rcx, [rdx + rdx + 1]             # the left child
    cmp rcx, rsi
    jge 3f                               # no children
    mov rax, qword ptr [rdi + rcx*8]
    lea r9, [rcx + 1]                    # the right child
    cmp r9, rsi
    jge 2f                               # there isn't one
    mov r10, qword ptr [rdi + r9*8]
    cmp r10, rax
    cmovg rax, r10                       # the larger child: its value ...
    cmovg rcx, r9                        # ... and its index
2:  cmp rax, r8
    jle 3f                               # in order: stop here
    mov qword ptr [rdi + rdx*8], rax     # the child moves up into the gap
    mov rdx, rcx
    jmp 1b
3:  mov qword ptr [rdi + rdx*8], r8      # fill the gap
    ret
```
```c tests
void sift_down(long *a, long n, long i);
int main(void) {
    long a[] = {1, 9, 8, 4, 5, 6, 7};
    sift_down(a, 7, 0);
    CHECK_INT(a[0], 9); CHECK_INT(a[1], 5); CHECK_INT(a[4], 1);
    long b[] = {1, 3, 9};
    sift_down(b, 3, 0);
    CHECK_INT(b[0], 9); CHECK_INT(b[2], 1);
    long c[] = {2, 5};
    sift_down(c, 2, 0);
    CHECK_INT(c[0], 5); CHECK_INT(c[1], 2);
    long h[200]; int bad = 0;                       /* heapsort */
    for (int i = 0; i < 200; i++) h[i] = (i * 7919L) % 1009 - 500;
    for (long i = 99; i >= 0; i--) sift_down(h, 200, i);
    for (long e = 199; e > 0; e--) { long t = h[0]; h[0] = h[e]; h[e] = t; sift_down(h, e, 0); }
    for (int i = 1; i < 200; i++) bad += h[i - 1] > h[i];
    CHECK_INT(bad, 0);
    return CM_DONE();
}
```
- **L5** With a "gap", each level needs one store instead of a swap with two.
- **L6** 2i + 1 in a single `lea`.
- **L10–L12** The last parent may have only one child. Reading `a[n]` is a classic mistake here.
- **L14–L16** Which child is larger is random, so a branch would be mispredicted half of the time. Two `cmov`s on the same flags avoid that.
- The starter looked only at the left child. The last test is a complete heapsort, built from your function in two lines of C.
:::

## This module on one page

- Binary search: about log₂ n steps, each a possible misprediction. A branch-free version is often faster.
- For up to roughly 20 to 50 elements, simple insertion sort beats the clever algorithms.
- Radix sort never compares. It is excellent for integers.
- Hash tables: power-of-two size, a multiplying hash, linear probing, never full.
- A heap is a tree in an array: children at 2i + 1 and 2i + 2.
- Count cache misses and mispredictions, not only operations.

**Which one should I take?**

| Task | A good first choice |
|---|---|
| a few dozen elements | insertion sort, linear search |
| many integers to sort | radix sort |
| "is this key present?" | hash table |
| "what comes next in order of priority?" | heap |
| many searches in fixed, sorted data | branch-free binary search |

## Challenge questions

1. **Binary search on a billion elements.** A sorted 8 GiB array of `long` is searched 10⁶ times with random keys. Estimate the time per search, and propose a layout that is several times faster.

:::answer Answer
log₂(10⁹) ≈ 30 steps. The first ~15 steps touch a small set of popular elements (the top levels of the implicit tree), which stay in cache; the remaining ~15 land on random cache lines and miss all caches: ~15 × 100 ns = 1.5 µs per search, dominated by DRAM latency, branch-free or not. Better layouts: **Eytzinger** order (store the implicit binary tree breadth-first: children of i at 2i and 2i+1), which makes the first levels contiguous and lets you **prefetch** the descendants several levels ahead (they're 16 consecutive cache lines at depth +4), overlapping misses; or a **B-tree / S-tree** layout with 8–16 keys per node compared with SIMD, which reduces the number of dependent misses from ~15 to ~4–5. Both give 3–5× speedups in practice.
:::

2. **Radix sort's weak spot.** For which inputs would the project's radix sort lose to `qsort` or `std::sort`, and why?

:::answer Answer
(1) **Small n**: each pass clears and scans 256 counters and does a prefix sum, a fixed cost that dominates below a few hundred elements; insertion sort wins there. (2) **Keys wider than 32 bits** or variable-length keys (strings): the number of passes grows with key length, not log n. (3) **Records with large payloads**: every pass moves whole records (4 times), while comparison sorts can sort indices or pointers. (4) **Already sorted or nearly sorted data**: adaptive sorts (pdqsort, Timsort) run in O(n) on it, while radix sort still makes all its passes. (5) Memory-constrained cases: it needs a second buffer of n elements.
:::

3. **Why not `div` in the GCD loop?** For 64-bit inputs, compare Euclid with `div` to binary GCD with `tzcnt`: which is faster on a modern x86 core, and is the answer the same everywhere?

:::answer Answer
On recent Intel and AMD cores, 64-bit `div` takes roughly 15–40 cycles (much faster than older cores' 40–90), and Euclid needs fewer iterations (about 1.44 log₂ n worst case, often fewer) than binary GCD (up to about 2 log₂ n iterations of a few cycles each). Binary GCD's loop (`tzcnt`, `shr`, `cmp`, `cmov`-able swap, `sub`) runs in ~4–5 cycles per iteration, and typical measurements show binary GCD ahead by about 2× for random 64-bit inputs on current x86. On cores with slow dividers (older x86, small ARM and RISC-V cores where division may take 30–60+ cycles or isn't pipelined) the advantage grows; on cores with very fast division, Euclid narrows the gap. Measure on the target, as in Module 20.
:::

## Plan your project: radix sort against qsort

Sort 10⁷ pseudo-random unsigned 32-bit keys with an LSD radix sort written in x86-64 assembly, compare the time with the C library's `qsort`, and check that both produce identical output.

**Design**

- Four passes, one per byte (shift 0, 8, 16, 24). Each pass: clear 256 counters on the stack (`rep stosd`), count each key's digit, turn the counts into starting positions with an exclusive prefix sum, and **scatter** each key to `dst[pos[digit]++]`. Scanning the input in order makes each pass stable, which is what makes LSD radix sort correct.
- Alternate between the array and a temporary buffer (`xchg` of the two pointers): after an even number of passes the result is back in the original array.
- The driver generates keys with xorshift32, sorts a copy with `qsort` (with a comparison function that avoids overflow), and compares with `memcmp`.

**Milestones**: (1) one counting-sort pass on the low byte, checked against a C version; (2) four passes; (3) timing; (4) the comparison.

**Extensions**: 11-bit digits (3 passes); computing all four histograms in a single initial pass; sorting 64-bit keys; sorting signed integers (flip the sign bit on the last pass); an ARM64 port.

:::answer Full solution with line-by-line explanation
```asm norun
    .intel_syntax noprefix
    .section .note.GNU-stack,"",@progbits
    .text
# void radix_sort_u32(unsigned *a, unsigned *tmp, long n)
# LSD radix sort: 4 stable counting-sort passes on 8-bit digits.
    .globl radix_sort_u32
radix_sort_u32:
    push rbx
    push r12
    push r13
    push r14
    sub rsp, 1024 + 8                    # 256 counters of 4 bytes (+8: alignment)
    mov r12, rdi                         # src
    mov r13, rsi                         # dst
    mov r14, rdx                         # n
    xor ecx, ecx                         # shift = 0, 8, 16, 24
1:  # --- clear the 256 counters
    mov rdi, rsp
    xor eax, eax
    mov r8, rcx                          # rep stosd uses rcx: keep the shift in r8
    mov ecx, 256
    rep stosd
    mov rcx, r8
    # --- histogram of the current digit
    xor r9d, r9d
2:  cmp r9, r14
    jae 3f
    mov eax, dword ptr [r12 + r9*4]
    shr eax, cl
    movzx eax, al                        # the 8-bit digit
    inc dword ptr [rsp + rax*4]
    inc r9
    jmp 2b
3:  # --- exclusive prefix sum: count[d] becomes the first output index of digit d
    xor eax, eax                         # running total
    xor r9d, r9d
4:  mov r10d, dword ptr [rsp + r9*4]
    mov dword ptr [rsp + r9*4], eax
    add eax, r10d
    inc r9
    cmp r9, 256
    jb 4b
    # --- scatter, in input order (stable)
    xor r9d, r9d
5:  cmp r9, r14
    jae 6f
    mov ebx, dword ptr [r12 + r9*4]      # the key
    mov eax, ebx
    shr eax, cl
    movzx eax, al
    mov r10d, dword ptr [rsp + rax*4]    # its output position
    inc dword ptr [rsp + rax*4]
    mov dword ptr [r13 + r10*4], ebx
    inc r9
    jmp 5b
6:  xchg r12, r13                        # the output becomes the next pass's input
    add ecx, 8
    cmp ecx, 32
    jb 1b
    # after 4 passes the sorted data is back in the original array (r12 == a)
    add rsp, 1024 + 8
    pop r14
    pop r13
    pop r12
    pop rbx
    ret
```

- **L8–L12** Save the callee-saved registers used, and reserve 1 024 bytes of counters plus 8 bytes so `rsp` stays 16-byte aligned (no calls are made, but it costs nothing).
- **L13–L16** `r12` = source, `r13` = destination, `r14` = n, `ecx` = the current shift (in `cl` for `shr`).
- **L17–L23** Clear the counters with `rep stosd` (256 dwords of `eax` = 0). `rep stosd` uses `rcx` as its count, so the shift is parked in `r8` and restored.
- **L24–L33** The histogram: extract the digit (`shr` by `cl`, then the low byte with `movzx`) and increment its counter.
- **L34–L42** The exclusive prefix sum: each counter becomes the number of keys with smaller digits, i.e. the first output index for its digit.
- **L43–L55** The scatter: for each key in input order, read its digit's position, increment it, and store the key there. Equal digits keep their input order: the pass is stable.
- **L56** Swap source and destination for the next pass.
- **L57–L59** Next digit, four in total.
- **L60–L66** After four passes (an even number of swaps), `r12` points to the original array, which holds the sorted keys. Restore and return.

The driver:

```c norun
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

void radix_sort_u32(unsigned *a, unsigned *tmp, long n);

static int cmp_u32(const void *x, const void *y) {
    unsigned a = *(const unsigned *)x, b = *(const unsigned *)y;
    return (a > b) - (a < b);
}
static double now(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec + 1e-9 * t.tv_nsec; }

int main(void) {
    long n = 10000000;
    unsigned *a = malloc(n * 4), *b = malloc(n * 4), *tmp = malloc(n * 4);
    unsigned s = 2463534242u;
    for (long i = 0; i < n; i++) { s ^= s << 13; s ^= s >> 17; s ^= s << 5; a[i] = b[i] = s; }
    double t0 = now(); qsort(b, n, 4, cmp_u32); double t1 = now();
    radix_sort_u32(a, tmp, n); double t2 = now();
    printf("qsort        : %6.0f ms\n", 1e3 * (t1 - t0));
    printf("radix (asm)  : %6.0f ms\n", 1e3 * (t2 - t1));
    printf("identical    : %s\n", memcmp(a, b, n * 4) == 0 ? "yes" : "NO");
    printf("first, last  : %u %u\n", a[0], a[n - 1]);
    return 0;
}
```

Output (gcc -O2, two runs on the test machine):

```text
qsort        :   1766 ms
radix (asm)  :    250 ms
identical    : yes
first, last  : 204 4294967242
qsort        :   2105 ms
radix (asm)  :    319 ms
identical    : yes
first, last  : 204 4294967242
```

The radix sort is about 7× faster than `qsort`. Part of `qsort`'s cost is the call to the comparison function for each of its ~2.3 × 10⁸ comparisons (n log₂ n ≈ 10⁷ × 23), and part is mispredicted comparison branches; the radix sort performs 4 passes of predictable, sequential work per key. Run-to-run variation of 20 % comes from the shared test machine; the ratio is stable. A C++ `std::sort` (inlined comparisons) would be roughly 2–3× faster than `qsort`, and still well behind radix sort for this key type.
:::

## Five books, one chapter

:::merge
all: First the right algorithm, then the right layout in memory, then the instructions.
cod | develops a complete sorting program from C to RISC-V, register by register. It is the best model for writing a longer routine in an orderly way.
hyde | adds the bit-level tools: counting, searching and sets of bits.
differ: Textbooks count comparisons. On today's processors cache misses and mispredictions decide, so the winner for 30 elements isn't the winner for 30 million.
:::

**Further reading on this topic**

:::books
hackers | Chapters 5, 11 and 14 | Bit counting, integer functions and CRCs in depth
perfbook | Chapters 8 and 10 | Data layouts and branch-free search, measured
:::
