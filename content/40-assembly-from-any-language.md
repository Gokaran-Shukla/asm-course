---
title: "Assembly from Any Language"
part: Part VII · The Complete Picture
focus: ★★ Deeper
time: 7 h
tag: Call your assembly functions from Python, C++, Rust, Swift, Kotlin and Windows programs.
first: 1,2,3
summary: One function, many callers. Why the C ABI is the common language of all languages; shared libraries; Python with ctypes; C++ and name mangling; Rust and unsafe; Java, Kotlin, Swift and Go in outline; callbacks that carry their own data; the Windows x64 convention with its shadow space, and writing functions that work in both worlds; trampolines and jumps that are too far. Project - one dot product in assembly, used from Python, C++ and Rust.
---

You have a fast assembly function. The program that needs it is written in Python, or Swift, or runs on Windows. This module shows that the step is small, because nearly all languages can speak one common dialect: the C calling convention.

:::start
plain: At an international meeting everyone speaks their own language at home and English in the room. For programs, the C calling convention is that English. You write your function to follow it once, and every language brings its own interpreter.
can: put an assembly function into a shared library and call it from Python
can: explain what `extern "C"` does, and why it's needed
can: write a function for the Windows calling convention
words: ABI, calling convention, symbol, dynamic linker, callee-saved, caller-saved, position-independent code, PLT
:::

## 40.1 The common language

What has to agree when two languages call each other?

| Question | The answer of the C ABI (Linux, x86-64) |
|---|---|
| What is the function called? | exactly the name of the label |
| Where are the arguments? | `rdi rsi rdx rcx r8 r9`, `xmm0`–`xmm7` |
| Where is the result? | `rax` or `xmm0` |
| What must survive? | `rbx rbp r12`–`r15` |
| How do structures look? | fields in order, with padding |

A Python list, a C++ `std::string` or a Rust `Vec` isn't on this table. So the rule at the border is: **numbers, pointers and lengths only.** An array is a pointer and a count, and text is a pointer and a length.

The packaging is a **shared library**: `gcc -shared -o libdot.so dot.s`. The code has to be position-independent (`[rip + …]`, and `@PLT` for calls), as in Module 22.

## 40.2 Python, C++ and Rust

**Python** loads a library with `ctypes`. You have to describe the types yourself, because the library doesn't contain them:

```python
import ctypes
lib = ctypes.CDLL("./libdot.so")
P = ctypes.POINTER(ctypes.c_double)
lib.dot.argtypes = [P, P, ctypes.c_long]
lib.dot.restype = ctypes.c_double        # otherwise Python assumes int
```

If you forget `restype`, Python reads `eax`, while your result is in `xmm0`. You get a strange number and no error message. NumPy arrays provide their pointer with `a.ctypes.data_as(P)`, without copying anything.

**C++** allows several functions with the same name, so the compiler puts the parameter types into the symbol: `double scale(double*, long, double)` becomes `_Z5scalePdld`. That is **name mangling**. `extern "C"` switches it off for a declaration. Exceptions must not travel through your assembly function, unless you describe your stack frame with CFI directives (Module 17).

**Rust** declares the function in an `extern "C"` block and calls it with `unsafe`. Good style wraps it in a safe function that checks the lengths first.

:::exercise Speak C++
A C++ program declares `void scale(double *p, long n, double f);` without `extern "C"`. Provide this function in x86-64 assembly under the name that the C++ compiler looks for: multiply each of the `n` doubles by `f`.
:::hint
The mangled name is in the text above. `f` is the only floating-point argument, so it is in `xmm0`.
:::
```asm starter
    .intel_syntax noprefix
    .text
    .globl _Z5scalePdld
_Z5scalePdld:
1:  movsd xmm1, qword ptr [rdi]
    mulsd xmm1, xmm0
    movsd qword ptr [rdi], xmm1
    add rdi, 8
    dec rsi
    jnz 1b
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl _Z5scalePdld                 # scale(double*, long, double)
_Z5scalePdld:
    test rsi, rsi
    jle 2f                              # nothing to do for n = 0
1:  movsd xmm1, qword ptr [rdi]
    mulsd xmm1, xmm0
    movsd qword ptr [rdi], xmm1
    add rdi, 8
    dec rsi
    jnz 1b
2:  ret
```
```c tests
void scale(double *p, long n, double f) __asm__("_Z5scalePdld");
int main(void) {
    double a[4] = {1, 2, 3, 4};
    scale(a, 3, 2.5);
    CHECK_DBL(a[0], 2.5, 0); CHECK_DBL(a[2], 7.5, 0); CHECK_DBL(a[3], 4, 0);
    scale(a, 0, 100);
    CHECK_DBL(a[0], 2.5, 0);
    return CM_DONE();
}
```
- **L3–L4** `_Z` starts a mangled name, `5scale` is the length and the name, then `Pd` = pointer to double, `l` = long, `d` = double. The tool `c++filt` translates in the other direction.
- **L5–L6** With n = 0 the starter's loop ran 2⁶⁴ times, until it hit forbidden memory.
- **L8** Integer and floating-point arguments are counted separately: `f` is the third parameter, but the first in an `xmm` register.
:::

## 40.3 Java, Kotlin, Swift, Go and JavaScript

| Language | The door | What to know |
|---|---|---|
| Swift, Objective-C | a C header, imported directly | the easiest of all; on Apple systems, symbols start with `_` |
| Java, Kotlin | JNI, or the newer foreign-function interface | the garbage collector may move arrays: borrow them and give them back |
| Go | cgo, or Go's own assembler | Go's assembler has its own syntax and calling convention |
| C# | `[DllImport]` | very similar to `ctypes` |
| JavaScript | WebAssembly, or a native module for Node | WebAssembly is a virtual instruction set (Module 32) |
| Fortran, Julia | `bind(C)`, `ccall` | arrays are stored by *columns* |

Two costs appear in all of them. The **crossing** itself takes between 1 ns (Swift, Rust) and 1 µs (Python), so pass whole arrays, and not single numbers. And **someone must own the memory**: never keep a pointer after the function has returned, because the other language may have moved or freed it.

:::quiz multi
Python calls an assembly function that adds two numbers, a million times. It is slower than pure Python. What helps?
- [x] A function that takes two arrays and handles the whole loop
- [ ] Writing the addition with AVX2
- [x] Fewer crossings between the languages
- [ ] A static library
> Each crossing costs perhaps 200 ns or more, and the addition a quarter of a nanosecond. Move the loop to the other side of the border.
:::

## 40.4 Windows: the same processor, other rules

Windows x64 uses the same instructions with another agreement:

| | Linux, macOS (System V) | Windows x64 |
|---|---|---|
| integer arguments | `rdi rsi rdx rcx r8 r9` | `rcx rdx r8 r9` |
| floating-point arguments | `xmm0`–`xmm7`, counted separately | `xmm0`–`xmm3`, counted *together* with the integers |
| further arguments | from `[rsp + 8]` on entry | from `[rsp + 40]` on entry |
| **shadow space** | none | the caller reserves 32 bytes for the callee |
| red zone | 128 bytes | none |
| preserved | `rbx rbp r12`–`r15` | also `rdi`, `rsi` and `xmm6`–`xmm15` |
| `long` | 64 bits | **32 bits** (use `long long`) |

Two of these cause most of the bugs: `rdi` and `rsi` have to be *preserved* on Windows, and forgetting the 32 bytes of shadow space means that the called function writes over your data.

System calls on Windows are different too. Their numbers change from version to version, so programs always call the functions in `kernel32.dll` or `ntdll.dll` instead.

:::exercise Five arguments, the Windows way
Write `long long weigh(long long a, long long b, long long c, long long d, long long e)` for the **Windows** x64 convention: return a + 2b + 3c + 4d + 5e. (The test calls it with gcc's `ms_abi` attribute, so it runs on Linux.)
:::hint
Registers: `rcx`, `rdx`, `r8`, `r9`. The fifth argument is at `[rsp + 40]`: 8 bytes for the return address and 32 of shadow space.
:::
```asm starter
    .intel_syntax noprefix
    .text
    .globl weigh
weigh:
    lea rax, [rcx + rdx*2]
    lea rdi, [r8 + r8*2]
    add rax, rdi
    lea rax, [rax + r9*4]
    mov rdi, qword ptr [rsp + 40]
    lea rdi, [rdi + rdi*4]
    add rax, rdi
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl weigh
weigh:
    lea rax, [rcx + rdx*2]          # a + 2b
    lea r8, [r8 + r8*2]
    add rax, r8                     # + 3c
    lea rax, [rax + r9*4]           # + 4d
    mov r10, qword ptr [rsp + 40]   # e: behind the return address and the shadow space
    lea r10, [r10 + r10*4]
    add rax, r10                    # + 5e
    ret
```
```c tests
long long weigh(long long a, long long b, long long c, long long d, long long e) __attribute__((ms_abi));
int main(void) {
    CHECK_INT(weigh(1, 1, 1, 1, 1), 15);
    CHECK_INT(weigh(1, 10, 100, 1000, 10000), 54321);
    long r;
    __asm__ volatile("sub $48, %%rsp\n mov $1, %%rcx\n mov $2, %%rdx\n mov $3, %%r8\n mov $4, %%r9\n movq $5, 32(%%rsp)\n"
                     "mov $77, %%rdi\n mov $88, %%rsi\n call weigh\n lea (%%rdi,%%rsi), %0\n add $48, %%rsp"
                     : "=r"(r) : : "rax", "rcx", "rdx", "rdi", "rsi", "r8", "r9", "r10", "r11", "memory", "cc");
    CHECK_INT(r, 77 + 88);
    return CM_DONE();
}
```
- **L5–L8** Everything with `lea`: small factors come for free.
- **L9** 8 + 32 = 40. The caller reserves the shadow space even if there are fewer than four arguments.
- **L6, L9** `r8` to `r11` are free to use. The starter used `rdi`, which *belongs to the caller* on Windows. All its results were right, and the program would have crashed somewhere else. The last test looks at the registers instead.
:::

## 40.5 Callbacks that bring their own luggage

C callbacks are plain addresses. But how does the callback get at its own data, such as the window it belongs to or the running total? The convention that nearly all C libraries use is a second pointer, usually called `void *user`. The library doesn't look at it. It just hands it back at every call. When a language like Rust, Swift or C++ passes a *closure* to C, it splits it into exactly these two: a function and a pointer to the captured variables.

:::exercise RISC-V: apply a callback twice
Write `twice(f, user, x)` in RISC-V: `a0` = the function, `a1` = its data pointer, `a2` = x. The callback takes (user, value) and returns a number. Return f(user, f(user, x)).
:::hint
`f` and `user` must survive the first call: keep them in `s0` and `s1`, and save those (and `ra`) first.
:::
```riscv starter
    .globl twice
    .text
twice:
    addi sp, sp, -16
    sd ra, 8(sp)
    mv t0, a0
    mv t1, a1
    mv a0, t1
    mv a1, a2
    jalr t0
    mv a1, a0
    mv a0, t1
    jalr t0
    ld ra, 8(sp)
    addi sp, sp, 16
    ret
```
```riscv solution
    .globl twice
    .text
twice:
    addi sp, sp, -32
    sd ra, 24(sp)
    sd s0, 16(sp)
    sd s1, 8(sp)
    mv s0, a0               # f and user must survive the calls
    mv s1, a1
    mv a0, s1               # f(user, x)
    mv a1, a2
    jalr s0
    mv a1, a0               # f(user, result)
    mv a0, s1
    jalr s0
    ld ra, 24(sp)
    ld s0, 16(sp)
    ld s1, 8(sp)
    addi sp, sp, 32
    ret
```
```riscv tests
    .globl tests
    .text
tests:
    addi sp, sp, -16
    sd ra, 8(sp)
    la a0, addstep
    la a1, step
    li a2, 100
    call twice
    CHECK_EQ a0, 114, "100 + 7 + 7"
    la t0, calls
    ld t1, 0(t0)
    CHECK_EQ t1, 2, "called exactly twice"
    ld ra, 8(sp)
    addi sp, sp, 16
    ret
addstep:                    # returns value + *user, and spoils the t registers
    ld t0, 0(a0)
    add a0, a1, t0
    la t1, calls
    ld t2, 0(t1)
    addi t2, t2, 1
    sd t2, 0(t1)
    li t0, 0
    li t1, 0
    ret
    .data
    .balign 8
step:  .dword 7
calls: .dword 0
```
- **L5–L7** Three registers to save, and `sp` moves by 32 to stay a multiple of 16.
- **L8–L9** The `s` registers survive a call. The starter kept the function in `t0`, which the callback is allowed to overwrite: the second call jumped to address 0.
- **L10–L15** The data pointer goes first, by convention. Our function never looks at what is behind it.
:::

## 40.6 When a jump can't reach: trampolines

A direct `call` on x86-64 stores a distance of 32 bits, so it reaches 2 GB in each direction. On ARM64 `bl` reaches 128 MB, and RISC-V's `jal` only 1 MB. If the target is further away, the linker or a JIT compiler puts a **trampoline** nearby: a tiny piece of code that jumps on to the full address.

```asm norun
near_foo:
    jmp qword ptr [rip]         # the target is stored right behind the instruction
    .quad 0x00007f1234567000    # any 64-bit address
```

You already know trampolines under other names: a PLT entry is one, and so is the piece of code that a debugger or a profiler puts at the beginning of a function that it wants to observe.

:::quiz single
A Windows program wants to pass a function that follows the *Linux* convention as a callback. What does a small adapter ("thunk") have to do?
- [ ] Only change the function's name
- [x] Move the arguments to the other registers, save `rdi`, `rsi` and `xmm6`–`xmm15`, then call the function
- [ ] Convert the machine code
- [ ] Switch to another processor mode
> Same processor, same instructions, another agreement. Programs such as Wine contain thousands of these adapters.
:::

## This module on one page

- The border speaks C: numbers, pointers, lengths.
- Python: `ctypes`, and always set `argtypes` and `restype`.
- C++: `extern "C"`, or use the mangled name.
- Windows: `rcx rdx r8 r9`, 32 bytes of shadow space, preserve `rdi` and `rsi`.
- Callbacks: a function pointer *and* a data pointer.
- Cross the border rarely, with a lot of luggage each time.

| Symptom | Likely cause |
|---|---|
| "undefined symbol: `_Z3dotPKdS0_l`" | `extern "C"` is missing in the C++ declaration |
| Python prints a huge integer instead of 32.0 | `restype` isn't set |
| Crashes only on Windows | `rsi`, `rdi` or `xmm6` destroyed, or no shadow space |
| Works at first, crashes after a while in Java | the pointer was kept after the call |

## Challenge questions

1. **One source for both worlds.** You want to deliver a function with four pointer arguments for Linux and Windows from one assembly source. Sketch how.

:::answer Answer
Give the arguments symbolic names, and choose the registers with conditional assembly: `.ifdef WINDOWS`, then `.set ARG1, rcx`, `ARG2, rdx`, `ARG3, r8`, `ARG4, r9`, otherwise `rdi`, `rsi`, `rdx`, `rcx`. Write the body with these names, and use as scratch only registers that are free in both conventions: `rax`, `r10`, `r11` and `xmm0`–`xmm5`. If you need more, a prologue macro saves `rdi`, `rsi` and `xmm6` upwards only on Windows. Alternatively, write the body for one convention and put a prologue in front that *moves* the arguments. That costs four `mov`s, but the body stays the same. Projects such as OpenSSL and x264 do exactly this with macros. And remember: no red zone, no `long` in the prototype.
:::

2. **The mangled truth.** Why does C++ put the parameter types in the name, but not the return type (for ordinary functions)?

:::answer Answer
Because calls are resolved by their arguments. `f(1)` and `f(1.5)` can mean two different functions, so their symbols must differ, or the linker couldn't tell them apart. Two functions that differ *only* in the return type aren't allowed, since a call like `f(1);` wouldn't say which one is meant. The type information in the name also has a useful side effect: if a header and the library disagree about the parameters, linking fails, instead of the program computing nonsense. In C, and in assembly, nobody checks. The prototype is a promise.
:::

## Plan your project: one function, three languages

Write `double dot(const double *a, const double *b, long n)` in x86-64 assembly, put it into a shared library, and call it from Python, C++ and Rust.

**Milestones**: (1) the function, tested from C; (2) the library, and a look at it with `nm -D libdot.so`; (3) one short program in each language.

**Extensions**: AVX2 with dispatch at run time (Module 16); NumPy arrays; an ARM64 version, chosen when the library is built; compare the cost of a crossing in each language with n = 0.

:::answer Full solution with line-by-line explanation
```asm norun
    .intel_syntax noprefix
    .section .note.GNU-stack,"",@progbits
    .text
# double dot(const double *a, const double *b, long n)
    .globl dot
    .type dot, @function
dot:
    pxor xmm0, xmm0
    test rdx, rdx
    jle 2f
1:  movsd xmm1, qword ptr [rdi]
    mulsd xmm1, qword ptr [rsi]
    addsd xmm0, xmm1
    add rdi, 8
    add rsi, 8
    dec rdx
    jnz 1b
2:  ret
    .size dot, . - dot
```

- **L2** No executable stack: a library affects every program that loads it.
- **L6, L19** `.type` and `.size` tell debuggers and the dynamic linker that this is a function, and how long it is.
- **L8–L10** The empty product is 0.
- **L11–L17** The plain loop. Everything else in this project is about *who* calls it.

**Python**

```python
import ctypes
lib = ctypes.CDLL("./libdot.so")
P = ctypes.POINTER(ctypes.c_double)
lib.dot.argtypes = [P, P, ctypes.c_long]        # without these two lines
lib.dot.restype = ctypes.c_double               # Python would guess "int"
V = ctypes.c_double * 3
print("Python:", lib.dot(V(1, 2, 3), V(4, 5, 6), 3))
```

**C++**

```cpp
#include <iostream>
#include <vector>
extern "C" double dot(const double *a, const double *b, long n);   // no name mangling
int main() {
    std::vector<double> a{1, 2, 3}, b{4, 5, 6};
    std::cout << "C++: " << dot(a.data(), b.data(), a.size()) << "\n";
}
```

**Rust**

```rust
#[link(name = "dot")]
unsafe extern "C" {
    fn dot(a: *const f64, b: *const f64, n: i64) -> f64;
}
fn safe_dot(a: &[f64], b: &[f64]) -> f64 {
    assert_eq!(a.len(), b.len());                    // the check that makes "unsafe" safe
    unsafe { dot(a.as_ptr(), b.as_ptr(), a.len() as i64) }
}
fn main() {
    println!("Rust: {}", safe_dot(&[1.0, 2.0, 3.0], &[4.0, 5.0, 6.0]));
}
```

```text
$ gcc -shared -o libdot.so dot.s
$ python3 use_dot.py
Python: 32.0
$ g++ -O2 -o cppdot use_dot.cpp -L. -ldot -Wl,-rpath,. && ./cppdot
C++: 32
$ rustc -O use_dot.rs -L . -C link-arg=-Wl,-rpath,. -o rsdot && ./rsdot
Rust: 32
```

`-Wl,-rpath,.` tells the program to look for the library in the current folder. The safe wrapper in Rust checks that both arrays have the same length. In Python and C++, that is your responsibility.
:::

## Twenty books, one chapter

:::merge
all: The C convention is the common language. Pass pointers and lengths, cross the border rarely, and keep the promise about registers.
hyde | lives in the Windows convention, and explains thunks and trampolines, and standalone Windows programs.
kusswurm | compares both conventions, with stack pictures for each.
armsmith | connects ARM64 code to Python, Kotlin and Swift.
differ: No single book covers all of these languages. The reason why it fits into one module anyway is that every one of them speaks C at its border.
:::
