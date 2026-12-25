# Assembly Mastery: x86-64, ARM64 and RISC-V

An exhaustive, interactive, open course on assembly language programming, in **41 modules (~442 hours)**. It starts from bits and the first `mov` and works up through:

- **foundations**: numbers in the machine, how a processor runs instructions, and the toolchain (assembler, linker, ELF, debugger);
- **the x86-64 core in depth**: registers and data movement, addressing modes, arithmetic and flags, bit manipulation, control flow, the stack and the System V ABI, interfacing with C, strings, system calls without libc, floating point, and SIMD with SSE, AVX, AVX2 and AVX-512;
- **tools and techniques**: macros and directives, AT&T syntax and NASM, reading compiler output, debugging and reverse engineering your own programs, performance and measurement, atomics and concurrency, linkers, loaders and ELF;
- **systems**: privilege levels, interrupts, paging and booting, and security-aware assembly (canaries, NX, CET and PAC, constant-time code, speculation);
- **other architectures**: ARM64 (AArch64, NEON, the weak memory model, LSE) and RISC-V (RV64GC, bit manipulation, atomics, multi-precision, the vector extension);
- **putting it together**: algorithms, numerical kernels with AVX2 and FMA, inline assembly, dispatch and testing in real projects, and a capstone bytecode virtual machine;
- **the complete picture**: from gates to a pipelined processor, hardware arithmetic, caches and reliable memory, writing `malloc`, signals and networking without a library, image processing, bare-metal devices, calling assembly from Python, C++ and Rust, and parallel machines and GPUs.

**▶ Open the course website: https://gokaran-shukla.github.io/asm-course/**

## What makes it different

- **Friendly to beginners.** Every module opens with an explanation in plain words, a list of what you will be able to do, and the words you will meet. Tap any underlined word for its meaning. *First reading only* folds the advanced sections away. Every module ends with a one-page summary and a table of common mistakes.
- **Five books, one course.** The chapters of five standard books (*Computer Systems: A Programmer's Perspective*, *The Art of 64-Bit Assembly*, *Modern X86 Assembly Language Programming*, *Programming with 64-Bit ARM Assembly Language*, *Computer Organization and Design RISC-V*) are [mapped to the sections that teach the same topics](https://gokaran-shukla.github.io/asm-course/five-books.html). Every module ends with what they agree on, what each adds and where they differ.
- **Guided by the best books.** A [bookshelf](https://gokaran-shukla.github.io/asm-course/bookshelf.html) of 20 books and manuals, 7 of them free online, and a "read more" list in every module that says which chapter to open and why. The topics were chosen with these books in mind, and the text and code are original.
- **Run real machine code in your browser.** x86-64 and ARM64 programs are assembled, linked and run on real processors through Compiler Explorer; **Machine code** shows the bytes of every instruction, and **Compiler output** shows what gcc makes of C. RISC-V programs run in a built-in simulator (RV64IMAFD with Zba and Zbb) with a **⏯ Step** debugger, cross-checked against GNU tools and QEMU.
- **Step-by-step tracers** show every register, flag, stack slot and memory byte change as x86-64 instructions execute.
- **Quizzes after every concept**: 363 questions, single-answer and multiple-answer (116), each with an explanation.
- **254 auto-graded exercises** in x86-64, ARM64, RISC-V and C. Every starter contains a classic bug (a wrong condition code, a lost carry, a clobbered callee-saved register, a missing `vzeroupper`, a wrong scale factor, inverted operand order), and every exercise is followed by a **full line-by-line explanation** of the solution.
- **A project after every module**, with a planning guide (design decisions, milestones, extensions) and a complete solution explained line by line, with **real output from real runs**. Some examples:
  - a 64-bit number inspector and a bignum 50! without libc;
  - a branch-prediction lab and a pointer-chasing memory benchmark;
  - `wc` without libc, π by numerical integration, a SIMD Mandelbrot renderer;
  - an AVX2 substring search faster than glibc's `memmem`;
  - a self-registering unit-test framework built from macros;
  - recovering the algorithm of a stripped binary with objdump and gdb;
  - an instruction latency and throughput harness, and contended counters with false sharing;
  - a shared library in assembly with its GOT and PLT examined in gdb;
  - a boot sector that switches to protected mode, run in QEMU;
  - a timing-leak lab with a constant-time comparison;
  - Fibonacci without libc on ARM64, a NEON hex encoder, 100! with RISC-V limbs;
  - a radix sort 7× faster than `qsort`, a DGEMM micro-kernel at 40 % of peak;
  - a tested multi-architecture checksum library with IFUNC dispatch;
  - a complete bytecode virtual machine;
  - a processor that runs RISC-V machine code, a memory allocator, a web server without libc, and a bare-metal program woken by a timer.
- **Every exercise passes a live self-test** in the browser: each solution must pass and each starter must fail, on the same runners learners use.
- **A study plan, a glossary and a cheat sheet** covering all three architectures.

## Using it

Open the website and start with Module 1, or jump to the playground. Progress (completed sections, quiz answers, exercises) is stored in your browser and can be exported. Nothing needs installing: a recent browser is enough. To work locally as well, install `gcc`, `binutils`, `gdb`, and for the other architectures `gcc-aarch64-linux-gnu`, `gcc-riscv64-linux-gnu` and `qemu-user`.

## Building the site

```text
python3 tools/build.py          # content/*.md -> docs/
python3 tools/check.py          # runs every example, exercise (solution and starter) and tracer locally
python3 tools/refs.py "15-*"    # shows each line reference of a module's explanations next to its code line
```

Files in `content/`: the modules (`NN-*.md`), the glossary (`_glossary.md`, one term per line), the book list (`_books.json`), the chapter map (`_fivebooks.json`, checked at build time), the bookshelf introduction, the study plan and the cheat sheet. The block syntax (`:::start`, `:::quiz`, `:::exercise`, `:::hint`, `:::merge`, `:::books` …) is described at the top of `tools/build.py`.

## Licence

See [LICENSE](LICENSE).

## Author

**Gokaran Shukla** — computational condensed matter physicist

[GitHub](https://github.com/Gokaran-Shukla) · [Website](https://gokaran-shukla.github.io) · [Google Scholar](https://scholar.google.com/citations?user=ChR9ktYAAAAJ) · [ORCID](https://orcid.org/0000-0001-9332-3332)
