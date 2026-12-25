---
title: "Integer Arithmetic and the Flags"
part: Part II · x86-64 Core
focus: ★★★ Core
time: 12 h
summary: Every integer arithmetic instruction and what it does to the flags. add, sub, inc, dec, neg, cmp and the six status flags (CF, ZF, SF, OF, PF, AF) in detail; the condition codes for signed and unsigned comparisons; multi-word arithmetic with adc and sbb; multiplication (mul and imul in their one-, two- and three-operand forms, 128-bit products); division (div, idiv, cqo, truncation, the two ways division faults); how compilers divide by constants with multiplication; ARM64 (adds, adcs, madd, smulh, umulh, sdiv, udiv, msub) and RISC-V (mulh*, div, rem and their defined results for division by zero). Project - arbitrary-precision integers: compute 50! exactly with 64-bit limbs, mul/adc chains and a div chain for decimal output.
tag: Add, subtract, multiply, divide, and read the small lights (the flags) that say what happened.
first: 1,2,4,5,9
---

Arithmetic instructions do two things: they compute a result, and (on x86 and ARM64) they record facts about it in the **flags**. Conditional jumps, conditional moves, `set`*cc* and the carry-using instructions all read those flags. This module covers both halves, and the multiplication and division instructions whose operands and results don't fit the usual two-operand pattern.

:::start
plain: Think of a pocket calculator with a few warning lights: "zero", "negative", "didn't fit". Every sum sets the lights, and the next instruction can look at them and decide what to do. Those lights are the **flags**.
can: say what each flag means after an addition or a comparison
can: choose correctly between signed and unsigned conditions
can: multiply and divide without losing half the result or crashing
words: flags, carry flag, overflow flag, condition code, two's complement, sign extension, immediate, idiom
:::

## 7.1 Addition, subtraction and the flags

| Instruction | Operation | Flags |
|---|---|---|
| `add dst, src` | dst = dst + src | CF ZF SF OF PF AF |
| `sub dst, src` | dst = dst − src | all six |
| `adc dst, src` | dst = dst + src + CF | all six |
| `sbb dst, src` | dst = dst − src − CF | all six |
| `inc dst` / `dec dst` | dst ± 1 | all but **CF** (unchanged) |
| `neg dst` | dst = 0 − dst | all six; CF = 1 unless dst was 0 |
| `cmp a, b` | a − b, result discarded | all six |
| `test a, b` | a AND b, result discarded | ZF SF PF; CF = OF = 0 |

The six status flags:

| Flag | Name | Set when |
|---|---|---|
| **CF** | carry | the unsigned result didn't fit (carry out of, or borrow into, the top bit) |
| **ZF** | zero | the result is 0 |
| **SF** | sign | the top bit of the result is 1 |
| **OF** | overflow | the signed result didn't fit |
| **PF** | parity | the low byte of the result has an even number of 1 bits (a relic, used for floating-point unordered tests) |
| **AF** | auxiliary carry | a carry out of bit 3 (used only by the obsolete BCD instructions) |

Instructions that don't do arithmetic generally leave the flags alone: `mov`, `lea`, `push`, `pop`, `xchg`, `cmov`*cc*, `set`*cc*, jumps. Logical instructions (`and`, `or`, `xor`, `test`) clear CF and OF and set ZF, SF and PF from the result. Shifts set CF to the last bit shifted out. Some instructions leave flags **undefined** (for example most flags after `mul` or `imul` other than CF and OF, and all flags after `div`): don't rely on them.

`inc` and `dec` not touching CF is deliberate: it lets a loop counter be updated inside a chain of `adc` instructions without destroying the carry, which is exactly what multi-word arithmetic needs (section 7.3).

Step through additions and subtractions and watch all the flags:

:::trace The flags after add, sub, inc, adc and cmp
@ rax=0
    .intel_syntax noprefix
    .globl main
main:
    mov al, 200
    add al, 100          # 300 doesn't fit in 8 bits: al = 44, CF = 1
    mov bl, 100
    add bl, 50           # 150 > 127: signed overflow, OF = 1, SF = 1
    mov ecx, -1
    inc ecx              # ecx = 0: ZF = 1, CF unchanged (still from the add above)
    mov rdx, 5
    sub rdx, 7           # -2: SF = 1, CF = 1 (borrow)
    mov rsi, 0
    adc rsi, 0           # rsi = 0 + 0 + CF = 1
    cmp rdx, -2          # equal: ZF = 1
    ret
:::

:::quiz single
After `mov eax, 5` and `cmp eax, 7`, which flags are set?
- [ ] ZF only
- [x] CF and SF
- [ ] OF and SF
- [ ] None: `cmp` doesn't change the flags
> `cmp` computes 5 − 7 = −2 and keeps only the flags: the result is negative (SF = 1), and as an unsigned subtraction 5 − 7 needs a borrow (CF = 1). No signed overflow happened, and the result isn't zero.
:::

:::quiz multi
Which instructions leave the carry flag CF unchanged?
- [x] `inc rax`
- [x] `mov rax, rbx`
- [ ] `add rax, 1`
- [x] `lea rax, [rax + 1]`
- [ ] `neg rax`
> `inc`/`dec` preserve CF by design; `mov` and `lea` don't touch flags at all. `add rax, 1` computes the same result as `inc rax` but updates CF.
:::

## 7.2 Conditions: signed and unsigned

After a `cmp a, b` (or any flag-setting instruction), the **condition codes** test combinations of flags. The same `cmp` serves both signed and unsigned comparisons; you choose the interpretation through the condition:

| Meaning (after `cmp a, b`) | Unsigned | Signed | Flags tested |
|---|---|---|---|
| a = b | `e` / `z` | `e` / `z` | ZF = 1 |
| a ≠ b | `ne` / `nz` | `ne` / `nz` | ZF = 0 |
| a < b | `b` ("below") / `c` / `nae` | `l` ("less") / `nge` | CF = 1 / SF ≠ OF |
| a ≤ b | `be` / `na` | `le` / `ng` | CF = 1 or ZF = 1 / ZF = 1 or SF ≠ OF |
| a > b | `a` ("above") / `nbe` | `g` ("greater") / `nle` | CF = 0 and ZF = 0 / ZF = 0 and SF = OF |
| a ≥ b | `ae` / `nb` / `nc` | `ge` / `nl` | CF = 0 / SF = OF |
| negative / non-negative | | `s` / `ns` | SF |
| overflow / no overflow | | `o` / `no` | OF |
| parity even / odd | `p` / `np` | | PF |

These suffixes are used by `j`*cc* (jump), `set`*cc* (store 0/1 in a byte) and `cmov`*cc* (conditional move). The memory aid: **above/below are unsigned, greater/less are signed**.

Why "SF ≠ OF" means "less" for signed numbers: if the subtraction a − b didn't overflow, its sign is the true sign of a − b, so SF = 1 means a < b. If it did overflow, the sign bit is flipped from the truth, and OF = 1 says so. Comparing SF with OF corrects for overflow.

:::quiz single
`rax` = −1 and `rbx` = 1. After `cmp rax, rbx`, which jumps are taken?
- [ ] Both `jl` and `jb`
- [x] `jl` (signed less) is taken, `jb` (unsigned below) is not
- [ ] `jb` is taken, `jl` is not
- [ ] Neither
> Signed: −1 < 1. Unsigned: −1 is 2⁶⁴ − 1, the largest value, so it isn't below 1. That's the bug when a signed value is compared with an unsigned condition (or vice versa): negative numbers become huge.
:::

:::quiz multi
Which conditions are equivalent to `jae` after `cmp a, b`?
- [x] `jnb`
- [x] `jnc`
- [ ] `jge`
- [ ] `jnl`
> `jae`, `jnb` and `jnc` are three names for the same instruction (CF = 0). `jge`/`jnl` are the signed counterparts (SF = OF).
:::

## 7.3 Multi-word arithmetic with `adc` and `sbb`

`adc` (add with carry) and `sbb` (subtract with borrow) chain additions and subtractions across several words, exactly like adding long numbers by hand: add the low words with `add`, then each following pair with `adc`, which includes the carry out of the previous step.

```asm norun
    # 128-bit add: rdx:rax += rcx:rbx
    add rax, rbx          # low halves; CF = carry out
    adc rdx, rcx          # high halves plus the carry
```

The same pattern extends to any length: a 256-bit addition is one `add` and three `adc`s. Other uses: `sbb rax, rax` sets `rax` to 0 or −1 (all ones) according to CF without a branch, `adc rax, 0` adds the carry flag to a counter, and `setc`/`rcr` move the carry into a register.

:::exercise 128-bit addition and subtraction
A 128-bit unsigned number is stored as `struct u128 { unsigned long lo, hi; }` (low word first). Write in x86-64:

- `void add128(struct u128 *r, const struct u128 *a, const struct u128 *b)`: `*r = *a + *b` (modulo 2¹²⁸);
- `void sub128(struct u128 *r, const struct u128 *a, const struct u128 *b)`: `*r = *a − *b`.
```asm starter
    .intel_syntax noprefix
    .text
    .globl add128, sub128
add128:
    mov rax, qword ptr [rsi]
    mov rcx, qword ptr [rsi + 8]
    add rax, qword ptr [rdx]
    add rcx, qword ptr [rdx + 8]
    mov qword ptr [rdi], rax
    mov qword ptr [rdi + 8], rcx
    ret
sub128:
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl add128, sub128
add128:
    mov rax, qword ptr [rsi]          # a.lo
    mov rcx, qword ptr [rsi + 8]      # a.hi
    add rax, qword ptr [rdx]          # lo = a.lo + b.lo, CF = carry
    adc rcx, qword ptr [rdx + 8]      # hi = a.hi + b.hi + CF
    mov qword ptr [rdi], rax
    mov qword ptr [rdi + 8], rcx
    ret
sub128:
    mov rax, qword ptr [rsi]
    mov rcx, qword ptr [rsi + 8]
    sub rax, qword ptr [rdx]          # lo = a.lo - b.lo, CF = borrow
    sbb rcx, qword ptr [rdx + 8]      # hi = a.hi - b.hi - CF
    mov qword ptr [rdi], rax
    mov qword ptr [rdi + 8], rcx
    ret
```
```c tests
struct u128 { unsigned long lo, hi; };
void add128(struct u128 *r, const struct u128 *a, const struct u128 *b);
void sub128(struct u128 *r, const struct u128 *a, const struct u128 *b);
int main(void) {
    struct u128 a = { 0xFFFFFFFFFFFFFFFFUL, 1 }, b = { 1, 2 }, r;
    add128(&r, &a, &b);
    CHECK_HEX(r.lo, 0);
    CHECK_HEX(r.hi, 4);
    struct u128 c = { 0, 5 }, d = { 1, 0 };
    sub128(&r, &c, &d);
    CHECK_HEX(r.lo, 0xFFFFFFFFFFFFFFFFUL);
    CHECK_HEX(r.hi, 4);
    struct u128 e = { 0, 0 }, f = { 1, 0 };
    sub128(&r, &e, &f);                       /* 0 - 1 wraps to 2^128 - 1 */
    CHECK_HEX(r.lo, 0xFFFFFFFFFFFFFFFFUL);
    CHECK_HEX(r.hi, 0xFFFFFFFFFFFFFFFFUL);
    struct u128 g = { 0xFFFFFFFFFFFFFFFFUL, 0xFFFFFFFFFFFFFFFFUL }, h = { 1, 0 };
    add128(&r, &g, &h);                       /* 2^128 - 1 + 1 wraps to 0 */
    CHECK_HEX(r.lo, 0);
    CHECK_HEX(r.hi, 0);
    return CM_DONE();
}
```
- **L5–L6** Load the two halves of `a`; the low word comes first in memory (little-endian at the word level too).
- **L7** Add the low words. If they overflow 64 bits, CF = 1.
- **L8** `adc` adds the high words *and* the carry. The starter used a second `add`, losing the carry: `(2⁶⁴ − 1) + 1` gave a low word of 0 but forgot to add 1 to the high word.
- **L13–L14** The same for subtraction: `sub` produces the borrow in CF, `sbb` subtracts it from the high difference. `mov` instructions between them would be harmless (they don't touch flags), which is why the loads can come before.
- The wrap-around tests show that 128-bit arithmetic is modulo 2¹²⁸, just as 64-bit arithmetic is modulo 2⁶⁴.
:::

:::quiz single
What does `sbb rax, rax` leave in `rax`?
- [ ] 0 always
- [x] 0 if CF was 0, −1 (all ones) if CF was 1
- [ ] The previous value of `rax` minus 1
- [ ] CF in bit 0 and zeros elsewhere
> rax − rax − CF = −CF: 0 or −1. It turns the carry flag into a full-width mask without a branch, a classic idiom (for example `cmp a, b; sbb rax, rax` gives −1 when a < b unsigned).
:::

:::quiz multi
Which sequences correctly add the 192-bit numbers in `r10:r9:r8` and `rdx:rcx:rbx` (high words first in this notation), leaving the sum in `r10:r9:r8`?
- [x] `add r8, rbx` / `adc r9, rcx` / `adc r10, rdx`
- [ ] `adc r8, rbx` / `adc r9, rcx` / `adc r10, rdx`
- [ ] `add r10, rdx` / `adc r9, rcx` / `adc r8, rbx`
- [x] `add r8, rbx` / `mov rax, 0` / `adc r9, rcx` / `adc r10, rdx`
> The chain starts at the least significant word with a plain `add` (an initial `adc` would add a stale CF), and continues upward with `adc`. `mov` doesn't change the flags, so it can sit inside the chain; `xor eax, eax` there would clear CF and break it.
:::

:::exercise Average without overflow
Write `unsigned long average(unsigned long a, unsigned long b)` returning ⌊(a + b) / 2⌋ **exactly**, even when `a + b` exceeds 64 bits. Hint: after `add`, the 65th bit of the sum is in CF; `rcr rax, 1` ("rotate through carry right") shifts `rax` right by one and moves CF into the top bit.
```asm starter
    .intel_syntax noprefix
    .text
    .globl average
average:
    mov rax, rdi
    add rax, rsi
    shr rax, 1
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl average
average:
    mov rax, rdi
    add rax, rsi           # 65-bit sum: low 64 bits in rax, bit 64 in CF
    rcr rax, 1             # shift right by 1, CF enters at bit 63
    ret
```
```c tests
unsigned long average(unsigned long a, unsigned long b);
int main(void) {
    CHECK_UINT(average(4, 10), 7);
    CHECK_UINT(average(5, 10), 7);
    CHECK_UINT(average(0xFFFFFFFFFFFFFFFFUL, 0xFFFFFFFFFFFFFFFFUL), 0xFFFFFFFFFFFFFFFFUL);
    CHECK_UINT(average(0xFFFFFFFFFFFFFFFFUL, 1), 0x8000000000000000UL);
    CHECK_UINT(average(0, 0), 0);
    return CM_DONE();
}
```
- **L6** The true sum has 65 bits: `add` keeps the low 64 in `rax` and puts bit 64 in CF.
- **L7** `rcr` treats CF and `rax` as one 65-bit value and rotates it right by one: bit 0 of `rax` goes to CF (and is discarded), the old CF becomes bit 63. The result is exactly the 65-bit sum divided by 2. The starter's `shr` shifted a 0 in, so the average of two huge numbers came out wrong (`0x7FFF…`) after the overflowing addition.
- The overflow-safe alternative without flags, usable in C or on RISC-V, is `(a & b) + ((a ^ b) >> 1)`: the shared bits count fully, the differing bits count half (Module 8).
:::

## 7.4 Multiplication

x86-64 has two multiplication instructions, `mul` (unsigned) and `imul` (signed), in several forms:

| Form | Example | Operation |
|---|---|---|
| one operand, unsigned | `mul rsi` | `rdx:rax = rax × rsi` (full 128-bit product) |
| one operand, signed | `imul rsi` | `rdx:rax = rax × rsi` (signed 128-bit product) |
| two operands | `imul rax, rsi` / `imul rax, [rdi]` | `rax = rax × rsi` (low 64 bits only) |
| three operands | `imul rax, rsi, 10` | `rax = rsi × 10` (immediate, low 64 bits) |

The two- and three-operand forms keep only the low half of the product, and the low 64 bits of a product are the same whether the operands are signed or unsigned, so `imul` serves for both. Only when you need the **high half** do signedness and the one-operand form matter. One-operand `mul`/`imul` also exist for 8-, 16- and 32-bit operands (`mul ecx`: `edx:eax = eax × ecx`). CF and OF are set if the product didn't fit in the low half (for the two- and three-operand forms: if the signed result overflowed); the other flags are undefined. On modern cores a 64-bit multiplication has a latency of 3 cycles and a throughput of one per cycle.

:::quiz single
After `mov rax, -1` and `mov rsi, 2`, what do `mul rsi` and `imul rsi` leave in `rdx:rax`?
- [ ] Both give `rdx` = −1, `rax` = −2
- [x] `mul`: `rdx` = 1, `rax` = −2 (i.e. 2 × (2⁶⁴ − 1)); `imul`: `rdx` = −1, `rax` = −2 (i.e. −2)
- [ ] `mul`: `rdx` = 0, `rax` = −2; `imul`: `rdx` = 0, `rax` = −2
- [ ] Both give `rdx` = 1, `rax` = −2
> The low 64 bits are `0xFFFF…FFFE` in both cases. The high half differs: unsigned, (2⁶⁴ − 1) × 2 = 2⁶⁵ − 2, so the high half is 1; signed, −1 × 2 = −2, whose 128-bit two's complement has all ones in the high half.
:::

:::quiz multi
Which instructions compute `rax = rdi * 10` (low 64 bits)?
- [x] `imul rax, rdi, 10`
- [x] `lea rax, [rdi + rdi*4]` then `add rax, rax`
- [ ] `mul 10`
- [x] `mov rax, rdi` then `imul rax, rax, 10`
- [ ] `lea rax, [rdi*10]`
> The three-operand `imul` takes an immediate. One-operand `mul` can't take an immediate. A scale of 10 doesn't exist, but 5x doubled is 10x. Compilers often prefer the `lea`/`add` pair because each step takes one cycle.
:::

:::exercise The high half of a product
Write two x86-64 functions returning the high 64 bits of a 128-bit product:

- `unsigned long umulhi(unsigned long a, unsigned long b)` (unsigned);
- `long smulhi(long a, long b)` (signed).

The one-operand forms multiply `rax` by the operand and leave the product in `rdx:rax`.
```asm starter
    .intel_syntax noprefix
    .text
    .globl umulhi, smulhi
umulhi:
    mov rax, rdi
    imul rax, rsi
    ret
smulhi:
    mov rax, rdi
    mul rsi
    mov rax, rdx
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl umulhi, smulhi
umulhi:
    mov rax, rdi
    mul rsi                # rdx:rax = a * b (unsigned)
    mov rax, rdx           # return the high half
    ret
smulhi:
    mov rax, rdi
    imul rsi               # rdx:rax = a * b (signed)
    mov rax, rdx
    ret
```
```c tests
unsigned long umulhi(unsigned long a, unsigned long b);
long smulhi(long a, long b);
int main(void) {
    CHECK_HEX(umulhi(0xFFFFFFFFFFFFFFFFUL, 0xFFFFFFFFFFFFFFFFUL), 0xFFFFFFFFFFFFFFFEUL);
    CHECK_HEX(umulhi(0x123456789ABCDEF0UL, 0xFEDCBA9876543210UL), 0x121FA00AD77D7422UL);
    CHECK_HEX(umulhi(1UL << 32, 1UL << 32), 1);
    CHECK_INT(smulhi(-1, 2), -1);
    CHECK_INT(smulhi(-1, -1), 0);
    CHECK_INT(smulhi(1L << 62, 4), 1);
    CHECK_INT(smulhi(-(1L << 62), 4), -1);
    return CM_DONE();
}
```
- **L5–L7** `mul rsi` multiplies `rax` (implicitly) by `rsi` and writes the 128-bit product to `rdx` (high) and `rax` (low). We return the high half. The starter used two-operand `imul`, which only computes the low half.
- **L10–L12** The signed version uses one-operand `imul`. The starter used `mul` here, which gives the wrong high half whenever an operand is negative (`smulhi(-1, 2)` returned 1 instead of −1).
- High halves are used for 128-bit arithmetic, for detecting overflow (`a*b` fits in 64 bits exactly when the high half is the sign extension of the low half), for fixed-point arithmetic, and by compilers for division by constants (section 7.6).
:::

## 7.5 Division

Division is the slow, awkward instruction: 20 to 90 cycles for 64-bit operands depending on the processor (much faster on recent cores, but still several times slower than multiplication), and its operands are implicit:

| Instruction | Dividend | Divisor | Quotient | Remainder |
|---|---|---|---|---|
| `div r/m64` (unsigned) | `rdx:rax` (128 bits) | operand | `rax` | `rdx` |
| `idiv r/m64` (signed) | `rdx:rax` | operand | `rax` | `rdx` |
| `div r/m32` | `edx:eax` | operand | `eax` | `edx` |

Before dividing a 64-bit value you must set up the high half of the dividend:

- **unsigned**: `xor edx, edx` (zero-extend `rax` into `rdx:rax`);
- **signed**: `cqo` (sign-extend `rax` into `rdx:rax`; for 32-bit `idiv`, `cdq` extends `eax` into `edx`).

Signed division **truncates toward zero**: −7 / 2 = −3 with remainder −1 (the remainder has the sign of the dividend), as in C. Division raises a **#DE (divide error) exception**, which Linux delivers as SIGFPE ("Floating point exception", although no floating point is involved), in two cases: division by zero, and a quotient that doesn't fit in the destination: forgetting to clear `rdx`, or the single signed case `LONG_MIN / -1`.

:::quiz single
`rax` = 100 and `rdx` holds 9 from an earlier calculation. What happens with `mov rcx, 7` / `div rcx`?
- [ ] `rax` = 14, `rdx` = 2
- [ ] `rax` = 14, `rdx` = 9
- [x] The dividend is 9 × 2⁶⁴ + 100; the quotient (about 1.29 × 2⁶⁴) doesn't fit in 64 bits, and the program dies with SIGFPE
- [ ] `div` ignores `rdx` for 64-bit operands
> `div` always divides the full 128-bit `rdx:rax`. Whenever `rdx` ≥ the divisor, the quotient needs more than 64 bits and the processor raises #DE. When `rdx` is smaller than the divisor, there's no crash, just a silently wrong quotient, which is worse. Always `xor edx, edx` (or `cqo`) right before `div` (or `idiv`).
:::

:::exercise Floor division
C's `/` truncates toward zero, but many algorithms need **floor division** (rounding toward −∞, like Python's `//`): −7 // 2 = −4. Write `long floor_div(long a, long b)` in x86-64 with `idiv`, then adjust: if the remainder is non-zero and has the opposite sign to `b`, subtract 1 from the quotient. (Assume `b ≠ 0` and no `LONG_MIN / -1`.)
```asm starter
    .intel_syntax noprefix
    .text
    .globl floor_div
floor_div:
    mov rax, rdi
    xor edx, edx
    idiv rsi
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl floor_div
floor_div:
    mov rax, rdi
    cqo                    # sign-extend a into rdx:rax
    idiv rsi               # rax = trunc(a / b), rdx = a - rax*b
    test rdx, rdx
    jz 1f                  # exact division: done
    xor rdx, rsi           # sign bit set iff remainder and b differ in sign
    jns 1f
    dec rax                # truncation rounded up: correct to the floor
1:  ret
```
```c tests
long floor_div(long a, long b);
int main(void) {
    CHECK_INT(floor_div(7, 2), 3);
    CHECK_INT(floor_div(-7, 2), -4);
    CHECK_INT(floor_div(7, -2), -4);
    CHECK_INT(floor_div(-7, -2), 3);
    CHECK_INT(floor_div(-6, 2), -3);
    CHECK_INT(floor_div(0, -5), 0);
    CHECK_INT(floor_div(-1, 1000000000000L), -1);
    return CM_DONE();
}
```
- **L6** `cqo` copies the sign bit of `rax` into all of `rdx`. The starter's `xor edx, edx` made a negative dividend look like a huge positive 128-bit number: for −7 the quotient didn't fit and the program crashed with SIGFPE.
- **L7** Signed division truncates: −7 / 2 gives −3 with remainder −1.
- **L8–L9** If the remainder is 0, truncation and floor agree.
- **L10–L11** Truncation differs from floor exactly when the remainder and the divisor have opposite signs (the true quotient was negative and was rounded *up* toward zero). XORing them makes the sign bit 1 exactly in that case; `jns` skips the correction otherwise. `xor` sets SF from its result, and destroying `rdx` is fine: we're done with it.
- **L12** Round down by one.
:::

:::quiz single
What are the quotient and remainder of `idiv` for −7 ÷ 2 on x86-64?
- [ ] −4 and 1
- [x] −3 and −1
- [ ] −3 and 1
- [ ] −4 and −1
> Signed division truncates toward zero, and the remainder takes the sign of the dividend: −7 = (−3)·2 + (−1). Floor division (Python's `//` and `%`) would give −4 and 1.
:::

## 7.6 How compilers avoid division

Because division is slow, compilers replace division by a **constant** with a multiplication by a "magic" fixed-point reciprocal and a shift. gcc -O2 compiles `x / 10` (unsigned 64-bit) to:

```text
udiv10:
        movabs  rax, -3689348814741910323    # 0xCCCCCCCCCCCCCCCD = ceil(2^67 / 10)
        mul     rdi                          # rdx = high half of x * magic
        mov     rax, rdx
        shr     rax, 3                       # / 2^67 in total
        ret
```

`0xCCCCCCCCCCCCCCCD` is ⌈2⁶⁷/10⌉. Taking the high half of the product divides by 2⁶⁴, and the shift divides by 2³ more, so the result is ⌊x × ⌈2⁶⁷/10⌉ / 2⁶⁷⌋, which can be proven equal to ⌊x/10⌋ for every 64-bit x. Signed division adds a correction for negative values (truncation toward zero), and division by a power of two becomes a shift (with a correction for signed values, because an arithmetic right shift rounds toward −∞, not toward zero). Recognising these patterns is essential when reading optimized code (Module 18): a `mul` by a strange constant followed by a shift is almost always a division.

## 7.7 Arithmetic on ARM64

| Operation | ARM64 | Notes |
|---|---|---|
| add / subtract | `add x0, x1, x2`, `sub` | flags unchanged |
| … setting flags | `adds`, `subs`, `cmp` (= `subs xzr, …`), `cmn` (= `adds xzr, …`) | NZCV |
| with carry | `adc`, `adcs`, `sbc`, `sbcs` | for multi-word arithmetic |
| negate | `neg x0, x1` (= `sub x0, xzr, x1`) | |
| multiply | `mul x0, x1, x2` | low 64 bits |
| multiply-add / -subtract | `madd x0, x1, x2, x3` (x1·x2 + x3), `msub` (x3 − x1·x2) | |
| high half | `umulh x0, x1, x2`, `smulh` | |
| widening 32×32→64 | `umull x0, w1, w2`, `smull` | |
| divide | `udiv x0, x1, x2`, `sdiv` | **no remainder; division by zero gives 0 (no trap)** |
| remainder | `udiv` + `msub`: r = a − (a/b)·b | |

ARM64's carry flag after a subtraction means "no borrow" (C = 1 when a ≥ b unsigned), the opposite of x86. That's why the unsigned conditions have their own names: `b.hs` (higher or same, C = 1) and `b.lo` (lower, C = 0).

:::exercise ARM64: division with remainder
Write `long divmod(long a, long b, long *rem)` in ARM64: return the truncated quotient `a / b` and store the remainder `a % b` at `*rem`. Use `sdiv` and `msub`. (Assume `b ≠ 0`.)
```arm64 starter
    .text
    .globl divmod
divmod:
    sdiv x3, x0, x1
    str x0, [x2]
    mov x0, x3
    ret
```
```arm64 solution
    .text
    .globl divmod
divmod:
    sdiv x3, x0, x1          // q = a / b, truncated toward zero
    msub x4, x3, x1, x0      // r = a - q * b
    str x4, [x2]             // *rem = r
    mov x0, x3               // return q
    ret
```
```c tests
long divmod(long a, long b, long *rem);
int main(void) {
    long r;
    CHECK_INT(divmod(17, 5, &r), 3);
    CHECK_INT(r, 2);
    CHECK_INT(divmod(-17, 5, &r), -3);
    CHECK_INT(r, -2);
    CHECK_INT(divmod(17, -5, &r), -3);
    CHECK_INT(r, 2);
    CHECK_INT(divmod(1000000000000L, 7, &r), 142857142857L);
    CHECK_INT(r, 1);
    return CM_DONE();
}
```
- **L4** `sdiv` divides with truncation toward zero, like C and like x86 `idiv`, but it produces only the quotient.
- **L5** `msub x4, x3, x1, x0` computes `x0 − x3·x1` = a − q·b, the remainder, in one instruction. The starter stored `a` itself.
- **L6–L7** Store the remainder through the pointer, return the quotient in `x0`.
- ARM64 never traps on division: `sdiv` by zero returns 0, and `LONG_MIN / -1` returns `LONG_MIN`. Code that must detect division by zero has to test the divisor explicitly.
:::

:::quiz single
On ARM64, after `cmp x0, x1` with `x0` = 3 and `x1` = 5 (unsigned), which flag value tells you that 3 < 5?
- [ ] C = 1, as on x86
- [x] C = 0: ARM's carry after a subtraction means "no borrow"
- [ ] V = 1
- [ ] Z = 1
> ARM64 computes a − b as a + NOT(b) + 1, and the carry out of that addition is 1 exactly when no borrow occurred (a ≥ b unsigned). So `b.lo` (lower) tests C = 0 and `b.hs` (higher or same) tests C = 1: the opposite polarity to x86's CF after `sub`.
:::

## 7.8 Arithmetic on RISC-V

RISC-V has no flags, so arithmetic is just arithmetic. The M extension provides:

| Operation | RISC-V | Notes |
|---|---|---|
| low 64 bits of a product | `mul a0, a1, a2` | |
| high half | `mulh` (signed × signed), `mulhu` (unsigned), `mulhsu` (signed × unsigned) | |
| 32-bit versions | `mulw`, `divw`, `divuw`, `remw`, `remuw` | results sign-extended to 64 bits |
| divide | `div`, `divu` | truncation toward zero |
| remainder | `rem`, `remu` | sign of the dividend |

Division by zero **doesn't trap** and has defined results: the quotient is all ones (−1, or 2⁶⁴ − 1 unsigned) and the remainder is the dividend. `LONG_MIN / -1` gives `LONG_MIN` with remainder 0. Carries for multi-word arithmetic are computed with `sltu`: after `add t0, a0, a1`, the carry is `sltu t1, t0, a0` (the sum is smaller than an operand exactly when it wrapped).

:::exercise RISC-V: full 128-bit product
Write `mul128(a, b, hi_ptr)` in RISC-V: return the low 64 bits of the unsigned product `a × b` and store the high 64 bits at `hi_ptr` (`a0`, `a1`, `a2`).
```riscv starter
    .globl mul128
    .text
mul128:
    mulh t0, a0, a1
    sd t0, 0(a2)
    mul a0, a0, a1
    ret
```
```riscv solution
    .globl mul128
    .text
mul128:
    mulhu t0, a0, a1       # high half of the unsigned product
    mul a0, a0, a1         # low half (the same for signed and unsigned)
    sd t0, 0(a2)           # *hi_ptr = high half
    ret
```
```riscv tests
    .globl tests
    .text
tests:
    addi sp, sp, -16
    sd ra, 8(sp)
    li a0, -1                    # 2^64 - 1
    li a1, -1
    la a2, hi
    call mul128
    CHECK_EQ a0, 1, "low half of (2^64-1)^2 == 1"
    la t0, hi
    ld t1, 0(t0)
    CHECK_EQ t1, -2, "high half of (2^64-1)^2 == 2^64-2"
    li a0, 0x100000000
    li a1, 0x300000000
    la a2, hi
    call mul128
    CHECK_EQ a0, 0, "low half of 2^32 * 3*2^32 == 0"
    la t0, hi
    ld t1, 0(t0)
    CHECK_EQ t1, 3, "high half of 2^32 * 3*2^32 == 3"
    ld ra, 8(sp)
    addi sp, sp, 16
    ret
    .data
    .balign 8
hi: .dword 0
```
- **L4** `mulhu` treats both operands as unsigned. The starter's `mulh` treats them as signed: for (2⁶⁴ − 1)², it computed (−1)·(−1) = 1, whose high half is 0, instead of 2⁶⁴ − 2.
- **L5** `mul` gives the low half. Computing it after `mulhu` with the same operands lets some cores fuse the pair into a single multiplication (the specification recommends the order `mulh[[s]u]` then `mul` with identical source registers).
- **L6** Store the high half through the pointer in `a2`.
:::

## 7.9 Arithmetic that can say "no"

Machine arithmetic wraps silently, and that has caused some famous security holes. The usual story: a program receives a count from a file, calculates `count × size`, the product wraps to a small number, `malloc` returns a small block, and the loop that follows writes far beyond it.

In assembly the check is nearly free, because the processor has *already* noticed:

| Operation | Unsigned didn't fit | Signed didn't fit |
|---|---|---|
| `add`, `sub`, `cmp` | carry flag: `jc` | overflow flag: `jo` |
| `mul r` (128-bit result) | CF = OF = 1 if `rdx` ≠ 0: `jc` or `jo` | — |
| `imul` | — | CF = OF = 1: `jo` |
| `neg`, `inc`, `dec` | (`inc` and `dec` don't touch CF) | `jo` |

The rule is to test **straight after** the operation, before another instruction changes the flags. In C, gcc and clang give you the same check as `__builtin_mul_overflow`, and it compiles to a `mul` and a `jo` or `seto`.

On RISC-V there are no flags, so you compare instead. An unsigned sum wrapped if it is smaller than one of its inputs: `add t0, a0, a1` then `sltu t1, t0, a0`. An unsigned product overflowed if `mulhu` isn't zero.

:::exercise A multiplication that refuses to overflow
Write `int checked_mul(unsigned long a, unsigned long b, unsigned long *out)` in x86-64. If a × b fits in 64 bits, store it in `*out` and return 1. Otherwise return 0 and leave `*out` alone.
:::hint
`mul rsi` puts the product in `rdx:rax` and overwrites `rdx`, which holds your third argument. Move that somewhere safe first.
:::
```asm starter
    .intel_syntax noprefix
    .text
    .globl checked_mul
checked_mul:
    mov rcx, rdx
    mov rax, rdi
    mul rsi
    mov qword ptr [rcx], rax
    mov eax, 1
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl checked_mul
checked_mul:
    mov rcx, rdx                 # mul destroys rdx: save the pointer
    mov rax, rdi
    mul rsi                      # rdx:rax = a * b, CF = 1 if rdx != 0
    jc 1f                        # didn't fit in 64 bits
    mov qword ptr [rcx], rax     # it fits: store it
    mov eax, 1
    ret
1:  xor eax, eax                 # report failure, *out untouched
    ret
```
```c tests
int checked_mul(unsigned long a, unsigned long b, unsigned long *out);
int main(void) {
    unsigned long r = 77;
    CHECK_INT(checked_mul(6, 7, &r), 1);
    CHECK_UINT(r, 42);
    r = 77;
    CHECK_INT(checked_mul(1UL << 61, 8, &r), 0);
    CHECK_UINT(r, 77);
    CHECK_INT(checked_mul(0xFFFFFFFFUL, 0x100000001UL, &r), 1);
    CHECK_HEX(r, 0xFFFFFFFFFFFFFFFFUL);
    CHECK_INT(checked_mul(1UL << 32, 1UL << 32, &r), 0);
    CHECK_INT(checked_mul(0, ~0UL, &r), 1);
    CHECK_UINT(r, 0);
    return CM_DONE();
}
```
- **L5** The one-operand `mul` always writes `rdx`, so the pointer has to move first.
- **L8** `mul` sets CF (and OF) exactly when the upper half is not zero. The test comes at once, while the flag is fresh.
- **L9–L10** `mov` doesn't change flags, but by now they have been used anyway.
- **L12** The starter stored whatever was left of the product, so 2⁶¹ × 8 "became" 0.
:::

## 7.10 Clock arithmetic

Twelve-hour clocks count modulo 12: nine o'clock plus five hours is two o'clock. Cryptography, hashing and random number generators count modulo a huge number *m* in the same way. Two small problems appear again and again.

**Addition.** For `a` and `b` below `m`, the sum is below `2m`, so at most one subtraction brings it back. You don't need a division:

```asm norun
    add rdi, rsi            # a + b
    mov rax, rdi
    sub rax, rdx            # a + b - m
    cmovb rax, rdi          # borrowed? then a + b was already below m
```

If `m` is above 2⁶³, `a + b` can itself overflow, and then the carry from the `add` matters too. The exercise asks for that case.

**Multiplication.** `a·b mod m` needs the 128-bit product, and `div` accepts exactly that: `mul rsi` then `div rcx` leaves the remainder in `rdx`. It can't crash if `a < m`, because then the quotient fits. It is slow, so real cryptographic code replaces the division with multiplications (Barrett's and Montgomery's methods).

:::quiz single
In `mul rsi` followed by `div rcx`, why must you **not** clear `rdx` in between, although section 7.5 told you to clear it before a division?
- [ ] `mul` clears it for you
- [x] `rdx` holds the upper half of the product, which is part of the number you want to divide
- [ ] `div` ignores `rdx`
- [ ] Clearing it would change the flags
> `div` always divides the 128-bit number `rdx:rax`. For a 64-bit dividend, its upper half must be made 0. Here the upper half is real data.
:::

:::exercise Add on a very large clock
Write `unsigned long addmod(unsigned long a, unsigned long b, unsigned long m)` in x86-64: (a + b) mod m, for a and b below m. It has to work for every m, even above 2⁶³.
:::hint
There are two reasons to subtract `m`: the sum carried out of 64 bits, or it is at least `m`. `sbb rcx, rcx` turns the carry into 0 or −1 if you want to avoid branches, but two jumps are fine.
:::
```asm starter
    .intel_syntax noprefix
    .text
    .globl addmod
addmod:
    lea rax, [rdi + rsi]
    cmp rax, rdx
    jb 1f
    sub rax, rdx
1:  ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl addmod
addmod:
    mov rax, rdi
    add rax, rsi            # a + b, CF = the 65th bit
    jc 2f                   # it overflowed, so it is certainly >= m
    cmp rax, rdx
    jb 1f                   # already below m
2:  sub rax, rdx            # one subtraction is enough
1:  ret
```
```c tests
unsigned long addmod(unsigned long a, unsigned long b, unsigned long m);
int main(void) {
    CHECK_UINT(addmod(9, 5, 12), 2);
    CHECK_UINT(addmod(3, 4, 12), 7);
    CHECK_UINT(addmod(6, 6, 12), 0);
    CHECK_UINT(addmod(~0UL - 1, ~0UL - 1, ~0UL), ~0UL - 2);
    CHECK_UINT(addmod(1UL << 63, 1UL << 63, (1UL << 63) + 1), (1UL << 63) - 1);
    return CM_DONE();
}
```
- **L5–L6** A real `add`, because `lea` (used by the starter) doesn't set flags. The carry was lost.
- **L7** With a carry, the true sum is 2⁶⁴ + `rax`, which is larger than any `m`.
- **L10** The subtraction wraps back the other way, and the two wraps cancel: modulo 2⁶⁴ the answer is exact.
:::

## This module on one page

- `add` and `sub` set the flags. `cmp` is a `sub` that throws the result away. `lea` and `mov` leave flags alone.
- **Unsigned** comparisons use *above/below* (`ja`, `jb`). **Signed** ones use *greater/less* (`jg`, `jl`).
- `mul rsi` gives a 128-bit product in `rdx:rax`. `imul rax, rsi` keeps the low 64 bits.
- Before `div`, clear `rdx`. Before `idiv`, use `cqo`.
- Dividing is 10 to 20 times slower than multiplying.
- Check for overflow straight after the operation.

**Common mistakes**

| Mistake | Remedy |
|---|---|
| Crash with "Floating point exception" on an *integer* division | `rdx` wasn't prepared, or the divisor is 0 |
| `cmp` … `add` … `jl` | the `add` replaced the flags: jump first |
| `cdq` before a 64-bit `idiv` | `cqo` is the 64-bit version |
| `inc` in an `adc` loop, then relying on CF being changed | `inc` leaves CF alone, which is exactly why such loops use it |

## Challenge questions

1. **Overflow-checked multiplication.** Write x86-64 code for `int mul_overflows(long a, long b, long *result)` that stores `a*b` and returns 1 if the signed product overflowed. Which flags does two-operand `imul` provide for this?

:::answer Answer
```asm norun
mul_overflows:
    imul rdi, rsi                # rdi = low 64 bits of a*b; CF = OF = 1 if the signed product didn't fit
    mov qword ptr [rdx], rdi
    seto al                      # (setc would do too: imul sets CF and OF identically)
    movzx eax, al
    ret
```

For two- and three-operand `imul`, CF and OF are both set when the full signed product differs from the sign-extended low half, i.e. when it doesn't fit in 64 bits. This is what gcc's `__builtin_mul_overflow` compiles to. For unsigned multiplication, use one-operand `mul`: CF = OF = 1 when the high half (`rdx`) is non-zero.
:::

2. **Division by 3 by hand.** Using the idea of section 7.6, find the magic constant and shift for unsigned 32-bit division by 3 (so that ⌊x/3⌋ = (x × M) >> s for all 32-bit x, computed with 64-bit arithmetic), and check it on x = 2³² − 1.

:::answer Answer
Take s = 33 and M = ⌈2³³/3⌉ = ⌈2 863 311 530.67⌉ = 2 863 311 531 = `0xAAAAAAAB`. Then x/3 ≈ x × M / 2³³ with an error of x × (M − 2³³/3) / 2³³ = x × (1/3) / 2³³ < 2³² / (3 × 2³³) = 1/6, small enough that the floor is never wrong for 32-bit x (the true fractional part of x/3 is at most 2/3, and 2/3 + 1/6 < 1).

Check with x = 4 294 967 295: x × M = 4 294 967 295 × 2 863 311 531 = 12 297 829 381 041 378 645; shifting right by 33 (dividing by 8 589 934 592) gives 1 431 655 765, and indeed 4 294 967 295 / 3 = 1 431 655 765 exactly. gcc emits `mov eax, edi; mov edx, 0xAAAAAAAB; imul rax, rdx; shr rax, 33` (64-bit multiplication of zero-extended values).
:::

3. **The one signed division that crashes.** Why does `LONG_MIN / -1` crash on x86-64 but not on ARM64 or RISC-V, and what does C say about it?

:::answer Answer
The mathematical result, 2⁶³, doesn't fit in a signed 64-bit integer (whose maximum is 2⁶³ − 1). x86's `idiv` treats "quotient out of range" exactly like division by zero and raises #DE, so the process gets SIGFPE. ARM64's `sdiv` and RISC-V's `div` instead define the result as `LONG_MIN` (the wrapped value), with no exception, because their designers preferred instructions that never trap (traps complicate pipelines and the result can be checked explicitly when it matters).

In C, `LONG_MIN / -1` (and `LONG_MIN % -1`) is **undefined behaviour**, precisely because hardware differs. Portable code that might divide by −1 must check `if (b == -1) return -a;` with its own overflow handling, and code generators for languages with defined semantics (Java defines the result as `LONG_MIN`) must emit that check on x86.
:::

## Plan your project: 50! exactly

Compute **50!** = 30414093201713378043612608166064768844377641568960512000000000000 (65 digits, about 2²¹⁴) exactly, in x86-64 assembly, and print it in decimal.

**Representation.** A big number is an array of 64-bit **limbs**, least significant first, plus a length: `n = limb[0] + limb[1]·2⁶⁴ + limb[2]·2¹²⁸ + …`. Four limbs hold 256 bits, enough for 50!.

**Operations you need**

- `bn_mul_small(limbs, len, m)`: multiply in place by a 64-bit `m`. For each limb: `rdx:rax = limb × m` (`mul`), add the carry from the previous limb to `rax` (`add`), propagate into `rdx` (`adc rdx, 0`), store `rax`, and the new carry is `rdx`. If a carry remains at the end, append it as a new limb.
- `bn_div_small(limbs, len, d)`: divide in place by a 64-bit `d`, returning the remainder. Go from the *most* significant limb down: `rdx` = remainder so far, `rax` = limb, `div d` gives the new limb (quotient) in `rax` and the remainder in `rdx` for the next limb. Because the remainder is always < d, the quotient always fits: no #DE.
- *Decimal output.* Dividing repeatedly by 10 gives one digit per pass; dividing by 10¹⁹ (the largest power of ten below 2⁶⁴) gives 19 digits per pass. Collect the chunks, then print the most significant chunk normally and the others zero-padded to 19 digits (`printf("%019lu")`).

**Milestones**: (1) the limb array and `bn_mul_small`, checked on 20! (which fits in one limb: 2432902008176640000); (2) 21! (needs two limbs); (3) `bn_div_small`; (4) decimal output; (5) 50!, checked against the value above.

**Extensions**: print 100! (158 digits; how many limbs?); add two big numbers with an `adc` chain to compute Fibonacci numbers; time the decimal conversion and compare 10 vs 10¹⁹ per pass.

:::answer Full solution with line-by-line explanation
```asm
    .intel_syntax noprefix
    .section .rodata
fmt_first: .asciz "50! = %lu"
fmt_next:  .asciz "%019lu"
fmt_nl:    .asciz "\n"
    .bss
    .balign 8
num:    .zero 8 * 8                   # up to 8 limbs (512 bits)
chunks: .zero 8 * 8                   # base-10^19 chunks, least significant first

    .text
# bn_mul_small(rdi = limbs, rsi = len, rdx = m) -> rax = new len
bn_mul_small:
    mov r8, rdx                       # m
    xor ecx, ecx                      # i = 0
    xor r9d, r9d                      # carry = 0
1:  cmp rcx, rsi
    jae 2f
    mov rax, qword ptr [rdi + rcx*8]
    mul r8                            # rdx:rax = limb * m
    add rax, r9                       # + carry in
    adc rdx, 0                        # propagate into the high half
    mov qword ptr [rdi + rcx*8], rax
    mov r9, rdx                       # carry out
    inc rcx
    jmp 1b
2:  mov rax, rsi
    test r9, r9
    jz 3f
    mov qword ptr [rdi + rsi*8], r9   # a new most significant limb
    inc rax
3:  ret

# bn_div_small(rdi = limbs, rsi = len, rcx = d) -> rax = remainder (limbs divided in place)
bn_div_small:
    xor edx, edx                      # remainder = 0
    mov r8, rsi
1:  dec r8                            # from the most significant limb down
    js 2f
    mov rax, qword ptr [rdi + r8*8]   # rdx:rax = remainder * 2^64 + limb
    div rcx                           # rax = quotient limb, rdx = remainder (< d)
    mov qword ptr [rdi + r8*8], rax
    jmp 1b
2:  mov rax, rdx
    ret

    .globl main
main:
    push rbx
    push r12
    push r13
    lea rbx, [rip + num]
    mov qword ptr [rbx], 1            # num = 1
    mov r12d, 1                       # len = 1
    mov r13d, 2                       # k = 2
4:  mov rdi, rbx
    mov rsi, r12
    mov rdx, r13
    call bn_mul_small                 # num *= k
    mov r12, rax
    inc r13
    cmp r13, 50
    jbe 4b
    xor r13d, r13d                    # number of decimal chunks
5:  movabs rcx, 10000000000000000000  # divisor 10^19
    mov rdi, rbx
    mov rsi, r12
    call bn_div_small                 # num /= 10^19, rax = remainder
    lea rdx, [rip + chunks]
    mov qword ptr [rdx + r13*8], rax
    inc r13
6:  cmp r12, 1                        # drop leading zero limbs
    jbe 7f
    cmp qword ptr [rbx + r12*8 - 8], 0
    jne 7f
    dec r12
    jmp 6b
7:  cmp r12, 1
    ja 5b                             # more than one limb left: keep dividing
    cmp qword ptr [rbx], 0
    jne 5b                            # one non-zero limb left: keep dividing
    dec r13                           # print the most significant chunk
    lea rdi, [rip + fmt_first]
    lea rdx, [rip + chunks]
    mov rsi, qword ptr [rdx + r13*8]
    xor eax, eax
    call printf@PLT
8:  test r13, r13                     # then the others, zero-padded
    jz 9f
    dec r13
    lea rdi, [rip + fmt_next]
    lea rdx, [rip + chunks]
    mov rsi, qword ptr [rdx + r13*8]
    xor eax, eax
    call printf@PLT
    jmp 8b
9:  lea rdi, [rip + fmt_nl]
    xor eax, eax
    call printf@PLT
    xor eax, eax
    pop r13
    pop r12
    pop rbx
    ret
```

- **L8–L9** The number and the decimal chunks, in `.bss`. 8 limbs (512 bits) are more than enough for 50! (about 214 bits).
- **L14–L16** `bn_mul_small` keeps `m` in `r8` because `mul` overwrites `rdx`, where it arrived.
- **L19–L20** `mul r8` multiplies the limb by `m`: the full 128-bit product is in `rdx:rax`. It can't overflow 128 bits, because (2⁶⁴ − 1)² < 2¹²⁸.
- **L21–L22** Add the incoming carry to the low half, and the resulting carry flag to the high half. This can't overflow either: (2⁶⁴ − 1)² + (2⁶⁴ − 1) < 2¹²⁸.
- **L23–L24** Store the new limb; the high half is the carry into the next limb. This is grade-school multiplication with digits that are 64 bits wide.
- **L27–L31** If a carry is left after the last limb, it becomes a new limb and the length grows.
- **L35–L43** `bn_div_small` goes from the top limb down (`dec` then `js` stops when the index becomes −1). Each step divides the 128-bit value `remainder:limb` by `d`. Since the remainder is always less than `d`, the quotient is less than 2⁶⁴: `div` can never fault here. That property is the whole trick of long division by a single limb.
- **L49–L55** `num` = 1, `len` = 1, `k` = 2. `rbx`, `r12`, `r13` are callee-saved, so they survive the calls to `printf`. Three pushes plus the return address make 32 bytes: the stack is aligned for the calls.
- **L56–L63** Multiply by 2, 3, …, 50. `bn_mul_small` returns the new length.
- **L64–L71** Repeatedly divide by 10¹⁹ (the largest power of 10 below 2⁶⁴), storing each remainder as a chunk of 19 decimal digits, least significant first. `movabs` loads the 64-bit constant.
- **L72–L77** After each division, drop leading zero limbs so that the length shrinks.
- **L78–L81** Stop when the number is down to a single zero limb.
- **L82–L87** Print the most significant chunk with `%lu` (no padding).
- **L88–L96** Print the remaining chunks with `%019lu`: each must be exactly 19 digits, including leading zeros, or a chunk like 512000000000000 would lose its zeros.
- **L97–L104** Newline, return 0, restore the registers.

Output:

```text
50! = 30414093201713378043612608166064768844377641568960512000000000000
```

It matches the expected value digit for digit. The whole computation is a few hundred `mul` and `div` instructions. Every arbitrary-precision library (GMP, OpenSSL's bignums, Python's integers) is built on exactly these two loops, with hand-optimized assembly for the inner `mul`/`adc` chains, since they dominate the running time of cryptography.
:::

## Five books, one chapter

:::merge
all: Every operation has a result and a verdict on whether it fits. On x86-64 and ARM64 the verdict is in the flags, and on RISC-V you calculate it. Test it at once, before the next instruction erases it.
csapp | connects C operators, condition codes and the instructions that compilers choose.
hyde | goes furthest: complete expressions, and extended precision for numbers of any length.
kusswurm | gives small, complete examples for each instruction, mixed sizes included.
armsmith | covers multiply-accumulate, division, and the missing remainder instruction.
cod | explains why RISC-V has no flags, and what overflow means without them.
differ: Division by zero raises an exception on x86-64, gives 0 on ARM64, and gives all ones on RISC-V. Code translated from one book to another architecture must take care of this itself.
:::

**Further reading on this topic**

:::books
hackers | Chapters 2, 8, 9 and 10 | Overflow tests, multiplication, and division by constants with proofs
duntemann | Chapter 7 | `MUL`, `DIV`, `NEG` and the flags, gently
:::
