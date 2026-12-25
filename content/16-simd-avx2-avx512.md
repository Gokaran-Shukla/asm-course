---
title: "SIMD II: AVX2 and AVX-512"
part: Part II · x86-64 Core
focus: ★★ Advanced
time: 13 h
summary: Wide vectors in practice. AVX2 integer operations on 256 bits and the 128-bit half rule; reductions across halves (vextracti128); cross-lane permutes (vpermd, vpermq); gathers and masked loads and stores; byte scanning with vpcmpeqb, vpmovmskb, tzcnt and blsr. AVX-512 - 32 ZMM registers, opmask registers k0–k7, merge- and zero-masking, masked tails without scalar loops, compares into masks, vpcompressd and vpexpandd, vpternlogd, embedded broadcast, and the processor frequency question. Detecting features at run time with cpuid and dispatching; ARM SVE and the RISC-V vector extension. Project - an AVX2 substring search that beats glibc's memmem.
tag: Wider registers, and masks that make awkward loop endings disappear.
first: 1,2,4,6
---

Module 15 introduced the SIMD toolbox with 128-bit registers. This module widens it: AVX2 brings every integer operation to 256 bits, and AVX-512 doubles the width again and, more importantly, adds **mask registers** that make tails, conditional stores and filtering simple. Every machine you run on supports SSE2, most support AVX2, and fewer support AVX-512 (the online runner's servers vary), so the graded exercises use AVX2, and the AVX-512 code checks for support before it runs, as production code must.

:::start
plain: Module 15 gave you a tool that handles 16 bytes. This one handles 32, or 64. AVX-512 also brings **mask registers**, which are like masking tape for a painter: cover the lanes that must stay clean, then paint over everything in one stroke.
can: write AVX2 loops, and avoid the 128-bit trap
can: use masks for leftovers and conditions
can: check at run time what the processor supports
words: SIMD, lane, mask, gather, vector register, reduction, throughput, intrinsic, IPC
:::

## 16.1 AVX2 integer operations and the 128-bit halves

AVX2 (Haswell, 2013) extends the integer SSE instructions to YMM registers with VEX three-operand forms: `vpaddd ymm0, ymm1, ymm2` adds 8 ints, `vpcmpeqb` compares 32 bytes, `vpminub`, `vpmaxsd`, `vpmullw`, `vpsadbw`, shifts, and so on. New in AVX2 are **per-lane variable shifts** (`vpsllvd ymm0, ymm1, ymm2`: each lane shifted by its own count), **broadcasts from registers** (`vpbroadcastd ymm0, xmm1`), **gathers** and **full permutes**.

The trap: most 256-bit integer and shuffle instructions are defined as two independent 128-bit operations on the low and high halves (Intel calls the halves "lanes", which collides with our element lanes; we'll say *halves*). `vpshufb`, `vpshufd`, `vpunpcklbw`, `vpalignr`, `vpacksswb` all work within each half. Crossing halves takes one of:

| Instruction | Effect |
|---|---|
| `vextracti128 xmm1, ymm0, 1` | the high 128 bits of `ymm0` into `xmm1` |
| `vinserti128 ymm0, ymm0, xmm1, 1` | replace the high half |
| `vperm2i128 ymm0, ymm1, ymm2, imm` | choose each half from the four input halves |
| `vpermq ymm0, ymm1, imm8` | any permutation of the 4 qwords |
| `vpermd ymm0, ymm_idx, ymm1` | any permutation of the 8 dwords, indices from a register (note the operand order) |

A horizontal reduction of a YMM register therefore starts by folding the high half onto the low half, then continues with the Module 15 steps on XMM.

:::quiz single
`vpshufd ymm0, ymm1, 0x1B` reverses the order of dwords. What do the 8 lanes of `ymm0` hold if `ymm1` = (0, 1, 2, 3, 4, 5, 6, 7), lane 0 first?
- [ ] 7 6 5 4 3 2 1 0
- [x] 3 2 1 0 7 6 5 4
- [ ] 0 1 2 3 4 5 6 7
- [ ] 4 5 6 7 0 1 2 3
> `vpshufd` applies the same 4-dword shuffle to each 128-bit half independently. Reversing all 8 needs `vpermd` with indices 7…0, or `vpshufd` followed by `vpermq ymm0, ymm0, 0x4E` to swap the halves.
:::

:::exercise Sum of an int array with AVX2
Write `int sum_avx2(const int *a, long n)` in x86-64 with AVX2: 8 ints per iteration in a YMM accumulator, then a horizontal reduction to a single int (sums wrap modulo 2³²). `n` is a multiple of 8, possibly 0.
```asm starter
    .intel_syntax noprefix
    .text
    .globl sum_avx2
sum_avx2:
    vpxor xmm0, xmm0, xmm0
    xor eax, eax
1:  cmp rax, rsi
    jae 2f
    vpaddd ymm0, ymm0, ymmword ptr [rdi + rax*4]
    add rax, 8
    jmp 1b
2:  vpshufd xmm1, xmm0, 0x4E
    vpaddd xmm0, xmm0, xmm1
    vpshufd xmm1, xmm0, 0xB1
    vpaddd xmm0, xmm0, xmm1
    vmovd eax, xmm0
    vzeroupper
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl sum_avx2
sum_avx2:
    vpxor xmm0, xmm0, xmm0                        # 8 partial sums = 0 (VEX zeroes the upper half too)
    xor eax, eax
1:  cmp rax, rsi
    jae 2f
    vpaddd ymm0, ymm0, ymmword ptr [rdi + rax*4]  # 8 additions per instruction
    add rax, 8
    jmp 1b
2:  vextracti128 xmm1, ymm0, 1                    # high 4 partial sums
    vpaddd xmm0, xmm0, xmm1                       # fold: 4 partial sums
    vpshufd xmm1, xmm0, 0x4E
    vpaddd xmm0, xmm0, xmm1                       # 2 partial sums (in every pair)
    vpshufd xmm1, xmm0, 0xB1
    vpaddd xmm0, xmm0, xmm1                       # the total, in every lane
    vmovd eax, xmm0
    vzeroupper
    ret
```
```c tests
int sum_avx2(const int *a, long n);
int main(void) {
    int a[24];
    for (int i = 0; i < 24; i++) a[i] = i + 1;
    CHECK_INT(sum_avx2(a, 8), 36);
    CHECK_INT(sum_avx2(a, 24), 300);
    CHECK_INT(sum_avx2(a, 0), 0);
    int b[8] = {2147483647, 1, 0, 0, 0, 0, 0, -5};
    CHECK_INT(sum_avx2(b, 8), 2147483643);    /* 2^31 - 1 + 1 - 5, wrapped */
    return CM_DONE();
}
```
- **L5** `vpxor xmm0, xmm0, xmm0` zeroes all of `ymm0`: VEX-encoded instructions that write an XMM register clear bits 128–255.
- **L9** A memory operand of a VEX instruction needs no alignment.
- **L12–L13** Fold the high half onto the low half. The starter skipped this step and reduced only the low half: elements 4–7 of every group of 8 were lost (sum 10 instead of 36 for the first test).
- **L14–L17** The 4 → 2 → 1 reduction of Module 15.
- **L18–L19** Move lane 0 to `eax`, clean the upper halves, return.
:::

## 16.2 Byte scanning with masks

The pattern of Module 12's SSE `strlen` becomes 32 bytes per step with AVX2, and it's the core of most fast parsers (JSON, CSV, UTF-8 validation):

1. `vpcmpeqb ymm1, ymm0, [p]`: a byte mask of matches;
2. `vpmovmskb eax, ymm1`: 32 bits, bit j for byte j;
3. scalar bit tricks on the mask: `popcnt` to count, `tzcnt` for the first match, `blsr` (BMI1, `x & (x − 1)`) to clear the lowest set bit and move to the next match.

:::quiz single
A `vpmovmskb` mask is `eax` = 0b0010_1000. What do `tzcnt ecx, eax` and then `blsr eax, eax` give?
- [ ] ecx = 5, eax = 0b0000_1000
- [x] ecx = 3, eax = 0b0010_0000
- [ ] ecx = 2, eax = 0b0010_0000
- [ ] ecx = 3, eax = 0b0000_1000
> `tzcnt` counts trailing zeros: the lowest set bit is bit 3, so the first match is byte 3. `blsr` clears that lowest set bit, leaving bit 5 for the next iteration.
:::

:::exercise Count occurrences of a byte
Write `long count_byte(const unsigned char *p, long n, int c)` in x86-64 with AVX2: the number of bytes equal to `c` in `p[0..n-1]`. `n` is a multiple of 32.
```asm starter
    .intel_syntax noprefix
    .text
    .globl count_byte
count_byte:
    vmovd xmm0, edx
    xor eax, eax
    xor ecx, ecx
1:  cmp rcx, rsi
    jae 2f
    vpcmpeqb ymm1, ymm0, ymmword ptr [rdi + rcx]
    vpmovmskb r8d, ymm1
    popcnt r8d, r8d
    add rax, r8
    add rcx, 32
    jmp 1b
2:  vzeroupper
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl count_byte
count_byte:
    vmovd xmm0, edx
    vpbroadcastb ymm0, xmm0                       # c in all 32 bytes
    xor eax, eax                                  # count
    xor ecx, ecx                                  # offset
1:  cmp rcx, rsi
    jae 2f
    vpcmpeqb ymm1, ymm0, ymmword ptr [rdi + rcx]  # 0xFF where p[i] == c
    vpmovmskb r8d, ymm1                           # 32-bit mask
    popcnt r8d, r8d                               # number of matches in this block
    add rax, r8
    add rcx, 32
    jmp 1b
2:  vzeroupper
    ret
```
```c tests
long count_byte(const unsigned char *p, long n, int c);
int main(void) {
    unsigned char b[96];
    for (int i = 0; i < 96; i++) b[i] = (unsigned char)(i % 7);
    CHECK_INT(count_byte(b, 96, 3), 14);
    CHECK_INT(count_byte(b, 32, 0), 5);
    CHECK_INT(count_byte(b, 64, 9), 0);
    for (int i = 0; i < 96; i++) b[i] = 0xAB;
    CHECK_INT(count_byte(b, 96, 0xAB), 96);
    return CM_DONE();
}
```
- **L5–L6** `vmovd` puts `c` in byte 0 (and zeroes everything else); `vpbroadcastb` copies byte 0 to all 32 bytes. The starter compared against `c, 0, 0, …`: only byte 0 of each block could match `c`, the other bytes matched zero.
- **L11–L14** One compare, one mask extraction and one `popcnt` per 32 bytes.
- `popcnt` and `vpbroadcastb` are separate CPU features (POPCNT, AVX2); every AVX2 processor has both.
:::

## 16.3 Gathers and masked loads

`vpgatherdd ymm0, [rdi + ymm1*4], ymm2` loads 8 ints from `rdi + 4·index[i]`, one per lane, for the lanes whose mask (`ymm2`) has the top bit set; the mask register is cleared as lanes complete. Gathers make table lookups and indirect accesses vectorisable, but they cost roughly one load per element: they help when the surrounding arithmetic is vectorised, not as a fast way to load.

`vpmaskmovd ymm0, ymm_mask, [m]` loads only the lanes whose mask dword has the top bit set and **doesn't fault** on masked-off lanes, so it can handle the tail of an array that ends just before an unmapped page. The store form `vpmaskmovd [m], ymm_mask, ymm0` writes only selected lanes.

:::quiz multi
Which statements about gathers are true?
- [x] each lane's address is base + index × scale with the index taken from a vector register
- [x] the mask register is modified by the instruction
- [ ] a gather of 8 elements costs about the same as one `vmovdqu`
- [ ] gathers require the indices to be sorted
> The mask is cleared lane by lane so an interrupted gather can resume. Throughput is roughly one element per cycle on recent Intel cores (much slower on some AMD cores), far from a contiguous load.
:::

:::exercise Table lookup with a gather
Write `void lookup(int *out, const int *table, const int *idx, long n)` with AVX2: `out[i] = table[idx[i]]`, 8 elements per iteration with `vpgatherdd`. `n` is a multiple of 8. Remember that the gather clears its mask register as it completes.
```asm starter
    .intel_syntax noprefix
    .text
    .globl lookup
lookup:
    vpcmpeqd ymm2, ymm2, ymm2
    xor eax, eax
1:  cmp rax, rcx
    jae 2f
    vmovdqu ymm1, ymmword ptr [rdx + rax*4]
    vpgatherdd ymm0, dword ptr [rsi + ymm1*4], ymm2
    vmovdqu ymmword ptr [rdi + rax*4], ymm0
    add rax, 8
    jmp 1b
2:  vzeroupper
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl lookup
lookup:
    xor eax, eax
1:  cmp rax, rcx
    jae 2f
    vmovdqu ymm1, ymmword ptr [rdx + rax*4]       # 8 indices
    vpcmpeqd ymm2, ymm2, ymm2                     # mask: all 8 lanes (cleared by every gather)
    vpgatherdd ymm0, dword ptr [rsi + ymm1*4], ymm2   # ymm0[j] = table[idx[j]]
    vmovdqu ymmword ptr [rdi + rax*4], ymm0
    add rax, 8
    jmp 1b
2:  vzeroupper
    ret
```
```c tests
void lookup(int *out, const int *table, const int *idx, long n);
int main(void) {
    int table[100], idx[24], out[24];
    for (int i = 0; i < 100; i++) table[i] = i * i;
    for (int i = 0; i < 24; i++) { idx[i] = (i * 37) % 100; out[i] = -1; }
    lookup(out, table, idx, 24);
    CHECK_INT(out[0], 0);
    CHECK_INT(out[1], 37 * 37);
    CHECK_INT(out[9], 33 * 33);
    CHECK_INT(out[23], 51 * 51);
    lookup(out, table, idx, 0);
    CHECK_INT(out[0], 0);
    return CM_DONE();
}
```
- **L8** Load 8 indices (32-bit) into `ymm1`.
- **L9** Set the mask to all ones **inside** the loop. The gather clears each lane's mask as it loads it, so after one gather the mask is zero. The starter set it once, before the loop: the second and third gathers loaded nothing and `out[8..23]` received the previous block's values again.
- **L10** `vpgatherdd ymm0, [rsi + ymm1*4], ymm2`: for each lane j, `ymm0[j] = *(int *)(rsi + 4·ymm1[j])`. The addressing uses a *vector* index register (VSIB addressing). The destination, index and mask registers must all be different.
- **L11** Store the 8 results.
- AVX-512 gathers take an opmask instead (`vpgatherdd zmm0{k1}, [rsi + zmm1*4]`), also cleared as elements complete.
:::

## 16.4 AVX-512: wider, and masked

AVX-512 (Skylake-SP 2017, Ice Lake, Sapphire Rapids, AMD Zen 4 and later; not most Intel client processors since Alder Lake) is a family of extensions; the base is AVX-512F, with BW (bytes and words), DQ, VL (the new features on XMM/YMM too), VBMI, VNNI, and more. What it adds:

- **32 ZMM registers** of 512 bits (`zmm0`–`zmm31`; `ymm16`–`ymm31` and `xmm16`–`xmm31` become usable too).
- **8 opmask registers `k0`–`k7`**, one bit per element. Compares write them: `vpcmpgtd k1, zmm0, zmm1`. Nearly every instruction accepts one as a predicate.
- **Masking**: `vaddps zmm0{k1}, zmm1, zmm2` (merge-masking: lanes where k1 is 0 keep their old value of `zmm0`) or `vaddps zmm0{k1}{z}, zmm1, zmm2` (zero-masking: those lanes become 0). Masked loads and stores never fault on masked-off elements.
- **Embedded broadcast**: `vaddps zmm0, zmm1, dword ptr [rdi]{1to16}` broadcasts one float from memory as the operand.
- New operations: `vpcompressd`/`vpexpandd` (pack selected elements contiguously / spread them out), `vpternlogd` (any 3-input bitwise function), `vpermt2d` (permute from two tables), `vplzcntd`, `vpconflictd`, rounding control per instruction.

`k0` is special: as a predicate it means "no mask", so masks live in `k1`–`k7`. Mask instructions: `kmovw k1, eax` / `kmovw eax, k1`, `kandw`, `korw`, `knotw`, `kortestw` (sets ZF if the OR of two masks is zero), and the 8/32/64-bit forms `kmovb`, `kmovd`, `kmovq`.

:::quiz multi
Which statements about AVX-512 are true?
- [x] it has 32 vector registers in 64-bit mode, against 16 for AVX2
- [x] using `k0` as a write mask means "no masking"
- [ ] a masked load faults if a masked-off element lies on an unmapped page
- [x] `vmovdqu32 zmm0{k1}{z}, [rsi]` sets the unselected lanes of `zmm0` to zero
- [ ] mask registers hold one bit per byte of the vector, regardless of element size
> Masked-off elements are never accessed, so they can't fault. Mask registers hold one bit per *element*: 16 bits for 32-bit elements in a ZMM register, 64 bits for bytes (AVX-512BW).
:::

**Masked tails**: with masks, the leftover `r = n mod 16` elements are one more iteration with mask `(1 << r) − 1`, computed with `bzhi` (BMI2: zero the bits from position r up) or a shift. No scalar loop, and no reading past the end.

:::exercise A masked tail with AVX2
Write `void add_any(float *dst, const float *a, const float *b, long n)` with AVX: 8 floats per iteration, and the final `n mod 8` elements with **masked** loads and stores (`vmaskmovps`), no scalar loop. `n` can be anything ≥ 0. Elements after `dst[n-1]` must not be written. The mask has all ones in lane j when j < r, where r = n − i is the number of leftover elements: build it by comparing a broadcast of r with the constant lane indices 0…7.
```asm starter
    .intel_syntax noprefix
    .section .rodata
    .balign 32
idx: .long 0, 1, 2, 3, 4, 5, 6, 7
    .text
    .globl add_any
add_any:
    xor eax, eax
1:  lea r8, [rax + 8]
    cmp r8, rcx
    ja 2f
    vmovups ymm0, ymmword ptr [rsi + rax*4]
    vaddps ymm0, ymm0, ymmword ptr [rdx + rax*4]
    vmovups ymmword ptr [rdi + rax*4], ymm0
    mov rax, r8
    jmp 1b
2:  vzeroupper
    ret
```
```asm solution
    .intel_syntax noprefix
    .section .rodata
    .balign 32
idx: .long 0, 1, 2, 3, 4, 5, 6, 7
    .text
    .globl add_any
add_any:
    xor eax, eax                                  # i
1:  lea r8, [rax + 8]
    cmp r8, rcx
    ja 2f                                         # fewer than 8 left
    vmovups ymm0, ymmword ptr [rsi + rax*4]       # 8 floats
    vaddps ymm0, ymm0, ymmword ptr [rdx + rax*4]
    vmovups ymmword ptr [rdi + rax*4], ymm0
    mov rax, r8
    jmp 1b
2:  mov r8, rcx
    sub r8, rax                                   # r = n - i, 0..7
    vmovd xmm3, r8d
    vpbroadcastd ymm3, xmm3                       # r in all 8 lanes
    vpcmpgtd ymm3, ymm3, ymmword ptr [rip + idx]  # lane j: all ones if r > j
    vmaskmovps ymm0, ymm3, ymmword ptr [rsi + rax*4]  # masked lanes read as 0, never fault
    vmaskmovps ymm1, ymm3, ymmword ptr [rdx + rax*4]
    vaddps ymm0, ymm0, ymm1
    vmaskmovps ymmword ptr [rdi + rax*4], ymm3, ymm0  # write only the r valid lanes
    vzeroupper
    ret
```
```c tests
void add_any(float *dst, const float *a, const float *b, long n);
int main(void) {
    float a[40], b[40], d[40];
    for (int i = 0; i < 40; i++) { a[i] = i; b[i] = 0.5f; d[i] = -1; }
    add_any(d, a, b, 37);
    CHECK_DBL(d[0], 0.5, 0);
    CHECK_DBL(d[16], 16.5, 0);
    CHECK_DBL(d[33], 33.5, 0);
    CHECK_DBL(d[36], 36.5, 0);
    CHECK_DBL(d[37], -1, 0);
    for (int i = 0; i < 40; i++) d[i] = -1;
    add_any(d, a, b, 5);
    CHECK_DBL(d[4], 4.5, 0);
    CHECK_DBL(d[5], -1, 0);
    add_any(d, a, b, 0);
    CHECK_DBL(d[0], 0.5, 0);
    return CM_DONE();
}
```
- **L4** The lane indices 0…7, a 32-byte constant.
- **L8–L16** The main loop processes full blocks of 8 while `i + 8 ≤ n`.
- **L17–L21** The tail: r = n − i (0 to 7) is broadcast to all lanes, and `vpcmpgtd` against the indices produces all ones exactly in lanes 0 … r − 1 (for r = 0, no lane). The starter stopped after the full blocks: `d[32]`–`d[36]` were never computed.
- **L22–L23** `vmaskmovps` loads only the selected lanes; the others become 0 and their memory is not accessed, so reading "past the end" can't fault even at the edge of a page.
- **L25** The masked store writes only the r valid lanes; `d[37]` keeps −1.
- With AVX-512 the same tail is a mask register: `mov r9d, -1` / `bzhi r9d, r9d, r8d` / `kmovw k1, r9d` and then `vmovups zmm0{k1}{z}, [rsi + rax*4]` … `vmovups [rdi + rax*4]{k1}, zmm0` (16 lanes, no comparison needed).
:::

## 16.5 Compress, expand and ternary logic

`vpcompressd zmm0{k1}, zmm1` (or with a memory destination) packs the elements of `zmm1` whose mask bit is set into consecutive lanes, in order. Filtering ("keep the elements that satisfy a condition") becomes: compare → mask, compress-store, advance the output pointer by `popcnt(mask)`. Without AVX-512, the same takes a lookup table of shuffle patterns indexed by the mask.

`vpternlogd zmm0, zmm1, zmm2, imm8` computes any bitwise function of three inputs: the 8-bit immediate is the function's truth table, indexed by the bits (a, b, c) = (zmm0, zmm1, zmm2) as `a·4 + b·2 + c`. Examples: `0x96` is a ⊕ b ⊕ c, `0xE8` is majority(a, b, c), `0xCA` is the bitwise select "a ? b : c". One instruction replaces up to four `and`/`or`/`xor`/`andn`.

:::quiz single
`zmm1` holds the ints 10, 20, 30, …, 160 (lane 0 first) and `k1` = 0b0000_0000_0000_1010. What are the first two lanes of `zmm0` after `vpcompressd zmm0{k1}{z}, zmm1`?
- [ ] 10, 20
- [x] 20, 40
- [ ] 0, 20
- [ ] 20, 0
> Bits 1 and 3 select lanes 1 (20) and 3 (40); compress packs them into lanes 0 and 1, and `{z}` zeroes the rest.
:::

Here is compress with AVX-512, written with intrinsics and guarded by a run-time check, so it prints a message instead of crashing on a processor without AVX-512 (press **Compiler output** to see `vpcompressd` and the `k` registers):

```c
// gcc-flags: -O2
#include <stdio.h>
#include <immintrin.h>

__attribute__((target("avx512f")))
static long keep_positive(int *dst, const int *src, long n) {
    int *out = dst;
    for (long i = 0; i < n; i += 16) {
        __m512i v = _mm512_loadu_si512(src + i);
        __mmask16 m = _mm512_cmpgt_epi32_mask(v, _mm512_setzero_si512());  /* vpcmpgtd k1 */
        _mm512_mask_compressstoreu_epi32(out, m, v);                        /* vpcompressd */
        out += __builtin_popcount(m);
    }
    return out - dst;
}

int main(void) {
    int s[32], d[32];
    for (int i = 0; i < 32; i++) s[i] = (i % 3 == 0) ? i : -i;
    if (!__builtin_cpu_supports("avx512f")) { printf("this processor has no AVX-512\n"); return 0; }
    long k = keep_positive(d, s, 32);
    printf("%ld positive:", k);
    for (long i = 0; i < k; i++) printf(" %d", d[i]);
    printf("\n");
    return 0;
}
```

On a processor with AVX-512 it prints `10 positive: 3 6 9 12 15 18 21 24 27 30` (`s[0]` = 0 isn't positive). The `target("avx512f")` attribute lets the compiler use AVX-512 in this one function, while the rest of the program, including the check, stays runnable anywhere.

## 16.6 Feature detection, dispatch and frequency

Not every x86-64 processor has AVX2, let alone AVX-512 (and a program running on one that doesn't gets SIGILL on the first such instruction). Production code checks at run time with **`cpuid`**: leaf 1 reports SSE4.2, AVX, FMA, POPCNT in `ecx`; leaf 7 reports AVX2, BMI1/2, AVX-512F/BW/VL in `ebx`. For AVX and AVX-512 the operating system must also have enabled saving of the wider registers, which `xgetbv` reports. In C, `__builtin_cpu_supports("avx2")` does all of this; glibc uses the same mechanism (IFUNC, Module 22) to pick `memcpy`/`strlen`/`memchr` variants when a program starts.

The usual structure: one generic implementation, one per feature level, and a function pointer set once at start-up. The x86-64 *micro-architecture levels* name common sets: x86-64-v2 (SSE4.2, POPCNT), v3 (AVX2, FMA, BMI), v4 (AVX-512).

**Frequency**: on some older Intel server cores (Skylake-SP), heavy 512-bit instructions lowered the clock frequency for a while, which could make code that used AVX-512 only occasionally slower overall. Ice Lake and later reduce the effect considerably, and AMD Zen 4 executes 512-bit operations as two 256-bit halves without a frequency penalty. Measure rather than assume (Module 20).

:::quiz multi
Which are correct ways to stay safe on processors without AVX2?
- [x] check `__builtin_cpu_supports("avx2")` (or cpuid + xgetbv) once and call the AVX2 version only if supported
- [ ] catch SIGILL and continue at the next instruction
- [x] compile the AVX2 functions in a separate file with `-mavx2` and the rest without it
- [ ] AVX2 instructions run as slower SSE on old processors automatically
> An unsupported instruction raises #UD (SIGILL); there is no automatic emulation. Isolating the wide code in separate translation units keeps the compiler from using AVX2 in code that runs before the check.
:::

:::quiz single
Which instruction combination computes `(1 << r) − 1` in `eax` correctly for every r from 0 to 32?
- [ ] `mov eax, 1` / `shl eax, cl` / `dec eax` with `cl` = r
- [x] `mov eax, -1` / `bzhi eax, eax, r8d` with `r8d` = r
- [ ] `mov eax, -1` / `shr eax, cl` with `cl` = r
- [ ] `bts eax, r8d` / `dec eax` with eax = 0
> `bzhi` clears the bits at positions ≥ r, and for r ≥ 32 leaves the value unchanged (all ones). `shl` masks its count to 5 bits, so r = 32 shifts by 0 and gives 1 − 1 = 0. The `shr` variant gives the high bits as zeros, i.e. `(1 << (32 − r)) − 1`.
:::

## 16.7 Scalable vectors: ARM SVE and RISC-V V

The ARM and RISC-V designs avoid fixing a width in the instruction set:

- **ARM SVE/SVE2** (Fujitsu A64FX, Graviton 3/4, Neoverse V-series, ARMv9 phones): registers `z0`–`z31` of 128 to 2048 bits, chosen by the hardware; 16 predicate registers `p0`–`p15` (like AVX-512 masks). A loop uses `whilelt p0.s, x1, x2` to build the predicate for "elements i … while i < n", which handles the tail automatically, and `incw x1` to advance by however many 32-bit elements a vector holds.
- **RISC-V V** (RVV 1.0): `vsetvli t0, a2, e32, m1` sets the element width (32 bits) and returns in `t0` how many elements the next instructions process (at most the hardware's maximum, at most the remaining count). The loop is: `vsetvli`, `vle32.v`, operate, `vse32.v`, advance by `t0`. Register grouping (`m2`, `m4`, `m8`) uses several registers as one longer vector.

The same binary then runs on a 128-bit phone core and a 512-bit server core, using the full width of each. This course's RISC-V simulator implements the scalar ISA only, so RVV appears as reading material; NEON runs live.

:::exercise ARM64: sum an int array with NEON
Write `int sum_neon(const int *a, long n)` in ARM64: accumulate 4 ints per iteration in a vector register, then reduce with `addv` (add across vector). `n` is a multiple of 4, possibly 0.
```arm64 starter
    .text
    .globl sum_neon
sum_neon:
    movi v0.4s, #0
    cbz x1, 2f
1:  ld1 {v1.4s}, [x0], #16
    add v0.4s, v1.4s, v1.4s
    subs x1, x1, #4
    b.ne 1b
2:  addv s0, v0.4s
    fmov w0, s0
    ret
```
```arm64 solution
    .text
    .globl sum_neon
sum_neon:
    movi v0.4s, #0              // 4 partial sums
    cbz x1, 2f
1:  ld1 {v1.4s}, [x0], #16      // 4 ints, then x0 += 16 (post-increment)
    add v0.4s, v0.4s, v1.4s     // accumulate
    subs x1, x1, #4
    b.ne 1b
2:  addv s0, v0.4s              // horizontal sum of the 4 lanes
    fmov w0, s0                 // lane 0 to w0
    ret
```
```c tests
int sum_neon(const int *a, long n);
int main(void) {
    int a[12];
    for (int i = 0; i < 12; i++) a[i] = i + 1;
    CHECK_INT(sum_neon(a, 4), 10);
    CHECK_INT(sum_neon(a, 12), 78);
    CHECK_INT(sum_neon(a, 0), 0);
    int b[4] = {-5, 5, -100, 1};
    CHECK_INT(sum_neon(b, 4), -99);
    return CM_DONE();
}
```
- **L4** `movi v0.4s, #0` zeroes the accumulator.
- **L6** `ld1` with a post-increment loads 4 ints and advances the pointer in one instruction.
- **L7** The accumulation adds the new vector to `v0`. The starter wrote `v1 + v1` into `v0`, discarding previous sums: the result was twice the last group.
- **L10** ARM64 has horizontal reductions built in: `addv`, `smaxv`, `uminv`, … (`faddp` for floats). On x86 the same takes the shuffle-and-add ladder.
- **L11** `fmov w0, s0` moves the low 32 bits of the vector register to a general-purpose register.
:::

:::exercise RISC-V: SWAR population count
Without `cpop` (Zbb) or vectors, count the 1 bits of a 64-bit value in RISC-V with the classic SWAR method: add bit pairs, then nibbles, then bytes, then sum the bytes with a multiplication by 0x0101…01 and take the top byte.
```riscv starter
    .globl popcount64
    .text
popcount64:
    li t0, 0x5555555555555555
    srli t1, a0, 1
    and t1, t1, t0
    sub a0, a0, t1
    li t0, 0x3333333333333333
    and t1, a0, t0
    srli a0, a0, 2
    and a0, a0, t0
    add a0, a0, t1
    srli t1, a0, 4
    add a0, a0, t1
    li t0, 0x0F0F0F0F0F0F0F0F
    and a0, a0, t0
    ret
```
```riscv solution
    .globl popcount64
    .text
popcount64:
    li t0, 0x5555555555555555
    srli t1, a0, 1
    and t1, t1, t0
    sub a0, a0, t1             # each 2-bit field = number of 1s in it (0..2)
    li t0, 0x3333333333333333
    and t1, a0, t0
    srli a0, a0, 2
    and a0, a0, t0
    add a0, a0, t1             # each 4-bit field = count (0..4)
    srli t1, a0, 4
    add a0, a0, t1
    li t0, 0x0F0F0F0F0F0F0F0F
    and a0, a0, t0             # each byte = count of its 8 bits (0..8)
    li t0, 0x0101010101010101
    mul a0, a0, t0             # top byte = sum of all 8 bytes
    srli a0, a0, 56
    ret
```
```riscv tests
    .globl tests
    .text
tests:
    addi sp, sp, -16
    sd ra, 8(sp)
    li a0, 0
    call popcount64
    CHECK_EQ a0, 0, "popcount(0)"
    li a0, -1
    call popcount64
    CHECK_EQ a0, 64, "popcount(all ones)"
    li a0, 0x8000000000000001
    call popcount64
    CHECK_EQ a0, 2, "popcount(top and bottom bit)"
    li a0, 0x00F0F0F00000ABCD
    call popcount64
    CHECK_EQ a0, 22, "popcount(0x00F0F0F00000ABCD)"
    ld ra, 8(sp)
    addi sp, sp, 16
    ret
```
- **L4–L7** Within each pair of bits `ab`, the count is `a + b = (ab) − a`: subtracting the high bit from the 2-bit value works because 2a + b − a = a + b.
- **L8–L12** Add neighbouring 2-bit counts into 4-bit fields (masking before adding, since a 4-bit field can hold up to 4).
- **L13–L16** Add neighbouring nibbles; a byte holds at most 8, so one mask after the addition suffices.
- **L17–L19** Multiplying by 0x0101…01 adds each byte into all higher bytes; the top byte ends up with the sum of all 8 bytes (at most 64, no overflow). The starter stopped after the byte step and returned the 8 per-byte counts packed together rather than their sum.
- This is what `__builtin_popcountll` compiles to on cores without a popcount instruction, and the same SWAR ideas work inside each lane of a SIMD register.
:::

:::quiz single
In RVV, what does `vsetvli t0, a2, e32, m1` return in `t0` when `a2` (remaining elements) = 3 and the hardware vector holds 8 elements of 32 bits?
- [ ] 8
- [x] 3
- [ ] 0
- [ ] 32
> `vl` = min(remaining, maximum). The loop's last iteration therefore processes exactly the 3 leftover elements: the tail is handled by the hardware.
:::

:::quiz multi
Which features do AVX-512 masks, SVE predicates and RVV's `vl` have in common?
- [x] they let a loop process a partial final vector without a scalar tail
- [x] memory accesses in inactive elements don't fault
- [ ] they require the vector length to be fixed when the program is compiled
- [ ] they are only available on ARM processors
> All three make the tail part of the vector loop and suppress faults on inactive elements. AVX-512 has a fixed width; SVE and RVV are width-agnostic.
:::

:::quiz single
What does `vpternlogd zmm0, zmm1, zmm2, 0x96` compute?
- [ ] zmm0 AND zmm1 AND zmm2
- [x] zmm0 XOR zmm1 XOR zmm2
- [ ] the majority of the three inputs
- [ ] zmm0 ? zmm1 : zmm2
> The immediate is the truth table: bit (a·4 + b·2 + c) of 0x96 = 10010110₂ is 1 exactly when an odd number of a, b, c are 1: three-way XOR. Majority is 0xE8; select is 0xCA.
:::

:::quiz single
`vaddps zmm0{k1}, zmm1, zmm2` executes with `k1` = 0x00FF. What happens to lanes 8–15 of `zmm0`?
- [ ] they are set to zero
- [x] they keep their previous values
- [ ] they receive zmm1 + zmm2 anyway
- [ ] the instruction faults
> Without `{z}` the masking is merge-masking: unselected lanes of the destination are unchanged. With `{z}` they would be zeroed. Merge-masking creates a dependency on the old value of `zmm0`, zero-masking doesn't.
:::

## 16.8 Overlap the end instead of looping over it

A tail loop is dull to write and slow for short arrays. There is an elegant alternative whenever it does no harm to process an element **twice**: let the last vector overlap the one before.

```text
40 bytes, 32 at a time:

[ 0 ............................ 31 ]
         [ 8 ............................ 39 ]      the last 32 bytes; 24 of them seen twice
```

The address of the last vector is simply `p + n − 32`. When is seeing an element twice harmless?

- **Maximum, minimum, AND, OR, "is there an x?"**: yes. The largest number doesn't change if you look at it again.
- **Copying** from one buffer to another: yes. The same bytes are written twice.
- **Sums and counts**: no. Those would count the overlap double.
- **Changing data in place**, such as "add 1 to each": no, unless you load the last vector *before* the main loop overwrites it.

The method needs at least one full vector, so arrays shorter than that take a separate path. The `memcpy` in the C library uses this idea for nearly every size.

:::exercise The largest byte, without a tail loop
Write `int max_u8(const unsigned char *p, long n)` in x86-64 with AVX2, for `n` ≥ 32. Process whole blocks of 32, and finish with one overlapping block.
:::hint
`vpmaxub ymm0, ymm0, ymmword ptr [...]` keeps 32 maxima. At the end, reduce 32 → 16 → 8 → 4 → 2 → 1 by shifting the upper half down and taking the maximum again.
:::
```asm starter
# gcc-flags: -mavx2
    .intel_syntax noprefix
    .text
    .globl max_u8
max_u8:
    vmovdqu ymm0, ymmword ptr [rdi]
1:  sub rsi, 32
    jl 2f
    vpmaxub ymm0, ymm0, ymmword ptr [rdi]
    add rdi, 32
    jmp 1b
2:  vextracti128 xmm1, ymm0, 1
    vpmaxub xmm0, xmm0, xmm1
    vpsrldq xmm1, xmm0, 8
    vpmaxub xmm0, xmm0, xmm1
    vpsrldq xmm1, xmm0, 4
    vpmaxub xmm0, xmm0, xmm1
    vpsrldq xmm1, xmm0, 2
    vpmaxub xmm0, xmm0, xmm1
    vpsrldq xmm1, xmm0, 1
    vpmaxub xmm0, xmm0, xmm1
    vpextrb eax, xmm0, 0
    vzeroupper
    ret
```
```asm solution
# gcc-flags: -mavx2
    .intel_syntax noprefix
    .text
    .globl max_u8
max_u8:
    lea rdx, [rdi + rsi - 32]                 # the start of the last full vector
    vmovdqu ymm0, ymmword ptr [rdx]           # begin with the end
1:  cmp rdi, rdx
    jae 2f
    vpmaxub ymm0, ymm0, ymmword ptr [rdi]
    add rdi, 32
    jmp 1b
2:  vextracti128 xmm1, ymm0, 1                # 32 lanes -> 16
    vpmaxub xmm0, xmm0, xmm1
    vpsrldq xmm1, xmm0, 8                     # -> 8
    vpmaxub xmm0, xmm0, xmm1
    vpsrldq xmm1, xmm0, 4                     # -> 4
    vpmaxub xmm0, xmm0, xmm1
    vpsrldq xmm1, xmm0, 2                     # -> 2
    vpmaxub xmm0, xmm0, xmm1
    vpsrldq xmm1, xmm0, 1                     # -> 1
    vpmaxub xmm0, xmm0, xmm1
    vpextrb eax, xmm0, 0
    vzeroupper
    ret
```
```c tests
int max_u8(const unsigned char *p, long n);
int main(void) {
    unsigned char a[200];
    int bad = 0;
    for (long n = 32; n < 200; n++)
        for (long at = 0; at < n; at++) {
            memset(a, 3, sizeof a);
            a[n] = 255;                    /* just past the end: must not be seen */
            a[at] = 200;
            if (max_u8(a, n) != 200) bad++;
        }
    CHECK_INT(bad, 0);
    memset(a, 0, sizeof a);
    CHECK_INT(max_u8(a, 32), 0);
    return CM_DONE();
}
```
- **L6–L7** The last vector is taken first. After that the main loop may stop as soon as it reaches it.
- **L8–L12** Whole blocks from the front. The loop condition compares pointers, so there is no counter to get wrong.
- **L13–L22** The usual reduction: fold the upper half onto the lower half, five times.
- The starter looked only at complete blocks, so it missed a maximum among the last `n mod 32` bytes.
:::

## 16.9 Running totals in SIMD: breaking an unbreakable chain

A **prefix sum** turns `3 1 4 1` into `3 4 8 9`: each output is the sum of everything so far. It looks like the forbidden case from section 15.10, since each result needs the one before. Yet it can be vectorised, by *doubling*:

```text
start:                          a    b      c        d
add a copy shifted by 1 lane:   a   a+b    b+c      c+d
add a copy shifted by 2 lanes:  a   a+b   a+b+c   a+b+c+d
```

Two steps for 4 lanes, three for 8: the logarithm of the width. Then add the last total of the previous block to all lanes.

The total *work* is larger than in the scalar loop, but the longest chain of dependent operations is shorter. That trade appears everywhere in parallel computing, from SIMD to GPUs.

:::exercise Prefix sums, four at a time
Write `void prefix_sum(int *a, long n)` in x86-64: replace each element by the sum of all elements up to and including it. `n` is a multiple of 4. Use SSE2 or AVX.
:::hint
`vpslldq xmm1, xmm0, 4` shifts the register up by one int and fills with zeros. `vpshufd xmm2, xmm0, 0xff` copies the highest lane to all four.
:::
```asm starter
# gcc-flags: -mavx2
    .intel_syntax noprefix
    .text
    .globl prefix_sum
prefix_sum:
1:  sub rsi, 4
    jl 2f
    vmovdqu xmm0, xmmword ptr [rdi]
    vpslldq xmm1, xmm0, 4
    vpaddd xmm0, xmm0, xmm1
    vpslldq xmm1, xmm0, 8
    vpaddd xmm0, xmm0, xmm1
    vmovdqu xmmword ptr [rdi], xmm0
    add rdi, 16
    jmp 1b
2:  ret
```
```asm solution
# gcc-flags: -mavx2
    .intel_syntax noprefix
    .text
    .globl prefix_sum
prefix_sum:
    vpxor xmm2, xmm2, xmm2             # the total of all earlier blocks, in every lane
1:  sub rsi, 4
    jl 2f
    vmovdqu xmm0, xmmword ptr [rdi]
    vpslldq xmm1, xmm0, 4              # shifted by one lane
    vpaddd xmm0, xmm0, xmm1
    vpslldq xmm1, xmm0, 8              # shifted by two lanes
    vpaddd xmm0, xmm0, xmm1            # prefix sums inside the block
    vpaddd xmm0, xmm0, xmm2            # plus everything before it
    vmovdqu xmmword ptr [rdi], xmm0
    vpshufd xmm2, xmm0, 0xff           # the new total in all lanes
    add rdi, 16
    jmp 1b
2:  ret
```
```c tests
void prefix_sum(int *a, long n);
int main(void) {
    int a[4] = {3, 1, 4, 1};
    prefix_sum(a, 4);
    CHECK_INT(a[0], 3); CHECK_INT(a[1], 4); CHECK_INT(a[2], 8); CHECK_INT(a[3], 9);
    int b[400], s = 0, bad = 0;
    for (int i = 0; i < 400; i++) b[i] = i * i - 500;
    prefix_sum(b, 400);
    for (int i = 0; i < 400; i++) { s += i * i - 500; bad += b[i] != s; }
    CHECK_INT(bad, 0);
    int c[1] = {42};
    prefix_sum(c, 0);
    CHECK_INT(c[0], 42);
    return CM_DONE();
}
```
- **L10–L13** The two doubling steps. `vpslldq` counts in bytes: 4 bytes are one lane, 8 are two.
- **L14, L16** The **carry** from block to block: the highest lane holds the running total. The starter forgot it, so every block started again from zero.
- The chain between blocks is now one `vpaddd` and one `vpshufd` for four elements, instead of four dependent additions.
:::

## This module on one page

- Most AVX2 instructions work on **two separate 128-bit halves**. Only a few (`vpermd`, `vpermq`, `vextracti128`) cross the middle.
- Scan bytes with `vpcmpeqb`, then `vpmovmskb`, then `tzcnt`.
- An AVX-512 **opmask** `k1` picks the lanes: `{k1}` keeps the others, `{k1}{z}` sets them to zero.
- Leftovers: a mask, a masked load, or an overlapping last vector.
- Ask `cpuid` before you use anything beyond SSE2, and check that the operating system saves the wide registers.

**Common mistakes**

| Mistake | Remedy |
|---|---|
| `vpshufb` across the 128-bit border | it can't: use `vpermd` or `vpermq` |
| An illegal-instruction crash on another machine | dispatch at run time |
| Overlapping vectors for a *sum* | only for operations where twice is harmless |
| Expecting a gather to be fast | it is about as fast as separate loads |

## Challenge questions

1. **Gather or not?** You need `out[i] = table[idx[i]]` for 10⁸ indices into a 1 KiB table of ints. Compare a scalar loop, `vpgatherdd`, and (for a 16-entry table of bytes) `vpshufb`. Which wins, and why?

:::answer Answer
A 1 KiB table stays in L1 cache, so each lookup is an L1 hit in all versions. The **scalar loop** does about 2 loads per element (index and table) and can sustain 2–3 loads per cycle: roughly 1 element per cycle. **`vpgatherdd`** also issues one load per element internally; on Intel cores it achieves a similar or slightly better rate, mainly by saving the index loads and stores, so the gain is modest (often 1.2–2×), and it can be slower on some AMD processors. When the table has only **16 one-byte entries**, `vpshufb` performs 32 lookups in one instruction with one-cycle throughput: 30× or more faster. The lesson: gathers vectorise *addressing*, not *memory bandwidth*; register-resident tables (`vpshufb`, AVX-512 `vpermb` with 64 entries, `vpermi2b` with 128) are the fast path.
:::

2. **The 2-byte filter.** The project's search compares the needle's first and last bytes at 32 positions at once. Why the first and last byte rather than the first two? Estimate the fraction of positions that survive the filter for random lowercase text.

:::answer Answer
Adjacent bytes of text are strongly correlated (`t` followed by `h`, `q` by `u`), so requiring the first two bytes to match filters less than the probabilities suggest; the first and last bytes of a needle are much less correlated, and the last byte compare also tests the far end of the window, where a mismatch is as likely as anywhere. For uniformly random lowercase letters, each byte matches with probability 1/26, so about 1/26² ≈ 0.15 % of positions pass both tests: at 32 positions per vector, a block with any candidate occurs about 1 time in 21, so the expensive full compare runs rarely and the loop runs near memory speed. Real text with common letters (`e`, space) passes more often; Wojciech Muła's analysis of this algorithm suggests choosing the two needle bytes that are rarest in the expected data.
:::

3. **Masked tail versus overlap.** For `dst[i] = a[i] + b[i]` with n = 1 000 003 floats, compare the cost of the AVX-512 masked tail with a scalar tail. When would neither matter?

:::answer Answer
The tail has n mod 16 = 3 elements (1 000 003 = 16 × 62 500 + 3). The masked version does one more vector iteration (a few cycles); the scalar version does 3 scalar iterations (also a few cycles) plus a loop exit branch that may mispredict. Out of 62 501 iterations, both are negligible: the tail matters only when **n is small** (say < 100, where the tail is a large fraction of the work and branch mispredictions on the tail length dominate), or when the function is called millions of times on short arrays. Masks also make code shorter and avoid duplicating the loop body, which is the real benefit for maintainability. For large n, the loop is limited by memory bandwidth (12 bytes per element from DRAM), and neither the width nor the tail strategy changes that.
:::

## Plan your project: a substring search faster than memmem

Write `long find_avx2(const char *h, long n, const char *needle, long k)`, which returns the position of the first occurrence of the k-byte needle (k ≥ 2) in the n-byte haystack, or −1. Use the **first-and-last-byte filter** (the "generic SIMD" algorithm described by Wojciech Muła):

1. Broadcast the needle's first byte F and last byte L to two YMM registers.
2. For a block of 32 candidate start positions i … i + 31, load `h[i..i+31]` and `h[i+k−1..i+k+30]`, compare the first with F and the second with L, AND the results: bit j of the `vpmovmskb` mask is set where both ends match.
3. For each set bit (lowest first, with `tzcnt` and `blsr`), compare the full needle; return the first full match.
4. When fewer than 32 start positions remain, finish with a scalar loop, so no load goes past `h[n−1]`.

Write a C driver that builds a large haystack (64 MiB of pseudo-random letters with the needle near the end), checks the function against a naive search on thousands of random sub-cases (random positions, lengths, needles taken from the text so some are found), and times naive, AVX2 and glibc's `memmem`.

**Milestones**: (1) the naive search in C as the reference; (2) the vector loop without the tail, tested on lengths that are multiples of 32 plus k − 1; (3) the tail; (4) randomized testing; (5) timings.

**Extensions**: AVX-512 with 64 positions per step; special cases k = 1 (`memchr`) and k = 2; choosing the two rarest needle bytes instead of first and last; case-insensitive search.

:::answer Full solution with line-by-line explanation
```asm norun
    .intel_syntax noprefix
    .section .note.GNU-stack,"",@progbits
    .text
    .globl find_avx2
# long find_avx2(const char *h, long n, const char *nd, long k)
# index of the first occurrence of nd[0..k-1] in h[0..n-1], or -1; k >= 2
find_avx2:
    push rbx
    push r12
    push r13
    push r14
    mov rbx, rdi                          # h
    mov r12, rsi                          # n
    mov r13, rdx                          # needle
    mov r14, rcx                          # k
    vpbroadcastb ymm0, byte ptr [r13]     # first needle byte in all 32 lanes
    vpbroadcastb ymm1, byte ptr [r13 + r14 - 1]  # last needle byte
    lea rdx, [rbx + r14 - 1]              # h + k - 1: where the last needle byte lines up
    xor r8d, r8d                          # i = 0
    lea r9, [r12 - 32]
    sub r9, r14
    inc r9                                # last i with a full block: n - k + 1 - 32
1:  cmp r8, r9
    jg 5f                                 # fewer than 32 candidate starts left
    vpcmpeqb ymm2, ymm0, ymmword ptr [rbx + r8]  # h[i+j] == first ?
    vpcmpeqb ymm3, ymm1, ymmword ptr [rdx + r8]  # h[i+j+k-1] == last ?
    vpand ymm2, ymm2, ymm3
    vpmovmskb r10d, ymm2                  # one bit per candidate start j
    test r10d, r10d
    jz 4f
2:  tzcnt r11d, r10d                      # lowest candidate j
    lea rdi, [rbx + r8]
    add rdi, r11                          # h + i + j
    mov rsi, r13
    mov rcx, r14
    repe cmpsb                            # compare the whole needle
    je 6f                                 # all k bytes equal: found
    blsr r10d, r10d                       # clear that bit, try the next candidate
    jnz 2b
4:  add r8, 32
    jmp 1b
5:  lea r9, [r12 + 1]
    sub r9, r14                           # number of start positions n - k + 1
7:  cmp r8, r9
    jge 8f
    lea rdi, [rbx + r8]                   # scalar tail: compare at position i
    mov rsi, r13
    mov rcx, r14
    repe cmpsb
    je 9f
    inc r8
    jmp 7b
6:  lea rax, [r8 + r11]                   # found in the vector loop
    jmp 10f
9:  mov rax, r8                           # found in the tail
    jmp 10f
8:  mov rax, -1
10: vzeroupper
    pop r14
    pop r13
    pop r12
    pop rbx
    ret
```

- **L2** Marks the stack as non-executable when this file is linked with C (otherwise the linker warns and makes the stack executable; see Module 24).
- **L8–L15** Save four callee-saved registers and keep the arguments there: `rdi`, `rsi` and `rcx` are needed by `repe cmpsb`, and `rdx` gets a new role.
- **L16–L17** Broadcast the first and last needle bytes to all 32 byte lanes of `ymm0` and `ymm1`.
- **L18** `rdx` = h + k − 1, so `[rdx + i]` is the haystack byte that lines up with the needle's last byte when the needle starts at i. (An x86 address can't have three registers, so `[rbx + r8 + r14 − 1]` doesn't exist.)
- **L19–L22** The vector loop may run while i ≤ n − k + 1 − 32: then the second load, which reads up to `h[i + k + 30]`, stays within `h[0..n−1]`. The signed comparison handles n < k + 31, where the bound is negative and the vector loop is skipped.
- **L25–L28** Two compares, an AND, and a mask: bit j is set when `h[i+j]` = first and `h[i+j+k−1]` = last.
- **L29–L30** No candidate in this block (the common case): next block.
- **L31–L37** For the lowest candidate j: `repe cmpsb` compares the k needle bytes with the haystack at i + j; ZF = 1 after it means all k bytes matched (the direction flag is clear by the ABI).
- **L38–L39** `blsr` clears the lowest set bit and sets ZF if none remain; then the next candidate.
- **L40–L41** Advance by 32 start positions.
- **L42–L52** The scalar tail tries every remaining start position i < n − k + 1. It also handles inputs shorter than one vector.
- **L53–L57** The three exits: found in the vector loop (i + j), found in the tail (i), not found (−1).
- **L58–L63** `vzeroupper`, restore the saved registers, return.

The driver:

```c norun
#define _GNU_SOURCE
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
long find_avx2(const char *h, long n, const char *nd, long k);
static long find_naive(const char *h, long n, const char *nd, long k) {
    for (long i = 0; i + k <= n; i++) {
        long j = 0;
        while (j < k && h[i + j] == nd[j]) j++;
        if (j == k) return i;
    }
    return -1;
}
static double now(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec + 1e-9 * t.tv_nsec; }
int main(void) {
    long n = 64L << 20;
    char *h = malloc(n);
    unsigned s = 12345;
    for (long i = 0; i < n; i++) { s = s * 1103515245u + 12345u; h[i] = 'a' + (s >> 16) % 26; }
    const char *nd = "assembly";
    long k = strlen(nd);
    memcpy(h + n - 1000, nd, k);
    /* correctness on many random positions and lengths */
    int bad = 0;
    for (int t = 0; t < 2000; t++) {
        long len = 2 + rand() % 40, m = 1 + rand() % 300;
        long a = rand() % (n - 400), b = rand() % (n - 400);
        if (len > m) len = m;
        long r1 = find_naive(h + a, m, h + b, len), r2 = find_avx2(h + a, m, h + b, len);
        if (r1 != r2) bad++;
        r1 = find_naive(h + a, m, h + a + m - len, len); r2 = find_avx2(h + a, m, h + a + m - len, len);
        if (r1 != r2) bad++;
    }
    printf("random checks: %d mismatches\n", bad);
    double t0 = now(); long r = find_naive(h, n, nd, k); double t1 = now();
    printf("naive    : found at %ld, %.1f ms, %.2f GB/s\n", r, 1e3 * (t1 - t0), n / (t1 - t0) / 1e9);
    t0 = now(); r = find_avx2(h, n, nd, k); t1 = now();
    printf("avx2     : found at %ld, %.1f ms, %.2f GB/s\n", r, 1e3 * (t1 - t0), n / (t1 - t0) / 1e9);
    t0 = now(); char *p = memmem(h, n, nd, k); t1 = now();
    printf("memmem   : found at %ld, %.1f ms, %.2f GB/s\n", (long)(p - h), 1e3 * (t1 - t0), n / (t1 - t0) / 1e9);
    return 0;
}
```

The random checks take needles both from random places (usually not found, sometimes found by chance for short needles) and from the end of the searched range (always found, exercising the tail). Built with `gcc -O2 main.c find.s` and run on an AVX-512-class Xeon server:

```text
random checks: 0 mismatches
naive    : found at 67107864, 91.1 ms, 0.74 GB/s
avx2     : found at 67107864, 10.5 ms, 6.42 GB/s
memmem   : found at 67107864, 17.3 ms, 3.89 GB/s
```

The AVX2 search is about 9× faster than the naive loop and 1.6× faster than this glibc's `memmem` (which uses the two-way algorithm, designed for guaranteed linear time on adversarial inputs such as `aaaa…ab`). On such adversarial inputs, the first-and-last-byte filter passes at every position and the full compares make the worst case O(n·k): a real library combines both ideas. The timings vary between runs by about 10 %.
:::

## Five books, one chapter

:::merge
all: Wider registers bring more speed only if the data, the memory and the loop endings keep up. Masks turn endings and conditions into ordinary cases.
kusswurm | spends half of the book here: integers, floating point and matrices, first with AVX2 and then again with AVX-512, so that you see what the masks change.
hyde | explains how to test for a processor feature, and how to deal with blocks that don't fill a register.
differ: Kusswurm assumes that the processor has the extension, and Hyde asks first. Production code needs both: the fast version, and the question (section 16.6).
:::

**Further reading on this topic**

:::books
agner | Manual 2, the chapter on vector programming, and Manual 4 | Costs of every instruction, and how to deal with the lanes
caqa | Chapter 4 | The larger picture: vectors, SIMD and GPUs
:::
