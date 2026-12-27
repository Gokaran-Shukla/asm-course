---
title: "Many Cores, GPUs and Clusters"
part: Part VII · The Complete Picture
focus: ★★ Deeper
time: 8 h
tag: What changes when not one processor works on your problem, but eight, ten thousand or a whole hall.
first: 1,2,3
summary: Parallel machines from the instruction upwards. The four kinds of parallelism and where each one lives; strong and weak scaling, and the laws of Amdahl and Gustafson; dividing work fairly; hardware threads, shared memory and NUMA; how a GPU runs one instruction for many threads and handles branches with masks; clusters, message passing, latency and bandwidth, tree-shaped reductions; the roofline model as a map. Project - compute π with several threads and an AVX2 kernel, and measure the speed-up.
---

Since about 2005 single cores have become faster only slowly. The growth is in their number. This module puts everything you know into the larger picture: the instruction, the vector, the core, the GPU and the cluster are five levels of the same idea.

:::start
plain: One painter needs eight days for a house. Eight painters don't need exactly one day: they get in each other's way, somebody has to buy the paint first, and the last coat can start only when the first is dry. Parallel computing is the art of organising painters.
can: predict how much faster a program can get with more cores
can: divide work so that no thread waits for another
can: explain how a GPU deals with an `if`
words: SIMD, throughput, latency, data race, false sharing, reduction, cache line, mask, atomic
:::

## 41.1 Five levels of parallelism

| Level | Who does it | Typical factor | Module |
|---|---|---|---|
| Instructions overlap | the core, by itself | 4–8 | 3, 20, 33 |
| SIMD lanes | you, or the compiler | 4–16 | 15, 16, 38 |
| Hardware threads and cores | threads | 4–200 | 21 |
| GPU | thousands of small threads | 1,000–20,000 | this one |
| Cluster | many computers with messages | 10–1,000,000 | this one |

The factors *multiply*. A program that uses one lane of one core of a modern desktop processor uses about 1 % of what is there.

An old classification by Michael Flynn (1966) still helps: **SISD** is one instruction for one piece of data. **SIMD** is one instruction for many. **MIMD** is many processors, each with its own program. Practically all large machines are MIMD machines whose cores have SIMD units.

## 41.2 Two laws, two questions

**Strong scaling** asks: the *same* problem, more cores. How much faster? Amdahl's law (section 20.9) answers: with a serial fraction s, never more than 1/s.

**Weak scaling** asks: more cores for a *larger* problem. Can I do twice as much in the same time? Gustafson's answer is more friendly: speed-up = s + (1 − s) · P. If the serial part stays constant while the work grows, large machines pay off. A weather model with twice the resolution is worth more than the same model in half the time.

:::widget scaling s=5
:::

:::quiz single
5 % of a program is serial. What is the limit of its speed-up on the same problem, with any number of cores?
- [ ] 5×
- [ ] 95×
- [x] 20×
- [ ] There is no limit
> 1 / 0.05 = 20. With 64 cores you reach 1 / (0.05 + 0.95/64) = 15.4. From there on, work on the serial part instead.
:::

## 41.3 Dividing the work

Dividing n elements among p threads sounds trivial, until n isn't a multiple of p. The naive way, "n / p each and the rest for the last one", can give the last thread nearly twice as much work, and everybody waits for it.

A neat formula has no special cases: thread i works from **⌊i · n / p⌋** to **⌊(i + 1) · n / p⌋** − 1. The pieces fit together without gaps, and their sizes differ by at most 1.

This is a *static* division. If the elements take different times (a Mandelbrot row inside the set and one outside), use a *dynamic* one: a shared counter hands out the next piece with an atomic `lock xadd`. Large pieces mean little overhead, and small ones good balance. In between lies the art.

Two more rules from earlier modules: give each thread its *own* partial result on its own cache line (false sharing, Module 21), and combine them once at the end.

:::exercise A fair share
Write `long share(long n, long p, long i)` in x86-64: the first element of thread i, ⌊i · n / p⌋. The product may need more than 64 bits. All the values are non-negative, and i ≤ p.
:::hint
One-operand `mul` gives a 128-bit product in `rdx:rax`, which is exactly what `div` expects. Save p before `mul` overwrites `rdx`.
:::
```asm starter
    .intel_syntax noprefix
    .text
    .globl share
share:
    mov rcx, rsi
    mov rax, rdi
    imul rax, rdx
    cqo
    idiv rcx
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl share
share:
    mov rcx, rsi            # p
    mov rax, rdi
    mul rdx                 # rdx:rax = n * i, all 128 bits
    div rcx                 # fits, because i <= p
    ret
```
```c tests
long share(long n, long p, long i);
int main(void) {
    CHECK_INT(share(10, 4, 0), 0);
    CHECK_INT(share(10, 4, 1), 2);
    CHECK_INT(share(10, 4, 2), 5);
    CHECK_INT(share(10, 4, 4), 10);
    CHECK_INT(share(4000000000000000000L, 1000, 999), 3996000000000000000L);
    int bad = 0;
    for (long n = 0; n < 50; n++) for (long p = 1; p < 20; p++) {
        long total = 0;
        for (long i = 0; i < p; i++) { long s = share(n, p, i + 1) - share(n, p, i); total += s; bad += s < n / p || s > n / p + 1; }
        bad += total != n;
    }
    CHECK_INT(bad, 0);
    return CM_DONE();
}
```
- **L5** `mul` destroys `rdx`, but p is in `rsi`. Copying it to `rcx` just makes the code easier to read.
- **L7–L8** A 128-bit intermediate result without any extra effort. In C you would need `__int128`. The starter's product overflowed for large n.
- The last test checks two properties: the pieces add up to n, and their sizes differ by at most one.
:::

## 41.4 Cores that share memory

**Hardware threads** (Hyper-Threading, SMT): one core pretends to be two. Each has its own registers, but they share the execution units and the caches. If one waits for memory, the other calculates. That brings perhaps 20–30 % for ordinary programs, and nothing (or less) for a well-tuned kernel that already keeps all units busy. So "8 cores, 16 threads" is not 16 cores.

**NUMA**: a large server has several processors, each with its own memory. All of it can be reached, but the neighbour's memory takes about twice as long. Linux gives a page to the processor that *touches it first*. So let each thread initialise the data that it will use later. A loop in the main thread that fills everything with zeros first can halve the speed of the whole program.

**Memory bandwidth** is shared by all the cores. For simple loops over large arrays, 4 cores may already use all of it, and the other 60 change nothing. The *roofline model* shows this limit in one picture:

:::widget roofline
:::

:::quiz single
A loop over a huge array runs 3 times faster with 4 threads, and 3 times faster with 32 threads. What is the most likely limit?
- [ ] A lock
- [x] Memory bandwidth
- [ ] Too few SIMD registers
- [ ] The operating system
> A constant speed-up from a few threads onwards is the typical picture. Blocking (section 35.3), or more calculation per loaded byte, would help. A lock usually makes things *worse* with more threads.
:::

## 41.5 How a GPU thinks

A CPU core spends most of its area on finishing *one* thread quickly: branch prediction, reordering, large caches. A GPU uses the area for arithmetic instead, and hides the waiting by having thousands of threads ready. When some wait for memory, others calculate.

The hardware runs threads in groups of 32 or 64 (a *warp* or *wavefront*) that execute **the same instruction at the same time**. It is SIMD, but each lane is programmed as if it were a thread of its own.

What happens at an `if`? Some lanes want to go left and some right, but the group has only one program counter. So the group runs **both** sides, one after the other, and a mask switches off the lanes that don't belong. This is *divergence*. If all the lanes agree, only one side runs. You know this technique: it is exactly the masking of Module 16.

:::exercise An if, the way a GPU does it
Write `void leaky(float *x, long n)` in x86-64 with AVX2, for n a multiple of 8: if x > 0 keep x, otherwise replace it by x / 8. (This is the "leaky ReLU" of neural networks.) Calculate both sides for all the lanes, then choose with a mask.
:::hint
`vcmpps ymm2, ymm0, ymm3, 14` compares "greater than" (ymm3 = 0). `vblendvps ymm0, A, B, mask` takes B where the mask is set.
:::
```asm starter
# gcc-flags: -mavx2
    .intel_syntax noprefix
    .section .rodata
    .balign 4
eighth: .float 0.125
    .text
    .globl leaky
leaky:
    vbroadcastss ymm4, dword ptr [rip + eighth]
    vxorps xmm3, xmm3, xmm3
1:  sub rsi, 8
    jl 2f
    vmovups ymm0, ymmword ptr [rdi]
    vmulps ymm1, ymm0, ymm4
    vcmpps ymm2, ymm0, ymm3, 14
    vblendvps ymm0, ymm0, ymm1, ymm2
    vmovups ymmword ptr [rdi], ymm0
    add rdi, 32
    jmp 1b
2:  vzeroupper
    ret
```
```asm solution
# gcc-flags: -mavx2
    .intel_syntax noprefix
    .section .rodata
    .balign 4
eighth: .float 0.125
    .text
    .globl leaky
leaky:
    vbroadcastss ymm4, dword ptr [rip + eighth]
    vxorps xmm3, xmm3, xmm3
1:  sub rsi, 8
    jl 2f
    vmovups ymm0, ymmword ptr [rdi]      # "then": x itself
    vmulps ymm1, ymm0, ymm4              # "else": x / 8, calculated for all lanes
    vcmpps ymm2, ymm0, ymm3, 14          # the mask: x > 0
    vblendvps ymm0, ymm1, ymm0, ymm2     # where set: x, otherwise x / 8
    vmovups ymmword ptr [rdi], ymm0
    add rdi, 32
    jmp 1b
2:  vzeroupper
    ret
```
```c tests
void leaky(float *x, long n);
int main(void) {
    float a[16], want[16];
    for (int i = 0; i < 16; i++) { a[i] = (float)(i * 5 % 16 - 8); want[i] = a[i] > 0 ? a[i] : a[i] / 8; }
    leaky(a, 16);
    int bad = 0;
    for (int i = 0; i < 16; i++) bad += a[i] != want[i];
    CHECK_INT(bad, 0);
    return CM_DONE();
}
```
- **L13–L14** Both sides are calculated, needed or not. For a cheap body that is far better than an unpredictable branch.
- **L15** The mask, one lane per "thread".
- **L16** `vblendvps` takes the *second* source where the mask is set. The starter had the two sources the wrong way round, the classic mistake with blends.
- On a GPU, the compiler and the hardware produce this mask for you. The costs are the same: both sides, one after the other.
:::

**When does a GPU pay off?** When there are at least tens of thousands of independent elements, when the paths rarely diverge, and when the data stays on the card. Moving it there costs time. Matrices, pictures, neural networks and particle simulations: yes. A compiler, a database query with many decisions, or a linked list: no.

:::quiz multi
Which properties make a task suitable for a GPU?
- [x] The same calculation for millions of independent elements
- [ ] Each step depends on the previous one
- [ ] Many unpredictable branches
- [x] Much arithmetic per transferred byte
> A chain of dependencies leaves all the lanes but one idle. Divergent branches make the group run every path. And if the transfer takes longer than the calculation, the CPU would already have finished.
:::

## 41.6 Computers that send letters

In a **cluster**, no processor can read the memory of another computer. They send messages, usually with the library MPI. The time for one message is roughly

**T = α + n / β**

with the latency α (about 1 µs in a good network) and the bandwidth β (some 10 GB/s). In 1 µs a core could do several thousand additions. So the most important rule is: *a few large messages, not many small ones.*

:::widget alphabeta
:::

**Adding up over all computers** (a *reduction*) shows how much the pattern matters. If all send their part to number 0, it receives P − 1 messages one after the other. In a **tree**, pairs add first, then pairs of pairs: log₂ P steps. For 1,024 computers, that is 10 instead of 1,023. It is the same tree as in the SIMD reduction, the prefix adder and the Hamming decoder. Doubling is the most useful idea in this whole part of the course.

Specialised processors for neural networks (such as Google's TPU) go one step further. They have a grid of tens of thousands of small multiply-add units that pass their results directly to their neighbours, with hardly any control logic in between. They do a single job, matrix products, extremely well.

## This module on one page

- Five levels multiply: instructions, lanes, cores, GPU, cluster.
- Same problem: Amdahl. Growing problem: Gustafson.
- Fair shares: from ⌊i·n/p⌋ to ⌊(i+1)·n/p⌋.
- Own partial results, own cache line, combine once.
- GPU: one instruction for a group of threads, masks for branches.
- Messages: latency plus size over bandwidth. Send few, large ones. Reduce in a tree.

| Symptom | Likely cause |
|---|---|
| More threads make it slower | false sharing, or a contested lock |
| No gain beyond 4 threads | memory bandwidth |
| Good on 1 processor, bad on 2 | NUMA: the data lies in the wrong memory |
| The GPU is slower than the CPU | too little data, or too many transfers |

## Challenge questions

1. **Super-linear?** Four threads make a program 5 times faster. Is that possible, or a measurement error?

:::answer Answer
It is possible. Four cores have four times the L2 cache. If the whole problem didn't fit into one cache, but a quarter of it fits, each core works faster than the single one did. Another reason is a search: with four starting points, one may happen to find the answer early. It says something about the *single-threaded* version, too: it could have been improved by blocking, and then the comparison would become normal. Always compare with the best serial version, not with the parallel one on one thread.
:::

2. **How many threads?** The serial part takes 1 ms, the parallel part 64 ms on one thread, and starting and joining each thread costs 0.1 ms. How many threads are best?

:::answer Answer
T(p) = 1 + 64/p + 0.1·p. The minimum is where the derivative vanishes: 64/p² = 0.1, so p = √640 ≈ 25. T(25) = 1 + 2.56 + 2.5 ≈ 6.1 ms, a speed-up of about 10.7. With 64 threads: 1 + 1 + 6.4 = 8.4 ms, which is *slower*. More threads aren't better in general: overhead that grows with p always creates an optimum. A tree-shaped start (threads that start threads) turns 0.1·p into 0.1·log₂ p, and moves the optimum up.
:::

## Plan your project: π with several threads

The area under 4 / (1 + x²) between 0 and 1 is π. Divide it into 400 million thin strips, let each thread add up its share with an AVX2 kernel in assembly, and measure the speed-up for 1, 2 and 4 threads.

**Design decisions**

- *Levels.* Four lanes in the kernel, threads around it: the factors multiply.
- *Independent parts.* The kernel calculates x from the index, so each thread can start anywhere.
- *No sharing.* Each thread writes one result, on a cache line of its own.
- *Prediction.* The loop hardly touches memory, so the speed-up should be nearly equal to the number of *cores*.

**Milestones**: (1) a scalar version; (2) the kernel; (3) threads; (4) the table.

**Extensions**: a dynamic division with `lock xadd`; start the threads with the `clone` system call instead of the library; compare hardware threads with real cores.

:::answer Full solution with line-by-line explanation
```asm norun
    .intel_syntax noprefix
    .section .note.GNU-stack,"",@progbits
    .section .rodata
    .balign 32
start4: .double 0.5, 1.5, 2.5, 3.5
four:   .double 4.0
ones:   .double 1.0
    .text
# double slice(long lo, long hi, double h): sum of 4/(1+x*x), x = (i+0.5)*h, i = lo .. hi-1; hi-lo is a multiple of 4
    .globl slice
slice:
    vbroadcastsd ymm6, xmm0                  # h
    vbroadcastsd ymm4, qword ptr [rip + four]
    vbroadcastsd ymm5, qword ptr [rip + ones]
    vxorpd xmm7, xmm7, xmm7                  # the sum
    vcvtsi2sd xmm1, xmm1, rdi
    vbroadcastsd ymm1, xmm1
    vaddpd ymm1, ymm1, ymmword ptr [rip + start4]   # i + 0.5 for four values of i
1:  cmp rdi, rsi
    jge 2f
    vmulpd ymm2, ymm1, ymm6                  # x
    vfmadd213pd ymm2, ymm2, ymm5             # x*x + 1
    vdivpd ymm2, ymm4, ymm2
    vaddpd ymm7, ymm7, ymm2
    vaddpd ymm1, ymm1, ymm4                  # i += 4 (the constant 4.0 again)
    add rdi, 4
    jmp 1b
2:  vextractf128 xmm0, ymm7, 1
    vaddpd xmm0, xmm0, xmm7
    vunpckhpd xmm1, xmm0, xmm0
    vaddsd xmm0, xmm0, xmm1
    vzeroupper
    ret
```

- **L5–L7** The first four midpoints, and two constants.
- **L12–L18** Broadcast h and the constants, and turn the starting index into four values i + 0.5.
- **L21–L24** x = (i + 0.5) · h, then 4 / (x² + 1). The division takes most of the time, and it works on four lanes.
- **L25** i grows by 4, and the constant 4.0 is already in a register.
- **L28–L31** Reduce four lanes to one.

```c norun
#include <stdio.h>
#include <pthread.h>
#include <time.h>
double slice(long lo, long hi, double h);
struct job { long lo, hi; double h, sum; } __attribute__((aligned(64)));     /* one cache line each */
static void *work(void *p) { struct job *j = p; j->sum = slice(j->lo, j->hi, j->h); return 0; }
static double now(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec + 1e-9 * t.tv_nsec; }
int main(void) {
    long n = 400000000;
    double t1 = 0;
    for (int p = 1; p <= 4; p *= 2) {
        pthread_t th[4]; struct job j[4];
        double t0 = now(), sum = 0;
        for (int i = 0; i < p; i++) {
            j[i] = (struct job){n / 4 * i / p * 4, n / 4 * (i + 1) / p * 4, 1.0 / n, 0};
            pthread_create(&th[i], 0, work, &j[i]);
        }
        for (int i = 0; i < p; i++) { pthread_join(th[i], 0); sum += j[i].sum; }
        double t = now() - t0;
        if (p == 1) t1 = t;
        printf("%d thread%s  pi = %.12f  %.3f s  speed-up %.2f\n", p, p > 1 ? "s" : " ", sum / n, t, t1 / t);
    }
    return 0;
}
```

- **L5** `aligned(64)` puts each job on its own cache line.
- **L15** The fair shares of section 41.3, in units of 4 elements.
- **L18** Combining happens once, after all have finished.

Output on a machine with **two** cores:

```text
1 thread   pi = 3.141592653590  0.205 s  speed-up 1.00
2 threads  pi = 3.141592653590  0.101 s  speed-up 2.03
4 threads  pi = 3.141592653590  0.101 s  speed-up 2.02
```

Two threads give twice the speed: this loop is limited by arithmetic, not by memory. Four threads on two cores bring nothing more. The laws of this module fit into three lines of output.
:::

## Twenty books, one chapter

:::merge
all: Divide the work fairly, share as little as possible, and know the law that limits you.
csapp | shows threads for parallelism, and measures how the speed-up ends at the number of cores.
cod | draws the large map: from SIMD through multicore and GPUs to warehouse-sized computers, with an appendix on GPU hardware.
differ: CS:APP stays within one computer, Patterson and Hennessy leave it. The laws of section 41.2 hold for both.
:::
