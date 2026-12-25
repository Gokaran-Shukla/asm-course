---
title: "SIMD I: SSE and AVX"
part: Part II · x86-64 Core
focus: ★★★ Core
time: 13 h
summary: Single instruction, multiple data on x86-64. The XMM and YMM registers and their lanes; packed floating-point arithmetic (addps, mulpd …) and the aligned/unaligned load and store instructions; integer SIMD (paddd, pmulld, pcmpeqb, saturation, pmaxsd); comparisons that produce masks, blends and movmskps; shuffles and permutes (pshufd, shufps, unpck, pshufb); horizontal reductions; the AVX VEX encoding with three operands and 256-bit YMM registers, vbroadcastss, FMA and vzeroupper; loop structure (main loop and tail), alignment and data layout (AoS vs SoA); intrinsics; NEON on ARM64 and SWAR on RISC-V. Project - a Mandelbrot set renderer that iterates four pixels at once with SSE and masks.
tag: Do four, eight or sixteen sums with one instruction.
first: 1,2,3,4,6,9
---

A scalar instruction does one operation; a **SIMD** (single instruction, multiple data) instruction does the same operation on several values packed into one wide register. With 128-bit SSE registers that's 4 floats, 2 doubles, 4 ints or 16 bytes per instruction; with 256-bit AVX, twice as many; with 512-bit AVX-512 (Module 16), four times. Most of the speed of modern media, crypto, compression, numerical and string code comes from SIMD, and writing it well is one of the best reasons to know assembly.

:::start
plain: A normal instruction is a hole punch for one sheet. A SIMD instruction punches a stack of sheets in one go. The catch is that you first have to line the sheets up: gather the data side by side, and deal with the few sheets that are left over at the end.
can: turn a simple loop over an array into a SIMD loop
can: replace an `if` inside a loop by a mask
can: handle the leftover elements correctly
words: SIMD, vector register, lane, mask, saturating, reduction, alignment, SoA, intrinsic, FMA
:::

## 15.1 Registers, lanes and data types

| Register | Width | Holds | Extension |
|---|---|---|---|
| `xmm0`–`xmm15` | 128 bits | 4 × float, 2 × double, 16 × i8, 8 × i16, 4 × i32, 2 × i64 | SSE (1999) to SSE4.2 |
| `ymm0`–`ymm15` | 256 bits (`xmm` is the low half) | 8 × float, 4 × double, 32 × i8 … | AVX (2011), AVX2 (2013) |
| `zmm0`–`zmm31` | 512 bits (`ymm` is the low half) | 16 × float … | AVX-512 (Module 16) |

Each element position is a **lane**. The instruction mnemonic encodes the element type:

| Suffix / prefix | Meaning | Example |
|---|---|---|
| `ps` / `pd` | packed single / double | `addps xmm0, xmm1`: 4 float additions |
| `ss` / `sd` | scalar single / double (lowest lane only) | `addsd` (Module 14) |
| `p` + `b`/`w`/`d`/`q` | packed integer bytes / words / dwords / qwords | `paddd`: 4 × 32-bit additions |
| `v` prefix | AVX (VEX-encoded) form | `vaddps ymm0, ymm1, ymm2` |

Lane 0 is the lowest (least significant) element, which is also the element at the lowest memory address after a load: a little-endian machine reads memory into lanes in order.

:::quiz single
How many 16-bit integers fit in one YMM register?
- [ ] 8
- [x] 16
- [ ] 32
- [ ] 4
> 256 bits / 16 bits = 16 lanes. An XMM register holds 8, a ZMM register 32.
:::

:::quiz single
`xmm0` was loaded with `movups xmm0, [rsi]` from the float array {1.0, 2.0, 3.0, 4.0}. Which lane holds 4.0?
- [ ] lane 0
- [x] lane 3, the most significant 32 bits
- [ ] it depends on the alignment of `rsi`
- [ ] lane 0, because x86 is little-endian
> The element at the lowest address goes into lane 0 (the least significant bits), so consecutive elements fill lanes 0, 1, 2, 3. Debuggers print registers lane 0 first (`p $xmm0.v4_float` in gdb shows {1, 2, 3, 4}), while Intel's manuals draw them with lane 0 on the right.
:::

## 15.2 Loads, stores and packed arithmetic

| Instruction | Effect |
|---|---|
| `movups xmm0, xmmword ptr [rsi]` | load 16 bytes (4 floats), any alignment |
| `movaps xmm0, xmmword ptr [rsi]` | load 16 bytes; the address **must** be 16-byte aligned (else #GP → SIGSEGV) |
| `movdqu` / `movdqa` | the same for integer data (behaves identically for loads and stores) |
| `movups xmmword ptr [rdi], xmm0` | store 16 bytes |
| `addps`, `subps`, `mulps`, `divps`, `sqrtps`, `minps`, `maxps` | 4 float operations |
| `addpd`, `mulpd`, … | 2 double operations |
| `andps`, `orps`, `xorps`, `andnps` | bitwise on the whole register |

On modern cores, `movups` on data that happens to be aligned is as fast as `movaps`, and a misaligned access only costs extra when it crosses a cache line. The legacy SSE arithmetic instructions also accept a memory operand, but it must be aligned (`addps xmm0, [rsi]` faults on a misaligned address); the AVX forms don't have that restriction.

:::quiz multi
Which of these fault (SIGSEGV) when `rsi` = 0x1008?
- [ ] `movups xmm0, xmmword ptr [rsi]`
- [x] `movaps xmm0, xmmword ptr [rsi]`
- [x] `addps xmm0, xmmword ptr [rsi]`
- [ ] `vaddps xmm0, xmm1, xmmword ptr [rsi]`
- [ ] `movss xmm0, dword ptr [rsi]`
> 0x1008 isn't a multiple of 16. `movaps` and legacy-SSE arithmetic with a 16-byte memory operand require alignment; `movups`, VEX-encoded arithmetic, and scalar loads don't.
:::


A SIMD loop processes several elements per iteration, then handles the **tail** (the `n mod 4` leftover elements) with scalar code, or requires `n` to be a multiple of the vector width, as the exercises do.

:::exercise Add two float arrays with SSE
Write `void add_arrays(float *dst, const float *a, const float *b, long n)` in x86-64 with SSE: `dst[i] = a[i] + b[i]`, 4 floats per iteration. `n` is a multiple of 4 (possibly 0); the arrays have no particular alignment.
```asm starter
    .intel_syntax noprefix
    .text
    .globl add_arrays
add_arrays:
    xor eax, eax
    test rcx, rcx
    jz 2f
1:  movaps xmm0, xmmword ptr [rsi + rax*4]
    addps xmm0, xmmword ptr [rdx + rax*4]
    movaps xmmword ptr [rdi + rax*4], xmm0
    add rax, 1
    cmp rax, rcx
    jb 1b
2:  ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl add_arrays
add_arrays:
    xor eax, eax                              # i = 0
    test rcx, rcx
    jz 2f
1:  movups xmm0, xmmword ptr [rsi + rax*4]    # a[i..i+3], unaligned load
    movups xmm1, xmmword ptr [rdx + rax*4]    # b[i..i+3]
    addps xmm0, xmm1                          # 4 additions at once
    movups xmmword ptr [rdi + rax*4], xmm0    # dst[i..i+3]
    add rax, 4                                # 4 elements per iteration
    cmp rax, rcx
    jb 1b
2:  ret
```
```c tests
void add_arrays(float *dst, const float *a, const float *b, long n);
int main(void) {
    float a[13], b[13], d[13];
    for (int i = 0; i < 13; i++) { a[i] = i * 1.5f; b[i] = 100 - i; d[i] = -1; }
    add_arrays(d + 1, a + 1, b + 1, 8);           /* misaligned pointers on purpose */
    CHECK_DBL(d[1], 1.5 + 99, 0);
    CHECK_DBL(d[8], 12 + 92, 0);
    CHECK_DBL(d[0], -1, 0);
    CHECK_DBL(d[9], -1, 0);
    add_arrays(d, a, b, 0);
    CHECK_DBL(d[0], -1, 0);
    return CM_DONE();
}
```
- **L8–L9** `movups` loads 4 floats from any address. The starter used `movaps` (aligned) and `addps` with a memory operand (which also requires alignment): with the deliberately misaligned pointers, the first load faulted.
- **L10** One `addps` performs 4 independent float additions.
- **L11** Store 4 results.
- **L12** The index advances by 4 elements per iteration; the scale factor 4 in the addressing mode converts elements to bytes. The starter advanced by 1, re-processing overlapping groups.
- The test checks that the elements just outside the range are untouched: SIMD loops must never store past the end.
:::

## 15.3 Integer SIMD

The `p` instructions operate on packed integers of a chosen width. A selection:

| Instruction | Operation |
|---|---|
| `paddb/w/d/q`, `psubb/w/d/q` | wrap-around add/subtract |
| `paddsb/sw`, `paddusb/usw`, `psubus…` | **saturating** add/subtract (signed/unsigned: clamps instead of wrapping) |
| `pmullw`, `pmulld` (SSE4.1), `pmuludq` | low 16/32 bits of products; 32×32→64 |
| `pmaddwd` | multiply 16-bit pairs and add adjacent products into 32 bits (dot products) |
| `pminub/sw/sd`, `pmaxub/sw/sd` | lane-wise minimum/maximum (some need SSE4.1) |
| `pavgb/w` | rounded average |
| `pabsb/w/d` (SSSE3) | absolute value |
| `psllw/d/q`, `psrlw/d/q`, `psraw/d` | shifts, all lanes by the same count |
| `pand`, `por`, `pxor`, `pandn` | bitwise |
| `pcmpeqb/w/d/q`, `pcmpgtb/w/d/q` | compare: each lane becomes all ones (true) or all zeros |
| `pmovmskb r32, xmm` | top bit of each byte → a 16-bit integer mask (Module 12) |
| `movd`/`movq` | move 32/64 bits between general-purpose and XMM registers |

Saturation is what image code wants: brightening a pixel of value 250 by 10 should give 255, not 4. `paddusb` does that for 16 pixels at once.

:::exercise The maximum of an int array
Write `int max_int32(const int *a, long n)` in x86-64 with SSE4.1's `pmaxsd`: keep 4 running maxima in a register, then reduce them to one. `n` is a positive multiple of 4.
```asm starter
    .intel_syntax noprefix
    .text
    .globl max_int32
max_int32:
    movdqu xmm0, xmmword ptr [rdi]
    mov eax, 4
1:  cmp rax, rsi
    jae 2f
    movdqu xmm1, xmmword ptr [rdi + rax*4]
    pmaxsd xmm0, xmm1
    add rax, 4
    jmp 1b
2:  movd eax, xmm0
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl max_int32
max_int32:
    movdqu xmm0, xmmword ptr [rdi]            # 4 running maxima, from the first 4 elements
    mov eax, 4
1:  cmp rax, rsi
    jae 2f
    movdqu xmm1, xmmword ptr [rdi + rax*4]
    pmaxsd xmm0, xmm1                         # lane-wise signed maximum
    add rax, 4
    jmp 1b
2:  pshufd xmm1, xmm0, 0x4E                   # swap the two 64-bit halves: lanes 2 3 0 1
    pmaxsd xmm0, xmm1                         # max of lanes 0/2 and 1/3
    pshufd xmm1, xmm0, 0xB1                   # swap neighbours: lanes 1 0 3 2
    pmaxsd xmm0, xmm1                         # every lane now holds the overall maximum
    movd eax, xmm0                            # lane 0 to eax
    ret
```
```c tests
int max_int32(const int *a, long n);
int main(void) {
    int a[12] = {3, -7, 12, 5, 99, -100, 4, 8, 0, 1, 2, 98};
    CHECK_INT(max_int32(a, 12), 99);
    CHECK_INT(max_int32(a, 4), 12);
    int b[4] = {-5, -9, -2, -8};
    CHECK_INT(max_int32(b, 4), -2);
    int c[8] = {1, 2, 3, 4, 5, 6, 7, 1000};
    CHECK_INT(max_int32(c, 8), 1000);
    return CM_DONE();
}
```
- **L5** Initialise the 4 maxima with the first 4 elements (not with 0: all values may be negative).
- **L6–L12** The main loop: one `pmaxsd` per 4 elements.
- **L13–L16** The **horizontal reduction**: combine the 4 lanes into 1. `pshufd` (shuffle dwords) rearranges lanes according to an 8-bit immediate (two bits per destination lane: `0x4E` = 01 00 11 10 in binary, i.e. lanes 2, 3, 0, 1). Taking the maximum with the swapped copy halves the number of candidates each time: log₂(4) = 2 steps. The starter skipped the reduction and returned lane 0 only, the maximum of elements 0, 4, 8: 3 for the first test.
- **L17** `movd` moves the low 32 bits of an XMM register to a general-purpose register.
:::

:::quiz single
Each byte of `xmm0` is 250 and each byte of `xmm1` is 10. What does each byte of `xmm0` hold after `paddusb xmm0, xmm1`, and after `paddb` instead?
- [x] 255 and 4
- [ ] 4 and 255
- [ ] 260 and 4
- [ ] 255 and 255
> `paddusb` saturates unsigned bytes at 255; `paddb` wraps modulo 256: 260 − 256 = 4.
:::

:::quiz single
After `pcmpeqd xmm0, xmm0` (a register compared with itself), what does `xmm0` contain?
- [ ] all zeros
- [x] all ones, whatever its previous value
- [ ] all ones except in lanes holding NaN
- [ ] it is unchanged
> Every integer lane equals itself, so every lane becomes 0xFFFFFFFF. `pcmpeqd xmm0, xmm0` is the idiomatic way to set a register to all ones, like `pxor xmm0, xmm0` for zero. (NaN only matters for floating-point compares like `cmpeqps`.)
:::

## 15.4 Comparisons, masks and blends

SIMD can't branch per lane. Instead, comparisons produce **masks** (all ones in lanes where the condition holds, zeros elsewhere), and masks select values with bitwise operations:

```asm norun
    # x = (a < b) ? c : d   for 4 floats at once
    movaps xmm4, xmm0       # a
    cmpltps xmm4, xmm1      # mask: all ones where a < b
    andps xmm2, xmm4        # c where true, 0 elsewhere
    andnps xmm4, xmm3       # d where false, 0 elsewhere (andnps = NOT mask AND d)
    orps xmm2, xmm4         # combine
```

SSE4.1 adds **blends** that do the same in one instruction: `blendvps xmm2, xmm3, xmm0` (mask implicitly in `xmm0`) or with AVX `vblendvps xmm2, xmm3, xmm2, xmm4`. `movmskps eax, xmm4` collects the 4 lanes' sign bits into an integer so you can branch when **all** or **no** lanes satisfy a condition (`test eax, eax` / `cmp eax, 15`), which the project uses to stop iterating when every pixel has escaped. `cmpps` takes a predicate (`cmpeqps`, `cmpltps`, `cmpleps`, `cmpunordps`, `cmpneqps`, …).

:::quiz single
After `cmpltps xmm0, xmm1` with `xmm0` = (1, 5, 3, 8) and `xmm1` = (2, 2, 3, 9) (lane 0 first), what does `movmskps eax, xmm0` give?
- [ ] 0b0110
- [x] 0b1001 (lanes 0 and 3 are true)
- [ ] 0b1101
- [ ] 2
> 1 < 2 (true), 5 < 2 (false), 3 < 3 (false), 8 < 9 (true). `movmskps` puts lane 0's sign bit in bit 0, lane 3's in bit 3: 0b1001 = 9.
:::

:::quiz single
Which sequence computes the lane-wise absolute value of 4 floats in `xmm0`, given a constant `m` with 0x7FFFFFFF in every lane?
- [x] `andps xmm0, xmmword ptr [rip + m]`
- [ ] `orps xmm0, xmmword ptr [rip + m]`
- [ ] `xorps xmm0, xmmword ptr [rip + m]`
- [ ] `pabsd xmm0, xmm0`
> IEEE floats store the sign in bit 31; clearing it gives |x|. XOR with 0x80000000 negates. `pabsd` is the integer absolute value: on float bit patterns it gives wrong results for negative numbers.
:::

## 15.5 Shuffles and permutes

Moving data *between* lanes is where SIMD programming gets interesting. The workhorses:

| Instruction | Effect |
|---|---|
| `pshufd xmm0, xmm1, imm8` | each 32-bit destination lane picks any source lane (2 bits each in `imm8`) |
| `shufps xmm0, xmm1, imm8` | lanes 0–1 from `xmm0`, lanes 2–3 from `xmm1`, chosen by `imm8` |
| `unpcklps`, `unpckhps`, `punpcklbw` … | interleave the low (or high) halves of two registers |
| `movhlps xmm0, xmm1`, `movlhps` | move 64-bit halves |
| `pshufb xmm0, xmm1` (SSSE3) | **byte shuffle**: each destination byte k takes source byte `xmm1[k] & 15`, or becomes 0 if bit 7 of `xmm1[k]` is set |
| `palignr` (SSSE3) | concatenate two registers and extract a 16-byte window |
| `pinsrd`, `pextrd` (SSE4.1) | insert / extract one lane to or from a general-purpose register |

`pshufb` is the most versatile instruction in SSE: any byte permutation, byte reversal, table lookup of 16 nibble values, or the RGBA → RGB conversion of Module 5's project in one instruction.

:::exercise Reverse 16 bytes with pshufb
Write `void reverse16(unsigned char *p)` in x86-64: reverse the order of the 16 bytes at `p` (unaligned), using one `pshufb` with a constant control vector from `.rodata`.
```asm starter
    .intel_syntax noprefix
    .section .rodata
    .balign 16
rev: .byte 0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15
    .text
    .globl reverse16
reverse16:
    movdqu xmm0, xmmword ptr [rdi]
    pshufb xmm0, xmmword ptr [rip + rev]
    movdqu xmmword ptr [rdi], xmm0
    ret
```
```asm solution
    .intel_syntax noprefix
    .section .rodata
    .balign 16
rev: .byte 15,14,13,12,11,10,9,8,7,6,5,4,3,2,1,0   # destination byte k takes source byte 15-k
    .text
    .globl reverse16
reverse16:
    movdqu xmm0, xmmword ptr [rdi]            # the 16 bytes
    pshufb xmm0, xmmword ptr [rip + rev]      # permute them (control vector: aligned memory operand)
    movdqu xmmword ptr [rdi], xmm0
    ret
```
```c tests
void reverse16(unsigned char *p);
int main(void) {
    unsigned char b[17];
    for (int i = 0; i < 17; i++) b[i] = (unsigned char)(i * 10);
    reverse16(b + 1);
    CHECK_INT(b[0], 0);
    CHECK_INT(b[1], 160);
    CHECK_INT(b[16], 10);
    CHECK_INT(b[8], 90);
    reverse16(b + 1);
    CHECK_INT(b[1], 10);
    CHECK_INT(b[16], 160);
    return CM_DONE();
}
```
- **L4** The control vector: byte k of the result takes byte `rev[k]` of the source, so `15, 14, …, 0` reverses. The starter's identity vector `0, 1, …, 15` changed nothing. The constant is 16-byte aligned because it's used as a memory operand of a legacy SSE instruction.
- **L9–L11** Load, shuffle, store. A 16-byte reversal is one instruction; reversing a longer array combines it with reversed traversal order. (`pshufb` with a byte-swap pattern inside each 4- or 8-byte group converts endianness for 4 or 2 values at once.)
:::

:::quiz single
What does `pshufd xmm0, xmm1, 0x00` do?
- [ ] zeroes `xmm0`
- [x] copies lane 0 of `xmm1` to all four lanes of `xmm0`
- [ ] copies `xmm1` unchanged
- [ ] reverses the lanes
> Each 2-bit field of the immediate selects the source lane for one destination lane; all fields 00 means every lane takes lane 0: a broadcast. 0xE4 (11 10 01 00) is the identity and 0x1B (00 01 10 11) reverses.
:::

:::quiz single
`pshufb xmm0, xmm1` is executed with byte 0 of the control register `xmm1` equal to 0x83. What ends up in byte 0 of `xmm0`?
- [ ] the source byte 3
- [x] zero, because bit 7 of the control byte is set
- [ ] the source byte 0x83 & 15 = 3, sign-extended
- [ ] the instruction faults
> When bit 7 of a control byte is set, `pshufb` writes zero to that destination byte; otherwise it takes source byte (control & 15). This zeroing is how `pshufb` drops bytes, e.g. the alpha channel in RGBA → RGB.
:::

## 15.6 AVX: three operands and 256-bit registers

AVX introduced a new encoding (**VEX**) for all SSE instructions, with two big changes:

- **Three operands**: `vaddps xmm0, xmm1, xmm2` computes `xmm0 = xmm1 + xmm2` without destroying a source, saving many `movaps` copies.
- **256-bit YMM registers** for floating point (AVX) and integers (AVX2): `vaddps ymm0, ymm1, ymm2` adds 8 floats.

Other useful AVX/AVX2 instructions: `vbroadcastss ymm0, dword ptr [m]` (one float to all 8 lanes), `vpermps`/`vpermd` (any cross-lane permutation), `vperm2f128`, `vextractf128` (get the upper 128 bits), `vgatherdps` (8 loads from computed addresses), `vpmaskmovd` (masked loads and stores), and the **FMA** instructions (`vfmadd231ps ymm0, ymm1, ymm2`: `ymm0 += ymm1 × ymm2`, one rounding). Two rules:

- Many 256-bit operations work **within each 128-bit half** ("lanes" in Intel's terminology): `vpshufb` and `vpshufd` on YMM shuffle each half separately; crossing halves needs `vperm*`.
- Mixing legacy SSE instructions with dirty upper YMM halves can cause a large state-transition penalty on some Intel cores. Execute **`vzeroupper`** before returning from a function that used YMM registers (compilers do it automatically), and before calling code that may use legacy SSE.

:::exercise SAXPY with AVX
Write `void saxpy(float *y, const float *x, float a, long n)` with AVX: `y[i] = a * x[i] + y[i]`, 8 floats per iteration. `a` arrives in `xmm0`, `n` (a multiple of 8) in `rdx`. Broadcast `a` to all lanes, use `vfmadd231ps` (or `vmulps` + `vaddps`), and end with `vzeroupper`.
```asm starter
    .intel_syntax noprefix
    .text
    .globl saxpy
saxpy:
    xor eax, eax
    test rdx, rdx
    jz 2f
1:  vmovups ymm1, ymmword ptr [rsi + rax*4]
    vmovups ymm2, ymmword ptr [rdi + rax*4]
    vfmadd231ps ymm2, ymm1, ymm0
    vmovups ymmword ptr [rdi + rax*4], ymm2
    add rax, 8
    cmp rax, rdx
    jb 1b
2:  ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl saxpy
saxpy:
    vbroadcastss ymm0, xmm0                   # a in all 8 lanes
    xor eax, eax
    test rdx, rdx
    jz 2f
1:  vmovups ymm1, ymmword ptr [rsi + rax*4]   # x[i..i+7]
    vmovups ymm2, ymmword ptr [rdi + rax*4]   # y[i..i+7]
    vfmadd231ps ymm2, ymm1, ymm0              # y += x * a, one rounding per lane
    vmovups ymmword ptr [rdi + rax*4], ymm2
    add rax, 8
    cmp rax, rdx
    jb 1b
2:  vzeroupper                                # clean upper halves before returning to (possibly SSE) code
    ret
```
```c tests
// gcc-flags: -mavx2 -mfma
void saxpy(float *y, const float *x, float a, long n);
int main(void) {
    float x[16], y[16];
    for (int i = 0; i < 16; i++) { x[i] = i; y[i] = 1; }
    saxpy(y, x, 2.5f, 16);
    CHECK_DBL(y[0], 1, 0);
    CHECK_DBL(y[1], 3.5, 0);
    CHECK_DBL(y[7], 18.5, 0);
    CHECK_DBL(y[15], 38.5, 0);
    saxpy(y, x, 2.5f, 0);
    CHECK_DBL(y[15], 38.5, 0);
    return CM_DONE();
}
```
- **L5** The scalar `a` arrives in lane 0 of `xmm0`; the other lanes are undefined. `vbroadcastss` copies lane 0 to all 8 lanes of `ymm0`. The starter used `ymm0` as is: only lane 0 held `a`, so `y[1]` … `y[7]` were multiplied by garbage (or zero).
- **L9–L12** Load 8 `x` and 8 `y` values, fused multiply-add, store. In `vfmadd231ps ymm2, ymm1, ymm0` the digits say: operand **2** (`ymm1`) times operand **3** (`ymm0`) plus operand **1** (`ymm2`), into operand 1.
- **L16** `vzeroupper` before returning. Correctness wouldn't change without it, but the caller might run slowly afterwards.
- `// gcc-flags: -mavx2 -mfma` in the tests lets the C side be compiled for the same processor features (the assembler accepts AVX instructions regardless).
:::

:::quiz single
A function writes `ymm` registers and returns without `vzeroupper` to a caller that then runs legacy SSE code. On many Intel cores, what happens?
- [ ] the SSE code computes wrong results
- [ ] the processor raises an exception
- [x] the results are correct, but the SSE code may run much slower due to state transitions or false dependencies
- [ ] nothing: the processor clears the upper halves on `ret`
> Legacy SSE instructions preserve the upper YMM halves, so dirty upper halves force the core to track or merge them. Results stay correct; only performance suffers. Compilers emit `vzeroupper` before returns and calls for this reason.
:::

:::quiz multi
Which statements about `vfmadd231ps ymm0, ymm1, ymm2` are true?
- [x] it computes `ymm0 = ymm1 * ymm2 + ymm0` in 8 lanes
- [x] each lane is rounded once, so results may differ in the last bit from `vmulps` + `vaddps`
- [ ] it overwrites `ymm1`
- [ ] it requires the AVX-512 extension
> The digits name the operand order: (2 × 3) + 1, written to operand 1. FMA is a separate extension (FMA3, Haswell 2013 and later), usable with AVX2-class processors.
:::

## 15.7 Data layout, alignment and intrinsics

SIMD works best when the same field of consecutive elements is contiguous in memory. Compare:

- **Array of structures (AoS)**: `struct { float x, y, z; } p[N]` stores x0 y0 z0 x1 y1 z1 …: computing all the `x` values needs strided gathers or shuffles.
- **Structure of arrays (SoA)**: `float x[N], y[N], z[N]`: four consecutive `x` values are one aligned load.

Performance-critical code (games, physics, databases) often stores data as SoA, or "AoSoA" blocks of 8 or 16, for exactly this reason.

**Alignment**: align arrays to 32 bytes for AVX (`aligned_alloc(32, …)`, `.balign 32`), so that no vector load crosses a cache line.

**Intrinsics** expose every SIMD instruction as a C function on types like `__m128` and `__m256` (`#include <immintrin.h>`): `_mm256_loadu_ps`, `_mm256_fmadd_ps`, `_mm_shuffle_epi8` (= `pshufb`). The compiler allocates registers and schedules instructions, while you choose the instructions. Most production SIMD code is written with intrinsics, and reading the generated assembly is how you check it.

```c
// gcc-flags: -mavx2 -mfma
#include <stdio.h>
#include <immintrin.h>

int main(void) {
    float x[8] = {1, 2, 3, 4, 5, 6, 7, 8}, y[8] = {0}, out[8];
    __m256 vx = _mm256_loadu_ps(x), vy = _mm256_loadu_ps(y);
    __m256 va = _mm256_set1_ps(0.5f);                       /* vbroadcastss */
    _mm256_storeu_ps(out, _mm256_fmadd_ps(va, vx, vy));     /* vfmadd...ps */
    for (int i = 0; i < 8; i++) printf("%g ", out[i]);
    printf("\n");
    return 0;
}
```

Press **Compiler output** on that block to see the `vbroadcastss` and `vfmadd` instructions gcc chose.

:::quiz multi
Which statements about AVX are true?
- [x] `vaddps ymm0, ymm1, ymm2` doesn't modify `ymm1` or `ymm2`
- [x] `vpshufb ymm0, ymm1, ymm2` shuffles bytes only within each 128-bit half
- [ ] AVX instructions require 32-byte aligned memory operands
- [x] Writing `xmm0` with a VEX-encoded instruction zeroes bits 128–255 of `ymm0`
- [ ] `vzeroupper` clears all YMM registers including the low halves
> AVX memory operands (except `vmovaps`/`vmovdqa`) have no alignment requirement. VEX-encoded 128-bit operations zero the upper half, while legacy SSE instructions leave it unchanged: that difference is the source of the transition penalty. `vzeroupper` zeroes only bits 128 and up.
:::

## 15.8 SIMD on ARM64 and RISC-V

**ARM64 NEON** (Advanced SIMD) is part of every ARMv8 processor: 32 registers `v0`–`v31` of 128 bits, with the element arrangement written on the register: `v0.4s` (4 × 32-bit), `v1.16b` (16 bytes), `v2.2d` (2 doubles). Loads and stores: `ld1 {v0.4s}, [x0]` (and `ld2`/`ld3`/`ld4`, which **de-interleave** AoS data into separate registers: perfect for RGB pixels); arithmetic: `add v0.4s, v1.4s, v2.4s`, `fmla` (multiply-add), `umaxv` (horizontal maximum across lanes, built in). ARMv9 adds **SVE/SVE2**, scalable vectors whose width (128 to 2048 bits) is a property of the processor, not of the code.

**RISC-V** has the **V extension** (RVV), also vector-length agnostic: `vsetvli` sets how many elements the next instructions process, so the same loop runs on any width and handles the tail automatically. This course's simulator doesn't implement V; on base RISC-V you can still do **SWAR** (SIMD within a register) on the 64-bit integer registers, as the exercise below does.

:::exercise ARM64: add four ints with NEON
Write `void add4(int *dst, const int *a, const int *b)` in ARM64 with NEON: load 4 ints from each source with `ld1`, add them as 4 lanes of 32 bits, store with `st1`.
```arm64 starter
    .text
    .globl add4
add4:
    ld1 {v0.4s}, [x1]
    ld1 {v1.4s}, [x2]
    add v0.2d, v0.2d, v1.2d
    st1 {v0.4s}, [x0]
    ret
```
```arm64 solution
    .text
    .globl add4
add4:
    ld1 {v0.4s}, [x1]          // a[0..3]
    ld1 {v1.4s}, [x2]          // b[0..3]
    add v0.4s, v0.4s, v1.4s    // 4 x 32-bit additions
    st1 {v0.4s}, [x0]          // dst[0..3]
    ret
```
```c tests
void add4(int *dst, const int *a, const int *b);
int main(void) {
    int a[4] = {-1, -2, 2147483647, 10}, b[4] = {1, 20, 1, -10}, d[4];
    add4(d, a, b);
    CHECK_INT(d[0], 0);
    CHECK_INT(d[1], 18);
    CHECK_INT(d[2], -2147483647 - 1);       /* each lane wraps independently */
    CHECK_INT(d[3], 0);
    return CM_DONE();
}
```
- **L4–L5** `ld1 {v0.4s}, [x1]` loads 16 bytes as four 32-bit lanes.
- **L6** The arrangement `.4s` makes the addition four independent 32-bit adds: lane 2 wraps from INT_MAX to INT_MIN without disturbing lane 3. The starter added as `.2d` (two 64-bit lanes), so the carry out of lane 0 (−1 + 1) crossed into lane 1, giving 19 instead of 18.
- **L7** Store the 4 results.
:::

:::exercise RISC-V: SWAR byte addition
Without vector instructions, a 64-bit register can still hold 8 independent bytes. Write `swar_add8(x, y)` in RISC-V returning the 8 byte-wise sums of `x` and `y` modulo 256, with no carry between bytes. Use: `((x & 0x7F7F…7F) + (y & 0x7F7F…7F)) ^ ((x ^ y) & 0x8080…80)`: add the low 7 bits of each byte (which can't carry out of the byte), then fix the top bits with XOR.
```riscv starter
    .globl swar_add8
    .text
swar_add8:
    add a0, a0, a1
    ret
```
```riscv solution
    .globl swar_add8
    .text
swar_add8:
    li t0, 0x7F7F7F7F7F7F7F7F
    and t1, a0, t0             # low 7 bits of every byte of x
    and t2, a1, t0             # ... of y
    add t1, t1, t2             # byte sums of the low parts: carries stop at bit 7 of each byte
    xor t2, a0, a1
    not t0, t0                 # 0x8080...80
    and t2, t2, t0             # top bits of x ^ y
    xor a0, t1, t2             # top bit of each byte = carry-in ^ x7 ^ y7
    ret
```
```riscv tests
    .globl tests
    .text
tests:
    addi sp, sp, -16
    sd ra, 8(sp)
    li a0, 0x0102030405060708
    li a1, 0x1010101010101010
    call swar_add8
    CHECK_EQ a0, 0x1112131415161718, "simple byte sums"
    li a0, 0x00000000000000FF
    li a1, 0x0000000000000001
    call swar_add8
    CHECK_EQ a0, 0, "0xFF + 1 wraps to 0 without carrying into the next byte"
    li a0, 0x8080808080808080
    li a1, 0x8080808080808080
    call swar_add8
    CHECK_EQ a0, 0, "0x80 + 0x80 = 0 in every byte"
    ld ra, 8(sp)
    addi sp, sp, 16
    ret
```
- **L4–L7** Masking off bit 7 of every byte leaves values ≤ 0x7F, so each byte's sum is ≤ 0xFE: no carry crosses into the next byte. The starter's plain 64-bit `add` let `0xFF + 1` carry into the second byte.
- **L8–L11** The correct top bit of each byte is (carry into bit 7) ⊕ x₇ ⊕ y₇. The sum in `t1` already has the carry into bit 7 in that position; XORing with the top bits of x ⊕ y completes it. Any carry *out* of bit 7 is simply dropped, which is the "modulo 256" part.
- SWAR is how C libraries implemented fast string functions before SIMD (the has-zero-byte trick of Module 12 is SWAR), and it still matters on small cores without vector units.
:::

## 15.9 A recipe for vectorising a loop

You can vectorise most loops with the same five steps. Here is the recipe on a real task, making a picture brighter: add `k` to every byte, but stop at 255.

1. **Write the scalar loop, and look for dependencies.** Each pixel depends only on itself, so the iterations can run in any order. Good.
2. **Choose the lane size.** The pixels are bytes, so an `xmm` register holds 16 of them.
3. **Translate the body.** "Add and stop at 255" is exactly `paddusb` (packed add, unsigned, *saturating*, bytes). The `if` has disappeared.
4. **Prepare the constants.** `k` must appear in all 16 lanes. This is called a **broadcast**, and it happens once, before the loop.
5. **Handle the rest.** 100 pixels are 6 blocks of 16 and 4 left over. Finish those with the scalar loop.

Broadcasting a byte takes a few instructions with SSE2: put it in the low lane, then double it up. Bytes become a pair, the pair becomes a 4-byte group, and `pshufd` copies the group to all four places. (SSSE3 has `pshufb` and AVX2 has `vpbroadcastb`, which do it in one step.)

:::exercise Brighten a picture
Write `void brighten(unsigned char *p, long n, int k)` in x86-64 with SSE2: add `k` (0 to 255) to each of the `n` bytes, stopping at 255. `n` can be anything, including 0, and `p` may be unaligned.
:::hint
For the scalar tail: add in 32 bits, compare with 255, and use `cmova` to pick 255. `movdqu` loads and stores without an alignment requirement.
:::
```asm starter
    .intel_syntax noprefix
    .text
    .globl brighten
brighten:
    movd xmm1, edx
    punpcklbw xmm1, xmm1
    punpcklwd xmm1, xmm1
    pshufd xmm1, xmm1, 0
1:  sub rsi, 16
    jl 2f
    movdqu xmm0, xmmword ptr [rdi]
    paddb xmm0, xmm1
    movdqu xmmword ptr [rdi], xmm0
    add rdi, 16
    jmp 1b
2:  ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl brighten
brighten:
    movd xmm1, edx                  # k in the lowest byte
    punpcklbw xmm1, xmm1            # k k
    punpcklwd xmm1, xmm1            # k k k k
    pshufd xmm1, xmm1, 0            # k in all 16 lanes
    mov r8d, 255
1:  sub rsi, 16
    jl 2f                           # fewer than 16 are left
    movdqu xmm0, xmmword ptr [rdi]
    paddusb xmm0, xmm1              # 16 additions that stop at 255
    movdqu xmmword ptr [rdi], xmm0
    add rdi, 16
    jmp 1b
2:  add rsi, 16                     # 0 to 15 bytes remain
    jz 4f
3:  movzx eax, byte ptr [rdi]
    add eax, edx
    cmp eax, 255
    cmova eax, r8d                  # the same rule for one byte
    mov byte ptr [rdi], al
    inc rdi
    dec rsi
    jnz 3b
4:  ret
```
```c tests
void brighten(unsigned char *p, long n, int k);
int main(void) {
    unsigned char a[100], b[100];
    for (int n = 0; n <= 99; n += 11) {
        for (int i = 0; i < 100; i++) a[i] = b[i] = (unsigned char)(i * 7);
        for (int i = 0; i < n; i++) b[i + 1] = (unsigned char)(b[i + 1] + 60 > 255 ? 255 : b[i + 1] + 60);
        brighten(a + 1, n, 60);
        CHECK_MEM(a, b, 100);
    }
    return CM_DONE();
}
```
- **L5–L8** Doubling three times: 1 byte, 2 bytes, 4 bytes, and then `pshufd` copies the 4-byte group everywhere.
- **L10–L11** Subtract first, then look at the sign. When the loop ends, `rsi` is between −16 and −1, and L17 repairs it.
- **L13** `paddusb` saturates. The starter used `paddb`, which wraps around, so bright pixels turned dark: the best-known bug in image code.
- **L19–L26** The tail follows exactly the same rule, one byte at a time. The starter had no tail at all.
- The test calls the function at `a + 1`, a misaligned address, and checks that the bytes before and after are unchanged.
:::

## 15.10 Four things that stop a loop from being vectorised

When a compiler says "loop not vectorised", or your own attempt gives wrong answers, the reason is almost always one of these:

| Obstacle | Example | Way out |
|---|---|---|
| **An iteration needs the previous one** | `x[i] = x[i-1] * a + b` | often none. Sums are an exception, because you may reorder them |
| **Pointers might overlap** | `dst[i] = src[i] + 1` | promise that they don't (`restrict` in C), or check first |
| **The path depends on the data** | `if (a[i] > 0) s += a[i];` | calculate both sides, and choose with a mask |
| **The data is scattered** | one field of an array of structures | change the layout to one array per field (SoA) |

There is a fifth reason, for floating point only: adding in a different order gives a slightly different result, so a C compiler may not vectorise a floating-point sum unless you allow it, for example with `-ffast-math`. In assembly the decision is yours, and so is the responsibility.

:::quiz multi
Which loops can be vectorised as they stand, assuming that the arrays don't overlap?
- [x] `for (i…) c[i] = a[i] * b[i];`
- [ ] `for (i…) a[i+1] = a[i] + 1;`
- [x] `for (i…) if (a[i] < 0) a[i] = 0;`
- [x] `for (i…) s ^= a[i];`
> The second loop needs each new value for the next one. The third becomes a `max` with 0. In the fourth, XOR gives the same result in any order, so you can keep several partial results and combine them at the end.
:::

## This module on one page

- `xmm` holds 16 bytes: 4 floats, 2 doubles, 4 ints or 16 bytes. `ymm` is twice as wide.
- The suffix tells you the lanes: `ps` floats, `pd` doubles, `b` `w` `d` `q` integers.
- `movups` and `movdqu` work at any address. `movaps` crashes if the address isn't aligned.
- A comparison gives a **mask** of all ones or all zeros in each lane. Combine it with AND, or use a blend.
- Every SIMD loop has three parts: set-up, main loop, tail.
- After 256-bit code, run `vzeroupper` before calling SSE code.

**Common mistakes**

| Mistake | Remedy |
|---|---|
| `movaps` on a buffer from anywhere | `movups` |
| No tail loop, or an endless loop for small `n` | test with n = 0, 1, 15, 16 and 17 |
| `paddb` for pixels | `paddusb`, or widen to 16 bits |
| `horizontal add` inside the loop | keep vertical sums, and reduce once at the end |

## Challenge questions

1. **Why four accumulators?** A float dot product written with one `vfmadd231ps` accumulator runs at half the speed of the same loop with two accumulators, on a core that can start two FMAs per cycle with a latency of 4 cycles. Explain, and say how many accumulators reach peak.

:::answer Answer
With one accumulator, each FMA needs the previous FMA's result: a dependency chain with one FMA every 4 cycles (the latency), regardless of how many FMA units exist. Two accumulators give two independent chains (one FMA every 2 cycles). Peak throughput is 2 FMAs per cycle, and each chain can start one FMA every 4 cycles, so you need latency × throughput = 4 × 2 = **8** independent accumulators to keep both units busy every cycle (a few compilers and BLAS kernels use 8–12). Add them together once after the loop. This is the SIMD version of Module 3's dependency-chain lesson, and the reason `-O3` loops are unrolled with several accumulators when `-ffast-math` allows reassociation.
:::

2. **The tail.** Describe three ways to handle the last `n mod 8` elements of an AVX loop, with their trade-offs.

:::answer Answer
(1) **A scalar loop** for the remainder: simple and always correct, but slow for small `n` and duplicates the logic. (2) **Masked operations**: AVX2 `vmaskmovps`/`vpmaskmovd` (or AVX-512 mask registers, Module 16) load and store only the valid lanes, so one extra vector iteration handles the tail without touching memory beyond the array. (3) **Overlapping final vector**: process the last 8 elements (`n − 8` … `n − 1`) with a full vector even if some were already processed; correct for idempotent operations like `dst = f(src)` with separate buffers (and when `n ≥ 8`), not for accumulations or in-place updates that would apply twice. Padding the arrays to a multiple of 8 (allocating extra) is a fourth option when you control the allocation.
:::

3. **AoS to SoA.** An array of 4 RGBA pixels (16 bytes: r0 g0 b0 a0 r1 …) is in `xmm0`. Write one `pshufb` control vector that produces r0 r1 r2 r3 g0 g1 g2 g3 b0 … a3.

:::answer Answer
Destination byte k must take the source byte index: for the red group 0, 4, 8, 12; green 1, 5, 9, 13; blue 2, 6, 10, 14; alpha 3, 7, 11, 15:

```asm norun
    .balign 16
soa: .byte 0,4,8,12, 1,5,9,13, 2,6,10,14, 3,7,11,15
    ...
    pshufb xmm0, xmmword ptr [rip + soa]
```

This is a 4×4 byte transpose in one instruction. ARM64 does it at load time: `ld4 {v0.16b, v1.16b, v2.16b, v3.16b}, [x0]` de-interleaves 16 RGBA pixels into four registers of 16 reds, greens, blues and alphas.
:::

## Plan your project: a SIMD Mandelbrot

Render the Mandelbrot set as ASCII art (say 72 × 28 characters), computing **four pixels at once** with SSE packed floats.

For each pixel at c = (cx, cy): z₀ = 0, z_{k+1} = z_k² + c; count the iterations until |z|² > 4 (the point "escapes") or a maximum (say 255) is reached. Map the count to a character ("very slow escape or never" = `@`, fast = space).

**Design decisions**

- *Four pixels per vector.* Keep 4 values of cx, x, y and the iteration counts in XMM registers. The complex update: x' = x² − y² + cx, y' = 2xy + cy, with `mulps`, `subps`, `addps`.
- *Per-lane termination.* Compute the mask of lanes still inside (`cmpleps` of x² + y² against 4.0). Add the mask's −1 values to an integer counter vector (`psubd counts, mask` adds 1 in active lanes), so lanes that escaped stop counting. Exit the loop when `movmskps` says no lane is active, or at the maximum.
- *Converting counts to characters.* Extract the 4 counts (store to a small buffer, or `pextrd`), and index a character ramp like `" .:-=+*#%@"`.
- *Output*: build each row in a buffer and print it with one `puts` (or `write`).

**Milestones**: (1) a scalar version of one pixel, checked against known points (c = 0 never escapes; c = 1 escapes in 2–3 iterations); (2) the SSE inner loop for 4 pixels; (3) a full row; (4) the image; (5) compare speed with the scalar version.

**Extensions**: AVX (8 pixels) and AVX-512 (16); double precision for deep zooms; a colour image in PPM format.

:::answer Full solution with line-by-line explanation
```asm
    .intel_syntax noprefix
    .equ W, 72
    .equ H, 28
    .equ MAXIT, 255
    .section .rodata
    .balign 16
xmin:  .float -2.2                      # left edge
xstep: .float 0.04                      # width of a character cell (72 * 0.04 = 2.88)
ymax:  .float 1.2                       # top edge
ystep: .float -0.0857                   # height of a cell (28 * 0.0857 = 2.4)
lane:  .float 0, 1, 2, 3                # pixel offsets within a group of 4
four:  .float 4, 4, 4, 4
ramp:  .ascii " .:-=+*#%@"
    .bss
    .balign 16
cnt:   .zero 16                         # 16-byte aligned: movdqa target
row:   .zero W + 1

    .text
    .globl main
main:
    push rbx
    push r12
    push r13
    xor r12d, r12d                         # pixel row j
1:  cvtsi2ss xmm7, r12d                    # cy = ymax + j * ystep, in all lanes
    mulss xmm7, dword ptr [rip + ystep]
    addss xmm7, dword ptr [rip + ymax]
    shufps xmm7, xmm7, 0
    xor r13d, r13d                         # pixel column i (steps of 4)
2:  cvtsi2ss xmm6, r13d                    # cx = xmin + (i + lane) * xstep
    shufps xmm6, xmm6, 0
    addps xmm6, xmmword ptr [rip + lane]
    movss xmm5, dword ptr [rip + xstep]
    shufps xmm5, xmm5, 0
    mulps xmm6, xmm5
    movss xmm5, dword ptr [rip + xmin]
    shufps xmm5, xmm5, 0
    addps xmm6, xmm5
    xorps xmm0, xmm0                       # x = 0
    xorps xmm1, xmm1                       # y = 0
    pxor xmm4, xmm4                        # iteration counts = 0
    mov ecx, MAXIT
3:  movaps xmm2, xmm0
    mulps xmm2, xmm0                       # x^2
    movaps xmm3, xmm1
    mulps xmm3, xmm1                       # y^2
    movaps xmm5, xmm2
    addps xmm5, xmm3                       # x^2 + y^2
    cmpleps xmm5, xmmword ptr [rip + four] # mask: lanes still inside
    movmskps eax, xmm5
    test eax, eax
    jz 4f                                  # all four escaped
    psubd xmm4, xmm5                       # count += 1 in active lanes (mask = -1)
    mulps xmm1, xmm0                       # x*y
    addps xmm1, xmm1                       # 2xy
    addps xmm1, xmm7                       # y = 2xy + cy
    subps xmm2, xmm3                       # x^2 - y^2
    addps xmm2, xmm6
    movaps xmm0, xmm2                      # x = x^2 - y^2 + cx
    dec ecx
    jnz 3b
4:  movdqa xmmword ptr [rip + cnt], xmm4   # the 4 counts
    lea rbx, [rip + row]
    lea rdx, [rip + cnt]
    lea r8, [rip + ramp]
    xor ecx, ecx
5:  mov eax, dword ptr [rdx + rcx*4]       # count of lane ecx
    mov r9d, 9                             # never escaped: '@'
    cmp eax, MAXIT
    jae 6f
    bsr r9d, eax                           # escaped: floor(log2(count)) = 0..7
6:  movzx eax, byte ptr [r8 + r9]          # character from the ramp
    lea r9, [r13 + rcx]
    mov byte ptr [rbx + r9], al            # row[i + lane] = character
    inc ecx
    cmp ecx, 4
    jb 5b
    add r13d, 4
    cmp r13d, W
    jb 2b
    mov byte ptr [rbx + W], 0
    mov rdi, rbx
    call puts@PLT
    inc r12d
    cmp r12d, H
    jb 1b
    xor eax, eax
    pop r13
    pop r12
    pop rbx
    ret
```

- **L2–L4** Image size and iteration limit as assembly constants (W is a multiple of 4, so every row is whole groups of 4 pixels).
- **L5–L13** The view (x from −2.2 in 72 steps of 0.04; y from 1.2 downwards in 28 steps of 0.0857), the lane offsets 0–3, the escape radius² 4.0 in all lanes, and the character ramp. The block is 16-byte aligned and every constant used as a memory operand of a legacy SSE instruction (`lane`, `four`) sits at a multiple of 16. The labels avoid names like `dx`, which the assembler would read as a register in Intel syntax.
- **L14–L17** A 16-byte scratch area for the counts, placed first so it is 16-byte aligned for `movdqa`, and the output row with its terminator. (With `row` first, `cnt` landed at offset 73 and `movdqa` faulted: alignment bugs show up as a SIGSEGV.)
- **L22–L24** `main` saves three callee-saved registers. Three pushes after the return address leave `rsp` 16-byte aligned for `puts`.
- **L26–L29** For each row j: cy = ymax + j·ystep in scalar, then `shufps xmm7, xmm7, 0` broadcasts lane 0 to all four lanes.
- **L31–L39** For each group of 4 columns: cx = xmin + (i + lane)·xstep. Broadcasting i and adding the lane offsets makes the 4 lanes hold 4 neighbouring pixels.
- **L40–L43** z = 0 in all lanes and the counters at 0; `ecx` limits the iterations to MAXIT.
- **L44–L53** |z|² = x² + y², then `cmpleps` produces the mask of lanes still inside the radius. `movmskps` turns the mask into 4 bits; if none is set, all four pixels have escaped and the loop ends early.
- **L54** The mask is −1 (all ones) in active lanes and 0 elsewhere, so `psubd counts, mask` adds 1 exactly to the lanes still iterating: the standard branch-free way to count per lane.
- **L55–L60** The complex update for all 4 lanes: y = 2xy + cy (using the old x), x = x² − y² + cx. Escaped lanes keep iterating (their values grow towards infinity, which is harmless) but no longer count.
- **L61–L62** At most MAXIT iterations.
- **L63–L67** Store the 4 counts to memory and set up pointers to the row, the counts and the ramp.
- **L68–L73** Map each count to a character. A point that never escaped (count = MAXIT) gets ramp[9] = `@`. Otherwise `bsr` (bit scan reverse, Module 8) gives ⌊log₂ count⌋ = 0 … 7, so each character covers twice as many iterations as the previous one; a logarithmic scale shows the detail near the boundary, where escape times grow quickly.
- **L74–L78** Write the character at column i + lane, for the 4 lanes.
- **L79–L81** Next group of 4 columns.
- **L82–L87** Terminate the row and print it with `puts`, then the next row.
- **L88–L92** Return 0.

Output:

```text
                ........................................................
              .............................:::::::--::::::..............
             ...........................:::::::::::@-:::::::::..........
           .........................::::::::::::::-----:::::::::........
          ........................::::::::::::::-=-=@+-=-:::::::::......
         ......................::::::::::::::::--=@@@@@--::::::::::.....
         ....................:::::::::::--=-------#@@@+-----::::=:::....
        ..................:::::::::::::--*##-=@@@@@@@@@@@@@=--=-=-:::...
       ................:::::::::::::::----=@@@@@@@@@@@@@@@@@@@@@=:::::..
       ...........:::::-::::::::::::--*@#@@@@@@@@@@@@@@@@@@@@@@==-:::::.
      ......:::::::::::------+-------=@@@@@@@@@@@@@@@@@@@@@@@@@@@@+::::.
      ...::::::::::::::---*@=+@#@=---=@@@@@@@@@@@@@@@@@@@@@@@@@@@--:::::
      .:::::::::::::----==@@@@@@@@@+=@@@@@@@@@@@@@@@@@@@@@@@@@@@@-::::::
      :::::::::::::--=+=@@@@@@@@@@@@+@@@@@@@@@@@@@@@@@@@@@@@@@@@=:::::::
     .----=@======@+@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@=--:::::::
      :::::::::::::--=+=@@@@@@@@@@@@+@@@@@@@@@@@@@@@@@@@@@@@@@@@-:::::::
      .:::::::::::::----+=@@@@@@@@@+=@@@@@@@@@@@@@@@@@@@@@@@@@@@@-::::::
      ...::::::::::::::---@@=#@+@=---=@@@@@@@@@@@@@@@@@@@@@@@@@@@--:::::
      ......:::::::::::------=-------=@@@@@@@@@@@@@@@@@@@@@@@@@@@@=::::.
       ...........:::::-::::::::::::--*@@@@@@@@@@@@@@@@@@@@@@@@=+-:::::.
       ................:::::::::::::::----=@@@@@@@@@@@@@@@@@@*@@=:::::..
        ..................:::::::::::::--+*+-=@@@@@@@@@@@@@=--=-==:::...
         ....................:::::::::::--=-------*@@@+-----::::+:::....
         ......................::::::::::::::::--=@@@@@--::::::::::.....
          ........................::::::::::::::-=-=@=-=-:::::::::......
           .........................::::::::::::::-----:::::::::........
             ...........................:::::::::::@-:::::::::..........
              .............................:::::::--::::::..............
```

Each of the 2 016 pixels takes up to 255 iterations. Processing 4 per instruction quarters the number of inner-loop iterations, and the early exit (`movmskps` + `jz`) stops a group as soon as all four of its pixels have escaped; the group costs as much as its slowest pixel, which is why SIMD Mandelbrot code is less than 4× faster near the boundary. The AVX version processes 8 pixels per iteration with the same structure, using `vcmpleps` and `vmovmskps`.
:::

## Five books, one chapter

:::merge
all: Line up the data, do the same operation on all lanes, avoid `if`, and treat the leftovers separately.
hyde | is the reference: each family of data movement, shuffle and arithmetic, alignment included.
kusswurm | is the workshop: complete functions on pictures and measurements, with C++ versions for comparison.
armsmith | shows NEON, where the lane layout is written directly on the register.
differ: Hyde explains *instructions* one after the other, and Kusswurm *problems*. This module takes the instructions in the order in which one problem (a loop over an array) needs them, and Module 38 then takes Kusswurm's approach.
:::

**Further reading on this topic**

:::books
agner | Manual 2, the chapter on vector programming | Practical advice, instruction by instruction
:::
