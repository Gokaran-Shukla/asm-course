---
title: "Bitwise Operations, Shifts and Bit Manipulation"
part: Part II · x86-64 Core
focus: ★★★ Core
time: 12 h
summary: Working with individual bits. AND, OR, XOR and NOT with masks (set, clear, toggle, test a bit; bt, bts, btr, btc); logical and arithmetic shifts, how the count is masked, shifting as multiplication and division (and why sar rounds toward minus infinity), double shifts (shld, shrd) and rotates (rol, ror, rcl, rcr); bit fields (extract and insert with shifts and masks, BMI2's bextr, bzhi, pdep, pext, shlx); counting bits (popcnt, lzcnt, tzcnt, bsr, bsf) and the classic bit tricks; the ARM64 bitfield instructions (ubfx, sbfx, bfi, bic, clz, rbit) and RISC-V's shifts and Zbb extension. Project - a Sieve of Eratosthenes on a bit array: count the primes below one million with bt/bts and popcnt.
tag: Turn single bits on and off, pack several values into one number, and count bits in one instruction.
first: 1,2,3,4
---

Bit manipulation is where assembly feels most natural: the instructions map directly onto the operations, and a few of them do in one cycle what takes a loop in a high-level language. Compression, cryptography, hashing, graphics, network protocols, chess engines and bitmap indexes all live on these instructions.

:::start
plain: A 64-bit register is a row of 64 light switches. Bitwise instructions flip many switches in one move. A **mask** is a stencil that you lay over the row, so that only the switches you care about are touched.
can: set, clear, flip and test any bit
can: pack several small fields into one register, and unpack them
can: replace small loops by one bit trick, and explain why it works
words: mask, hexadecimal, sign extension, carry flag, SWAR, idiom, two's complement
:::

## 8.1 AND, OR, XOR, NOT and masks

| Instruction | Operation | Typical use |
|---|---|---|
| `and dst, src` | dst = dst & src | clear bits (keep the bits that are 1 in the mask) |
| `or dst, src` | dst = dst \| src | set bits |
| `xor dst, src` | dst = dst ^ src | toggle bits, compare for equality, zero a register |
| `not dst` | dst = ~dst | invert all bits (no flags changed) |
| `test a, b` | a & b, flags only | test bits |
| `andn dst, a, b` (BMI1) | dst = ~a & b | clear bits with an inverted mask, three operands |

`and`, `or`, `xor` and `test` set ZF, SF and PF from the result and clear CF and OF. A **mask** is a constant with 1s in the bit positions you care about. With bit `n` (counting from 0 at the least significant end):

| Goal | Code (n in `cl`, value in `rax`) |
|---|---|
| mask with bit n | `mov edx, 1` / `shl rdx, cl` |
| set bit n | `or rax, rdx` — or `bts rax, rcx` |
| clear bit n | `not rdx` / `and rax, rdx` — or `btr rax, rcx` |
| toggle bit n | `xor rax, rdx` — or `btc rax, rcx` |
| test bit n | `test rax, rdx` (ZF = 0 if set) — or `bt rax, rcx` (CF = the bit) |

The `bt`/`bts`/`btr`/`btc` instructions ("bit test", "and set", "and reset", "and complement") copy the selected bit into CF and then modify it. With a register operand they are fast (one cycle). With a **memory** operand and a register bit offset, they can address *any* bit of a huge bit string (the offset isn't limited to 64), but that form is microcoded and slow (around 10 cycles): it's usually better to compute the word address yourself.

:::trace Masks and the bit-test instructions
@ rax=0xF0 rcx=3
    .intel_syntax noprefix
    .globl main
main:
    mov edx, 1
    shl rdx, cl          # mask with bit 3: 0b1000
    or rax, rdx          # set bit 3: 0xF8
    xor rax, 0x80        # toggle bit 7: 0x78
    bt rax, rcx          # CF = bit 3 = 1
    btr rax, rcx         # CF = 1, then clear bit 3: 0x70
    bts rax, 0           # CF = 0 (bit 0 was clear), then set it: 0x71
    test rax, 0x10       # bit 4 is set: ZF = 0
    and rax, 0x0F        # keep only the low 4 bits: 0x01
    ret
:::

:::quiz multi
`al` = `0b1011_0110`. Which instructions leave `al` = `0b1011_0100`?
- [x] `and al, 0xFD`
- [x] `btr eax, 1`
- [ ] `or al, 0x02`
- [x] `xor al, 0x02`
- [ ] `test al, 0x02`
> The goal is to clear bit 1, which is currently set. AND with a mask that has a 0 only at bit 1 (`1111_1101` = `0xFD`), `btr` (reset bit 1), or XOR (toggle: it was 1, so it becomes 0). `or` would set it, and `test` changes nothing but the flags.
:::

:::quiz single
Which instruction tests whether bit 5 of `eax` is set, without changing `eax`, and sets ZF = 1 if it is *clear*?
- [ ] `and eax, 32`
- [x] `test eax, 32`
- [ ] `bt eax, 5` (this one sets ZF)
- [ ] `cmp eax, 32`
> `test` ANDs without storing, so ZF = 1 exactly when bit 5 is 0. `and` would destroy `eax`; `bt` reports the bit in CF, not ZF; `cmp` subtracts.
:::

:::exercise Single-bit operations
Write four x86-64 functions on a 64-bit value `x` (in `rdi`) and a bit number `n` (0–63, in `rsi`):

- `unsigned long set_bit(unsigned long x, unsigned n)`;
- `unsigned long clear_bit(unsigned long x, unsigned n)`;
- `unsigned long toggle_bit(unsigned long x, unsigned n)`;
- `int test_bit(unsigned long x, unsigned n)` returning 0 or 1.
```asm starter
    .intel_syntax noprefix
    .text
    .globl set_bit, clear_bit, toggle_bit, test_bit
set_bit:
    mov rax, rdi
    or rax, rsi
    ret
clear_bit:
    mov rax, rdi
    ret
toggle_bit:
    mov rax, rdi
    ret
test_bit:
    xor eax, eax
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl set_bit, clear_bit, toggle_bit, test_bit
set_bit:
    mov rax, rdi
    bts rax, rsi           # set bit n (the count is taken modulo 64)
    ret
clear_bit:
    mov rax, rdi
    btr rax, rsi           # reset (clear) bit n
    ret
toggle_bit:
    mov rax, rdi
    btc rax, rsi           # complement (toggle) bit n
    ret
test_bit:
    bt rdi, rsi            # CF = bit n of x
    setc al
    movzx eax, al
    ret
```
```c tests
unsigned long set_bit(unsigned long x, unsigned n);
unsigned long clear_bit(unsigned long x, unsigned n);
unsigned long toggle_bit(unsigned long x, unsigned n);
int test_bit(unsigned long x, unsigned n);
int main(void) {
    CHECK_HEX(set_bit(0, 0), 1);
    CHECK_HEX(set_bit(0, 63), 0x8000000000000000UL);
    CHECK_HEX(set_bit(0x10, 4), 0x10);
    CHECK_HEX(clear_bit(0xFF, 3), 0xF7);
    CHECK_HEX(clear_bit(0xFF, 40), 0xFF);
    CHECK_HEX(toggle_bit(0xF0, 4), 0xE0);
    CHECK_HEX(toggle_bit(0xF0, 0), 0xF1);
    CHECK_INT(test_bit(0x8000000000000000UL, 63), 1);
    CHECK_INT(test_bit(0x7FFFFFFFFFFFFFFFUL, 63), 0);
    CHECK_INT(test_bit(5, 2), 1);
    return CM_DONE();
}
```
- **L6** `bts rax, rsi` sets bit `rsi` of `rax`. The starter ORed in the *number* `n` rather than the bit `1 << n`: `set_bit(0, 63)` returned 63.
- **L10** `btr` clears the bit. The equivalent with plain logic: `mov ecx, esi; mov edx, 1; shl rdx, cl; not rdx; and rax, rdx`.
- **L14** `btc` toggles it.
- **L17–L19** `bt` copies the bit into CF without changing `rdi`; `setc` turns it into 0 or 1. Note that `n` arrives as a 32-bit `unsigned`: the upper half of `rsi` isn't guaranteed to be zero by the ABI, but `bt` with a 64-bit register operand only uses the count modulo 64, so stray upper bits don't matter here.
:::

## 8.2 Shifts

| Instruction | Operation | Vacated bits | CF |
|---|---|---|---|
| `shl dst, k` / `sal` | shift left | zeros enter at the right | last bit shifted out |
| `shr dst, k` | logical shift right | zeros enter at the left | last bit shifted out |
| `sar dst, k` | arithmetic shift right | copies of the sign bit enter | last bit shifted out |

The count `k` is an immediate or the register `cl` (only `cl`!), and it is **masked to 6 bits** for 64-bit operands (5 bits for 32-bit and smaller): `shl rax, 64` shifts by 0, not by 64. A count of 0 changes nothing, not even the flags. With BMI2, `shlx`, `shrx` and `sarx` take the count in any register, have three operands and don't touch the flags.

Shifting is multiplication and division by powers of two:

- `shl x, k` = x · 2ᵏ (modulo 2⁶⁴);
- `shr x, k` = ⌊x / 2ᵏ⌋ for **unsigned** x;
- `sar x, k` = ⌊x / 2ᵏ⌋ for **signed** x, rounding toward **−∞**: `sar` of −7 by 1 gives −4, whereas C's `-7 / 2` is −3. That's why compilers add a correction before `sar` when dividing a signed value by a power of two (Module 7).

**Double-precision shifts** `shld dst, src, k` and `shrd dst, src, k` shift `dst` and fill the vacated bits from `src`: `shrd rax, rdx, 4` shifts the 128-bit value `rdx:rax` right by 4 into `rax`. They make multi-word shifts easy.

**Rotates** `rol` and `ror` shift bits out of one end and back in at the other; `rcl` and `rcr` rotate through CF (a 65-bit rotation). Rotations appear in hash functions and ciphers (SHA-256, ChaCha20) and in byte swapping (`rol ax, 8` swaps the two bytes of `ax`).

:::quiz single
`rax` = −20. What do `shr rax, 2` and `sar rax, 2` leave?
- [ ] −5 and −5
- [x] a huge positive number (2⁶² − 5) and −5
- [ ] −5 and a huge positive number
- [ ] 5 and −5
> −20 is `0xFFFFFFFFFFFFFFEC`. `shr` shifts zeros in from the left: `0x3FFFFFFFFFFFFFFB` = 2⁶² − 5. `sar` copies the sign bit in, giving `0xFFFFFFFFFFFFFFFB` = −5 (here exact, since 4 divides 20).
:::

:::quiz multi
Which statements about x86-64 shifts are true?
- [x] `shl rax, cl` with `cl` = 65 shifts by 1
- [ ] The count can be in any register, as in `shl rax, rdx`
- [x] `sar` rounds toward minus infinity when the shifted-out bits aren't all zero
- [x] After `shl rax, 1`, CF holds the old bit 63
- [ ] `shr eax, 1` leaves bits 32–63 of `rax` unchanged
> The count is masked to 6 bits (65 & 63 = 1). Only `cl` can hold a variable count (BMI2's `shlx` lifts the restriction). And as for every 32-bit operation, `shr eax, 1` zeroes the upper half of `rax`.
:::

:::quiz single
`rdx:rax` holds a 128-bit value. Which instruction shifts it right by 8 bits, putting the new low 64 bits in `rax`?
- [x] `shrd rax, rdx, 8` (followed by `shr rdx, 8` for the high half)
- [ ] `shr rax, 8`
- [ ] `ror rax, 8`
- [ ] `sar rdx, 8`
> `shrd rax, rdx, 8` shifts `rax` right by 8 and fills its top 8 bits with the low 8 bits of `rdx`. A plain `shr rax, 8` would lose those bits; `ror` would rotate `rax`'s own low bits to the top.
:::

:::quiz single
What does `rol ax, 8` do to `ax` = `0x1234`?
- [ ] `0x3400`
- [x] `0x3412`: it swaps the two bytes
- [ ] `0x0012`
- [ ] `0x2341`
> Rotating a 16-bit value by 8 moves the high byte to the low position and vice versa: a byte swap for 16-bit values (there's no 16-bit `bswap`).
:::

## 8.3 Bit fields

A **bit field** is a group of adjacent bits holding a small value: the fields of a machine instruction (Module 3's RISC-V decoder), colour components in RGB565, flags in a status word, packed structures in network headers.

- **Extract** `len` bits starting at bit `pos`: `(x >> pos) & ((1 << len) − 1)`.
- **Insert** `v` into that field: `x = (x & ~(mask << pos)) | ((v & mask) << pos)`.
- **Sign-extend** a field: shift it to the top (`shl x, 64 − pos − len`) then `sar x, 64 − len` (Module 3).

BMI1 and BMI2 add instructions that do these in one step:

| Instruction | Operation |
|---|---|
| `bextr dst, src, ctl` (BMI1) | extract a field: start in bits 0–7 of `ctl`, length in bits 8–15 |
| `bzhi dst, src, n` (BMI2) | zero the bits from position `n` upward (keep the low `n` bits) |
| `pdep dst, src, mask` (BMI2) | deposit the low bits of `src` at the positions of the 1s in `mask` |
| `pext dst, src, mask` (BMI2) | extract the bits of `src` at the positions of the 1s in `mask`, packed together |
| `shlx` / `shrx` / `sarx` (BMI2) | shifts by a count in any register, without flags |
| `rorx dst, src, imm` (BMI2) | rotate right without flags |

`pext` and `pdep` are surprisingly powerful (interleaving bits for Morton codes, chess move generation, gathering scattered flags), but they are slow (microcoded) on AMD processors before Zen 3. When in doubt, write the shift-and-mask version first.

:::exercise Extract a bit field
Write `unsigned long extract(unsigned long x, unsigned pos, unsigned len)` in x86-64: return the `len`-bit field of `x` starting at bit `pos`, for 1 ≤ `len` ≤ 63 and `pos + len` ≤ 64. Use shifts and a mask built with `shl` (the shift count must be in `cl`).
```asm starter
    .intel_syntax noprefix
    .text
    .globl extract
extract:
    mov rax, rdi
    mov ecx, esi
    shr rax, cl
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl extract
extract:
    mov rax, rdi
    mov ecx, esi
    shr rax, cl            # bring the field down to bit 0
    mov ecx, edx
    mov edx, 1
    shl rdx, cl            # 1 << len
    dec rdx                # mask = (1 << len) - 1: len ones
    and rax, rdx           # keep only the field
    ret
```
```c tests
unsigned long extract(unsigned long x, unsigned pos, unsigned len);
int main(void) {
    CHECK_HEX(extract(0xABCD, 4, 8), 0xBC);
    CHECK_HEX(extract(0xABCD, 0, 4), 0xD);
    CHECK_HEX(extract(0xFFFFFFFFFFFFFFFFUL, 60, 4), 0xF);
    CHECK_HEX(extract(0x123456789ABCDEF0UL, 32, 32), 0x12345678);
    CHECK_HEX(extract(0xFFFFFFFFFFFFFFFFUL, 1, 63), 0x7FFFFFFFFFFFFFFFUL);
    CHECK_HEX(extract(0xffb58513, 20, 12), 0xffb);      /* the I-type immediate of Module 3 */
    return CM_DONE();
}
```
- **L5–L7** The shift count must be in `cl`: copy `pos` into `ecx`, then shift right so the field starts at bit 0. The starter stopped here, so the bits *above* the field were still there (`extract(0xABCD, 4, 8)` returned `0xABC`).
- **L8–L11** Build the mask: `1 << len`, minus one, gives `len` ones. `len` arrives in `edx`, so it's moved to `ecx` before `rdx` is reused for the mask. (For `len` = 64 this method fails, because the shift count is masked to 0: `1 << 64` would be 1, and the mask 0. That's why the exercise excludes it; `bzhi rax, rax, rdx` handles all lengths in one instruction.)
- **L12** AND keeps only the field.
:::

:::quiz multi
With BMI2, `pext rax, rdi, rsi` and `rsi` = `0xF0`, `rdi` = `0xABCD`. Which statements are true?
- [x] The result is `0xC`: the bits of `rdi` at the mask's positions 4–7, packed into the low bits
- [ ] The result is `0xC0`
- [x] `pdep rax, rax, rsi` would put those 4 bits back at positions 4–7
- [ ] `pext` requires the mask's 1 bits to be contiguous
> `0xABCD` has `0xC` in bits 4–7; `pext` packs the selected bits into the low end. The mask can be any pattern of 1s: that's what makes `pext`/`pdep` more general than shift-and-mask.
:::

## 8.4 Counting bits

| Instruction | Result | For 0 |
|---|---|---|
| `popcnt dst, src` | number of 1 bits | 0 |
| `lzcnt dst, src` (ABM/BMI) | number of leading zeros (from bit 63 down) | 64 (and CF = 1) |
| `tzcnt dst, src` (BMI1) | number of trailing zeros (from bit 0 up) | 64 (and CF = 1) |
| `bsr dst, src` | index of the highest set bit | **undefined** result, ZF = 1 |
| `bsf dst, src` | index of the lowest set bit | **undefined** result, ZF = 1 |

`bsr`/`bsf` are the old (386) versions; `lzcnt`/`tzcnt` are the modern ones, defined for 0. Beware: on a processor without `lzcnt`, the `lzcnt` encoding is decoded as `bsr` (it's `bsr` with a `rep` prefix), which silently computes something else. All x86-64 processors from the last decade have both.

Useful formulas: ⌊log₂ x⌋ = 63 − `lzcnt`(x) = `bsr`(x) for x > 0; the number of bits needed to represent x is 64 − `lzcnt`(x); x is a power of two iff `popcnt`(x) = 1.

**Classic tricks** (each one instruction or two, and each the subject of a BMI1 instruction):

| Expression | Effect | x = `0b0101_1000` | BMI1 |
|---|---|---|---|
| `x & (x − 1)` | clear the lowest set bit | `0b0101_0000` | `blsr` |
| `x & −x` | isolate the lowest set bit | `0b0000_1000` | `blsi` |
| `x ^ (x − 1)` | mask up to and including the lowest set bit | `0b0000_1111` | `blsmsk` |
| `~x & (x + 1)` | isolate the lowest *clear* bit | `0b0000_0001` | |

:::quiz single
What does `lzcnt rax, rdi` return for `rdi` = 1000?
- [ ] 10
- [x] 54
- [ ] 9
- [ ] 3
> 1000 is between 2⁹ = 512 and 2¹⁰ = 1024, so its highest set bit is bit 9 and it needs 10 bits. Leading zeros = 64 − 10 = 54. (`bsr` would return 9.)
:::

:::quiz multi
For x = `0b0110_1000` (104), which results are correct?
- [x] `x & (x − 1)` = `0b0110_0000`
- [x] `x & −x` = `0b0000_1000`
- [x] `tzcnt` gives 3
- [ ] `popcnt` gives 4
- [x] `lzcnt` (64-bit) gives 57
> x has bits 3, 5 and 6 set: three ones. The lowest set bit is bit 3; the highest is bit 6, so 64 − 7 = 57 leading zeros.
:::

:::exercise Population count without popcnt
Write `long count_ones(unsigned long x)` in x86-64 **without** `popcnt`, using the SWAR ("SIMD within a register") method: count bits in pairs, then nibbles, then bytes, then add the byte counts with a multiplication:

1. `x = x − ((x >> 1) & 0x5555555555555555)` (each 2-bit field now holds its own count);
2. `x = (x & 0x3333333333333333) + ((x >> 2) & 0x3333333333333333)` (4-bit counts);
3. `x = (x + (x >> 4)) & 0x0F0F0F0F0F0F0F0F` (8-bit counts);
4. `(x * 0x0101010101010101) >> 56` (the sum of all bytes lands in the top byte).
```asm starter
    .intel_syntax noprefix
    .text
    .globl count_ones
count_ones:
    xor eax, eax
1:  test rdi, rdi
    jz 2f
    inc rax
    shr rdi, 2
    jmp 1b
2:  ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl count_ones
count_ones:
    mov rax, rdi
    shr rax, 1
    movabs rcx, 0x5555555555555555
    and rax, rcx
    sub rdi, rax                      # 2-bit counts
    movabs rcx, 0x3333333333333333
    mov rax, rdi
    and rax, rcx
    shr rdi, 2
    and rdi, rcx
    add rax, rdi                      # 4-bit counts
    mov rdi, rax
    shr rdi, 4
    add rax, rdi
    movabs rcx, 0x0F0F0F0F0F0F0F0F
    and rax, rcx                      # 8-bit counts
    movabs rcx, 0x0101010101010101
    imul rax, rcx                     # top byte = sum of all bytes
    shr rax, 56
    ret
```
```c tests
long count_ones(unsigned long x);
int main(void) {
    CHECK_INT(count_ones(0), 0);
    CHECK_INT(count_ones(1), 1);
    CHECK_INT(count_ones(0xFF), 8);
    CHECK_INT(count_ones(0xFFFFFFFFFFFFFFFFUL), 64);
    CHECK_INT(count_ones(0x123456789ABCDEF0UL), 32);
    CHECK_INT(count_ones(0x8000000000000001UL), 2);
    CHECK_INT(count_ones(0xAAAAAAAAAAAAAAAAUL), 32);
    return CM_DONE();
}
```
- **L5–L9** Step 1. In each 2-bit pair `ab` (value 2a + b), subtracting `a` (the high bit shifted down and masked) leaves a + b, the number of ones in the pair. No borrow crosses pairs, because 2a + b − a ≥ 0.
- **L10–L15** Step 2: add neighbouring 2-bit counts into 4-bit counts (each at most 4, which fits). The 64-bit constants need `movabs` (or a `mov` into a register): `and` can't take a 64-bit immediate.
- **L16–L20** Step 3: add neighbouring nibbles. Each byte now holds the count of its own 8 bits (at most 8); masking after the addition is safe because 8 fits in a nibble.
- **L21–L23** Step 4: multiplying by `0x0101…01` adds `x << 0`, `x << 8`, …, `x << 56`: the top byte receives the sum of all eight byte counts (at most 64, which fits in a byte). Shift it down.
- The starter counted loop iterations while shifting by 2: that's the number of bit *pairs* up to the highest set bit, not the number of ones. A correct loop version (`x &= x − 1` until 0) takes as many iterations as there are ones; SWAR takes 17 instructions regardless, and `popcnt` takes one.
:::

:::exercise Next power of two
Write `unsigned long next_pow2(unsigned long x)` in x86-64: the smallest power of two ≥ `x` (return 1 for `x` = 0 or 1; assume `x` ≤ 2⁶³). Use `bsr` on `x − 1` to find the position of its highest set bit, then shift 1 left by that position plus one.
```asm starter
    .intel_syntax noprefix
    .text
    .globl next_pow2
next_pow2:
    bsr rcx, rdi
    mov eax, 1
    shl rax, cl
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl next_pow2
next_pow2:
    mov eax, 1
    cmp rdi, 1
    jbe 1f                 # x = 0 or 1: the answer is 1
    lea rcx, [rdi - 1]
    bsr rcx, rcx           # index of the highest set bit of x - 1
    inc ecx                # one position higher
    shl rax, cl            # 1 << (index + 1)
1:  ret
```
```c tests
unsigned long next_pow2(unsigned long x);
int main(void) {
    CHECK_UINT(next_pow2(0), 1);
    CHECK_UINT(next_pow2(1), 1);
    CHECK_UINT(next_pow2(2), 2);
    CHECK_UINT(next_pow2(3), 4);
    CHECK_UINT(next_pow2(1000), 1024);
    CHECK_UINT(next_pow2(1024), 1024);
    CHECK_UINT(next_pow2(1025), 2048);
    CHECK_UINT(next_pow2(0x8000000000000000UL), 0x8000000000000000UL);
    return CM_DONE();
}
```
- **L5–L7** 0 and 1 are special: `x − 1` would be −1 (all ones) or 0, and `bsr` of 0 is undefined. `jbe` is the unsigned "below or equal".
- **L8–L9** Using `x − 1` makes exact powers of two map to themselves: for 1024, `x − 1` = 1023, whose highest bit is 9, giving 1 << 10 = 1024. The starter used `bsr` on `x` itself and didn't add one, so it returned the power of two *below* (or equal to) `x`: 512 for 1000.
- **L10–L11** `inc ecx` then `shl rax, cl`. With `lzcnt` the same is `64 − lzcnt(x − 1)` as the shift count; `bsr` works on every x86-64 processor.
:::

## 8.5 Bits on ARM64

| Operation | ARM64 |
|---|---|
| and, or, xor | `and`, `orr`, `eor` (register, or a "bitmask immediate") |
| with an inverted second operand | `bic` (and-not), `orn`, `eon` |
| test | `tst x0, x1` (= `ands xzr, x0, x1`) |
| shifts | `lsl`, `lsr`, `asr`, `ror` (immediate or register count) |
| shifted operands for free | `add x0, x1, x2, lsl 3`, `and x0, x1, x2, lsr 7`, `orr …, ror 16` |
| extract a field | `ubfx x0, x1, pos, len` (unsigned), `sbfx` (signed) |
| insert a field | `bfi x0, x1, pos, len`; `bfxil` (insert at the bottom) |
| count / reverse | `clz`, `cls` (leading sign bits), `rbit` (reverse bits), `rev` (bytes) |
| population count | via the vector unit: `fmov d0, x0` / `cnt v0.8b, v0.8b` / `addv b0, v0.8b` |

The **bitfield** instructions make packing and unpacking cheap: one instruction per field, both directions.

:::exercise ARM64: pack an RGB565 pixel
RGB565 packs a colour into 16 bits: red in bits 11–15 (5 bits), green in bits 5–10 (6 bits), blue in bits 0–4 (5 bits). Write `unsigned rgb565(unsigned r, unsigned g, unsigned b)` in ARM64, where `r` and `b` are 0–31 and `g` is 0–63, using `bfi` (bitfield insert) to place each component.
```arm64 starter
    .text
    .globl rgb565
rgb565:
    orr w0, w0, w1
    orr w0, w0, w2
    ret
```
```arm64 solution
    .text
    .globl rgb565
rgb565:
    mov w3, w2               // blue in bits 0-4
    bfi w3, w1, 5, 6         // insert green (6 bits) at bit 5
    bfi w3, w0, 11, 5        // insert red (5 bits) at bit 11
    mov w0, w3
    ret
```
```c tests
unsigned rgb565(unsigned r, unsigned g, unsigned b);
int main(void) {
    CHECK_HEX(rgb565(31, 63, 31), 0xFFFF);
    CHECK_HEX(rgb565(31, 0, 0), 0xF800);
    CHECK_HEX(rgb565(0, 63, 0), 0x07E0);
    CHECK_HEX(rgb565(0, 0, 31), 0x001F);
    CHECK_HEX(rgb565(16, 32, 16), 0x8410);
    return CM_DONE();
}
```
- **L4** Start with blue, which already sits in bits 0–4.
- **L5** `bfi w3, w1, 5, 6` takes the low 6 bits of `w1` and writes them into bits 5–10 of `w3`, leaving the other bits of `w3` unchanged. It's equivalent to `w3 = (w3 & ~(0x3F << 5)) | ((w1 & 0x3F) << 5)`, four operations in one.
- **L6** Red's 5 bits go to 11–15. The starter ORed the components without shifting them, so they all overlapped in the low bits.
- **L7** Return the result in `w0`. The reverse operation, unpacking, is `ubfx w1, w0, 5, 6` for green, and so on.
:::

:::quiz single
What does `ubfx x0, x1, 8, 4` compute on ARM64?
- [ ] `x0 = x1 << 8 & 0xF`
- [x] `x0 = (x1 >> 8) & 0xF`: the 4-bit field starting at bit 8, zero-extended
- [ ] `x0 = x1 & 0xF00`
- [ ] It inserts 4 bits of `x1` at bit 8 of `x0`
> `ubfx` (unsigned bitfield extract) shifts the field down and masks it; `sbfx` would sign-extend it instead; `bfi` is the insert.
:::

## 8.6 Bits on RISC-V

Base RISC-V has `and`, `or`, `xor` (and `andi`, `ori`, `xori` with 12-bit sign-extended immediates; `not` is `xori rd, rs, -1`), and shifts `sll`, `srl`, `sra` (register count, masked to 6 bits), `slli`, `srli`, `srai` (immediate), plus the 32-bit `sllw`, `srlw`, `sraw` variants. Everything else is built from those, unless the processor implements the bit-manipulation extensions:

| Extension | Instructions |
|---|---|
| Zba | `sh1add`, `sh2add`, `sh3add`, `add.uw`, `slli.uw` (address arithmetic) |
| Zbb | `andn`, `orn`, `xnor`, `clz`, `ctz`, `cpop` (popcount), `min`, `max`, `minu`, `maxu`, `sext.b`, `sext.h`, `zext.h`, `rol`, `ror`, `rori`, `rev8`, `orc.b` |
| Zbs | `bset`, `bclr`, `binv`, `bext` (single-bit operations, like x86's `bts`/`btr`/`btc`/`bt`) |

The RVA22 and RVA23 application profiles (the baseline for Linux-capable RISC-V processors) include Zba, Zbb and Zbs.

:::exercise RISC-V: parity
Write `parity(x)` in RISC-V (base instructions only): return 1 if the 64-bit value in `a0` has an odd number of 1 bits, else 0. Fold the value onto itself with XOR: `x ^= x >> 32`, then 16, 8, 4, 2, 1; bit 0 then holds the XOR of all 64 bits.
```riscv starter
    .globl parity
    .text
parity:
    srli t0, a0, 1
    xor a0, a0, t0
    andi a0, a0, 1
    ret
```
```riscv solution
    .globl parity
    .text
parity:
    srli t0, a0, 32
    xor a0, a0, t0         # bits 0-31 now hold the XOR of the two halves
    srli t0, a0, 16
    xor a0, a0, t0
    srli t0, a0, 8
    xor a0, a0, t0
    srli t0, a0, 4
    xor a0, a0, t0
    srli t0, a0, 2
    xor a0, a0, t0
    srli t0, a0, 1
    xor a0, a0, t0         # bit 0 = XOR of all 64 bits
    andi a0, a0, 1
    ret
```
```riscv tests
    .globl tests
    .text
tests:
    addi sp, sp, -16
    sd ra, 8(sp)
    li a0, 0
    call parity
    CHECK_EQ a0, 0, "parity(0) == 0"
    li a0, 7
    call parity
    CHECK_EQ a0, 1, "parity(7) == 1"
    li a0, 0x8000000000000001
    call parity
    CHECK_EQ a0, 0, "parity(2 bits far apart) == 0"
    li a0, 0x8000000000000000
    call parity
    CHECK_EQ a0, 1, "parity(top bit) == 1"
    li a0, -1
    call parity
    CHECK_EQ a0, 0, "parity(64 ones) == 0"
    ld ra, 8(sp)
    addi sp, sp, 16
    ret
```
- **L4–L5** XOR the upper half onto the lower half. The parity of the whole value is now the parity of bits 0–31 (the upper bits still hold garbage, but they're never looked at again).
- **L6–L15** Halve the width each time: 16, 8, 4, 2, 1. After six folds, bit 0 is the XOR of all 64 original bits. The starter folded only once, so it combined just bits 0 and 1.
- **L16** Keep bit 0. With Zbb: `cpop a0, a0; andi a0, a0, 1`. On x86 the PF flag gives the parity of the *low byte* only, which is why x86 code also folds first (or uses `popcnt`).
:::

:::quiz multi
Which RISC-V instruction sequences compute `a0 = ~a0` (bitwise NOT)?
- [x] `xori a0, a0, -1`
- [x] `not a0, a0` (pseudo-instruction)
- [ ] `sub a0, zero, a0`
- [x] `xnor a0, a0, zero` (Zbb)
> XOR with all ones inverts every bit; `not` is the assembler's name for `xori rd, rs, -1`. `sub a0, zero, a0` is negation (two's complement), which is NOT plus one. `xnor` with zero is NOT of (a0 XOR 0).
:::

## 8.7 The lowest set bit, and its whole family

One observation explains half of all bit tricks. Subtracting 1 from a number flips its lowest 1 and all the zeros below it, and touches nothing above:

```text
x         = 0 1 0 1 1 0 0 0
x - 1     = 0 1 0 1 0 1 1 1      the lowest 1 became 0, and the zeros below it became 1
x & (x-1) = 0 1 0 1 0 0 0 0      the lowest 1 is gone
```

Combine `x` with `x - 1`, `x + 1` or `−x`, and you get a small family. The instructions in the last column (BMI1) do it in one step:

| Expression | What it gives for `01011000` | Used for | x86 |
|---|---|---|---|
| `x & (x − 1)` | `01010000` | remove the lowest 1; is x a power of two? | `blsr` |
| `x & −x` | `00001000` | keep only the lowest 1 | `blsi` |
| `x ^ (x − 1)` | `00001111` | mask up to and including the lowest 1 | `blsmsk` |
| `x \| (x − 1)` | `01011111` | fill the zeros below the lowest 1 | — |
| `x \| (x + 1)` | `01011001` | set the lowest 0 | — |
| `~x & (x − 1)` | `00000111` | mask of the trailing zeros | — |

**Visiting every set bit.** This is the pattern behind bitmap indexes, chess engines and the SIMD string code of Module 16. The loop runs once per 1, not once per bit:

```asm norun
1:  tzcnt rcx, rdi          # the position of the lowest 1
    ...                     # use rcx
    blsr rdi, rdi           # remove that 1 (sets ZF when nothing is left)
    jnz 1b
```

:::quiz single
What does `x & −x` give for x = 40 (binary `101000`)?
- [ ] 32
- [x] 8
- [ ] 3
- [ ] 39
> Forty is 32 + 8. The lowest 1 is the 8. −x is the complement plus one, which agrees with x only at the lowest 1.
:::

:::exercise The next number with the same number of ones
Write `unsigned long next_same(unsigned long x)` in x86-64: the smallest number above `x` that has just as many 1 bits. For example, `0011` → `0101` → `0110` → `1001`. Stepping through these numbers lists all ways to choose k things out of n. Assume x ≠ 0 and that the answer fits.
:::hint
Let `low = x & −x` and `r = x + low`. The addition moves the lowest block of ones up by one place, and `(x ^ r) >> 2 >> tz(x)` rebuilds the ones that must fall to the bottom. The answer is `r` OR that.
:::
```asm starter
    .intel_syntax noprefix
    .text
    .globl next_same
next_same:
    mov rax, rdi
    neg rax
    and rax, rdi
    add rax, rdi
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl next_same
next_same:
    mov rax, rdi
    neg rax
    and rax, rdi            # low = x & -x
    add rax, rdi            # r = x + low: the block of ones carries upwards
    bsf rcx, rdi            # tz = position of the lowest 1
    xor rdi, rax            # the bits that changed: (ones in the block) + 1 ones
    shr rdi, 2              # two of them are accounted for in r
    shr rdi, cl             # move the rest down to bit 0
    or rax, rdi
    ret
```
```c tests
unsigned long next_same(unsigned long x);
int main(void) {
    CHECK_UINT(next_same(3), 5);
    CHECK_UINT(next_same(5), 6);
    CHECK_UINT(next_same(6), 9);
    CHECK_UINT(next_same(0x58), 0x61);
    int n = 1;
    unsigned long x = 0x1F;
    while ((x = next_same(x)) < (1UL << 10)) n++;
    CHECK_INT(n, 252);
    return CM_DONE();
}
```
- **L5–L7** `x & −x` isolates the lowest 1.
- **L8** Adding it makes the lowest block of ones carry into the zero above: `01011000` + `00001000` = `01100000`. One 1 has moved up, but the others of that block are now missing.
- **L9–L12** `x ^ r` marks every position that changed. For a block of k ones that is k + 1 bits. We need k − 1 of them at the bottom, so shift out two more than the block's position.
- **L13** Combine. The starter forgot to put the missing ones back.
- The last test counts all 10-bit numbers with five ones: 252, which is "10 choose 5". The trick is known as *Gosper's hack*.
:::

## 8.8 Gray code: change one bit at a time

Counting from 3 (`011`) to 4 (`100`) changes three bits at once. If a sensor on a turning shaft is read in the middle of that change, it can report almost anything. **Gray code** orders the numbers so that neighbours differ in exactly one bit:

| n | binary | Gray |
|---|---|---|
| 0 | `000` | `000` |
| 1 | `001` | `001` |
| 2 | `010` | `011` |
| 3 | `011` | `010` |
| 4 | `100` | `110` |
| 5 | `101` | `111` |

Encoding takes one shift and one XOR: **gray = n ^ (n >> 1)**. Every bit is compared with its left neighbour.

Decoding goes the other way: each binary bit is the XOR of *all* Gray bits at its position and above. A loop would need 63 steps, but **doubling** does it in 6. XOR with the value shifted by 32, then by 16, 8, 4, 2 and 1. After each step every bit has collected twice as many neighbours. This halving idea returns in population counts, bit reversal and SIMD reductions.

:::exercise Decode a Gray code
Write `unsigned long ungray(unsigned long g)` in x86-64, using the doubling method.
```asm starter
    .intel_syntax noprefix
    .text
    .globl ungray
ungray:
    mov rax, rdi
    shr rax, 1
    xor rax, rdi
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl ungray
ungray:
    mov rax, rdi
    .irp k, 32, 16, 8, 4, 2, 1
    mov rcx, rax
    shr rcx, \k             # the bits k places further up
    xor rax, rcx            # every bit now covers twice as many positions
    .endr
    ret
```
```c tests
unsigned long ungray(unsigned long g);
int main(void) {
    CHECK_UINT(ungray(6), 4);
    CHECK_UINT(ungray(7), 5);
    int ok = 1;
    for (unsigned long n = 0; n < 100000; n++) if (ungray(n ^ (n >> 1)) != n) ok = 0;
    CHECK(ok);
    unsigned long big = 0xDEADBEEF12345678UL;
    CHECK_HEX(ungray(big ^ (big >> 1)), big);
    return CM_DONE();
}
```
- **L6** `.irp` is an assembler loop: it writes the next three lines six times, once per value of `k` (Module 17).
- **L7–L9** After the steps 32, 16 and so on, bit *i* holds the XOR of all bits from *i* up to 63.
- The starter *encoded* the number again instead of decoding it.
:::

## 8.9 Packed arrays: when a byte is too much

A million numbers between 0 and 1,000 need only 10 bits each. Stored as `int`, they take 4 MB, and packed tightly, 1.25 MB. Databases, search engines and genome software store their data like this, because less memory also means fewer cache misses.

Element i of k bits starts at bit position i · k. That is byte (i · k) >> 3, and inside that byte, bit (i · k) & 7. An element may cross a byte border, and even a word border. The trick is to load **eight bytes from the byte address, unaligned**. Then the element is certainly inside, as long as k is at most 57. Shift it down, and cut off the rest.

:::exercise Read from a packed array
Write `unsigned long get_packed(const void *a, unsigned long i, unsigned k)` in x86-64: element i of an array of k-bit numbers, for 1 ≤ k ≤ 57. (The array has 8 spare bytes at its end.)
:::hint
Position = i · k. Load the qword at `a + (position >> 3)`, shift right by `position & 7`, then keep the low k bits: `bzhi` does it, or a mask (1 << k) − 1.
:::
```asm starter
    .intel_syntax noprefix
    .text
    .globl get_packed
get_packed:
    mov eax, edx
    imul rax, rsi
    mov r8, rax
    shr r8, 3
    mov rax, qword ptr [rdi + r8]
    mov ecx, edx
    mov r9, -1
    shl r9, cl
    not r9
    and rax, r9
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl get_packed
get_packed:
    mov ecx, edx
    imul rcx, rsi               # the bit position
    mov r8, rcx
    shr r8, 3                   # the byte in which it starts
    mov rax, qword ptr [rdi + r8]
    and ecx, 7                  # the bit inside that byte
    shr rax, cl
    mov ecx, edx
    mov r9, -1
    shl r9, cl
    not r9                      # k ones
    and rax, r9
    ret
```
```c tests
unsigned long get_packed(const void *a, unsigned long i, unsigned k);
static void put(unsigned char *a, unsigned long i, unsigned k, unsigned long v) {
    for (unsigned b = 0; b < k; b++) { unsigned long p = i * k + b; if (v >> b & 1) a[p / 8] |= 1 << p % 8; }
}
int main(void) {
    int bad = 0;
    for (unsigned k = 1; k <= 57; k++) {
        unsigned char a[100 * 8 + 16] = {0};
        unsigned long m = (1UL << k) - 1;
        for (unsigned long i = 0; i < 100; i++) put(a, i, k, i * 0x9E3779B97F4A7C15UL & m);
        for (unsigned long i = 0; i < 100; i++) bad += get_packed(a, i, k) != (i * 0x9E3779B97F4A7C15UL & m);
    }
    CHECK_INT(bad, 0);
    return CM_DONE();
}
```
- **L5–L8** Position in bits, then in bytes.
- **L9** One unaligned load covers the element wherever it lies: at most 7 bits of offset plus 57 bits of data are 64.
- **L10–L11** Move the element down to bit 0. The starter left this out, which goes unnoticed for k = 8, 16 or 32.
- **L12–L16** The mask with k ones: shift all ones up by k, and invert.
:::

## This module on one page

- **AND** with a mask clears bits, **OR** sets them, **XOR** flips them, `test` looks without changing.
- `shr` fills with zeros (unsigned), `sar` repeats the sign (signed).
- Extract a field: shift right, then mask. Insert a field: clear the place, shift the value left, then OR.
- `x & (x − 1)` removes the lowest 1. If the result is 0, x was a power of two (or 0).
- `popcnt` counts ones, `tzcnt` finds the lowest 1, `lzcnt` counts the zeros at the top.

**Common mistakes**

| Mistake | Remedy |
|---|---|
| Shifting by 64 to get 0 | the count is taken modulo 64: treat that case separately |
| `sar` on unsigned data | `shr` |
| `bsf` of 0 | the result is not defined: test first, or use `tzcnt`, which gives 64 |
| Shift count in a register other than `cl` | x86 needs `cl`, or BMI2's `shlx` |

## Challenge questions

1. **Swap with XOR.** Explain why `xor a, b; xor b, a; xor a, b` swaps two registers, why it fails when `a` and `b` are the same memory location, and why compilers never use it.

:::answer Answer
After `a ^= b`, `a` holds a₀⊕b₀. Then `b ^= a` gives b₀⊕a₀⊕b₀ = a₀. Then `a ^= b` gives a₀⊕b₀⊕a₀ = b₀. Swapped, without a third register.

If both names refer to the same location (`swap(&x, &x)` in C), the first XOR computes x⊕x = 0, and everything stays 0: the value is destroyed. And it's slow: the three instructions form a strict dependency chain (3 cycles), whereas `xchg reg, reg` or three `mov`s through a spare register can be handled by the register renamer at zero latency. Registers are rarely so scarce that saving one matters. The trick survives as a puzzle and as the core of XOR-linked lists, not in real code.
:::

2. **Branch-free minimum.** Write `long min(long a, long b)` without branches or `cmov`, using `sub`, `sar` and logical operations. Then write the version you would actually use.

:::answer Answer
With `d = b − a` (assuming no overflow) and `m = d >> 63` (arithmetic: all ones if b < a, else 0), `min = a + (d & m)`: if b < a we add d and get b, otherwise we add 0 and keep a.

```asm norun
    mov rax, rsi
    sub rax, rdi           # d = b - a
    mov rdx, rax
    sar rdx, 63            # m = -1 if b < a else 0
    and rax, rdx           # d & m
    add rax, rdi           # a + (d & m)
```

It breaks if `b − a` overflows (for example a = LONG_MIN, b = 1). The version to use is `cmp` + `cmov`, which is correct for all inputs, branch-free and shorter:

```asm norun
    mov rax, rdi
    cmp rsi, rdi
    cmovl rax, rsi         # if b < a: rax = b
```

The arithmetic trick matters on machines without conditional moves, inside SIMD code (where comparisons produce all-ones masks: Module 15), and in constant-time cryptography, where you can't trust the compiler to keep a `cmov`.
:::

3. **Morton codes with pdep.** A Morton (Z-order) code interleaves the bits of two 32-bit coordinates x and y: bit i of x goes to bit 2i, bit i of y to bit 2i+1. Write it with BMI2 `pdep`, and explain why this layout is useful.

:::answer Answer
`pdep` deposits the low bits of its source at the positions of the 1 bits of the mask:

```asm norun
morton:                              # rdi = x, rsi = y (32-bit values)
    movabs rcx, 0x5555555555555555   # even bit positions
    pdep rax, rdi, rcx               # x's bits to positions 0, 2, 4, ...
    movabs rcx, 0xAAAAAAAAAAAAAAAA   # odd bit positions
    pdep rdx, rsi, rcx               # y's bits to positions 1, 3, 5, ...
    or rax, rdx
    ret
```

`pext` with the same masks reverses it. Without BMI2 it takes about a dozen shift/mask steps per coordinate ("spreading" the bits with magic numbers). Z-order layout keeps points that are close in 2-D close in memory, so 2-D tiles map to contiguous ranges: it improves cache locality for images, matrices and textures (GPUs store textures this way), and quadtrees and spatial indexes (geohashes) use it to turn 2-D range queries into 1-D ones.
:::

## Plan your project: a sieve on bits

Count the primes below N = 1 000 000 with the **Sieve of Eratosthenes**, storing one bit per number, and print the count and the first 20 primes. Expected: 78 498 primes; 2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47, 53, 59, 61, 67, 71.

**Design decisions**

- *One bit per number.* N bits are N/64 = 15 625 64-bit words (122 KiB, which fits in L2). Bit `k` lives in word `k >> 6`, at position `k & 63`.
- *Marking composites.* For each prime p (p² ≤ N), clear the bits of p², p² + p, …. Use a bit array where 1 means "possibly prime": start with all ones, clear 0 and 1.
- *bt/btr with memory operands?* `btr qword ptr [rdi], rax` accepts a bit offset of any size and finds the word itself, but it's microcoded and slow. Compute the word address (`shr` by 6, scaled index) and use `btr` on a register or memory word with a bit number below 64, and compare the speed.
- *Counting.* After sieving, sum `popcnt` over all words (masking off the bits ≥ N in the last word).
- *Printing the first primes*: scan the bits with `bt` (or with `tzcnt` and `blsr` to jump from one set bit to the next).

**Milestones**: (1) allocate and initialise the bit array in `.bss` (`rep stosq` or a loop); (2) the marking loops, tested for N = 100 (25 primes); (3) counting with `popcnt`; (4) printing the first 20 primes; (5) N = 1 000 000.

**Extensions**: store only odd numbers (halving memory and work); segment the sieve into 32 KiB blocks that fit in L1; compare the run time of the slow `btr [mem], reg` form with the word-address form.

:::answer Full solution with line-by-line explanation
```asm
    .intel_syntax noprefix
    .equ N, 1000000
    .equ WORDS, (N + 63) / 64
    .section .rodata
fmt_count: .asciz "primes below %d: %ld\n"
fmt_p:     .asciz "%ld "
fmt_nl:    .asciz "\n"
    .bss
    .balign 64
bits: .zero WORDS * 8

    .text
    .globl main
main:
    push rbx
    push r12
    push r13
    lea rbx, [rip + bits]
    mov ecx, WORDS                   # set every bit to 1: "possibly prime"
    mov rdi, rbx
    mov rax, -1
    rep stosq                        # store rax into rcx qwords at [rdi]
    and qword ptr [rbx], -4          # 0 and 1 are not prime (clear bits 0 and 1)
    mov r12d, 2                      # p = 2
1:  mov rax, r12
    imul rax, r12                    # p * p
    cmp rax, N
    jae 4f                           # p*p >= N: sieving is done
    mov rdx, r12
    shr rdx, 6
    mov rcx, qword ptr [rbx + rdx*8]
    bt rcx, r12                      # is p still marked prime? (bit p & 63 of its word)
    jnc 3f
2:  mov rdx, rax                     # clear bit k = p*p, p*p + p, ...
    shr rdx, 6                       # word index k / 64
    mov rcx, qword ptr [rbx + rdx*8] # load the word
    btr rcx, rax                     # register form: clears bit k mod 64
    mov qword ptr [rbx + rdx*8], rcx # store the word back
    add rax, r12
    cmp rax, N
    jb 2b
3:  inc r12
    jmp 1b
4:  xor eax, eax                     # count: popcnt over all words
    xor ecx, ecx
5:  popcnt rdx, qword ptr [rbx + rcx*8]
    add rax, rdx
    inc ecx
    cmp ecx, WORDS
    jb 5b
    mov rdx, rax
    lea rdi, [rip + fmt_count]
    mov esi, N
    xor eax, eax
    call printf@PLT
    xor r12d, r12d                   # print the first 20 primes
    xor r13d, r13d                   # how many printed
6:  mov rdx, r12
    shr rdx, 6
    mov rcx, qword ptr [rbx + rdx*8]
    bt rcx, r12
    jnc 7f
    lea rdi, [rip + fmt_p]
    mov rsi, r12
    xor eax, eax
    call printf@PLT
    inc r13d
7:  inc r12
    cmp r13d, 20
    jb 6b
    lea rdi, [rip + fmt_nl]
    xor eax, eax
    call printf@PLT
    xor eax, eax
    pop r13
    pop r12
    pop rbx
    ret
```

- **L2–L3** `N` and the number of 64-bit words, as assembly-time constants. 1 000 000 is a multiple of 64, so the last word has no unused bits.
- **L9–L10** The bit array in `.bss`, aligned to a cache line.
- **L15–L17** Three callee-saved registers: the base address (`rbx`), the candidate `p` (`r12`) and later a counter (`r13`). With the return address that's 32 bytes, so the stack is aligned for `printf`.
- **L19–L22** Fill the array with ones. `rep stosq` stores `rax` into `rcx` consecutive quadwords starting at `rdi` (Module 12 covers the string instructions); it's the fastest simple way to fill memory.
- **L23** Clear bits 0 and 1 (`-4` = `…11111100`).
- **L25–L28** Stop when p² ≥ N: every composite below N has a prime factor ≤ √N, so it has already been crossed out.
- **L29–L33** Is `p` still marked? Load its word and test bit `p mod 64` with the register form of `bt` (which masks the bit number to 6 bits). Composites are skipped: their multiples are already crossed out by their prime factors.
- **L34–L41** Cross out p², p² + p, …. For each `k`, load the word `k / 64`, clear bit `k mod 64` with `btr` on the register, and store the word back. Using `btr` with a *memory* operand and the *full* `k` (`btr qword ptr [rbx], rax`) also works, because with a memory operand and a register bit offset the processor addresses the whole bit string from `rbx` onward. But that form is microcoded and several times slower, and combining it with a computed word address (`[rbx + rdx*8]`) would apply the offset twice: a classic bug.
- **L42–L43** Next candidate.
- **L44–L50** Count the ones: one `popcnt` per word, straight from memory.
- **L51–L55** Print the count.
- **L56–L70** Print primes until 20 have been printed: test each bit in order.
- **L71–L78** Newline, return 0, restore the registers.

Output:

```text
primes below 1000000: 78498
2 3 5 7 11 13 17 19 23 29 31 37 41 43 47 53 59 61 67 71
```

The whole sieve touches a 122 KiB array (it fits in L2) and runs in a few milliseconds. The bit layout uses 8 times less memory than a byte per number, and counting with `popcnt` processes 64 numbers per instruction. Storing only odd numbers would halve both again.
:::

## Five books, one chapter

:::merge
all: AND clears, OR sets, XOR flips, shifts move. With these four and a mask you can pack anything into a register and get it out again.
csapp | uses bit puzzles to teach you to *reason* about words, and not only to use them.
hyde | is the most complete: packing and unpacking, runs of bits, searching, reversing, and packed arrays (section 8.9 here).
kusswurm | introduces the logical and shift instructions with their effect on the flags.
differ: Older texts count bits with loops and tables. Today `popcnt`, `tzcnt` and `pext` do it in one instruction, if the processor has them. This module teaches the trick first, because it explains the instruction, and then the instruction.
:::

**Further reading on this topic**

:::books
hackers | Chapters 2, 5, 7 and 13 | Where these tricks come from, with proofs and many relatives
duntemann | Chapter 9 | Bits, masks and shifts at a beginner's pace
:::
