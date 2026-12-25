---
title: "Registers and Data Movement"
part: Part II · x86-64 Core
focus: ★★★ Core
time: 10 h
summary: Moving data is most of what programs do. The forms of x86-64 mov (register, immediate, memory) and the ones that don't exist; operand sizes and how the assembler infers them; immediates and their encodings (sign-extended imm32, movabs, the 5-byte mov eax trick); partial registers in depth (8-, 16-, 32-bit writes, ah/bh, the REX restriction); xchg and its hidden lock, push and pop; loading constants on ARM64 (movz/movk, bitmask immediates) and RISC-V (lui/addiw, li expansion); loads and stores of every size on all three architectures. Project - an RGBA to RGB pixel converter and its inverse, written with nothing but data-movement instructions.
tag: Most instructions just move data. Learn to move the right number of bytes to the right place.
first: 1,2,3,4,7,8
---

Watch a CPU for a second and most of what it does is move data: from memory into registers, between registers, back to memory. Arithmetic is the minority. This module is about doing the moves correctly (the right size, the right extension, the right encoding) on all three architectures.

:::start
plain: Moving data is like posting parcels: you choose the size of the box (1, 2, 4 or 8 bytes), where it comes from and where it goes. Nearly every beginner's bug in this module is a box of the wrong size.
can: use every form of `mov` with confidence
can: predict what a write to `al`, `ax`, `eax` or `rax` leaves behind
can: load constants and memory on all three architectures
words: register, immediate, operand, sign extension, zero extension, little-endian, stack, load/store architecture, pseudo-instruction
:::

## 5.1 The forms of `mov`

x86-64 `mov dst, src` copies `src` into `dst`. The legal combinations:

| Form | Example | Notes |
|---|---|---|
| register ← register | `mov rax, rbx` | both the same size |
| register ← immediate | `mov ecx, 100` | constant encoded in the instruction |
| register ← memory | `mov rdx, qword ptr [rdi + 8]` | a **load** |
| memory ← register | `mov dword ptr [rsp + 4], eax` | a **store** |
| memory ← immediate | `mov byte ptr [rdi], 0` | the size must be given (`byte ptr`…) |
| memory ← memory | — | **doesn't exist**: go through a register |

The operand sizes must agree. When a register is involved, its name gives the size (`rax` 8 bytes, `eax` 4, `ax` 2, `al` 1). When the only other operand is memory plus an immediate, nothing says how many bytes to write, and you must say it with a size keyword: `byte ptr`, `word ptr`, `dword ptr`, `qword ptr`. The assembler rejects anything else:

```asm error
    .intel_syntax noprefix
    .text
    .globl main
main:
    mov [rdi], 5               # how many bytes? 1, 2, 4 or 8
    mov [rax], [rbx]           # memory to memory: no such instruction
    mov qword ptr [rdi], 0x123456789   # a 64-bit store can only take a 32-bit immediate
    mov eax, bl                # size mismatch: 32-bit destination, 8-bit source
    ret
```

The errors, line by line, are "ambiguous operand size for `mov`", "operand size mismatch", "operand type mismatch" and again a size mismatch (`movzx`/`movsx` exist for widening, Module 2).

:::note Why no memory-to-memory move?
An instruction encoding has room for at most one memory operand (one ModRM byte with its addressing mode), and the hardware's load and store units process one address per operation. The string instruction `movs` (Module 12) is the exception that copies memory to memory, using `rsi` and `rdi` implicitly.
:::

:::quiz multi
Which of these instructions are valid x86-64?
- [x] `mov qword ptr [rsp], rax`
- [ ] `mov [rdi], [rsi]`
- [x] `mov word ptr [rdi + rcx*2], 7`
- [ ] `mov rax, ecx`
- [x] `mov al, byte ptr [rip + table]`
> Memory-to-memory moves don't exist, and `mov` never changes the size of its operand (`movsxd rax, ecx` or `mov eax, ecx` do that). A store of an immediate to memory needs an explicit size; `word ptr` gives it.
:::

:::quiz single
`mov byte ptr [rdi], al` and `mov qword ptr [rdi], rax` both store to `[rdi]`. How many bytes of memory does each change?
- [x] 1 and 8
- [ ] 8 and 8: memory is always written in 8-byte units
- [ ] 1 and 1
- [ ] It depends on the alignment of `rdi`
> The operand size decides how many bytes are read or written, regardless of alignment. The other 7 bytes around a byte store are untouched (the cache handles the merge).
:::

## 5.2 Immediates and their encodings

An immediate is stored inside the instruction, and its size affects both what values are possible and how long the instruction is:

| Instruction | Bytes | Encoding | Result in `rax` |
|---|---|---|---|
| `mov eax, 0xffffffff` | 5 | `b8 ff ff ff ff` | `0x00000000ffffffff` (32-bit write zero-extends) |
| `mov rax, -1` | 7 | `48 c7 c0 ff ff ff ff` | `0xffffffffffffffff` (imm32 sign-extended) |
| `mov rax, 0xffffffff` | 10 | `48 b8 ff ff ff ff 00 00 00 00` | `0x00000000ffffffff` (`movabs`, full imm64) |
| `mov rax, 0x1122334455667788` | 10 | `48 b8 88 77 66 55 44 33 22 11` | the constant (`movabs`) |
| `xor eax, eax` | 2 | `31 c0` | 0 (and the flags change) |

The rule for 64-bit operations: almost every x86-64 instruction takes at most a **32-bit immediate, sign-extended to 64 bits**. So 64-bit constants between −2³¹ and 2³¹ − 1 fit in a normal instruction; anything else needs the special 10-byte `movabs` (`mov r64, imm64`, the only instruction with a 64-bit immediate), after which you can use the register. For constants between 2³¹ and 2³² − 1, the shortest load is the 5-byte `mov e32, imm32`, which zero-extends. GNU `as` picks the best encoding for `mov` automatically, but `add rax, 0x80000000` is an error: `add` has no imm64 form.

Watch what each kind of write does to a register, including the partial writes of the next section:

:::trace Writing registers of different sizes
@ rax=-1
    .intel_syntax noprefix
    .globl main
main:
    mov al, 0x11              # 8-bit write: only bits 0-7 change
    mov ah, 0x22              # bits 8-15 change
    mov ax, 0x3344            # 16-bit write: bits 0-15 change, the rest stay
    mov eax, 0x55667788       # 32-bit write: bits 32-63 become ZERO
    mov rax, -1               # 64-bit write of a sign-extended imm32
    movabs rbx, 0x1122334455667788    # the only instruction with a 64-bit immediate
    mov ecx, 0xffffffff       # 5 bytes: rcx = 0x00000000ffffffff
    xchg rax, rbx             # swap two registers
    push rax                  # store rax on the stack, rsp -= 8
    pop rdx                   # load it into rdx, rsp += 8
    ret
:::

:::quiz single
Which instruction puts `0x0000000080000000` into `rax` with the shortest encoding?
- [ ] `mov rax, 0x80000000` (encoded as a sign-extended imm32)
- [x] `mov eax, 0x80000000`
- [ ] `movabs rax, 0x80000000`
- [ ] `mov rax, -0x80000000`
> As a sign-extended imm32, `0x80000000` would mean −2³¹, so a 64-bit `mov` can't use it: the assembler has to fall back to the 10-byte `movabs`. `mov eax, 0x80000000` is 5 bytes and zero-extends to exactly the right value. `-0x80000000` gives `0xffffffff80000000`.
:::

:::exercise Constants of every size
Write three x86-64 functions:

- `unsigned long big_const(void)` returning `0xDEADBEEFCAFEF00D`;
- `unsigned long low_ones(void)` returning `0x00000000FFFFFFFF`;
- `long minus_two(void)` returning −2.
```asm starter
    .intel_syntax noprefix
    .text
    .globl big_const, low_ones, minus_two
big_const:
    mov eax, 0xCAFEF00D
    ret
low_ones:
    mov rax, -1
    ret
minus_two:
    mov eax, -2
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl big_const, low_ones, minus_two
big_const:
    movabs rax, 0xDEADBEEFCAFEF00D   # the only way to load a full 64-bit constant
    ret
low_ones:
    mov eax, 0xFFFFFFFF              # 32-bit write: the upper half becomes 0
    ret
minus_two:
    mov rax, -2                      # imm32 sign-extended to 64 bits
    ret
```
```c tests
unsigned long big_const(void);
unsigned long low_ones(void);
long minus_two(void);
int main(void) {
    CHECK_HEX(big_const(), 0xDEADBEEFCAFEF00DUL);
    CHECK_HEX(low_ones(), 0xFFFFFFFFUL);
    CHECK_INT(minus_two(), -2);
    return CM_DONE();
}
```
- **L5** `movabs` carries all 8 bytes of the constant. The starter loaded only the low 32 bits. (`mov rax, 0xDEADBEEFCAFEF00D` also assembles to `movabs`: GNU `as` chooses it when the value doesn't fit in a sign-extended imm32.)
- **L8** A 32-bit `mov` of `0xFFFFFFFF` writes the low half and clears the upper half. The starter's `mov rax, -1` set all 64 bits.
- **L11** `mov rax, -2` stores the imm32 `0xFFFFFFFE`, which the processor sign-extends to `0xFFFFFFFFFFFFFFFE`. The starter's `mov eax, -2` gave `0x00000000FFFFFFFE` = 4 294 967 294: the classic consequence of the 32-bit zero-extension rule.
:::

:::quiz multi
Which instructions are valid, and which does the assembler reject?
- [x] `add rax, 0x7fffffff` is valid
- [ ] `add rax, 0x80000000` is valid
- [x] `mov rax, 0x80000000` is valid (the assembler uses `movabs`)
- [x] `cmp qword ptr [rdi], -1` is valid
- [ ] `push 0x123456789` is valid
> Only `mov` has a 64-bit immediate form. `add rax, 0x80000000` can't be encoded: as a sign-extended imm32 the value would mean −2³¹. `push` takes at most a sign-extended imm32. `-1` fits in an imm8 even, so `cmp qword ptr [rdi], -1` is short.
:::

## 5.3 Partial registers in depth

The aliasing rules from Modules 2 and 3, all together:

| Write to | Bits changed | Bits 32–63 |
|---|---|---|
| `rax` (64-bit) | all | written |
| `eax` (32-bit) | 0–31 | **zeroed** |
| `ax` (16-bit) | 0–15 | unchanged |
| `al` (8-bit) | 0–7 | unchanged |
| `ah` (8-bit high) | 8–15 | unchanged |

Practical consequences:

- **Prefer 32- and 64-bit writes.** A write to `al` or `ax` must be *merged* with the old value of the register, which creates a dependency on whatever last wrote it. Modern cores handle this fairly well, but older ones paid a "partial-register stall". Compilers load bytes with `movzx eax, byte ptr [...]` rather than `mov al, [...]` for this reason.
- **`ah`, `bh`, `ch`, `dh` can't be used with a REX prefix.** Any instruction that uses a 64-bit operand, `r8`–`r15`, or the byte registers `sil`, `dil`, `bpl`, `spl` needs a REX prefix, and in that encoding the byte register numbers 4–7 mean `spl`, `bpl`, `sil`, `dil` instead of `ah`, `ch`, `dh`, `bh`. So `mov ah, sil` is impossible: "can't encode register 'ah' in an instruction requiring REX prefix".
- **8-bit registers exist for all 16 registers** (`al`, `bl`, … `sil`, `dil`, `r8b`–`r15b`), which is handy for `set`*cc* and byte stores.

ARM64 and RISC-V have no partial registers at all: you can write 32 or 64 bits of an ARM64 register (and a 32-bit write zeroes the top half, as on x86), and RISC-V always writes all 64 bits. To insert a byte into a value on those architectures you use bitfield instructions (`bfi` on ARM64) or shifts and masks.

:::quiz single
`rbx` holds `0x1111111111111111`. After `mov bl, 0xAB` and then `mov bh, 0xCD`, what is `rbx`?
- [x] `0x111111111111CDAB`
- [ ] `0x00000000000CDAB`
- [ ] `0x1111111111111111`
- [ ] `0x11111111ABCD1111`
> Each 8-bit write changes only its byte: `bl` is bits 0–7, `bh` bits 8–15. Only 32-bit writes clear the upper half.
:::

:::quiz single
After `mov rax, -1` then `mov ax, 0x1234`, what is `rax`?
- [ ] `0x0000000000001234`
- [x] `0xFFFFFFFFFFFF1234`
- [ ] `0x00000000FFFF1234`
- [ ] `0x1234FFFFFFFFFFFF`
> A 16-bit write replaces bits 0–15 and leaves bits 16–63 unchanged. Only a 32-bit write clears the upper half.
:::

## 5.4 Exchanges, the stack, and memory-to-memory copies

- **`xchg a, b`** swaps two registers, or a register and memory. With a memory operand it is **implicitly atomic** (locked), which makes it slow (around 20 cycles) and a building block for locks (Module 21). Don't use it to swap a register with memory in ordinary code.
- **`push src`** decrements `rsp` by 8 and stores the 8-byte value at `[rsp]`; **`pop dst`** loads from `[rsp]` and increments `rsp` by 8. They are the quickest way to save and restore registers (Module 10 covers the stack fully). `push` also accepts a sign-extended imm32 and a memory operand.
- **Copying memory to memory** takes a load and a store through a register: `mov rax, [rsi]` then `mov [rdi], rax`. To copy a block, a loop of 8-byte (or 16/32/64-byte SIMD) moves, or `rep movsb` (Module 12).

:::quiz single
`rsp` is `0x7ffe1000` and `rax` is 5. After `push rax`, what is `rsp` and where is 5 stored?
- [ ] `rsp` = `0x7ffe1008`, 5 at `0x7ffe1000`
- [x] `rsp` = `0x7ffe0ff8`, 5 at `0x7ffe0ff8`
- [ ] `rsp` = `0x7ffe0ff8`, 5 at `0x7ffe1000`
- [ ] `rsp` = `0x7ffe1000`, 5 at `0x7ffe0ff8`
> The stack grows downward: `push` first subtracts 8 from `rsp`, then stores at the new `[rsp]`. `pop` reads `[rsp]`, then adds 8.
:::

:::exercise Swap two values in memory
Write `void swap(long *a, long *b)` in x86-64: exchange the two 64-bit values that `a` (in `rdi`) and `b` (in `rsi`) point to. Use two loads and two stores (not `xchg` with memory: it's needlessly atomic).
```asm starter
    .intel_syntax noprefix
    .text
    .globl swap
swap:
    mov rax, qword ptr [rdi]
    mov qword ptr [rdi], rax
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl swap
swap:
    mov rax, qword ptr [rdi]     # rax = *a
    mov rdx, qword ptr [rsi]     # rdx = *b
    mov qword ptr [rdi], rdx     # *a = old *b
    mov qword ptr [rsi], rax     # *b = old *a
    ret
```
```c tests
void swap(long *a, long *b);
int main(void) {
    long x = 1, y = -2;
    swap(&x, &y);
    CHECK_INT(x, -2);
    CHECK_INT(y, 1);
    long arr[3] = {10, 20, 30};
    swap(&arr[0], &arr[2]);
    CHECK_INT(arr[0], 30);
    CHECK_INT(arr[1], 20);
    CHECK_INT(arr[2], 10);
    long z = 7;
    swap(&z, &z);
    CHECK_INT(z, 7);
    return CM_DONE();
}
```
- **L5–L6** Load both values first. `rax` and `rdx` are caller-saved scratch registers: free to use without saving.
- **L7–L8** Store them crosswise. Because both loads happen before either store, the function is also correct when `a == b` (last test). The starter stored `*a` back to where it came from.
- Memory-to-memory moves don't exist, so a swap in memory always needs two registers (or one register plus `xchg`, which would add an atomic operation).
:::

:::exercise Rotate three values
Write `void rotate3(long *a, long *b, long *c)` (pointers in `rdi`, `rsi`, `rdx`): afterwards `*a` holds the old `*b`, `*b` the old `*c`, and `*c` the old `*a`.
```asm starter
    .intel_syntax noprefix
    .text
    .globl rotate3
rotate3:
    mov rax, qword ptr [rdi]
    mov rcx, qword ptr [rsi]
    mov qword ptr [rdi], rcx
    mov qword ptr [rsi], rax
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl rotate3
rotate3:
    mov rax, qword ptr [rdi]     # old *a
    mov rcx, qword ptr [rsi]     # old *b
    mov r8, qword ptr [rdx]      # old *c
    mov qword ptr [rdi], rcx     # *a = old *b
    mov qword ptr [rsi], r8      # *b = old *c
    mov qword ptr [rdx], rax     # *c = old *a
    ret
```
```c tests
void rotate3(long *a, long *b, long *c);
int main(void) {
    long a = 1, b = 2, c = 3;
    rotate3(&a, &b, &c);
    CHECK_INT(a, 2);
    CHECK_INT(b, 3);
    CHECK_INT(c, 1);
    rotate3(&a, &b, &c);
    rotate3(&a, &b, &c);
    CHECK_INT(a, 1);
    CHECK_INT(b, 2);
    CHECK_INT(c, 3);
    return CM_DONE();
}
```
- **L5–L7** Load all three values into scratch registers before any store. `r8` is the next free caller-saved register (`rdx` already holds the third argument, the pointer `c`, so the value goes elsewhere).
- **L8–L10** Store them rotated. The starter only swapped `*a` and `*b`.
- Three rotations bring the values back, which the last checks verify.
:::

## 5.5 Data movement on ARM64

ARM64 separates register moves, constants, loads and stores into different instructions:

| Operation | ARM64 | Notes |
|---|---|---|
| register copy | `mov x0, x1` (alias of `orr x0, xzr, x1`) | `mov w0, w1` copies 32 bits and zeroes the top |
| small constant | `mov x0, 42` | 16-bit immediate (`movz`), optionally shifted by 16/32/48 |
| negative constant | `mov x0, -1` (`movn`: move NOT) | |
| bit pattern constant | `mov x0, 0xff00ff00ff00ff00` (`orr` with a "bitmask immediate") | repeating patterns of contiguous ones |
| any 64-bit constant | `movz` + up to three `movk` (move keep) | or a load from a literal pool: `ldr x0, =0x…` |
| load | `ldr x0, [x1]`, `ldr w0, [x1, 8]`, `ldrb`, `ldrh`, `ldrsb`, `ldrsh`, `ldrsw` | sizes 8/16/32/64; `s` = sign-extend |
| store | `str x0, [x1]`, `strb w0, [x1]`, `strh`, `str w0` | |
| pair load/store | `ldp x0, x1, [sp, 16]`, `stp x29, x30, [sp, -16]!` | two registers in one instruction |
| address of a symbol | `adrp x0, sym` + `add x0, x0, :lo12:sym` | ±4 GiB, PC-relative |

A 32-bit instruction can't hold an arbitrary 32-bit, let alone 64-bit, constant: `mov x0, 0x12345678` is rejected with "immediate cannot be moved by a single instruction". The standard sequence builds it 16 bits at a time:

```arm64
    .section .rodata
fmt: .asciz "%#lx\n"
    .text
    .globl main
main:
    stp x29, x30, [sp, -16]!
    movz x1, 0x5678                 // x1 = 0x0000000000005678 (other bits zeroed)
    movk x1, 0x1234, lsl 16         // keep the rest, insert bits 16-31: 0x12345678
    adrp x0, fmt
    add x0, x0, :lo12:fmt
    bl printf
    mov x1, 0xff00ff00ff00ff00      // a repeating pattern: one orr instruction
    adrp x0, fmt
    add x0, x0, :lo12:fmt
    bl printf
    mov w0, 0
    ldp x29, x30, [sp], 16
    ret
```

The **pre-index** form `[sp, -16]!` updates `sp` *before* the access (push), and the **post-index** form `[sp], 16` updates it *after* (pop). ARM64's stack pointer must stay 16-byte aligned whenever it's used for a memory access, so code always moves it in multiples of 16.

:::exercise ARM64: build a 64-bit constant
Write `unsigned long make_const(void)` in ARM64 returning `0x1234567890ABCDEF`, using `movz` and `movk` (one 16-bit piece per instruction).
```arm64 starter
    .text
    .globl make_const
make_const:
    movz x0, 0xCDEF
    movk x0, 0x90AB, lsl 16
    ret
```
```arm64 solution
    .text
    .globl make_const
make_const:
    movz x0, 0xCDEF              // bits 0-15, all other bits cleared
    movk x0, 0x90AB, lsl 16      // bits 16-31, others kept
    movk x0, 0x5678, lsl 32      // bits 32-47
    movk x0, 0x1234, lsl 48      // bits 48-63
    ret
```
```c tests
unsigned long make_const(void);
int main(void) {
    CHECK_HEX(make_const(), 0x1234567890ABCDEFUL);
    return CM_DONE();
}
```
- **L4** `movz` ("move wide with zero") writes a 16-bit immediate into one 16-bit slot and zeroes the other 48 bits: a clean start.
- **L5–L7** `movk` ("move wide with keep") writes one 16-bit slot (selected by `lsl 16`, `32` or `48`) and leaves the other bits unchanged. The starter built only the low 32 bits.
- An assembler can do this for you: `ldr x0, =0x1234567890ABCDEF` places the constant in a nearby literal pool and loads it with one PC-relative `ldr` (one instruction, but a memory access). Compilers usually prefer the `movz`/`movk` sequence.
:::

:::quiz multi
Which ARM64 instructions are encodable in a single instruction?
- [x] `mov x0, 0x1234`
- [x] `mov x0, 0x12340000` (a 16-bit value shifted by 16)
- [ ] `mov x0, 0x12345678`
- [x] `mov x0, -1`
- [x] `mov x0, 0xff00ff00ff00ff00`
> `movz` takes any 16-bit value in one of four slots, `movn` handles values whose inverse is such a value (−1), and `orr` with a "bitmask immediate" handles repeating patterns of contiguous ones. `0x12345678` needs `movz` + `movk`.
:::

## 5.6 Data movement on RISC-V

RISC-V keeps it minimal:

| Operation | RISC-V | Real instruction(s) |
|---|---|---|
| register copy | `mv a0, a1` | `addi a0, a1, 0` |
| constant −2048 … 2047 | `li a0, 42` | `addi a0, zero, 42` |
| 32-bit constant | `li a0, 0x12345678` | `lui a0, 0x12345` + `addiw a0, a0, 0x678` |
| 64-bit constant | `li a0, 0x123456789abcdef0` | up to 8 instructions (`lui`, `addiw`, then `slli`/`addi` pairs) |
| address | `la a0, sym` | `auipc a0, %pcrel_hi(sym)` + `addi a0, a0, %pcrel_lo(...)` |
| load | `lb lbu lh lhu lw lwu ld` | `ld a0, 16(a1)`: address = `a1 + 16` |
| store | `sb sh sw sd` | `sd a0, 16(a1)` |

Loads and stores have exactly one addressing mode: a register plus a 12-bit signed offset. `lui` ("load upper immediate") puts a 20-bit value in bits 12–31 (sign-extended to 64 bits), and `addi`/`addiw` adds the low 12 bits. Because `addi`'s immediate is *signed*, the upper part has to be rounded: for `0x12345678`, the low part `0x678` is positive, so `lui` takes `0x12345`; for a low part of `0x800` or more, `lui` takes the upper part plus one and `addi` subtracts. The assembler does this arithmetic for you. Press **Machine code** to see how `li` expands:

```riscv
    .globl _start
    .text
_start:
    li a0, 0x12345678            # lui + addiw
    li a1, 0x123456789abcdef0    # a longer sequence
    li a2, -1                    # one addi
    li a3, 0x800                 # lui 1 + addiw -2048
    li a0, 0
    li a7, 93
    ecall
```

:::quiz single
Why does RISC-V build the 32-bit constant `0x00000800` as `lui a3, 1` followed by `addiw a3, a3, -2048` instead of `addi a3, zero, 0x800`?
- [ ] `addi` can't add to `zero`
- [x] `addi`'s 12-bit immediate is signed, so its range is −2048 to 2047: 2048 doesn't fit
- [ ] `lui` is faster than `addi`
- [ ] Constants with bit 11 set must always be loaded from memory
> `0x800` = 2048 is one past the largest positive 12-bit value. `lui 1` makes 4096, and −2048 brings it to 2048.
:::

:::quiz single
Memory at `a1` holds the byte `0xF0`. What do `lb a0, 0(a1)` and `lbu a0, 0(a1)` leave in `a0`?
- [x] −16 and 240
- [ ] 240 and 240
- [ ] −16 and −16
- [ ] `0xF0` in both, with the upper bits unchanged
> `lb` sign-extends the byte to 64 bits, `lbu` zero-extends it. RISC-V loads always write the whole register, so there is no "unchanged upper bits" case.
:::

:::exercise RISC-V: swap adjacent pairs
Write `swap_pairs(p)` in RISC-V: `a0` points to four 64-bit values; swap `p[0]` with `p[1]` and `p[2]` with `p[3]`. Remember that the offset in a load or store is in *bytes*.
```riscv starter
    .globl swap_pairs
    .text
swap_pairs:
    ld t0, 0(a0)
    ld t1, 1(a0)
    sd t1, 0(a0)
    sd t0, 1(a0)
    ret
```
```riscv solution
    .globl swap_pairs
    .text
swap_pairs:
    ld t0, 0(a0)           # p[0]
    ld t1, 8(a0)           # p[1]: 8 bytes further
    ld t2, 16(a0)          # p[2]
    ld t3, 24(a0)          # p[3]
    sd t1, 0(a0)           # p[0] = old p[1]
    sd t0, 8(a0)           # p[1] = old p[0]
    sd t3, 16(a0)          # p[2] = old p[3]
    sd t2, 24(a0)          # p[3] = old p[2]
    ret
```
```riscv tests
    .globl tests
    .text
tests:
    addi sp, sp, -16
    sd ra, 8(sp)
    la a0, data
    call swap_pairs
    la t0, data
    ld t1, 0(t0)
    CHECK_EQ t1, 22, "p[0] == old p[1]"
    la t0, data
    ld t1, 8(t0)
    CHECK_EQ t1, 11, "p[1] == old p[0]"
    la t0, data
    ld t1, 16(t0)
    CHECK_EQ t1, 44, "p[2] == old p[3]"
    la t0, data
    ld t1, 24(t0)
    CHECK_EQ t1, 33, "p[3] == old p[2]"
    ld ra, 8(sp)
    addi sp, sp, 16
    ret
    .data
    .balign 8
data: .dword 11, 22, 33, 44
```
- **L4–L7** Four loads at byte offsets 0, 8, 16 and 24: consecutive 8-byte elements. The starter used offset 1, which reads 8 bytes starting one byte into `p[0]`: a misaligned mixture of two elements.
- **L8–L11** Four stores, crosswise. Loading everything first keeps the code simple and lets the loads overlap in the pipeline. `t0`–`t3` are temporaries that a function may use freely.
- In the tests, `CHECK_EQ` is a macro that calls a checker function, which may change the `t` registers, so each check reloads the address with `la` first.
:::

:::quiz single
On RISC-V, what does `lui a0, 0x80000` put in `a0` (RV64)?
- [ ] `0x0000000080000000`
- [x] `0xFFFFFFFF80000000`
- [ ] `0x0000000000080000`
- [ ] It's an error: the immediate is too big
> `lui` places the 20-bit immediate in bits 12–31 and, on RV64, sign-extends the 32-bit result. Bit 31 is set, so bits 32–63 become ones. To get `0x80000000` as a positive 64-bit number, `li` uses a different sequence (for example `li a0, 1; slli a0, a0, 31`).
:::

## 5.7 Byte-level stores and byte order

Writing individual bytes (`mov byte ptr [rdi + k], al`) is how you build big-endian data, protocol headers and file formats. Combined with shifts, or with `bswap`, it lets you produce any byte order:

:::exercise Store a big-endian 32-bit value
Write `void put_be32(unsigned char *buf, unsigned v)` in x86-64: store the 32-bit value `v` into `buf[0..3]` in **big-endian** order (most significant byte first), as network protocols require.
```asm starter
    .intel_syntax noprefix
    .text
    .globl put_be32
put_be32:
    mov dword ptr [rdi], esi
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl put_be32
put_be32:
    bswap esi                    # reverse the 4 bytes of the 32-bit value
    mov dword ptr [rdi], esi     # a little-endian store of the swapped value = big-endian
    ret
```
```c tests
void put_be32(unsigned char *buf, unsigned v);
int main(void) {
    unsigned char b[6] = {0xAA, 0xAA, 0xAA, 0xAA, 0xAA, 0xAA};
    put_be32(b + 1, 0x12345678);
    CHECK_HEX(b[0], 0xAA);
    CHECK_HEX(b[1], 0x12);
    CHECK_HEX(b[2], 0x34);
    CHECK_HEX(b[3], 0x56);
    CHECK_HEX(b[4], 0x78);
    CHECK_HEX(b[5], 0xAA);
    put_be32(b, 0xFF000001);
    CHECK_HEX(b[0], 0xFF);
    CHECK_HEX(b[3], 0x01);
    return CM_DONE();
}
```
- **L5** `bswap esi` reverses the byte order of the 32-bit register: `0x12345678` becomes `0x78563412`. (Like any 32-bit write, it clears the top half of `rsi`, which doesn't matter here.)
- **L6** The little-endian store writes the low byte of `0x78563412`, which is `0x12`, to `buf[0]`, then `0x34`, `0x56` and `0x78`: the original value in big-endian order. The starter stored `v` little-endian, so `buf[0]` got `0x78`.
- The test writes at `b + 1` (a misaligned address, fine on x86) and checks that the neighbouring bytes are untouched: a 4-byte store writes exactly 4 bytes. Without `bswap` you could also store byte by byte: `mov [rdi+3], sil; shr esi, 8; mov [rdi+2], sil; …`. `movbe dword ptr [rdi], esi` does the swap and the store in one instruction on processors that support it.
:::

## 5.8 Look it up instead of working it out

Some questions are answered fastest by a table. What is the upper-case version of this letter? Is this character a digit? What is the third power of this byte? With one byte of input there are only 256 possible answers, so you can prepare them all and turn the question into a single load:

```asm norun
    movzx eax, byte ptr [rdi]          # the character, 0 to 255
    lea rdx, [rip + table]
    mov al, byte ptr [rdx + rax]       # its translation
```

The `movzx` is essential. The index must be a clean 64-bit number, and a plain `mov al, …` would leave old bits above it.

x86 has a one-byte instruction for exactly this step: `xlatb` replaces `al` by the byte at `[rbx + al]`. You'll see it in older books and in very small programs. The two-instruction version is just as fast and works with any registers, so new code rarely uses it.

**When is a table a good idea?** When the calculation has many branches, when the input range is small, and when the table is used often enough to stay in the cache. A table for a simple addition is slower than the addition.

:::exercise Hide the vowels
Write `void translate(unsigned char *s, const unsigned char *table)` in x86-64. Replace every byte of the zero-terminated string `s` (in `rdi`) by its entry in the 256-byte `table` (in `rsi`). Stop at the terminator and leave it alone.
:::hint
Load with `movzx eax, byte ptr [rdi]`, test for zero, then use `rax` as an index: `[rsi + rax]`.
:::
```asm starter
    .intel_syntax noprefix
    .text
    .globl translate
translate:
    mov al, byte ptr [rdi]
    mov byte ptr [rdi], al
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl translate
translate:
    movzx eax, byte ptr [rdi]        # the character as a clean 64-bit index
    test eax, eax
    jz 1f                            # end of the string
    mov al, byte ptr [rsi + rax]     # look up its replacement
    mov byte ptr [rdi], al           # and store it
    inc rdi
    jmp translate
1:  ret
```
```c tests
void translate(unsigned char *s, const unsigned char *table);
int main(void) {
    unsigned char t[256];
    for (int i = 0; i < 256; i++) t[i] = (unsigned char)i;
    for (const char *v = "aeiou"; *v; v++) t[(unsigned char)*v] = '*';
    t[0] = 'X';
    t[200] = 'c';
    unsigned char a[] = "assembly is fun";
    translate(a, t);
    CHECK_STR((char *)a, "*ss*mbly *s f*n");
    unsigned char b[] = "";
    translate(b, t);
    CHECK_INT(b[0], 0);
    unsigned char c[] = {200, 'b', 0};
    translate(c, t);
    CHECK_INT(c[0], 'c');
    CHECK_INT(c[1], 'b');
    return CM_DONE();
}
```
- **L5** `movzx` clears the upper 56 bits of `rax`. The byte 200 must index entry 200, not −56.
- **L6–L7** Test before translating, so that the terminator is never replaced, even if `table[0]` isn't zero.
- **L8** `rsi + rax` is base plus index with a scale of 1, since table entries are single bytes.
- **L10–L11** Move to the next character and start again. The starter copied each byte onto itself and handled only one.
:::

## 5.9 From C pointers to `mov`, and back

Reading compiler output is mostly reading `mov`s. The rule behind them is short: **a `*` in C is a memory operand in assembly, and the pointed-to type decides the size.**

| C | x86-64, with `p` in `rdi` |
|---|---|
| `long x = *p;` | `mov rax, qword ptr [rdi]` |
| `*p = x;` | `mov qword ptr [rdi], rax` |
| `int x = *ip;` | `mov eax, dword ptr [rdi]` |
| `long x = *cp;` (signed char) | `movsx rax, byte ptr [rdi]` |
| `long x = p[3];` | `mov rax, qword ptr [rdi + 24]` |
| `p = p + 1;` | `add rdi, 8` |
| `long x = **pp;` | `mov rax, qword ptr [rdi]` then `mov rax, qword ptr [rax]` |

Now go the other way. What does this function do?

```asm norun
mystery:                               # rdi, rsi, rdx are pointers
    mov r8, qword ptr [rdi]
    mov rcx, qword ptr [rsi]
    mov rax, qword ptr [rdx]
    mov qword ptr [rsi], r8
    mov qword ptr [rdx], rcx
    mov qword ptr [rdi], rax
    ret
```

Name each register after what it receives: `r8` = `*a`, `rcx` = `*b`, `rax` = `*c`. Then read the stores: `*b = old a`, `*c = old b`, `*a = old c`. It rotates three values. Naming registers on paper is the whole trick, and it works on functions of any size.

:::quiz single
`mov rax, qword ptr [rdi]`, then `mov eax, dword ptr [rax + 4]`, then `ret`. Which C function is it?
- [ ] `int f(int *p) { return p[1]; }`
- [x] `int f(int **p) { return (*p)[1]; }`
- [ ] `long f(long *p) { return p[0] + 4; }`
- [ ] `int f(int **p) { return *p[1]; }`
> The first load fetches a pointer (8 bytes) and the second follows it, 4 bytes further, for an `int`. In `*p[1]` the index applies to the outer pointer, which would be `[rdi + 8]` followed by `[rax]`.
:::

## This module on one page

- `mov` copies. The source keeps its value.
- At most **one** operand can be memory.
- The size comes from the register, or from `byte ptr`, `word ptr`, `dword ptr`, `qword ptr`.
- Writing `eax` clears the top half of `rax`. Writing `ax` or `al` doesn't.
- Load small values with `movzx` or `movsx`, and you never meet partial-register trouble.
- ARM64 and RISC-V calculate only in registers. Loads and stores are separate instructions.

**Common mistakes**

| Mistake | Remedy |
|---|---|
| `mov al, [rdi]` and then using `rax` as an index | `movzx eax, byte ptr [rdi]` |
| `mov rax, label` when you wanted the address | `lea rax, [rip + label]` |
| Storing 8 bytes into a 4-byte `int` | use `eax`, not `rax` |
| Overwriting a value you still need | load everything first, then store |

## Challenge questions

1. **The cheapest zero.** Compare `mov rax, 0`, `mov eax, 0`, `xor eax, eax`, `xor rax, rax` and `sub eax, eax` for setting `rax` to zero: their size, their effect on the flags, and whether the processor treats them as dependency-breaking.

:::answer Answer
| Instruction | Bytes | Flags | Dependency-breaking |
|---|---|---|---|
| `mov rax, 0` | 7 | unchanged | yes (writes the full register; no input) |
| `mov eax, 0` | 5 | unchanged | yes |
| `xor eax, eax` | 2 | ZF=1, PF=1, CF=OF=SF=0 | yes: recognised zeroing idiom, often eliminated at rename |
| `xor rax, rax` | 3 | same | yes (REX prefix wasted: the 32-bit form already clears all 64 bits) |
| `sub eax, eax` | 2 | ZF=1, CF=0 | yes on modern Intel and AMD cores |

`xor eax, eax` is the standard choice: the shortest, and the core doesn't even execute it on many microarchitectures. Use a `mov` when the flags must survive (between a `cmp` and the `jcc` or `cmovcc` that reads it). `mov rax, 0` is never needed: `mov eax, 0` does the same in 5 bytes.
:::

2. **Moving 16 bytes.** Write the fastest straightforward x86-64 code to copy 16 bytes from `[rsi]` to `[rdi]` using general-purpose registers, then using one SSE register. Which one would you choose, and what if the 16 bytes might straddle a page boundary on the source side?

:::answer Answer
General-purpose registers: two 8-byte loads and two 8-byte stores:

```asm norun
    mov rax, qword ptr [rsi]
    mov rdx, qword ptr [rsi + 8]
    mov qword ptr [rdi], rax
    mov qword ptr [rdi + 8], rdx
```

SSE: one unaligned 16-byte load and store, which modern cores execute as fast as aligned ones when the data happens to be aligned:

```asm norun
    movdqu xmm0, xmmword ptr [rsi]
    movdqu xmmword ptr [rdi], xmm0
```

The SSE version is half the instructions and is what compilers emit for a 16-byte `memcpy` of known size. A page boundary is not a problem for correctness in either version, provided both pages are mapped (they are, if the 16 bytes really belong to the source object); it only costs a little extra time for the access that splits. The danger arises when code reads *beyond* the object (for example 16 bytes from a 5-byte string at the end of a page): the extra bytes may be on an unmapped page and fault. Fast string functions only over-read within the same page, by checking the address first (Module 12).
:::

3. **Why `xchg` is a trap.** A programmer uses `xchg rax, qword ptr [rdi]` in a loop to swap a register with an array element, and the loop runs 20 times slower than expected. Explain, and give a replacement.

:::answer Answer
`xchg` with a memory operand is always executed as if it had a `lock` prefix: it's an atomic read-modify-write. The core must take exclusive ownership of the cache line, and it drains the store buffer like a full memory barrier, so each one costs about 20 cycles or more, and it serialises the surrounding memory operations. Without the memory operand, `xchg reg, reg` is cheap (a few µops, sometimes eliminated by renaming).

Replacement: `mov rdx, qword ptr [rdi]; mov qword ptr [rdi], rax; mov rax, rdx`: a load, a store and a register move, all ordinary instructions that pipeline freely. Reserve `xchg` with memory for its real purpose: atomic exchange in lock implementations (Module 21).
:::

## Plan your project: RGBA ⇄ RGB pixel conversion

Images are stored in many layouts. Write two x86-64 functions and a test program:

- `void rgba_to_rgb(unsigned char *dst, const unsigned char *src, long n)`: convert `n` pixels of 4 bytes (R, G, B, A) into 3-byte pixels (R, G, B), dropping alpha.
- `void rgb_to_rgba(unsigned char *dst, const unsigned char *src, long n)`: the inverse, setting A = 255.
- `main` (in assembly, using `printf`): convert a small test image both ways, print the bytes in hex, and check that the round trip restores the original colours.

**Design decisions**

- *How to move 3 bytes.* There is no 3-byte load or store. Options: three byte moves; a 2-byte move plus a 1-byte move; or a 4-byte load and a 4-byte store that writes one byte too many (only safe when the destination has room, i.e. not for the last pixel). Choose a correct baseline first.
- *Loading a pixel at once.* A 4-byte RGBA pixel is one `mov eax, dword ptr [rsi]`: little-endian, so R is in `al`, G in `ah`, B in bits 16–23 and A in bits 24–31. Shifting `eax` right by 16 brings B into `al`.
- *Pointer stepping*: `src` advances by 4 and `dst` by 3 per pixel (or the reverse). Use `lea rsi, [rsi + 4]` or `add rsi, 4`.
- *Setting alpha*: `or eax, 0xFF000000` on the assembled 32-bit pixel, then one 4-byte store.
- *Testing*: compare the round-tripped image to the original with a loop, and print the result.

**Milestones**: (1) `rgba_to_rgb` for one pixel; (2) the loop; (3) `rgb_to_rgba`; (4) the printing `main`; (5) the round-trip check.

**Extensions**: convert BGR to RGB (swap the red and blue bytes) in place; process 4 pixels per iteration with 16-byte SSE loads and `pshufb` (Module 15); measure the speed on a large image.

:::answer Full solution with line-by-line explanation
```asm
    .intel_syntax noprefix
    .section .rodata
fmt_px:  .asciz "%02x"
fmt_ok:  .asciz "\nround trip: %s\n"
s_ok:    .asciz "OK"
s_bad:   .asciz "MISMATCH"
    .data
src:     .byte 0xFF,0x00,0x00,0x80, 0x00,0xFF,0x00,0x40, 0x00,0x00,0xFF,0x20, 0x12,0x34,0x56,0x78
    NPIX = (. - src) / 4
    .bss
rgb:     .zero NPIX * 3
back:    .zero NPIX * 4

    .text
# void rgba_to_rgb(unsigned char *dst, const unsigned char *src, long n)
    .globl rgba_to_rgb
rgba_to_rgb:
    test rdx, rdx
    jle 2f
1:  mov eax, dword ptr [rsi]        # eax = A B G R (R in the low byte)
    mov word ptr [rdi], ax          # store R, G
    shr eax, 16                     # al = B
    mov byte ptr [rdi + 2], al      # store B
    add rsi, 4                      # next source pixel
    add rdi, 3                      # next destination pixel
    dec rdx
    jnz 1b
2:  ret

# void rgb_to_rgba(unsigned char *dst, const unsigned char *src, long n), alpha = 255
    .globl rgb_to_rgba
rgb_to_rgba:
    test rdx, rdx
    jle 2f
1:  movzx eax, word ptr [rsi]       # R, G
    movzx ecx, byte ptr [rsi + 2]   # B
    shl ecx, 16
    or eax, ecx                     # 0x00BBGGRR
    or eax, 0xFF000000              # alpha = 255
    mov dword ptr [rdi], eax
    add rsi, 3
    add rdi, 4
    dec rdx
    jnz 1b
2:  ret

    .globl main
main:
    push rbx
    lea rdi, [rip + rgb]
    lea rsi, [rip + src]
    mov edx, NPIX
    call rgba_to_rgb
    lea rdi, [rip + back]
    lea rsi, [rip + rgb]
    mov edx, NPIX
    call rgb_to_rgba
    xor ebx, ebx                    # print the RGB bytes
3:  lea rdi, [rip + fmt_px]
    lea rax, [rip + rgb]
    movzx esi, byte ptr [rax + rbx]
    xor eax, eax
    call printf@PLT
    inc ebx
    cmp ebx, NPIX * 3
    jb 3b
    xor ebx, ebx                    # compare R, G, B of each pixel
    lea rsi, [rip + s_ok]
4:  lea rax, [rip + src]
    mov ecx, dword ptr [rax + rbx*4]
    lea rax, [rip + back]
    mov edx, dword ptr [rax + rbx*4]
    xor ecx, edx                    # differing bits
    and ecx, 0x00FFFFFF             # ignore alpha
    jz 5f
    lea rsi, [rip + s_bad]
5:  inc ebx
    cmp ebx, NPIX
    jb 4b
    lea rdi, [rip + fmt_ok]
    xor eax, eax
    call printf@PLT
    xor eax, eax
    pop rbx
    ret
```

- **L8–L9** Four test pixels: opaque-ish red, green, blue and an arbitrary colour. `NPIX` is computed by the assembler (16 bytes / 4).
- **L11–L12** Output buffers in `.bss`, sized with assembly-time arithmetic.
- **L18–L19** If `n ≤ 0`, return at once (`jle` is the signed test after `test rdx, rdx`, which compares `rdx` with 0).
- **L20** One 4-byte load fetches a whole pixel. Little-endian: byte 0 (R) is in bits 0–7, G in 8–15, B in 16–23, A in 24–31.
- **L21** A 2-byte store writes R and G from `ax` in one go.
- **L22–L23** Shift B down into `al` and store it as the third byte. Alpha is simply never stored.
- **L24–L27** Advance the pointers by the pixel sizes and count down; `dec` sets ZF when `n` reaches 0.
- **L35–L36** In the other direction, `movzx` loads R and G into the low 16 bits of `eax` and clears everything else. Loading 4 bytes from the 3-byte pixel would read one byte past the end of the source on the last pixel, a potential fault, so the third byte gets its own load.
- **L37–L38** Move B to bits 16–23 and merge it: `eax = 0x00BBGGRR`.
- **L39** `or eax, 0xFF000000` sets alpha to 255. The immediate is a 32-bit value, which is fine for a 32-bit operation.
- **L40** One 4-byte store writes the whole RGBA pixel.
- **L48–L57** `main` saves `rbx` (which also aligns the stack for `printf`) and calls both conversions. `mov edx, NPIX` passes a small constant: the 32-bit write zero-extends into `rdx`.
- **L58–L66** Print the 12 RGB bytes in hex. `rbx` is the index because it survives `printf`; the address of `rgb` is recomputed each time because `rax` doesn't survive. `jb` (unsigned below) is fine for a non-negative counter.
- **L67–L79** Compare each original pixel with the round-tripped one: XOR the two 32-bit pixels (identical bytes give 0), mask out the alpha byte, and if anything is left, switch the message to "MISMATCH". `rsi` holds the message pointer, ready to be the second argument of `printf`.
- **L80–L85** Print the verdict, return 0, restore `rbx`.

Output:

```text
ff000000ff000000ff123456
round trip: OK
```

The 12 bytes are the four pixels without their alpha bytes. The original alpha values (0x80, 0x40, 0x20, 0x78) are replaced by 0xFF after the round trip, which is why the comparison masks them out. Every instruction in the two converters is a move, a shift, an `or` or pointer arithmetic: data movement is the whole job, which is typical of real image and protocol code. The SIMD extension in Module 15 does the same work 16 bytes at a time with a single shuffle instruction.
:::

## Five books, one chapter

:::merge
all: Most instructions move data. Get the size, the direction and the extension right, and most beginners' bugs never happen.
csapp | is precise about operand forms and about what a write to part of a register does to the rest.
hyde | adds memory order, the stack as a storage place, and a whole chapter on replacing calculations with tables (section 5.8 here).
kusswurm | shows the same moves in the syntax this course uses, with short C++ test programs.
armsmith | explains how ARM64 builds large constants and loads with pre- and post-indexing.
cod | does it with RISC-V's single, simple load form.
differ: CS:APP writes AT&T syntax: `movq %rax, (%rdi)` has the source first. Hyde, Kusswurm and this course put the destination first. When you switch books, check the first example before you believe anything.
:::

**Further reading on this topic**

:::books
duntemann | Chapters 4 and 7 | Registers and `mov` for complete beginners
rvreader | Chapter 2 | Loads, stores and constants on RISC-V
:::
