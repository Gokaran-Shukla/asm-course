---
title: "Why Assembly? Your First Programs"
part: Part I · Foundations
focus: ★★★ Core
time: 8 h
summary: What machine code and assembly language are, why they are still worth learning, and your first complete programs. Instructions as bytes; the instruction set architecture (ISA); the assembler, linker and loader; the anatomy of an x86-64 program that calls printf; watching instructions execute in the tracer; a program with no C library that talks to the kernel through system calls; the same function in x86-64, ARM64 and RISC-V and what the differences reveal; reading what a C compiler produces; how the course runs your code and how to set up your own machine. Project - a multiplication table written twice, with the C library on x86-64 and without it on RISC-V.
tag: Meet the processor's own language, and run your first real programs in it.
first: 1,2,3,4,8,9
---

A processor does not understand C, Python or Rust. It understands **machine code**: sequences of bytes, each sequence encoding one small operation like "add these two registers" or "load 8 bytes from this address". **Assembly language** is the human-readable form of machine code: one line per instruction, with names (*mnemonics*) instead of bit patterns. Every program you have ever run, whatever language it was written in, ended up as machine code, so assembly is the one language that shows you exactly what the computer is doing.

This module gets you writing and running real assembly immediately, on three architectures, and sets up the mental model the rest of the course builds on. Don't worry about understanding every detail yet: each idea here gets a full module later.

:::start
plain: A processor is a very fast, very literal clerk. It has a few named trays (**registers**), a huge wall of numbered pigeonholes (**memory**), and a list of tiny orders: copy this, add that, go to line 40. Assembly language is that list of orders, written so that people can read it.
can: say what an instruction, a register and a label are
can: read a small x86-64 program line by line and predict what it prints
can: run assembly in the browser, change it, and see what happens
words: machine code, assembler, register, instruction set, mnemonic, operand, immediate, label, directive, linker, system call
:::

## 1.1 From bytes to instructions

Here are three x86-64 instructions as the processor sees them (bytes in hexadecimal) and as you write them:

| Bytes in memory | Assembly (Intel syntax) | Meaning |
|---|---|---|
| `b8 2a 00 00 00` | `mov eax, 42` | put the number 42 into register `eax` |
| `48 01 f8` | `add rax, rdi` | `rax = rax + rdi` |
| `c3` | `ret` | return to the caller |

A few things are already visible:

- **Instructions are just bytes.** `c3` *is* `ret`. Nothing distinguishes code from data in memory except how the processor uses it: if the program counter points at a byte, that byte is decoded as an instruction.
- **x86-64 instructions have different lengths** (here 5, 3 and 1 bytes; up to 15 in general). ARM64 and RISC-V instructions are all 4 bytes (RISC-V also has an optional 2-byte compressed form).
- **The number 42 is stored inside the instruction** (`2a 00 00 00`, least-significant byte first: x86 is *little-endian*, Module 2). A constant inside an instruction is called an **immediate**.
- **Registers are named inside the bits.** In `48 01 f8`, the byte `f8` encodes "source `rdi`, destination `rax`". Module 18 shows how to decode these bytes by hand.

The set of instructions a processor family understands, together with its registers, its memory model and the rules for encoding instructions, is its **instruction set architecture (ISA)**. x86-64 (Intel and AMD PCs and servers), ARM64 (phones, Apple Silicon Macs, many servers) and RISC-V (an open ISA used in microcontrollers, research and a growing number of chips) are three ISAs. Assembly language is specific to an ISA: x86-64 assembly doesn't run on an ARM processor.

An **assembler** (we use GNU `as`, which `gcc` calls for you) turns assembly text into machine code. It also handles everything that isn't an instruction: labels (names for addresses), data (strings, tables), and **directives** (commands to the assembler itself, starting with a dot, like `.text` or `.globl main`). A **linker** (`ld`) then combines one or more assembled files and libraries into an executable, and the operating system's **loader** puts it in memory and starts it. Module 4 covers this pipeline in depth.

:::flow From source to running program
hello.s -> [assembler: as] -> hello.o -> [linker: ld] -> hello -> [loader: the OS] -> process
:::

:::quiz single
The byte `c3` sits at the address the program counter points to. What does the processor do?
- [x] It executes a `ret` instruction: in x86-64, `c3` is the encoding of `ret`
- [ ] It loads the number 195 (0xc3) into a register
- [ ] Nothing: bytes in memory are data unless declared as code
- [ ] It raises an error because instructions must be at least 4 bytes long
> The processor decodes whatever bytes the program counter points to. `c3` is the one-byte encoding of `ret`. Whether a byte is "code" or "data" is only a matter of how it is used; operating systems add protection (memory pages marked non-executable, Module 24) precisely because the hardware would otherwise happily execute data.
:::

:::quiz multi
Which statements about assembly language are true?
- [x] Each line usually corresponds to one machine instruction
- [x] It is specific to an instruction set architecture
- [ ] Assembly programs are portable between x86-64 and ARM64 as long as you use the same assembler
- [x] Directives such as `.text` and `.globl` are instructions to the assembler, not to the processor
- [ ] Assembly is always faster than compiled C
> Assembly maps (almost) one-to-one onto machine instructions, so it is tied to one ISA. Directives produce no instruction themselves; they tell the assembler where to put things and what to export. Hand-written assembly is not automatically faster than a good compiler's output: the compiler knows a lot about instruction scheduling, and most of the time it wins unless you know something it doesn't (Module 20).
:::

## 1.2 Why learn assembly today?

Few people write whole programs in assembly any more, yet knowing it is one of the most valuable low-level skills you can have:

1. **Understanding performance.** Why is this loop slow? Why did changing `int` to `long` make it faster? The answer is in the instructions the compiler generated. With the compiler output open (Module 18) you stop guessing.
2. **Debugging the impossible.** A crash in optimized code, a corrupted stack, a bug that disappears when you add a `printf`: a debugger at the instruction level (Module 19) shows what actually happens.
3. **Writing the fast parts.** Cryptography, video codecs, string functions in the C library, math kernels and compression libraries contain hand-written assembly or intrinsics (Modules 15, 16, 30), because SIMD instructions can process 8, 16 or 64 values at once.
4. **Systems programming.** Operating-system kernels, bootloaders, context switches, interrupt handlers and the first instructions of every program are written in assembly (Modules 13, 22, 23).
5. **Security.** Understanding how memory protections, stack canaries and control-flow integrity work, and writing constant-time code that doesn't leak secrets through timing, requires the machine view (Module 24).
6. **Compilers, JITs, emulators and virtual machines** all generate or interpret machine code (Module 32's capstone builds one).
7. **Embedded systems.** Microcontrollers (many of them RISC-V or ARM) often need assembly for start-up code, interrupt vectors and timing-critical routines.
8. **It makes you a better programmer in every language.** Pointers, the stack, calling conventions, alignment, integer overflow, floating-point rounding: they stop being abstract rules and become things you can see.

When *not* to write assembly: when a compiler, a library or intrinsics can do the job. Assembly is not portable, harder to maintain and easy to get subtly wrong. The professional skill is to **read** it fluently, to **write** it where it pays, and to **verify** it with tests (Module 31).

:::quiz multi
In which situations is writing assembly (or reading the compiler's assembly) the right tool?
- [x] Finding out why a tight numerical loop is not vectorized by the compiler
- [x] Writing the context-switch routine of an operating-system kernel
- [ ] Writing a web application's business logic
- [x] Implementing a cryptographic primitive that must run in constant time
- [x] Understanding a crash in an optimized build where the source-level debugger shows nonsense
> Business logic belongs in a high-level language. Everything else on the list is classic territory for assembly: performance analysis, code the compiler cannot express (switching stacks, saving all registers), code whose timing must not depend on secret data, and debugging below the level of the source.
:::

## 1.3 Your first x86-64 program

Here is a complete program that prints the squares of 1 to 5. Press **▶ Run**: it is assembled, linked with the C library by `gcc` and run on a real x86-64 Linux machine.

```asm
    .intel_syntax noprefix          # use Intel syntax: "mov dst, src", no % on registers
    .section .rodata                # read-only data follows
fmt: .asciz "%ld squared is %ld\n"  # a C string: the bytes plus a terminating 0

    .text                           # code follows
    .globl main                     # make "main" visible to the linker
main:
    push rbx                        # save rbx (we must preserve it) and align the stack
    mov ebx, 1                      # rbx = i = 1
.Lloop:
    mov rdx, rbx                    # third argument of printf: i ...
    imul rdx, rbx                   # ... times i
    mov rsi, rbx                    # second argument: i
    lea rdi, [rip + fmt]            # first argument: the address of the format string
    xor eax, eax                    # variadic call: 0 vector registers carry arguments
    call printf@PLT                 # printf(fmt, i, i * i)
    inc rbx                         # i = i + 1
    cmp rbx, 5                      # compare i with 5 ...
    jle .Lloop                      # ... and jump back while i <= 5
    xor eax, eax                    # return value 0
    pop rbx                         # restore the caller's rbx
    ret                             # return to the C runtime, which calls exit(0)
```

Line by line:

- **Line 1** `.intel_syntax noprefix` selects Intel syntax. GNU `as` defaults to AT&T syntax (`movq %rbx, %rdx`, operands reversed); this course writes Intel syntax and teaches you to read AT&T in Module 17.
- **Lines 2–3** put the format string in the **read-only data section** `.rodata`. `fmt:` is a **label**: a name for the address where the string starts. `.asciz` stores the characters followed by a zero byte, which is what C functions expect.
- **Lines 5–7** switch to the code section `.text` and define `main`. `.globl main` exports the symbol so that the C runtime's start-up code, which calls `main`, can find it.
- **Line 8** `push rbx`. `rbx` is a **callee-saved** register: a function may use it but must restore it before returning. We use it for `i` because `printf` must preserve it too, so `i` survives the calls. The push also realigns the stack to 16 bytes, which the calling convention requires before a `call` (Module 10).
- **Lines 9–10** set `i = 1` and define a local label `.Lloop` (labels starting with `.L` are local to the file and don't appear in the symbol table). Writing `ebx` instead of `rbx` is deliberate: writing a 32-bit register clears the upper 32 bits, and the instruction is one byte shorter (Module 5).
- **Lines 11–15** load the arguments of `printf(fmt, i, i*i)`. On Linux x86-64, the first six integer or pointer arguments go in `rdi, rsi, rdx, rcx, r8, r9`, in that order (the System V ABI, Module 10). `lea rdi, [rip + fmt]` computes the address of `fmt` relative to the current instruction, so the program works wherever it is loaded in memory (position-independent code, Module 22). `xor eax, eax` sets `eax` to 0: for functions with a variable number of arguments, `al` must hold the number of vector registers used.
- **Line 16** calls `printf` through the **PLT** (procedure linkage table), the mechanism that lets your program call a function in the shared C library.
- **Lines 17–19** increment `i`, compare it with 5 and jump back to `.Lloop` if `i <= 5`. `cmp` subtracts and sets the **flags**; `jle` ("jump if less or equal") reads them (Modules 7 and 9).
- **Lines 20–22** return 0 in `eax` (the return-value register), restore `rbx` and return.

Twenty-two lines for a five-line C program. In exchange, nothing is hidden: you can see every register, every memory access and every decision.

:::note Comments
GNU `as` on x86 accepts `#` comments (to the end of the line) and `/* … */` comments. The ARM64 assembler uses `//`, and RISC-V uses `#`. In this course every instruction of an example has a comment until the idiom is familiar.
:::

:::quiz single
Why does the program keep `i` in `rbx` rather than in `rcx`?
- [ ] `rcx` cannot hold numbers larger than 255
- [x] `printf` may change `rcx`, but it must preserve `rbx`, so `i` survives the call only in `rbx`
- [ ] `imul` only works with `rbx`
- [ ] `rcx` is reserved for the program counter
> The calling convention divides registers into *caller-saved* ones (`rax, rcx, rdx, rsi, rdi, r8–r11`), which any function may destroy, and *callee-saved* ones (`rbx, rbp, r12–r15`), which a function must restore before it returns. A value that must live across a call goes into a callee-saved register (which you then save and restore yourself, as `push rbx`/`pop rbx` do) or onto the stack.
:::

:::quiz multi
Which lines of the program produce **no** machine instruction?
- [x] `.section .rodata`
- [x] `fmt: .asciz "%ld squared is %ld\n"` (it produces data bytes, not instructions)
- [x] `.globl main`
- [ ] `xor eax, eax`
- [ ] `ret`
> Directives control the assembler: which section the following bytes go to, which symbols are exported, and data to store. `.asciz` emits bytes into the data section; they are never executed. `xor eax, eax` and `ret` are real instructions (`31 c0` and `c3`).
:::

:::quiz single
What does `lea rdi, [rip + fmt]` put into `rdi`?
- [ ] The first 8 bytes of the format string
- [x] The address of the format string
- [ ] The address of the `lea` instruction
- [ ] The length of the string
> `lea` means "load effective address": it computes the address the brackets describe and stores the *address* itself, without reading memory. `mov rdi, [rip + fmt]` would instead load the 8 bytes stored at `fmt`. `printf` wants a pointer, so `lea` is right.
:::

The rest of an assembly function is about following rules that other code relies on: which registers carry arguments, which ones you must preserve, how the stack must be aligned. These rules, the **calling convention** or **ABI**, are what make it possible to call C from assembly and assembly from C. Your first exercises are functions called from C test code: the arguments arrive in `rdi`, `rsi`, `rdx`, … and you leave the result in `rax`.

:::exercise The answer
Write the function `long answer(void)` in x86-64 assembly: it returns 42. The C tests call it and check the value in `rax`. (Remember `.globl`, so that the tests can find your function.)
```asm starter
    .intel_syntax noprefix
    .text
    .globl answer
answer:
    mov eax, 24
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl answer
answer:
    mov eax, 42        # the return value goes in rax; writing eax also clears the upper half
    ret                # return to the caller
```
```c tests
long answer(void);
int main(void) {
    CHECK_INT(answer(), 42);
    CHECK_INT(answer() + answer(), 84);
    return CM_DONE();
}
```
- **L1** Intel syntax, as everywhere in this course.
- **L3** `.globl answer` exports the symbol: without it, the linker cannot connect the test's call `answer()` to your code ("undefined reference to `answer`").
- **L4** The label is the function: calling `answer` jumps to this address.
- **L5** The System V ABI returns integers in `rax`. `mov eax, 42` writes the low 32 bits, and every write to a 32-bit register also sets the upper 32 bits of the full 64-bit register to zero, so `rax` is exactly 42. (`mov rax, 42` works too, but its encoding is 7 bytes instead of 5.)
- **L6** `ret` pops the return address that `call` pushed and jumps there.
:::

:::exercise Add, then double
Write `long add_double(long a, long b)` returning `2 * (a + b)`. `a` arrives in `rdi`, `b` in `rsi`; the result goes in `rax`. Use only `mov`, `add` and `ret` (multiplication comes later).
```asm starter
    .intel_syntax noprefix
    .text
    .globl add_double
add_double:
    mov rax, rdi
    add rax, rsi
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl add_double
add_double:
    mov rax, rdi       # rax = a
    add rax, rsi       # rax = a + b
    add rax, rax       # rax = 2 * (a + b)
    ret
```
```c tests
long add_double(long a, long b);
int main(void) {
    CHECK_INT(add_double(1, 2), 6);
    CHECK_INT(add_double(-5, 3), -4);
    CHECK_INT(add_double(0, 0), 0);
    CHECK_INT(add_double(1000000000000L, 1), 2000000000002L);
    return CM_DONE();
}
```
- **L5** Copy the first argument into the return register. `mov` copies; the source `rdi` is unchanged.
- **L6** `add rax, rsi` means `rax = rax + rsi`. In Intel syntax the destination comes first and is also the first source: two-operand instructions *overwrite* their first operand.
- **L7** Adding a register to itself doubles it. The starter stopped after the sum, so it returned `a + b`.
- The last test uses values above 2³² to check that you worked with the 64-bit registers (`rax`, `rdi`, `rsi`); using `eax`, `edi`, `esi` would lose the upper half.
:::

## 1.4 Watching instructions execute

Reading assembly is much easier once you have watched it run. The **tracer** below executes x86-64 code one instruction at a time and shows the registers, the flags and the stack after each step; changed values are highlighted. This loop adds `1 + 2 + … + n` with `n` arriving in `rdi`. Press **Step** repeatedly and watch `rax` and `rcx`:

:::trace Sum 1 + 2 + … + n, with n = 5
@ rdi=5
    .intel_syntax noprefix
    .globl main
main:
    xor eax, eax          # sum = 0
    mov ecx, 1            # i = 1
.Lloop:
    cmp rcx, rdi          # compare i with n (sets the flags)
    jg .Ldone             # if i > n, leave the loop
    add rax, rcx          # sum += i
    inc rcx               # i++
    jmp .Lloop            # repeat
.Ldone:
    ret                   # result in rax
:::

Things to notice while stepping:

- `xor eax, eax` sets `rax` to 0 *and* sets the zero flag `ZF`: almost every arithmetic instruction updates the flags as a side effect.
- `cmp rcx, rdi` computes `rcx − rdi` and throws the result away, keeping only the flags. When `i = 6`, `6 − 5` is positive and `jg` ("jump if greater", signed) is taken.
- The loop runs 5 times, so 5 × 5 instructions plus the set-up and exit: the status line counts them. Counting executed instructions is the first step of performance analysis.
- Press **◀ Back** to undo a step: the tracer keeps the history, which is a good way to check a prediction ("what will `rax` be after the next `add`?").

:::quiz single
In the tracer, how many times is the `add rax, rcx` instruction executed for `n = 5`, and what is the final `rax`?
- [ ] 6 times, 21
- [x] 5 times, 15
- [ ] 4 times, 10
- [ ] 5 times, 21
> The body runs for i = 1, 2, 3, 4, 5; when i = 6 the `jg` leaves the loop before the `add`. 1 + 2 + 3 + 4 + 5 = 15.
:::

## 1.5 Without the C library: talking to the kernel

`printf` is a C library function. Underneath, every output eventually becomes a **system call**: a request to the operating-system kernel. You can make system calls directly, without any library. This program writes a message and exits with status 0:

```asm
# gcc-flags: -nostdlib -static
    .intel_syntax noprefix
    .section .rodata
msg: .ascii "Hello from a program with no C library!\n"
    len = . - msg                  # assembly-time constant: current address minus msg

    .text
    .globl _start                  # the entry point when there is no C runtime
_start:
    mov eax, 1                     # system call number 1 = write
    mov edi, 1                     # argument 1: file descriptor 1 = standard output
    lea rsi, [rip + msg]           # argument 2: address of the bytes
    mov edx, len                   # argument 3: how many bytes
    syscall                        # enter the kernel; the result comes back in rax

    mov eax, 60                    # system call number 60 = exit
    xor edi, edi                   # argument 1: exit status 0
    syscall                        # does not return
```

- **Line 1** is a course convention: `# gcc-flags:` passes options to gcc. `-nostdlib` means "don't link the C library or its start-up code", `-static` produces a self-contained executable.
- **Line 5** `len = . - msg`: the dot is the current address (here, just after the string), so `len` is the string's length, computed by the assembler. It's a constant, not stored anywhere.
- **Lines 8–9** Without the C runtime there's nobody to call `main`. The linker uses the symbol `_start` as the program's entry point; the kernel jumps there when the program starts.
- **Lines 10–14** Linux x86-64 system calls take the call number in `rax` and arguments in `rdi, rsi, rdx, r10, r8, r9`. `write(1, msg, len)` returns the number of bytes written (or a negative error code) in `rax`.
- **Lines 16–18** `exit(0)`. You **must** exit: `_start` has no caller to return to, and running past the end of the code would execute whatever bytes come next and crash.

The exit status is how a program reports success (0) or failure (non-zero) to the shell. Here a program exits with status 7 on purpose; the runner shows the exit code:

```asm exit
# gcc-flags: -nostdlib -static
    .intel_syntax noprefix
    .text
    .globl _start
_start:
    mov eax, 60        # exit
    mov edi, 7         # status 7: the shell sees $? = 7
    syscall
```

:::warn What happens if you forget to exit
Delete the last three lines of the first program and run it: the processor keeps executing the bytes after your last `syscall`, which are not instructions you wrote, and the program dies with a segmentation fault or an illegal-instruction error. Assembly has no safety net: there is no "end of function" unless you write one.
:::

:::quiz single
In the system-call program, why must `_start` end with an `exit` system call instead of `ret`?
- [ ] `ret` is not allowed in programs built with `-nostdlib`
- [x] Nothing called `_start`: there is no return address to go back to, so `ret` would jump to garbage
- [ ] `ret` only works with the C library's `main`
- [ ] The kernel ignores `ret`
> `main` returns to the C runtime, which then calls `exit`. `_start` is entered directly by the kernel. The value on top of the stack at that moment is `argc`, not a return address, so `ret` would jump to address 1 (or similar) and crash.
:::

:::quiz multi
Which statements about the Linux x86-64 system-call interface are correct?
- [x] The system-call number goes in `rax`
- [x] The fourth argument goes in `r10`, not `rcx` as for a normal function call
- [x] The result (or a negative error number) comes back in `rax`
- [ ] System calls are made with the `call` instruction
- [ ] Each program can choose its own system-call numbers
> `syscall` itself overwrites `rcx` (it stores the return address there) and `r11` (the saved flags), which is why the kernel's convention uses `r10` for the fourth argument. Numbers are fixed by the kernel for each architecture: `write` is 1 on x86-64 but 64 on ARM64 and RISC-V. Module 13 covers system calls fully.
:::

## 1.6 Three instruction sets, one function

Here is `long add3(long a, long b, long c)`, returning `a + b + c`, in the three ISAs of this course:

| x86-64 | ARM64 (AArch64) | RISC-V (RV64) |
|---|---|---|
| `lea rax, [rdi + rsi]` | `add x0, x0, x1` | `add a0, a0, a1` |
| `add rax, rdx` | `add x0, x0, x2` | `add a0, a0, a2` |
| `ret` | `ret` | `ret` |

Arguments arrive in `rdi, rsi, rdx` (x86-64), `x0, x1, x2` (ARM64) and `a0, a1, a2` (RISC-V); the result goes back in `rax`, `x0` and `a0`. The ARM64 and RISC-V versions look almost the same: both are **RISC** (reduced instruction set computer) designs. x86-64 is a **CISC** (complex instruction set computer) design with a long history. The differences you will meet:

| | x86-64 | ARM64 | RISC-V |
|---|---|---|---|
| Instruction length | 1 to 15 bytes | always 4 bytes | 4 bytes (2 with the compressed extension) |
| General-purpose registers | 16 | 31 (+ zero register / stack pointer) | 31 + `x0`, which is always zero |
| Operands | 2 (destination is also a source) | 3 (`add x0, x1, x2`) | 3 (`add a0, a1, a2`) |
| Arithmetic on memory | yes (`add [rdi], rax`) | no: load/store architecture | no: load/store architecture |
| Condition flags | yes, set by most arithmetic | yes, set only by `cmp`, `adds`, … | **none**: branches compare registers |
| Return address | pushed on the stack by `call` | stored in register `x30` by `bl` | stored in register `ra` by `call`/`jal` |
| System call | `syscall`, number in `rax` | `svc 0`, number in `x8` | `ecall`, number in `a7` |

Both RISC designs are **load/store** architectures: only load and store instructions touch memory, everything else works on registers. That makes the hardware simpler and the instruction encoding regular, at the price of more instructions for some tasks. x86-64 can, for example, add a register to a memory location in one instruction. Modern x86 processors internally split such instructions into RISC-like *micro-operations*, so the difference is mostly in the encoding and the programming model.

The same "hello" program on ARM64, assembled and run on a real ARM server:

```arm64
    .section .rodata
msg: .asciz "Hello from ARM64! 6 * 7 = %ld\n"
    .text
    .globl main
main:
    stp x29, x30, [sp, -16]!   // save the frame pointer and the return address (x30)
    mov x29, sp
    mov x1, 6
    mov x2, 7
    mul x1, x1, x2             // three operands: x1 = x1 * x2
    adrp x0, msg               // address of msg: the 4 KiB page ...
    add x0, x0, :lo12:msg      // ... plus the low 12 bits
    bl printf                  // "branch with link": x30 = return address
    mov w0, 0                  // return 0
    ldp x29, x30, [sp], 16     // restore x29 and x30
    ret                        // jump to the address in x30
```

And on RISC-V, without a C library (the simulator in this page runs it; try **⏯ Step** to open the debugger):

```riscv
    .globl _start
    .text
_start:
    li a0, 1                   # fd 1 = standard output
    la a1, msg                 # address of the message (a pseudo-instruction: auipc + addi)
    li a2, 18                  # length in bytes
    li a7, 64                  # system call 64 = write (RISC-V numbering)
    ecall
    li a0, 0                   # exit status 0
    li a7, 93                  # system call 93 = exit
    ecall
    .section .rodata
msg: .ascii "Hello from RISC-V\n"
```

Notice `bl`/`x30` (ARM64) and the fact that the ARM64 `main` must save `x30` before calling `printf`: `bl` overwrites it, so without the save, `main` would no longer know where to return. On x86-64, `call` pushes the return address on the stack instead, so there's nothing to save.

:::quiz multi
Which of these differences between x86-64 and RISC-V are real?
- [x] RISC-V has no condition flags; its branches compare two registers directly (`blt a0, a1, label`)
- [x] x86-64 instructions can read or write memory as part of an arithmetic operation; RISC-V arithmetic only uses registers
- [ ] RISC-V has fewer general-purpose registers than x86-64
- [x] Register `x0` (`zero`) in RISC-V always reads as 0, and writes to it are discarded
- [x] x86-64 `call` stores the return address on the stack; RISC-V `call` stores it in register `ra`
> RISC-V has 32 integer registers (31 usable plus `zero`), x86-64 has 16. A hard-wired zero register gives many instructions for free: `mv a0, a1` is really `addi a0, a1, 0`, `j label` is `jal zero, label` (discard the return address).
:::

:::exercise ARM64: twice plus
Write `long twice_plus(long x, long y)` in ARM64 assembly, returning `2*x + y`. Arguments arrive in `x0` and `x1`; return the result in `x0`. ARM64 instructions have three operands: `add xd, xn, xm` computes `xd = xn + xm`.
```arm64 starter
    .text
    .globl twice_plus
twice_plus:
    add x0, x0, x1
    ret
```
```arm64 solution
    .text
    .globl twice_plus
twice_plus:
    add x0, x0, x0      // x0 = 2 * x
    add x0, x0, x1      // x0 = 2 * x + y
    ret                 // return to the address in x30
```
```c tests
long twice_plus(long x, long y);
int main(void) {
    CHECK_INT(twice_plus(5, 1), 11);
    CHECK_INT(twice_plus(-3, 10), 4);
    CHECK_INT(twice_plus(0, -7), -7);
    CHECK_INT(twice_plus(4000000000L, 5), 8000000005L);
    return CM_DONE();
}
```
- **L4** With three operands, a register can be both sources: `x0 + x0` doubles `x`.
- **L5** Then add `y`. (ARM64 can also do it in one instruction with a shifted operand: `add x0, x1, x0, lsl 1` computes `x1 + (x0 << 1)`; Module 25.)
- **L6** `ret` jumps to the return address the caller's `bl` left in `x30`. This function calls nothing, so it never touches `x30` and doesn't need to save it.
:::

:::exercise RISC-V: sum of three
Write `sum3(a, b, c)` in RISC-V assembly: return `a + b + c`. Arguments arrive in `a0`, `a1`, `a2`; return the result in `a0`. The tests are RISC-V code too: they call your function and check `a0` with `CHECK_EQ`.
```riscv starter
    .globl sum3
    .text
sum3:
    add a0, a0, a1
    ret
```
```riscv solution
    .globl sum3
    .text
sum3:
    add a0, a0, a1      # a0 = a + b
    add a0, a0, a2      # a0 = a + b + c
    ret                 # jalr zero, 0(ra): jump to the return address
```
```riscv tests
    .globl tests
    .text
tests:
    addi sp, sp, -16
    sd ra, 8(sp)                # tests calls other functions: save its own return address
    li a0, 1
    li a1, 2
    li a2, 3
    call sum3
    CHECK_EQ a0, 6, "sum3(1, 2, 3) == 6"
    li a0, -10
    li a1, 4
    li a2, 6
    call sum3
    CHECK_EQ a0, 0, "sum3(-10, 4, 6) == 0"
    li a0, 5000000000
    li a1, 1
    li a2, 1
    call sum3
    CHECK_EQ a0, 5000000002, "sum3(5000000000, 1, 1) == 5000000002"
    ld ra, 8(sp)
    addi sp, sp, 16
    ret
```
- **L4** RISC-V arithmetic has three register operands; destination first.
- **L5** The starter stopped after two additions, so it returned `a + b`.
- **L6** `ret` is a pseudo-instruction for `jalr zero, 0(ra)`: jump to the address in `ra` and throw away the new return address by writing it to `zero`. Use the **Machine code** button on any RISC-V example to see what each pseudo-instruction expands to.
:::

## 1.7 Assembly and C: reading compiler output

Compilers are the biggest producers of assembly. The C code block below has a **Compiler output** button: it shows the x86-64 assembly gcc generates (in Intel syntax). Press it:

```c
#include <stdio.h>

long add3(long a, long b, long c) {
    return a + b + c;
}

long scale(long x) {
    return 9 * x + 4;
}

int main(void) {
    printf("%ld %ld\n", add3(1, 2, 3), scale(5));
    return 0;
}
```

With optimization (`-O2`) gcc produces, for the two functions:

```text
add3:
        add     rdi, rsi
        lea     rax, [rdi+rdx]
        ret
scale:
        lea     rax, [rdi+4+rdi*8]
        ret
```

(Depending on the gcc version the last line may be printed as `lea rax, 4[rdi+rdi*8]`: the same instruction, with the displacement written in front of the brackets.) `scale` computes `9x + 4` with a single `lea`: the address-calculation hardware can compute `base + index*scale + displacement` with a scale of 1, 2, 4 or 8, so `rdi + rdi*8 + 4` is exactly `9x + 4`, without a multiplication. Compilers use tricks like this everywhere. Recognising them is a big part of reading compiler output (Module 18). (Also notice that `main` probably contains no calls to `add3` and `scale` at all: gcc computes `6` and `49` at compile time.)

:::quiz single
Which single x86-64 instruction computes `rax = 5 * rdi`?
- [x] `lea rax, [rdi + rdi*4]`
- [ ] `lea rax, [rdi*5]`
- [ ] `mov rax, [rdi + rdi*4]`
- [ ] `add rax, rdi*5`
> The scale factor can only be 1, 2, 4 or 8, so `rdi*5` is not encodable; `rdi + rdi*4` is. `mov` with brackets would *read memory* at that address instead of computing it.
:::

## 1.8 How this course runs your code, and your own set-up

Every runnable example on these pages runs for real:

| Language block | What happens when you press ▶ Run |
|---|---|
| x86-64 assembly | gcc assembles it with GNU `as`, links it (with the C library unless you ask for `-nostdlib`) and runs it on a real x86-64 Linux machine at Compiler Explorer |
| ARM64 assembly | the same with an AArch64 gcc, run on a real ARM64 machine |
| RISC-V assembly | assembled and run by the course's RISC-V simulator in your browser; **⏯ Step** opens a debugger with breakpoints |
| C | compiled with gcc `-O2` and run; **Compiler output** shows the generated assembly |

The **Machine code** button on assembly blocks shows the bytes the assembler produced for each instruction. **✎ Edit** lets you change any example; your edits are saved in this browser.

For exercises, your assembly is linked with C (or RISC-V) test code that calls your function and checks the results. Every exercise has a worked solution with a line-by-line explanation, but try first: the error messages and failing checks are part of the learning.

To work on your own machine (recommended from Module 4 on):

- **Linux (x86-64)**: install `gcc`, `binutils` and `gdb` (`sudo apt install build-essential gdb`). Build with `gcc prog.s -o prog` (with C library) or `gcc -nostdlib -static prog.s -o prog`.
- **Other architectures on Linux**: `sudo apt install gcc-aarch64-linux-gnu gcc-riscv64-linux-gnu qemu-user`, then `aarch64-linux-gnu-gcc -static prog.s -o prog && qemu-aarch64 ./prog` (RISC-V: `riscv64-linux-gnu-gcc -nostdlib -static prog.s -o prog && qemu-riscv64 ./prog`).
- **Windows**: use WSL (Windows Subsystem for Linux) with Ubuntu and follow the Linux instructions. The Windows x64 calling convention is different from Linux's; this course uses Linux's.
- **macOS**: Apple Silicon Macs are ARM64, but macOS uses its own conventions (symbols with a leading underscore, different system calls and assembler syntax for some details). The simplest route is a Linux virtual machine or a container (`docker run -it ubuntu`).

:::tip Learning advice
Type the examples rather than copying them, change one thing at a time and predict the result before you run. When something crashes, step through it in the tracer or in a debugger. Assembly rewards patience: after a few modules, reading it becomes as natural as reading C.
:::

## 1.9 The trace table: be the processor

The most useful tool for learning assembly is a pencil. Before you run a program, play the processor: make one column per register, one row per instruction, and fill in what changes.

Take these five instructions, with `rdi` = 5 and `rsi` = 7 at the start:

| Instruction | `rax` | `rdi` | `rsi` | In words |
|---|---|---|---|---|
| *(start)* | ? | 5 | 7 | the arguments arrive |
| `mov rax, rdi` | **5** | 5 | 7 | copy `rdi` into `rax` |
| `add rax, rsi` | **12** | 5 | 7 | add `rsi` to it |
| `add rax, rax` | **24** | 5 | 7 | double it |
| `sub rax, 3` | **21** | 5 | 7 | take away 3 |
| `ret` | 21 | 5 | 7 | return; the answer is in `rax` |

Three habits make the table work:

1. **Write `?` for anything you haven't set.** A register always holds *something*, but it isn't zero unless someone made it zero.
2. **Change only the left-hand operand.** In `add rax, rsi`, `rax` changes and `rsi` doesn't. Most x86 instructions follow this pattern.
3. **Say the line in words.** If you can't, that is the instruction to look up (next section).

Now check yourself against the tracer. Press the step button and compare each row:

:::trace The same five instructions
@ rdi=5
@ rsi=7
    .intel_syntax noprefix
    .globl f
f:
    mov rax, rdi
    add rax, rsi
    add rax, rax
    sub rax, 3
    ret
:::

:::quiz single
`rax` = 10 and `rcx` = 4. What are they after `sub rax, rcx` followed by `add rcx, rax`?
- [x] `rax` = 6, `rcx` = 10
- [ ] `rax` = 6, `rcx` = 4
- [ ] `rax` = 10, `rcx` = 10
- [ ] `rax` = 6, `rcx` = 14
> The first line changes only `rax`: 10 − 4 = 6. The second changes only `rcx`: 4 + 6 = 10. It uses the new `rax`, because instructions take effect one after another.
:::

:::exercise Your own small calculation
Write `long price(long items, long each)` in x86-64. It returns `items × each`, plus 5 for delivery. The arguments arrive in `rdi` and `rsi`, and the result goes back in `rax`. The multiply instruction is `imul rax, rsi` (`rax` becomes `rax × rsi`).

Fill in a trace table for `items` = 3 and `each` = 20 before you press ▶ Run tests.
:::hint
You need four instructions: copy the first argument into `rax`, multiply, add, return.
:::
```asm starter
    .intel_syntax noprefix
    .text
    .globl price
price:
    mov rax, rdi
    add rax, rsi
    add rax, 5
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl price
price:
    mov rax, rdi        # rax = items
    imul rax, rsi       # rax = items * each
    add rax, 5          # plus delivery
    ret                 # the result is in rax
```
```c tests
long price(long items, long each);
int main(void) {
    CHECK_INT(price(3, 20), 65);
    CHECK_INT(price(1, 1), 6);
    CHECK_INT(price(0, 99), 5);
    CHECK_INT(price(1000, 1000), 1000005);
    return CM_DONE();
}
```
- **L5** The function may not start from an unknown `rax`, so it copies the first argument there.
- **L6** `imul rax, rsi` multiplies in place. The starter added instead: with 3 and 20 it gives 28 rather than 65.
- **L7** Adds the constant 5, an **immediate** stored inside the instruction.
- **L8** `ret` goes back to the caller, which looks for the result in `rax`.
:::

## 1.10 How to look an instruction up

Nobody remembers every instruction. Good assembly programmers know how to look one up in a minute. The official source for x86-64 is Intel's *Software Developer's Manual*, Volume 2. Its entries look frightening at first, but they all have the same five parts, and you usually need only three of them.

Here is the information in the entry for `ADD`, cut down to two of its many rows:

| Opcode | Instruction | What the row says |
|---|---|---|
| `REX.W + 83 /0 ib` | `ADD r/m64, imm8` | add a small constant (1 byte, sign-extended) to a 64-bit register or memory |
| `REX.W + 01 /r` | `ADD r/m64, r64` | add a 64-bit register to a 64-bit register or memory |

How to read the shorthand:

- `r64` is a 64-bit register, `r32` a 32-bit one, `r8` an 8-bit one.
- `r/m64` is a 64-bit register **or** a 64-bit memory operand. If no row has two `m` operands, the instruction can't go from memory to memory.
- `imm8` and `imm32` are constants of 1 and 4 bytes stored in the instruction.
- `xmm1` and `ymm1` are vector registers, which you'll meet in Module 15.

**Read an entry in this order:**

1. **The one-line description** at the top. Is it the instruction you want?
2. **The instruction column.** Which operand combinations exist?
3. **"Flags Affected".** Which flags does it change? Jumps after it depend on this.
4. **"Operation"**, the pseudocode, when a detail matters.
5. **"Exceptions"**, when it crashes and you want to know why.

On ARM64 the equivalent is the *Arm Architecture Reference Manual*, and for RISC-V it is the *Unprivileged ISA* specification, which is short enough to read from end to end.

:::tip You don't need the 5,000 pages
The [cheat sheet](../cheatsheet.html) covers what this course uses. Open the manual when the cheat sheet isn't enough.
:::

:::quiz multi
The manual lists these forms of `MOV`, among others: `MOV r/m64, r64`, `MOV r64, r/m64`, `MOV r/m64, imm32`. Which lines are therefore possible?
- [x] `mov qword ptr [rdi], rax`
- [x] `mov rax, qword ptr [rdi]`
- [x] `mov qword ptr [rdi], 7`
- [ ] `mov qword ptr [rdi], qword ptr [rsi]`
> Each form allows at most one memory operand (`r/m`), so memory to memory isn't on the list. The other three match a form exactly.
:::

## This module on one page

- An **instruction** is a few bytes. An **assembler** turns each line of text into those bytes.
- **Registers** are the processor's trays. Everything you calculate passes through them.
- In Intel syntax the **destination comes first**: `add rax, rbx` changes `rax`.
- `main` is called by the C start-up code. `_start` is where a program without the C library begins.
- x86-64, ARM64 and RISC-V express the same ideas with different words.

**Mistakes everyone makes at first**

| What you see | What it usually means |
|---|---|
| The program prints nothing and exits | the text has no newline, or `write` got the wrong length |
| A crash inside `printf` | the stack isn't aligned to 16 bytes, or `al` wasn't set (Module 10) |
| "undefined reference to `main`" | you forgot `.globl main`, or misspelled the label |
| The result is nonsense | you read a register you never set |

## Challenge questions

1. **Counting bytes.** Without assembling, estimate how many bytes the first five instructions of `_start` in section 1.5 occupy, using the encodings in section 1.1 as a guide. Then press **Machine code** on that example and compare. Which instruction surprised you, and why are x86 instructions variable in length at all?

:::answer Answer
`mov eax, 1` is 5 bytes (`b8` + a 4-byte immediate), like `mov eax, 42` in the table. `mov edi, 1` is also 5 bytes (`bf 01 00 00 00`). `lea rsi, [rip + msg]` is 7 bytes: a REX prefix (`48`) for the 64-bit register, the opcode `8d`, a ModRM byte and a 4-byte displacement. `mov edx, len` is 5 bytes, and `syscall` is 2 (`0f 05`). Total: 24 bytes.

The surprise is usually `lea`: the 64-bit register needs an extra prefix byte, and RIP-relative addresses always use a 4-byte offset. x86 is variable-length for historical reasons: the 8086 (1978) was designed when memory was expensive, so common instructions got short encodings, and every extension since (32-bit, 64-bit, SSE, AVX) added prefixes rather than breaking old programs. The cost is complex decoding hardware; the benefit is compact code and 45 years of backward compatibility. Module 18 decodes the format in detail.
:::

2. **Why `xor eax, eax`?** Compilers write `xor eax, eax` instead of `mov eax, 0`. Give two reasons, and say what the two do differently.

:::answer Answer
(1) **Size**: `xor eax, eax` is 2 bytes (`31 c0`); `mov eax, 0` is 5 bytes. Smaller code means more code fits in the instruction cache. (2) **Speed**: modern x86 processors recognise `xor reg, reg` as a *zeroing idiom*. They know the result is zero regardless of the old value, so the instruction doesn't wait for whatever was last written to `eax` (no dependency). On many cores it isn't even executed: the register renamer just points `rax` at a zero.

The difference: `xor` sets the flags (ZF = 1, CF = OF = SF = 0), while `mov` doesn't change them. So if you need to clear a register *between* a `cmp` and the conditional jump that reads its flags, you must use `mov reg, 0`. Like `mov eax, 0`, `xor eax, eax` clears all 64 bits of `rax`.
:::

3. **Portable assembly?** A friend proposes to "write the program in assembly once and run it on both x86-64 and ARM64 servers". Explain why that doesn't work, and name two ways to get portability *and* the performance of hand-tuned code.

:::answer Answer
Assembly is a textual form of one ISA's machine code: x86-64 and ARM64 have different instructions, registers, encodings, calling conventions and system-call numbers, so no single assembly source can produce both (each assembler rejects the other's instructions). Even within one ISA, programs depend on the OS (Linux vs Windows conventions).

Ways to get portability with performance: (a) write the program in C, C++ or Rust and only the hot kernels in assembly, **once per ISA**, selected at build time (`#ifdef __x86_64__` / `__aarch64__`) or at run time according to the CPU's features (Module 31); (b) use **intrinsics** (C functions that map onto specific SIMD instructions, Modules 15, 16, 30) or portable SIMD libraries that wrap them; (c) rely on the compiler's auto-vectorization, checked by reading its output. This is how real libraries (OpenSSL, FFmpeg, the C library's `memcpy`) do it.
:::

## Plan your project: a multiplication table, twice

Write two programs that print a 9 × 9 multiplication table:

```text
 1  2  3  4  5  6  7  8  9
 2  4  6  8 10 12 14 16 18
...
 9 18 27 36 45 54 63 72 81
```

1. **x86-64 with the C library**: `main` with two nested loops, calling `printf("%3ld", i * j)` for each entry and `putchar('\n')` (or `printf("\n")`) after each row.
2. **RISC-V without any library**: `_start`, the same nested loops, and your own routine that converts a number to decimal characters and prints it with the `write` system call.

**Design decisions to make before coding**

- *Which registers hold `i` and `j`?* On x86-64 they must survive `printf`, so use callee-saved registers (`rbx`, `r12`–`r15`) and save them at the start of `main`. How many pushes do you need for the stack to stay 16-byte aligned at each `call`? (At entry to `main`, `rsp` is 8 bytes below a 16-byte boundary because of the return address; each push moves it by 8.)
- *How do you print a number without printf?* Repeatedly divide by 10: the remainders are the digits, from the last to the first. Write them into a small buffer from right to left, then write the buffer. On RISC-V, `remu` gives the remainder and `divu` the quotient. Pad to width 3 with spaces so the columns line up.
- *Where does the buffer live?* On the stack (reserve space by subtracting from `sp`) or in `.bss`. Since the program is a single thread, either works.

**Milestones**: (1) print one row with fixed numbers; (2) the inner loop over `j`; (3) the outer loop over `i` and the newlines; (4) the RISC-V number printer, tested alone on 0, 7, 42 and 81; (5) the full RISC-V table; (6) compare the instruction counts in the RISC-V debugger's status line.

**Extensions**: make the size a constant defined with `.equ N, 12` and check both programs adapt; print a header row and column; port the x86-64 version to ARM64 (`bl printf`, save `x30` and the callee-saved `x19`, `x20`).

:::answer Full solution with line-by-line explanation
The x86-64 version:

```asm
    .intel_syntax noprefix
    .section .rodata
fmt: .asciz "%3ld"                  # each entry right-aligned in 3 characters

    .text
    .globl main
main:
    push rbx                        # rbx = i  (callee-saved: survives printf)
    push r12                        # r12 = j
    push r13                        # third push keeps rsp 16-byte aligned for the calls
    mov ebx, 1                      # i = 1
.Lrow:
    mov r12d, 1                     # j = 1
.Lcol:
    mov rsi, rbx                    # second argument: i ...
    imul rsi, r12                   # ... times j
    lea rdi, [rip + fmt]            # first argument: "%3ld"
    xor eax, eax                    # no vector arguments
    call printf@PLT
    inc r12                         # j++
    cmp r12, 9
    jle .Lcol                       # while j <= 9
    mov edi, 10                     # '\n'
    call putchar@PLT                # end of the row
    inc rbx                         # i++
    cmp rbx, 9
    jle .Lrow                       # while i <= 9
    xor eax, eax                    # return 0
    pop r13
    pop r12
    pop rbx                         # restore in the reverse order of the pushes
    ret
```

- **L3** `%3ld` prints a `long` in a field of 3 characters, right-aligned: that's what lines up the columns.
- **L8–L10** Three callee-saved registers are saved. At entry `rsp ≡ 8 (mod 16)` (the `call` that entered `main` pushed 8 bytes onto an aligned stack); three pushes make it `8 + 24 = 32 ≡ 0 (mod 16)`, aligned for our calls. With only two pushes, `printf` would be called with a misaligned stack, which can crash inside the library (SSE instructions that need 16-byte alignment). We don't use `r13`; the third push exists for alignment (`sub rsp, 8` would do the same).
- **L11** `ebx` rather than `rbx`: a 32-bit write zero-extends, and the encoding is shorter.
- **L12–L14** The outer loop's label, then `j = 1` at the start of every row.
- **L15–L19** `printf("%3ld", i * j)`: the product is computed directly in the second-argument register `rsi`. `imul rsi, r12` is the two-operand signed multiply: `rsi = rsi * r12`.
- **L20–L22** The inner loop: increment `j`, compare with 9 and jump back while `j <= 9`.
- **L23–L24** `putchar('\n')`: the character goes in `edi` as an `int`.
- **L25–L27** The outer loop, the same pattern with `i`.
- **L28–L32** Return 0 and restore the saved registers in the reverse order of the pushes (the stack is last-in, first-out).
:::

:::answer Full solution, part 2: the RISC-V version, line by line
The RISC-V version, with its own number printer:

```riscv
    .equ N, 9
    .globl _start
    .text
_start:
    li s0, 1                        # s0 = i
1:  li s1, 1                        # s1 = j
2:  mul a0, s0, s1                  # a0 = i * j
    call put3                       # print it right-aligned in 3 characters
    addi s1, s1, 1                  # j++
    li t0, N
    ble s1, t0, 2b                  # while j <= N (2b: the label "2" backwards)
    li a0, 1
    la a1, newline
    li a2, 1
    li a7, 64                       # write(1, "\n", 1)
    ecall
    addi s0, s0, 1                  # i++
    li t0, N
    ble s0, t0, 1b                  # while i <= N
    li a0, 0
    li a7, 93                       # exit(0)
    ecall

# put3(a0): print the unsigned number a0 right-aligned in a field of 3
put3:
    la t0, buf
    addi t0, t0, 3                  # t0 = one past the end of the 3-byte buffer
    li t1, 10
    li t3, ' '
3:  addi t0, t0, -1                 # move left
    remu t2, a0, t1                 # last decimal digit
    addi t2, t2, '0'                # as a character
    sb t2, 0(t0)
    divu a0, a0, t1                 # drop the digit
    bnez a0, 3b                     # until the number is 0
    la t4, buf
4:  beq t0, t4, 5f                  # pad the rest of the field with spaces
    addi t0, t0, -1
    sb t3, 0(t0)
    j 4b
5:  li a0, 1
    la a1, buf
    li a2, 3
    li a7, 64                       # write(1, buf, 3)
    ecall
    ret

    .data
buf: .ascii "   "
newline: .ascii "\n"
```

- **L1** `.equ N, 9` defines an assembly-time constant: change it to 12 and the loops adapt (the field width of 3 still fits 144).
- **L5** RISC-V calling convention: `s0`–`s11` are callee-saved, so `put3` must not change them, and the loop counters live there. (`put3` only uses `t` and `a` registers, which are caller-saved.)
- **L6–L7** Numeric labels `1:` and `2:` are local labels that can be reused; `2b` means "the nearest label 2 backwards", `5f` "the nearest label 5 forwards". They are convenient for loops.
- **L7–L8** `mul` computes the low 64 bits of the product, which is passed to `put3` in `a0`. `call` stores the return address in `ra`. `_start` itself never returns, so it doesn't need to save `ra`.
- **L10–L11** RISC-V branches compare two registers, so the bound 9 must be in a register first (`li t0, N`); `ble` is a pseudo-instruction for `bge t0, s1, 2b`.
- **L12–L16** `write(1, newline, 1)`: number 64 in `a7`, arguments in `a0`–`a2`, then `ecall`.
- **L17–L19** The outer loop.
- **L20–L22** `exit(0)`: system call 93.
- **L26–L27** `t0` = the address one past the end of the buffer. The digits are written from right to left, so we start at the end. (GNU `as` doesn't accept `la t0, buf + 3` when it builds position-independent code, hence the separate `addi`.)
- **L30–L35** The digit loop. `remu` (unsigned remainder) gives the last digit, adding the character `'0'` (48) turns 0–9 into the characters `'0'`–`'9'`, `sb` stores one byte, and `divu` removes the digit. The `bnez` test comes after the first digit, so the number 0 still prints one `0`.
- **L36–L40** Pad: while `t0` hasn't reached the start of the buffer, store a space. (`beq` compares two addresses; `5f` jumps forward to the write.)
- **L41–L46** Write the 3 bytes, then `ret` returns to the address in `ra`.
- **L48–L50** The buffer is in `.data` because the program writes to it (`.rodata` would be read-only: writing to it is a segmentation fault).

The output of both programs is the 9 × 9 table. In the debugger the RISC-V version executes about 3 000 instructions: roughly 37 per number, most of them in the digit loop. On x86-64 each `printf` call executes several hundred instructions inside the C library: convenience has a cost, which is one reason system software sometimes avoids `printf` in hot paths.
:::

## Five books, one chapter

:::merge
all: A program is translated in steps into bytes, and the processor carries out those bytes one instruction after another. Learn by running a tiny program first and explaining it afterwards.
csapp | follows one small C program through compiler, linker, loader, caches and operating system. It gives you the map of the whole country.
hyde | starts with a program that prints a line, calls it from C++, and introduces the x86-64 family and its memory. It ends (Chapter 16) with programs that need no C library at all.
armsmith | does the same first steps on an ARM board with GNU tools.
differ: Hyde works with MASM on Windows, Smith with GNU `as` on ARM, and CS:APP begins in C. This module shows the first program in three instruction sets side by side, so that you see what is an *idea* and what is only *spelling*.
:::

**Further reading on this topic**

:::books
duntemann | Chapters 1–3 | The gentlest introduction there is to what computers do underneath
:::
