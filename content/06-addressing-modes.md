---
title: "Memory and Addressing Modes"
part: Part II · x86-64 Core
focus: ★★★ Core
time: 11 h
summary: How instructions name memory. The x86-64 effective address base + index×scale + displacement and its special cases (RIP-relative, rsp as base, no rsp index); arrays, two-dimensional arrays, structures with padding, arrays of structures, pointers and end pointers; lea as an arithmetic instruction (multiply by 3, 5, 9, three-operand add); stack-relative and thread-local addressing; ARM64 addressing (offset, register offset with shift and extend, pre- and post-index, literal and PC-relative) and RISC-V's single register-plus-offset mode with Zba helpers; the cost of addressing modes. Project - matrix transpose and matrix-vector product with every element reached through addressing modes.
tag: How an instruction says "where": arrays, structures and pointers in one line of code.
first: 1,2,3,4,8,9
---

An instruction that touches memory must say *where*. The ways it can describe an address are its **addressing modes**. x86-64 has one very general mode that covers arrays, structures and pointers in a single instruction; ARM64 has a handful of more specialised ones; RISC-V has exactly one. Knowing them well is the difference between three instructions and one, and is the key to reading compiler output.

:::start
plain: A memory address is a house number. Addressing modes are ways of giving directions: "number 40", "three doors after the baker", "row 5, seat 12". x86-64 can express all of these inside a single instruction.
can: turn `a[i]`, `m[i][j]` and `p->field` into an address
can: use `lea` as a small calculator
can: walk through a linked list in assembly
words: addressing mode, effective address, base register, index register, displacement, alignment, stack pointer, SoA
:::

## 6.1 The x86-64 effective address

Every x86-64 memory operand has the form:

```text
[ base + index * scale + displacement ]
```

- **base**: any of the 16 general-purpose registers (optional);
- **index**: any general-purpose register except `rsp` (optional);
- **scale**: 1, 2, 4 or 8, multiplying the index (only with an index);
- **displacement**: a signed constant, 8 or 32 bits (optional), which can be a symbol.

The processor's address-generation unit computes the **effective address** as part of the instruction, at no extra cost in most cases. All the common forms are special cases:

| Form | Example | Typical use |
|---|---|---|
| `[base]` | `[rdi]` | dereference a pointer |
| `[base + disp]` | `[rdi + 8]` | a field of a structure |
| `[base + index*scale]` | `[rdi + rcx*8]` | element `i` of an array of 8-byte values |
| `[base + index*scale + disp]` | `[rdi + rcx*4 + 12]` | a field of element `i`, or `a[i+3]` |
| `[index*scale + disp]` | `[rcx*8 + table]` | a global array, absolute address (not position-independent) |
| `[rip + disp]` | `[rip + counter]` | a global variable, position-independent |

Two special cases: **RIP-relative** addressing (`[rip + symbol]`) can't have an index, and its displacement is a 32-bit offset from the end of the current instruction, so the data must be within ±2 GiB of the code; and **`rsp` can be a base but never an index** (the encoding that would mean "index = rsp" means "no index").

:::quiz multi
Which of these are valid x86-64 memory operands?
- [x] `[rax + rbx*4 + 100]`
- [ ] `[rax + rbx*3]`
- [x] `[rsp + rax*8]`
- [ ] `[rax + rsp*2]`
- [ ] `[rip + rax*8 + table]`
- [x] `[r12 - 8]`
> The scale must be 1, 2, 4 or 8, `rsp` can't be an index, and RIP-relative addressing has no index. A negative displacement is fine: it's just a signed constant. (To compute `rax + rbx*3`, use `lea rcx, [rbx + rbx*2]` first.)
:::

The tracer computes and shows each address. Here `lea` computes addresses without accessing memory, so you can see the arithmetic:

:::trace Effective addresses, computed with lea
@ rdi=0x1000 rcx=3
    .intel_syntax noprefix
    .globl main
main:
    lea rax, [rdi + 8]            # 0x1008: a field at offset 8
    lea rax, [rdi + rcx*8]        # 0x1018: element 3 of a long array
    lea rax, [rdi + rcx*4 + 12]   # 0x1018: element 3 of an int array, plus 12
    lea rax, [rcx + rcx*2]        # 9: rcx * 3, computed by the address unit
    lea rax, [rcx*8 + 5]          # 29: rcx * 8 + 5 (no base)
    ret
:::

## 6.2 Arrays, structures and arrays of structures

**One-dimensional arrays.** Element `i` of an array of `T` starts at `base + i * sizeof(T)`. For sizes 1, 2, 4 and 8 the scale does the multiplication: `movzx eax, byte ptr [rdi + rcx]` (`char`), `movsx eax, word ptr [rdi + rcx*2]` (`short`), `mov eax, dword ptr [rdi + rcx*4]` (`int`), `mov rax, qword ptr [rdi + rcx*8]` (`long` or a pointer).

**Two-dimensional arrays.** C stores `long a[R][C]` row by row (**row-major**): element `[i][j]` is at `base + (i*C + j) * 8`. The multiplication by `C` needs an instruction (`imul`, or `lea`/shifts when `C` is a constant); the rest fits in the addressing mode.

**Structures.** Each field sits at a fixed **offset** from the start of the structure, chosen by the compiler following the ABI's alignment rules: each field is aligned to its own size, and the structure's size is rounded up to a multiple of its largest alignment, so that arrays of it keep every element aligned. For example:

```c norun
struct rec {
    char  tag;      /* offset 0 */
    int   count;    /* offset 4: aligned to 4, so 3 bytes of padding first */
    long  total;    /* offset 8 */
    short code;     /* offset 16 */
};                  /* size 24: rounded up to a multiple of 8 */
```

:::layout struct rec
char tag;
int count;
long total;
short code;
:::

In assembly, a field access is `[base + offset]`. Defining the offsets as symbols keeps the code readable and in sync with the C definition:

```asm norun
    .equ REC_TAG, 0
    .equ REC_COUNT, 4
    .equ REC_TOTAL, 8
    .equ REC_CODE, 16
    .equ REC_SIZE, 24
    mov rax, qword ptr [rdi + REC_TOTAL]
```

**Arrays of structures.** Field `f` of element `i` is at `base + i*sizeof(struct) + offset(f)`. When the size is 1, 2, 4 or 8, one addressing mode does it all; for other sizes (like 24), either multiply the index first (`lea rcx, [rcx + rcx*2]` makes `3i`, then scale 8 gives `24i`), or, best in a loop, keep a **pointer to the current element** and add the size each iteration.

:::quiz single
`int a[10][20]` starts at `rdi`. Which address does `a[i][j]` have, with `i` in `rsi` and `j` in `rdx`?
- [ ] `rdi + rsi*20 + rdx`
- [x] `rdi + (rsi*20 + rdx)*4`
- [ ] `rdi + (rdx*20 + rsi)*4`
- [ ] `rdi + rsi*80 + rdx*80`
> Row-major: row `i` starts `i*20` elements in, and `j` more elements along the row; every element is 4 bytes. In assembly: `imul rax, rsi, 20` then `add rax, rdx` then `mov eax, dword ptr [rdi + rax*4]` (Module 7 introduces `imul` with three operands).
:::

:::quiz multi
For `struct rec` above, which statements are correct?
- [x] `count` is at offset 4, after 3 bytes of padding
- [x] `sizeof(struct rec)` is 24
- [ ] `code` is at offset 12
- [x] Element `i` of a `struct rec` array starts at `base + 24*i`
- [ ] Reordering the fields can't change the structure's size
> After `total` (offset 8, size 8), `code` goes at 16, and the size rounds up from 18 to 24 because the structure contains a `long`. Ordering fields from largest to smallest (`long`, `int`, `short`, `char`) gives offsets 0, 8, 12, 14 and a size of 16: reordering does matter.
:::

:::exercise Read a structure
Using `struct rec` above, write `long rec_score(const struct rec *r)` in x86-64: return `r->total + r->count * r->code + r->tag`, where `tag` is a *signed* `char`, `count` an `int` and `code` a `short`. Load each field with the right size and sign extension.
```asm starter
    .intel_syntax noprefix
    .equ REC_TAG, 0
    .equ REC_COUNT, 1
    .equ REC_TOTAL, 8
    .equ REC_CODE, 12
    .text
    .globl rec_score
rec_score:
    mov rax, qword ptr [rdi + REC_TOTAL]
    movsxd rcx, dword ptr [rdi + REC_COUNT]
    movsx rdx, word ptr [rdi + REC_CODE]
    imul rcx, rdx
    add rax, rcx
    ret
```
```asm solution
    .intel_syntax noprefix
    .equ REC_TAG, 0
    .equ REC_COUNT, 4
    .equ REC_TOTAL, 8
    .equ REC_CODE, 16
    .text
    .globl rec_score
rec_score:
    mov rax, qword ptr [rdi + REC_TOTAL]      # total (8 bytes)
    movsxd rcx, dword ptr [rdi + REC_COUNT]   # count: int, sign-extended to 64 bits
    movsx rdx, word ptr [rdi + REC_CODE]      # code: short, sign-extended
    imul rcx, rdx                             # count * code
    add rax, rcx
    movsx rcx, byte ptr [rdi + REC_TAG]       # tag: signed char
    add rax, rcx
    ret
```
```c tests
#include <stddef.h>
struct rec { char tag; int count; long total; short code; };
long rec_score(const struct rec *r);
int main(void) {
    struct rec a = { 1, 3, 100, 5 };
    CHECK_INT(rec_score(&a), 116);
    struct rec b = { -2, -4, 1000000000000L, 250 };
    CHECK_INT(rec_score(&b), 999999998998L);
    struct rec c = { 0, 70000, 0, -30000 };
    CHECK_INT(rec_score(&c), -2100000000L);
    CHECK_INT(offsetof(struct rec, code), 16);
    return CM_DONE();
}
```
- **L2–L5** The field offsets as assembly constants, matching the C layout: `count` is at 4 (after 3 bytes of padding), `code` at 16. The starter guessed packed offsets (1 and 12), which read the padding and the middle of `total`.
- **L9** `total` is a `long`: a plain 8-byte load at `[rdi + 8]`.
- **L10** `count` is an `int`: `movsxd` loads 4 bytes and sign-extends them, so −4 stays −4 in 64 bits.
- **L11** `code` is a `short`: `movsx` with `word ptr` loads 2 bytes and sign-extends.
- **L12–L13** The product in 64 bits (70 000 × −30 000 = −2.1 × 10⁹ would overflow a 32-bit `int` multiplication but not this one), then added to the total.
- **L14–L15** `tag` is a signed `char`: `movsx rcx, byte ptr [...]`. The starter forgot it entirely.
:::

:::exercise Index a 2-D array
Write `long get2d(const long *a, long cols, long i, long j)` in x86-64: `a` points to a row-major matrix of `long` with `cols` columns; return `a[i*cols + j]`. Arguments: `a` in `rdi`, `cols` in `rsi`, `i` in `rdx`, `j` in `rcx`.
```asm starter
    .intel_syntax noprefix
    .text
    .globl get2d
get2d:
    mov rax, rdx
    add rax, rcx
    mov rax, qword ptr [rdi + rax*8]
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl get2d
get2d:
    mov rax, rdx                       # i
    imul rax, rsi                      # i * cols: the start of row i, in elements
    add rax, rcx                       # + j
    mov rax, qword ptr [rdi + rax*8]   # scale by 8 bytes per element and load
    ret
```
```c tests
long get2d(const long *a, long cols, long i, long j);
int main(void) {
    long m[3][4];
    for (int i = 0; i < 3; i++)
        for (int j = 0; j < 4; j++) m[i][j] = 10 * i + j;
    CHECK_INT(get2d(&m[0][0], 4, 0, 0), 0);
    CHECK_INT(get2d(&m[0][0], 4, 1, 2), 12);
    CHECK_INT(get2d(&m[0][0], 4, 2, 3), 23);
    CHECK_INT(get2d(&m[0][0], 2, 3, 1), 13);       /* the same memory seen as 6 rows of 2 */
    return CM_DONE();
}
```
- **L5–L6** `imul rax, rsi` (two-operand signed multiply, Module 7) gives `i * cols`, the number of elements before row `i`. The starter skipped it, so it computed `a[i + j]`.
- **L7** Add the column.
- **L8** The scale multiplies the element index by 8 bytes as part of the load. One instruction does the final address arithmetic *and* the memory access.
- The last test views the same 12 numbers as 6 rows of 2 columns: `[3][1]` is element 7, which is `m[1][3]` = 13. A matrix in memory is just a 1-D array; the shape lives in the code.
:::

## 6.3 `lea`: the address unit as a calculator

`lea dst, [expression]` ("load effective address") computes the address expression and stores the result in `dst`, **without accessing memory and without changing the flags**. Compilers use it constantly for plain arithmetic:

| Instruction | Computes |
|---|---|
| `lea rax, [rdi + rsi]` | `rax = rdi + rsi` (a three-operand add: neither source is overwritten) |
| `lea rax, [rdi + rdi*2]` | `rax = 3 * rdi` |
| `lea rax, [rdi + rdi*4]` | `rax = 5 * rdi` |
| `lea rax, [rdi + rdi*8]` | `rax = 9 * rdi` |
| `lea rax, [rdi*8 + 16]` | `rax = 8 * rdi + 16` |
| `lea rax, [rdi + rsi*4 - 7]` | `rax = rdi + 4*rsi − 7` |
| `lea eax, [rdi + 1]` | `eax = edi + 1`, zero-extended (32-bit arithmetic) |

Two `lea`s give many more multipliers: `x * 45 = (x * 5) * 9`, `x * 11 = x + (x*5)*2`. On modern cores a simple `lea` (two components) takes one cycle; a three-component `lea` (base + index + displacement) may take 3 cycles on some Intel cores, which compilers take into account.

:::quiz single
Which instruction computes `rax = 9 * rbx + 4` in one step, without changing the flags?
- [ ] `imul rax, rbx, 9` followed by nothing
- [x] `lea rax, [rbx + rbx*8 + 4]`
- [ ] `lea rax, [rbx*9 + 4]`
- [ ] `mov rax, [rbx + rbx*8 + 4]`
> The scale can be 8, and `rbx + rbx*8` is 9×rbx. `rbx*9` isn't encodable, `imul` changes the flags and can't add the 4, and `mov` with brackets would load from that address.
:::

:::exercise Multiply by constants with lea
Write two x86-64 functions without `imul`, `mul` or shifts, using only `lea` (and `mov`/`add` if you like):

- `long mul45(long x)` returning `45 * x`;
- `long affine(long x, long y)` returning `9*x + 4*y + 13`.
```asm starter
    .intel_syntax noprefix
    .text
    .globl mul45, affine
mul45:
    lea rax, [rdi + rdi*4]
    ret
affine:
    lea rax, [rdi + rsi*4 + 13]
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl mul45, affine
mul45:
    lea rax, [rdi + rdi*4]       # 5x
    lea rax, [rax + rax*8]       # 9 * 5x = 45x
    ret
affine:
    lea rax, [rdi + rdi*8]       # 9x
    lea rax, [rax + rsi*4 + 13]  # 9x + 4y + 13
    ret
```
```c tests
long mul45(long x);
long affine(long x, long y);
int main(void) {
    CHECK_INT(mul45(1), 45);
    CHECK_INT(mul45(-3), -135);
    CHECK_INT(mul45(100000000000L), 4500000000000L);
    CHECK_INT(affine(1, 1), 26);
    CHECK_INT(affine(-2, 5), 15);
    CHECK_INT(affine(0, 0), 13);
    return CM_DONE();
}
```
- **L5** `rdi + rdi*4` = 5x.
- **L6** `rax + rax*8` = 9 × (5x) = 45x. The starter stopped at 5x. This is exactly what gcc emits for `x * 45`: two `lea`s are faster than an `imul` on many cores (two 1-cycle operations instead of one 3-cycle one, and no flags written).
- **L9** 9x in one `lea`.
- **L10** A three-component `lea`: base `rax` = 9x, index `rsi` scaled by 4, displacement 13. The starter used `rdi` (x) as the base instead of 9x.
- `lea` arithmetic wraps around silently like `add` (no flags are set at all), so it's only correct when overflow is impossible or irrelevant.
:::

## 6.4 Pointers, end pointers and stepping

Instead of an index, a loop can carry a pointer that advances by the element size. The idiomatic "end pointer" form compares the pointer with one past the last element:

```asm norun
    # long sum(const long *a, long n)
    xor eax, eax
    lea rcx, [rdi + rsi*8]        # end = a + n (one past the last element)
    cmp rdi, rcx
    jae 2f                        # empty range
1:  add rax, qword ptr [rdi]      # sum += *p
    add rdi, 8                    # p++
    cmp rdi, rcx
    jb 1b                         # unsigned compare: pointers are unsigned
2:  ret
```

Pointers are unsigned numbers, so compare them with the unsigned conditions (`jb`, `jae`). The pointer form is especially useful when the element size isn't 1, 2, 4 or 8, and on RISC-V, where there is no scaled index.

:::quiz single
In the end-pointer loop above, why is the comparison `jb` (unsigned) rather than `jl` (signed)?
- [ ] `jl` doesn't exist for 64-bit registers
- [x] Addresses are unsigned: with a signed comparison, a range crossing the 2⁶³ boundary would compare wrongly
- [ ] `jb` is faster than `jl`
- [ ] Pointers are always negative on Linux
> For user-space addresses on Linux, both would work in practice, since they are below 2⁴⁷. But pointers are unsigned quantities, and kernel addresses on x86-64 do have the top bit set; using the unsigned conditions is the correct habit, and it's what compilers emit.
:::

:::exercise Sum one field of an array of structures
`struct item { long key; long value; }` is 16 bytes. Write `long sum_values(const struct item *items, long n)` in x86-64 returning the sum of the `value` fields. Since 16 isn't a valid scale, step a pointer by 16 bytes per element (or scale the index yourself).
```asm starter
    .intel_syntax noprefix
    .text
    .globl sum_values
sum_values:
    xor eax, eax
    test rsi, rsi
    jle 2f
1:  add rax, qword ptr [rdi]
    add rdi, 8
    dec rsi
    jnz 1b
2:  ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl sum_values
sum_values:
    xor eax, eax                  # sum = 0
    test rsi, rsi
    jle 2f                        # n <= 0: nothing to add
1:  add rax, qword ptr [rdi + 8]  # the value field is at offset 8
    add rdi, 16                   # next element: sizeof(struct item) = 16
    dec rsi
    jnz 1b
2:  ret
```
```c tests
struct item { long key; long value; };
long sum_values(const struct item *items, long n);
int main(void) {
    struct item it[4] = { {1, 10}, {2, 20}, {3, -5}, {4, 1000} };
    CHECK_INT(sum_values(it, 4), 1025);
    CHECK_INT(sum_values(it, 2), 30);
    CHECK_INT(sum_values(it, 0), 0);
    CHECK_INT(sum_values(it + 3, 1), 1000);
    return CM_DONE();
}
```
- **L5–L7** Zero the sum; return at once if `n ≤ 0`.
- **L8** The pointer `rdi` points at the current element; `value` is 8 bytes into it. The starter read offset 0, the `key`.
- **L9** Advance by the structure's size. The starter stepped by 8, so it alternated between keys and values of the wrong elements.
- **L10–L11** Count down `n`; `dec` sets ZF when it reaches 0. Counting down to zero saves the `cmp`.
:::

## 6.5 Stack-relative and thread-local addressing

Local variables and saved registers live on the stack, at fixed offsets from `rsp` (or from the frame pointer `rbp`): `mov qword ptr [rsp + 8], rax`, `mov rax, qword ptr [rbp - 16]`. Module 10 covers stack frames in detail.

Thread-local variables (C's `_Thread_local`, `errno`) are reached through the **`fs` segment register**, which the operating system points at the current thread's control block: `mov rax, qword ptr fs:[0x28]` is how gcc reads the stack-protector canary (Module 24). Segments are otherwise unused in 64-bit mode: `fs` and `gs` are the only ones with a non-zero base.

:::quiz single
What does `mov rax, qword ptr fs:[0x28]` read?
- [ ] Address 0x28 of the program's memory
- [x] The 8 bytes at offset 0x28 from the base of the current thread's block, which the OS set up in `fs`
- [ ] The 0x28th register
- [ ] A value from the file system
> In 64-bit mode, `fs` and `gs` are the only segments with a base address. Linux points `fs` at each thread's thread-control block; offset 0x28 holds the stack-protector canary (Module 24).
:::

## 6.6 Addressing on ARM64

ARM64 loads and stores have several distinct modes; arithmetic instructions never access memory.

| Mode | Example | Address | Base updated? |
|---|---|---|---|
| base | `ldr x0, [x1]` | `x1` | no |
| base + immediate | `ldr x0, [x1, 16]` | `x1 + 16` (scaled unsigned 12-bit, or signed 9-bit with `ldur`) | no |
| base + register | `ldr x0, [x1, x2]` | `x1 + x2` | no |
| base + shifted register | `ldr x0, [x1, x2, lsl 3]` | `x1 + (x2 << 3)` (shift = log₂ of the access size, or 0) | no |
| base + extended register | `ldr w0, [x1, w2, sxtw 2]` | `x1 + sign_extend(w2) * 4` | no |
| pre-index | `ldr x0, [x1, 8]!` | `x1 + 8` | `x1 += 8` before |
| post-index | `ldr x0, [x1], 8` | `x1` | `x1 += 8` after |
| PC-relative literal | `ldr x0, label` | `label` (±1 MiB) | — |
| PC-relative address | `adr x0, label`; `adrp x0, label` | ±1 MiB; 4 KiB page ±4 GiB | — |

Post-indexing is perfect for walking arrays: `ldr x2, [x0], 8` loads the current element and advances the pointer in one instruction. Pre-indexing with `sp` is how ARM64 pushes: `stp x29, x30, [sp, -16]!`.

:::quiz multi
`x1` holds `0x1000`. Which statements are correct?
- [x] After `ldr x0, [x1, 8]!`, `x0` holds the value at `0x1008` and `x1` = `0x1008`
- [x] After `ldr x0, [x1], 8`, `x0` holds the value at `0x1000` and `x1` = `0x1008`
- [ ] After `ldr x0, [x1, 8]`, `x1` = `0x1008`
- [x] `stp x29, x30, [sp, -16]!` stores both registers and moves `sp` down by 16
> Pre-index (`!`) updates the base before the access, post-index after it, and the plain offset form doesn't update the base at all. The `stp` with pre-index is ARM64's "push a pair".
:::

:::exercise ARM64: sum with post-indexing
Write `long sum_post(const long *a, long n)` in ARM64 using a post-indexed load (`ldr x2, [x0], 8`) so that each iteration loads `*a` and advances `a` in one instruction.
```arm64 starter
    .text
    .globl sum_post
sum_post:
    mov x3, 0
    cbz x1, 2f
1:  ldr x2, [x0, 8]!
    add x3, x3, x2
    subs x1, x1, 1
    b.ne 1b
2:  mov x0, x3
    ret
```
```arm64 solution
    .text
    .globl sum_post
sum_post:
    mov x3, 0                 // sum = 0
    cmp x1, 0
    b.le 2f                   // n <= 0: nothing to add
1:  ldr x2, [x0], 8           // x2 = *a, then a += 8
    add x3, x3, x2
    subs x1, x1, 1            // n--, setting the flags
    b.ne 1b                   // loop while n != 0
2:  mov x0, x3
    ret
```
```c tests
long sum_post(const long *a, long n);
int main(void) {
    long a[5] = {5, -1, 7, 100, 1};
    CHECK_INT(sum_post(a, 5), 112);
    CHECK_INT(sum_post(a, 1), 5);
    CHECK_INT(sum_post(a, 0), 0);
    CHECK_INT(sum_post(a, -2), 0);
    return CM_DONE();
}
```
- **L5–L6** `cmp x1, 0` + `b.le` skips the loop for `n ≤ 0`. The starter's `cbz` (compare and branch if zero) only caught `n = 0`, so a negative `n` made it loop for 2⁶⁴ − 2 iterations, reading far out of bounds.
- **L7** Post-index: the address used is `x0`, and *afterwards* `x0` becomes `x0 + 8`. The starter used pre-index (`[x0, 8]!`), which adds 8 *first*: it skipped `a[0]` and read one element past the end.
- **L9–L10** `subs` is a subtraction that sets the flags (plain `sub` doesn't on ARM64); `b.ne` loops until the counter reaches 0.
:::

## 6.7 Addressing on RISC-V

RISC-V has exactly one data addressing mode: **register + 12-bit signed offset** (`ld a0, 16(a1)`). Everything else is computed with ordinary instructions:

- index × size: `slli t0, a1, 3` then `add t0, a0, t0` then `ld a2, 0(t0)`;
- with the **Zba** extension: `sh3add t0, a1, a0` computes `(a1 << 3) + a0` in one instruction (also `sh1add`, `sh2add`, and `add.uw` for 32-bit unsigned indices);
- globals: `la` (or `lla`) for the address, or `%pcrel_hi`/`%pcrel_lo` pairs to fold the low part into the load's offset.

The simplicity is deliberate: one addressing mode means one simple address adder in the hardware, and compilers turn array loops into pointer increments anyway.

:::exercise RISC-V: index a 2-D array
Write `get2d(a, cols, i, j)` in RISC-V returning `a[i*cols + j]` for a row-major matrix of 64-bit values. Arguments arrive in `a0`–`a3`. Use `mul`, then `add`, a shift by 3 and an `add` to form the address.
```riscv starter
    .globl get2d
    .text
get2d:
    mul t0, a2, a1
    add t0, t0, a3
    add t0, a0, t0
    ld a0, 0(t0)
    ret
```
```riscv solution
    .globl get2d
    .text
get2d:
    mul t0, a2, a1         # i * cols
    add t0, t0, a3         # + j: the element index
    slli t0, t0, 3         # * 8 bytes per element
    add t0, a0, t0         # + base address
    ld a0, 0(t0)
    ret
```
```riscv tests
    .globl tests
    .text
tests:
    addi sp, sp, -16
    sd ra, 8(sp)
    la a0, mat
    li a1, 3
    li a2, 1
    li a3, 2
    call get2d
    CHECK_EQ a0, 12, "m[1][2] == 12 (3 columns)"
    la a0, mat
    li a1, 3
    li a2, 2
    li a3, 0
    call get2d
    CHECK_EQ a0, 20, "m[2][0] == 20"
    la a0, mat
    li a1, 3
    li a2, 0
    li a3, 0
    call get2d
    CHECK_EQ a0, 0, "m[0][0] == 0"
    ld ra, 8(sp)
    addi sp, sp, 16
    ret
    .data
    .balign 8
mat: .dword 0, 1, 2, 10, 11, 12, 20, 21, 22
```
- **L4–L5** The element index `i*cols + j`, in elements.
- **L6** Scale to bytes. This is the step the starter forgot: without it, the address of element 5 was `a + 5` bytes, in the middle of element 0.
- **L7–L8** Add the base and load. With Zba, L6–L7 would be one `sh3add t0, t0, a0`.
:::

:::quiz single
With the Zba extension, which single RISC-V instruction computes the address of `a[i]` for a `long` array, with `a` in `a0` and `i` in `a1`?
- [ ] `add t0, a0, a1`
- [x] `sh3add t0, a1, a0`
- [ ] `slli t0, a1, 3`
- [ ] `ld t0, a1(a0)`
> `sh3add rd, rs1, rs2` computes `(rs1 << 3) + rs2`. Without Zba it takes `slli` + `add`. `ld t0, a1(a0)` isn't valid: the offset must be a constant.
:::

## 6.8 The cost of addressing

- An addressing mode is usually free: the address unit computes it as part of the load or store. On some Intel cores, a load with base + index + displacement takes one cycle more than base + displacement, and a three-component `lea` has a 3-cycle latency.
- **Indexed stores** can't use some of the cheaper store-address units on certain Intel cores, which is one reason compilers prefer pointer increments in hot loops.
- **RIP-relative** addressing is as fast as absolute addressing and works for position-independent code: always use it for globals.
- **Alignment and cache lines** matter more than the mode itself: an access that crosses a 64-byte line costs an extra cache access.

:::quiz multi
Which statements about addressing on our three architectures are true?
- [x] RISC-V loads and stores only support register + 12-bit signed offset
- [x] ARM64 post-indexed loads update the base register after the access
- [ ] x86-64 can scale an index by 16
- [x] `lea` never accesses memory
- [ ] ARM64 arithmetic instructions can take a memory operand
> x86 scales are 1, 2, 4 or 8. ARM64 and RISC-V are load/store architectures: only loads and stores access memory.
:::

:::quiz single
In position-independent code (the default for Linux executables today), how should x86-64 code load the global `long counter`?
- [ ] `mov rax, qword ptr [counter]` (absolute 32-bit address)
- [x] `mov rax, qword ptr [rip + counter]`
- [ ] `mov rax, counter`
- [ ] `lea rax, counter`
> A PIE executable can be loaded at any address, so absolute addresses inside instructions would need fixing up at load time (and 32-bit absolute addresses may not even reach). RIP-relative addressing encodes the distance from the instruction, which doesn't change. `mov rax, counter` in Intel syntax is ambiguous and is read as a memory load from an absolute address.
:::

:::quiz single
An array of `struct s { long a; long b; long c; }` (24 bytes) starts at `rdi`, with the index `i` in `rsi`. Which two-instruction sequence loads element `i`'s field `c` into `rax`?
- [ ] `mov rax, qword ptr [rdi + rsi*24 + 16]`
- [x] `lea rcx, [rsi + rsi*2]` then `mov rax, qword ptr [rdi + rcx*8 + 16]`
- [ ] `lea rcx, [rsi*3]` then `mov rax, qword ptr [rdi + rcx*8 + 16]`
- [ ] `imul rcx, rsi, 16` then `mov rax, qword ptr [rdi + rcx + 24]`
> 24 isn't a legal scale. `rsi + rsi*2` = 3i, and scaling that by 8 gives 24i; the field `c` is at offset 16. `[rsi*3]` isn't encodable either.
:::

## 6.9 Following pointers: linked lists and trees

An array element is found by arithmetic. In a **linked list**, each element holds the address of the next one, so you find it by *following*:

```c norun
struct node { long value; struct node *next; };   // value at offset 0, next at offset 8
```

```text
rdi ─► [ value: 10 | next ●─]─► [ value: 20 | next ●─]─► [ value: 30 | next: 0 ]
```

One instruction moves you along the list: `mov rdi, qword ptr [rdi + 8]`. It loads the new pointer into the very register that held the old one. The list ends when the pointer is 0, so test it **before** you use it.

The bad news is speed. The processor can't start loading node 3 before it knows where node 3 is, and that address is inside node 2. Each step waits for the previous load: about 5 cycles if the nodes are in the L1 cache, and more than 200 if each one is somewhere in main memory. An array has no such chain, which is one reason it usually wins.

A **binary tree** works in the same way with two pointers per node. Going left or right is a choice between two offsets.

:::exercise Search a binary tree
Each node is `struct tree { long key; struct tree *left, *right; }`. Smaller keys are on the left and larger ones on the right. Write `const struct tree *find(const struct tree *t, long key)` in x86-64: return the node with that key, or 0 if there isn't one. `t` is in `rdi` and `key` in `rsi`.
:::hint
`key` is at offset 0, `left` at 8 and `right` at 16. Compare once, then use both `je` and `jl` on the same flags.
:::
```asm starter
    .intel_syntax noprefix
    .text
    .globl find
find:
    test rdi, rdi
    jz 3f
    cmp rsi, qword ptr [rdi]
    je 3f
    mov rdi, qword ptr [rdi + 8]
    jmp find
3:  mov rax, rdi
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl find
find:
    test rdi, rdi                    # an empty tree?
    jz 3f
    cmp rsi, qword ptr [rdi]         # key against t->key
    je 3f                            # found it
    jl 1f                            # smaller: go left
    mov rdi, qword ptr [rdi + 16]    # t = t->right
    jmp find
1:  mov rdi, qword ptr [rdi + 8]     # t = t->left
    jmp find
3:  mov rax, rdi                     # the node, or 0
    ret
```
```c tests
struct tree { long key; struct tree *left, *right; };
const struct tree *find(const struct tree *t, long key);
int main(void) {
    struct tree a = {1, 0, 0}, c = {5, 0, 0}, b = {3, &a, &c}, e = {12, 0, 0}, root = {8, &b, &e};
    CHECK(find(&root, 8) == &root);
    CHECK(find(&root, 1) == &a);
    CHECK(find(&root, 5) == &c);
    CHECK(find(&root, 12) == &e);
    CHECK(find(&root, 7) == 0);
    CHECK(find(0, 7) == 0);
    return CM_DONE();
}
```
- **L5–L6** The null test comes first, on every step, because reading `[rdi]` with `rdi` = 0 crashes.
- **L7–L9** One comparison, two decisions. `je` doesn't change the flags, so `jl` still sees the result of `cmp`.
- **L10, L12** The two children are at offsets 16 and 8. The starter always went left, so it never found 5 or 12.
- **L14** When the search ends at an empty place, `rdi` is 0, which is exactly the value to return.
:::

## 6.10 Reading array sizes out of the code

The size of an array dimension doesn't appear in the machine code as a number called "columns". It is hidden in the arithmetic, and you can dig it out. Suppose a compiler produced this for `return a[i][j];`, with `i` in `rdi` and `j` in `rsi`:

```asm norun
    lea rax, [rdi + rdi*4]             # rax = 5*i
    lea rax, [rsi + rax*2]             # rax = j + 10*i
    lea rdx, [rip + a]
    mov eax, dword ptr [rdx + rax*4]
```

Work backwards:

1. The load is a `dword` with a scale of 4, so the elements are `int`s.
2. The element number is `j + 10*i`.
3. Row-major order says element number = `i × columns + j`. So there are **10 columns**.

The number of *rows* can't be recovered, because it never takes part in the address. That is also why C lets you leave out the first dimension of an array parameter, and no other.

:::quiz single
For `b[i][j]` a compiler computes `[rdx + r]` with `r = 56*i + 8*j`, and loads a `qword`. How is `b` declared?
- [ ] `long b[56][8]`
- [ ] `long b[8][7]`
- [x] `long b[?][7]`, where the number of rows is unknown
- [ ] `int b[?][14]`
> Elements are 8 bytes, so 56*i means 7 elements per row. The row count isn't in the code. `b[8][7]` is possible, but nothing here proves it.
:::

## This module on one page

- x86-64 address = **base + index × scale + displacement**, with a scale of 1, 2, 4 or 8.
- `a[i]` for a type of size *s* is at `a + i·s`. `m[i][j]` is at `m + (i·columns + j)·s`.
- A structure field is a constant displacement. Watch for padding.
- `lea` calculates an address and **doesn't touch memory**.
- A list step is `mov rdi, [rdi + 8]`. Test for 0 first.
- RISC-V has one mode, register + constant. ARM64 is in between.

**Common mistakes**

| Mistake | Remedy |
|---|---|
| Forgetting the scale: `[rdi + rcx]` for a `long` array | `[rdi + rcx*8]` |
| `mov` where you wanted the address | `lea` |
| A scale such as 24 | not possible: multiply first, or keep a running pointer |
| Assuming that fields are packed | work out the padding, or check with `offsetof` in C |

## Challenge questions

1. **Decoding compiler output.** gcc compiles a function to `movsx rdx, esi` / `lea rax, [rdx + rdx*2]` / `mov eax, dword ptr [rdi + rax*4 + 8]` / `ret`. Reconstruct a plausible C source: what are the argument types, and what is being accessed?

:::answer Answer
`movsx rdx, esi` sign-extends a 32-bit `int` second argument (`i`) to 64 bits, so it can be used in an address. `lea rax, [rdx + rdx*2]` computes `3*i`. The load reads 4 bytes (an `int`) at `rdi + 3*i*4 + 8` = `rdi + 12*i + 8`. That's an array of 12-byte structures, reading the `int` field at offset 8:

```c norun
struct t { int x, y, z; };          /* 12 bytes, z at offset 8 */
int get_z(const struct t *a, int i) { return a[i].z; }
```

(Equivalently a 2-D array `int a[][3]` reading `a[i][2]`.) The `movsx` is the tell-tale sign of an `int` index: the compiler must widen it before 64-bit address arithmetic. With a `long` or `size_t` index it would disappear, which is one reason performance-minded C code uses `size_t` for indices.
:::

2. **Why no `rsp` index?** Explain, from the encoding, why `rsp` can be a base but not an index on x86-64, and why `[rbp]` and `[r13]` are encoded with a zero displacement byte.

:::answer Answer
In the ModRM byte, the r/m value 100 (4, which would be `rsp`) doesn't mean "base `rsp`": it means "a SIB byte follows". Inside the SIB byte, an index field of 100 means "no index". So `rsp` can only appear as a base through the SIB byte (`[rsp]` always takes one extra byte), and it can't appear as an index at all, because that bit pattern is taken by "none". Similarly, in ModRM, mod = 00 with r/m = 101 (5, `rbp`) means "RIP-relative with a 32-bit displacement" in 64-bit mode (absolute disp32 in 32-bit mode). So plain `[rbp]` must be encoded as `[rbp + 0]` with an 8-bit displacement of zero. `r12` and `r13` share the low three bits of `rsp` and `rbp` (the REX prefix supplies the fourth bit), so they inherit the same quirks: `[r12]` needs a SIB byte and `[r13]` a zero displacement. Module 18 decodes these bytes by hand.
:::

3. **Gather without a gather instruction.** You need `out[k] = table[idx[k]]` for k = 0 … n−1 with `long table[]` and `int idx[]`. Write the x86-64 inner loop body, and say which single addressing-mode feature makes it short.

:::answer Answer
```asm norun
1:  movsxd rax, dword ptr [rsi + rcx*4]     # rax = idx[k], sign-extended
    mov rax, qword ptr [rdi + rax*8]        # rax = table[idx[k]]
    mov qword ptr [rdx + rcx*8], rax        # out[k] = rax
    inc rcx
    cmp rcx, r8                             # k < n
    jl 1b
```

with `table` in `rdi`, `idx` in `rsi`, `out` in `rdx`, `n` in `r8` and `k` in `rcx`. The **scaled index** does all the work: each access is a single instruction even though the elements have different sizes (4 for `idx`, 8 for `table` and `out`). Loading the index with `movsxd` both reads and widens it. The second load's address depends on the first load's result, a dependent load like the pointer chasing of Module 3, but the iterations are independent of each other, so an out-of-order core overlaps several of them. AVX2's `vpgatherdq` (Module 16) does four such loads in one instruction.
:::

## Plan your project: matrices through addressing modes

Write two x86-64 functions on row-major `long` matrices, and a `main` that tests them and prints the results with `printf`:

- `void transpose(long *dst, const long *src, long rows, long cols)`: `dst` has `cols` rows and `rows` columns, with `dst[j][i] = src[i][j]`.
- `void matvec(long *y, const long *A, const long *x, long n)`: `y = A·x` for an n × n matrix.

**Design decisions**

- *Index arithmetic.* `src[i][j]` is at `src + (i*cols + j)*8`. Rather than multiplying in the inner loop, keep a pointer to the start of the current row and add `cols*8` bytes per row. In `transpose`, the destination walks *down a column*: its address advances by `rows*8` bytes per step.
- *Registers.* Count what you need: two pointers, two counters, two limits, a stride, a temporary. You have 9 caller-saved registers (`rax`, `rcx`, `rdx`, `rsi`, `rdi`, `r8`–`r11`) before you need to save callee-saved ones.
- *matvec's inner loop* is a dot product: `sum += A[i][k] * x[k]`, with `imul` (Module 7) for the multiplication.
- *Testing.* A 2 × 3 matrix and its transpose; a 3 × 3 matrix times a vector, compared with values you work out by hand.

**Milestones**: (1) a `print_matrix` routine in assembly (it needs `printf` and a nested loop); (2) `transpose` with index arithmetic; (3) `transpose` with pointer stepping; (4) `matvec`; (5) the checks.

**Extensions**: transpose in place for square matrices (swap across the diagonal); a cache-blocked transpose for large matrices (process 8 × 8 tiles, Module 3's cache lessons); a version of `matvec` in ARM64 with post-indexed loads.

:::answer Full solution with line-by-line explanation
```asm
    .intel_syntax noprefix
    .section .rodata
fmt_num: .asciz "%5ld"
fmt_nl:  .asciz "\n"
fmt_hdr: .asciz "%s:\n"
s_A:  .asciz "A (2 x 3)"
s_T:  .asciz "transpose (3 x 2)"
s_M:  .asciz "M (3 x 3)"
s_y:  .asciz "y = M x (x = 1, 2, 3)"
    .data
A:  .quad 1, 2, 3, 4, 5, 6
M:  .quad 2, 0, 1, -1, 3, 2, 4, 4, -2
X:  .quad 1, 2, 3
    .bss
T:  .zero 6 * 8
Y:  .zero 3 * 8

    .text
# void transpose(long *dst, const long *src, long rows, long cols)
    .globl transpose
transpose:
    lea r8, [rdx*8]              # dst column stride: rows * 8 bytes
    xor r9d, r9d                 # i = 0
1:  cmp r9, rdx
    jge 4f
    lea r10, [rdi + r9*8]        # &dst[0][i]: top of destination column i
    xor r11d, r11d               # j = 0
2:  cmp r11, rcx
    jge 3f
    mov rax, qword ptr [rsi]     # src[i][j] (rsi walks along the source rows)
    mov qword ptr [r10], rax     # dst[j][i]
    add rsi, 8                   # next source element
    add r10, r8                  # next destination row: same column
    inc r11
    jmp 2b
3:  inc r9
    jmp 1b
4:  ret

# void matvec(long *y, const long *A, const long *x, long n)
    .globl matvec
matvec:
    lea r8, [rcx*8]              # row size in bytes
    xor r9d, r9d                 # i = 0
1:  cmp r9, rcx
    jge 4f
    xor eax, eax                 # sum = 0
    xor r10d, r10d               # k = 0
2:  cmp r10, rcx
    jge 3f
    mov r11, qword ptr [rsi + r10*8]   # A[i][k] (rsi = start of row i)
    imul r11, qword ptr [rdx + r10*8]  # * x[k]
    add rax, r11
    inc r10
    jmp 2b
3:  mov qword ptr [rdi + r9*8], rax    # y[i] = sum
    add rsi, r8                  # next row of A
    inc r9
    jmp 1b
4:  ret

# print_matrix(rdi = title, rsi = matrix, rdx = rows, rcx = cols)
print_matrix:
    push rbx
    push r12
    push r13
    push r14
    push r15
    mov rbx, rsi                 # element pointer
    mov r12, rdx                 # rows left
    mov r13, rcx                 # cols
    mov rsi, rdi
    lea rdi, [rip + fmt_hdr]
    xor eax, eax
    call printf@PLT
1:  mov r14, r13                 # cols left in this row
2:  lea rdi, [rip + fmt_num]
    mov rsi, qword ptr [rbx]
    xor eax, eax
    call printf@PLT
    add rbx, 8
    dec r14
    jnz 2b
    lea rdi, [rip + fmt_nl]
    xor eax, eax
    call printf@PLT
    dec r12
    jnz 1b
    pop r15
    pop r14
    pop r13
    pop r12
    pop rbx
    ret

    .globl main
main:
    sub rsp, 8                   # align the stack for the calls
    lea rdi, [rip + s_A]
    lea rsi, [rip + A]
    mov edx, 2
    mov ecx, 3
    call print_matrix
    lea rdi, [rip + T]
    lea rsi, [rip + A]
    mov edx, 2
    mov ecx, 3
    call transpose
    lea rdi, [rip + s_T]
    lea rsi, [rip + T]
    mov edx, 3
    mov ecx, 2
    call print_matrix
    lea rdi, [rip + s_M]
    lea rsi, [rip + M]
    mov edx, 3
    mov ecx, 3
    call print_matrix
    lea rdi, [rip + Y]
    lea rsi, [rip + M]
    lea rdx, [rip + X]
    mov ecx, 3
    call matvec
    lea rdi, [rip + s_y]
    lea rsi, [rip + Y]
    mov edx, 3
    mov ecx, 1
    call print_matrix
    xor eax, eax
    add rsp, 8
    ret
```

- **L11–L13** The test data: `A` is 2 × 3, `M` is 3 × 3, `X` a 3-vector. Rows are stored one after the other.
- **L15–L16** Output space in `.bss`, sized with assembly-time arithmetic.
- **L22** In the destination (`cols` rows of `rows` elements), going down one row moves `rows*8` bytes: that's the stride `r8`. `lea r8, [rdx*8]` multiplies by 8 without a base register.
- **L23–L25** The outer loop over the source rows `i`.
- **L26** `r10` = `&dst[0][i]`, the top of destination column `i`.
- **L27–L29** The inner loop over `j`.
- **L30–L31** Copy `src[i][j]` to `dst[j][i]`. The source pointer `rsi` never needs index arithmetic: the source is read in memory order, row after row, so it just advances by 8.
- **L32–L33** Advance both pointers: the source by one element, the destination down one row of its column.
- **L34–L37** Loop control. The register count stays within the caller-saved set, so nothing needs saving.
- **L43–L44** `matvec`: the row size in bytes and `i = 0`.
- **L47–L48** A fresh `sum` and `k` for each row.
- **L51–L52** `A[i][k]` through `rsi` (pointing at row `i`) with a scaled index, multiplied by `x[k]` straight from memory: `imul` accepts a memory source.
- **L56** Store `y[i]` with a scaled index.
- **L57** Move `rsi` to the next row by adding the row size.
- **L63–L94** `print_matrix` saves five callee-saved registers (which, with the return address, makes 48 bytes: `rsp` is aligned for the `printf` calls), prints the title, then walks the matrix with a single pointer `rbx` in memory order, with `r14` counting columns and `r12` rows.
- **L97–L131** `main` reserves 8 bytes to align the stack, then prints `A`, transposes it into `T`, prints `T`, prints `M`, computes `Y = M·X` and prints `Y` as a 3 × 1 matrix.

Output:

```text
A (2 x 3):
    1    2    3
    4    5    6
transpose (3 x 2):
    1    4
    2    5
    3    6
M (3 x 3):
    2    0    1
   -1    3    2
    4    4   -2
y = M x (x = 1, 2, 3):
    5
   11
    6
```

Check: 2·1 + 0·2 + 1·3 = 5; −1·1 + 3·2 + 2·3 = 11; 4·1 + 4·2 − 2·3 = 6. ✓ Note how different the two functions' memory access patterns are: `matvec` reads `A` in memory order (cache-friendly), while `transpose` writes `dst` down columns, jumping `rows*8` bytes at every step. For large matrices that's the cache-unfriendly pattern of Module 3's widget, which the blocked-transpose extension fixes.
:::

## Five books, one chapter

:::merge
all: An address is base + index × size + offset. Whoever can calculate it by hand can read any array or structure in compiler output.
csapp | derives the formula for nested arrays, and turns it round: find the dimensions from the code (section 6.10 here).
hyde | covers pointers, arrays, records and unions as data types that you build yourself.
kusswurm | practises with one- and two-dimensional arrays that come from C++.
armsmith | shows ARM64's address forms, including the ones that update the pointer.
cod | compares array and pointer versions of the same loop on RISC-V.
differ: x86-64 packs the entire formula into one operand, ARM64 half of it, and RISC-V only base + offset. The books therefore write quite different loops for the same C line. Section 6.8 says what each one costs.
:::

**Further reading on this topic**

:::books
duntemann | Chapter 9 | Long-mode memory addressing in detail, and tables
:::
