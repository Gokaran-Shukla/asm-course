---
title: "Numerical Kernels with AVX2 and FMA"
part: Part VI · Putting It Together
focus: ★★ Advanced
time: 13 h
summary: The inner loops of scientific computing. Peak floating-point throughput and the roofline model (arithmetic intensity versus memory bandwidth); dot products and reductions with several vector accumulators and fused multiply-add; vectorised polynomial evaluation (Horner and Estrin); stencils with unaligned neighbour loads; matrix-vector products with broadcasts; matrix multiplication - why the naive loop order is slow, register blocking, a 4×8 micro-kernel with eight ymm accumulators, and what limits it; accuracy - FMA rounding, summation order and reproducibility; ARM64 NEON (fmla, faddp) and RISC-V scalar FMA equivalents. Project - a register-blocked DGEMM micro-kernel in x86-64 assembly reaching about 40 % of peak, against naive and vectorised C.
tag: The inner loops of science: sums, polynomials, stencils and matrices at close to full speed.
first: 1,2,3,8
---

Numerical code spends its time in a few small loops: dot products, stencils, matrix products. Those loops are where hand-tuned assembly (and the libraries written in it: OpenBLAS, BLIS, MKL, FFTW) still beats compilers by large factors. This module applies the SIMD (Modules 15–16) and performance (Module 20) material to them. Exercises use AVX2 and FMA, which the online runner supports.

:::start
plain: Most of the time in a scientific program is spent in a handful of tiny loops, called **kernels**. If the kernel uses the hardware well, the whole simulation flies. This module takes the most common ones and shows how to feed the processor's multiply-and-add units in every cycle.
can: estimate the best possible speed of a loop before you write it
can: write AVX2 and FMA kernels that come close
can: calculate a function such as exp from scratch, accurately
words: FMA, SIMD, reduction, latency, throughput, dependency chain, unrolling, ulp, cache line, gather
:::

## 30.1 Peak throughput and the roofline

A core with two 256-bit FMA units performs per cycle 2 FMAs × 4 doubles × 2 floating-point operations = **16 double-precision FLOPs** (32 in single precision; twice that with AVX-512 on cores with two 512-bit units). At 2.8 GHz that's about 45 GFLOP/s per core.

Few kernels reach it, because data must arrive fast enough. The **roofline model** compares a kernel's **arithmetic intensity** (FLOPs per byte moved from memory) with the machine's balance:

| Kernel | FLOPs per element | Bytes per element | Intensity | Bound by |
|---|---|---|---|---|
| dot product `x·y` | 2 | 16 | 0.125 | memory bandwidth |
| `y = a·x + y` (AXPY) | 2 | 24 | 0.08 | memory bandwidth |
| 3-point stencil | 5 | 16 | 0.3 | memory bandwidth |
| n × n matrix product | 2n³ total | 24n² total | ~n/12 | compute (for large n, if blocked) |

With ~15 GB/s of memory bandwidth per core, a kernel with intensity 0.125 can do at most ~2 GFLOP/s on data from DRAM, whatever the instructions: for such kernels, SIMD helps only while data is in cache. Matrix multiplication reuses each element n times, which is why it alone approaches peak, and why its kernel is the classic showcase.

:::quiz single
A kernel reads 24 bytes and performs 2 FLOPs per element on an array much larger than the caches, on a core with 45 GFLOP/s peak and 15 GB/s bandwidth. What's its best possible speed?
- [ ] 45 GFLOP/s
- [x] about 1.25 GFLOP/s (15 GB/s ÷ 24 bytes × 2 FLOPs)
- [ ] 22.5 GFLOP/s
- [ ] 0.6 GFLOP/s
> Memory delivers 15 × 10⁹ / 24 = 0.625 × 10⁹ elements per second, each worth 2 FLOPs. The roofline is the minimum of peak compute and intensity × bandwidth.
:::

## 30.2 Reductions: dot products

A dot product is a reduction: one accumulator would serialise every FMA (latency 4 cycles), so fast code keeps several vector accumulators (Module 20: latency × throughput = 4 × 2 = 8 to saturate both FMA units), combines them at the end, and reduces the final vector horizontally.

:::exercise An AVX2 dot product
Write `double dot(const double *a, const double *b, long n)` in x86-64 with AVX2 and FMA: two ymm accumulators (8 doubles per iteration), combined and reduced to a scalar at the end. `n` is a multiple of 8, possibly 0.
```asm starter
    .intel_syntax noprefix
    .text
    .globl dot
dot:
    vxorpd xmm0, xmm0, xmm0
    vxorpd xmm1, xmm1, xmm1
    xor eax, eax
1:  cmp rax, rdx
    jae 2f
    vmovupd ymm2, ymmword ptr [rdi + rax*8]
    vfmadd231pd ymm0, ymm2, ymmword ptr [rsi + rax*8]
    vmovupd ymm3, ymmword ptr [rdi + rax*8 + 32]
    vfmadd231pd ymm1, ymm3, ymmword ptr [rsi + rax*8 + 32]
    add rax, 8
    jmp 1b
2:  vextractf128 xmm1, ymm0, 1
    vaddpd xmm0, xmm0, xmm1
    vunpckhpd xmm1, xmm0, xmm0
    vaddsd xmm0, xmm0, xmm1
    vzeroupper
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl dot
dot:
    vxorpd xmm0, xmm0, xmm0                               # accumulator 0 (4 doubles)
    vxorpd xmm1, xmm1, xmm1                               # accumulator 1
    xor eax, eax
1:  cmp rax, rdx
    jae 2f
    vmovupd ymm2, ymmword ptr [rdi + rax*8]
    vfmadd231pd ymm0, ymm2, ymmword ptr [rsi + rax*8]     # acc0 += a[i..i+3] * b[i..i+3]
    vmovupd ymm3, ymmword ptr [rdi + rax*8 + 32]
    vfmadd231pd ymm1, ymm3, ymmword ptr [rsi + rax*8 + 32]   # acc1: an independent chain
    add rax, 8
    jmp 1b
2:  vaddpd ymm0, ymm0, ymm1                               # combine the accumulators
    vextractf128 xmm1, ymm0, 1                            # fold 256 -> 128 bits
    vaddpd xmm0, xmm0, xmm1
    vunpckhpd xmm1, xmm0, xmm0                            # fold 128 -> 64 bits
    vaddsd xmm0, xmm0, xmm1                               # the result in xmm0
    vzeroupper
    ret
```
```c tests
// gcc-flags: -mavx2 -mfma
double dot(const double *a, const double *b, long n);
int main(void) {
    double a[16], b[16];
    for (int i = 0; i < 16; i++) { a[i] = i + 1; b[i] = 0.5; }
    CHECK_DBL(dot(a, b, 16), 68.0, 0);
    CHECK_DBL(dot(a, b, 8), 18.0, 0);
    CHECK_DBL(dot(a, b, 0), 0.0, 0);
    return CM_DONE();
}
```
- **L9–L12** Two independent FMA chains, each with a memory operand for `b` (VEX instructions accept unaligned memory operands).
- **L15** Combine the two accumulators first. The starter skipped this line, so the products of elements 4–7 of every block (in `ymm1`) were lost: 18 − 11 = 7 for n = 8. (It even overwrote `xmm1` during the reduction.)
- **L16–L19** The horizontal reduction: high 128 bits onto low, then the high double onto the low one.
:::


:::quiz single
How many independent FMA chains does a core with 2 FMA units and 4-cycle FMA latency need to reach its peak in a dot product?
- [ ] 2
- [ ] 4
- [x] 8
- [ ] 16
> latency × throughput = 4 × 2 = 8 FMAs must be in flight. The exercise's 2 accumulators reach a quarter of peak when the data is in L1.
:::

## 30.3 Polynomials

Polynomial approximations are the core of `exp`, `log`, `sin` implementations. **Horner's** form `((c₃x + c₂)x + c₁)x + c₀` is one FMA per coefficient but a serial chain; **Estrin's** scheme evaluates sub-polynomials in parallel (`(c₃x + c₂)·x² + (c₁x + c₀)`), shortening the chain for high degrees. Vectorising over many x values hides the chain's latency entirely: 4 (or 8) independent evaluations per instruction.

:::exercise Evaluate a cubic for 4 points at once
Write `void poly4(double *y, const double *x, long n, const double *c)` in x86-64 with AVX2/FMA: for each i, y[i] = ((c[3]·x + c[2])·x + c[1])·x + c[0] with x = x[i], 4 values per iteration (`n` a multiple of 4). Broadcast the coefficients once, before the loop.
```asm starter
    .intel_syntax noprefix
    .text
    .globl poly4
poly4:
    vbroadcastsd ymm4, qword ptr [rcx]
    vbroadcastsd ymm5, qword ptr [rcx + 8]
    vbroadcastsd ymm6, qword ptr [rcx + 16]
    vbroadcastsd ymm7, qword ptr [rcx + 24]
    xor eax, eax
1:  cmp rax, rdx
    jae 2f
    vmovupd ymm0, ymmword ptr [rsi + rax*8]
    vmovapd ymm1, ymm4
    vfmadd213pd ymm1, ymm0, ymm5
    vfmadd213pd ymm1, ymm0, ymm6
    vfmadd213pd ymm1, ymm0, ymm7
    vmovupd ymmword ptr [rdi + rax*8], ymm1
    add rax, 4
    jmp 1b
2:  vzeroupper
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl poly4
poly4:
    vbroadcastsd ymm4, qword ptr [rcx]         # c0 in all lanes
    vbroadcastsd ymm5, qword ptr [rcx + 8]     # c1
    vbroadcastsd ymm6, qword ptr [rcx + 16]    # c2
    vbroadcastsd ymm7, qword ptr [rcx + 24]    # c3
    xor eax, eax
1:  cmp rax, rdx
    jae 2f
    vmovupd ymm0, ymmword ptr [rsi + rax*8]    # 4 values of x
    vmovapd ymm1, ymm7                         # p = c3
    vfmadd213pd ymm1, ymm0, ymm6               # p = p*x + c2
    vfmadd213pd ymm1, ymm0, ymm5               # p = p*x + c1
    vfmadd213pd ymm1, ymm0, ymm4               # p = p*x + c0
    vmovupd ymmword ptr [rdi + rax*8], ymm1
    add rax, 4
    jmp 1b
2:  vzeroupper
    ret
```
```c tests
// gcc-flags: -mavx2 -mfma
void poly4(double *y, const double *x, long n, const double *c);
int main(void) {
    double c[4] = {1, 2, 3, 4};          /* 1 + 2x + 3x^2 + 4x^3 */
    double x[8] = {0, 1, 2, -1, 0.5, 3, -2, 10}, y[8];
    poly4(y, x, 8, c);
    CHECK_DBL(y[0], 1, 0);
    CHECK_DBL(y[1], 10, 0);
    CHECK_DBL(y[2], 49, 0);
    CHECK_DBL(y[3], -2, 0);
    CHECK_DBL(y[4], 3.25, 0);
    CHECK_DBL(y[7], 4321, 0);
    return CM_DONE();
}
```
- **L5–L8** One broadcast per coefficient, outside the loop.
- **L13–L16** Horner's scheme starts from the **highest** coefficient. `vfmadd213pd a, b, c` computes a·b + c into a. The starter started from c₀ and added the coefficients in increasing order, computing the polynomial with the coefficients reversed (4 + 3x + 2x² + x³: 10 at x = 1 by coincidence, but 26 instead of 49 at x = 2).
- The 4 lanes are independent evaluations; across loop iterations the out-of-order core overlaps several chains.
:::

## 30.4 Stencils

A stencil updates each point from its neighbours, e.g. the 1-D smoothing y[i] = ¼x[i−1] + ½x[i] + ¼x[i+1]. With SIMD, the neighbours of 4 consecutive points are 4 consecutive values starting one element earlier or later: just **unaligned loads at offsets −1 and +1**. Each input is loaded three times, but from L1 cache, and stencils are usually memory-bound anyway (30.1). 2-D and 3-D stencils add rows at offsets ±n; cache blocking ("tiling") and time-skewing raise their intensity.

:::exercise A three-point stencil
Write `void smooth(double *y, const double *x, long n)` in x86-64 with AVX2/FMA computing y[i] = 0.25·x[i−1] + 0.5·x[i] + 0.25·x[i+1] for i = 1 … n − 2, four at a time (n − 2 is a multiple of 4). Don't write y[0] or y[n−1].
```asm starter
    .intel_syntax noprefix
    .section .rodata
    .balign 8
quarter: .double 0.25
half:    .double 0.5
    .text
    .globl smooth
smooth:
    vbroadcastsd ymm4, qword ptr [rip + quarter]
    vbroadcastsd ymm5, qword ptr [rip + half]
    lea rcx, [rdx - 1]
    mov eax, 1
1:  cmp rax, rcx
    jae 2f
    vmovupd ymm0, ymmword ptr [rsi + rax*8 - 8]
    vaddpd ymm0, ymm0, ymmword ptr [rsi + rax*8 + 16]
    vmulpd ymm0, ymm0, ymm4
    vfmadd231pd ymm0, ymm5, ymmword ptr [rsi + rax*8]
    vmovupd ymmword ptr [rdi + rax*8], ymm0
    add rax, 4
    jmp 1b
2:  vzeroupper
    ret
```
```asm solution
    .intel_syntax noprefix
    .section .rodata
    .balign 8
quarter: .double 0.25
half:    .double 0.5
    .text
    .globl smooth
smooth:
    vbroadcastsd ymm4, qword ptr [rip + quarter]
    vbroadcastsd ymm5, qword ptr [rip + half]
    lea rcx, [rdx - 1]                                 # i runs from 1 to n - 2
    mov eax, 1
1:  cmp rax, rcx
    jae 2f
    vmovupd ymm0, ymmword ptr [rsi + rax*8 - 8]        # x[i-1 .. i+2]
    vaddpd ymm0, ymm0, ymmword ptr [rsi + rax*8 + 8]   # + x[i+1 .. i+4]
    vmulpd ymm0, ymm0, ymm4                            # * 0.25
    vfmadd231pd ymm0, ymm5, ymmword ptr [rsi + rax*8]  # + 0.5 * x[i .. i+3]
    vmovupd ymmword ptr [rdi + rax*8], ymm0            # y[i .. i+3]
    add rax, 4
    jmp 1b
2:  vzeroupper
    ret
```
```c tests
// gcc-flags: -mavx2 -mfma
void smooth(double *y, const double *x, long n);
int main(void) {
    double x[10] = {0, 0, 4, 0, 0, 8, 8, 8, 0, 100}, y[10];
    for (int i = 0; i < 10; i++) y[i] = -1;
    smooth(y, x, 10);
    CHECK_DBL(y[0], -1, 0);
    CHECK_DBL(y[1], 1, 0);
    CHECK_DBL(y[2], 2, 0);
    CHECK_DBL(y[3], 1, 0);
    CHECK_DBL(y[5], 6, 0);
    CHECK_DBL(y[8], 27, 0);
    CHECK_DBL(y[9], -1, 0);
    return CM_DONE();
}
```
- **L15–L16** The left and right neighbours of x[i … i+3] are the 4-element windows starting at i − 1 (byte offset −8) and i + 1 (offset +8). The starter used offset +16 (i + 2), so every "right neighbour" was two places away.
- **L17–L18** ¼(left + right) + ½·centre, with the centre folded in by one FMA.
- **L12–L13** The loop covers i = 1 … n − 2 exactly, so y[0] and y[n−1] are untouched.
:::

## 30.5 Matrix products and register blocking

The obvious triple loop `C[i][j] += A[i][k] · B[k][j]` with k innermost reads B column-wise (a new cache line per element for row-major storage) and does one FMA per two loads: about 1 GFLOP/s. Reordering to i-k-j makes the inner loop a vectorisable AXPY over rows of B and C, several times faster but still limited by loads and stores of C. High-performance kernels use **register blocking**: keep a small tile of C (e.g. 4 rows × 8 columns = 8 ymm registers) in registers for the whole k loop. Each k step then loads 2 vectors of B and broadcasts 4 elements of A to perform **8 FMAs**: 8 FMAs per 6 loads, all accumulators independent. Real libraries add **cache blocking** (packing panels of A and B into contiguous buffers sized for L1/L2) around such a micro-kernel and reach 85–95 % of peak. The project builds the micro-kernel.

:::exercise A 4×4 matrix-vector product with broadcasts
Write `void matvec4(double *y, const double *A, const double *x)` in x86-64 with AVX2/FMA: y = A·x for a 4×4 matrix stored **column-major** (column j is `A[4j .. 4j+3]`). Compute y as the sum over j of x[j] times column j: four broadcasts and four FMAs.
```asm starter
    .intel_syntax noprefix
    .text
    .globl matvec4
matvec4:
    vbroadcastsd ymm1, qword ptr [rdx]
    vmulpd ymm0, ymm1, ymmword ptr [rsi]
    vfmadd231pd ymm0, ymm1, ymmword ptr [rsi + 32]
    vfmadd231pd ymm0, ymm1, ymmword ptr [rsi + 64]
    vfmadd231pd ymm0, ymm1, ymmword ptr [rsi + 96]
    vmovupd ymmword ptr [rdi], ymm0
    vzeroupper
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl matvec4
matvec4:
    vbroadcastsd ymm1, qword ptr [rdx]                # x[0] in all lanes
    vmulpd ymm0, ymm1, ymmword ptr [rsi]              # x[0] * column 0
    vbroadcastsd ymm1, qword ptr [rdx + 8]            # x[1]
    vfmadd231pd ymm0, ymm1, ymmword ptr [rsi + 32]    # + x[1] * column 1
    vbroadcastsd ymm1, qword ptr [rdx + 16]
    vfmadd231pd ymm0, ymm1, ymmword ptr [rsi + 64]    # + x[2] * column 2
    vbroadcastsd ymm1, qword ptr [rdx + 24]
    vfmadd231pd ymm0, ymm1, ymmword ptr [rsi + 96]    # + x[3] * column 3
    vmovupd ymmword ptr [rdi], ymm0
    vzeroupper
    ret
```
```c tests
// gcc-flags: -mavx2 -mfma
void matvec4(double *y, const double *A, const double *x);
int main(void) {
    /* column-major: A = [[1,2,3,4],[5,6,7,8],[9,10,11,12],[13,14,15,16]] */
    double A[16] = {1, 5, 9, 13, 2, 6, 10, 14, 3, 7, 11, 15, 4, 8, 12, 16};
    double x[4] = {1, 0, -1, 2}, y[4];
    matvec4(y, A, x);
    CHECK_DBL(y[0], 1 - 3 + 8, 0);
    CHECK_DBL(y[1], 5 - 7 + 16, 0);
    CHECK_DBL(y[3], 13 - 15 + 32, 0);
    return CM_DONE();
}
```
- **L5–L6** Broadcast x[0] and multiply column 0 (4 consecutive doubles in column-major order).
- **L7–L12** Each further column needs its **own** broadcast. The starter broadcast x[0] once and used it for every column, computing x[0]·(sum of the columns).
- No horizontal reduction is needed: column-major storage lets each output lane accumulate its own row. With row-major storage you'd compute 4 dot products and need reductions (or transpose first).
:::


:::quiz multi
In the 4×8 micro-kernel, which loads does each k step perform?
- [x] two 256-bit loads of a row segment of B
- [x] four broadcasts of single elements of A
- [ ] a load and a store of the C tile
- [ ] 32 scalar loads of A
> C stays in registers for the whole k loop and is touched only before and after it. Each step's 6 loads feed 8 FMAs.
:::

## 30.6 Accuracy and reproducibility

- **FMA** rounds once, so `a·b + c` with FMA can differ in the last bit from separate multiply and add; usually more accurate, but different. Compilers contract `a*b + c` into FMA when allowed (`-ffp-contract=fast`, GCC's default outside strict ISO mode).
- **Summation order**: SIMD and multiple accumulators add in a different order than the sequential loop. For well-conditioned sums the differences are tiny, but results aren't bitwise reproducible across vector widths, thread counts or library versions. Kahan or pairwise summation (Module 14) reduce the error; reproducible-BLAS libraries fix the order.
- **Denormals** slow everything down (Module 20); numerical codes often enable FTZ/DAZ.

## 30.7 ARM64 and RISC-V

NEON: `fmla v0.2d, v1.2d, v2.2d` (2 doubles; 4 floats with `.4s`), `fmla` by element (`v0.2d, v1.2d, v2.d[1]`: a built-in broadcast, ideal for matrix kernels), `faddp` for pairwise reduction, `ld1`/`ld1r` (load and replicate). Server cores (Neoverse V1/V2) also run SVE with longer vectors. RISC-V: `fmadd.d` in scalar code; RVV's `vfmacc.vf` (vector × scalar accumulate) for kernels.

:::exercise ARM64: a NEON dot product
Write `double dot_neon(const double *a, const double *b, long n)` in ARM64 with NEON: `fmla` on 2 doubles per iteration (`n` even, possibly 0), then `faddp` to add the two lanes into `d0`, the return register.
```arm64 starter
    .text
    .globl dot_neon
dot_neon:
    movi v0.2d, #0
    cbz x2, 2f
1:  ld1 {v1.2d}, [x0], #16
    ld1 {v2.2d}, [x1], #16
    fmla v0.2d, v1.2d, v2.2d
    subs x2, x2, #2
    b.ne 1b
2:  ret
```
```arm64 solution
    .text
    .globl dot_neon
dot_neon:
    movi v0.2d, #0                 // two partial sums
    cbz x2, 2f
1:  ld1 {v1.2d}, [x0], #16
    ld1 {v2.2d}, [x1], #16
    fmla v0.2d, v1.2d, v2.2d       // v0 += v1 * v2, lane-wise, fused
    subs x2, x2, #2
    b.ne 1b
2:  faddp d0, v0.2d                // d0 = lane 0 + lane 1
    ret
```
```c tests
double dot_neon(const double *a, const double *b, long n);
int main(void) {
    double a[6] = {1, 2, 3, 4, 5, 6}, b[6] = {1, 1, 1, 1, 1, 1};
    CHECK_DBL(dot_neon(a, b, 6), 21.0, 0);
    CHECK_DBL(dot_neon(a, b, 2), 3.0, 0);
    CHECK_DBL(dot_neon(a, b, 0), 0.0, 0);
    return CM_DONE();
}
```
- **L6–L8** Load 2 doubles from each array and accumulate their products with one fused multiply-add per lane.
- **L11** `faddp d0, v0.2d` adds the two lanes into the scalar `d0`. The starter returned `v0` as it was: `d0` is lane 0, the sum of the even-indexed products only (9 instead of 21).
:::

:::exercise RISC-V: a scalar FMA dot product
Write `dot_rv(a, b, n)` in RISC-V returning in `fa0` the dot product of `n` doubles at `a` and `b`, using `fmadd.d`.
```riscv starter
    .globl dot_rv
    .text
dot_rv:
    fmv.d.x fa0, zero
1:  beqz a2, 2f
    fld ft0, 0(a0)
    fld ft1, 0(a1)
    fmsub.d fa0, ft0, ft1, fa0
    addi a0, a0, 8
    addi a1, a1, 8
    addi a2, a2, -1
    j 1b
2:  ret
```
```riscv solution
    .globl dot_rv
    .text
dot_rv:
    fmv.d.x fa0, zero              # sum = 0.0
1:  beqz a2, 2f
    fld ft0, 0(a0)
    fld ft1, 0(a1)
    fmadd.d fa0, ft0, ft1, fa0     # sum = a[i] * b[i] + sum
    addi a0, a0, 8
    addi a1, a1, 8
    addi a2, a2, -1
    j 1b
2:  ret
```
```riscv tests
    .globl tests
    .data
    .balign 8
va: .double 1.0, 2.0, 3.0
vb: .double 4.0, 5.0, 6.0
    .text
tests:
    addi sp, sp, -16
    sd ra, 8(sp)
    la a0, va
    la a1, vb
    li a2, 3
    call dot_rv
    fcvt.l.d a0, fa0
    CHECK_EQ a0, 32, "1*4 + 2*5 + 3*6"
    ld ra, 8(sp)
    addi sp, sp, 16
    ret
```
- **L8** `fmadd.d rd, rs1, rs2, rs3` = rs1·rs2 + rs3. The starter's `fmsub.d` computed a·b − sum, alternating signs (32 became 18 − (10 − 4) = 12).
- A single accumulator makes this latency-bound (Module 20); unrolling with 2–4 accumulators in `ft` registers speeds it up on out-of-order RISC-V cores.
:::

:::quiz multi
Which statements about the 4×8 register-blocked matrix kernel are true?
- [x] it keeps 32 elements of C in 8 ymm registers for the whole k loop
- [x] each k step performs 8 FMAs using 2 vector loads of B and 4 broadcasts of A
- [ ] it needs no stores to C at all
- [ ] it works only for square matrices
> C is read and written once per tile, after the k loop. The register budget (16 ymm registers: 8 accumulators, 2 for B, 1 for the broadcast) limits the tile size; AVX-512's 32 registers allow larger tiles.
:::

:::quiz single
Why is the naive i-j-k matrix multiplication of row-major matrices slow even though it performs the same FLOPs?
- [ ] it uses division
- [x] its inner loop walks down a column of B, touching a new cache line (and often a new page) for every element, and its single accumulator serialises the additions
- [ ] it can't use floating point
- [ ] the compiler refuses to optimise it
> Stride-n accesses waste 7/8 of each cache line and defeat the prefetcher; the dependent sum is a latency chain. Reordering the loops or blocking fixes both.
:::

:::quiz single
A dot product of two 1 GiB arrays runs at 1.9 GFLOP/s, and a colleague proposes AVX-512 to make it faster. What's your answer?
- [ ] AVX-512 doubles the speed
- [x] it won't help much: the kernel is memory-bound (0.125 FLOP/byte), so it's limited by bandwidth, not by vector width
- [ ] use more accumulators
- [ ] switch to single precision for 4× speed
> 1.9 GFLOP/s × 8 bytes per FLOP = ~15 GB/s, the memory bandwidth. Single precision halves the bytes per element and can nearly double the speed, but wider vectors and more accumulators don't.
:::

:::quiz single
Two runs of the same SIMD sum, one compiled for SSE2 and one for AVX2, give results differing in the last digit. Why?
- [ ] one of them has a bug
- [x] they add the elements in different orders (2 vs 4 partial sums per register), and floating-point addition isn't associative
- [ ] AVX2 uses less precise arithmetic
- [ ] denormals
> Both are correct roundings of different expression trees. Reproducibility across vector widths requires fixing the summation order.
:::


:::quiz single
Which instruction moves one double from memory into all 4 lanes of a ymm register?
- [ ] `vmovupd`
- [x] `vbroadcastsd`
- [ ] `vpermpd`
- [ ] `vinsertf128`
> `vbroadcastsd ymm, m64` replicates the element. In AVX-512 an embedded broadcast (`{1to8}`) can do the same directly in an arithmetic instruction's memory operand.
:::

## 30.8 Where exp() comes from

A processor can add, multiply and divide. It can't do `exp`, `sin` or `log`. Library functions build them from three steps, and you can do it too:

1. **Range reduction.** Bring any x into a small interval, where the function is tame. For the exponential, write x = k·ln 2 + r, with an integer k and |r| ≤ ln 2 / 2 ≈ 0.35. Then eˣ = 2ᵏ · eʳ.
2. **Approximation.** On the small interval, a polynomial is enough: eʳ ≈ 1 + r + r²/2 + r³/6 + … Because r is small, the terms shrink quickly.
3. **Reconstruction.** Multiplying by 2ᵏ needs no multiplication at all. The exponent field of a double is an integer, so you can *build* 2ᵏ from bits: (k + 1023) << 52.

The delicate point is step 1. k·ln 2 is much larger than r, so the subtraction x − k·ln 2 cancels most of the digits, and any error in ln 2 appears in full. The cure is due to Cody and Waite: split ln 2 into a high part with many zero bits at the end, so that k × high is *exact*, and a tiny low part. Subtract one after the other.

:::exercise Your own exponential function
Complete `double my_exp(double x)` in C for |x| ≤ 700, to a relative error below 10⁻¹³. The constants are given. The starter's polynomial is too short, and it uses only the high part of ln 2.
:::hint
Taylor terms up to r¹³/13! are enough for |r| ≤ 0.35. Horner's rule from the top: p = 1; for i = 13 … 1: p = 1 + p·r/i.
:::
```c starter
static const double LN2_HI = 6.93147180369123816490e-01, LN2_LO = 1.90821492927058770002e-10;
double my_exp(double x) {
    double k = nearbyint(x * 1.4426950408889634);
    double r = x - k * LN2_HI;
    double p = 1.0;
    for (int i = 5; i >= 1; i--) p = 1.0 + p * r / i;
    uint64_t bits = (uint64_t)((int64_t)k + 1023) << 52;
    double scale;
    memcpy(&scale, &bits, 8);
    (void)LN2_LO;
    return p * scale;
}
```
```c solution
static const double LN2_HI = 6.93147180369123816490e-01, LN2_LO = 1.90821492927058770002e-10;
double my_exp(double x) {
    double k = nearbyint(x * 1.4426950408889634);          // x / ln 2, rounded to an integer
    double r = (x - k * LN2_HI) - k * LN2_LO;              // the small rest, in two steps
    double p = 1.0;
    for (int i = 13; i >= 1; i--) p = 1.0 + p * r / i;     // Taylor series, by Horner's rule
    uint64_t bits = (uint64_t)((int64_t)k + 1023) << 52;   // the bits of 2^k
    double scale;
    memcpy(&scale, &bits, 8);
    return p * scale;
}
```
```c tests
int main(void) {
    CHECK_DBL(my_exp(0.0), 1.0, 0);
    CHECK_DBL(my_exp(1.0), 2.718281828459045, 1e-14);
    double worst = 0;
    for (int i = -7000; i <= 7000; i++) {
        double x = i * 0.1, e = fabs(my_exp(x) / exp(x) - 1);
        if (e > worst) worst = e;
    }
    CHECK(worst < 1e-13);
    return CM_DONE();
}
```
- **L3** `nearbyint` compiles to `roundsd` or `vrndscalesd` if the processor has it.
- **L4** Two subtractions, first the large exact part, then the small correction. With only the high part, the error grows with k, up to about 10⁻⁷ at the ends of the range.
- **L6** Thirteen terms: 0.35¹⁴/14! is about 5 · 10⁻¹⁸, below the rounding error. Production code uses fewer terms with specially fitted (*minimax*) coefficients, and replaces the division by constants.
- **L7–L9** Building a power of two from bits. For k outside −1022 … 1023 the exponent field would overflow, which is why real libraries have extra cases for very large and very small results.
- Vectorised, the same steps calculate four exponentials at once. That is how the vector mathematics libraries work.
:::

## 30.9 Complex numbers in SIMD

Quantum mechanics, signal processing and Fourier transforms calculate with complex numbers, usually stored as pairs: `re im re im`. The product

(a + bi)(c + di) = (ac − bd) + (ad + bc)i

mixes additions, subtractions and *both* halves of each number. That doesn't look like SIMD, but AVX has instructions made for it. For two complex numbers per `ymm` register:

| Step | Instruction | Lanes for one number |
|---|---|---|
| double the real parts of x | `vmovddup` | a, a |
| double the imaginary parts of x | `vpermilpd …, 0xF` | b, b |
| swap the halves of y | `vpermilpd …, 0x5` | d, c |
| multiply | `vmulpd` | b·d, b·c |
| the finish | `vfmaddsub231pd` | a·c **−** b·d, a·d **+** b·c |

`vfmaddsub` subtracts in the even lanes and adds in the odd ones, exactly the pattern of the formula.

:::exercise Multiply arrays of complex numbers
Write `void cmul(double *z, const double *x, const double *y, long n)` in x86-64 with AVX2 and FMA: z[k] = x[k] · y[k] for `n` complex numbers stored as `re, im` pairs. `n` is even.
:::hint
`vfmaddsub231pd A, B, C` calculates B × C − A in even lanes, and B × C + A in odd lanes. So first put the products with b into A.
:::
```asm starter
# gcc-flags: -mavx2 -mfma
    .intel_syntax noprefix
    .text
    .globl cmul
cmul:
1:  sub rcx, 2
    jl 2f
    vmovupd ymm0, ymmword ptr [rsi]
    vmovupd ymm1, ymmword ptr [rdx]
    vmovddup ymm2, ymm0
    vpermilpd ymm3, ymm0, 0xF
    vpermilpd ymm4, ymm1, 0x5
    vmulpd ymm5, ymm3, ymm4
    vfmadd231pd ymm5, ymm2, ymm1
    vmovupd ymmword ptr [rdi], ymm5
    add rsi, 32
    add rdx, 32
    add rdi, 32
    jmp 1b
2:  vzeroupper
    ret
```
```asm solution
# gcc-flags: -mavx2 -mfma
    .intel_syntax noprefix
    .text
    .globl cmul
cmul:
1:  sub rcx, 2                          # two complex numbers per round
    jl 2f
    vmovupd ymm0, ymmword ptr [rsi]     # a b | a' b'
    vmovupd ymm1, ymmword ptr [rdx]     # c d | c' d'
    vmovddup ymm2, ymm0                 # a a
    vpermilpd ymm3, ymm0, 0xF           # b b
    vpermilpd ymm4, ymm1, 0x5           # d c
    vmulpd ymm5, ymm3, ymm4             # b*d  b*c
    vfmaddsub231pd ymm5, ymm2, ymm1     # a*c - b*d   a*d + b*c
    vmovupd ymmword ptr [rdi], ymm5
    add rsi, 32
    add rdx, 32
    add rdi, 32
    jmp 1b
2:  vzeroupper
    ret
```
```c tests
void cmul(double *z, const double *x, const double *y, long n);
int main(void) {
    double x[8] = {1, 2, 0, 1, 3, -1, 2.5, 0}, y[8] = {3, 4, 0, 1, 3, 1, 2, -4}, z[8] = {0};
    cmul(z, x, y, 4);
    CHECK_DBL(z[0], -5, 0); CHECK_DBL(z[1], 10, 0);      /* (1+2i)(3+4i) */
    CHECK_DBL(z[2], -1, 0); CHECK_DBL(z[3], 0, 0);       /* i * i = -1 */
    CHECK_DBL(z[4], 10, 0); CHECK_DBL(z[5], 0, 0);       /* a number times its conjugate */
    CHECK_DBL(z[6], 5, 0); CHECK_DBL(z[7], -10, 0);
    return CM_DONE();
}
```
- **L10–L12** Three shuffles, all within the 128-bit halves, so they cost one cycle each.
- **L13–L14** One multiplication and one combined step give both parts. The starter used the ordinary `vfmadd`, which *adds* everywhere, so i × i came out as +1.
- If you store the real and the imaginary parts in two separate arrays (SoA), no shuffles are needed at all. For large jobs that is often the faster layout.
:::

## This module on one page

- Peak speed = width × 2 FMA units × clock. For AVX2 doubles that is 16 operations per cycle.
- To keep two units with a latency of 4 busy, you need 8 independent FMAs in flight.
- If the data doesn't fit in the cache, memory bandwidth sets the speed, not arithmetic.
- Horner's rule is short, but it is one long chain. Estrin's scheme shortens the chain.
- Matrix product: keep a small block of the result in registers, and keep the data for it in the cache.
- Elementary functions: reduce the range, use a polynomial, build 2ᵏ from bits.

**Common mistakes**

| Mistake | Remedy |
|---|---|
| One accumulator in a vectorised sum | use 4 to 10 |
| Comparing with the scalar result bit by bit | the order of additions differs: allow a few ulps |
| Benchmarks that fit in L1 only | test sizes for each level of the cache |
| Slowness with tiny numbers | subnormals: set FTZ and DAZ if that is acceptable |

## Challenge questions

1. **How far from peak?** The project's kernel reaches about 17.5 GFLOP/s on a core whose peak is about 45 GFLOP/s. List the main reasons and what a production library does about each.

:::answer Answer
(1) **No cache blocking**: for each 4×8 tile the kernel streams a full 512-row panel of B (8 columns × 512 rows × 8 bytes = 32 KiB) from L2 or L3, with rows 4 KiB apart, so the loads of B often miss L1 and hit L2 or worse; libraries pack panels of B into contiguous buffers sized for L1/L2 and reuse them across many tiles. (2) **The 4×8 tile is small**: 8 FMAs per 6 loads/broadcasts, while two FMA units and two load ports favour a higher FMA:load ratio; production AVX2 kernels use 6×16 or 8×12 (12 accumulators of ymm). (3) **The A accesses are strided** (4 rows, 4 KiB apart): packing A into a contiguous micro-panel fixes this. (4) **Loop overhead and the tile write-back** are amortised over only n = 512 iterations; (5) the core's actual frequency under AVX load may be lower than the nominal peak assumption. With packing and a larger tile, OpenBLAS or BLIS reach ~85–90 % of peak on the same machine.
:::

2. **Estrin vs Horner.** For a degree-7 polynomial evaluated for one x, compare the critical-path length (in FMA latencies) of Horner and of Estrin's scheme. When does Horner win anyway?

:::answer Answer
Horner is a chain of 7 FMAs: 7 × 4 = 28 cycles of latency. Estrin computes x², x⁴ (2 multiplies, in parallel with the first level), then four degree-1 pairs (c₁x + c₀, c₃x + c₂, …) in parallel, combines them pairwise with x² (2 FMAs in parallel), then once with x⁴: a critical path of about 3 FMA levels plus the x² and x⁴ chain, roughly 3–4 × 4 = 12–16 cycles. Horner wins when many independent evaluations are in flight (a vectorised loop over many x values, as in the poly4 exercise): throughput, not latency, is then the limit, and Horner uses the fewest operations (7 FMAs versus ~9–10 operations for Estrin). Estrin helps for a single evaluation or short loops.
:::

3. **Stencil intensity.** The 3-point stencil loads each element three times. Why doesn't that triple its memory traffic, and how would you raise its arithmetic intensity for many time steps?

:::answer Answer
The three loads hit the same cache lines within a few iterations: only the first touch of each line comes from memory, so DRAM traffic stays at about one read of x and one write of y per element (16 bytes, plus the write-allocate read of y if streaming stores aren't used). The extra loads cost L1 bandwidth, not memory bandwidth. To raise intensity across many time steps, apply several steps to a cache-sized block before moving on (**temporal blocking** / time skewing, or wavefront schemes): each element loaded from DRAM then receives k updates, multiplying FLOPs per byte by k, at the price of redundant computation at block edges.
:::

## Plan your project: a register-blocked DGEMM micro-kernel

Write the micro-kernel of a double-precision matrix multiplication C = A·B (n × n, row-major) in x86-64 with AVX2 and FMA, drive it from C, and compare it with two C versions.

**Design**

- `kernel4x8(A, B, C, n)` computes a 4 × 8 tile of C: rows i … i+3, columns j … j+7. Its arguments point at row i of A, column j of B, and element (i, j) of C; `n` is the row stride.
- 8 accumulators (`ymm0`–`ymm7`): 2 per row of the tile, each holding 4 doubles.
- For each k: load B[k][j … j+3] and B[k][j+4 … j+7], then for each of the 4 rows broadcast A[i+r][k] and do 2 FMAs. Advance the B pointer by one row.
- After the k loop, add the tile into C (C is zeroed beforehand by the driver).
- The driver calls the kernel for every tile (n a multiple of 8), and compares it with a naive i-j-k triple loop and the vectorisable i-k-j order, best of 3 runs each, and checks the largest difference from the naive result.

**Milestones**: (1) a 4×4 version with one accumulator per row; (2) 4×8; (3) the driver and timing; (4) compare with the peak estimate from 30.1.

**Extensions**: packing B panels into contiguous buffers; a 6×16 tile with 12 accumulators; edge handling for n not a multiple of the tile; AVX-512 with 8 doubles per register and 32 registers; compare with OpenBLAS (`cblas_dgemm`).

:::answer Full solution with line-by-line explanation
```asm norun
    .intel_syntax noprefix
    .section .note.GNU-stack,"",@progbits
    .text
# void kernel4x8(const double *A, const double *B, double *C, long n)
# C[0..3][0..7] += A[0..3][0..n-1] * B[0..n-1][0..7]  (row-major, row stride n)
# A points at row i of A, B at column j of B, C at element (i, j) of C.
    .globl kernel4x8
kernel4x8:
    lea r8, [rcx*8]                      # row stride in bytes
    vxorpd ymm0, ymm0, ymm0              # 8 accumulators = a 4 x 8 tile of C
    vxorpd ymm1, ymm1, ymm1
    vxorpd ymm2, ymm2, ymm2
    vxorpd ymm3, ymm3, ymm3
    vxorpd ymm4, ymm4, ymm4
    vxorpd ymm5, ymm5, ymm5
    vxorpd ymm6, ymm6, ymm6
    vxorpd ymm7, ymm7, ymm7
    lea r9, [rdi + r8]                   # row 1 of A
    lea r10, [rdi + r8*2]                # row 2
    lea r11, [r9 + r8*2]                 # row 3
    xor eax, eax                         # k
1:  vmovupd ymm8, ymmword ptr [rsi]      # B[k][j .. j+3]
    vmovupd ymm9, ymmword ptr [rsi + 32] # B[k][j+4 .. j+7]
    vbroadcastsd ymm10, qword ptr [rdi + rax*8]   # A[i][k]
    vfmadd231pd ymm0, ymm10, ymm8
    vfmadd231pd ymm1, ymm10, ymm9
    vbroadcastsd ymm10, qword ptr [r9 + rax*8]    # A[i+1][k]
    vfmadd231pd ymm2, ymm10, ymm8
    vfmadd231pd ymm3, ymm10, ymm9
    vbroadcastsd ymm10, qword ptr [r10 + rax*8]   # A[i+2][k]
    vfmadd231pd ymm4, ymm10, ymm8
    vfmadd231pd ymm5, ymm10, ymm9
    vbroadcastsd ymm10, qword ptr [r11 + rax*8]   # A[i+3][k]
    vfmadd231pd ymm6, ymm10, ymm8
    vfmadd231pd ymm7, ymm10, ymm9
    add rsi, r8                          # next row of B
    inc rax
    cmp rax, rcx
    jb 1b
    # C tile += accumulators
    vaddpd ymm0, ymm0, ymmword ptr [rdx]
    vaddpd ymm1, ymm1, ymmword ptr [rdx + 32]
    vmovupd ymmword ptr [rdx], ymm0
    vmovupd ymmword ptr [rdx + 32], ymm1
    add rdx, r8
    vaddpd ymm2, ymm2, ymmword ptr [rdx]
    vaddpd ymm3, ymm3, ymmword ptr [rdx + 32]
    vmovupd ymmword ptr [rdx], ymm2
    vmovupd ymmword ptr [rdx + 32], ymm3
    add rdx, r8
    vaddpd ymm4, ymm4, ymmword ptr [rdx]
    vaddpd ymm5, ymm5, ymmword ptr [rdx + 32]
    vmovupd ymmword ptr [rdx], ymm4
    vmovupd ymmword ptr [rdx + 32], ymm5
    add rdx, r8
    vaddpd ymm6, ymm6, ymmword ptr [rdx]
    vaddpd ymm7, ymm7, ymmword ptr [rdx + 32]
    vmovupd ymmword ptr [rdx], ymm6
    vmovupd ymmword ptr [rdx + 32], ymm7
    vzeroupper
    ret
```

- **L2** Non-executable stack note.
- **L9** `r8` = the row stride in bytes (n × 8).
- **L10–L17** Zero the 8 accumulators (writing the `xmm` half with a VEX instruction zeroes the whole `ymm`).
- **L18–L20** Pointers to rows 1, 2 and 3 of the A panel (row 0 is `rdi`), so each broadcast is a single addressing mode with the k index.
- **L21** k = 0.
- **L22–L23** The 8 elements of row k of B covered by the tile.
- **L24–L35** For each of the 4 rows: broadcast A[i+r][k] into all lanes and update the row's two accumulators. 8 FMAs, all independent of each other within the step; each accumulator's chain advances once per k (latency 4), and 8 chains keep two FMA units busy.
- **L36–L39** Next row of B, next k, until n.
- **L40–L59** Add each accumulator pair to its row of C and store, moving down one row of C at a time.
- **L60–L61** `vzeroupper`, return.

The driver:

```c norun
#include <stdio.h>
#include <stdlib.h>
#include <math.h>
#include <time.h>

void kernel4x8(const double *A, const double *B, double *C, long n);

static double now(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec + 1e-9 * t.tv_nsec; }

static void mm_naive(const double *A, const double *B, double *C, long n) {   /* i, j, k */
    for (long i = 0; i < n; i++)
        for (long j = 0; j < n; j++) {
            double s = 0;
            for (long k = 0; k < n; k++) s += A[i * n + k] * B[k * n + j];
            C[i * n + j] = s;
        }
}
static void mm_ikj(const double *A, const double *B, double *C, long n) {     /* i, k, j: vectorisable */
    for (long i = 0; i < n * n; i++) C[i] = 0;
    for (long i = 0; i < n; i++)
        for (long k = 0; k < n; k++) {
            double a = A[i * n + k];
            for (long j = 0; j < n; j++) C[i * n + j] += a * B[k * n + j];
        }
}
static void mm_kernel(const double *A, const double *B, double *C, long n) {  /* 4 x 8 tiles in asm */
    for (long i = 0; i < n * n; i++) C[i] = 0;
    for (long i = 0; i < n; i += 4)
        for (long j = 0; j < n; j += 8)
            kernel4x8(A + i * n, B + j, C + i * n + j, n);
}

int main(void) {
    long n = 512;
    double *A = aligned_alloc(64, n * n * 8), *B = aligned_alloc(64, n * n * 8);
    double *C0 = aligned_alloc(64, n * n * 8), *C1 = aligned_alloc(64, n * n * 8), *C2 = aligned_alloc(64, n * n * 8);
    srand(1);
    for (long i = 0; i < n * n; i++) { A[i] = rand() / (double)RAND_MAX - 0.5; B[i] = rand() / (double)RAND_MAX - 0.5; }
    double flops = 2.0 * n * n * n;
    struct { const char *name; void (*f)(const double *, const double *, double *, long); double *C; } v[] = {
        {"naive i-j-k (C)", mm_naive, C0}, {"i-k-j (C, vectorised)", mm_ikj, C1}, {"4x8 FMA kernel (asm)", mm_kernel, C2}};
    for (int t = 0; t < 3; t++) {
        double best = 1e9;
        for (int r = 0; r < 3; r++) { double t0 = now(); v[t].f(A, B, v[t].C, n); double t1 = now(); if (t1 - t0 < best) best = t1 - t0; }
        printf("%-24s %7.1f ms  %6.2f GFLOP/s\n", v[t].name, 1e3 * best, flops / best / 1e9);
    }
    double err = 0;
    for (long i = 0; i < n * n; i++) { double e = fabs(C2[i] - C0[i]); if (e > err) err = e; }
    printf("max |difference| asm vs naive: %.2e\n", err);
    return 0;
}
```

Output (`gcc -O2 -march=haswell -o mm mm.c kern.s -lm`, two runs on the test machine):

```text
naive i-j-k (C)            335.5 ms    0.80 GFLOP/s
i-k-j (C, vectorised)       64.2 ms    4.18 GFLOP/s
4x8 FMA kernel (asm)        15.3 ms   17.58 GFLOP/s
max |difference| asm vs naive: 0.00e+00
naive i-j-k (C)            335.1 ms    0.80 GFLOP/s
i-k-j (C, vectorised)       64.7 ms    4.15 GFLOP/s
4x8 FMA kernel (asm)        15.4 ms   17.39 GFLOP/s
max |difference| asm vs naive: 0.00e+00
```

The micro-kernel is 22× faster than the naive loop and 4× faster than the compiler-vectorised i-k-j order, at roughly 40 % of the core's theoretical peak (challenge 1 explains the gap). The results are **bitwise identical** to the naive version: both accumulate each C element over k in the same order with fused multiply-adds (gcc contracts `s += a*b` into FMA with `-march=haswell`). Any other accumulation order (e.g. splitting k between two accumulators) would produce last-bit differences.
:::

## Five books, one chapter

:::merge
all: Keep the multiply-add units busy, and keep the data they need nearby. Everything else follows.
kusswurm | brings FMA kernels, matrix products, inverses and convolutions, with timings.
armsmith | multiplies small matrices on ARM64 with multiply-accumulate.
cod | speeds up one matrix product from chapter to chapter ("Going faster"): SIMD, unrolling, blocking, threads. Do the same with the project of this module.
differ: Kusswurm optimises the *instructions*, Patterson and Hennessy the *memory and the threads*. The fastest libraries do both, in exactly this order: micro-kernel, blocking, threads.
:::

**Further reading on this topic**

:::books
higham | Chapters 3, 4 and 5 | Errors of products, sums and polynomials, with guarantees
caqa | Section 4.3 and Appendix J | The roofline model, and how the arithmetic is built in hardware
:::
