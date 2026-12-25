---
title: "RISC-V I: The Base ISA and the Calling Convention"
part: Part V · Other Architectures
focus: ★★★ Core
time: 11 h
summary: RISC-V as a complete instruction set. The design philosophy - a small base ISA plus named extensions, no flags, no condition codes; RV64I registers and ABI names; the six instruction formats and their immediates; building constants with lui/addi (and why 0x800 matters), auipc for addresses; loads and stores with sign and zero extension; branches that compare registers, slt/sltu for boolean values; 32-bit W instructions and sign-extension of 32-bit values in 64-bit registers; the M extension; pseudo-instructions and what they expand to; the calling convention (a0–a7, s0–s11, t0–t6, ra, sp), prologues and epilogues; Linux system calls with ecall; the compressed extension (C) and extension naming (RV64GC, RVA23). Project - a libc-free Collatz search, run in the course's simulator and on QEMU.
tag: The youngest and smallest of the three: a complete instruction set that you can hold in your head.
first: 1,2,4,5,6
---

RISC-V is the open instruction set: anyone may implement it without a licence, which has made it the standard for teaching, research, embedded controllers (most new microcontroller cores), and increasingly application processors. Its base instruction set is small enough to learn completely in one module, and the course's in-page simulator runs it instruction by instruction (with the **⏯ Step** debugger).

:::start
plain: RISC-V was designed with 30 years of other people's mistakes on the table. Its core has about 50 instructions, no flags, and one way to address memory. Learning it feels like learning chess: few rules, and everything else follows from them. Best of all, it runs directly in this page.
can: write complete RISC-V programs with loops, calls and output
can: compare numbers without any flags
can: encode an instruction by hand
words: load/store architecture, pseudo-instruction, immediate, link register, stack pointer, calling convention, opcode, sign extension
:::

## 27.1 Design: a base plus extensions

| Name | Contents |
|---|---|
| RV64I | the base: 64-bit integer registers, arithmetic, loads/stores, branches, jumps, `ecall` (≈ 50 instructions) |
| M | multiply and divide |
| A | atomics: `lr`/`sc`, AMOs (Module 21) |
| F, D | single and double floating point (Module 14) |
| C | compressed 16-bit encodings of common instructions |
| Zicsr, Zifencei | CSR access, instruction-fetch fence |
| Zba, Zbb, Zbs | bit manipulation: shifted adds, `clz`/`ctz`/`cpop`, rotates, `min`/`max`, single-bit operations |
| V | vectors (Module 16) |

"RV64GC" is RV64IMAFD + Zicsr + Zifencei ("G", general) + C: what Linux distributions require. Newer **profiles** (RVA22, RVA23) bundle the extensions application processors must have (RVA23 includes V).

Design choices that differ from x86 and ARM: **no flags** (branches compare two registers directly; carries are computed with `sltu`), **no complex addressing** (base register + 12-bit offset only), one fixed instruction length in the base (32 bits; 16 bits with C), and the zero register `x0`.

## 27.2 Registers

| Register | ABI name | Role | Preserved across calls |
|---|---|---|---|
| `x0` | `zero` | always 0 | — |
| `x1` | `ra` | return address | no |
| `x2` | `sp` | stack pointer (16-byte aligned) | yes |
| `x3`, `x4` | `gp`, `tp` | global pointer, thread pointer | — |
| `x5`–`x7`, `x28`–`x31` | `t0`–`t6` | temporaries | no |
| `x8` | `s0` / `fp` | saved register / frame pointer | yes |
| `x9`, `x18`–`x27` | `s1`, `s2`–`s11` | saved registers | yes |
| `x10`–`x17` | `a0`–`a7` | arguments, `a0`/`a1` results | no |
| `f0`–`f31` | `ft*`, `fs*`, `fa*` | floating point (F/D) | `fs0`–`fs11` yes |
| `pc` | | program counter (not a general register) | |

:::quiz multi
Which of these are real RISC-V instructions rather than pseudo-instructions?
- [x] `addi`
- [ ] `mv`
- [ ] `li`
- [x] `jalr`
- [ ] `ret`
> `mv` is `addi rd, rs, 0`; `li` expands to `addi`, `lui`, shifts as needed; `ret` is `jalr zero, 0(ra)`. Pseudo-instructions keep the base ISA tiny while assembly stays readable.
:::

## 27.3 Instruction formats and immediates

All base instructions are 32 bits, in six formats that keep the register fields in the same positions:

| Format | Used by | Immediate |
|---|---|---|
| R | `add rd, rs1, rs2` | none |
| I | `addi`, loads, `jalr`, shifts by constant | 12 bits signed (−2048 … 2047) |
| S | stores | 12 bits signed (split across two fields) |
| B | branches | 13 bits signed, even (±4 KiB) |
| U | `lui`, `auipc` | 20 bits, placed in bits 31–12 |
| J | `jal` | 21 bits signed, even (±1 MiB) |

**Constants**: `lui rd, imm20` sets bits 31–12 (sign-extending bit 31 into the upper 32 bits on RV64) and clears the low 12; `addi` adds a **signed** 12-bit value. Because `addi` sign-extends, when the low 12 bits of the target are ≥ 0x800 the upper part must be incremented by one: 0x12345FFF = (0x12346 << 12) + (−1). The `li` pseudo-instruction does this automatically (and builds 64-bit constants with longer sequences); `%hi(sym)` / `%lo(sym)` do it for addresses. **`auipc rd, imm20`** adds the immediate (shifted by 12) to the pc: the basis of position-independent addressing (`la`, `call`).

:::exercise A constant from lui and addi
Write `const_val()` in RISC-V returning 0x12345FFF using exactly `lui` followed by `addi` (no `li`).
```riscv starter
    .globl const_val
    .text
const_val:
    lui a0, 0x12345
    addi a0, a0, -1
    ret
```
```riscv solution
    .globl const_val
    .text
const_val:
    lui a0, 0x12346            # a0 = 0x12346000
    addi a0, a0, -1            # 0x12346000 - 1 = 0x12345FFF
    ret
```
```riscv tests
    .globl tests
    .text
tests:
    addi sp, sp, -16
    sd ra, 8(sp)
    call const_val
    li t0, 0x12345FFF
    CHECK_REG a0, t0, "0x12345FFF"
    ld ra, 8(sp)
    addi sp, sp, 16
    ret
```
- **L4–L5** The low 12 bits are 0xFFF, which as a signed 12-bit immediate is −1. Adding −1 means the upper part must be one more than 0x12345. The starter used 0x12345 and got 0x12344FFF. (`addi a0, a0, 0xFFF` is rejected: 4095 doesn't fit in a signed 12-bit field.)
- Press **⏯ Step** to watch `a0` after each instruction.
:::

## 27.4 Arithmetic, loads and stores

Register–register: `add`, `sub`, `and`, `or`, `xor`, `sll`, `srl`, `sra`, `slt`, `sltu`; register–immediate: `addi`, `andi`, `ori`, `xori`, `slli`, `srli`, `srai`, `slti`, `sltiu`. There's no `subi` (use `addi` with a negative value), no `not` (it's `xori rd, rs, -1`), no `mov` (it's `addi rd, rs, 0`).

**32-bit operations** on RV64: `addw`, `subw`, `sllw`, `srlw`, `sraw`, `addiw`, `mulw`, `divw`, `remw` compute on the low 32 bits and **sign-extend** the 32-bit result into the 64-bit register. That's RV64's convention for `int`: 32-bit values are kept sign-extended in registers (even `unsigned int`), so comparisons work on the full register.

**M extension**: `mul`, `mulh` (high 64 bits signed), `mulhu`, `mulhsu`, `div`, `divu`, `rem`, `remu` (and W forms). Division by zero returns −1 (all ones) for the quotient and the dividend for the remainder, without trapping.

**Loads and stores**: `ld`/`sd` (8 bytes), `lw`/`sw`, `lh`/`sh`, `lb`/`sb`; loads of narrow values sign-extend unless the `u` form is used (`lwu`, `lhu`, `lbu`). The only addressing mode is `offset(base)` with a 12-bit offset.

:::exercise 32-bit addition
Write `add32(a, b)` in RISC-V computing the C expression `(int)a + (int)b` (32-bit signed wrap-around), returning it sign-extended to 64 bits as the RV64 ABI requires for `int` results.
```riscv starter
    .globl add32
    .text
add32:
    add a0, a0, a1
    ret
```
```riscv solution
    .globl add32
    .text
add32:
    addw a0, a0, a1            # 32-bit add, result sign-extended to 64 bits
    ret
```
```riscv tests
    .globl tests
    .text
tests:
    addi sp, sp, -16
    sd ra, 8(sp)
    li a0, 5
    li a1, 7
    call add32
    CHECK_EQ a0, 12, "5 + 7"
    li a0, 0x7FFFFFFF
    li a1, 1
    call add32
    li t0, -2147483648
    CHECK_REG a0, t0, "INT_MAX + 1 wraps to INT_MIN"
    li a0, -1
    li a1, -1
    call add32
    CHECK_EQ a0, -2, "-1 + -1"
    ld ra, 8(sp)
    addi sp, sp, 16
    ret
```
- **L4** `addw` adds the low 32 bits and sign-extends bit 31. The starter's 64-bit `add` produced 0x80000000 (2 147 483 648) for INT_MAX + 1, a value no `int` can have; code comparing it with other ints would misbehave.
- Compilers emit `addw`/`addiw` for `int` arithmetic and `sext.w` (= `addiw rd, rs, 0`) where a value must be re-sign-extended.
:::

:::exercise Unsigned bytes
Write `count_high(s)` in RISC-V counting the bytes with a value ≥ 128 in the zero-terminated string `s` (such bytes appear in UTF-8 text). Load each byte **zero-extended** and compare it with 128 unsigned.
```riscv starter
    .globl count_high
    .text
count_high:
    li t0, 0
    li t2, 128
1:  lb t1, 0(a0)
    beqz t1, 3f
    blt t1, t2, 2f
    addi t0, t0, 1
2:  addi a0, a0, 1
    j 1b
3:  mv a0, t0
    ret
```
```riscv solution
    .globl count_high
    .text
count_high:
    li t0, 0                   # count
    li t2, 128
1:  lbu t1, 0(a0)              # zero-extended: 0..255
    beqz t1, 3f                # terminator
    bltu t1, t2, 2f            # below 128: ASCII, don't count
    addi t0, t0, 1
2:  addi a0, a0, 1
    j 1b
3:  mv a0, t0
    ret
```
```riscv tests
    .globl tests
    .data
str: .byte 'c', 0xC3, 0xA9, 'a', 0xE2, 0x82, 0xAC, 0x7F, 0
    .text
tests:
    addi sp, sp, -16
    sd ra, 8(sp)
    la a0, str
    call count_high
    CHECK_EQ a0, 5, "five bytes >= 128 in c, e-acute, a, euro sign, DEL"
    ld ra, 8(sp)
    addi sp, sp, 16
    ret
```
- **L6** `lbu` zero-extends, so bytes 0x80–0xFF become 128–255. The starter loaded with `lb`, which sign-extends them to −128…−1, and compared with signed `blt`: every high byte looked smaller than 128 and none was counted (0 instead of 5).
- **L8** With zero-extended values, signed and unsigned comparisons agree; `bltu` documents that the value is a byte, not a signed number.
- `lb` vs `lbu` is RISC-V's version of x86's `movsx` vs `movzx` (Module 19's sign bug).
:::

## 27.5 Branches and comparisons without flags

Branches compare two registers: `beq`, `bne`, `blt`, `bge`, `bltu`, `bgeu`, plus pseudo-instructions `beqz`, `bnez`, `bgt`, `ble`, `bgtu`, `bleu` (operands swapped), `bltz`, `bgez` … `jal rd, label` jumps and links (`j label` is `jal zero, label`; `call` uses `auipc` + `jalr` for any distance); `jalr rd, offset(rs)` jumps to a register (`ret` is `jalr zero, 0(ra)`).

Boolean values come from **`slt rd, a, b`** (1 if a < b signed) and `sltu` (unsigned), with pseudo-instructions `seqz`, `snez`, `sltz`, `sgtz`. Carries: after `add t0, a, b`, `sltu t1, t0, a` is the carry out (the sum is smaller than an operand exactly when it wrapped). Multi-word arithmetic is built this way.

:::exercise Count with slt
Write `count_less(p, n, x)` in RISC-V returning how many of the `n` signed 64-bit values at `p` are less than `x`, adding the result of `slt` for each element (no branch on the comparison).
```riscv starter
    .globl count_less
    .text
count_less:
    li t0, 0
1:  beqz a1, 2f
    ld t1, 0(a0)
    sltu t2, t1, a2
    add t0, t0, t2
    addi a0, a0, 8
    addi a1, a1, -1
    j 1b
2:  mv a0, t0
    ret
```
```riscv solution
    .globl count_less
    .text
count_less:
    li t0, 0                   # count
1:  beqz a1, 2f
    ld t1, 0(a0)
    slt t2, t1, a2             # 1 if p[i] < x (signed), else 0
    add t0, t0, t2
    addi a0, a0, 8
    addi a1, a1, -1
    j 1b
2:  mv a0, t0
    ret
```
```riscv tests
    .globl tests
    .data
arr: .dword 5, -3, 10, 0, -100, 7
    .text
tests:
    addi sp, sp, -16
    sd ra, 8(sp)
    la a0, arr
    li a1, 6
    li a2, 1
    call count_less
    CHECK_EQ a0, 3, "-3, 0, -100 are < 1"
    la a0, arr
    li a1, 6
    li a2, -50
    call count_less
    CHECK_EQ a0, 1, "only -100 is < -50"
    ld ra, 8(sp)
    addi sp, sp, 16
    ret
```
- **L7** `slt` compares as signed. The starter's `sltu` treated negative values as huge unsigned numbers, so −3 and −100 weren't counted as less than 1.
- **L8** Adding the 0/1 result counts without a data-dependent branch.
:::

:::quiz single
`a0` holds 0xFFFFFFFF80000000 (the `int` −2 147 483 648, sign-extended). What does `addiw a0, a0, -1` produce?
- [ ] 0xFFFFFFFF7FFFFFFF
- [x] 0x000000007FFFFFFF (32-bit wrap to INT_MAX, sign-extended: bit 31 is 0)
- [ ] 0xFFFFFFFFFFFFFFFF
- [ ] it traps on overflow
> W instructions compute on the low 32 bits: 0x80000000 − 1 = 0x7FFFFFFF, whose bit 31 is 0, so the sign extension fills the top with zeros. RISC-V never traps on integer overflow.
:::

## 27.6 The calling convention and the stack

Arguments go in `a0`–`a7` (more on the stack), results in `a0` (and `a1`). `call f` puts the return address in `ra`; a function that calls others must save `ra`, and any `s` register it uses, in its frame. `sp` stays 16-byte aligned. A typical non-leaf function:

```riscv norun
f:  addi sp, sp, -16
    sd ra, 8(sp)            # the return address
    sd s0, 0(sp)            # a callee-saved register we will use
    ...
    ld s0, 0(sp)
    ld ra, 8(sp)
    addi sp, sp, 16
    ret
```

The frame pointer (`s0`/`fp`) is optional; compilers maintain it with `-fno-omit-frame-pointer`.

:::exercise A recursive function
Write `fact(n)` in RISC-V computing n! recursively: fact(0) = 1, fact(n) = n · fact(n − 1). Keep `n` across the recursive call in a callee-saved register, saved and restored together with `ra`.
```riscv starter
    .globl fact
    .text
fact:
    addi sp, sp, -16
    sd ra, 8(sp)
    bnez a0, 1f
    li a0, 1
    j 2f
1:  mv t0, a0
    addi a0, a0, -1
    call fact
    mul a0, a0, t0
2:  ld ra, 8(sp)
    addi sp, sp, 16
    ret
```
```riscv solution
    .globl fact
    .text
fact:
    addi sp, sp, -16
    sd ra, 8(sp)               # the recursive call overwrites ra
    sd s0, 0(sp)               # we use s0: save the caller's value
    bnez a0, 1f
    li a0, 1                   # fact(0) = 1
    j 2f
1:  mv s0, a0                  # n survives the call in s0
    addi a0, a0, -1
    call fact                  # a0 = fact(n - 1)
    mul a0, a0, s0             # n * fact(n - 1)
2:  ld s0, 0(sp)
    ld ra, 8(sp)
    addi sp, sp, 16
    ret
```
```riscv tests
    .globl tests
    .text
tests:
    addi sp, sp, -16
    sd ra, 8(sp)
    li a0, 0
    call fact
    CHECK_EQ a0, 1, "0! = 1"
    li a0, 5
    call fact
    CHECK_EQ a0, 120, "5! = 120"
    li a0, 10
    call fact
    CHECK_EQ a0, 3628800, "10! = 3628800"
    ld ra, 8(sp)
    addi sp, sp, 16
    ret
```
- **L5–L7** The frame holds `ra` and the caller's `s0`.
- **L10** `n` goes into `s0`. The starter kept it in `t0`, a temporary the recursive calls also use: each inner call overwrote it, so every multiplication used the innermost value (5! came out as 1).
- **L13** After the call, `s0` still holds this invocation's `n` because every callee saves and restores it.
- **L14–L17** Restore in reverse order and return.
:::

## 27.7 System calls and the C extension

Linux system calls: number in **`a7`**, arguments in `a0`–`a5`, `ecall`, result in `a0` (negative errno on error). RISC-V uses the same generic numbers as ARM64: `write` = 64, `read` = 63, `exit` = 93.

The **C extension** gives common instructions 16-bit encodings (`c.addi`, `c.li`, `c.mv`, `c.ld`, `c.j`, `c.ret` …) when registers and immediates fit (mostly `x8`–`x15` and small constants). The assembler compresses automatically when C is enabled, typically shrinking code by 25–30 %; instructions are then 2 or 4 bytes long, aligned to 2 bytes. The project's disassembly shows the mix.

:::exercise Write to standard output
Write `say_hi()` in RISC-V that writes the 3 bytes `"hi\n"` to standard output (file descriptor 1) with the `write` system call and returns the system call's result (the number of bytes written).
```riscv starter
    .globl say_hi
    .text
say_hi:
    li a0, 1
    la a1, hi
    li a2, 3
    li a7, 63
    ecall
    ret
    .section .rodata
hi: .ascii "hi\n"
```
```riscv solution
    .globl say_hi
    .text
say_hi:
    li a0, 1                   # fd 1: stdout
    la a1, hi                  # buffer
    li a2, 3                   # length
    li a7, 64                  # __NR_write
    ecall                      # a0 = bytes written (or -errno)
    ret
    .section .rodata
hi: .ascii "hi\n"
```
```riscv tests
    .globl tests
    .text
tests:
    addi sp, sp, -16
    sd ra, 8(sp)
    call say_hi
    CHECK_EQ a0, 3, "write returned 3"
    ld ra, 8(sp)
    addi sp, sp, 16
    ret
```
- **L7** `write` is system call 64. The starter used 63, `read`: it tried to read from file descriptor 1 and returned 0 or an error instead of printing.
- **L8** `ecall` traps to the kernel (in the simulator, to its system-call emulation); the result replaces `a0`.
:::

:::quiz single
Which instruction does `li a0, 0x800` expand to?
- [ ] `addi a0, zero, 0x800`
- [x] `lui a0, 1` followed by `addi a0, a0, -2048`
- [ ] `lui a0, 0x800`
- [ ] `addi a0, zero, -2048`
> 0x800 = 2048 doesn't fit a signed 12-bit immediate (maximum 2047). The assembler uses 0x1000 − 0x800. (Some assemblers choose other equivalent sequences.)
:::

:::quiz multi
Which statements about RISC-V are true?
- [x] there is no flags register; branches compare two registers
- [x] writing to `x0` has no effect
- [ ] `addw` on RV64 zero-extends its 32-bit result
- [x] dividing by zero with `div` doesn't trap
- [ ] loads support base + index × scale addressing
> `addw` sign-extends. Division by zero gives a defined result (−1 for the quotient). The only addressing mode is base + 12-bit offset; Zba's `sh1add`/`sh2add`/`sh3add` help compute scaled addresses.
:::

:::quiz single
How do you compute the carry out of a 64-bit addition `t0 = a0 + a1` on RISC-V?
- [ ] read the carry flag with `csrr`
- [x] `sltu t1, t0, a0`: the sum is (unsigned) smaller than an operand exactly when it wrapped
- [ ] `addc t1, zero, zero`
- [ ] it can't be done
> Without flags, carries are computed explicitly. A 128-bit addition is `add` for the low words, `sltu` for the carry, and two `add`s for the high words.
:::

:::quiz single
In the calling convention, which registers may a function overwrite without saving them?
- [x] `a0`–`a7` and `t0`–`t6`
- [ ] `s0`–`s11`
- [ ] `sp`
- [ ] only `a0`
> Argument and temporary registers are caller-saved. `s` registers, `sp` (by restoring it) and the caller's `ra` value (if the function calls others, it saves `ra`) must be preserved.
:::

:::quiz single
With the C extension enabled, how long is `addi a0, a0, 1` in the binary?
- [x] 2 bytes (`c.addi`)
- [ ] 4 bytes
- [ ] 1 byte
- [ ] 8 bytes
> Small immediates with `rd == rs1` fit the compressed `c.addi`, as the project's disassembly shows (`0505`). The assembler chooses the short form automatically.
:::

## 27.8 Be the assembler: encode an instruction by hand

RISC-V's formats are so regular that you can assemble in your head, or write an assembler in an afternoon. Take `addi a0, a1, 5`. The I-format has five fields:

| Bits | 31–20 | 19–15 | 14–12 | 11–7 | 6–0 |
|---|---|---|---|---|---|
| field | immediate | rs1 | funct3 | rd | opcode |
| value | 5 | `a1` = x11 | 0 (add) | `a0` = x10 | `0x13` |
| binary | `000000000101` | `01011` | `000` | `01010` | `0010011` |

Put the bits next to each other, and you get `0x00558513`. Press **Machine code** on any RISC-V example to check.

Look at the design decisions behind it. `rd`, `rs1` and `rs2` are at the *same place* in every format, so the processor can read the registers before it knows which instruction it has. The sign bit of every immediate is bit 31, so sign extension can start early too. Small choices like these make small, fast processors possible.

:::exercise Encode addi
Write `encode_addi` in RISC-V: `a0` = rd, `a1` = rs1 (register numbers from 0 to 31), `a2` = the immediate (−2048 to 2047). Return the 32-bit instruction in `a0`, zero-extended to 64 bits.
:::hint
Mask the immediate to 12 bits first (`slli` by 52, then `srli` by 32 gives it at bit 20 with clean upper bits). Then OR the shifted fields together.
:::
```riscv starter
    .globl encode_addi
    .text
encode_addi:
    slli a2, a2, 20
    slli a1, a1, 15
    slli a0, a0, 7
    or a0, a0, a1
    or a0, a0, a2
    ori a0, a0, 0x13
    ret
```
```riscv solution
    .globl encode_addi
    .text
encode_addi:
    slli a2, a2, 52             # keep only the low 12 bits ...
    srli a2, a2, 32             # ... and put them at bits 20 to 31
    slli a1, a1, 15             # rs1
    slli a0, a0, 7              # rd
    or a0, a0, a1
    or a0, a0, a2
    ori a0, a0, 0x13            # the opcode of addi (funct3 is 0)
    ret
```
```riscv tests
    .globl tests
    .text
tests:
    addi sp, sp, -16
    sd ra, 8(sp)
    li a0, 10
    li a1, 11
    li a2, 5
    call encode_addi
    CHECK_EQ a0, 0x00558513, "addi a0, a1, 5"
    li a0, 0
    li a1, 0
    li a2, 0
    call encode_addi
    CHECK_EQ a0, 0x13, "addi x0, x0, 0 is nop"
    li a0, 2
    li a1, 2
    li a2, -16
    call encode_addi
    CHECK_EQ a0, 0xff010113, "addi sp, sp, -16"
    ld ra, 8(sp)
    addi sp, sp, 16
    ret
```
- **L4–L5** Shifting left by 52 pushes everything above bit 11 out of the register. Shifting back by 32 puts the 12 bits at position 20, with zeros above. The starter shifted a *negative* number and left ones in bits 32–63.
- **L6–L7** The other fields are small, so a shift is enough.
- **L10** `0x13` fits in the 12-bit immediate of `ori`.
- The second test shows that `nop` is nothing but `addi x0, x0, 0`.
:::

## 27.9 Three designs, three sets of choices

You now know three instruction sets well enough to compare them. None is "right". Each gave up something for something else.

| Question | x86-64 | ARM64 | RISC-V |
|---|---|---|---|
| Length of an instruction | 1 to 15 bytes | always 4 | 4, or 2 with the C extension |
| Registers | 16 | 31 | 31 + zero |
| Arithmetic on memory? | yes | no | no |
| Flags? | nearly always set | only if you ask | none |
| Addressing | base + index × scale + constant | several useful forms | base + constant |
| Choose without a branch | `cmov` | `csel` family | newer: `czero.eqz` (Zicond) |
| Size of the manual | about 5,000 pages | above 10,000 | a few hundred |
| Who may build one? | Intel, AMD and few others | with a licence | anyone |

Why no flags on RISC-V? Flags are a hidden extra result that *every* arithmetic instruction would write, and a processor that reorders instructions has to track them. Without them the hardware is simpler. The price is an extra instruction where you need a carry, as section 28.3 shows.

Despite all this, fast processors of the three families look much alike inside. The instruction set is the language at the front door. Behind it, everybody builds similar machines.

:::quiz multi
Which statements follow from fixed-length instructions?
- [x] The processor can decode several instructions at once without first finding out where each one begins
- [x] A 64-bit constant needs several instructions, or a load from memory
- [ ] Programs are always smaller
- [ ] Arithmetic can use operands in memory
> With a fixed length, the next eight instructions start at known places. In return, 32 bits can't contain a 64-bit constant. Code usually gets a little *larger*, and RISC-V's 2-byte forms exist to win that back.
:::

## This module on one page

- `x0` is always zero. `ra` = return address, `sp` = stack, `a0`–`a7` = arguments, `t` = temporary, `s` = must be preserved.
- One addressing mode: `offset(register)`, with an offset from −2048 to 2047.
- No flags: `beq bne blt bge bltu bgeu` compare two registers and jump, and `slt`/`sltu` write 0 or 1.
- The `w` instructions (`addw`, `lw`) work on 32 bits and sign-extend the result.
- `li`, `la`, `mv`, `call` and `ret` are pseudo-instructions.
- System calls: number in `a7`, `ecall`, result in `a0`.

**Common mistakes**

| Mistake | Remedy |
|---|---|
| Returning into nowhere | save `ra` before any `call` |
| Values in `t` registers vanish after a call | use `s` registers, and save them first |
| `lw` where you wanted an unsigned value | `lwu` |
| An offset beyond 2047 | put the address in a register first |

## Challenge questions

1. **Why sign-extend unsigned ints?** RV64 keeps even `unsigned int` values sign-extended (bit 31 copied into bits 32–63) in registers. Why is that convenient, given that the W instructions produce sign-extended results anyway?

:::answer Answer
Because every 32-bit operation (`addw`, `lw`, `slliw` …) naturally produces sign-extended results, keeping *all* 32-bit types in that form means no extra instruction is needed after them. Comparisons still work for unsigned values: sign extension maps the 32-bit unsigned order onto the 64-bit unsigned order consistently (values below 2³¹ stay small; values from 2³¹ upwards all become 0xFFFFFFFF8…–0xFFFFFFFFFFFFFFFF, in the same order), so `bltu` on the extended values gives the same answer as a 32-bit unsigned comparison. Explicit zero-extension (`zext.w`, or `slli` + `srli`) is needed only when an `unsigned int` is converted to a 64-bit type.
:::

2. **No flags, no problem?** x86 tests for signed overflow of an addition with `jo`. How do you detect signed overflow of a 64-bit `add` on RISC-V?

:::answer Answer
Signed overflow happens when both operands have the same sign and the result's sign differs. With `t0 = a0 + a1`: if one operand's sign is known (adding a positive constant), `blt t0, a0, overflow` suffices. In general: `slti t1, a1, 0` (is b negative?), `slt t2, t0, a0` (is the sum less than a?), and overflow occurred exactly when the two differ: `bne t1, t2, overflow`. This is the sequence the RISC-V specification recommends, and what compilers generate for `__builtin_add_overflow`.
:::

3. **Compressed instructions and alignment.** With the C extension, a 4-byte instruction can start at an address that's 2 mod 4. What does that imply for jump targets and for code that inspects instructions?

:::answer Answer
Jump and branch targets need only 2-byte alignment (the low bit of offsets is still implied zero), so `jalr` targets and function addresses may be 2 mod 4. Code that reads instructions (disassemblers, debuggers, JIT patchers) must decode the length from the first 16-bit parcel (the low two bits are `11` for a 32-bit instruction) instead of assuming 4 bytes, and a 4-byte instruction may straddle a cache line or even a page boundary, which the processor must handle when fetching. Without C, misaligned branch targets raise an instruction-address-misaligned exception.
:::

## Plan your project: a Collatz search without libc

The Collatz sequence of n repeats n → n/2 (n even) or n → 3n + 1 (n odd) until 1. Find the start value below 10 000 with the most steps and print `start = …, steps = …` with system calls only.

**Design**

- `_start` keeps the candidate, the best length, the best start and the limit in callee-saved registers `s0`–`s3`, so they survive calls.
- `steps(n)`: a leaf function (no calls, no frame) counting steps in temporaries.
- `print_str(address, length)` wraps the `write` system call.
- `print_u64(n)` converts to decimal backwards into a 32-byte buffer on the stack (`remu` for the digit, `divu` for the next value), then writes it.
- `exit(0)` with system call 93.

**Run** in the course's simulator (paste the program into the playground's RISC-V tab; its entry point is `_start`) and with the GNU toolchain and QEMU: `riscv64-linux-gnu-gcc -nostdlib -static -o collatz collatz.s && qemu-riscv64 ./collatz`.

**Extensions**: report how high the sequence climbs (the maximum value reached); count steps for all n < 10⁶ and compare the simulator's step count (it reports executed instructions) with the work done; detect overflow of 3n + 1 with `mulhu`.

:::answer Full solution with line-by-line explanation
```riscv norun
# collatz.s: find the start value below 10000 with the longest Collatz
# sequence and print it, using only Linux system calls.
    .text
    .globl _start
_start:
    li s0, 1                     # n: candidate start value
    li s1, 0                     # best length so far
    li s2, 0                     # best start value
    li s3, 10000                 # limit
1:  mv a0, s0
    call steps                   # a0 = number of steps to reach 1
    bleu a0, s1, 2f              # not longer: skip
    mv s1, a0
    mv s2, s0
2:  addi s0, s0, 1
    bltu s0, s3, 1b
    la a0, msg1
    li a1, 8
    call print_str               # "start = "
    mv a0, s2
    call print_u64
    la a0, msg2
    li a1, 10
    call print_str               # ", steps = "
    mv a0, s1
    call print_u64
    la a0, nl
    li a1, 1
    call print_str
    li a0, 0
    li a7, 93                    # exit(0)
    ecall

# steps(a0 = n): number of Collatz steps until n == 1 (a leaf function)
steps:
    li t0, 0
    li t1, 1
3:  beq a0, t1, 5f
    andi t2, a0, 1
    beqz t2, 4f
    slli t3, a0, 1               # odd: n = 3n + 1
    add a0, a0, t3
    addi a0, a0, 1
    addi t0, t0, 1
    j 3b
4:  srli a0, a0, 1               # even: n = n / 2
    addi t0, t0, 1
    j 3b
5:  mv a0, t0
    ret

# print_str(a0 = address, a1 = length)
print_str:
    mv a2, a1
    mv a1, a0
    li a0, 1                     # stdout
    li a7, 64                    # write
    ecall
    ret

# print_u64(a0): decimal, using a 32-byte buffer on the stack
print_u64:
    addi sp, sp, -32
    addi t0, sp, 32              # t0 = end of the buffer
    li t1, 10
6:  remu t2, a0, t1              # last digit
    divu a0, a0, t1
    addi t2, t2, '0'
    addi t0, t0, -1
    sb t2, 0(t0)
    bnez a0, 6b
    mv a1, t0                    # start of the digits
    addi a2, sp, 32
    sub a2, a2, t0               # length
    li a0, 1
    li a7, 64
    ecall
    addi sp, sp, 32
    ret

    .section .rodata
msg1: .ascii "start = "
msg2: .ascii ", steps = "
nl:   .ascii "\n"
```

- **L6–L9** The state in `s` registers, which every function preserves.
- **L10–L11** `steps(n)` with `n` in `a0`; `call` sets `ra`. `_start` never returns, so it doesn't need to save `ra`.
- **L12–L14** If the new length is greater than the best (`bleu` skips otherwise), record it and its start value. All values are non-negative, so unsigned comparisons are fine.
- **L15–L16** Next candidate, until 10 000.
- **L17–L29** Print the message pieces and the two numbers. `la` forms each string's address PC-relatively.
- **L30–L32** `exit(0)`.
- **L35–L50** `steps`: `t0` counts, `t1` holds the constant 1 for the `beq` test. Odd values (bit 0 set, tested with `andi` + `beqz`) become 3n + 1, computed as n + 2n + 1 with a shift and two additions (no multiply needed); even values are halved with `srli`.
- **L53–L59** `print_str`: rearrange the arguments for `write(1, address, length)` and `ecall`.
- **L62–L79** `print_u64`: reserve 32 bytes (keeping `sp` 16-byte aligned), fill the buffer from its end with the digits (`remu`/`divu` by 10), then `write` from the first digit to the end, and release the frame. A leaf function: `ra` is untouched, so it needn't be saved.
- **L81–L84** The text pieces in `.rodata`, without terminators: their lengths are passed explicitly.

Output, identical in the simulator and on QEMU:

```text
start = 6171, steps = 261
```

The disassembly of `steps` from the GNU-built binary shows the C extension at work: most instructions take 2 bytes (4-hex-digit encodings), and only those whose operands don't fit the compressed forms (`beq` with `t1`, `andi` into `t2`, `beqz t2`, `slli` into `t3`) take 4:

```text
00000000000101dc <steps>:
   101dc:	4281                	li	t0,0
   101de:	4305                	li	t1,1
   101e0:	00650f63          	beq	a0,t1,101fe <steps+0x22>
   101e4:	00157393          	andi	t2,a0,1
   101e8:	00038863          	beqz	t2,101f8 <steps+0x1c>
   101ec:	00151e13          	slli	t3,a0,0x1
   101f0:	9572                	add	a0,a0,t3
   101f2:	0505                	addi	a0,a0,1
   101f4:	0285                	addi	t0,t0,1
   101f6:	b7ed                	j	101e0 <steps+0x4>
   101f8:	8105                	srli	a0,a0,0x1
   101fa:	0285                	addi	t0,t0,1
   101fc:	b7d5                	j	101e0 <steps+0x4>
   101fe:	8516                	mv	a0,t0
   10200:	8082                	ret
```
:::

## Five books, one chapter

:::merge
all: A small core with regular formats, no flags and one address form is enough for everything.
cod | is *the* textbook for it: each instruction is introduced by a line of C that needs it, and then encoded bit by bit (section 27.8 here). Its survey compares the design with older machines.
differ: The book uses the 32-bit view in many places, and this course uses RV64 throughout: `ld` and `sd` for pointers, `addw` for `int`.
:::

**Further reading on this topic**

:::books
rvreader | Chapters 1 to 3 | The base instruction set, and why it looks as it does
caqa | Appendix A | What makes an instruction set good: the arguments behind the table above
:::
