---
title: "Bit Algorithms in Depth"
part: Part VII · The Complete Picture
focus: ★★ Deeper
time: 7 h
tag: Averages without overflow, matrices turned with nine instructions, curves that fill a square, and chess queens counted in a register.
first: 1,2
summary: Algorithms that treat a register as a set, a matrix or a path. Averages and bounds that can't overflow; delta swaps, bit reversal and the transposition of an 8×8 bit matrix; gathering and scattering bits with pext and pdep; Morton order and Hilbert's curve, and why neighbours in the plane should be neighbours in memory; walking through all subsets, and through all subsets of one size. Project - count the solutions of the n-queens problem with three bit masks.
---

Module 8 taught the single bit operations. Here they become algorithms. A 64-bit register is 64 yes/no answers that you can change all at once: a set, a small matrix, or a row of a chessboard. These techniques are short, fast and good fun.

:::start
plain: Think of a register as a row of 64 light switches with one lever for the whole row. If you can say what you want for *all* switches at once, one pull is enough. This module collects the clever levers.
can: calculate an average that never overflows
can: move many bits to new places with a few operations
can: explain why a Morton or Hilbert order is kind to the cache
can: run through all subsets of a set without a table
words: mask, SIMD, cache line, throughput, two's complement
:::

## 43.1 Sums that don't fit, and averages that do

The average of two large unsigned numbers is easy to get wrong: `(a + b) / 2` overflows, although the result would fit. A famous binary search in a standard library had this bug for nine years.

Look at the bits instead. Where both numbers have a 1, the sum has a 2: that is `a & b`, once for each number. Where only one has a 1, the sum has a 1: that is `a ^ b`. So

**a + b = 2·(a & b) + (a ^ b)**, and the average is **(a & b) + ((a ^ b) >> 1)**.

No intermediate result is larger than the larger number. The same identity with `|` gives the average rounded *up*: (a | b) − ((a ^ b) >> 1). It works on many small numbers packed into one register, too. Then the shifted part needs a mask, so that no bit falls into the neighbour's field.

:::exercise An average that can't overflow
Write `unsigned long avg(unsigned long a, unsigned long b)`, rounded down, for *all* values. The starter forgets the carry.
:::hint
Use the identity. Or: after the `add`, the lost 65th bit is in the carry flag, and one instruction shifts it back in.
:::
```asm starter
    .intel_syntax noprefix
    .text
    .globl avg
avg:
    lea rax, [rdi + rsi]
    shr rax
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl avg
avg:
    mov rax, rdi
    and rax, rsi                         # where both have a 1
    xor rdi, rsi                         # where only one has a 1
    shr rdi
    add rax, rdi
    ret
```
```c tests
unsigned long avg(unsigned long a, unsigned long b);
int main(void) {
    CHECK_UINT(avg(4, 8), 6);
    CHECK_UINT(avg(3, 4), 3);
    CHECK_UINT(avg(~0UL, ~0UL), ~0UL);
    CHECK_UINT(avg(~0UL, 1), 1UL << 63);
    CHECK_UINT(avg(1UL << 63, 1UL << 63), 1UL << 63);
    int bad = 0;
    for (unsigned long a = 0; a < 200; a++) for (unsigned long b = 0; b < 200; b++) bad += avg(a, b) != (a + b) / 2;
    CHECK_INT(bad, 0);
    return CM_DONE();
}
```
- **L5–L6** The common ones count fully.
- **L7–L8** The single ones count half.
- **L9** This addition can't overflow, because the result lies between a and b.
- There is a shorter x86 way: `lea` can't do it, but `mov rax, rdi; add rax, rsi; rcr rax, 1` rotates the carry back in at the top. The version above also works on RISC-V, which has no carry flag, and in SIMD registers.
:::

:::quiz single
Eight unsigned bytes are packed in `a`, and eight in `b`. Which formula averages all eight pairs at once?
- [ ] `(a & b) + ((a ^ b) >> 1)`
- [x] `(a & b) + (((a ^ b) >> 1) & 0x7F7F…7F)`
- [ ] `(a + b) >> 1`
- [ ] `(a | b) & 0x7F7F…7F`
> The shift moves the lowest bit of every byte into the top of the neighbour below. The mask removes these immigrants. Afterwards each sum stays within its byte.
:::

## 43.2 Moving many bits: the delta swap

To exchange two groups of bits that lie d places apart, you need no loop:

**t = (x ^ (x >> d)) & m**, then **x = x ^ t ^ (t << d)**

The mask m marks the lower partner of every pair. `t` holds a 1 exactly where the partners differ, and only there does something have to change. It is the classic exchange with XOR, done for many pairs at once.

Bit reversal is five or six of them: exchange neighbours, then pairs, then groups of four, and so on. The same three steps with other distances turn an 8×8 matrix of bits: rows become columns. Graphics fonts, LED displays and "bit-sliced" encryption need this.

:::exercise Turn a bit matrix
Byte 0 of x is row 0, and bit 0 of each byte is column 0. So the element (row r, column c) is bit 8r + c. Write `unsigned long transpose8(unsigned long x)`. Three delta swaps are enough: distance 7 with mask `0x00AA00AA00AA00AA`, distance 14 with `0x0000CCCC0000CCCC`, distance 28 with `0x00000000F0F0F0F0`. The starter stops after two.
:::hint
Copy the pattern of the second step. For each step: copy, shift right, xor, and; then xor t, shift t left, xor.
:::
```asm starter
    .intel_syntax noprefix
    .text
.macro DSWAP d, m
    movabs rdx, \m
    mov rcx, rax
    shr rcx, \d
    xor rcx, rax
    and rcx, rdx
    xor rax, rcx
    shl rcx, \d
    xor rax, rcx
.endm
    .globl transpose8
transpose8:
    mov rax, rdi
    DSWAP 7,  0x00AA00AA00AA00AA
    DSWAP 14, 0x0000CCCC0000CCCC
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
.macro DSWAP d, m
    movabs rdx, \m
    mov rcx, rax
    shr rcx, \d
    xor rcx, rax                         # where do the partners differ?
    and rcx, rdx                         # only the chosen pairs
    xor rax, rcx                         # change the lower partner
    shl rcx, \d
    xor rax, rcx                         # and the upper one
.endm
    .globl transpose8
transpose8:
    mov rax, rdi
    DSWAP 7,  0x00AA00AA00AA00AA         # inside 2x2 blocks
    DSWAP 14, 0x0000CCCC0000CCCC         # 2x2 blocks inside 4x4 blocks
    DSWAP 28, 0x00000000F0F0F0F0         # 4x4 blocks
    ret
```
```c tests
unsigned long transpose8(unsigned long x);
static unsigned long slow(unsigned long x) {
    unsigned long y = 0;
    for (int r = 0; r < 8; r++) for (int c = 0; c < 8; c++) y |= (x >> (8 * r + c) & 1) << (8 * c + r);
    return y;
}
int main(void) {
    CHECK_UINT(transpose8(0xFF), 0x0101010101010101UL);              /* a full row becomes a full column */
    CHECK_UINT(transpose8(0x8040201008040201UL), 0x8040201008040201UL);   /* the diagonal stays */
    unsigned long x = 0x0123456789ABCDEFUL; int bad = 0;
    for (int i = 0; i < 1000; i++) { bad += transpose8(x) != slow(x); x = x * 6364136223846793005UL + 1442695040888963407UL; }
    CHECK_INT(bad, 0);
    return CM_DONE();
}
```
- **L3–L12** One macro for the whole trick: eight instructions, without a branch or a memory access.
- **L16** Element (0,1) is bit 1, and (1,0) is bit 8: seven places apart. That is where the 7 comes from.
- **L17–L18** Then the 2×2 blocks (distance 14 = 2·7), then the 4×4 blocks (28 = 4·7).
- The slow version in the test takes 64 steps. Always keep such a version, because it is obviously right.
:::

If the target positions follow no such pattern, BMI2 has two remarkable instructions. `pext` gathers the bits under a mask into the bottom of the result. `pdep` scatters the bottom bits to the places of a mask. With them the interleaving of the next section is one instruction for each coordinate. (On AMD processors before Zen 3 they were slow, so measure.)

:::quiz single
Reversing all the 64 bits of a register with delta swaps takes how many swaps?
- [ ] 64
- [ ] 32
- [x] 6
- [ ] 1
> The distances are 1, 2, 4, 8, 16 and 32, so log₂ 64 = 6 steps. On x86 `bswap` does the last three at once, and ARM64 has `rbit` for the whole job.
:::

## 43.3 Curves that keep neighbours together

An image is stored row by row. The pixel to the right is one step away, but the pixel *below* is a whole row away, on another cache line. If an algorithm moves in both directions, another numbering of the cells helps.

**Morton order** (or Z-order) mixes the bits of the coordinates: x₀ y₀ x₁ y₁ x₂ y₂ … Cells that are close in the plane mostly get close numbers. GPUs store textures in this way. It still has some long jumps. **Hilbert's curve** has none: consecutive numbers are always direct neighbours.

```c
#include <stdio.h>
#include <stdlib.h>
static int morton(int x, int y) {
    int d = 0;
    for (int i = 0; i < 3; i++) d |= (x >> i & 1) << 2 * i | (y >> i & 1) << (2 * i + 1);
    return d;
}
static int hilbert(int x, int y) {                 /* 8 x 8 cells */
    int d = 0;
    for (int s = 4; s > 0; s /= 2) {
        int rx = (x & s) > 0, ry = (y & s) > 0;
        d += s * s * ((3 * rx) ^ ry);              /* which quarter, in the order of the curve */
        if (!ry) {                                 /* turn the quarter */
            if (rx) { x = 7 - x; y = 7 - y; }
            int t = x; x = y; y = t;
        }
    }
    return d;
}
static int row(int x, int y) { return 8 * y + x; }
static void report(const char *name, int (*f)(int, int)) {
    int px[64], py[64], jump = 0, longest = 0, lines = 0;
    for (int y = 0; y < 8; y++) for (int x = 0; x < 8; x++) { px[f(x, y)] = x; py[f(x, y)] = y; }
    for (int d = 1; d < 64; d++) {
        int j = abs(px[d] - px[d - 1]) + abs(py[d] - py[d - 1]);
        jump += j; if (j > longest) longest = j;
    }
    for (int y = 0; y + 2 < 8; y++) for (int x = 0; x + 2 < 8; x++) {   /* 3 x 3 windows, 16 cells per cache line */
        int seen = 0;
        for (int k = 0; k < 9; k++) seen |= 1 << f(x + k % 3, y + k / 3) / 16;
        lines += __builtin_popcount(seen);
    }
    printf("%-8s average step %.2f, longest %2d, cache lines per 3x3 window %.2f\n", name, jump / 63.0, longest, lines / 36.0);
}
int main(void) {
    for (int y = 0; y < 8; y++) { for (int x = 0; x < 8; x++) printf("%3d", hilbert(x, y)); puts(""); }
    report("rows", row); report("Morton", morton); report("Hilbert", hilbert);
    return 0;
}
```

Follow the numbers in the table with your finger: 0, 1, 2, 3 … never lifts off the paper. Even in this tiny square, where a cache line holds two whole rows, both curves need fewer lines per window than the row order. In a large image a 3×3 window in row order always needs at least three lines, and the curves keep their good value, because they look the same at every size.

:::exercise Morton numbers without a loop
Write `unsigned int morton(unsigned int x, unsigned int y)` for 16-bit coordinates: bit i of x goes to bit 2i, and bit i of y to bit 2i + 1. Spread the bits in four steps: `v = (v | v << 8) & 0x00FF00FF`, then 4 with `0x0F0F0F0F`, 2 with `0x33333333`, 1 with `0x55555555`. The starter mixes up the two coordinates' places.
:::hint
Spread x and y in the same way. Then exactly one of them moves up by one place.
:::
```asm starter
    .intel_syntax noprefix
    .text
.macro SPREAD r, d, m
    mov ecx, \r
    shl ecx, \d
    or \r, ecx
    and \r, \m
.endm
    .globl morton
morton:
    SPREAD edi, 8, 0x00FF00FF
    SPREAD edi, 4, 0x0F0F0F0F
    SPREAD edi, 2, 0x33333333
    SPREAD edi, 1, 0x55555555
    SPREAD esi, 8, 0x00FF00FF
    SPREAD esi, 4, 0x0F0F0F0F
    SPREAD esi, 2, 0x33333333
    SPREAD esi, 1, 0x55555555
    lea eax, [rsi + 2*rdi]
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
.macro SPREAD r, d, m
    mov ecx, \r
    shl ecx, \d
    or \r, ecx                           # the bits, doubled
    and \r, \m                           # keep each one at its new place
.endm
    .globl morton
morton:
    SPREAD edi, 8, 0x00FF00FF
    SPREAD edi, 4, 0x0F0F0F0F
    SPREAD edi, 2, 0x33333333
    SPREAD edi, 1, 0x55555555
    SPREAD esi, 8, 0x00FF00FF
    SPREAD esi, 4, 0x0F0F0F0F
    SPREAD esi, 2, 0x33333333
    SPREAD esi, 1, 0x55555555
    lea eax, [rdi + 2*rsi]               # x at the even places, y at the odd ones
    ret
```
```c tests
unsigned int morton(unsigned int x, unsigned int y);
int main(void) {
    CHECK_UINT(morton(1, 0), 1);
    CHECK_UINT(morton(0, 1), 2);
    CHECK_UINT(morton(5, 3), 27);
    CHECK_UINT(morton(65535, 0), 0x55555555);
    CHECK_UINT(morton(65535, 65535), 0xFFFFFFFF);
    int bad = 0;
    for (unsigned x = 0; x < 300; x++) for (unsigned y = 0; y < 300; y += 7) {
        unsigned d = 0;
        for (int i = 0; i < 16; i++) d |= (x >> i & 1) << 2 * i | (y >> i & 1) << (2 * i + 1);
        bad += morton(x, y) != d;
    }
    CHECK_INT(bad, 0);
    return CM_DONE();
}
```
- **L3–L8** One step doubles the distances: first the halves separate, then the quarters, and at last single bits.
- **L11–L14** After four steps there is a gap after every bit.
- **L19** `lea` moves y up by one place and adds. The sum is an OR, because the bits never meet.
- With BMI2: `mov eax, 0x55555555; pdep edi, edi, eax`, and the same for y with `0xAAAAAAAA`.
:::

## 43.4 Walking through sets

Let the bits of a register say which elements belong to a set. Union, intersection and difference are single instructions. Three walks are worth remembering:

- **All elements:** take the lowest one with `tzcnt`, delete it with `x & (x − 1)`, until x is 0.
- **All subsets of m:** `s = (s − 1) & m`, starting from s = m, down to 0. The subtraction borrows through the gaps, and the mask closes them again.
- **All sets with exactly k elements**, in ascending order: the exercise. R. W. Gosper found it in the 1970s.

```asm
    .intel_syntax noprefix
    .section .rodata
fmt:    .string "%d "
nl:     .string "\n"
    .text
    .globl main
main:
    push rbx
    mov ebx, 0b10110                     # the set {1, 2, 4}
1:  mov esi, ebx
    lea rdi, fmt[rip]
    xor eax, eax
    call printf@PLT
    test ebx, ebx                        # the empty set comes last
    jz 2f
    dec ebx
    and ebx, 0b10110                     # the next smaller subset
    jmp 1b
2:  lea rdi, nl[rip]
    xor eax, eax
    call printf@PLT
    xor eax, eax
    pop rbx
    ret
```

Three elements, eight subsets, and not one of them twice.

:::exercise The next set of the same size
Write `unsigned long next_same(unsigned long x)`: the next larger number with the same number of 1 bits (x is not 0, and the result fits). Example: 0b0110 → 0b1001. The recipe: the lowest block of ones moves its top bit up by one place, and the rest of the block falls down to the bottom.
:::hint
low = x & −x; r = x + low moves the top bit up. x ^ r shows the changed block. Shift it down to the bottom, and by 2 further, because two of its ones are already used.
:::
```asm starter
    .intel_syntax noprefix
    .text
    .globl next_same
next_same:
    mov rdx, rdi
    neg rdx
    and rdx, rdi
    lea rax, [rdi + rdx]
    mov rsi, rdi
    xor rsi, rax
    bsf rcx, rdi
    shr rsi, cl
    or rax, rsi
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl next_same
next_same:
    mov rdx, rdi
    neg rdx
    and rdx, rdi                         # the lowest one
    lea rax, [rdi + rdx]                 # the carry runs through the block
    mov rsi, rdi
    xor rsi, rax                         # the block, and one bit more
    bsf rcx, rdi
    shr rsi, cl                          # down to the bottom ...
    shr rsi, 2                           # ... without the two that are used up
    or rax, rsi
    ret
```
```c tests
unsigned long next_same(unsigned long x);
int main(void) {
    CHECK_UINT(next_same(6), 9);
    CHECK_UINT(next_same(1), 2);
    CHECK_UINT(next_same(7), 11);
    CHECK_UINT(next_same(0xF0), 0x107);
    int n = 0, bad = 0;
    for (unsigned long x = 31; x < 1UL << 20; x = next_same(x)) { n++; bad += __builtin_popcountl(x) != 5; if (n > 20000) break; }
    CHECK_INT(n, 15504);                       /* 20 choose 5 */
    CHECK_INT(bad, 0);
    return CM_DONE();
}
```
- **L5–L7** `x & −x`: the lowest one alone (section 8.7).
- **L8** Adding it clears the block and sets the next bit above. With 0110: 0110 + 0010 = 1000.
- **L9–L10** The difference 1110 covers the old block and the new bit: one 1 more than the block had.
- **L11–L13** The block had k ones. One moved up, so k − 1 belong at the bottom. The difference has k + 1, so 2 are too many.
- The count in the test is the binomial coefficient: every set appeared exactly once.
:::

:::quiz multi
Which statements about `s = (s − 1) & m` are right?
- [x] It visits the subsets of m in descending order
- [x] For a set m with k elements there are 2ᵏ subsets, including the empty one
- [ ] It also visits numbers with bits outside m
- [x] After s = 0 it would start again at m
> 0 − 1 is all ones, and the mask turns that into m. So test for 0 *before* the step, or the loop never ends.
:::

## This module on one page

- a + b = 2·(a & b) + (a ^ b). Averages follow from it without overflow.
- Delta swap: t = (x ^ x >> d) & m; x ^= t ^ (t << d).
- `pext` gathers, `pdep` scatters.
- Morton: mix the bits of the coordinates. Hilbert: neighbours always stay neighbours.
- Subsets: s = (s − 1) & m. Same size: Gosper's step.

| Symptom | Likely cause |
|---|---|
| Averages of large numbers are tiny | the carry of a + b was lost |
| Packed fields influence each other | a mask is missing after a shift |
| A shift by `cl` does nothing | the count was 64: only the lower 6 bits count |
| The subset loop never ends | it goes on after the empty set |

## Challenge questions

1. **Bounds.** x lies between a and b, and y between c and d (all unsigned). What can you say about x + y, and about x & y, without trying everything?

:::answer Answer
For the sum: if b + d doesn't overflow, or if a + c already overflows, the range is a + c to b + d (modulo 2⁶⁴). If only the upper end overflows, the results can be *anything* from 0 to 2⁶⁴ − 1, as far as one interval can tell. For `and`, the upper bound is min(b, d), which isn't always reached, and the lower bound is 0 or better. The exact bounds need a loop over the bits from the top: at each place you test whether a change there gives more freedom below. Compilers calculate such ranges all the time, to remove comparisons that always have the same result.
:::

2. **Cheap division test.** How do you find out whether an unsigned 64-bit x is divisible by 5, without a division?

:::answer Answer
Multiply by the inverse of 5 modulo 2⁶⁴, `0xCCCCCCCCCCCCCCCD`, and compare: x is divisible by 5 exactly if the product is ≤ `0x3333333333333333` = ⌊(2⁶⁴ − 1)/5⌋. The reason: multiplication by an odd number is a permutation of all the 64-bit values. The multiples 0, 5, 10, … land exactly on 0, 1, 2, …, that is, on the smallest values, so all the others must land above. gcc does this for `x % 5 == 0`, as you can check with the *Compiler output* button.
:::

## Plan your project: counting queens

Place n queens on an n×n board so that no two attack each other. How many ways are there? Count them with bit masks and one recursive function in assembly.

**Design decisions**

- *One queen per row.* Then a row needs only "which columns are still free?", and that is one mask.
- *Three sets.* Occupied columns, and the two diagonals. From row to row the diagonals move by one place: one to the left, one to the right.
- *The free places*: `all & ~(cols | left | right)`. Take the lowest, try it, delete it.
- *The end*: when `cols == all`, all the rows are filled.

**Milestones**: (1) a C version; (2) the free mask in assembly; (3) the recursion with saved registers; (4) check: n = 6 gives 4, n = 8 gives 92; (5) measure n = 12.

**Extensions**: use the left-right symmetry and halve the work; give each first-row column to its own thread (section 41.3); replace the recursion with your own stack.

:::answer Full solution with line-by-line explanation
```asm
    .intel_syntax noprefix
    .section .rodata
fmt:    .string "%2d queens: %ld\n"
    .text
# long count(edi = cols, esi = left diagonals, edx = right diagonals); r12d = all columns
count:
    cmp edi, r12d
    jne 1f
    mov eax, 1                           # every row has its queen
    ret
1:  push rbx
    push rbp
    push r13
    push r14
    push r15
    mov r13d, edi
    mov r14d, esi
    mov r15d, edx
    xor ebp, ebp                         # solutions found from here on
    mov ebx, edi
    or ebx, esi
    or ebx, edx
    not ebx
    and ebx, r12d                        # the free columns of this row
    jz 3f
2:  mov eax, ebx
    neg eax
    and eax, ebx                         # the lowest free column
    xor ebx, eax                         # tick it off
    lea edi, [r13 + rax]
    lea esi, [r14 + rax]
    add esi, esi                         # this diagonal moves to the left
    lea edx, [r15 + rax]
    shr edx                              # and this one to the right
    call count
    add rbp, rax
    test ebx, ebx
    jnz 2b
3:  mov rax, rbp
    pop r15
    pop r14
    pop r13
    pop rbp
    pop rbx
    ret
    .globl main
main:
    push rbx
    push r12
    sub rsp, 8
    mov ebx, 4
1:  mov ecx, ebx
    mov r12d, 1
    shl r12d, cl
    dec r12d                             # n ones
    xor edi, edi
    xor esi, esi
    xor edx, edx
    call count
    lea rdi, fmt[rip]
    mov esi, ebx
    mov rdx, rax
    xor eax, eax
    call printf@PLT
    inc ebx
    cmp ebx, 12
    jbe 1b
    xor eax, eax
    add rsp, 8
    pop r12
    pop rbx
    ret
```

- **L6–L10** The test for the end comes before anything is saved, because most calls at the bottom need nothing more.
- **L11–L18** The three sets have to survive the recursive call, so they move to callee-saved registers. `r12` holds the constant "all columns" for the whole recursion.
- **L20–L24** Four instructions find *all* the free places of the row at once.
- **L26–L29** Take the lowest place and tick it off.
- **L30–L34** The sets for the next row. Adding is the same as OR here, because the place was free. Bits that leave the board on the left are removed by the `and` in L24.
- **L35** `count` is called only by our own code. Inside it no C function is called, so the alignment of the stack doesn't matter there.
- 12 queens have 14,200 solutions. A version with an n×n array and loops over the diagonals needs many times longer.
:::

## Twenty books, one chapter

:::merge
all: A register is a set of 64 answers. Ask one question of all of them, not 64 questions.
hackers | is the source of nearly every topic here: averages, bounds, transposition, Hilbert's curve and many more, always with the reasoning.
hyde | explains the same operations at a slower pace, with bit fields and packed data as the use.
csapp | proves the identities of two's complement on which the tricks rest, and its "data lab" trains them.
agner | tells you what each of these instructions costs, and warns about `pext` and `pdep` on older AMD processors.
yurichev | shows how the tricks look when a compiler has used them, so that you recognise them again.
differ: Warren looks for the smallest number of instructions on an ideal machine. Agner Fog measures real ones, where three parallel operations beat two that wait for each other. Use Warren for ideas and Fog for the choice.
:::
