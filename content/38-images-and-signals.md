---
title: "Images, Statistics and Signals with SIMD"
part: Part VII · The Complete Picture
focus: ★★★ Core
time: 9 h
tag: Turn photos grey, find objects, smooth noisy data and compute statistics, many samples at a time.
first: 1,2,4
summary: The classic SIMD workloads, taken from start to finish. Colour to grey with fixed-point weights and de-interleaving loads; thresholds and masks with unsigned comparisons; histograms and why they resist SIMD; mean, variance and least squares in one or two passes, with attention to accuracy; one-dimensional convolution with FMA; prefetching and non-temporal stores for large buffers. Project - a five-point smoothing filter ten times faster than the compiler's -O2 version.
---

Modules 15 and 16 taught the instructions. This module applies them to the jobs they were invented for: pictures, sound and measurements. Each section takes one task, and each task brings one new technique.

:::start
plain: A photo is a long list of numbers, and so is a sound or a column of measurements. Most work on them is the same small calculation for each element, or for each element and its neighbours. That is ideal for instructions that handle 8, 16 or 32 elements at once.
can: convert, threshold and summarise pictures with SIMD
can: write a filter that smooths a signal
can: compute a mean and a variance without losing accuracy
words: SIMD, lane, saturating, fixed-point, FMA, reduction, throughput, cache line, SoA
:::

## 38.1 Colour to grey: fixed point and widening

The eye is most sensitive to green and least to blue. So grey = 0.299 R + 0.587 G + 0.114 B. In bytes, floating point would be wasteful. Multiply by 256 and round the weights: **grey = (77 R + 150 G + 29 B) >> 8**. The weights add up to exactly 256, so white stays white: 255 · 256 >> 8 = 255.

The products need 16 bits, so the calculation has three stages: **widen, calculate, narrow**. The largest sum is 255 · 256 = 65,280, which just fits into an unsigned 16-bit lane.

The pixels lie in memory as `RGBRGBRGB…`. ARM64 has a load that sorts them while loading: `ld3` fills one register with all the reds, one with the greens and one with the blues. On x86 you do it with `pshufb` and blends.

:::exercise ARM64: eight grey pixels per round
Write `void to_gray(unsigned char *out, const unsigned char *rgb, long n)` in ARM64 NEON for `n` pixels, where n is a multiple of 8.
:::hint
`ld3 {v0.8b, v1.8b, v2.8b}, [x1], 24`, then `umull` for the first product and `umlal` for the other two, then `shrn v4.8b, v4.8h, 8`.
:::
```arm64 starter
    .text
    .globl to_gray
to_gray:
    movi v5.8b, 77
    movi v6.8b, 150
    movi v7.8b, 29
1:  subs x2, x2, 8
    b.lt 2f
    ld3 {v0.8b, v1.8b, v2.8b}, [x1], 24
    mul v4.8b, v0.8b, v5.8b
    mla v4.8b, v1.8b, v6.8b
    mla v4.8b, v2.8b, v7.8b
    ushr v4.8b, v4.8b, 8
    st1 {v4.8b}, [x0], 8
    b 1b
2:  ret
```
```arm64 solution
    .text
    .globl to_gray
to_gray:
    movi v5.8b, 77                          // the weights, in every lane
    movi v6.8b, 150
    movi v7.8b, 29
1:  subs x2, x2, 8
    b.lt 2f
    ld3 {v0.8b, v1.8b, v2.8b}, [x1], 24     // 8 reds, 8 greens, 8 blues
    umull v4.8h, v0.8b, v5.8b               // widen: 8 x 8 bits -> 16 bits
    umlal v4.8h, v1.8b, v6.8b               // and add the other two
    umlal v4.8h, v2.8b, v7.8b
    shrn v4.8b, v4.8h, 8                    // divide by 256, narrow to bytes
    st1 {v4.8b}, [x0], 8
    b 1b
2:  ret
```
```c tests
void to_gray(unsigned char *out, const unsigned char *rgb, long n);
int main(void) {
    unsigned char rgb[48 * 3], out[50];
    for (int i = 0; i < 48 * 3; i++) rgb[i] = (unsigned char)(i * 37);
    rgb[0] = rgb[1] = rgb[2] = 255;
    memset(out, 9, sizeof out);
    to_gray(out, rgb, 48);
    int bad = 0;
    for (int i = 0; i < 48; i++) bad += out[i] != (77 * rgb[3 * i] + 150 * rgb[3 * i + 1] + 29 * rgb[3 * i + 2]) >> 8;
    CHECK_INT(bad, 0);
    CHECK_INT(out[0], 255);
    CHECK_INT(out[48], 9);
    return CM_DONE();
}
```
- **L9** Structure load: three registers, already sorted by colour.
- **L10–L12** The `l` in `umull` and `umlal` stands for *long*: byte inputs, 16-bit results. The starter multiplied in 8 bits, so everything above 255 was lost.
- **L13** `shrn` shifts and narrows in one instruction.
- Eight pixels take five calculating instructions, compared with about six *per pixel* in scalar code.
:::

## 38.2 Threshold: from picture to mask

"Which pixels are brighter than 128?" is the first step in finding objects, reading barcodes, or separating text from paper. The result is again a picture: 255 for yes and 0 for no.

A SIMD comparison gives exactly such a mask, all ones or all zeros in each lane. But x86 has a trap: AVX2 compares bytes only as **signed** numbers (`vpcmpgtb`), and for it 200 is −56. Two ways out:

- Flip the top bit of both sides with XOR `0x80`. That maps 0…255 to −128…127 in the right order.
- Use the unsigned maximum: **x ≥ t exactly when max(x, t) = x**. There is an unsigned `vpmaxub`, and equality doesn't care about signs.

:::exercise Threshold 32 pixels at a time
Write `void threshold(unsigned char *p, long n, int t)` in x86-64 with AVX2: replace each byte by 255 if it is ≥ t (unsigned), otherwise by 0. n is a multiple of 32.
:::hint
`vmovd xmm1, edx` and `vpbroadcastb ymm1, xmm1` copy t to all the lanes. Then `vpmaxub` and `vpcmpeqb`.
:::
```asm starter
# gcc-flags: -mavx2
    .intel_syntax noprefix
    .text
    .globl threshold
threshold:
    dec edx
    vmovd xmm1, edx
    vpbroadcastb ymm1, xmm1
1:  sub rsi, 32
    jl 2f
    vmovdqu ymm0, ymmword ptr [rdi]
    vpcmpgtb ymm0, ymm0, ymm1
    vmovdqu ymmword ptr [rdi], ymm0
    add rdi, 32
    jmp 1b
2:  vzeroupper
    ret
```
```asm solution
# gcc-flags: -mavx2
    .intel_syntax noprefix
    .text
    .globl threshold
threshold:
    vmovd xmm1, edx
    vpbroadcastb ymm1, xmm1              # t in all 32 lanes
1:  sub rsi, 32
    jl 2f
    vmovdqu ymm0, ymmword ptr [rdi]
    vpmaxub ymm2, ymm0, ymm1             # unsigned maximum of x and t
    vpcmpeqb ymm0, ymm0, ymm2            # equal to x: then x >= t
    vmovdqu ymmword ptr [rdi], ymm0
    add rdi, 32
    jmp 1b
2:  vzeroupper
    ret
```
```c tests
void threshold(unsigned char *p, long n, int t);
int main(void) {
    int bad = 0;
    for (int t = 0; t < 256; t += 5) {
        unsigned char a[256];
        for (int i = 0; i < 256; i++) a[i] = (unsigned char)i;
        threshold(a, 256, t);
        for (int i = 0; i < 256; i++) bad += a[i] != (i >= t ? 255 : 0);
    }
    CHECK_INT(bad, 0);
    return CM_DONE();
}
```
- **L6–L7** A broadcast before the loop.
- **L11–L12** Maximum, then equality: an unsigned "greater or equal" from two instructions. The starter's signed comparison treats every pixel above 127 as negative, so the brightest pixels turned black.
- To *count* the bright pixels, subtract the mask as in section 26.8, or use `vpmovmskb` with `popcnt`.
:::

## 38.3 Histograms: when SIMD doesn't help

A **histogram** counts how often each value occurs: `count[p[i]]++`. It is needed for contrast, for automatic thresholds and in compression. And it resists SIMD. Two lanes may want the *same* counter, and then one of the increments would be lost. (AVX-512 has `vpconflictd` to detect this, but it rarely pays for bytes.)

The scalar loop has a hidden brake of its own. If neighbouring pixels are equal, as in a blue sky, each increment has to wait for the previous store to the same address: about 5 cycles per pixel. The remedy is surprisingly simple: use **four tables**, and give pixels 0, 1, 2 and 3 a table each. Equal neighbours now go to different addresses, and the four chains overlap. At the end, add up the tables.

:::quiz single
Why are four tables faster, although they do more work in total?
- [ ] They fit better into the cache
- [x] They break the dependency through memory between equal neighbouring values
- [ ] The compiler can vectorise them
- [ ] They avoid mispredicted branches
> There is no branch. The limit is store-to-load forwarding on one address. It is the same cure as several accumulators in a sum, applied to memory.
:::

## 38.4 Mean, spread, and the best straight line

The mean of n numbers is easy. For the **variance** (the average squared distance from the mean) there are two formulas:

- *Two passes*: first the mean m, then Σ (x − m)² / n.
- *One pass*: Σx² / n − m². It is tempting, but dangerous. For numbers like 1,000,000.1, 1,000,000.2 … both terms are about 10¹² and almost equal, and the difference consists of rounding errors. The result can even be negative.

Use the two-pass version, or subtract a rough guess of the mean from all the values first. The numerical lesson of section 14.5 isn't theory.

The same sums give the best straight line through measured points. With m_x and m_y as the means, the slope is Σ (x − m_x)(y − m_y) / Σ (x − m_x)², and the line passes through (m_x, m_y). For several quantities, the numbers Σ (x − m_x)(y − m_y) / n form the **covariance matrix**, the starting point of much of statistics and machine learning.

:::exercise Variance in two passes
Write `double variance(const double *x, long n)` in x86-64 with AVX2 and FMA: Σ (x − m)² / n. n is a multiple of 4 and greater than 0.
:::hint
First loop: add up vectors, reduce, divide by n, broadcast the mean. Second loop: subtract, then `vfmadd231pd acc, d, d`. Keep the pointer and the count for the second loop.
:::
```asm starter
# gcc-flags: -mavx2 -mfma
    .intel_syntax noprefix
    .text
    .globl variance
variance:
    vxorpd xmm0, xmm0, xmm0
    vxorpd xmm3, xmm3, xmm3
    xor eax, eax
1:  vmovupd ymm1, ymmword ptr [rdi + rax*8]
    vaddpd ymm0, ymm0, ymm1
    vfmadd231pd ymm3, ymm1, ymm1
    add rax, 4
    cmp rax, rsi
    jb 1b
    vextractf128 xmm1, ymm0, 1
    vaddpd xmm0, xmm0, xmm1
    vhaddpd xmm0, xmm0, xmm0
    vextractf128 xmm1, ymm3, 1
    vaddpd xmm3, xmm3, xmm1
    vhaddpd xmm3, xmm3, xmm3
    vcvtsi2sd xmm2, xmm2, rsi
    vdivsd xmm0, xmm0, xmm2
    vdivsd xmm3, xmm3, xmm2
    vmulsd xmm0, xmm0, xmm0
    vsubsd xmm0, xmm3, xmm0
    vzeroupper
    ret
```
```asm solution
# gcc-flags: -mavx2 -mfma
    .intel_syntax noprefix
    .text
    .globl variance
variance:
    vcvtsi2sd xmm4, xmm4, rsi                # n as a double
    vxorpd xmm0, xmm0, xmm0
    xor eax, eax
1:  vaddpd ymm0, ymm0, ymmword ptr [rdi + rax*8]
    add rax, 4
    cmp rax, rsi
    jb 1b
    vextractf128 xmm1, ymm0, 1               # reduce 4 lanes to 1
    vaddpd xmm0, xmm0, xmm1
    vhaddpd xmm0, xmm0, xmm0
    vdivsd xmm0, xmm0, xmm4                  # the mean ...
    vbroadcastsd ymm2, xmm0                  # ... in all lanes
    vxorpd xmm0, xmm0, xmm0
    xor eax, eax
2:  vmovupd ymm1, ymmword ptr [rdi + rax*8]
    vsubpd ymm1, ymm1, ymm2                  # the distance from the mean: small numbers
    vfmadd231pd ymm0, ymm1, ymm1             # add its square
    add rax, 4
    cmp rax, rsi
    jb 2b
    vextractf128 xmm1, ymm0, 1
    vaddpd xmm0, xmm0, xmm1
    vhaddpd xmm0, xmm0, xmm0
    vdivsd xmm0, xmm0, xmm4
    vzeroupper
    ret
```
```c tests
double variance(const double *x, long n);
int main(void) {
    double a[] = {2, 4, 4, 4, 5, 5, 7, 9};
    CHECK_DBL(variance(a, 8), 4.0, 1e-12);
    double b[] = {3, 3, 3, 3};
    CHECK_DBL(variance(b, 4), 0.0, 0);
    double c[8];
    for (int i = 0; i < 8; i++) c[i] = 1e9 + a[i];
    CHECK_DBL(variance(c, 8), 4.0, 1e-6);
    return CM_DONE();
}
```
- **L10–L13** The first pass needs nothing but additions.
- **L14–L18** Reduce, divide and broadcast.
- **L21–L23** After the subtraction the numbers are small, so their squares are precise.
- The starter used the one-pass formula. It passes the first test, and fails when all the values are shifted by a billion, although a shift doesn't change the spread at all.
:::

## 38.5 Smoothing: convolution

To remove noise, replace each sample by a weighted average of its neighbours:

y[i] = h₀ x[i] + h₁ x[i+1] + h₂ x[i+2] + …

This is a **convolution**, and the weights h are the *kernel*. Other kernels sharpen, find edges, or imitate the echo of a concert hall. It is also the C in CNN, the neural networks that recognise pictures.

There are two ways to vectorise it. *Inside* one result, multiply five neighbours and add them up: that needs a horizontal sum for each output, which is bad. Better go *across* the results: calculate y[i] … y[i+7] together. For each weight, broadcast h_k and multiply it with the eight samples that start at x[i+k]. No shuffle, no horizontal sum, only unaligned loads and FMAs. The project does this.

:::quiz single
A 5-point filter is vectorised across the outputs with 8 floats per register. How many multiply-add instructions does it need per output sample?
- [ ] 5
- [ ] 8
- [x] 5/8
- [ ] 1
> Five instructions produce eight outputs. The two-dimensional version needs k² instead of k, unless the kernel can be separated into a horizontal and a vertical pass, as the Gaussian blur can: then it is 2k.
:::

## 38.6 Writing past the cache

Filling or copying a very large buffer has two hidden costs, as you saw in section 35.2: each line is first *read* from memory, and afterwards it pushes useful data out of the cache.

**Non-temporal stores** (`movntdq`, `movntps`) go straight to memory through small combining buffers. The rules: the address has to be aligned, you should write whole lines, and `sfence` belongs at the end if another thread will read the data. They pay off only for buffers much larger than the last cache level. For small ones they are *slower*, because the next reader finds nothing in the cache.

**Prefetching** (`prefetcht0`) asks for a line in advance. For regular patterns the hardware does it on its own, and better. It helps with irregular but known patterns, such as `a[index[i]]`: fetch `a[index[i + 16]]` now.

:::quiz multi
When is a non-temporal store a good idea?
- [x] Filling a buffer of 1 GB with zeros
- [ ] Filling a buffer of 4 KB that is read right afterwards
- [x] Copying a video frame that only the graphics card will read
- [ ] Updating a counter
> The question is: will this processor read the data again soon? If yes, keep it in the cache.
:::

## This module on one page

- Bytes: widen, calculate in 16 bits, narrow again. Weights that add up to 256.
- Unsigned byte comparison: max(x, t) = x means x ≥ t.
- Histogram: four tables against equal neighbours.
- Variance: two passes, or shift the data first.
- Convolution: vectorise across the outputs, one FMA per weight.
- Non-temporal stores only for huge buffers that aren't read again soon.

| Mistake | Remedy |
|---|---|
| Averages that turn dark or wrap | an overflow in 8-bit lanes: widen |
| Weights that add up to 255 or 257 | white changes: adjust the largest one |
| A filter that writes into its own input | use a second buffer |
| Shifted output | a filter with 5 points looks ahead 4 samples: centre it |

## Challenge questions

1. **Averaging without widening.** `pavgb` computes (a + b + 1) >> 1 for each byte without overflow. Build the filter (a + 2b + c) / 4 from it. Is it exact?

:::answer Answer
Take avg(avg(a, c), b): approximately ((a + c)/2 + b)/2 = (a + 2b + c)/4. It isn't exact, because each `pavgb` rounds up, so the result can be 1 too large. A well-known correction makes it better: avg(a, c) minus ((a XOR c) AND 1) is the average rounded *down*. Then avg(floor_avg(a, c), b) is exactly (a + 2b + c + 2) >> 2, the correctly rounded value. Checking all 2²⁴ combinations of three bytes in C takes a fraction of a second, and it is more convincing than a proof. Such tricks process 32 pixels with four instructions, and never leave 8-bit lanes.
:::

2. **Blur twice.** Applying the kernel (1, 2, 1)/4 twice equals applying one larger kernel. Which one, and when is it better to apply it twice?

:::answer Answer
Convolving the kernel with itself gives (1, 4, 6, 4, 1)/16: a five-point binomial filter, which is close to a Gaussian. Twice the small one needs two passes over the data, with 3 weights each. The large one needs a single pass with 5 weights. In memory-bound cases one pass wins, because the data is loaded only once. With the `pavgb` trick, the small filter may be so cheap that two passes *in blocks* (section 35.3) are faster. The project's kernel is exactly this one: 0.0625, 0.25, 0.375, 0.25, 0.0625.
:::

## Plan your project: a smoothing filter

Write `void conv5(float *y, const float *x, const float *h, long n)` in x86-64 with AVX2 and FMA: y[i] = Σ h[k] · x[i+k] for k = 0 … 4 and any n ≥ 0. The caller guarantees n + 4 input samples. Compare the speed with a C version, and show on noisy data that it smooths.

**Design decisions**

- *Across the outputs*, eight at a time (section 38.5).
- *Weights* broadcast once, into five registers.
- *The rest*: the same formula with scalar instructions. A broadcast register holds the weight in lane 0 too, so it can be used directly.

**Extensions**: unroll by two, since one chain of five FMAs has a latency of 20 cycles; a variable number of weights; a two-dimensional blur for pictures.

:::answer Full solution with line-by-line explanation
```asm norun
    .intel_syntax noprefix
    .section .note.GNU-stack,"",@progbits
    .text
# void conv5(float *y, const float *x, const float *h, long n)
# y[i] = h[0]*x[i] + h[1]*x[i+1] + ... + h[4]*x[i+4]   for i = 0 .. n-1
    .globl conv5
conv5:
    vbroadcastss ymm1, dword ptr [rdx]
    vbroadcastss ymm2, dword ptr [rdx + 4]
    vbroadcastss ymm3, dword ptr [rdx + 8]
    vbroadcastss ymm4, dword ptr [rdx + 12]
    vbroadcastss ymm5, dword ptr [rdx + 16]
    xor eax, eax                             # i
1:  lea r8, [rax + 8]
    cmp r8, rcx
    ja 2f                                    # fewer than 8 results left
    vmulps ymm0, ymm1, ymmword ptr [rsi + rax*4]
    vfmadd231ps ymm0, ymm2, ymmword ptr [rsi + rax*4 + 4]
    vfmadd231ps ymm0, ymm3, ymmword ptr [rsi + rax*4 + 8]
    vfmadd231ps ymm0, ymm4, ymmword ptr [rsi + rax*4 + 12]
    vfmadd231ps ymm0, ymm5, ymmword ptr [rsi + rax*4 + 16]
    vmovups ymmword ptr [rdi + rax*4], ymm0
    mov rax, r8
    jmp 1b
2:  cmp rax, rcx                             # the rest, one at a time
    jae 3f
    vmulss xmm0, xmm1, dword ptr [rsi + rax*4]
    vfmadd231ss xmm0, xmm2, dword ptr [rsi + rax*4 + 4]
    vfmadd231ss xmm0, xmm3, dword ptr [rsi + rax*4 + 8]
    vfmadd231ss xmm0, xmm4, dword ptr [rsi + rax*4 + 12]
    vfmadd231ss xmm0, xmm5, dword ptr [rsi + rax*4 + 16]
    vmovss dword ptr [rdi + rax*4], xmm0
    inc rax
    jmp 2b
3:  vzeroupper
    ret
```

- **L8–L12** The five weights, each in eight lanes.
- **L14–L16** Is there room for eight more results?
- **L17–L21** Eight results at once. The loads overlap each other by seven elements, and unaligned loads make that easy.
- **L22–L24** Store, and move on by eight.
- **L25–L34** Up to seven remaining results with the scalar forms of the same instructions.
- **L35** Clean upper halves before returning to C.

The C driver filters a noisy sine wave of 4,099 samples, with best-of-2,000 timing:

```text
C, -O2:      1.42 ns per sample
AVX2 + FMA:  0.14 ns per sample
largest difference: 1.2e-07
average step between samples: 0.333 before, 0.079 after
```

Ten times faster than `gcc -O2`, whose version adds one product after the other. With `-O3 -ffast-math` the compiler can vectorise this loop as well. The last line shows what the filter does: the average jump between neighbouring samples falls to a quarter.
:::

## Twenty books, one chapter

:::merge
all: Widen before you calculate, choose with masks, and vectorise across the results.
kusswurm | is the main source of these tasks: pixel conversion, clipping, histograms, statistics, least squares, covariance and convolution, each with AVX2 and AVX-512.
armsmith | shows vector distance and small matrices with NEON.
differ: Kusswurm develops several variants of each task (float and double, fixed and variable kernels). Here you find one of each, with the idea in the foreground, so that you can derive the others yourself.
:::
