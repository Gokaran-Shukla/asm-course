---
title: "How Hardware Does Arithmetic, and How Numbers Become Text"
part: Part VII · The Complete Picture
focus: ★★ Deeper
time: 8 h
tag: Multiply, divide and round the way the circuits do, then print a floating-point number without a library.
first: 1,2,3,5
summary: The algorithms behind mul, div and the floating-point unit, and the conversions between numbers and text. Shift-and-add multiplication and its fast variants; restoring division and why it is slow; floating-point addition and multiplication step by step with rounding; decimal arithmetic in BCD, with a carry trick that adds eight digits at once; the x87 unit and its BCD store; printing and reading floating-point numbers, and why 17 digits are needed. Project - print a double in decimal without the C library.
---

`mul`, `div` and `addsd` are single instructions to you. Inside, each one is a small algorithm, and most of them are the methods you learned in primary school, in base 2. Knowing them explains the timings of Module 20, and it lets you work on processors that lack the instruction.

:::start
plain: Do you remember long multiplication on squared paper? One row for each digit, each row shifted by one place, then add up the rows. In binary it is easier still, because every row is either zero or a copy of the first number. The hardware does exactly this.
can: multiply and divide with nothing but shifts, adds and comparisons
can: walk through a floating-point multiplication by hand, including the rounding
can: turn numbers into decimal text and back
words: two's complement, carry flag, ulp, NaN, latency, SWAR, fixed-point
:::

## 34.1 Multiplication: shift and add

13 × 11 in binary is 1101 × 1011. For each 1 in the second number, write down the first one, shifted to that place:

```text
      1101          13
    x 1011          11
    ------
      1101          13 << 0
     1101           13 << 1
    0000             (bit 2 is 0)
   1101             13 << 3
   --------
   10001111         143
```

As a loop: look at the lowest bit of the multiplier; if it is 1, add; shift the multiplicand left and the multiplier right; stop when the multiplier is zero.

A 64-bit loop would take 64 steps, yet `imul` takes 3 cycles. The hardware prepares all the rows at the same time (64 × 64 AND gates) and adds them in a tree. The trick is the **carry-save adder**: a row of full adders takes *three* numbers and returns *two*, without passing any carry along. Repeating it reduces 64 rows to 2 in about ten layers. Only the last addition needs a real adder with carries.

:::exercise Multiply without mul
Write `mul64` in RISC-V: `a0` × `a1`, low 64 bits, without any multiplication instruction. (Small RISC-V cores without the M extension do this in software.)
:::hint
Collect the result in `t0`. `andi t1, a1, 1` tests the lowest bit of the multiplier.
:::
```riscv starter
    .globl mul64
    .text
mul64:
    li t0, 0
1:  andi t1, a1, 1
    beqz t1, 2f
    add t0, t0, a0
2:  slli a0, a0, 1
    srai a1, a1, 1
    bnez a1, 1b
    mv a0, t0
    ret
```
```riscv solution
    .globl mul64
    .text
mul64:
    li t0, 0                # the sum of the rows
1:  andi t1, a1, 1
    beqz t1, 2f             # this row is zero
    add t0, t0, a0
2:  slli a0, a0, 1          # the next row stands one place further left
    srli a1, a1, 1          # the next bit of the multiplier
    bnez a1, 1b
    mv a0, t0
    ret
```
```riscv tests
    .globl tests
    .text
tests:
    addi sp, sp, -16
    sd ra, 8(sp)
    li a0, 13
    li a1, 11
    call mul64
    CHECK_EQ a0, 143, "13 * 11"
    li a0, 5
    li a1, 0
    call mul64
    CHECK_EQ a0, 0, "5 * 0"
    li a0, 123456789
    li a1, 1000000
    call mul64
    CHECK_EQ a0, 123456789000000, "123456789 * 1000000"
    li a0, 7
    li a1, -3
    call mul64
    CHECK_EQ a0, -21, "7 * -3"
    ld ra, 8(sp)
    addi sp, sp, 16
    ret
```
- **L5–L7** One row of the scheme: add it, or skip it.
- **L9** A *logical* shift. The starter's arithmetic shift copies the sign bit, so a negative multiplier never becomes 0, and the loop never ends.
- For negative numbers no special case is needed: the low 64 bits are the same for signed and unsigned. That is why RISC-V has a single `mul`, but separate `mulh` and `mulhu`.
:::

## 34.2 Division: guess, subtract, repeat

Long division is harder, because each step depends on the one before. In base 2, at least the guessing is easy: a digit is 0 or 1.

1. Shift the remainder left by one, and bring down the next bit of the dividend.
2. If the remainder is at least as large as the divisor, subtract it, and the quotient digit is 1. Otherwise the digit is 0.
3. Repeat for all 64 bits.

There is no tree here, since step k needs the remainder of step k − 1. Real dividers produce 2 to 4 bits per step with a table of guesses (the *SRT* method), and so they still need 10 to 40 cycles. A famous mistake in such a table was the Pentium bug of 1994.

This also explains why compilers go to such lengths to replace division by multiplication (section 18.3).

:::exercise Divide without div
Write `unsigned long udivmod(unsigned long n, unsigned long d, unsigned long *rem)` in x86-64: return n / d and store the remainder, without `div`. Assume 0 < d < 2⁶³.
:::hint
`shl rdi, 1` moves the top bit of n into CF, and `rcl rax, 1` rotates CF into the remainder. The free lowest bit of `rdi` can collect the quotient digits.
:::
```asm starter
    .intel_syntax noprefix
    .text
    .globl udivmod
udivmod:
    xor eax, eax
    mov ecx, 64
1:  shl rdi, 1
    rcl rax, 1
    cmp rax, rsi
    jbe 2f
    sub rax, rsi
    inc rdi
2:  dec ecx
    jnz 1b
    mov qword ptr [rdx], rax
    mov rax, rdi
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl udivmod
udivmod:
    xor eax, eax                # the remainder
    mov ecx, 64                 # one step for each bit
1:  shl rdi, 1                  # the top bit of n goes to CF ...
    rcl rax, 1                  # ... and into the remainder
    cmp rax, rsi
    jb 2f                       # the divisor doesn't fit: digit 0
    sub rax, rsi
    inc rdi                     # digit 1, in the bit that has just become free
2:  dec ecx
    jnz 1b
    mov qword ptr [rdx], rax
    mov rax, rdi                # 64 shifts later, rdi holds only quotient digits
    ret
```
```c tests
unsigned long udivmod(unsigned long n, unsigned long d, unsigned long *rem);
int main(void) {
    unsigned long r;
    CHECK_UINT(udivmod(100, 7, &r), 14); CHECK_UINT(r, 2);
    CHECK_UINT(udivmod(100, 10, &r), 10); CHECK_UINT(r, 0);
    CHECK_UINT(udivmod(3, 5, &r), 0); CHECK_UINT(r, 3);
    CHECK_UINT(udivmod(~0UL, 1, &r), ~0UL); CHECK_UINT(r, 0);
    CHECK_UINT(udivmod(~0UL, 1000003, &r), ~0UL / 1000003); CHECK_UINT(r, ~0UL % 1000003);
    return CM_DONE();
}
```
- **L7–L8** Two instructions bring down the next digit. The carry flag carries the bit from one register to the other.
- **L10** *Below*, not "below or equal": if the divisor fits exactly, the digit is 1. The starter lost this case, so 100 / 10 came out wrong.
- **L12** Dividend and quotient share one register: a bit leaves at the top, and a digit enters at the bottom. Old hardware dividers were built in this way to save a register.
:::

## 34.3 Inside the floating-point unit

A floating-point **multiplication** takes four simple steps. For normal numbers (−1)^s × 1.f × 2^e:

1. The sign is the XOR of the signs.
2. Add the exponents (and subtract the bias once, since it is in there twice).
3. Multiply the significands `1.f` as integers. The product lies between 1 and 4.
4. If it is 2 or more, shift right by one and add 1 to the exponent. Then round to the nearest, and to even in a tie.

An **addition** is harder, which surprises most people. The numbers first have to be lined up: shift the smaller one right until the exponents agree. Then add or subtract, look for the new leading 1 (after a subtraction it can be anywhere), shift back, and round. That is why addition and multiplication cost the same 4 cycles.

To round correctly you don't need all the bits that were shifted out. Three are enough: the first one lost (**guard**), the next (**round**), and the OR of all the others (**sticky**). They answer the only question that matters: is the lost part less than half, exactly half, or more?

:::exercise Multiply two floats with integers
Complete `uint32_t soft_mul(uint32_t a, uint32_t b)` in C: multiply two `float`s given as bit patterns. Both are normal numbers, and so is the result. The starter cuts off instead of rounding.
:::hint
The product of two 24-bit significands has 47 or 48 bits. You keep 24. Let `shift` be 23 or 24, look at the `shift` bits that you drop, and compare them with half = 1 << (shift − 1).
:::
```c starter
uint32_t soft_mul(uint32_t a, uint32_t b) {
    uint32_t sign = (a ^ b) & 0x80000000u;
    int e = (int)(a >> 23 & 255) + (int)(b >> 23 & 255) - 127;
    uint64_t p = (uint64_t)((a & 0x7fffff) | 0x800000) * ((b & 0x7fffff) | 0x800000);
    int shift = p >> 47 ? 24 : 23;
    if (shift == 24) e++;
    uint32_t m = (uint32_t)(p >> shift);
    return sign | (uint32_t)e << 23 | (m & 0x7fffff);
}
```
```c solution
uint32_t soft_mul(uint32_t a, uint32_t b) {
    uint32_t sign = (a ^ b) & 0x80000000u;                       // 1. the sign
    int e = (int)(a >> 23 & 255) + (int)(b >> 23 & 255) - 127;   // 2. the exponents
    uint64_t p = (uint64_t)((a & 0x7fffff) | 0x800000) * ((b & 0x7fffff) | 0x800000);   // 3. 1.f * 1.g
    int shift = p >> 47 ? 24 : 23;                               // 4. is it 2 or more?
    if (shift == 24) e++;
    uint32_t m = (uint32_t)(p >> shift);                         // the 24 bits that we keep
    uint64_t lost = p & ((1ull << shift) - 1), half = 1ull << (shift - 1);
    if (lost > half || (lost == half && (m & 1))) m++;           // round to nearest, ties to even
    if (m >> 24) { m >>= 1; e++; }                               // 1.111...1 rounded up to 10.0
    return sign | (uint32_t)e << 23 | (m & 0x7fffff);
}
```
```c tests
static uint32_t bits_of(float f) { uint32_t u; memcpy(&u, &f, 4); return u; }
int main(void) {
    CHECK_HEX(soft_mul(bits_of(1.5f), bits_of(2.0f)), bits_of(3.0f));
    CHECK_HEX(soft_mul(bits_of(-0.1f), bits_of(0.3f)), bits_of(-0.1f * 0.3f));
    CHECK_HEX(soft_mul(0x3fffffff, 0x3f800001), bits_of(1.99999988f * 1.00000012f));
    long bad = 0;
    uint32_t s = 1;
    for (int i = 0; i < 200000; i++) {
        s = s * 1664525u + 1013904223u; uint32_t a = (s >> 1 & 0x807fffff) | (100 + (s >> 25) % 50) << 23;
        s = s * 1664525u + 1013904223u; uint32_t b = (s & 0x807fffff) | (100 + (s >> 24) % 50) << 23;
        float x, y; memcpy(&x, &a, 4); memcpy(&y, &b, 4);
        volatile float z = x * y;
        bad += soft_mul(a, b) != bits_of(z);
    }
    CHECK_INT(bad, 0);
    return CM_DONE();
}
```
- **L2** Signs need no arithmetic: different signs give a 1.
- **L3** Each stored exponent contains the bias of 127, so the sum contains it twice.
- **L4** The leading 1 isn't stored. It has to be put back before multiplying.
- **L8–L9** `lost` contains guard, round and sticky bits in one number. The tie goes to the even neighbour, so errors don't drift in one direction.
- **L10** Rounding up can create a new digit, as 9.99 becomes 10.0. The hardware needs this last step too.
- The test compares 200,000 products with your processor's own multiplier, bit by bit.
:::

## 34.4 Decimal arithmetic: exact cents

Some numbers must be exact in decimal: money, meter readings, tax. One old solution is **BCD** (binary-coded decimal): each hexadecimal digit holds one decimal digit, so `0x1995` *means* 1995. It is easy to print, because every digit is already separate.

But adding needs care: 0x38 + 0x45 = 0x7D, and `D` isn't a decimal digit. The correction is to add 6 wherever a digit goes above 9, because 6 is the gap between ten and sixteen. Early x86 processors had special instructions for it (`daa`), and they no longer exist in 64-bit mode. A trick does all digits at once:

1. Add 6 to *every* digit in advance. Now a decimal carry produces a real hexadecimal carry.
2. Add the second number.
3. Find the digits that did *not* carry, and take their 6 away again.

:::exercise Add eight decimal digits at once
Write `unsigned long bcd_add(unsigned long a, unsigned long b)` in x86-64: a and b hold up to eight BCD digits each. The result can have nine.
:::hint
Let t = a + 0x66666666 and s = t + b. The carries into each position are `t ^ b ^ s`. Bits 4, 8, … 32 tell which digits carried. For each digit without a carry subtract 6: with n = ~carries & 0x111111110, that is (n >> 2) + (n >> 3).
:::
```asm starter
    .intel_syntax noprefix
    .text
    .globl bcd_add
bcd_add:
    mov ecx, 0x66666666
    lea rax, [rdi + rcx]
    add rax, rsi
    sub rax, rcx
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl bcd_add
bcd_add:
    mov ecx, 0x66666666
    lea rdx, [rdi + rcx]        # t = a with 6 added to every digit
    lea rax, [rdx + rsi]        # s = t + b
    xor rdx, rsi
    xor rdx, rax                # a 1 wherever a carry came in
    not rdx
    movabs rcx, 0x111111110
    and rdx, rcx                # n: digits that did NOT carry
    mov rcx, rdx
    shr rdx, 2                  # 4 ...
    shr rcx, 3                  # ... + 2 = 6 in each of those digits
    add rdx, rcx
    sub rax, rdx                # take the unused sixes back
    ret
```
```c tests
unsigned long bcd_add(unsigned long a, unsigned long b);
int main(void) {
    CHECK_HEX(bcd_add(0x38, 0x45), 0x83);
    CHECK_HEX(bcd_add(0x1995, 0x30), 0x2025);
    CHECK_HEX(bcd_add(0x11111111, 0x22222222), 0x33333333);
    CHECK_HEX(bcd_add(0x99999999, 0x1), 0x100000000);
    CHECK_HEX(bcd_add(0x12345678, 0x87654321), 0x99999999);
    return CM_DONE();
}
```
- **L5–L6** No digit overflows here, since 9 + 6 = 15.
- **L8–L9** In every column, sum = t XOR b XOR carry-in. So XORing the three uncovers the carry-in (section 33.2).
- **L10–L12** The carry *out of* a digit is the carry *into* the next one, four bits further up.
- **L14–L17** From a 1 at bit 4k + 4, the two shifts make 4 and 2 in digit k, together 6.
- The starter took back all the sixes, including the ones that were needed. It is right only if every digit carries.
:::

:::quiz multi
Which statements about decimal formats are true?
- [x] 0.10 can be stored exactly in decimal, but not in a `double`
- [x] BCD needs more bits than binary for the same range
- [ ] BCD addition is a single x86-64 instruction
- [x] Counting in whole cents as a 64-bit integer is exact as well
> 64-bit mode dropped the BCD instructions. For most programs, integers that count cents are the simplest exact solution.
:::

## 34.5 From bits to text, and back

An integer becomes text by repeated division by 10 (Module 13). A floating-point number needs a decision first: how many digits?

- **17 significant digits** always identify a `double` uniquely, so writing 17 and reading them back returns the same number. But 0.1 then prints as 0.10000000000000001.
- **15 digits** always survive the other way round: decimal to `double` and back.
- **The shortest text that reads back exactly** is what Python and JavaScript print. Finding it fast is a research subject of its own (the algorithms are called Grisu, Ryū and Dragonbox).

For a fixed number of places, there is an easy way for numbers that aren't too large: multiply by 10⁶, round to an integer, and print the integer with a point before the last six digits. The project does this. It is exact enough as long as x · 10⁶ stays below 2⁵³.

**Reading** has the same trap in reverse. "0.1" is 1 / 10, and both are exact integers, so *one* division gives the correctly rounded result. Multiplying by 0.1 repeatedly rounds every time, and the errors add up. Good parsers collect all the digits in one integer, and then scale once.

**The x87 relic.** The old floating-point unit works with a stack of 80-bit registers, `st(0)` to `st(7)`. It has an instruction that converts a number to 18 BCD digits by itself: `fbstp`. It is slow, but it makes a charming demonstration:

```asm
    .intel_syntax noprefix
    .data
n:      .quad 1234567890123
        .bss
bcd:    .zero 16
    .section .rodata
fmt:    .asciz "%016lx\n"
    .text
    .globl main
main:
    sub rsp, 8
    fild qword ptr [rip + n]         # push the integer on the x87 stack
    fbstp tbyte ptr [rip + bcd]      # pop it as 18 packed decimal digits
    mov rsi, qword ptr [rip + bcd]   # printed as HEX, the digits read as decimal
    lea rdi, [rip + fmt]
    xor eax, eax
    call printf@PLT
    xor eax, eax
    add rsp, 8
    ret
```

You'll still meet the x87 where 80-bit precision is wanted: `long double` on Linux x86-64 is computed there.

:::quiz single
A program writes a `double` with `%.6f`, and another one reads it. The values differ slightly. What is the best fix?
- [ ] Use `%.15f`
- [x] Write 17 significant digits (`%.17g`), or the hexadecimal form `%a`
- [ ] Use `float`
- [ ] Round both to 6 places
> What counts is the number of *significant* digits. `%.15f` gives 15 places after the point, which is far too few for 1e-12. `%a` writes the exact bits.
:::

## This module on one page

- Multiplication: one shifted row per 1 bit, added in a tree. Fast.
- Division: shift, compare, subtract, one digit at a time. Slow, because each step waits for the last.
- Floating-point multiply: XOR the signs, add the exponents, multiply the significands, normalise, round.
- Rounding needs only "less than, equal to, or more than half".
- BCD: one decimal digit in each hexadecimal digit. Add 6 to correct.
- 17 digits identify a double. Scale once, not repeatedly.

| Mistake | Remedy |
|---|---|
| Rounding by adding 0.5 for negative numbers | handle the sign first |
| Forgetting that rounding can carry into the exponent | normalise again |
| Comparing printed numbers as text | compare the values, with a tolerance |
| Money in `double` | integers that count cents |

## Challenge questions

1. **Booth's idea.** Multiplying by 62 (`111110`) needs five additions with shift-and-add. Find a way with two operations, and say how a multiplier can use it.

:::answer Answer
62 = 64 − 2, so x · 62 = (x << 6) − (x << 1): one subtraction. A run of ones from bit i to bit j equals 2^(j+1) − 2^i. Booth's method looks at pairs (or triples) of neighbouring bits, and replaces each run by one subtraction at its start and one addition behind its end. Hardware uses the version with triples (radix 4): it needs only half as many rows, each one of 0, ±x or ±2x, and all of these are just shifts and inversions. It also handles signed numbers without special cases.
:::

2. **Double rounding.** 80-bit x87 results are rounded twice: first to 64 bits of significand, then to 53 when stored. Why can this give a different answer from rounding once?

:::answer Answer
Take an exact result a tiny bit above the middle between two doubles. Rounding once gives the upper neighbour. But rounding to 64 bits first may remove the tiny bit, and leave a value *exactly* in the middle. The second rounding sees a tie and goes to the even neighbour, possibly the lower one. The two answers differ by one ulp. It is one of the reasons why x86-64 compilers use SSE, which rounds directly to the final format, and why old 32-bit programs sometimes gave results that differed between debug and release builds.
:::

## Plan your project: print a double without a library

Write `char *dtoa6(char *out, double x)` in x86-64: the decimal text of `x` with six digits after the point, like `printf("%.6f")`, for |x| below 10¹². Return a pointer to the terminating 0.

**Design decisions**

- *Sign*: remove the sign bit with integer instructions, and write `-` if it was set.
- *Scaling*: multiply once by 10⁶, add 0.5, and cut off. The result is the number of millionths.
- *Digits*: they come out backwards, so build them backwards, and insert the point after the sixth.
- *Zeros*: 0.05 must not print as `.05` or `0.5`. Always write at least seven digits.

**Milestones**: (1) integers with a point; (2) the sign; (3) numbers below 1; (4) a comparison with `printf` on a million random values.

**Extensions**: handle NaN and infinity; let the caller choose the number of places; write the reverse function.

:::answer Full solution with line-by-line explanation
```asm norun
    .intel_syntax noprefix
    .section .note.GNU-stack,"",@progbits
    .section .rodata
    .balign 8
million: .double 1000000.0
half:    .double 0.5
    .text
# char *dtoa6(char *out, double x): decimal text with 6 places, for |x| < 1e12
    .globl dtoa6
dtoa6:
    movq rax, xmm0
    btr rax, 63                     # take the sign bit off (into CF)
    movq xmm0, rax
    jnc 1f
    mov byte ptr [rdi], '-'
    inc rdi
1:  mulsd xmm0, qword ptr [rip + million]
    addsd xmm0, qword ptr [rip + half]
    cvttsd2si rax, xmm0             # millionths, rounded to an integer
    lea rsi, [rsp - 1]              # build the digits backwards in the red zone
    mov byte ptr [rsi], 0
    mov ecx, 10
    xor r8d, r8d                    # digits written
2:  cmp r8d, 6
    jne 3f
    dec rsi
    mov byte ptr [rsi], '.'         # after six digits comes the point
3:  xor edx, edx
    div rcx                         # rax = rest, rdx = next digit
    add dl, '0'
    dec rsi
    mov byte ptr [rsi], dl
    inc r8d
    cmp r8d, 7
    jb 2b                           # at least one digit before the point
    test rax, rax
    jnz 3b
4:  mov al, byte ptr [rsi]          # copy to out, with the final 0
    mov byte ptr [rdi], al
    inc rsi
    inc rdi
    test al, al
    jnz 4b
    lea rax, [rdi - 1]              # the end of the text
    ret
```

- **L11–L16** Read the bits as an integer. `btr` clears bit 63 and copies the old value to CF, so one instruction does two jobs.
- **L17–L19** Scale once, and round to the nearest integer. After this everything is exact integer arithmetic.
- **L20–L21** The text is built in the **red zone** below `rsp`, backwards from its end. That is allowed, because this function calls nobody (Module 10).
- **L24–L27** After six digits, write the point.
- **L28–L32** The classic step: divide by 10, and the remainder is the next digit.
- **L33–L37** Two conditions keep the loop going: fewer than seven digits, or something left to print. That produces the leading `0.` and the zeros behind it.
- **L38–L45** Copy the text forwards, including the final 0.

The test program prints a few values, then compares a million others with `printf`:

```text
0.000000
1.000000
-2.500000
3.141593
0.000001
0.000000
123456789.125000
-1000000.000000
compared with printf on 1000000 values: 0 differ by more than one in the last place
```

"By more than one in the last place" is an honest test. Our method rounds x · 10⁶ to a double first, so in rare ties the last digit can differ from `printf`, which works with the exact value.
:::

## Twenty books, one chapter

:::merge
all: The hardware does what you learned at school, in base 2, and rounds at the end.
cod | shows the circuits step by step: multiplier, divider, floating-point adder.
csapp | proves which algebraic laws survive in fixed-width arithmetic, and which don't.
hyde | adds the software side: decimal arithmetic, conversion to text and back, the x87.
differ: Patterson and Hennessy stop at the bits, Hyde begins where the bits have to become text. Merged, they give the full path from a pressed key to a multiplier and back to the screen, and that is this module.
:::
