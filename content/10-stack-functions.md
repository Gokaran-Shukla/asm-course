---
title: "The Stack and Functions: the System V ABI"
part: Part II · x86-64 Core
focus: ★★★ Core
time: 13 h
summary: How functions work at the machine level. The stack and rsp; call and ret; the System V AMD64 calling convention in full (integer and floating-point arguments, arguments on the stack, return values, caller- and callee-saved registers, 16-byte stack alignment, the red zone, variadic calls); stack frames with and without a frame pointer, prologues and epilogues, local variables and arrays on the stack; recursion and stack depth; passing and returning structures; the conventions of ARM64 (AAPCS64) and RISC-V, and how Windows x64 differs. Project - a backtrace: walk the frame-pointer chain of a running program and print the function behind each return address.
tag: What really happens in a function call, and the agreement that keeps caller and callee from stepping on each other.
first: 1,2,3,4,5,11
---

A function call looks trivial in C. In assembly it is a contract: the caller puts the arguments in agreed places, the callee must preserve certain registers and the stack, and the return value comes back in an agreed register. This contract, the **calling convention** (part of the **ABI**, the application binary interface), is what lets code written by different people, compilers and languages call each other. Get it slightly wrong and a program works until the day it doesn't.

:::start
plain: Calling a function is like lending your desk to a colleague. You agree on which drawers they may empty and which they must leave as they found them, where you put the work for them, and where they leave the result. That agreement is the **calling convention**. The **stack** is a pile of trays where everyone keeps their notes, last in, first out.
can: pass arguments and get results according to the rules
can: draw the stack frame of any function
can: write a recursive function that doesn't lose its data
words: stack, stack pointer, stack frame, calling convention, caller-saved, callee-saved, return address, prologue, epilogue, leaf function, red zone, ABI
:::

## 10.1 The stack

The stack is a region of memory that grows **downward**: `rsp` points to the most recently pushed 8-byte value (the **top** of the stack, at the lowest address in use). Memory below `rsp` is free; memory at and above it is in use.

| Instruction | Effect |
|---|---|
| `push x` | `rsp −= 8`, then store x at `[rsp]` |
| `pop x` | load x from `[rsp]`, then `rsp += 8` |
| `sub rsp, n` | reserve n bytes (uninitialised) |
| `add rsp, n` | release n bytes |
| `call f` | `push` the address of the next instruction, jump to `f` |
| `ret` | `pop` an address and jump to it |
| `leave` | `mov rsp, rbp` then `pop rbp` (undo a frame-pointer prologue) |

Every push needs a matching pop (or an `add rsp`) before `ret`, so that `ret` pops the return address and not something else. The main thread's stack is typically 8 MiB on Linux (`ulimit -s`), threads usually get 2–8 MiB; overflowing it hits an unmapped **guard page** and the program dies with SIGSEGV.

:::quiz multi
Which statements about the x86-64 stack are true?
- [x] `push rax` decrements `rsp` by 8, then stores `rax` at the new `[rsp]`
- [ ] The stack grows toward higher addresses
- [x] Values below `rsp` are free memory (except for the red zone of a leaf function)
- [x] Overflowing the stack hits an unmapped guard page and causes SIGSEGV
- [ ] `pop` erases the value it reads from memory
> The stack grows downward. `pop` only reads and moves `rsp`: the old value stays in memory until something overwrites it, which is why uninitialised locals often contain leftovers from earlier calls.
:::

## 10.2 call and ret

`call` pushes the **return address** (the address of the instruction after the `call`) and jumps; `ret` pops it back into `rip`. Step through two nested calls and watch the stack panel:

:::trace call, ret and the return addresses on the stack
@ rdi=3
@ stack
    .intel_syntax noprefix
    .globl main
main:
    call square_plus_one      # pushes the return address, jumps
    add rax, 100              # execution continues here after the ret
    ret
square_plus_one:
    push rbx                  # save a callee-saved register we will use
    mov rbx, rdi
    call square               # a nested call: another return address
    add rax, 1
    pop rbx                   # restore it
    ret                       # pop the return address into rip
square:
    mov rax, rdi
    imul rax, rax
    ret
:::

The stack panel shows each return address as "return to line N". At the deepest point, the stack holds (from the top): the return address into `square_plus_one`, the saved `rbx`, the return address into `main`. That chain of saved return addresses is what a debugger's backtrace reads.

:::quiz single
`rsp` = `0x7ffe0010` just before `call f`. What are `rsp` and `[rsp]` at the first instruction of `f`?
- [ ] `0x7ffe0010`, the address of `f`
- [x] `0x7ffe0008`, the address of the instruction after the `call`
- [ ] `0x7ffe0018`, the address of the `call`
- [ ] `0x7ffe0008`, the address of `f`
> `call` pushes (rsp −= 8) the address to return to: the instruction following the `call`. That's also why, at a function's entry, `rsp` is 8 bytes away from the 16-byte alignment the caller established.
:::

## 10.3 The System V AMD64 calling convention

Linux, macOS, the BSDs and most Unix-like systems on x86-64 use the **System V AMD64 ABI**:

| Item | Convention |
|---|---|
| Integer and pointer arguments 1–6 | `rdi`, `rsi`, `rdx`, `rcx`, `r8`, `r9` |
| Floating-point arguments 1–8 | `xmm0`–`xmm7` |
| More arguments | on the stack, pushed right to left: the 7th integer argument is at `[rsp + 8]` on entry, the 8th at `[rsp + 16]`, … (8 bytes each) |
| Integer return value | `rax` (128-bit values in `rdx:rax`) |
| Floating-point return value | `xmm0` (and `xmm1` for some structures) |
| **Callee-saved** (preserved across calls) | `rbx`, `rbp`, `r12`, `r13`, `r14`, `r15`, `rsp` (and the x87 control word, MXCSR control bits) |
| **Caller-saved** (may be destroyed by a call) | `rax`, `rcx`, `rdx`, `rsi`, `rdi`, `r8`–`r11`, all `xmm`/`ymm`/`zmm` registers, the flags |
| Stack alignment | `rsp` is a multiple of 16 **before** the `call` (so `rsp + 8` is a multiple of 16 at the callee's entry) |
| Red zone | the 128 bytes below `rsp` may be used by a function without moving `rsp`, as long as it calls nothing |
| Variadic functions | `al` = the number of vector registers used for arguments (an upper bound; 0–8) |
| Direction flag | DF = 0 at calls and returns (string instructions move forward) |

"Callee-saved" means: if a function uses `rbx`, it must restore the caller's value before returning, usually with a `push` in the prologue and a `pop` in the epilogue. "Caller-saved" means: if the caller needs a value in `rcx` after a call, it must save it itself, because the callee may freely overwrite `rcx`.

Arguments smaller than 64 bits occupy the low part of their register; the ABI leaves the upper bits **unspecified** (in practice gcc and clang extend `char`/`short` arguments to 32 bits, but don't rely on bits 32–63 for an `int` argument: use `movsxd` or `mov eax, edi` before 64-bit arithmetic).

:::quiz multi
A function uses `rbx`, `r12`, `rcx` and `r8` for its own purposes and calls other functions. Which statements are true?
- [x] It must save and restore `rbx` and `r12` for its caller
- [ ] It must save and restore `rcx` and `r8` for its caller
- [x] Values it keeps in `rcx` or `r8` are lost across its own calls unless it saves them
- [x] Values it keeps in `rbx` or `r12` survive its own calls
- [ ] It must save every register it uses
> The two halves of the contract: callee-saved registers belong to the caller (restore them if you touch them); caller-saved registers are scratch (anything you call may destroy them). The art of register allocation is putting long-lived values in callee-saved registers and temporaries in caller-saved ones.
:::

:::quiz single
A function `long f(long a, long b, long c, long d, long e, long g, long h, long i)` is called. Where is `h` at the first instruction of `f`?
- [ ] In `r10`
- [ ] At `[rsp]`
- [x] At `[rsp + 8]`
- [ ] At `[rsp + 16]`
> The first six arguments use registers; the 7th (`h`) and 8th (`i`) are on the stack. At entry, `[rsp]` is the return address, so the 7th argument is at `[rsp + 8]` and the 8th at `[rsp + 16]`.
:::

:::exercise Eight arguments
Write `long sum8(long a, long b, long c, long d, long e, long f, long g, long h)` in x86-64, returning the sum of all eight. The first six arrive in registers, `g` and `h` on the stack above the return address.
```asm starter
    .intel_syntax noprefix
    .text
    .globl sum8
sum8:
    lea rax, [rdi + rsi]
    add rax, rdx
    add rax, rcx
    add rax, r8
    add rax, r9
    add rax, qword ptr [rsp]
    add rax, qword ptr [rsp + 8]
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl sum8
sum8:
    lea rax, [rdi + rsi]          # a + b
    add rax, rdx                  # + c
    add rax, rcx                  # + d
    add rax, r8                   # + e
    add rax, r9                   # + f
    add rax, qword ptr [rsp + 8]  # + g: just above the return address
    add rax, qword ptr [rsp + 16] # + h
    ret
```
```c tests
long sum8(long a, long b, long c, long d, long e, long f, long g, long h);
int main(void) {
    CHECK_INT(sum8(1, 2, 3, 4, 5, 6, 7, 8), 36);
    CHECK_INT(sum8(0, 0, 0, 0, 0, 0, 0, 1000), 1000);
    CHECK_INT(sum8(0, 0, 0, 0, 0, 0, -50, 0), -50);
    CHECK_INT(sum8(1, 10, 100, 1000, 10000, 100000, 1000000, 10000000), 11111111);
    return CM_DONE();
}
```
- **L5–L10** The six register arguments, in ABI order: `rdi`, `rsi`, `rdx`, `rcx`, `r8`, `r9`.
- **L11–L12** At entry, `[rsp]` holds the return address; the caller placed the 7th argument right above it at `[rsp + 8]` and the 8th at `[rsp + 16]`. The starter read `[rsp]`, adding the return address (a large code address) to the sum.
- If `sum8` pushed anything first, the offsets would grow by 8 per push: offsets from `rsp` are only valid at a known stack depth, which is one reason to use a frame pointer (section 10.4).
:::

:::quiz single
At the entry of a function, `rsp` ≡ 8 (mod 16). The function pushes `rbx` and `r12`. How many more bytes must it subtract from `rsp` (at least) before calling another function?
- [ ] 0
- [x] 8
- [ ] 16
- [ ] 24
> 8 (return address) + 16 (two pushes) = 24 ≡ 8 (mod 16): one more 8-byte adjustment makes 32 ≡ 0. With one or three pushes, no adjustment would be needed.
:::

:::quiz multi
In a function with the classic frame (`push rbp; mov rbp, rsp`), which statements are true?
- [x] `[rbp + 8]` holds the return address
- [x] `[rbp]` holds the caller's `rbp`
- [x] The 7th integer argument is at `[rbp + 16]`
- [ ] Locals are at positive offsets from `rbp`
- [x] `leave` restores `rsp` and `rbp` in one instruction
> Above `rbp`: saved `rbp`, return address, stack arguments. Below it: callee-saved registers and locals. `leave` = `mov rsp, rbp` + `pop rbp`.
:::

## 10.4 Stack frames

A function that needs more than registers sets up a **stack frame**: space for local variables, saved registers, outgoing stack arguments and padding. The classic layout uses `rbp` as a **frame pointer**:

```asm norun
f:
    push rbp                 # save the caller's frame pointer
    mov rbp, rsp             # rbp = base of our frame (fixed while we run)
    push rbx                 # callee-saved registers we use
    push r12
    sub rsp, 32              # locals: [rbp - 48] ... [rbp - 17], keeping rsp 16-byte aligned
    ...                      # locals at negative offsets from rbp, arguments 7+ at [rbp + 16], [rbp + 24]...
    add rsp, 32              # (or: lea rsp, [rbp - 16])
    pop r12
    pop rbx
    pop rbp                  # (with no saved registers: leave = mov rsp, rbp + pop rbp)
    ret
```

With a frame pointer, `[rbp + 8]` is always the return address, `[rbp]` the caller's `rbp`, `[rbp + 16]` the first stack argument, and locals have fixed negative offsets even while the function pushes and pops. The saved `rbp` values form a linked list through all active frames, which is how debuggers and profilers can produce a backtrace quickly (this module's project walks it).

Compilers at `-O2` usually **omit the frame pointer** (`-fomit-frame-pointer`, the default on x86-64), freeing `rbp` as a general register and addressing locals relative to `rsp`; debuggers then use the DWARF call-frame information (`.cfi_*` directives) instead. Some distributions (Fedora, Ubuntu since 24.04) now build with frame pointers again because they make profiling much more reliable.

**Alignment arithmetic.** At entry `rsp ≡ 8 (mod 16)`. Each `push` and each 8-byte `sub` flips that. A function that calls others must reach `rsp ≡ 0 (mod 16)` at each `call`: with `push rbp` + `push rbx` + `push r12` (three pushes → `rsp ≡ 0`), the locals must be a multiple of 16 (32 above). Misaligned calls usually work, until a callee uses an aligned SSE instruction such as `movaps` on its stack and crashes; glibc's `printf` does this for floating-point arguments.

Watch a frame being built and torn down:

:::trace A frame with rbp, a local array and leave
@ rdi=5
@ stack
    .intel_syntax noprefix
    .globl main
main:
    push rbp
    mov rbp, rsp                    # frame base
    sub rsp, 32                     # 4 local longs: [rbp - 32] ... [rbp - 8]
    mov qword ptr [rbp - 8], rdi    # local[3] = 5
    mov qword ptr [rbp - 16], 7     # local[2] = 7
    mov rax, qword ptr [rbp - 8]
    add rax, qword ptr [rbp - 16]   # 12
    leave                           # rsp = rbp; pop rbp
    ret
:::

:::exercise A local buffer and a callback
The tests provide `void fill(long *buf, long n)`, which writes `n` values into `buf` and records whether `buf` was 16-byte aligned and whether the stack was aligned when it was called. Write `long sum_filled(void)` in x86-64: reserve a local array of 8 `long`s on the stack, call `fill(array, 8)`, and return the sum of the 8 values. Keep `rsp` 16-byte aligned at the call and make the array 16-byte aligned.
```asm starter
    .intel_syntax noprefix
    .text
    .globl sum_filled
sum_filled:
    sub rsp, 64
    mov rdi, rsp
    mov esi, 8
    call fill
    xor eax, eax
    xor ecx, ecx
1:  add rax, qword ptr [rsp + rcx*8]
    inc ecx
    cmp ecx, 8
    jb 1b
    add rsp, 64
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl sum_filled
sum_filled:
    sub rsp, 72                       # 64 bytes of array + 8 to realign: rsp is now 16-byte aligned
    mov rdi, rsp                      # the array starts at rsp (aligned)
    mov esi, 8
    call fill                         # fill(array, 8)
    xor eax, eax
    xor ecx, ecx
1:  add rax, qword ptr [rsp + rcx*8]  # sum the 8 locals
    inc ecx
    cmp ecx, 8
    jb 1b
    add rsp, 72                       # release exactly what we reserved
    ret
```
```c tests
#include <stdint.h>
static int buf_aligned, stack_aligned, called;
void fill(long *buf, long n) {
    called++;
    buf_aligned = ((uintptr_t)buf % 16) == 0;
    stack_aligned = ((uintptr_t)__builtin_frame_address(0) % 16) == 0;
    for (long i = 0; i < n; i++) buf[i] = (i + 1) * 10;
}
long sum_filled(void);
int main(void) {
    CHECK_INT(sum_filled(), 360);
    CHECK_INT(called, 1);
    CHECK_INT(buf_aligned, 1);
    CHECK_INT(stack_aligned, 1);
    CHECK_INT(sum_filled(), 360);
    return CM_DONE();
}
```
- **L5** At entry `rsp ≡ 8 (mod 16)`. Reserving 72 bytes (64 for the array + 8 of padding) gives 8 + 72 = 80 ≡ 0: aligned. The starter reserved exactly 64, leaving `rsp ≡ 8` at the `call`: both alignment checks failed (`fill`'s frame address, saved `rbp` included, was 8 bytes off). It still "worked" here, which is exactly why misalignment bugs survive until a callee uses `movaps`.
- **L6–L8** Pass the array's address and its length, and call `fill`. The array is at `[rsp]` … `[rsp + 56]`; the padding is at `[rsp + 64]`, just below the return address.
- **L9–L14** Sum the locals after the call. `rax` and `rcx` were free to use because nothing needs to survive here.
- **L15** Release the frame so that `ret` finds the return address.
:::

## 10.5 Recursion

Recursion needs nothing special: each call gets its own frame, and the values that must survive the recursive call go into callee-saved registers (saved in the prologue) or into the frame. Stack depth grows with the recursion depth: at about 32 bytes per frame, a recursion 100 000 deep needs 3 MB.

:::exercise Recursive Fibonacci
Write `long fib(long n)` recursively in x86-64: `fib(0) = 0`, `fib(1) = 1`, `fib(n) = fib(n−1) + fib(n−2)`. Each activation needs `n` after the first recursive call and the first result after the second: keep them in callee-saved registers (and save those registers).
```asm starter
    .intel_syntax noprefix
    .text
    .globl fib
fib:
    mov rax, rdi
    cmp rdi, 2
    jl 1f
    lea rdi, [rdi - 1]
    call fib
    mov rcx, rax
    lea rdi, [rdi - 1]
    call fib
    add rax, rcx
1:  ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl fib
fib:
    mov rax, rdi
    cmp rdi, 2
    jl 1f                  # fib(0) = 0, fib(1) = 1: return n
    push rbx               # callee-saved: will hold n
    push r12               # callee-saved: will hold fib(n-1)
    sub rsp, 8             # 3 x 8 bytes + return address = 32: aligned for the calls
    mov rbx, rdi
    lea rdi, [rbx - 1]
    call fib               # rax = fib(n - 1)
    mov r12, rax
    lea rdi, [rbx - 2]
    call fib               # rax = fib(n - 2)
    add rax, r12
    add rsp, 8
    pop r12
    pop rbx
1:  ret
```
```c tests
long fib(long n);
int main(void) {
    CHECK_INT(fib(0), 0);
    CHECK_INT(fib(1), 1);
    CHECK_INT(fib(2), 1);
    CHECK_INT(fib(10), 55);
    CHECK_INT(fib(25), 75025);
    return CM_DONE();
}
```
- **L5–L7** The base cases return `n` itself, without building a frame: the cheapest path comes first.
- **L8–L10** Save `rbx` and `r12` (the caller may be another `fib` that keeps its own `n` there) and realign the stack.
- **L11–L13** Keep `n` in `rbx`: `rdi` is caller-saved, and the recursive call will overwrite it. The starter kept nothing safe: after the first call it computed `rdi − 1` from whatever the callee left in `rdi`, and kept the first result in `rcx`, which the second call destroyed.
- **L14–L16** `fib(n − 1)` is kept in `r12` across the second call.
- **L17** The sum is the return value.
- **L18–L20** Undo the frame in reverse order. This naive version makes about 2·fib(n) calls (242 785 for n = 25), which is why real code uses a loop; the point here is the frame discipline.
:::

:::quiz single
Why must a recursive function keep `n` in a callee-saved register (or on the stack) across its recursive call, rather than in `rdi` where it arrived?
- [ ] `rdi` can't hold negative numbers
- [x] `rdi` is caller-saved: the callee (another activation of the same function) is free to overwrite it, and indeed does, to pass its own argument
- [ ] The ABI forbids reading `rdi` after a call
- [ ] Recursion requires a frame pointer
> From the caller's point of view, the recursive call is a call like any other: every caller-saved register may hold garbage afterwards.
:::

## 10.6 Leaf functions and the red zone

A **leaf function** calls nothing. It needs no stack alignment, and in the System V ABI it may use the 128-byte **red zone** below `rsp` for temporaries without adjusting `rsp` at all: `mov qword ptr [rsp - 8], rbx` / … / `mov rbx, qword ptr [rsp - 8]`. Signal handlers and the kernel promise not to clobber it. (Kernel code is compiled with `-mno-red-zone`, because interrupts there do use the current stack.)

Most small leaf functions need neither the red zone nor a frame: using only caller-saved registers, they're just instructions and a `ret`, like all the exercises so far.

## 10.7 Structures: passing and returning

The System V ABI classifies aggregates by size and content:

- A structure of **up to 16 bytes** of integers is passed in one or two integer registers (consuming argument slots like separate values), and returned in `rax` and `rdx`. Floating-point fields use `xmm` registers.
- A larger structure is passed **in memory** (copied onto the stack by the caller), and a larger return value is written to memory provided by the caller, whose address is passed as a **hidden first argument** in `rdi` and returned in `rax`.

So `struct pair { long a, b; } make_pair(long x)` returns `a` in `rax` and `b` in `rdx`, while a 24-byte structure return makes the function's visible arguments start at `rsi`.

:::quiz single
`struct big { long x, y, z; } make(long v);` What does the ABI do with the return value?
- [ ] Returns `x`, `y` and `z` in `rax`, `rdx` and `rcx`
- [x] The caller passes a pointer to space for the result in `rdi`, so `v` arrives in `rsi`; the callee writes the structure there and returns the pointer in `rax`
- [ ] Returns a pointer to a structure allocated with `malloc`
- [ ] Returns the structure on the stack above the return address
> Structures larger than 16 bytes are returned through memory supplied by the caller. The hidden pointer takes the first argument register, shifting the visible arguments by one.
:::

:::exercise Call through a function pointer
Write `long apply_twice(long (*f)(long), long x)` in x86-64 returning `f(f(x))`. The function pointer arrives in `rdi`; call it with `call r12` (an indirect call) after moving it into a callee-saved register, since `rdi` is needed for the argument.
```asm starter
    .intel_syntax noprefix
    .text
    .globl apply_twice
apply_twice:
    mov rax, rdi
    mov rdi, rsi
    call rax
    mov rdi, rax
    call rax
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl apply_twice
apply_twice:
    push r12               # callee-saved: will hold f (also aligns the stack)
    mov r12, rdi           # f
    mov rdi, rsi           # argument: x
    call r12               # rax = f(x)
    mov rdi, rax           # argument: f(x)
    call r12               # rax = f(f(x))
    pop r12
    ret
```
```c tests
static long dbl(long x) { return 2 * x; }
static long inc(long x) { return x + 1; }
static long sq(long x) { return x * x; }
long apply_twice(long (*f)(long), long x);
int main(void) {
    CHECK_INT(apply_twice(dbl, 5), 20);
    CHECK_INT(apply_twice(inc, -1), 1);
    CHECK_INT(apply_twice(sq, 3), 81);
    return CM_DONE();
}
```
- **L5–L6** Save `r12` and keep `f` there. One push at entry (`rsp ≡ 8`) makes `rsp ≡ 0`: aligned for both calls.
- **L7–L8** `call r12` jumps to the address in the register. The starter kept `f` in `rax`, but the first call returns its result in `rax`, so the second `call rax` jumped to the address *10* (the value `f(5)` for `dbl`): a segmentation fault.
- **L9–L10** The first result becomes the argument of the second call.
- **L11** Restore the caller's `r12`. Indirect calls are how C function pointers, C++ virtual functions and dynamically linked calls through the PLT work.
:::

## 10.8 The ARM64 calling convention (AAPCS64)

| Item | Convention |
|---|---|
| Integer arguments 1–8 | `x0`–`x7` |
| Floating-point arguments 1–8 | `v0`–`v7` (`d0`–`d7` for doubles) |
| Return value | `x0` (and `x1` for 128-bit); `v0`/`d0` |
| Indirect result pointer | `x8` (for large structure returns: not a shifted `x0` as on x86) |
| Callee-saved | `x19`–`x28`, `x29` (FP), the low 64 bits of `v8`–`v15` |
| Caller-saved | `x0`–`x18` (x16/x17 may be clobbered by linker veneers; x18 is reserved on some platforms) |
| Return address | `x30` (LR), written by `bl`/`blr` |
| Stack pointer | `sp`, 16-byte aligned **at all times** (enforced by hardware when used for memory access) |

The standard prologue and epilogue:

```arm64 norun
f:
    stp x29, x30, [sp, -32]!    // push the frame pointer and the link register; reserve 32 bytes
    mov x29, sp                 // set up the frame pointer
    str x19, [sp, 16]           // save a callee-saved register in the frame
    ...
    ldr x19, [sp, 16]
    ldp x29, x30, [sp], 32      // restore and pop
    ret                         // jump to x30
```

A leaf function that doesn't touch `x30` and only uses `x0`–`x18` needs no prologue at all. A non-leaf function **must** save `x30`, because its own `bl` overwrites it.

:::exercise ARM64: recursive factorial
Write `long fact(long n)` recursively in ARM64: `fact(n) = 1` for `n ≤ 1`, else `n * fact(n − 1)`. Save `x29`/`x30` and the callee-saved register that keeps `n` across the recursive call.
```arm64 starter
    .text
    .globl fact
fact:
    cmp x0, 1
    b.gt 1f
    mov x0, 1
    ret
1:  mov x19, x0
    sub x0, x0, 1
    bl fact
    mul x0, x0, x19
    ret
```
```arm64 solution
    .text
    .globl fact
fact:
    cmp x0, 1
    b.gt 1f
    mov x0, 1                   // fact(n) = 1 for n <= 1 (a leaf path: no frame needed)
    ret
1:  stp x29, x30, [sp, -32]!    // save FP and LR, reserve a 32-byte frame
    mov x29, sp
    str x19, [sp, 16]           // save the caller's x19
    mov x19, x0                 // keep n across the call
    sub x0, x0, 1
    bl fact                     // x0 = fact(n - 1); overwrites x30
    mul x0, x0, x19             // n * fact(n - 1)
    ldr x19, [sp, 16]
    ldp x29, x30, [sp], 32      // restore FP and LR, free the frame
    ret
```
```c tests
long fact(long n);
int main(void) {
    CHECK_INT(fact(0), 1);
    CHECK_INT(fact(1), 1);
    CHECK_INT(fact(5), 120);
    CHECK_INT(fact(20), 2432902008176640000L);
    return CM_DONE();
}
```
- **L4–L7** The base case returns without a frame.
- **L8–L10** Push `x29` and `x30` and reserve 32 bytes in one instruction (pre-indexed `stp`), set the frame pointer, and save `x19` in the frame. The starter saved nothing: its `bl fact` overwrote `x30`, so its own `ret` jumped back into itself forever (or crashed), and it destroyed the caller's `x19`.
- **L11–L14** `n` lives in `x19` across the recursive call; the result comes back in `x0`.
- **L15–L17** Restore `x19`, then `x29` and `x30` (post-indexed `ldp` frees the frame), and return through the restored `x30`. The frame is 32 bytes rather than 24 because `sp` must stay 16-byte aligned.
:::

:::quiz single
Why must every non-leaf ARM64 function save `x30`?
- [ ] `x30` is callee-saved
- [x] Its own `bl` instructions overwrite `x30` with their return addresses, destroying the address it needs for its own `ret`
- [ ] The stack pointer is stored in `x30`
- [ ] The ABI requires it even for leaf functions
> `x30` (the link register) is caller-saved in the sense that every call destroys it. A function that calls another must save its own return address first, usually with `stp x29, x30, [sp, -N]!`.
:::

## 10.9 The RISC-V calling convention

| Item | Convention |
|---|---|
| Integer arguments 1–8 | `a0`–`a7` |
| Floating-point arguments | `fa0`–`fa7` (with the F/D extensions) |
| Return value | `a0` (and `a1`); `fa0` |
| Callee-saved | `s0`–`s11` (`s0` is also the frame pointer `fp`), `sp`, `fs0`–`fs11` |
| Caller-saved | `ra`, `t0`–`t6`, `a0`–`a7`, `ft0`–`ft11`, `fa0`–`fa7` |
| Return address | `ra`, written by `call` (`jal ra, …`) |
| Stack | `sp` 16-byte aligned |

A non-leaf function saves `ra` in its frame: `addi sp, sp, -16` / `sd ra, 8(sp)` / … / `ld ra, 8(sp)` / `addi sp, sp, 16` / `ret`.

:::exercise RISC-V: fast exponentiation, recursively
Write `power(b, e)` in RISC-V returning bᵉ (wrapping modulo 2⁶⁴) for `e ≥ 0`, recursively: `power(b, 0) = 1`; `h = power(b, e/2)`; the result is `h*h` if `e` is even, `h*h*b` if odd. Save `ra` and the registers that must survive the recursive call.
```riscv starter
    .globl power
    .text
power:
    li t0, 1
    beqz a1, 2f
    mv s0, a0
    mv s1, a1
    srli a1, a1, 1
    call power
    mul a0, a0, a0
    andi t1, s1, 1
    beqz t1, 1f
    mul a0, a0, s0
1:  ret
2:  li a0, 1
    ret
```
```riscv solution
    .globl power
    .text
power:
    beqz a1, 2f            # e == 0: return 1
    addi sp, sp, -32
    sd ra, 24(sp)          # save the return address (call overwrites ra)
    sd s0, 16(sp)          # save the caller's s0 and s1
    sd s1, 8(sp)
    mv s0, a0              # b
    mv s1, a1              # e
    srli a1, a1, 1         # e / 2
    call power             # a0 = h = power(b, e / 2)
    mul a0, a0, a0         # h * h
    andi t1, s1, 1
    beqz t1, 1f            # e even: done
    mul a0, a0, s0         # e odd: * b
1:  ld ra, 24(sp)
    ld s0, 16(sp)
    ld s1, 8(sp)
    addi sp, sp, 32
    ret
2:  li a0, 1
    ret
```
```riscv tests
    .globl tests
    .text
tests:
    addi sp, sp, -16
    sd ra, 8(sp)
    li s0, 777                     # the caller's s0 must survive
    li a0, 3
    li a1, 4
    call power
    CHECK_EQ a0, 81, "power(3, 4) == 81"
    li a0, 2
    li a1, 10
    call power
    CHECK_EQ a0, 1024, "power(2, 10) == 1024"
    li a0, 7
    li a1, 0
    call power
    CHECK_EQ a0, 1, "power(7, 0) == 1"
    li a0, 3
    li a1, 39
    call power
    CHECK_EQ a0, 4052555153018976267, "power(3, 39)"
    CHECK_EQ s0, 777, "s0 is preserved"
    ld ra, 8(sp)
    addi sp, sp, 16
    ret
```
- **L4** The base case needs no frame.
- **L5–L8** A 32-byte frame (16-byte aligned) holds `ra`, `s0` and `s1`. The starter saved nothing: `call power` overwrote `ra`, so `ret` returned into `power` itself and looped, and the caller's `s0`/`s1` were destroyed (the last test checks `s0`).
- **L9–L10** `b` and `e` survive the call in callee-saved registers.
- **L11–L12** Recurse on `e / 2` (logical shift, since `e ≥ 0`).
- **L13–L16** Square, and multiply by `b` once more if `e` is odd. `t1` is a temporary used only after the call, so it needs no saving.
- **L17–L21** Restore the saved registers and the stack, and return. The recursion depth is only log₂(e) + 1: 7 frames for e = 39.
:::

## 10.10 Windows x64, briefly

Windows uses a different convention on the same hardware: the first four arguments in `rcx`, `rdx`, `r8`, `r9` (floating point in `xmm0`–`xmm3`, by position), **32 bytes of "shadow space"** reserved by the caller above the return address, `rdi` and `rsi` callee-saved (along with `rbx`, `rbp`, `r12`–`r15` and `xmm6`–`xmm15`), and no red zone. Code that crosses the boundary (a Linux assembly routine called from Windows code) needs a small adapter. This course uses System V throughout.

:::quiz multi
Which registers must a System V function preserve for its caller, and which must a RISC-V function preserve?
- [x] x86-64: `rbx`, `rbp`, `r12`–`r15`
- [ ] x86-64: `rdi` and `rsi`
- [x] RISC-V: `s0`–`s11` and `sp`
- [ ] RISC-V: `ra`
- [x] ARM64: `x19`–`x28` and `x29`
> `rdi`/`rsi` are callee-saved only in the Windows convention. On RISC-V, `ra` is caller-saved: each function saves its own if it makes calls.
:::

## 10.11 Plan a stack frame in five questions

Beginners lose hours to stack bugs, and nearly all of them disappear if you plan before you type. Answer five questions for each function:

1. **Do I call anything?** If not (a leaf function), use the caller-saved registers and stop here. You may not need a frame at all.
2. **Which values must survive a call?** Give each one a callee-saved register (`rbx`, `rbp`, `r12`–`r15`), and push that register first.
3. **Do I need memory?** Arrays, or variables whose address you pass on, need space: count the bytes.
4. **Is `rsp` a multiple of 16 at each `call`?** On entry it is 8 off, because `call` pushed a return address. Pushes plus reserved bytes must therefore add up to 8, 24, 40 …
5. **Does the exit mirror the entrance?** Undo everything, in reverse order.

A worked example: `long f(long *a, long n)` calls `g(&tmp)` in a loop. `a`, `n` and the counter must survive, and `tmp` needs an address.

| Question | Answer |
|---|---|
| Survivors | `rbx` = a, `r12` = n, `r13` = i: three pushes, 24 bytes |
| Memory | `tmp`: 8 bytes |
| Alignment | 24 + 8 = 32, but we need 8, 24, 40 …: reserve 16 instead of 8, which makes 40 |

```asm norun
f:  push rbx                # 8
    push r12                # 16
    push r13                # 24
    sub rsp, 16             # 40: rsp is a multiple of 16 again
    ...                     # tmp is at [rsp]
    add rsp, 16
    pop r13                 # the reverse order
    pop r12
    pop rbx
    ret
```

:::quiz single
A function pushes `rbx` and `rbp`, needs 20 bytes of local memory, and calls `printf`. How much should it subtract from `rsp`?
- [ ] 20
- [ ] 16
- [x] 24
- [ ] 32
> Two pushes are 16 bytes. The total has to be 8 more than a multiple of 16: 16 + 24 = 40. Twenty would break the alignment, 16 is too small, and 16 + 32 = 48 is misaligned at the call.
:::

## 10.12 The other side of printf: writing a variadic function

You have *called* `printf`. How does it find its arguments? It has no list of names. It knows only the rule: the first six integer arguments are in `rdi`, `rsi`, `rdx`, `rcx`, `r8` and `r9`, and the rest are on the stack.

So a variadic function begins by saving the argument registers to memory. Then it walks through them. C's `va_start` does the same: it fills a **register save area** and keeps a counter that says how much has been used. When the registers are used up, `va_arg` switches to the caller's stack, where the seventh argument waits at `[rsp + 8]` on entry, just above the return address.

This also explains two rules you met earlier. `al` must hold the number of vector registers used, so that `printf` knows whether to save those too. And a `float` is promoted to `double`, because the callee can't see the type of what was passed.

:::exercise Add any number of arguments
Write `long sum_n(long n, ...)` in x86-64: the sum of the `n` `long` arguments that follow. The first five are in `rsi`, `rdx`, `rcx`, `r8` and `r9`. The others are on the stack, starting at `[rsp + 8]`.
:::hint
Push the registers in reverse order (`r9` first, `rsi` last). Then the five lie in memory in the right order. The return address sits between them and the arguments on the stack, so step over it once.
:::
```asm starter
    .intel_syntax noprefix
    .text
    .globl sum_n
sum_n:
    push r9
    push r8
    push rcx
    push rdx
    push rsi
    xor eax, eax
    xor ecx, ecx
1:  cmp rcx, rdi
    jge 2f
    add rax, qword ptr [rsp + rcx*8]
    inc rcx
    jmp 1b
2:  add rsp, 40
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl sum_n
sum_n:
    push r9                          # a register save area:
    push r8                          # [rsp] = 1st ... [rsp+32] = 5th value
    push rcx
    push rdx
    push rsi
    xor eax, eax                     # the sum
    xor ecx, ecx                     # i = 0
    mov rdx, rsp                     # where value i lives, minus 8*i
1:  cmp rcx, rdi
    jge 2f
    cmp rcx, 5
    jne 3f
    add rdx, 8                       # step over the return address, once
3:  add rax, qword ptr [rdx + rcx*8]
    inc rcx
    jmp 1b
2:  add rsp, 40                      # drop the save area
    ret
```
```c tests
long sum_n(long n, ...);
int main(void) {
    CHECK_INT(sum_n(0), 0);
    CHECK_INT(sum_n(1, 5L), 5);
    CHECK_INT(sum_n(5, 1L, 2L, 3L, 4L, 5L), 15);
    CHECK_INT(sum_n(6, 1L, 2L, 3L, 4L, 5L, 600L), 615);
    CHECK_INT(sum_n(9, 1L, 2L, 3L, 4L, 5L, 6L, 7L, 8L, 9L), 45);
    return CM_DONE();
}
```
- **L5–L9** Five pushes in reverse order put the first value at the lowest address, like an array.
- **L12** `rdx` is free now: its argument is saved.
- **L15–L17** Values 0 to 4 are at `[rsp]` … `[rsp + 32]`, the return address is at `[rsp + 40]`, and value 5 is at `[rsp + 48]`. The pointer skips 8 bytes exactly once. The starter read the return address as a number.
- **L21** `add` removes the save area without restoring the registers. They are caller-saved, so nobody expects them back.
:::

## This module on one page

- `call` pushes the return address and jumps. `ret` pops it and jumps back.
- Arguments: `rdi rsi rdx rcx r8 r9`, then the stack. Result: `rax`.
- **You must preserve** `rbx rbp r12 r13 r14 r15` and `rsp`. Everything else may be destroyed by a call.
- `rsp` must be a multiple of 16 just before each `call`.
- Every `push` needs a `pop`, on *every* path out of the function.
- On ARM64 and RISC-V the return address starts in a register (`x30`, `ra`). Save it yourself before you call.

**Common mistakes**

| What you see | Cause |
|---|---|
| Crash inside `printf` on a `movaps` | the stack is off by 8 |
| Crash at `ret`, with `rip` holding nonsense | pushes and pops don't match |
| A loop counter changes "by itself" | it was in a caller-saved register across a call |
| The caller breaks after your function returns | you changed `rbx` or `r12` and didn't restore it |

## Challenge questions

1. **Tail calls.** A function ends with `call g` / `ret`. Under what conditions can it be replaced by `jmp g`, and what does that save?

:::answer Answer
If the call to `g` is the very last thing the function does and `g`'s return value is returned unchanged, then after `g` returns, the function only returns to its own caller. With `jmp g`, `g` reuses the current stack position: its `ret` goes straight to the original caller. Conditions: the function must first undo its own frame (restore callee-saved registers, release locals, so `rsp` points at its return address), `g`'s stack arguments must fit in the space the caller provided, and nothing may still point into the current frame (no addresses of locals passed to `g`).

It saves a call/return pair and one stack frame per call; for recursion in tail position it turns O(n) stack depth into O(1), which is how functional languages make loops out of recursion. gcc does this automatically at `-O2` ("sibling call optimisation"). The cost: the function disappears from backtraces.
:::

2. **The alignment bug that hides.** A program calls `printf("%f\n", x)` from assembly with `rsp` misaligned by 8 and crashes inside `printf` with SIGSEGV, but `printf("%d\n", n)` from the same place works. Explain.

:::answer Answer
When `al` ≠ 0 (vector registers carry arguments, as for a `double`), glibc's variadic `printf` prologue saves `xmm0`–`xmm7` into its register save area with `movaps` (aligned 16-byte stores), whose addresses are computed relative to `rsp` assuming the ABI's alignment. With `rsp` off by 8, the `movaps` target is misaligned and the instruction raises a general-protection fault, reported as SIGSEGV. With `al` = 0 (only integer arguments), that code path is skipped, and nothing else in the call happens to need alignment, so the bug stays hidden. The lesson: alignment errors are latent, and "it works" proves nothing. Check the arithmetic at every `call`: `rsp` at entry ≡ 8 (mod 16), plus 8 for each push and the size of each `sub rsp`.
:::

3. **Who owns the red zone?** A leaf function stores temporaries in the red zone (`[rsp - 8]`, `[rsp - 16]`). Later, someone adds a `call log_debug` in the middle of it. What breaks, and why doesn't the assembler warn?

:::answer Answer
The `call` pushes its return address at `[rsp - 8]`, overwriting the first temporary, and `log_debug`'s own frame then occupies the space below, overwriting the others. The red zone is only safe while no `call` (or `push`) happens, because the red zone is exactly where those writes go. Once the function is no longer a leaf, its temporaries must live above `rsp`: reserve them with `sub rsp, n` (keeping the alignment) before the call. The assembler can't warn because the red zone isn't an assembler concept: it's a convention between the function, the ABI and the kernel's signal delivery, invisible in the instructions. This is the kind of bug that tools like Valgrind (which knows the ABI) or careful code review catch.
:::

## Plan your project: a backtrace

Write a program in which `main` calls `alpha`, `alpha` calls `beta`, `beta` calls `gamma`, and `gamma` prints a **backtrace**: the chain of functions that are currently active, innermost first:

```text
backtrace:
  #0 gamma
  #1 beta
  #2 alpha
  #3 main
```

Every function uses a frame pointer, so the saved `rbp` values form a linked list: `[rbp]` is the caller's `rbp`, `[rbp + 8]` the return address into the caller.

**Design decisions**

- *Walking the chain.* Start from the current `rbp`. For each frame: read the return address at `[rbp + 8]`, find which function contains it, then follow `rbp = [rbp]`. Stop after `main`.
- *Symbolizing addresses.* Store a table of (start address, name) pairs for your own functions, sorted by address, and find the last start ≤ the return address. In a position-independent executable the addresses are only known at run time, so compute them with `lea reg, [rip + function]` rather than storing absolute addresses.
- *The innermost frame* is `gamma` itself: print it first, then the functions the return addresses point into.
- *Stopping*: when the return address falls inside `main`, stop (above `main` is the C runtime, which may not use frame pointers).

**Milestones**: (1) four functions with frames that just call each other; (2) `gamma` prints the raw return addresses; (3) the lookup table and names; (4) the stopping rule; (5) test with a deeper chain (make `beta` call itself twice).

**Extensions**: print the offset into each function (`beta+0x1c`), like gdb; compare the result with `__builtin_return_address` in C; read the symbol table of the executable instead of a hand-made table (with `dladdr`, Module 22).

:::answer Full solution with line-by-line explanation
```asm
    .intel_syntax noprefix
    .section .rodata
s_hdr:   .asciz "backtrace:\n"
s_line:  .asciz "  #%ld %s\n"
n_main:  .asciz "main"
n_alpha: .asciz "alpha"
n_beta:  .asciz "beta"
n_gamma: .asciz "gamma"
n_unk:   .asciz "??"

    .text
# name_of(rdi = code address) -> rax = name of the function that contains it
name_of:
    lea rax, [rip + n_unk]
    lea rcx, [rip + main]
    cmp rdi, rcx
    jb 1f
    lea rax, [rip + n_main]
    lea rcx, [rip + alpha]
    cmp rdi, rcx
    jb 1f
    lea rax, [rip + n_alpha]
    lea rcx, [rip + beta]
    cmp rdi, rcx
    jb 1f
    lea rax, [rip + n_beta]
    lea rcx, [rip + gamma]
    cmp rdi, rcx
    jb 1f
    lea rax, [rip + n_gamma]
    lea rcx, [rip + code_end]
    cmp rdi, rcx
    jb 1f
    lea rax, [rip + n_unk]
1:  ret

    .globl main
main:
    push rbp
    mov rbp, rsp
    call alpha
    xor eax, eax
    pop rbp
    ret
alpha:
    push rbp
    mov rbp, rsp
    call beta
    pop rbp
    ret
beta:
    push rbp
    mov rbp, rsp
    call gamma
    pop rbp
    ret
gamma:
    push rbp
    mov rbp, rsp
    push rbx                       # frame index
    push r12                       # current frame pointer while walking
    lea rdi, [rip + s_hdr]
    xor eax, eax
    call printf@PLT
    lea rdi, [rip + s_line]        # #0 is gamma itself
    xor esi, esi
    lea rdx, [rip + n_gamma]
    xor eax, eax
    call printf@PLT
    mov ebx, 1
    mov r12, rbp                   # start from our own frame
2:  mov rdi, qword ptr [r12 + 8]   # return address into the caller
    call name_of
    mov rdx, rax
    lea rdi, [rip + s_line]
    mov rsi, rbx
    xor eax, eax
    push rdx                       # remember the name across printf (keeps alignment: see notes)
    sub rsp, 8
    call printf@PLT
    add rsp, 8
    pop rdx
    lea rcx, [rip + n_main]
    cmp rdx, rcx
    je 3f                          # reached main: stop
    mov r12, qword ptr [r12]       # follow the chain: the caller's rbp
    inc rbx
    jmp 2b
3:  pop r12
    pop rbx
    pop rbp
    ret
code_end:
```

- **L3–L9** The format strings and the function names.
- **L13–L35** `name_of` maps an address to a name by comparing it with the start addresses of the functions, which are laid out in the order `main`, `alpha`, `beta`, `gamma` (the assembler keeps the source order within `.text`), followed by the label `code_end`. `lea rcx, [rip + main]` computes each address at run time, so it works in a position-independent executable wherever it's loaded. Unsigned comparisons (`jb`) because addresses are unsigned.
- **L37–L44** `main` with a standard frame: `push rbp` / `mov rbp, rsp`. Its stack is aligned at `call alpha` (one push after entry).
- **L45–L50** and **L51–L56** `alpha` and `beta` do the same: each frame's `[rbp]` holds the caller's `rbp`, and `[rbp + 8]` the return address into the caller.
- **L57–L61** `gamma` builds its frame and saves two callee-saved registers. That's three pushes after entry: `rsp` is aligned for `printf`.
- **L62–L69** Print the header and frame #0, `gamma` itself.
- **L70–L71** Start walking at `gamma`'s own frame.
- **L72–L74** The return address at `[r12 + 8]` points into the function that called the frame's owner; `name_of` turns it into a name.
- **L75–L82** Print `#index name`. The name pointer must survive `printf` (it's compared afterwards), and `rdx` is caller-saved, so it's pushed. One push would misalign the stack for `printf`, so 8 more bytes are reserved: two 8-byte adjustments keep the alignment.
- **L83–L85** Stop after printing `main`: above it is the C library's start-up code, which isn't compiled with frame pointers, so its `[rbp]` can't be trusted.
- **L86–L88** Otherwise follow the link to the caller's frame and continue.
- **L89–L92** Restore and return.
- **L93** `code_end` marks the end of our code for `name_of`'s last range check.

Output:

```text
backtrace:
  #0 gamma
  #1 beta
  #2 alpha
  #3 main
```

This is exactly what `gdb`'s `bt` and profilers like `perf` (with `--call-graph fp`) do, using the symbol table instead of a hand-written one. Without frame pointers the chain doesn't exist, and they must instead interpret the DWARF unwind tables that compilers emit as `.cfi_*` directives: slower and more fragile, which is why frame pointers are back in fashion.
:::

## Five books, one chapter

:::merge
all: A call is a contract about arguments, results, saved registers and the stack. Follow it even when nobody seems to be looking.
csapp | explains frames and recursion on Linux with clear pictures of the stack.
hyde | is the most detailed about parameters, local variables and procedure pointers, in the Windows convention.
kusswurm | is the only one of the five with both conventions side by side, Windows and Linux, `xmm` registers included.
armsmith | shows frames on ARM64, where the return address starts in a register.
cod | does the same on RISC-V, with leaf and nested functions.
differ: This is the topic where the books *contradict* each other, because the systems do. The first integer argument is in `rdi` (Linux), `rcx` (Windows), `x0` (ARM64) or `a0` (RISC-V). Section 40.4 has the comparison table.
:::

**Further reading on this topic**

:::books
duntemann | Chapters 8 and 10 | The stack and procedures from the beginning
agner | Manual 5: Calling conventions | The exact rules for each compiler and operating system
:::
