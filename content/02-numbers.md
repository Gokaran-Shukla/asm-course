---
title: "Numbers in the Machine: Bits, Integers and Characters"
part: Part I · Foundations
focus: ★★★ Core
time: 10 h
summary: How processors represent data. Bits, bytes and the names of 16-, 32- and 64-bit quantities on each architecture; binary and hexadecimal by hand; unsigned integers and wrap-around arithmetic; two's complement, why it works and its asymmetric range; zero and sign extension (movzx, movsx, movsxd, the 32-bit zero-extension rule, sxtw, lw/lwu); carry versus overflow and the flags that report them; byte order (little- and big-endian, bswap); characters, ASCII tricks and UTF-8; a first look at floating point. Project - a no-libc x86-64 program that prints any 64-bit value in hexadecimal, binary, unsigned and signed decimal.
tag: Everything is bits. Learn how the same bits can be a positive number, a negative one, a letter or a colour.
first: 1,2,3,4,5,6,7
---

To the processor everything is bits. A register holding `0xFFFFFFFFFFFFFFFF` holds neither 18 446 744 073 709 551 615 nor −1: it holds 64 ones. Which *number* it is depends on the instructions you use on it: `ja` treats it as unsigned, `jg` as signed, `movsd` would treat a similar pattern as a floating-point number. In assembly there are no types, so **you** keep track of what each bit pattern means. This module gives you the tools to do it without mistakes.

:::start
plain: Think of a car's odometer that shows 99999 and then rolls over to 00000. Computer numbers work the same way: they have a fixed number of digits, and they wrap. Negative numbers are nothing more than the odometer turned backwards from zero.
can: convert between binary, hexadecimal and decimal by hand
can: explain why 255 and −1 can be the same byte
can: widen a small number to a bigger register without damaging it
words: hexadecimal, two's complement, sign extension, zero extension, carry flag, overflow flag, little-endian, big-endian, fixed-point
:::

## 2.1 Bits, bytes and words

A **bit** is 0 or 1. Eight bits make a **byte**, the smallest addressable unit of memory on all three of our architectures: every byte has its own address. Larger quantities have names that differ between architectures, which is a classic source of confusion:

| Size | x86-64 name | Intel directive / ptr | ARM64 name | RISC-V name | C type (Linux, 64-bit) |
|---|---|---|---|---|---|
| 8 bits | byte | `.byte` / `byte ptr` | byte | byte (`lb`, `sb`) | `char`, `int8_t` |
| 16 bits | word | `.word` (x86!) / `word ptr` | halfword | halfword (`lh`, `sh`) | `short`, `int16_t` |
| 32 bits | doubleword (dword) | `.long` / `dword ptr` | word | word (`lw`, `sw`) | `int`, `int32_t` |
| 64 bits | quadword (qword) | `.quad` / `qword ptr` | doubleword | doubleword (`ld`, `sd`) | `long`, pointers, `int64_t` |

x86 kept the 16-bit 8086's meaning of "word", so a "word" is 2 bytes on x86 but 4 bytes on ARM and RISC-V. Even the GNU assembler's `.word` directive changes size: 2 bytes when assembling for x86, 4 bytes for ARM64 and RISC-V. This course says "16-bit", "32-bit" and "64-bit" whenever there could be doubt.

**Hexadecimal** (base 16, digits 0–9 and a–f) is the natural way to write bit patterns, because each hex digit is exactly 4 bits. To convert, group the bits in fours from the right:

```text
binary   1011 0110 0000 1111
hex         b    6    0    f      =  0xb60f
```

Memorise the 16 patterns (`0`=0000, `5`=0101, `8`=1000, `a`=1010, `c`=1100, `f`=1111…) and you can read memory dumps fluently. Useful landmarks: `0xff` = 255 (one byte of ones), `0x7f` = 127, `0x80` = 128, `0x100` = 256, `0x1000` = 4096 (a memory page), `0x7fffffff` = 2 147 483 647, `0xffffffff` = 4 294 967 295.

An n-bit pattern can take 2ⁿ values: 256 for a byte, 65 536 for 16 bits, about 4.3 × 10⁹ for 32 bits and about 1.8 × 10¹⁹ for 64 bits.

:::widget intbits bits=8 value=182
:::

:::quiz single
What is `0x2f` in binary and in decimal?
- [x] `0010 1111`, 47
- [ ] `0010 0101`, 37
- [ ] `1111 0010`, 242
- [ ] `0010 1111`, 32
> Each hex digit is four bits: 2 = 0010, f = 1111. In decimal: 2 × 16 + 15 = 47.
:::

:::quiz multi
Which statements about sizes are correct?
- [x] On x86, `dword ptr [rdi]` refers to 4 bytes
- [x] The RISC-V instruction `lw` loads 32 bits
- [ ] `.word 1` assembles to 4 bytes on every architecture
- [x] A 64-bit register can hold 2⁶⁴ different bit patterns
- [ ] An ARM64 "word" is 2 bytes
> `.word` is 2 bytes on x86 (its historical word size) and 4 bytes on ARM64 and RISC-V; use `.short`, `.long` and `.quad` (or `.2byte`, `.4byte`, `.8byte`) when you want an explicit size. An ARM64 word is 32 bits.
:::

## 2.2 Unsigned integers and wrap-around

An n-bit **unsigned** integer is the plain binary value: bit i has weight 2ⁱ, so an n-bit register holds 0 to 2ⁿ − 1. Arithmetic is done **modulo 2ⁿ**: when a result doesn't fit, the processor keeps the low n bits and drops the rest. In 8 bits:

```text
  1111 1111   (255)
+ 0000 0001   (  1)
= 1 0000 0000 (256): only the low 8 bits are kept -> 0000 0000 = 0, and the carry flag CF is set
```

Wrap-around is not an error: the processor sets the **carry flag (CF)** to report that the unsigned result didn't fit, and carries on. Whether that matters is your decision. The same applies to subtraction: `0 − 1` in 8 bits gives `1111 1111` = 255, with CF = 1 meaning "a borrow was needed".

This is exactly the behaviour of C's `unsigned` types, which are defined to wrap around modulo 2ⁿ. A **memory address** is also an unsigned number: on x86-64, addresses go from 0 to 2⁶⁴ − 1 (and in practice user programs live below 2⁴⁷).

:::quiz single
In 32-bit unsigned arithmetic, what is `5 − 7`?
- [ ] −2, and the carry flag is clear
- [x] 4 294 967 294 (that is 2³² − 2), and the carry flag is set
- [ ] 0, because unsigned results are clamped
- [ ] The processor raises an exception
> Unsigned arithmetic wraps modulo 2³²: 5 − 7 ≡ −2 ≡ 2³² − 2 = 0xFFFFFFFE. CF = 1 records that a borrow out of the top bit happened, i.e. that the true result was negative.
:::

## 2.3 Signed integers: two's complement

All three of our architectures represent signed integers in **two's complement**: bit n−1 (the top bit) has weight **−2ⁿ⁻¹** instead of +2ⁿ⁻¹, and all the others keep their positive weights. In 8 bits:

| Bits | Unsigned value | Signed value |
|---|---|---|
| `0000 0000` | 0 | 0 |
| `0000 0001` | 1 | 1 |
| `0111 1111` | 127 | 127 (largest positive) |
| `1000 0000` | 128 | −128 (most negative) |
| `1000 0001` | 129 | −127 |
| `1111 1110` | 254 | −2 |
| `1111 1111` | 255 | −1 |

Consequences you will use constantly:

- **The top bit is the sign**: 1 means negative. That's what the **sign flag (SF)** copies after an arithmetic instruction.
- **The range is asymmetric**: −2ⁿ⁻¹ to 2ⁿ⁻¹ − 1. In 8 bits, −128 to 127; in 64 bits, about ±9.2 × 10¹⁸. The most negative value has no positive counterpart: negating −128 gives −128 again (with the overflow flag set).
- **−1 is all ones** in every width: `0xFF`, `0xFFFF`, `0xFFFFFFFF`, `0xFFFFFFFFFFFFFFFF`.
- **Negation is "invert all bits, then add 1"**: −x = ~x + 1. For 5 = `0000 0101`: ~5 = `1111 1010`, plus 1 = `1111 1011` = −5. x86 has `neg` for this, ARM64 `neg`, RISC-V `neg` (a pseudo-instruction for `sub rd, zero, rs`).
- **Addition and subtraction are the same circuit for signed and unsigned numbers.** That's the reason two's complement won: −1 + 1 is `1111 1111` + `0000 0001` = `0000 0000` (dropping the carry), which is right as a signed sum, and also right modulo 256 as an unsigned sum. The `add` instruction doesn't know or care which interpretation you mean; only the flags it sets and the instructions you use afterwards (`jg` vs `ja`) distinguish them.

Here is why the rule works: for an n-bit pattern x, x + ~x is all ones, which is 2ⁿ − 1. So ~x + 1 = 2ⁿ − x, and modulo 2ⁿ that is −x.

Step through `neg` and `not` and watch the registers (shown in hexadecimal and as signed decimal):

:::trace Negation is NOT plus one
@ rdi=5
    .intel_syntax noprefix
    .globl main
main:
    mov rax, rdi          # rax = 5
    not rax               # invert every bit: rax = -6
    add rax, 1            # plus one: rax = -5
    mov rcx, rdi
    neg rcx               # the same in one instruction: rcx = -5
    mov rdx, -1           # all ones
    shr rdx, 1            # unsigned shift right: 0x7fff...ffff, the largest signed value
    add rdx, 1            # one more: signed overflow (OF = 1) to the most negative value
    neg rdx               # negating it gives itself, OF = 1 again
    ret
:::

:::widget intbits bits=8 value=-5
:::

:::quiz single
What is the 16-bit two's complement representation of −2?
- [ ] `0x8002`
- [x] `0xFFFE`
- [ ] `0xFFFD`
- [ ] `0x0002` with the sign flag set
> 2 = `0x0002`; ~2 = `0xFFFD`; +1 = `0xFFFE`. Sign-magnitude would give `0x8002`, but no modern processor stores integers that way.
:::

:::quiz multi
Which statements about 32-bit two's complement are true?
- [x] The range is −2 147 483 648 to 2 147 483 647
- [x] `0x80000000` is the most negative value, and negating it gives the same value back
- [ ] `0xFFFFFFFF` is the largest positive value
- [x] The same `add` instruction gives correct results for both signed and unsigned operands (when the result fits)
- [ ] Negative numbers need a separate subtraction instruction
> `0xFFFFFFFF` is −1 when read as signed (and 4 294 967 295 as unsigned). The beauty of two's complement is that one adder serves both interpretations; only the *interpretation* of the result and of the flags differs.
:::

:::exercise Negate without neg
Write `long my_negate(long x)` returning −x, using `not` and `add` (or `inc`) but not `neg` or `sub`.
```asm starter
    .intel_syntax noprefix
    .text
    .globl my_negate
my_negate:
    mov rax, rdi
    not rax
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl my_negate
my_negate:
    mov rax, rdi       # rax = x
    not rax            # rax = ~x  (= -x - 1)
    add rax, 1         # rax = ~x + 1 = -x
    ret
```
```c tests
long my_negate(long x);
int main(void) {
    CHECK_INT(my_negate(5), -5);
    CHECK_INT(my_negate(-123456789012L), 123456789012L);
    CHECK_INT(my_negate(0), 0);
    CHECK_INT(my_negate(-1), 1);
    CHECK_INT(my_negate((long)0x8000000000000000UL), (long)0x8000000000000000UL);   /* LONG_MIN stays LONG_MIN */
    return CM_DONE();
}
```
- **L5** Copy x into the return register.
- **L6** `not` flips all 64 bits. Since x + ~x = 2⁶⁴ − 1 ≡ −1, we have ~x = −x − 1: the starter returned −6 for 5.
- **L7** Adding 1 completes the identity −x = ~x + 1. `inc rax` works too (one byte shorter, but it doesn't update the carry flag, which matters in some tricks).
- The last test is the asymmetric-range case: −LONG_MIN does not exist in 64 bits, and both this code and `neg` return LONG_MIN unchanged (with the overflow flag set by `add`). C calls this undefined behaviour; the hardware simply wraps.
:::

## 2.4 Zero extension and sign extension

When a smaller value is moved into a larger register, the new upper bits must be filled. There are two correct ways, depending on the type:

- **Zero extension** (for unsigned values) fills with zeros: the byte `0xF0` (240) becomes `0x00000000000000F0` (240).
- **Sign extension** (for signed values) fills with copies of the sign bit: the byte `0xF0` (−16) becomes `0xFFFFFFFFFFFFFFF0` (−16).

Both preserve the *value* under their interpretation. x86-64 has explicit instructions for each:

| Instruction | Effect |
|---|---|
| `movzx eax, byte ptr [rdi]` / `movzx eax, dil` | zero-extend 8 → 32 (and, by the rule below, → 64) |
| `movzx eax, word ptr [rdi]` | zero-extend 16 → 32/64 |
| `movsx rax, byte ptr [rdi]` / `movsx rax, dil` | sign-extend 8 → 64 |
| `movsx rax, word ptr [rdi]` | sign-extend 16 → 64 |
| `movsxd rax, dword ptr [rdi]` / `movsxd rax, edi` | sign-extend 32 → 64 (gcc writes `movslq` in AT&T syntax) |
| `mov eax, edi` | zero-extend 32 → 64 (the 32-bit rule) |
| `cdqe`, `cqo` | sign-extend `eax` into `rax`; sign-extend `rax` into `rdx:rax` (before division, Module 7) |

:::warn The x86-64 32-bit rule
**Writing a 32-bit register zeroes the upper 32 bits of the 64-bit register.** Writing an 8- or 16-bit register (`al`, `ax`) leaves the other bits unchanged. So `mov eax, -1` gives `rax = 0x00000000FFFFFFFF` (4 294 967 295, not −1!), while `mov al, 5` changes only the low byte of whatever `rax` held. This rule, chosen by AMD in 2003 to avoid false dependencies, is the source of many bugs and also of free zero extension: `mov eax, edi` is the canonical way to turn an `unsigned int` argument into a 64-bit value.
:::

The other architectures have the same operations under other names:

| Operation | ARM64 | RISC-V |
|---|---|---|
| sign-extend 32 → 64 | `sxtw x0, w0` | `sext.w a0, a0` (= `addiw a0, a0, 0`) |
| zero-extend 32 → 64 | `mov w0, w0` (writing `w0` clears the top half, like x86) | `zext.w` (Zba) or `slli a0, a0, 32; srli a0, a0, 32` |
| sign-extend 8 → 64 | `sxtb x0, w0` | `sext.b` (Zbb) or `slli` 56 + `srai` 56 |
| load a signed / unsigned byte | `ldrsb` / `ldrb` | `lb` / `lbu` |
| load a signed / unsigned 32-bit word | `ldrsw` / `ldr w` | `lw` / `lwu` |

RISC-V adds a twist: on RV64, **all 32-bit operations sign-extend their result to 64 bits** (`addw`, `lw`, `addiw`…), even for values you think of as unsigned. The calling convention therefore says that 32-bit arguments are passed sign-extended, even `unsigned int` ones.

:::quiz single
After `mov rax, -1` then `mov eax, 7`, what does `rax` hold?
- [ ] `0xFFFFFFFF00000007`
- [x] `0x0000000000000007`
- [ ] `0xFFFFFFFFFFFFFFF7`
- [ ] `0x7` in the low byte only, the rest unchanged
> Writing `eax` zeroes bits 32–63. (After `mov al, 7` instead, `rax` would be `0xFFFFFFFFFFFFFF07`.)
:::

:::quiz multi
`dil` holds the byte `0x9C`. Which statements are correct?
- [x] `movzx eax, dil` leaves `rax = 156`
- [x] `movsx rax, dil` leaves `rax = -100`
- [ ] `movsx eax, dil` leaves `rax = -100` (as a 64-bit value)
- [x] `movsx eax, dil` leaves `rax = 0x00000000FFFFFF9C`
> `0x9C` = 156 unsigned = 156 − 256 = −100 signed. `movsx eax, dil` sign-extends to 32 bits (`0xFFFFFF9C`), and because the destination is a 32-bit register, bits 32–63 become 0: as a 64-bit number that's 4 294 967 196. To get −100 in all 64 bits, the destination must be `rax`.
:::

:::exercise Extending bytes and halves
Write two functions:

- `long sext8(long x)`: take the low 8 bits of `x` as a *signed* byte and return it as a 64-bit signed value.
- `unsigned long zext16(unsigned long x)`: take the low 16 bits of `x` as an *unsigned* value and return it zero-extended.
```asm starter
    .intel_syntax noprefix
    .text
    .globl sext8, zext16
sext8:
    movzx eax, dil
    ret
zext16:
    mov rax, rdi
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl sext8, zext16
sext8:
    movsx rax, dil         # copy bit 7 of the low byte into bits 8..63
    ret
zext16:
    movzx eax, di          # bits 16..31 become 0, and the 32-bit write clears 32..63
    ret
```
```c tests
long sext8(long x);
unsigned long zext16(unsigned long x);
int main(void) {
    CHECK_INT(sext8(0x7f), 127);
    CHECK_INT(sext8(0x80), -128);
    CHECK_INT(sext8(0x12345ff), -1);
    CHECK_INT(sext8(-200), 56);
    CHECK_UINT(zext16(0xabcd1234), 0x1234);
    CHECK_UINT(zext16(-1L), 0xffff);
    CHECK_UINT(zext16(0x8000), 0x8000);
    return CM_DONE();
}
```
- **L3** One `.globl` can export several symbols.
- **L5** `movsx rax, dil` reads the low byte of `rdi` (`dil`) and sign-extends it to 64 bits. The starter used `movzx`, so `0x80` came out as 128 instead of −128.
- **L8** `movzx eax, di` zero-extends the low 16 bits into `eax`; writing a 32-bit register then clears bits 32–63, so the whole of `rax` is correct. `movzx rax, di` would also work but needs an extra prefix byte. The starter returned all 64 bits unchanged.
- Test 4: −200 is `...FF38` in hex; its low byte `0x38` = 56 is positive, so the result is 56: a reminder that truncation to 8 bits can change the sign *and* the magnitude.
:::

:::exercise ARM64: 32-bit extension
On ARM64, write `long sext32(long x)` (treat the low 32 bits as a signed `int`, return it sign-extended) and `unsigned long zext32(unsigned long x)` (treat them as `unsigned int`, return it zero-extended). The 32-bit view of register `x0` is called `w0`.
```arm64 starter
    .text
    .globl sext32, zext32
sext32:
    ret
zext32:
    ret
```
```arm64 solution
    .text
    .globl sext32, zext32
sext32:
    sxtw x0, w0            // sign-extend word: copy bit 31 into bits 32..63
    ret
zext32:
    mov w0, w0             // writing a w register clears bits 32..63
    ret
```
```c tests
long sext32(long x);
unsigned long zext32(unsigned long x);
int main(void) {
    CHECK_INT(sext32(0x7fffffff), 2147483647L);
    CHECK_INT(sext32(0x80000000L), -2147483648L);
    CHECK_INT(sext32(0x1ffffffffL), -1);
    CHECK_UINT(zext32(-1L), 0xffffffffUL);
    CHECK_UINT(zext32(0x123456789aUL), 0x3456789aUL);
    return CM_DONE();
}
```
- **L4** `sxtw` ("sign-extend word") is an alias of the bitfield-move instruction `sbfm x0, x0, #0, #31`. The starter returned `x` unchanged, so `0x80000000` stayed positive.
- **L7** Like x86-64, AArch64 clears the upper 32 bits whenever an instruction writes a `w` register. `mov w0, w0` looks like a no-op but performs the zero extension (it's an alias of `orr w0, wzr, w0`); `uxtw` is the same idea.
:::

## 2.5 Carry versus overflow

An `add` or `sub` produces one bit pattern, but it can be "wrong" in two different ways, and x86 and ARM64 report both in flags:

- **CF, the carry flag: unsigned overflow.** Set when the unsigned result didn't fit (a carry out of the top bit for addition, a borrow for subtraction). ARM64's carry for subtraction is inverted: C = 1 means *no* borrow (Module 26).
- **OF, the overflow flag (ARM64: V): signed overflow.** Set when the signed result didn't fit. For addition this happens only when both operands have the same sign and the result's sign differs: two positives giving a negative, or two negatives giving a positive.

The two are independent. In 8 bits:

| Operation | Bits | Unsigned view | Signed view | CF | OF |
|---|---|---|---|---|---|
| 100 + 50 | `0110 0100 + 0011 0010 = 1001 0110` | 150, fits | 100 + 50 = −106: overflow | 0 | 1 |
| 200 + 100 | `1100 1000 + 0110 0100 = 0010 1100` | 300 → 44: carry | −56 + 100 = 44, fits | 1 | 0 |
| 255 + 1 | `1111 1111 + 0000 0001 = 0000 0000` | 256 → 0: carry | −1 + 1 = 0, fits | 1 | 0 |
| 128 + 128 | `1000 0000 + 1000 0000 = 0000 0000` | 256 → 0: carry | −128 + −128 = 0: overflow | 1 | 1 |

Try your own values (choose the width and the operation):

:::widget addflags bits=8 a=100 b=50
:::

You can act on the flags immediately after the instruction: `jo`/`jno` and `jc`/`jnc` (also spelled `jb`/`jae`) branch on them, `seto al`/`setc al` store them as 0 or 1 in a byte register, and `adc`/`sbb` add or subtract the carry for multi-word arithmetic (Module 7). RISC-V has no flags at all: overflow must be computed with comparisons (unsigned: `add t0, a0, a1; sltu t1, t0, a0` gives the carry; signed: a few more instructions, Module 27).

:::quiz single
In 64-bit arithmetic, `0x7FFFFFFFFFFFFFFF + 1` sets which flags?
- [ ] CF only
- [x] OF only (and SF, since the result is negative)
- [ ] Both CF and OF
- [ ] Neither
> Unsigned, 2⁶³ − 1 + 1 = 2⁶³ fits in 64 bits: no carry. Signed, the largest positive value plus one becomes the most negative value: overflow. The result `0x8000000000000000` has its top bit set, so SF = 1.
:::

:::quiz multi
Which of these 8-bit additions set the overflow flag OF?
- [x] 127 + 1
- [ ] 255 + 255 (that is, −1 + −1)
- [x] −128 + −1
- [ ] 100 + −100
- [x] 64 + 64
> OF is set when two operands of the same sign give a result of the other sign: 127 + 1 = −128, −128 − 1 = +127, 64 + 64 = −128. −1 + −1 = −2 is fine (it sets CF, as unsigned 255 + 255 = 510). Operands of opposite signs can never overflow.
:::

:::exercise Detect overflow
Write two functions in x86-64 assembly:

- `int add_overflows(long a, long b)`: returns 1 if `a + b` overflows as a signed 64-bit addition, else 0.
- `int add_carries(unsigned long a, unsigned long b)`: returns 1 if `a + b` doesn't fit in 64 bits unsigned, else 0.

Use the flags: do the addition, then `seto` / `setc` into a byte register and zero-extend it.
```asm starter
    .intel_syntax noprefix
    .text
    .globl add_overflows, add_carries
add_overflows:
    mov rax, rdi
    add rax, rsi
    setc al
    movzx eax, al
    ret
add_carries:
    xor eax, eax
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl add_overflows, add_carries
add_overflows:
    mov rax, rdi
    add rax, rsi           # sets OF if the signed sum doesn't fit
    seto al                # al = OF (0 or 1)
    movzx eax, al          # return an int: clear the rest of the register
    ret
add_carries:
    mov rax, rdi
    add rax, rsi           # sets CF if the unsigned sum doesn't fit
    setc al                # al = CF
    movzx eax, al
    ret
```
```c tests
int add_overflows(long a, long b);
int add_carries(unsigned long a, unsigned long b);
int main(void) {
    const long MAX = 0x7fffffffffffffffL, MIN = -MAX - 1;
    CHECK_INT(add_overflows(1, 2), 0);
    CHECK_INT(add_overflows(MAX, 1), 1);
    CHECK_INT(add_overflows(MIN, -1), 1);
    CHECK_INT(add_overflows(MAX, MIN), 0);
    CHECK_INT(add_overflows(-1, -1), 0);
    CHECK_INT(add_carries(1, 2), 0);
    CHECK_INT(add_carries(-1UL, 1), 1);
    CHECK_INT(add_carries(0x8000000000000000UL, 0x8000000000000000UL), 1);
    CHECK_INT(add_carries((unsigned long)MAX, 1), 0);
    return CM_DONE();
}
```
- **L5–L6** The addition sets all the arithmetic flags at once. We don't need the sum, only the flags, but `add` must write a destination: `rax` is free.
- **L7** `seto al` stores 1 in `al` if OF = 1, else 0. The `set`*cc* instructions write only a byte register, which is why the next line is needed. The starter used `setc`, which answers the unsigned question instead: it returned 1 for −1 + −1 (a carry, but no signed overflow) and 0 for MAX + 1.
- **L8** `movzx eax, al` zero-extends the byte; writing `eax` clears the top half too. Skipping it would return garbage in bits 8–31 (whatever `rax` held: here part of the sum).
- **L11–L14** The same pattern with `setc` for the unsigned case. `setc` is also spelled `setb` ("below"), because "carry after subtraction" means "unsigned less than".
:::

## 2.6 Byte order: little-endian and big-endian

A 64-bit value occupies 8 consecutive bytes in memory. **Little-endian** machines store the *least significant* byte at the lowest address; **big-endian** machines store the most significant byte first. x86-64 is little-endian; ARM64 and RISC-V can in principle run either way, but Linux on both is little-endian, so all three of our platforms are. Network protocols and many file formats (PNG, Java class files) are big-endian ("network byte order").

:::widget endian value=0x12345678
:::

Little-endian has a convenient property: the address of a value is also the address of its low byte, so reading a 64-bit variable as a byte (`movzx eax, byte ptr [rdi]`) gives its low 8 bits, as a C cast would. Watch the bytes of a `.quad` in memory, and how `bswap` reverses them in a register:

:::trace Bytes in memory and bswap
@ mem val
    .intel_syntax noprefix
    .data
val: .quad 0x1122334455667788
    .text
    .globl main
main:
    lea rdi, [rip + val]
    movzx eax, byte ptr [rdi]      # the lowest address holds the LOW byte: 0x88
    movzx ecx, byte ptr [rdi + 7]  # the highest address holds 0x11
    mov rdx, qword ptr [rdi]       # all 8 bytes, reassembled: 0x1122334455667788
    bswap rdx                      # reverse the byte order: 0x8877665544332211
    mov qword ptr [rdi], rdx       # store it back: watch the memory row
    ret
:::

`bswap` (x86), `rev` (ARM64) and `rev8` (RISC-V with the Zbb extension) convert between little- and big-endian in one instruction. `movbe` (x86) loads or stores with a byte swap. In C, `__builtin_bswap32/64`, `htonl`/`ntohl` and `htobe64` do the same thing.

:::quiz single
The 32-bit value `0xCAFEBABE` is stored little-endian at address `0x1000`. Which byte is at address `0x1001`?
- [ ] `0xCA`
- [ ] `0xFE`
- [x] `0xBA`
- [ ] `0xBE`
> Little-endian: 0x1000 holds the low byte `0xBE`, 0x1001 holds `0xBA`, 0x1002 `0xFE`, 0x1003 `0xCA`.
:::

:::exercise RISC-V: swap the bytes of a 32-bit value
Write `bswap32` in RISC-V assembly (without the Zbb extension): `a0` holds a 32-bit value in its low bits; return its four bytes in reverse order, zero-extended to 64 bits. For example `0x12345678` → `0x78563412`. Use `srli`, `slli`, `andi` and `or`.
```riscv starter
    .globl bswap32
    .text
bswap32:
    andi t0, a0, 0xff
    slli a0, t0, 24
    ret
```
```riscv solution
    .globl bswap32
    .text
bswap32:
    andi t0, a0, 0xff      # byte 0 (lowest)
    slli t0, t0, 24        #   -> becomes byte 3
    srli t1, a0, 8
    andi t1, t1, 0xff      # byte 1
    slli t1, t1, 16        #   -> becomes byte 2
    or t0, t0, t1
    srli t1, a0, 16
    andi t1, t1, 0xff      # byte 2
    slli t1, t1, 8         #   -> becomes byte 1
    or t0, t0, t1
    srli t1, a0, 24
    andi t1, t1, 0xff      # byte 3 -> becomes byte 0
    or a0, t0, t1
    ret
```
```riscv tests
    .globl tests
    .text
tests:
    addi sp, sp, -16
    sd ra, 8(sp)
    li a0, 0x12345678
    call bswap32
    CHECK_EQ a0, 0x78563412, "bswap32(0x12345678) == 0x78563412"
    li a0, 0xAABBCCDD
    call bswap32
    CHECK_EQ a0, 0xDDCCBBAA, "bswap32(0xAABBCCDD) == 0xDDCCBBAA"
    li a0, 0xFF
    call bswap32
    CHECK_EQ a0, 0xFF000000, "bswap32(0xFF) == 0xFF000000"
    li a0, 0x99AABBCCDD
    call bswap32
    CHECK_EQ a0, 0xDDCCBBAA, "bits above 31 are ignored"
    ld ra, 8(sp)
    addi sp, sp, 16
    ret
```
- **L4–L5** Isolate the lowest byte with `andi` (mask `0xff`) and move it to bits 24–31. On RV64 `slli` works on all 64 bits, so `0xDD << 24` is the positive number `0xDD000000`: no sign extension happens (it would with the 32-bit `slliw`).
- **L6–L9** Byte 1: shift it down to the bottom, mask, shift it up to bits 16–23, merge with `or`.
- **L10–L13** Byte 2 goes to bits 8–15.
- **L14–L16** Byte 3 goes to bits 0–7. The mask in L15 matters: without it, bits 32 and above of the input would leak into the result (the last test checks this). The starter only moved byte 0.
- With the Zbb extension, `rev8 a0, a0` reverses all 8 bytes, and `srli a0, a0, 32` then gives the 32-bit swap in two instructions.
:::

## 2.7 Characters: ASCII and UTF-8

Text is numbers too. **ASCII** assigns the numbers 0–127 to characters: `'0'`–`'9'` are 48–57 (`0x30`–`0x39`), `'A'`–`'Z'` are 65–90 (`0x41`–`0x5A`), `'a'`–`'z'` are 97–122 (`0x61`–`0x7A`), space is 32, newline 10. The layout was designed for bit tricks:

- **digit value** = character − `'0'` (`sub al, '0'`), and back with `add al, '0'` (you used this in Module 1).
- **Upper and lower case differ only in bit 5** (`0x20`): `'A'` = `0100 0001`, `'a'` = `0110 0001`. So `xor al, 0x20` toggles the case of a letter, `and al, 0xDF` makes it upper case, `or al, 0x20` makes it lower case (for letters only!).

:::widget ascii
:::

Characters outside ASCII (é, ü, ア, emoji) are encoded with **UTF-8**, which uses 1 to 4 bytes per character. ASCII characters are single bytes below `0x80`, unchanged; other characters use a lead byte (`110xxxxx`, `1110xxxx` or `11110xxx`) followed by continuation bytes `10xxxxxx`. So `é` (U+00E9) is the two bytes `C3 A9`. Consequence for assembly: **the length of a string in bytes is not the number of characters**, and code that treats each byte as a character works for ASCII only.

:::quiz multi
Which instructions turn the ASCII letter in `al` into upper case, assuming `al` holds a letter?
- [x] `and al, 0xDF`
- [ ] `or al, 0x20`
- [x] `sub al, 32` (only if the letter is known to be lower case)
- [ ] `xor al, 0x20` (only if the letter is known to be upper case)
> Clearing bit 5 makes any letter upper case. `or al, 0x20` makes it lower case. `sub al, 32` works for lower-case letters only. `xor` toggles: applied to an upper-case letter it produces lower case.
:::

:::exercise To upper case, without a branch
Write `int to_upper(int c)`: if `c` is an ASCII lower-case letter (`'a'`–`'z'`), return the upper-case letter; otherwise return `c` unchanged. Use the **unsigned range check**: `c − 'a'`, compared as an *unsigned* number with 25, is ≤ 25 exactly when `'a' ≤ c ≤ 'z'` (values below `'a'` wrap around to huge unsigned numbers). Then choose the result with `cmova` ("move if above", unsigned).
```asm starter
    .intel_syntax noprefix
    .text
    .globl to_upper
to_upper:
    lea eax, [rdi - 32]
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl to_upper
to_upper:
    lea eax, [rdi - 'a']   # eax = c - 'a'
    cmp eax, 'z' - 'a'     # unsigned compare with 25 (flags only)
    lea eax, [rdi - 32]    # candidate result: the upper-case letter (lea leaves the flags alone)
    cmova eax, edi         # if c - 'a' > 25 (unsigned), it wasn't a lower-case letter: keep c
    ret
```
```c tests
int to_upper(int c);
int main(void) {
    CHECK_INT(to_upper('a'), 'A');
    CHECK_INT(to_upper('z'), 'Z');
    CHECK_INT(to_upper('m'), 'M');
    CHECK_INT(to_upper('A'), 'A');
    CHECK_INT(to_upper('`'), '`');          /* the character before 'a' */
    CHECK_INT(to_upper('{'), '{');          /* the character after 'z' */
    CHECK_INT(to_upper('5'), '5');
    CHECK_INT(to_upper(0), 0);
    return CM_DONE();
}
```
- **L5** `lea` does arithmetic without touching memory or flags: `eax = c − 97`. The assembler turns `'a'` into 97. For `c` = `'5'` (53) this gives −44, which as an unsigned 32-bit number is 4 294 967 252.
- **L6** `cmp eax, 25` computes `eax − 25` and sets the flags. A single unsigned comparison checks both bounds: any `c` below `'a'` became a huge unsigned value, so it fails the test just like `c` above `'z'`.
- **L7** Compute the upper-case candidate unconditionally. `lea` is used rather than `sub` because it doesn't change the flags that `cmp` just set. The starter stopped here, so it subtracted 32 from everything (`'A'` became `'!'`).
- **L8** `cmova` (conditional move if above, i.e. CF = 0 and ZF = 0) replaces the candidate with the original `c` when `c − 'a' > 25` unsigned. No branch is taken, so there is nothing to mispredict (Module 20).
:::

## 2.8 A first look at floating point

Real numbers use a different representation, **IEEE 754 floating point**: a sign bit, an exponent and a fraction, like scientific notation in base 2. A `double` (64 bits) has 1 sign bit, 11 exponent bits and 52 fraction bits; a `float` (32 bits) has 1, 8 and 23. Explore the bits of a `float`:

:::widget floatbits value=0.1
:::

Two facts to remember now (Module 14 covers the rest):

- **Most decimal fractions are not exact.** 0.1 is stored as 0.100000001490116… in a `float`. Comparing floating-point results with `==` is usually a mistake.
- **Floating-point values live in different registers** (`xmm0`–`xmm15` on x86-64, `v0`–`v31`/`d0` on ARM64, `f0`–`f31` on RISC-V) and use different instructions (`addsd`, `fadd`, `fadd.d`). The same 64 bits mean completely different numbers as an integer and as a `double`: `0x3FF0000000000000` is 4 607 182 418 800 017 408 as an integer and 1.0 as a `double`.

:::quiz single
The 64 bits `0x3FF0000000000000` are loaded into `rax` and also into `xmm0`. What do `add rax, rax` and `addsd xmm0, xmm0` compute?
- [ ] Both compute 2.0
- [x] `rax` becomes the integer `0x7FE0000000000000`, `xmm0` becomes the double 2.0
- [ ] Both compute the integer `0x7FE0000000000000`
- [ ] The integer addition faults because the value is a double
> The bits are the same; the instruction decides the meaning. Integer addition doubles the bit pattern; floating-point addition interprets it as 1.0 and produces 2.0 (`0x4000000000000000`). Nothing stops you from adding a double as if it were an integer, which is why assembly bugs can be so strange.
:::

## 2.9 Fixed-point: fractions without floating point

Suppose you need 3.25 but only have integers. Store 325 and agree that everybody divides by 100. That is **fixed-point**: an integer plus an agreed scale. Banks count cents this way, and small processors, audio code and game engines do it with a power of two, because then scaling is a shift.

In the common **Q16.16** format, a 32-bit integer counts units of 1/65536. The upper 16 bits are the whole part and the lower 16 bits are the fraction:

| Real value | Stored integer | In hex |
|---|---|---|
| 1.0 | 65 536 | `0x00010000` |
| 0.5 | 32 768 | `0x00008000` |
| 3.25 | 212 992 | `0x00034000` |
| −1.0 | −65 536 | `0xffff0000` |

The hex column shows why the format is pleasant to debug: `0003` is the 3, and `4000` is a quarter of `10000`.

**Adding** needs nothing special: 3 cents plus 4 cents is 7 cents. **Multiplying** does. If *a* is stored as a·2¹⁶ and *b* as b·2¹⁶, the product is ab·2³², which is one scale factor too many. So multiply in 64 bits, then shift right by 16:

```asm
    .intel_syntax noprefix
    .section .rodata
fmt: .asciz "3.25 * 1.5 = %d / 65536 (hex %#x)\n"
    .text
    .globl main
main:
    sub rsp, 8                  # keep the stack aligned for printf
    mov eax, 0x00034000         # 3.25 in Q16.16
    mov ecx, 0x00018000         # 1.5
    movsxd rax, eax             # widen both: the product needs 64 bits
    movsxd rcx, ecx
    imul rax, rcx               # scaled by 2^32 now
    sar rax, 16                 # back to a scale of 2^16
    mov esi, eax
    mov edx, eax
    lea rdi, [rip + fmt]
    xor eax, eax
    call printf@PLT
    xor eax, eax
    add rsp, 8
    ret
```

The result is `0x4e000`: 4 whole units and `0xe000`/`0x10000` = 0.875, so 4.875.

:::quiz single
In Q16.16, what does the integer `0x00028000` stand for?
- [ ] 2.8
- [x] 2.5
- [ ] 163 840
- [ ] 2.08
> The upper half is 2. The lower half, `0x8000`, is 32 768 of 65 536, which is one half. The digits after the "point" are sixteenths, not tenths, so `.8` means 8/16.
:::

:::exercise Multiply two Q16.16 numbers
Write `int qmul(int a, int b)` in x86-64: the product of two signed Q16.16 numbers, again in Q16.16. The arguments are in `edi` and `esi`.
:::hint
The full product can need 64 bits. Sign-extend both inputs with `movsxd` before you multiply.
:::
```asm starter
    .intel_syntax noprefix
    .text
    .globl qmul
qmul:
    mov eax, edi
    imul eax, esi
    sar eax, 16
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl qmul
qmul:
    movsxd rax, edi        # widen a, keeping its sign
    movsxd rcx, esi        # widen b
    imul rax, rcx          # the full product, scaled by 2^32
    sar rax, 16            # remove one factor of 2^16
    ret                    # the low 32 bits (eax) are the result
```
```c tests
int qmul(int a, int b);
int main(void) {
    CHECK_HEX((unsigned)qmul(0x00034000, 0x00018000), 0x0004E000);
    CHECK_INT(qmul(65536, 65536), 65536);
    CHECK_INT(qmul(-65536, 32768), -32768);
    CHECK_INT(qmul(100 * 65536, 100 * 65536), 10000 * 65536);
    CHECK_INT(qmul(-3 * 65536, -2 * 65536), 6 * 65536);
    return CM_DONE();
}
```
- **L5–L6** `movsxd` copies a 32-bit value into a 64-bit register and repeats its sign bit, so −1.0 stays −1.0.
- **L7** The product of two 32-bit numbers always fits in 64 bits. The starter multiplied in 32 bits, so 1.0 × 1.0 = 2³² wrapped to 0.
- **L8** An *arithmetic* shift keeps the sign. It rounds towards minus infinity, a tiny bias that audio code often removes by adding `0x8000` before the shift.
- **L9** The caller reads only `eax`, since the return type is `int`.
:::

## 2.10 When C mixes signed and unsigned

A register has no sign, but C types do, and C has a rule that surprises everyone once: when a signed and an unsigned value of the same size meet in one expression, **the signed one is treated as unsigned**. The bits don't change. Only the instruction that compares them does.

| C expression | Result | Why |
|---|---|---|
| `-1 < 0` | true | both signed: the compiler uses `setl` |
| `-1 < 0u` | **false** | both unsigned: −1 becomes 4 294 967 295, and the compiler uses `setb` |
| `(int)-1 < (long)0` | true | widened with sign extension first |
| `sizeof(int) > -1` | **false** | `sizeof` is unsigned |

```c
#include <stdio.h>
int less_signed(int a, int b)             { return a < b; }
int less_unsigned(unsigned a, unsigned b) { return a < b; }
int main(void) {
    printf("signed:   -1 < 0 is %d\n", less_signed(-1, 0));
    printf("unsigned: -1 < 0 is %d\n", less_unsigned(-1, 0));
    return 0;
}
```

Press **Compiler output** on this program: the two functions differ in one letter, `setl` against `setb`. When you write assembly *you* choose that letter, so decide what your numbers mean before you write the comparison.

A classic bug follows from this rule: a loop such as `for (unsigned i = n - 1; i >= 0; i--)` never ends, because an unsigned number is never below zero.

:::quiz single
A function gets a length `n` as a signed `int` and rejects it with `cmp edi, 100` / `ja too_big`. What happens for `n` = −1?
- [ ] −1 is smaller than 100, so it is accepted
- [x] It is rejected, because `ja` compares unsigned and −1 looks like 4 294 967 295
- [ ] The comparison raises an exception
- [ ] It depends on the previous flags
> This is a well-known trick: one unsigned comparison checks 0 ≤ n ≤ 100, since every negative number looks huge. With `jg` instead, −1 would slip through.
:::

## This module on one page

- n bits hold 2ⁿ patterns. **You** decide what they mean, by choosing the instruction.
- Negative numbers: flip every bit and add 1.
- Widen unsigned values with **zero extension** (`movzx`) and signed values with **sign extension** (`movsx`, `movsxd`).
- **Carry** means the unsigned result didn't fit. **Overflow** means the signed result didn't fit.
- Writing a 32-bit register on x86-64 or ARM64 clears the upper 32 bits.
- All three architectures store the lowest byte first.

**Common mistakes**

| Mistake | Remedy |
|---|---|
| Using `jl` for sizes or addresses | they are unsigned: use `jb` |
| Reading 255 when you expected −1 | you zero-extended a signed byte: use `movsx` |
| Reading a memory dump "backwards" | little-endian: `78 56 34 12` is `0x12345678` |
| Losing the top half of a product | widen before you multiply |

## Challenge questions

1. **abs and the asymmetric range.** Write, in x86-64, a branch-free `long abs64(long x)` using the identity |x| = (x XOR m) − m where m = x >> 63 (arithmetic shift). Explain why it works, and what it returns for LONG_MIN.

:::answer Answer
```asm norun
    .intel_syntax noprefix
    .text
    .globl abs64
abs64:
    mov rax, rdi
    sar rdi, 63            # m = 0 if x >= 0, -1 (all ones) if x < 0
    xor rax, rdi           # x ^ m: unchanged if m = 0, ~x if m = -1
    sub rax, rdi           # minus m: +0 or +1, completing ~x + 1 = -x
    ret
```

`sar` (shift arithmetic right) copies the sign bit into every vacated position, so shifting by 63 gives 0 for non-negative x and −1 (all ones) for negative x. If m = 0, (x ^ 0) − 0 = x. If m = −1, x ^ −1 = ~x, and ~x − (−1) = ~x + 1 = −x. No branch is needed. For LONG_MIN (`0x8000000000000000`) the result is LONG_MIN again: |−2⁶³| = 2⁶³ doesn't exist in signed 64 bits. If you interpret the result as *unsigned*, though, it's exactly 2⁶³, correct. This is why a careful `abs` returns an unsigned type. (In C, `labs(LONG_MIN)` is undefined behaviour.)
:::

2. **Overflow without flags.** RISC-V has no overflow flag. Show how to detect signed overflow of `a0 + a1` using only RISC-V integer instructions, and explain the rule you use.

:::answer Answer
Signed addition overflows exactly when both operands have the same sign and the sum's sign differs. Equivalently, `(sum ^ a) & (sum ^ b)` has its sign bit set:

```riscv norun
    add t0, a0, a1         # the wrapped sum
    xor t1, t0, a0         # sign bit set if sum and a differ in sign
    xor t2, t0, a1         # sign bit set if sum and b differ in sign
    and t1, t1, t2         # set only if the sum differs from BOTH
    srli a0, t1, 63        # overflow flag in bit 0
```

If a and b have different signs, the sum's sign must match one of them, so the AND clears the sign bit: no overflow is possible. If they have the same sign and the sum's sign differs from both, overflow happened. The RISC-V specification suggests another form for the common case where one operand's sign is known: `add t0, a0, a1; slti t1, a1, 0; slt t2, t0, a0; bne t1, t2, overflow`, which says "the sum is less than a exactly when b is negative, unless we overflowed". For unsigned addition, the carry is simply `sltu t1, t0, a0` (the wrapped sum is smaller than an operand).
:::

3. **Is it a power of two?** Explain why `x & (x − 1)` clears the lowest set bit of x, and use it to write an x86-64 test that returns 1 if a non-zero unsigned 64-bit value is a power of two. Which instruction from BMI1 does exactly this operation?

:::answer Answer
Subtracting 1 turns the lowest set bit into 0 and all the zeros below it into ones (a borrow ripples up to the first 1): `x = …1000`, `x − 1 = …0111`. The bits above are unchanged. ANDing the two keeps the upper bits and clears the lowest set bit and everything below. A power of two has exactly one set bit, so for it (and only for it, among non-zero values) the result is 0:

```asm norun
    .intel_syntax noprefix
    .text
    .globl is_pow2
is_pow2:                   # int is_pow2(unsigned long x), x != 0
    lea rax, [rdi - 1]     # x - 1
    test rax, rdi          # flags of (x - 1) & x, result discarded
    sete al                # 1 if the AND was zero
    movzx eax, al
    ret
```

`test` is an `and` that only sets flags, like `cmp` is a `sub` that only sets flags. The BMI1 instruction `blsr rax, rdi` computes `x & (x − 1)` in one instruction, and sets ZF if the result is zero. Related tricks: `x & −x` isolates the lowest set bit (`blsi`), and `popcnt` counts set bits (a power of two has a population count of 1).
:::

## Plan your project: a 64-bit number inspector

Write `inspect`, an x86-64 program **without the C library** that prints a table of 64-bit values in four forms:

```text
hex 0x00000000000000ff  bin 0000000000000000000000000000000000000000000000000000000011111111  u 255  s 255
hex 0xffffffffffffffff  bin 1111111111111111111111111111111111111111111111111111111111111111  u 18446744073709551615  s -1
...
```

for a list of test values stored in `.rodata` (for example 255, −1, 0x8000000000000000, 42, −1000).

**Design decisions to make before coding**

- *One output routine.* All printing goes through `write(1, buf, len)`. Write a helper `print(rsi = address, rdx = length)`, and build every number in a buffer first.
- *Hexadecimal*: 16 digits, each from 4 bits. Extract the top nibble with `rol rax, 4` (rotate the top 4 bits to the bottom) then `and` with 15, or shift right by 60, 56, …. Convert 0–15 to a character with a lookup table `"0123456789abcdef"`: `movzx ecx, byte ptr [table + rcx]`.
- *Binary*: 64 characters, one per bit: shift left by 1 each time and use the carry flag (`shl rax, 1` puts the old top bit in CF, then `setc` or `adc`).
- *Unsigned decimal*: repeated division by 10 with `div` (unsigned). `div r64` divides the 128-bit value `rdx:rax` by the operand, so **clear `rdx` before every division**, or the quotient won't fit and the program crashes with a division error. Digits come out last first: fill the buffer from the right.
- *Signed decimal*: if negative (`test rax, rax` then `js`), print `'-'` and convert the absolute value as unsigned. That also handles LONG_MIN correctly, because its absolute value 2⁶³ is valid *unsigned*.
- *Registers*: without the C library there's nobody to clobber registers, but keep a discipline anyway: the loop over the table lives in callee-saved registers (`rbx`, `r12`), helpers use the others.

**Milestones**: (1) `print` and a fixed string; (2) hex output of one value; (3) binary; (4) unsigned decimal with `div`; (5) signed decimal, tested on −1, 0 and LONG_MIN; (6) the loop over the table.

**Extensions**: read the values from the command line (the `argv` strings are on the stack at `_start`, Module 13); print octal; add a column with the value's bytes in memory order (little-endian); port the decimal converter to RISC-V.

:::answer Full solution with line-by-line explanation
```asm
# gcc-flags: -nostdlib -static
    .intel_syntax noprefix
    .section .rodata
values: .quad 255, -1, 0x8000000000000000, 42, -1000, 0x0123456789abcdef
    nvalues = (. - values) / 8
digits: .ascii "0123456789abcdef"
s_hex:  .ascii "hex 0x"
s_bin:  .ascii "  bin "
s_u:    .ascii "  u "
s_s:    .ascii "  s "
s_nl:   .ascii "\n"

    .bss
buf:    .zero 80                     # scratch space for one converted number

    .text
# print(rsi = address, rdx = length): write(1, rsi, rdx)
print:
    mov eax, 1                       # write
    mov edi, 1                       # stdout
    syscall
    ret

# hex(rax = value): print 16 hex digits
hex:
    lea rdi, [rip + buf]
    lea r8, [rip + digits]
    mov ecx, 16                      # 16 nibbles
1:  rol rax, 4                       # bring the top nibble to the bottom
    mov edx, eax
    and edx, 15                      # isolate it
    movzx edx, byte ptr [r8 + rdx]   # its character
    mov byte ptr [rdi], dl
    inc rdi
    dec ecx
    jnz 1b
    lea rsi, [rip + buf]
    mov edx, 16
    jmp print                        # tail call: print returns to our caller

# bin(rax = value): print 64 binary digits
bin:
    lea rdi, [rip + buf]
    mov ecx, 64
1:  shl rax, 1                       # top bit -> CF
    mov dl, '0'
    adc dl, 0                        # '0' + CF: '0' or '1'
    mov byte ptr [rdi], dl
    inc rdi
    dec ecx
    jnz 1b
    lea rsi, [rip + buf]
    mov edx, 64
    jmp print

# udec(rax = value): print unsigned decimal
udec:
    lea rsi, [rip + buf + 80]        # one past the end: fill from the right
    mov ecx, 10
1:  xor edx, edx                     # rdx:rax = value (high half must be 0)
    div rcx                          # rax = quotient, rdx = remainder
    add dl, '0'
    dec rsi
    mov byte ptr [rsi], dl
    test rax, rax
    jnz 1b
    lea rdx, [rip + buf + 80]
    sub rdx, rsi                     # length = end - start
    jmp print

# sdec(rax = value): print signed decimal
sdec:
    test rax, rax
    jns udec                         # non-negative: same as unsigned
    push rax
    lea rsi, [rip + s_minus]
    mov edx, 1
    call print                       # print the '-'
    pop rax
    neg rax                          # |value|, correct as unsigned even for LONG_MIN
    jmp udec

    .globl _start
_start:
    lea rbx, [rip + values]          # rbx = pointer to the current value
    mov r12d, nvalues                # r12 = values left
.Lnext:
    lea rsi, [rip + s_hex]
    mov edx, 6
    call print
    mov rax, [rbx]
    call hex
    lea rsi, [rip + s_bin]
    mov edx, 6
    call print
    mov rax, [rbx]
    call bin
    lea rsi, [rip + s_u]
    mov edx, 4
    call print
    mov rax, [rbx]
    call udec
    lea rsi, [rip + s_s]
    mov edx, 4
    call print
    mov rax, [rbx]
    call sdec
    lea rsi, [rip + s_nl]
    mov edx, 1
    call print
    add rbx, 8                       # next value
    dec r12d
    jnz .Lnext
    mov eax, 60                      # exit(0)
    xor edi, edi
    syscall

    .section .rodata
s_minus: .ascii "-"
```

- **L1** No C library: we provide `_start` and make system calls ourselves.
- **L4–L5** The test values; `nvalues` is computed by the assembler from the size of the table (6 values of 8 bytes). `.quad -1` stores all ones, `.quad 0x8000000000000000` stores LONG_MIN.
- **L6** The 16 hex digit characters, used as a lookup table: `digits[n]` is the character for n.
- **L13–L14** `.bss` holds zero-initialised writable data and takes no space in the executable file. 80 bytes are enough for the longest output (64 binary digits).
- **L18–L22** `print` expects the address in `rsi` and the length in `rdx`, which are already the second and third system-call arguments; it only sets the call number and the file descriptor. `syscall` overwrites `rcx` and `r11`, and our helpers don't keep anything there across a call.
- **L25–L39** `hex`. `rol rax, 4` rotates left by 4: the top nibble comes out at the bottom, so after 16 rotations every nibble has been visited from the most significant to the least, and `rax` is back to its original value. `and edx, 15` keeps the nibble, and `movzx edx, byte ptr [r8 + rdx]` loads the character from the table (base + index addressing, Module 6). `1:` / `1b` is a numeric local label, reused in every helper. `dec ecx` sets ZF when the counter reaches 0, so `jnz` loops 16 times.
- **L39** `jmp print` is a **tail call**: instead of `call print` + `ret`, we jump, and `print`'s `ret` returns directly to our caller.
- **L42–L54** `bin`. `shl rax, 1` shifts the top bit out into CF; `adc dl, 0` adds the carry to `'0'`, giving `'0'` or `'1'` without a branch.
- **L57–L69** `udec`. The buffer is filled from its end (`buf + 80`) backwards, because division produces the last digit first. `div rcx` divides the 128-bit number `rdx:rax` by `rcx`: zeroing `rdx` first (L60) is essential. If `rdx` held leftovers, the quotient could exceed 64 bits and `div` would raise a #DE divide error, killing the program with SIGFPE. The remainder (0–9) becomes a character. The length is end minus the current start (L67–L68).
- **L72–L81** `sdec`. `test rax, rax` sets SF from the top bit; `jns udec` handles non-negative values by jumping straight into the unsigned printer. For negative values: save the value (the `print` system call clobbers `rax` with its return value), print `'-'`, restore it, `neg` it. For LONG_MIN, `neg` gives LONG_MIN = `0x8000000000000000`, which `udec` prints as 9223372036854775808: right, because it treats the bits as unsigned.
- **L83–L113** The main loop. `rbx` walks through the table 8 bytes at a time and `r12` counts the values left. Each value is reloaded from memory (`mov rax, [rbx]`) before each conversion because the helpers destroy `rax`. Callee-saved registers aren't strictly needed without a C library, but the habit pays off as soon as you link with C code.
- **L114–L116** `exit(0)`.
- **L118–L119** A second `.rodata` piece: sections can be reopened, and the assembler concatenates them.

The output for the six values (wrapped here; each is one line):

```text
hex 0x00000000000000ff  bin 0000000000000000000000000000000000000000000000000000000011111111  u 255  s 255
hex 0xffffffffffffffff  bin 1111111111111111111111111111111111111111111111111111111111111111  u 18446744073709551615  s -1
hex 0x8000000000000000  bin 1000000000000000000000000000000000000000000000000000000000000000  u 9223372036854775808  s -9223372036854775808
hex 0x000000000000002a  bin 0000000000000000000000000000000000000000000000000000000000101010  u 42  s 42
hex 0xfffffffffffffc18  bin 1111111111111111111111111111111111111111111111111111110000011000  u 18446744073709550616  s -1000
hex 0x0123456789abcdef  bin 0000000100100011010001010110011110001001101010111100110111101111  u 81985529216486895  s 81985529216486895
```

The same 64 bits, four readings: in assembly, a value's meaning is in the code that uses it.
:::

## Five books, one chapter

:::merge
all: Bits have no meaning of their own. The instruction decides whether they are signed, unsigned, a letter or a fraction. Widen signed numbers with the sign, unsigned ones with zeros, and always ask whether the result fits.
csapp | treats integers like a mathematician, with exact ranges and the surprising rules of mixed signed and unsigned C expressions (section 2.10 here).
hyde | adds the practical side: saturation, packed fields, decimal digits and Unicode.
armsmith | shows two's complement and byte order through ARM64's moves and shifts.
differ: Hyde calls 16, 32 and 64 bits *word, dword, qword*, while ARM and RISC-V books say *halfword, word, doubleword*. The same word "word" means two sizes. This course names the number of bits whenever it matters.
:::

**Further reading on this topic**

:::books
duntemann | Chapter 2 | Hexadecimal from zero, for readers who find number bases strange
hackers | Chapter 2 | Overflow detection and sign tricks, once the basics feel easy
:::
