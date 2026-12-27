---
title: "ARM64 I: Registers, Instructions and the Calling Convention"
part: Part V · Other Architectures
focus: ★★★ Core
time: 13 h
summary: AArch64 as a complete instruction set, not a side note. The register file - x0–x30 and their 32-bit w views, sp, xzr/wzr, pc, NZCV; fixed 32-bit instruction encoding and what it implies for immediates (movz/movk/movn, 12-bit shifted arithmetic immediates, bitmask logical immediates); data processing with shifted and extended register operands; loads and stores - offset, pre-index and post-index addressing, register offsets with extension and scaling, load/store pair, literal loads; flags and conditions - cmp, tst, b.cond, cbz/cbnz, tbz/tbnz, csel and its family, ccmp; multiplication and division (madd, msub, smulh, udiv); the AAPCS64 calling convention - argument and result registers, callee-saved x19–x28, the frame record x29/x30, 16-byte stack alignment; Linux system calls with svc #0. Project - a libc-free program that prints Fibonacci numbers, run under QEMU.
tag: The language of phones, Macs and many servers: tidy, regular, and pleasant once you know its habits.
first: 1,2,3,4,5,6,8
---

ARM64 (officially AArch64, the 64-bit execution state of the Arm architecture) runs every iPhone and Android phone, Apple-silicon Macs, AWS Graviton and many other servers, and most embedded Linux boards. Earlier modules showed ARM64 equivalents of x86 techniques; this module and the next teach it as a language of its own. Its design is very different from x86: a fixed instruction length, a load/store architecture, 31 general-purpose registers, and few special cases. Exercises run on QEMU through the course's runner.

:::start
plain: If x86-64 is an old city with crooked streets, ARM64 is a planned town: every instruction has the same length, every register has a number, and memory is touched only by special load and store instructions. You already know how to drive. This module teaches you the new street signs.
can: read and write ARM64 functions with loops and calls
can: use the pair loads, `csel` and the shifted operands that make ARM64 code short
can: translate your x86-64 habits into ARM64
words: load/store architecture, link register, immediate, flags, condition code, stack frame, callee-saved, pseudo-instruction
:::

## 25.1 Registers

| Register | Use |
|---|---|
| `x0`–`x30` | 64-bit general-purpose registers; `w0`–`w30` are their low 32 bits (writing `wN` zeroes the upper half, like x86) |
| `x30` (`lr`) | link register: `bl` stores the return address here |
| `x29` (`fp`) | frame pointer by convention |
| `sp` | stack pointer (a separate register, 16-byte aligned when used to access memory) |
| `xzr` / `wzr` | the zero register: reads as 0, writes are discarded (same encoding as `sp`, chosen by the instruction) |
| `pc` | not a general register: read only through `adr`, `adrp` and branch-and-link |
| NZCV | condition flags: Negative, Zero, Carry, oVerflow |
| `v0`–`v31` | 128-bit SIMD/floating-point registers (`d0`, `s0`, `q0` views; Module 26) |

Most instructions do **not** set flags: only those with an `s` suffix (`adds`, `subs`, `ands`) and comparisons (`cmp`, `cmn`, `tst`, `ccmp`). That makes it easy to compute between a comparison and its branch.

:::quiz multi
Which statements about ARM64 registers are true?
- [x] writing `w3` clears bits 32–63 of `x3`
- [x] `xzr` reads as zero and ignores writes
- [ ] `add x0, x1, x2` sets the N, Z, C, V flags
- [ ] `pc` can be used like any general-purpose register, e.g. `add x0, pc, #4`
> Only flag-setting forms (`adds`, `subs`, `cmp` …) change NZCV. The program counter isn't a general register in AArch64; `adr x0, .+4` gives pc-relative addresses.
:::

## 25.2 Fixed-length instructions and immediates

Every instruction is exactly 4 bytes, so a 64-bit constant can't fit in one. The rules:

- **`mov` / `movz` / `movk` / `movn`**: `movz x0, #0x1234, lsl #16` writes a 16-bit chunk at position 0, 16, 32 or 48 and zeroes the rest; `movk` writes a chunk and **keeps** the other bits; `movn` writes the inverse (for negative numbers). Any 64-bit constant takes at most 4 instructions; the assembler's `mov x0, #imm` picks one instruction when possible. `ldr x0, =imm` loads a constant from a literal pool instead.
- **Arithmetic immediates** (`add`, `sub`, `cmp`): 12 bits, optionally shifted left by 12: `add x0, x1, #4095` and `add x0, x1, #0x123000` work, `add x0, x1, #4097` doesn't (use two instructions or a register).
- **Logical immediates** (`and`, `orr`, `eor`, `tst`): a "bitmask immediate", a repeating pattern of a rotated run of ones (e.g. `0xFF00FF00FF00FF00`, `0x5555…`, `0xFFFF0000`). Values like `0x1234` aren't encodable and need a register.
- **Branches**: `b`/`bl` reach ±128 MiB; `b.cond`, `cbz` ±1 MiB; `tbz` ±32 KiB.

:::quiz single
Which instruction sequence puts 0x0000_1234_0000_5678 in `x0`?
- [ ] `mov x0, #0x12340000_5678`
- [x] `movz x0, #0x5678` then `movk x0, #0x1234, lsl #32`
- [ ] `movz x0, #0x1234, lsl #32` then `movz x0, #0x5678`
- [ ] `movk x0, #0x5678` then `movk x0, #0x1234, lsl #32`
> `movz` sets one chunk and zeroes the others; `movk` patches a chunk and keeps the rest. In the third option the second `movz` erases the first chunk; in the fourth the other chunks of `x0` keep whatever was there before.
:::

:::exercise Build a 64-bit constant
Write `unsigned long magic(void)` in ARM64 returning 0x123456789ABCDEF0, built with one `movz` and three `movk` instructions.
```arm64 starter
    .text
    .globl magic
magic:
    movz x0, #0xDEF0
    movk x0, #0x9ABC, lsl #16
    movk x0, #0x5678, lsl #16
    movk x0, #0x1234, lsl #48
    ret
```
```arm64 solution
    .text
    .globl magic
magic:
    movz x0, #0xDEF0                // bits 15-0, everything else zero
    movk x0, #0x9ABC, lsl #16       // bits 31-16
    movk x0, #0x5678, lsl #32       // bits 47-32
    movk x0, #0x1234, lsl #48       // bits 63-48
    ret
```
```c tests
unsigned long magic(void);
int main(void) {
    CHECK_HEX(magic(), 0x123456789ABCDEF0UL);
    return CM_DONE();
}
```
- **L4** `movz` writes the lowest 16 bits and clears the rest.
- **L5–L7** Each `movk` inserts 16 bits at its shift (0, 16, 32 or 48) and keeps all other bits. The starter used shift 16 twice, so 0x5678 overwrote 0x9ABC and bits 32–47 stayed zero.
- Try `mov x0, #0x123456789ABCDEF0` in the playground: the assembler rejects it, because no single instruction can hold it. Compilers emit exactly this 4-instruction sequence (or a literal-pool load).
:::

## 25.3 Data processing

Three-operand arithmetic and logic: `add x0, x1, x2`, `sub`, `and`, `orr`, `eor`, `bic` (and-not), `orn`, `eon`, `mul`, `neg`, `mvn` (not).

The second source operand can be **shifted** (`add x0, x1, x2, lsl #3` = x1 + x2·8) or **extended** from a narrower register (`add x0, x1, w2, sxtw #2` = x1 + sign-extend(w2)·4, ideal for indexing with an `int`). Shifts and rotates also exist as instructions: `lsl`, `lsr`, `asr`, `ror`. Bit-field instructions extract or insert fields in one step: `ubfx x0, x1, #8, #4` (unsigned field of 4 bits at bit 8), `sbfx`, `bfi`, and `uxtb`, `sxth`, `sxtw` for extensions.

Multiplication and division: `mul`, `madd xd, xn, xm, xa` (xa + xn·xm), `msub` (xa − xn·xm, which gives a remainder after a division), `smulh`/`umulh` (high 64 bits of a 128-bit product), `smull`/`umull` (32×32→64), `sdiv`/`udiv`. Division by zero returns 0 instead of trapping.

:::quiz single
After `udiv x2, x0, x1` and `msub x3, x2, x1, x0`, what's in `x3`?
- [ ] x0 × x1
- [ ] the quotient
- [x] x0 mod x1 (the remainder)
- [ ] x0 − x1
> `msub` computes x0 − x2·x1 = x0 − ⌊x0/x1⌋·x1, the remainder. ARM64 has no remainder instruction; this pair is what compilers emit for `%`.
:::

:::quiz single
Which instruction computes `x0 = x1 + 8 * x2` in one step?
- [x] `add x0, x1, x2, lsl #3`
- [ ] `add x0, x1, #8, x2`
- [ ] `madd x0, x1, x2, #8`
- [ ] `lea x0, [x1 + x2*8]`
> The second source operand of arithmetic instructions can be shifted for free. `madd` multiplies registers only, and `lea` is x86.
:::

## 25.4 Loads and stores

ARM64 is a **load/store architecture**: arithmetic works only on registers, and memory is accessed only by loads and stores.

| Form | Example | Address | Base register afterwards |
|---|---|---|---|
| offset | `ldr x0, [x1, #16]` | x1 + 16 | unchanged |
| pre-index | `ldr x0, [x1, #16]!` | x1 + 16 | x1 + 16 |
| post-index | `ldr x0, [x1], #16` | x1 | x1 + 16 |
| register offset | `ldr x0, [x1, x2, lsl #3]` | x1 + x2·8 | unchanged |
| extended register | `ldr w0, [x1, w2, sxtw #2]` | x1 + sext(w2)·4 | unchanged |
| literal | `ldr x0, label` | pc-relative (±1 MiB) | — |

Sizes: `ldr`/`str` with `x` (8 bytes) or `w` (4 bytes) registers, `ldrb`/`strb`, `ldrh`/`strh`, and sign-extending loads `ldrsb`, `ldrsh`, `ldrsw`. **`ldp`/`stp`** load or store a pair of registers in one instruction, the standard way to save and restore registers. Addresses of symbols are formed with `adrp` (4 KiB page, ±4 GiB) plus `add …, :lo12:sym`, or `adr` (±1 MiB).

:::exercise Sum with load-pair and post-index
Write `long sum_pairs(const long *a, long n)` in ARM64 summing `n` longs (`n` even, possibly 0), loading two elements per iteration with `ldp` and a **post-indexed** address so the pointer advances by 16 after each load.
```arm64 starter
    .text
    .globl sum_pairs
sum_pairs:
    mov x2, #0
    cbz x1, 2f
1:  ldp x3, x4, [x0, #16]!
    add x2, x2, x3
    add x2, x2, x4
    subs x1, x1, #2
    b.ne 1b
2:  mov x0, x2
    ret
```
```arm64 solution
    .text
    .globl sum_pairs
sum_pairs:
    mov x2, #0
    cbz x1, 2f
1:  ldp x3, x4, [x0], #16      // load a[i], a[i+1] from x0, then x0 += 16
    add x2, x2, x3
    add x2, x2, x4
    subs x1, x1, #2            // two fewer elements; sets Z when done
    b.ne 1b
2:  mov x0, x2
    ret
```
```c tests
long sum_pairs(const long *a, long n);
int main(void) {
    long a[7] = {1, 2, 3, 4, 5, 6, 1000};
    CHECK_INT(sum_pairs(a, 6), 21);
    CHECK_INT(sum_pairs(a, 2), 3);
    CHECK_INT(sum_pairs(a, 0), 0);
    return CM_DONE();
}
```
- **L6** Post-index `[x0], #16`: the load uses the current `x0`, then `x0` advances. The starter used pre-index `[x0, #16]!`, which advances **before** loading: it skipped the first pair and read past the end (5 + 6 + 1000 + … for n = 6).
- **L9** `subs` both decrements and sets the flags, so no separate `cmp` is needed.
:::

:::quiz single
`x1` points to an array of 32-bit `int`, `w2` holds a (possibly negative) `int` index. Which load reads `x1[w2]`?
- [ ] `ldr w0, [x1, x2, lsl #2]`
- [x] `ldr w0, [x1, w2, sxtw #2]`
- [ ] `ldr w0, [x1, w2, uxtw #2]`
- [ ] `ldrsw x0, [x1, w2]`
> The 32-bit index must be sign-extended (`sxtw`) and scaled by 4. Using `x2` would read garbage in the upper half (or a zero-extended value), `uxtw` would treat −1 as 4 294 967 295, and the last form doesn't scale.
:::

## 25.5 Conditions and branches

`cmp x0, x1` (an alias of `subs xzr, x0, x1`) sets NZCV; then:

| Condition | Meaning after `cmp a, b` | Condition | Meaning |
|---|---|---|---|
| `eq` / `ne` | a = b / a ≠ b | `mi` / `pl` | negative / positive or zero |
| `lt` / `ge` | signed a < b / a ≥ b | `lo` (`cc`) / `hs` (`cs`) | unsigned a < b / a ≥ b |
| `le` / `gt` | signed a ≤ b / a > b | `ls` / `hi` | unsigned a ≤ b / a > b |
| `vs` / `vc` | overflow / no overflow | `al` | always |

Note that ARM's carry after a subtraction is the **inverse** of a borrow (C = 1 when no borrow occurred): that's why unsigned "lower" is `cc` (carry clear). Branches: `b.cond label`; `cbz`/`cbnz x0, label` (compare with zero and branch, no flags); `tbz`/`tbnz x0, #bit, label` (test one bit).

**Conditional select** replaces short branches: `csel xd, xn, xm, cond` (xd = cond ? xn : xm), `csinc` (… : xm + 1), `csinv` (… : ~xm), `csneg` (… : −xm), and aliases `cset xd, cond` (1 or 0), `csetm` (−1 or 0), `cinc`, `cneg`. **Conditional compare** `ccmp xn, xm, #nzcv, cond` performs the comparison only if `cond` holds, and otherwise sets the flags to the immediate `nzcv`: chains of `&&`/`||` without branches.

:::exercise Clamp with csel
Write `long clamp(long x, long lo, long hi)` in ARM64 returning `lo` if x < lo, `hi` if x > hi, and x otherwise, using `cmp` and `csel` (no branches). Assume lo ≤ hi.
```arm64 starter
    .text
    .globl clamp
clamp:
    cmp x0, x1
    csel x0, x0, x1, lt
    cmp x0, x2
    csel x0, x2, x0, gt
    ret
```
```arm64 solution
    .text
    .globl clamp
clamp:
    cmp x0, x1
    csel x0, x1, x0, lt        // x < lo: take lo
    cmp x0, x2
    csel x0, x2, x0, gt        // x > hi: take hi
    ret
```
```c tests
long clamp(long x, long lo, long hi);
int main(void) {
    CHECK_INT(clamp(5, 0, 10), 5);
    CHECK_INT(clamp(-3, 0, 10), 0);
    CHECK_INT(clamp(42, 0, 10), 10);
    CHECK_INT(clamp(-100, -50, -10), -50);
    return CM_DONE();
}
```
- **L4–L5** `csel xd, xn, xm, cond` picks `xn` when the condition holds. After `cmp x0, x1`, `lt` means x < lo, so the first operand must be `lo` (`x1`). The starter had the operands swapped and returned `lo` for in-range values (0 instead of 5).
- **L6–L7** The same for the upper bound.
:::

:::exercise A range test with ccmp
Write `int in_range(long x, long lo, long hi)` in ARM64 returning 1 if lo ≤ x ≤ hi, else 0, with `cmp`, `ccmp` and `cset`, no branches. `ccmp x0, x2, #nzcv, ge` compares x with hi only if the first comparison gave x ≥ lo; otherwise it sets the flags to `#nzcv`, which you must choose so that the final `le` test fails.
```arm64 starter
    .text
    .globl in_range
in_range:
    cmp x0, x1
    ccmp x0, x2, #0b0100, ge
    cset w0, le
    ret
```
```arm64 solution
    .text
    .globl in_range
in_range:
    cmp x0, x1                 // x vs lo
    ccmp x0, x2, #0b0010, ge   // if x >= lo: compare x with hi; else flags = nzcv 0010 (C only)
    cset w0, le                // le: Z = 1 or N != V
    ret
```
```c tests
int in_range(long x, long lo, long hi);
int main(void) {
    CHECK_INT(in_range(5, 0, 10), 1);
    CHECK_INT(in_range(0, 0, 10), 1);
    CHECK_INT(in_range(10, 0, 10), 1);
    CHECK_INT(in_range(-1, 0, 10), 0);
    CHECK_INT(in_range(11, 0, 10), 0);
    return CM_DONE();
}
```
- **L4** The first comparison: is x ≥ lo?
- **L5** If yes, `ccmp` compares x with hi and the final `le` decides. If no, the flags become the immediate: with N = Z = V = 0 (only C set, 0b0010), `le` (Z = 1 or N ≠ V) is false, so the result is 0. The starter's immediate 0b0100 sets Z, which makes `le` true: values below `lo` were reported as in range (`in_range(-1, 0, 10)` returned 1).
- **L6** `cset` turns the final condition into 0 or 1. Compilers generate exactly this sequence for `lo <= x && x <= hi`.
:::

## 25.6 The calling convention (AAPCS64)

| Registers | Role | Preserved across calls? |
|---|---|---|
| `x0`–`x7` | arguments and results (`x0`, `x1` for 128-bit results) | no |
| `x8` | address for a returned large struct | no |
| `x9`–`x15` | temporaries | no |
| `x16`, `x17` | intra-procedure-call scratch (used by linker veneers and PLT stubs) | no |
| `x18` | platform register (reserved on Apple and Windows) | — |
| `x19`–`x28` | callee-saved | yes |
| `x29` (fp), `x30` (lr) | frame record | yes (saved in the prologue) |
| `v8`–`v15` (low 64 bits) | callee-saved floating-point | yes |

`sp` must be 16-byte aligned whenever it's used to access memory (a misaligned `sp` faults). A non-leaf function's prologue and epilogue:

```asm norun
f:  stp x29, x30, [sp, #-32]!    // push the frame record, reserve 32 bytes
    mov x29, sp                  // fp = the new frame
    str x19, [sp, #16]           // save a callee-saved register we will use
    ...                          // bl calls overwrite x30: that's why it was saved
    ldr x19, [sp, #16]
    ldp x29, x30, [sp], #32      // restore and pop
    ret                          // branch to x30
```

`bl f` stores the return address in `x30` (no stack access), so leaf functions need no frame at all. `blr x9` calls through a register; `ret` is `br x30` with a return hint for the predictor.

:::exercise Call a function pointer twice
Write `long apply_twice(long (*f)(long), long x)` in ARM64 returning f(f(x)). Save `x29`/`x30`, keep `f` in a callee-saved register (save that register too), and keep the stack 16-byte aligned.
```arm64 starter
    .text
    .globl apply_twice
apply_twice:
    stp x29, x30, [sp, #-16]!
    mov x29, sp
    mov x2, x0
    mov x0, x1
    blr x2
    blr x0
    ldp x29, x30, [sp], #16
    ret
```
```arm64 solution
    .text
    .globl apply_twice
apply_twice:
    stp x29, x30, [sp, #-32]!  // frame record + room for x19 (32 keeps sp aligned)
    mov x29, sp
    str x19, [sp, #16]         // x19 is callee-saved: preserve the caller's value
    mov x19, x0                // f survives the calls in x19
    mov x0, x1                 // argument x
    blr x19                    // x0 = f(x)
    blr x19                    // x0 = f(f(x))
    ldr x19, [sp, #16]
    ldp x29, x30, [sp], #32
    ret
```
```c tests
long apply_twice(long (*f)(long), long x);
static long inc(long v) { return v + 1; }
static long sq(long v) { return v * v; }
int main(void) {
    CHECK_INT(apply_twice(inc, 5), 7);
    CHECK_INT(apply_twice(sq, 3), 81);
    return CM_DONE();
}
```
- **L4–L6** A 32-byte frame: the frame record at `[sp]`, the saved `x19` at `[sp, #16]`.
- **L7** `f` goes into `x19`, which every function must preserve, so it's still there after the calls. The starter kept it in `x2` and then called through `x0`, which after the first call holds the *result* f(x), not a function address: the second `blr` jumped to address 6 and crashed.
- **L9–L10** `blr` calls through a register and sets `x30`; the result of the first call is already in `x0`, the argument register for the second.
- **L11–L13** Restore `x19`, then the frame record, then return.
:::

:::exercise Count odd values with tbnz
Write `long count_odd(const long *a, long n)` in ARM64 counting the odd elements, testing bit 0 of each with `tbz` or `tbnz`.
```arm64 starter
    .text
    .globl count_odd
count_odd:
    mov x2, #0
    cbz x1, 3f
1:  ldr x3, [x0], #8
    tbz x3, #1, 2f
    add x2, x2, #1
2:  subs x1, x1, #1
    b.ne 1b
3:  mov x0, x2
    ret
```
```arm64 solution
    .text
    .globl count_odd
count_odd:
    mov x2, #0
    cbz x1, 3f
1:  ldr x3, [x0], #8           // next element
    tbz x3, #0, 2f             // bit 0 clear: even, skip
    add x2, x2, #1             // odd: count it
2:  subs x1, x1, #1
    b.ne 1b
3:  mov x0, x2
    ret
```
```c tests
long count_odd(const long *a, long n);
int main(void) {
    long a[6] = {1, 2, 3, 6, -5, 10};
    CHECK_INT(count_odd(a, 6), 3);
    CHECK_INT(count_odd(a, 1), 1);
    CHECK_INT(count_odd(a, 0), 0);
    return CM_DONE();
}
```
- **L7** `tbz x3, #0, label` branches if bit 0 is zero. The starter tested bit 1, counting values whose second bit is set (2, 3, 6, 10 and −5) instead of odd ones.
- A branch-free alternative: `and x4, x3, #1` / `add x2, x2, x4`. (`#1` is a valid bitmask immediate.)
:::

:::quiz multi
Which registers must a function save and restore if it modifies them?
- [x] `x19`
- [x] `x29`
- [ ] `x9`
- [x] `x30`, if the function calls another function (the call overwrites it)
- [ ] `x0`
> `x19`–`x28` and the frame record are callee-saved. `x30` must be saved before any `bl`/`blr` since those overwrite it. `x9`–`x15` and the argument registers are the caller's responsibility.
:::

## 25.7 System calls

On Linux, the system-call number goes in **`x8`**, arguments in `x0`–`x5`, and **`svc #0`** enters the kernel; the result comes back in `x0` (negative errno on failure). The numbers come from the generic table shared by newer architectures and differ from x86-64's: `write` = 64, `read` = 63, `openat` = 56, `close` = 57, `exit` = 93, `exit_group` = 94, `mmap` = 222. (macOS uses `x16` and `svc #0x80`, with its own numbers.)

:::quiz single
A static ARM64 program calls `svc #0` with `x8` = 93 and `x0` = 7. What happens?
- [ ] it writes 7 bytes to stdout
- [x] the process exits with status 7
- [ ] it reads from file descriptor 7
- [ ] it raises SIGILL
> 93 is `exit` in the generic system-call table used by ARM64 and RISC-V. On x86-64, `exit` is 60.
:::

## 25.8 A phrase book for x86-64 speakers

| You want to … | x86-64 | ARM64 |
|---|---|---|
| copy a register | `mov rax, rdi` | `mov x0, x1` |
| calculate into a third register | `lea rax, [rdi + rsi]` | `add x0, x1, x2` |
| add a scaled register | `lea rax, [rdi + rsi*8]` | `add x0, x1, x2, lsl 3` |
| load and move the pointer on | two instructions | `ldr x0, [x1], 8` |
| save two registers | two `push` | `stp x19, x20, [sp, -16]!` |
| compare with zero and jump | `test rdi, rdi` / `jz` | `cbz x0, label` |
| test one bit and jump | `bt` / `jc` | `tbnz x0, 5, label` |
| choose without a branch | `cmp` / `cmovl` | `cmp` / `csel x0, x1, x2, lt` |
| the remainder | `div` leaves it in `rdx` | `udiv`, then `msub` |
| call through a pointer | `call rax` | `blr x9` |
| return | `ret` pops the address | `ret` jumps to `x30` |

**Four habits to unlearn**

1. **Arithmetic doesn't set flags** unless you ask for it: `add` doesn't, `adds` does. So you can calculate between a `cmp` and its branch.
2. **There is no `push`.** You move `sp` yourself, always in steps of 16.
3. **The return address isn't on the stack.** It is in `x30`, and the next `bl` overwrites it. Forgetting to save it is *the* classic beginner's bug.
4. **`x0` is both the first argument and the result**, so it is easy to overwrite an argument that you still need.

:::exercise Text to number
Write `unsigned long parse(const char *s)` in ARM64: read decimal digits until the first character that isn't a digit, and return the number. An empty string gives 0.
:::hint
For each digit, value = value × 10 + digit. `madd x0, x0, x3, x2` does this in one instruction (x0 × x3 + x2). Use another register for the pointer, since `x0` will hold the result.
:::
```arm64 starter
    .text
    .globl parse
parse:
    mov x1, x0
    mov x0, 0
    mov x3, 10
1:  ldrb w2, [x1], 1
    sub w2, w2, '0'
    cmp w2, 9
    b.gt 2f
    madd x0, x0, x3, x2
    b 1b
2:  ret
```
```arm64 solution
    .text
    .globl parse
parse:
    mov x1, x0                  // the pointer: x0 is needed for the result
    mov x0, 0
    mov x3, 10
1:  ldrb w2, [x1], 1            // load a character, then step forward
    sub w2, w2, '0'
    cmp w2, 9
    b.hi 2f                     // unsigned: everything else is above 9
    madd x0, x0, x3, x2         // value * 10 + digit
    b 1b
2:  ret
```
```c tests
unsigned long parse(const char *s);
int main(void) {
    CHECK_UINT(parse("42"), 42);
    CHECK_UINT(parse("0"), 0);
    CHECK_UINT(parse("1234567890123 apples"), 1234567890123UL);
    CHECK_UINT(parse("7:30"), 7);
    CHECK_UINT(parse("60 minutes"), 60);
    return CM_DONE();
}
```
- **L4** Moves the pointer out of the way before `x0` becomes the result.
- **L7** Post-indexing: one instruction loads and moves on. `ldrb` clears the upper bits.
- **L10** `hi` is the unsigned "above". The space and the terminating 0 become negative after the subtraction. As unsigned numbers they are huge, so the loop stops. The starter's signed `gt` let them through and kept multiplying.
- **L11** Multiply and add in one instruction. x86-64 has no integer equivalent.
:::

## 25.9 Big numbers and a loop that leaves the carry alone

Numbers of 128, 256 or 4096 bits are added like the sums you did on paper: column by column, with a carry. Each "column" is a 64-bit **limb**. ARM64 gives you `adds` (add, and set the carry) and `adcs` (add with the old carry, and set the new one).

The difficulty is the loop. The carry has to survive from one round to the next, so nothing in between may touch the flags. On ARM64 this is easy, because the instructions that count and jump don't use them:

- `sub x3, x3, 1` has no `s`, so it leaves the flags alone.
- `cbnz x3, 1b` tests a register directly.
- Loads and stores never change the flags.

On x86-64 the same loop relies on `dec` and `lea`, which leave CF alone. RISC-V has no carry flag at all, so there you calculate each carry with `sltu` (Module 28).

:::exercise Add two long numbers
Write `unsigned long bn_add(unsigned long *r, const unsigned long *a, const unsigned long *b, long n)` in ARM64: r = a + b for numbers of `n` limbs (n ≥ 1), lowest limb first. Return the final carry, 0 or 1.
:::hint
Clear the carry before the loop with `adds xzr, xzr, xzr`. Then use `adcs` for every limb. `cset x0, cs` turns the carry into 0 or 1.
:::
```arm64 starter
    .text
    .globl bn_add
bn_add:
    adds xzr, xzr, xzr
1:  ldr x4, [x1], 8
    ldr x5, [x2], 8
    adcs x4, x4, x5
    str x4, [x0], 8
    subs x3, x3, 1
    b.ne 1b
    cset x0, cs
    ret
```
```arm64 solution
    .text
    .globl bn_add
bn_add:
    adds xzr, xzr, xzr          // 0 + 0: the carry is now 0
1:  ldr x4, [x1], 8
    ldr x5, [x2], 8
    adcs x4, x4, x5             // limb + limb + old carry, sets the new carry
    str x4, [x0], 8
    sub x3, x3, 1               // no "s": the carry survives
    cbnz x3, 1b                 // tests x3, not the flags
    cset x0, cs                 // the last carry as 0 or 1
    ret
```
```c tests
unsigned long bn_add(unsigned long *r, const unsigned long *a, const unsigned long *b, long n);
int main(void) {
    unsigned long a[3] = {~0UL, ~0UL, 5}, b[3] = {1, 0, 7}, r[3];
    CHECK_UINT(bn_add(r, a, b, 3), 0);
    CHECK_HEX(r[0], 0); CHECK_HEX(r[1], 0); CHECK_HEX(r[2], 13);
    unsigned long c[2] = {3, ~0UL}, d[2] = {4, 1};
    CHECK_UINT(bn_add(r, c, d, 2), 1);
    CHECK_UINT(r[0], 7); CHECK_UINT(r[1], 0);
    unsigned long e[1] = {1}, f[1] = {2};
    CHECK_UINT(bn_add(r, e, f, 1), 0);
    CHECK_UINT(r[0], 3);
    return CM_DONE();
}
```
- **L4** Adding zero to zero gives a clean start.
- **L7** One instruction handles a column, including both the incoming and the outgoing carry.
- **L9–L10** The heart of the exercise. The starter used `subs`, which replaced the carry by the result of the count, so numbers with carries came out wrong.
- **L11** `cs` means "carry set".
:::

## This module on one page

- 31 registers `x0`–`x30`, with `w` names for the lower 32 bits. Register 31 is `sp` or `xzr`, depending on the instruction.
- Arguments and results use `x0`–`x7`. Preserve `x19`–`x28`, `x29` and `x30`.
- Only loads and stores touch memory: `[x1, 8]`, `[x1, 8]!` (first move, then use), `[x1], 8` (first use, then move).
- Add an `s` to set the flags.
- A function that calls another one saves `x29` and `x30` with `stp` first.
- `sp` must always be a multiple of 16.

**Common mistakes**

| What you see | Cause |
|---|---|
| The function never returns, or loops for ever | `x30` wasn't saved before `bl` |
| "Bus error" at a stack access | `sp` isn't a multiple of 16 |
| "immediate cannot be moved by a single instruction" | build it with `movz` and `movk`, or use `ldr x0, =value` |
| A comparison seems to be ignored | you wrote `sub` where you needed `subs` |

## Challenge questions

1. **Why no flags by default?** x86 arithmetic instructions always set flags; most ARM64 instructions don't. What does each choice cost and enable?

:::answer Answer
Setting flags on every instruction creates a hidden output that the hardware must track (renaming the flags register, merging partial flag updates, the false dependencies of Module 20), and it means any arithmetic between a comparison and its branch destroys the comparison. ARM64 sets flags only when asked (`adds`, `cmp`), so the compiler can schedule unrelated arithmetic freely between `cmp` and `b.cond`, and the hardware only renames flags for instructions that produce them. The cost is that you must say explicitly when you want flags (`subs` instead of `sub` in a countdown loop), which costs nothing in encoding since ARM64 has a bit for it.
:::

2. **Address the 100 000th element.** `x0` points to an array of `long`. Load element 100 000 into `x1` in as few instructions as possible, and explain why `ldr x1, [x0, #800000]` doesn't work.

:::answer Answer
The unsigned-offset form of `ldr` has a 12-bit offset scaled by the access size: for 8-byte loads the maximum is 4095 × 8 = 32 760. 800 000 is too large. Two instructions: `add x2, x0, #195, lsl #12` (x0 + 798 720, a 12-bit immediate shifted by 12) then `ldr x1, [x2, #1280]` (798 720 + 1 280 = 800 000), or `mov x2, #100000` (encodable by `movz`) then `ldr x1, [x0, x2, lsl #3]` (register offset scaled by 8). Compilers typically use the second form inside loops, where the index is already in a register.
:::

3. **The ccmp immediate.** In the `in_range` exercise, what flags value would make the function wrongly return 1 for x < lo, and why?

:::answer Answer
The final test is `le`, true when Z = 1 or N ≠ V. Any immediate with Z = 1 (bit 2: 0b0100, 0b0110, …) or with exactly one of N and V set (0b1000, 0b0001, 0b1010 …) makes `le` true, so when the first comparison fails (x < lo) the function would report "in range". The immediate must describe flags that fail the final condition: N = V and Z = 0, for example 0b0000 or 0b0010. Choosing it means asking "which outcome should the skipped comparison produce?", here "not ≤", so the whole && expression is false.
:::

## Plan your project: Fibonacci without libc

Write a complete ARM64 Linux program that prints the first 25 Fibonacci numbers, one per line, using only the `write` and `exit` system calls.

**Design**

- `_start` keeps F(i) and F(i+1) in callee-saved registers (`x19`, `x20`) and a counter in `x21`, so they survive calls to the printing routine.
- `print_u64(x0)` converts a number to decimal **backwards** into a buffer on its stack frame: repeatedly divide by 10 (`udiv`), compute the remainder with `msub`, store the digit with a **pre-indexed** `strb` that moves the pointer down, until the quotient is 0. Then one `write` system call prints the digits and a newline.
- The frame (`stp x29, x30, [sp, #-48]!`) holds the frame record and a 32-byte buffer, keeping `sp` 16-byte aligned.

**Build and run** on an x86 machine with a cross toolchain and QEMU's user-mode emulation:

```text
aarch64-linux-gnu-as -o fib.o fib.s
aarch64-linux-gnu-ld -static -o fib fib.o
qemu-aarch64 ./fib
```

(On an ARM64 machine, `as` and `ld` directly, then `./fib`.)

**Extensions**: print the numbers comma-separated on one line with a single `write` at the end; read N from the command line (`argc` at `[sp]` and `argv` at `[sp, #8]` on entry to `_start`); print F(93), the largest that fits in 64 bits, and detect overflow with `adds` and `b.cs`.

:::answer Full solution with line-by-line explanation
```arm64 norun
// fib.s: print the first 25 Fibonacci numbers, one per line, using only
// Linux system calls (no libc). Build: aarch64-linux-gnu-as + ld -static.
    .text
    .globl _start
_start:
    mov x19, #0                  // F(i)
    mov x20, #1                  // F(i+1)
    mov x21, #25                 // how many to print
1:  mov x0, x19
    bl print_u64                 // print F(i) and a newline
    add x22, x19, x20            // F(i+2)
    mov x19, x20
    mov x20, x22
    subs x21, x21, #1
    b.ne 1b
    mov x0, #0                   // exit(0)
    mov x8, #93                  // __NR_exit
    svc #0

// print_u64(x0): write x0 in decimal followed by '\n' to stdout
print_u64:
    stp x29, x30, [sp, #-48]!    // frame: fp, lr and a 32-byte buffer
    mov x29, sp
    add x1, sp, #47              // x1 = end of the buffer
    mov w2, #'\n'
    strb w2, [x1]                // the newline goes last
    mov x3, #10
2:  udiv x4, x0, x3              // q = x / 10
    msub x5, x4, x3, x0          // r = x - q * 10
    add w5, w5, #'0'
    strb w5, [x1, #-1]!          // pre-index: x1 -= 1, then store the digit
    mov x0, x4
    cbnz x0, 2b                  // until no digits remain
    add x2, sp, #48
    sub x2, x2, x1               // length = buffer end + 1 - start
    mov x0, #1                   // fd 1 = stdout (x1 already points at the text)
    mov x8, #64                  // __NR_write
    svc #0
    ldp x29, x30, [sp], #48      // post-index: restore and pop the frame
    ret
```

- **L6–L8** The state in callee-saved registers: `print_u64` follows the calling convention, so these survive the call.
- **L9–L10** Print F(i): the argument goes in `x0`, and `bl` stores the return address in `x30`.
- **L11–L13** Advance: F(i+2) = F(i) + F(i+1), then shift the pair.
- **L14–L15** `subs` decrements the counter and sets Z when it reaches 0, ending the loop.
- **L16–L18** `exit(0)`: system call 93 with the status in `x0`.
- **L22** Push the frame record and reserve 48 bytes in one pre-indexed store pair; `sp` stays a multiple of 16.
- **L23** `x29` = the frame (not strictly needed in a leaf routine, but it makes backtraces work).
- **L24–L26** `x1` points to the last byte of the buffer, where the newline is stored first.
- **L27–L33** The conversion loop: q = x / 10 with `udiv`, r = x − q·10 with `msub`, the digit's ASCII code, and a pre-indexed `strb` that first decrements `x1` and then stores. The loop runs at least once, so 0 prints as "0".
- **L34–L35** The length is (end of buffer + 1) − start, counting the newline.
- **L36–L38** `write(1, x1, x2)`: system call 64. `x1` already points to the first digit.
- **L39–L40** Restore `x29`/`x30` and pop the frame with a post-indexed load pair, then return through `x30`.

Output (`qemu-aarch64 ./fib`, newlines shown as spaces):

```text
0 1 1 2 3 5 8 13 21 34 55 89 144 233 377 610 987 1597 2584 4181 6765 10946 17711 28657 46368
```

The disassembly (`aarch64-linux-gnu-objdump -d fib`) shows the fixed-length encoding: every instruction is one 32-bit word, and the assembler printed `mov w2, #'\n'` as `mov w2, #0xa`:

```text
00000000004000ac <print_u64>:
  4000ac:	a9bd7bfd 	stp	x29, x30, [sp, #-48]!
  4000b0:	910003fd 	mov	x29, sp
  4000b4:	9100bfe1 	add	x1, sp, #0x2f
  4000b8:	52800142 	mov	w2, #0xa                   	// #10
  4000bc:	39000022 	strb	w2, [x1]
  4000c0:	d2800143 	mov	x3, #0xa                   	// #10
  4000c4:	9ac30804 	udiv	x4, x0, x3
  4000c8:	9b038085 	msub	x5, x4, x3, x0
  4000cc:	1100c0a5 	add	w5, w5, #0x30
  4000d0:	381ffc25 	strb	w5, [x1, #-1]!
```
:::

## Twenty books, one chapter

:::merge
all: Load, calculate, store. Set the flags only when you want to. Save `x30` before you call.
armsmith | covers this ground in Chapters 2 to 7 with programs for the Raspberry Pi, from adding numbers to system calls.
cod | places ARM beside other RISC designs in its survey, which shows what is special about it.
differ: Smith teaches ARM64 as a first assembly language. This module assumes that you know x86-64, so it goes faster and starts from the differences (section 25.8).
:::
