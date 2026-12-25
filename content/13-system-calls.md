---
title: "System Calls and Programs Without libc"
part: Part II · x86-64 Core
focus: ★★★ Core
time: 11 h
summary: Talking to the Linux kernel directly. What a system call is and what happens at the user/kernel boundary; the x86-64 syscall instruction and its register convention (rax, rdi, rsi, rdx, r10, r8, r9; rcx and r11 destroyed); return values and the negative-errno convention; the essential calls (read, write, openat, close, mmap, munmap, brk, getpid, exit_group, clock_gettime and the vDSO); the process's initial stack at _start (argc, argv, envp, auxv); building your own minimal runtime (printing, number conversion, parsing); strace; the same on ARM64 (svc, x8) and RISC-V (ecall, a7) with the generic system-call table. Project - wc without a C library: count lines, words and bytes from standard input with read and print the result with write.
tag: Ask the operating system directly to read, write, open files and hand out memory, with no C library in between.
first: 1,2,4,5,7
---

Everything a program does beyond computing (reading input, writing output, opening files, getting memory, asking the time, exiting) goes through the operating-system kernel. The C library's `printf`, `fopen` and `malloc` are wrappers around a few dozen **system calls**. Making the calls yourself shows exactly what the kernel provides, and lets you write tiny, dependency-free programs, which is what bootstrapping code, containers' init processes and shellcode-free security tests do.

:::start
plain: Your program lives in a locked room. It can calculate as much as it likes, but it can't touch the screen, the disk or the network. A **system call** is a hatch in the wall: you put a numbered request form through it, and the kernel does the job and hands back an answer.
can: write a complete Linux program without any library
can: recognise and handle errors from the kernel
can: watch every request a program makes, using `strace`
words: system call, kernel, errno, entry point, ABI, stack, virtual memory, page fault
:::

## 13.1 What a system call is

A user program runs in **user mode**, where it can't touch devices, page tables or other processes. To ask the kernel for a service it executes a special instruction (`syscall` on x86-64, `svc 0` on ARM64, `ecall` on RISC-V) that:

1. switches the processor to **kernel mode** and jumps to the kernel's entry point (an address the kernel configured, not one the program chooses);
2. the kernel saves the user registers, looks up the **system-call number** in a table, checks the arguments (pointers must point into the caller's memory, file descriptors must be open), does the work;
3. puts the result in the return register and switches back to user mode just after the `syscall` instruction.

A system call costs on the order of 100 ns (a few hundred cycles, more with security mitigations), much more than a function call, which is why the C library buffers output (one `write` per buffer instead of per character).

:::quiz multi
Which statements about system calls are true?
- [x] They switch the processor from user mode to kernel mode
- [x] The program can't choose where in the kernel execution continues: the entry point is set by the kernel
- [ ] They cost about as much as a function call
- [x] The kernel validates every pointer argument before using it
- [ ] Each C library function corresponds to exactly one system call
> A system call costs hundreds of cycles (more with security mitigations). Library functions may make zero (`strlen`), one (`write`) or many (`printf` with a full buffer, `fopen`) system calls.
:::

## 13.2 The x86-64 Linux convention

| Item | Register |
|---|---|
| System-call number | `rax` |
| Arguments 1–6 | `rdi`, `rsi`, `rdx`, **`r10`**, `r8`, `r9` |
| Return value | `rax` |
| Destroyed by the instruction | `rcx` (receives the return `rip`) and `r11` (receives `rflags`) |
| Preserved | every other register |

The only difference from the function-call convention is the fourth argument: `r10` instead of `rcx`, because the `syscall` instruction itself overwrites `rcx`.

**Errors.** A system call never sets `errno`: it returns a **negative error number** in `rax`, in the range −4095 to −1 (−2 = `ENOENT`, −9 = `EBADF`, −12 = `ENOMEM`, −13 = `EACCES`, −14 = `EFAULT`, −22 = `EINVAL`). The C library's wrappers turn that into −1 and set `errno`. In assembly you test `rax` directly: `test rax, rax` / `js error` for calls whose successful results are non-negative (careful with `mmap`, whose successful result is an address: test `cmp rax, -4095` / `jae error` instead).

The essential calls (x86-64 numbers):

| Call | Number | Arguments | Returns |
|---|---|---|---|
| `read` | 0 | fd, buf, count | bytes read (0 = end of file) |
| `write` | 1 | fd, buf, count | bytes written |
| `close` | 3 | fd | 0 |
| `mmap` | 9 | addr, length, prot, flags, fd, offset | address of the mapping |
| `munmap` | 11 | addr, length | 0 |
| `brk` | 12 | new end of the heap (0 to query) | the current end |
| `getpid` | 39 | — | process id |
| `exit` | 60 | status | does not return (ends this thread) |
| `exit_group` | 231 | status | does not return (ends all threads: what `exit()` uses) |
| `openat` | 257 | dirfd (−100 = `AT_FDCWD`), path, flags, mode | file descriptor |
| `clock_gettime` | 228 | clock id, `struct timespec *` | 0 |

File descriptors 0, 1 and 2 are standard input, output and error, opened by whoever started the program. The full list is in `/usr/include/asm/unistd_64.h` (or `man 2 syscalls`), and every call's details are in its manual page (`man 2 read`).

:::quiz single
Why does the Linux x86-64 system-call convention pass the fourth argument in `r10` rather than `rcx`?
- [ ] `rcx` is reserved for the system-call number
- [x] The `syscall` instruction overwrites `rcx` with the return address, so an argument there would be lost
- [ ] `r10` is faster to access
- [ ] For compatibility with 32-bit programs
> `syscall` stores the address of the next instruction in `rcx` and the flags in `r11` so that `sysret` can return. Both registers are destroyed from the program's point of view, and the fourth argument had to move elsewhere.
:::

:::quiz multi
`write` returns −9 in `rax`. Which statements are true?
- [x] The call failed with `EBADF` (bad file descriptor)
- [ ] `errno` was set to 9
- [x] A C wrapper would return −1 and set `errno` to 9
- [ ] 9 bytes were written
- [x] Any value from −4095 to −1 indicates an error for `write`
> The raw kernel interface returns `-errno`; the `errno` variable belongs to the C library, which sets it in its wrapper. A successful `write` returns a non-negative byte count.
:::

:::quiz single
After a `syscall` instruction, which registers may have changed besides `rax`?
- [ ] None
- [x] `rcx` and `r11`
- [ ] `rdi`, `rsi`, `rdx`
- [ ] All caller-saved registers, as for a function call
> The kernel preserves every register except `rax` (the result); the instruction itself stores the return address in `rcx` and the flags in `r11`. That's a stronger guarantee than a function call gives, which is why syscall wrappers are so short.
:::

:::exercise A raw write wrapper
Write `long my_write(int fd, const void *buf, unsigned long n)` in x86-64: make the `write` system call directly and return the kernel's raw result (bytes written, or a negative error number). The tests write to standard output and to an invalid descriptor.
```asm starter
    .intel_syntax noprefix
    .text
    .globl my_write
my_write:
    mov eax, 0
    syscall
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl my_write
my_write:
    mov eax, 1             # system call 1 = write
    syscall                # fd, buf, n are already in rdi, rsi, rdx
    ret                    # rax = bytes written, or -errno
```
```c tests
#include <unistd.h>
long my_write(int fd, const void *buf, unsigned long n);
int main(void) {
    fflush(stdout);                                  /* keep the C library's buffer out of the way */
    CHECK_INT(my_write(1, "hello from a raw syscall\n", 25), 25);
    CHECK_INT(my_write(1, "abc", 0), 0);
    CHECK_INT(my_write(999, "x", 1), -9);           /* EBADF */
    CHECK_INT(my_write(1, (void *)16, 1), -14);     /* EFAULT: bad pointer, no crash */
    return CM_DONE();
}
```
- **L5** The call number goes in `rax`. The starter used 0, which is `read`: it tried to *read* from standard output.
- **L6** The arguments happen to be exactly where a C function receives them (`rdi`, `rsi`, `rdx`), so no moves are needed: for system calls with at most three arguments, a wrapper is two instructions.
- **L7** The kernel's result is already in `rax`. The last test shows something a C library user rarely sees: given a bad pointer, the kernel doesn't crash the program, it returns `-EFAULT`, because it validates every user pointer.
:::

## 13.3 Getting memory: mmap and brk

Without `malloc`, memory comes from two calls:

- **`mmap`** maps new pages: `mmap(NULL, length, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0)` returns the address of `length` bytes of fresh zeroed memory (rounded up to whole pages); `munmap` releases them. (`PROT_READ | PROT_WRITE` = 3, `MAP_PRIVATE | MAP_ANONYMOUS` = 0x22 = 34.)
- **`brk`** moves the end of the heap: `brk(0)` returns the current end, `brk(addr)` asks to move it and returns the new end (unchanged if it failed). `malloc` uses `brk` for small allocations and `mmap` for large ones.

:::exercise Map a page
Write `void *map_page(void)` in x86-64: return one fresh 4096-byte readable and writable anonymous page from `mmap`, or `NULL` if the call fails. Six arguments: `addr` = 0, `length` = 4096, `prot` = 3, `flags` = 34, `fd` = −1, `offset` = 0 — remember which register carries the fourth one.
```asm starter
    .intel_syntax noprefix
    .text
    .globl map_page
map_page:
    xor edi, edi
    mov esi, 4096
    mov edx, 3
    mov ecx, 34
    mov r8, -1
    xor r9d, r9d
    mov eax, 9
    syscall
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl map_page
map_page:
    xor edi, edi           # addr = NULL: let the kernel choose
    mov esi, 4096          # length
    mov edx, 3             # PROT_READ | PROT_WRITE
    mov r10d, 34           # MAP_PRIVATE | MAP_ANONYMOUS: 4th argument in r10!
    mov r8, -1             # fd = -1 (no file)
    xor r9d, r9d           # offset = 0
    mov eax, 9             # system call 9 = mmap
    syscall
    cmp rax, -4095
    jb 1f                  # an address: success
    xor eax, eax           # -4095..-1: an error, return NULL
1:  ret
```
```c tests
#include <sys/mman.h>
#include <stdint.h>
void *map_page(void);
int main(void) {
    char *p = map_page();
    CHECK(p != NULL);
    CHECK_INT((uintptr_t)p % 4096, 0);           /* page-aligned */
    CHECK_INT(p[0], 0);                          /* fresh pages are zeroed */
    CHECK_INT(p[4095], 0);
    p[0] = 'A'; p[4095] = 'Z';                   /* writable */
    CHECK_INT(p[0] + p[4095], 'A' + 'Z');
    CHECK_INT(munmap(p, 4096), 0);
    return CM_DONE();
}
```
- **L5–L10** The six arguments. The fourth (`flags`) goes in **`r10`**: the starter put it in `rcx`, the function-call register, so the kernel saw whatever `r10` held as flags and refused with `-EINVAL`, which the starter then returned as if it were an address.
- **L11–L12** Call number 9.
- **L13–L15** `mmap` returns an address on success, so "negative" isn't the right error test: errors are exactly the values from −4095 to −1, i.e. unsigned values ≥ 2⁶⁴ − 4095. `cmp rax, -4095` / `jb` keeps everything below that range.
:::

:::quiz single
Why is `test rax, rax` / `js error` wrong for checking whether `mmap` failed?
- [ ] `mmap` never fails
- [x] A successful `mmap` returns an address, and on some systems (and in principle for 32-bit compatibility) a valid address could look negative; only −4095 … −1 are errors
- [ ] `mmap` reports errors in `rdx`
- [ ] `js` doesn't work after `test`
> On x86-64 Linux user addresses are below 2⁴⁷, so in practice they're positive, but the documented rule is that the error range is the last 4095 values. `cmp rax, -4095` / `jae error` is correct for every system call, and it's what the C library uses.
:::

:::quiz multi
Which statements about `mmap` and `brk` are true?
- [x] Anonymous `mmap` memory is zero-filled
- [x] `mmap`'s length is rounded up to whole pages
- [ ] `brk(0)` frees the whole heap
- [x] `malloc` uses `brk` for small blocks and `mmap` for large ones (in glibc)
- [ ] `munmap` must be given the same pointer and the length rounded down
> `brk(0)` is a query: it returns the current end of the heap without changing it. `munmap` takes the address and length of a range to unmap (page-aligned address).
:::

## 13.4 The process's starting stack

When the kernel starts a statically linked program at `_start`, `rsp` points to:

```text
[rsp]                argc
[rsp + 8]            argv[0]   (pointer to the program name)
[rsp + 16]           argv[1]
...
[rsp + 8*argc + 8]   NULL      (end of argv)
                     envp[0], envp[1], ..., NULL    ("NAME=value" strings)
                     auxv: (type, value) pairs ..., AT_NULL
```

`rsp` is 16-byte aligned at this point (unlike at a function entry, there is no return address). So `mov rdi, [rsp]` is `argc`, `lea rsi, [rsp + 8]` is `argv`, and `envp` starts at `rsi + 8*argc + 8`. The **auxiliary vector** tells the program about its environment: the page size (`AT_PAGESZ`), where its program headers are, the address of the **vDSO** (a small shared library the kernel maps into every process, `AT_SYSINFO_EHDR`), 16 random bytes for stack canaries (`AT_RANDOM`), and more.

This program prints its arguments, one per line:

```asm
# gcc-flags: -nostdlib -static
    .intel_syntax noprefix
    .section .rodata
nl: .ascii "\n"
    .text
    .globl _start
_start:
    mov r12, qword ptr [rsp]       # argc
    lea r13, [rsp + 8]             # argv
    xor ebx, ebx                   # i = 0
1:  cmp rbx, r12
    jae 3f
    mov rsi, qword ptr [r13 + rbx*8]   # argv[i]
    xor edx, edx
2:  cmp byte ptr [rsi + rdx], 0    # strlen(argv[i])
    je 4f
    inc rdx
    jmp 2b
4:  mov eax, 1                     # write(1, argv[i], len)
    mov edi, 1
    syscall
    mov eax, 1                     # write(1, "\n", 1)
    mov edi, 1
    lea rsi, [rip + nl]
    mov edx, 1
    syscall
    inc rbx
    jmp 1b
3:  mov eax, 231                   # exit_group(0)
    xor edi, edi
    syscall
```

(The runner starts programs with no extra arguments, so it prints just the program's path. On your machine, try `./args one two "three four"`.) Values that must survive the `syscall` instructions are in `rbx`, `r12` and `r13`, never in `rcx` or `r11`.

**`clock_gettime` and the vDSO.** Some calls are so frequent and harmless (reading the time) that the kernel provides them as ordinary functions in the vDSO, which read data the kernel keeps updated in a shared page, without entering kernel mode at all: about 20 ns instead of 100+. The C library calls the vDSO version; a raw `syscall` with number 228 still works, just slower.

:::quiz single
At `_start` in a static program, what is at `[rsp + 8]`?
- [ ] The return address
- [ ] `argc`
- [x] `argv[0]`, a pointer to the program name
- [ ] The first environment string itself
> `[rsp]` is `argc` and the `argv` array of pointers starts right after it. Nothing called `_start`, so there's no return address on the stack.
:::

:::exercise Parse a decimal number
Programs without a C library must parse their own numbers (from `argv`, for example). Write `long parse_long(const char *s)` in x86-64: an optional `-` sign followed by decimal digits; stop at the first non-digit character; return the value.
```asm starter
    .intel_syntax noprefix
    .text
    .globl parse_long
parse_long:
    xor eax, eax
1:  movzx ecx, byte ptr [rdi]
    sub ecx, '0'
    cmp ecx, 9
    ja 2f
    imul rax, rax, 10
    add rax, rcx
    inc rdi
    jmp 1b
2:  ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl parse_long
parse_long:
    xor eax, eax                   # value = 0
    xor edx, edx                   # negative = 0
    cmp byte ptr [rdi], '-'
    jne 1f
    mov edx, 1                     # remember the sign
    inc rdi                        # skip the '-'
1:  movzx ecx, byte ptr [rdi]
    sub ecx, '0'                   # digit value, or out of range
    cmp ecx, 9
    ja 2f                          # unsigned: catches characters below '0' too
    imul rax, rax, 10              # value = value * 10 + digit
    add rax, rcx
    inc rdi
    jmp 1b
2:  test edx, edx
    jz 3f
    neg rax                        # apply the sign
3:  ret
```
```c tests
long parse_long(const char *s);
int main(void) {
    CHECK_INT(parse_long("0"), 0);
    CHECK_INT(parse_long("42"), 42);
    CHECK_INT(parse_long("-17"), -17);
    CHECK_INT(parse_long("1234567890123"), 1234567890123L);
    CHECK_INT(parse_long("99 bottles"), 99);
    CHECK_INT(parse_long("-"), 0);
    CHECK_INT(parse_long(""), 0);
    return CM_DONE();
}
```
- **L5–L10** A leading `-` sets a flag and is skipped. The starter didn't handle signs: "-17" stopped at the `-` and returned 0.
- **L11–L14** Convert the character to a digit; the unsigned comparison with 9 rejects everything that isn't `'0'`–`'9'` (characters below `'0'` become huge unsigned values).
- **L15–L18** `imul rax, rax, 10` (three-operand form) then add the digit. Overflow isn't checked, like C's `atol`.
- **L19–L22** Negate at the end if needed. Accumulating the positive value and negating once is simpler than subtracting digits; it fails only for LONG_MIN, whose magnitude doesn't fit as a positive `long` (a careful `strtol` accumulates negatively to handle it).
:::

:::quiz single
At `_start`, how do you find the first environment string pointer, given `argc` at `[rsp]`?
- [ ] `[rsp + 8]`
- [ ] `[rsp + 16]`
- [x] `[rsp + 8*argc + 16]`: after `argc`, the `argc` pointers of `argv` and its terminating `NULL`
- [ ] It's in `rdx`
> `argc` (8 bytes) + `argc` argv pointers + one `NULL` = 8·argc + 16 bytes from `rsp`. (With the C runtime, `main`'s third parameter `envp` points there.)
:::

## 13.5 strace: watching the system calls

`strace ./prog` prints every system call a program makes, with decoded arguments and results. For the argument-printing program above:

```text
$ strace ./args one
execve("./args", ["./args", "one"], 0x7ffd... /* 23 vars */) = 0
write(1, "./args", 6)                   = 6
write(1, "\n", 1)                       = 1
write(1, "one", 3)                      = 3
write(1, "\n", 1)                       = 1
exit_group(0)                           = ?
+++ exited with 0 +++
```

The same program written in C with `printf` makes several dozen calls before `main` even starts (loading the C library, setting up memory and thread-local storage). strace is the fastest way to answer "what is my program actually asking the kernel to do?", and `strace -c` counts and times the calls.

:::quiz single
`strace` shows a C "hello world" making many system calls before `main`, but the assembly version makes only `write` and `exit_group`. Why?
- [ ] strace can't see assembly programs
- [x] The C program is dynamically linked: the dynamic linker loads libc (openat, mmap, …), and libc initialises itself before calling `main`
- [ ] Assembly programs make system calls without the `syscall` instruction
- [ ] C programs call `write` once per character
> Loading shared libraries means opening and mapping files, setting memory protections, setting up thread-local storage and so on. A static no-libc program has none of that: the kernel jumps straight to `_start`.
:::

## 13.6 System calls on ARM64 and RISC-V

Both use the **generic** Linux system-call table, whose numbers differ from x86-64's:

| | ARM64 | RISC-V |
|---|---|---|
| Instruction | `svc 0` | `ecall` |
| Call number | `x8` | `a7` |
| Arguments | `x0`–`x5` | `a0`–`a5` |
| Return | `x0` | `a0` |
| `read` / `write` / `close` | 63 / 64 / 57 | 63 / 64 / 57 |
| `openat` / `exit` / `exit_group` | 56 / 93 / 94 | 56 / 93 / 94 |
| `mmap` / `munmap` / `brk` / `getpid` | 222 / 215 / 214 / 172 | 222 / 215 / 214 / 172 |

There's no `open` (only `openat`) and no separate legacy calls: the generic table was designed later and dropped them. All other registers are preserved, so no `r10` subtlety.

:::exercise ARM64: a raw write wrapper
Write `long my_write(int fd, const void *buf, unsigned long n)` for ARM64: system call number in `x8`, `svc 0`, return the raw result.
```arm64 starter
    .text
    .globl my_write
my_write:
    mov x8, 1
    svc 0
    ret
```
```arm64 solution
    .text
    .globl my_write
my_write:
    mov x8, 64             // write in the generic table
    svc 0                  // arguments already in x0, x1, x2
    ret                    // x0 = bytes written or -errno
```
```c tests
#include <stdio.h>
long my_write(int fd, const void *buf, unsigned long n);
int main(void) {
    fflush(stdout);
    CHECK_INT(my_write(1, "hello from ARM64\n", 17), 17);
    CHECK_INT(my_write(999, "x", 1), -9);
    return CM_DONE();
}
```
- **L4** On ARM64 `write` is number 64, not 1: x86-64's numbers are specific to x86-64. The starter's number 1 is `io_destroy` in the generic table, which failed with an error instead of writing.
- **L5–L6** `svc 0` enters the kernel; the arguments are already in `x0`–`x2`, the same registers as the function's own arguments, and the result comes back in `x0`.
:::

:::exercise RISC-V: sbrk
Write `rv_sbrk(n)` in RISC-V: grow the heap by `n` bytes with the `brk` system call (number 214) and return the **old** end of the heap (the start of the new block), like the classic `sbrk`. Query the current end with `brk(0)`, then request `brk(old + n)`.
```riscv starter
    .globl rv_sbrk
    .text
rv_sbrk:
    li a7, 214
    ecall
    ret
```
```riscv solution
    .globl rv_sbrk
    .text
rv_sbrk:
    mv t0, a0              # n
    li a0, 0
    li a7, 214
    ecall                  # a0 = current end of the heap
    mv t1, a0              # old end
    add a0, a0, t0         # new end = old + n
    li a7, 214
    ecall                  # move the end
    mv a0, t1              # return the old end: the start of the new block
    ret
```
```riscv tests
    .globl tests
    .text
tests:
    addi sp, sp, -16
    sd ra, 8(sp)
    sd s0, 0(sp)
    li a0, 64
    call rv_sbrk
    mv s0, a0                      # first block
    li t0, 12345
    sd t0, 56(s0)                  # the block is writable ...
    ld t1, 56(s0)
    CHECK_EQ t1, 12345, "the new block is usable"
    li a0, 32
    call rv_sbrk
    sub t2, a0, s0
    CHECK_EQ t2, 64, "the second block starts where the first ended"
    ld s0, 0(sp)
    ld ra, 8(sp)
    addi sp, sp, 16
    ret
```
- **L4–L7** `n` is kept in `t0` (system calls preserve every register except `a0`), and `brk(0)` returns the current end. The starter passed `n` itself as the new end address, a nonsense value that the kernel refuses (returning the unchanged end), so the program then wrote to memory that wasn't part of the heap.
- **L8–L11** Ask for `old + n`. A careful version checks that the returned end is at least `old + n`; on failure `brk` returns the unchanged end.
- **L12–L13** Return the old end: the first byte of the new block.
:::

:::quiz single
On RISC-V Linux, which register holds the system-call number, and what is `exit_group`'s number?
- [ ] `a0`, 231
- [x] `a7`, 94
- [ ] `t0`, 60
- [ ] `ra`, 93
> RISC-V and ARM64 share the generic table: `exit` is 93, `exit_group` 94, `write` 64. The number goes in `a7` (ARM64: `x8`). Only x86-64 has its own numbering (60 and 231).
:::

## 13.7 Writing it all: short counts and interruptions

`write(1, buf, 1000)` may return 300. That isn't an error. The kernel took 300 bytes (perhaps a pipe was nearly full) and expects you to come back with the rest. In the same way, `read` may give you fewer bytes than you asked for, and 0 means "end of file". Programs that ignore this work on your machine for years, then lose data on a slow network connection.

The second surprise is **EINTR** (error 4): a signal arrived while the call was waiting, and nothing was transferred. The right answer is to try again.

So serious code never calls `write` once. It uses a loop with three outcomes:

| Return value | Meaning | What to do |
|---|---|---|
| more than 0 | that many bytes were taken | move the pointer, reduce the count, go on |
| −4 (EINTR) | interrupted before anything happened | the same call again |
| any other negative value | a real error | stop, and report it |

:::exercise Write everything
Write this function in x86-64:

`long write_all(long (*w)(long fd, const char *p, long n), long fd, const char *p, long n)`

It calls `w` until all `n` bytes have been written, and returns 0. On a real error it returns the error (a negative number). `w` behaves like the raw system call: it returns the number of bytes taken, or a negative error. Passing the writer in as a function lets the tests imitate a slow, unreliable device.
:::hint
Four values must survive each call: `w`, `fd`, `p` and `n`. Push `rbx`, `rbp`, `r12` and `r13`, then adjust `rsp` by 8 for the alignment.
:::
```asm starter
    .intel_syntax noprefix
    .text
    .globl write_all
write_all:
    sub rsp, 8
    mov rax, rdi
    mov rdi, rsi
    mov rsi, rdx
    mov rdx, rcx
    call rax
    xor eax, eax
    add rsp, 8
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl write_all
write_all:
    push rbx
    push rbp
    push r12
    push r13
    sub rsp, 8               # 40 bytes in all: rsp is aligned again
    mov rbx, rdi             # w
    mov rbp, rsi             # fd
    mov r12, rdx             # p
    mov r13, rcx             # bytes still to write
1:  xor eax, eax             # the result if we are finished
    test r13, r13
    jle 3f
    mov rdi, rbp
    mov rsi, r12
    mov rdx, r13
    call rbx
    cmp rax, -4              # EINTR: simply try again
    je 1b
    test rax, rax
    js 3f                    # any other error: return it
    add r12, rax             # some bytes are gone
    sub r13, rax
    jmp 1b
3:  add rsp, 8
    pop r13
    pop r12
    pop rbp
    pop rbx
    ret
```
```c tests
long write_all(long (*w)(long, const char *, long), long fd, const char *p, long n);
static char got[64];
static long used, calls, seen_fd;
static long slow(long fd, const char *p, long n) {
    seen_fd = fd;
    if (++calls % 3 == 2) return -4;                 /* interrupted */
    if (n > 3) n = 3;                                /* takes at most 3 bytes */
    memcpy(got + used, p, (size_t)n);
    used += n;
    return n;
}
static long broken(long fd, const char *p, long n) {
    (void)fd; (void)p; (void)n;
    return ++calls < 3 ? 1 : -28;                    /* then: no space left on device */
}
int main(void) {
    CHECK_INT(write_all(slow, 7, "system calls!", 13), 0);
    CHECK_STR(got, "system calls!");
    CHECK_INT(seen_fd, 7);
    calls = 0;
    CHECK_INT(write_all(slow, 7, "", 0), 0);
    CHECK_INT(calls, 0);
    CHECK_INT(write_all(broken, 1, "abcdef", 6), -28);
    CHECK_INT(calls, 3);
    return CM_DONE();
}
```
- **L5–L9** Four pushes and 8 more bytes make 40, so `rsp` is a multiple of 16 at the `call`.
- **L14–L16** The test comes first, so writing 0 bytes makes no call at all.
- **L21–L22** An interrupted call has done nothing, so nothing has to be updated before the retry.
- **L23–L24** `js` jumps when the sign flag is set, which means a negative result. It is in `rax` already, ready to be returned.
- **L25–L26** The two lines that the starter was missing: go on where the kernel stopped.
:::

## 13.8 How a shell starts your program

When you type `./hello`, the shell makes three famous system calls. Together they are the life story of every process:

1. **`fork`** makes a copy of the running program. Afterwards there are *two* processes at the same instruction. The only difference is the return value: 0 in the child, and the child's number in the parent.
2. **`execve`**, called in the child, replaces its memory with a new program and starts at that program's `_start`.
3. **`wait4`**, called in the parent, sleeps until the child ends, then collects its exit status.

This program does steps 1 and 3 without any library. The child ends with status 7, and the parent reports it:

```asm
# gcc-flags: -nostdlib -static
    .intel_syntax noprefix
    .bss
status: .zero 4
    .data
msg:    .ascii "The child ended with status ?\n"
    .equ msglen, . - msg
    .text
    .globl _start
_start:
    mov eax, 57                       # fork()
    syscall
    test rax, rax
    jz child                          # 0: I am the child
    mov rdi, rax                      # wait4(pid, &status, 0, 0)
    lea rsi, [rip + status]
    xor edx, edx
    xor r10d, r10d
    mov eax, 61
    syscall
    mov eax, dword ptr [rip + status]
    shr eax, 8                        # the exit code is in bits 8 to 15
    and eax, 255
    add al, '0'
    mov byte ptr [rip + msg + msglen - 2], al
    mov edi, 1                        # write(1, msg, msglen)
    lea rsi, [rip + msg]
    mov edx, msglen
    mov eax, 1
    syscall
    xor edi, edi                      # exit(0)
    mov eax, 60
    syscall
child:
    mov edi, 7                        # exit(7)
    mov eax, 60
    syscall
```

Copying a whole program sounds slow, but the kernel copies only the page tables and marks the pages as shared. A page is really copied when one of the two writes to it. That trick is called **copy-on-write**, and Module 23 shows the page-table bit behind it.

:::quiz single
A program prints "A", then calls `fork`, and then both processes print "B" with direct `write` system calls. What appears on the screen?
- [ ] A B
- [x] A, B and B
- [ ] A, A, B and B
- [ ] It depends on who runs first
> Only the code after `fork` runs twice. With `printf` you might see A twice, because text still waiting in the C library's buffer is copied along with everything else. That is a favourite exam question.
:::

## This module on one page

- x86-64 Linux: number in `rax`, arguments in `rdi rsi rdx r10 r8 r9`, then `syscall`.
- The result is in `rax`. Values from −4095 to −1 are errors: minus the errno.
- `syscall` destroys `rcx` and `r11`.
- At `_start`, `[rsp]` is argc and `[rsp + 8]` is argv[0]. Never `ret` from `_start`: call `exit`.
- ARM64: number in `x8`, `svc 0`. RISC-V: number in `a7`, `ecall`. Both use the same table of numbers.
- `read` and `write` may do less than you asked. Loop.

**Common mistakes**

| Mistake | Remedy |
|---|---|
| Using `rcx` for the fourth argument | system calls use `r10` |
| x86-64 numbers on ARM64 | the tables differ: `write` is 1 on x86-64 and 64 on ARM64 |
| Testing for −1 | the raw call returns −errno, for example −2 for "no such file" |
| Output missing before a crash | that is library buffering: raw `write` appears at once |

## Challenge questions

1. **Why `exit_group` and not `exit`?** A program written in assembly ends with system call 60 (`exit`). It works. Then someone adds a thread (with `clone`), and the program never terminates. Explain.

:::answer Answer
System call 60 (`exit`) terminates only the **calling thread**. In a single-threaded program that's the whole process, so the difference is invisible. Once another thread exists, the main thread's `exit` leaves the other thread running, and the process lives on (a zombie main thread plus a live worker). `exit_group` (231) terminates every thread of the process, which is what the C library's `exit()` uses and what "end the program" means. Using 231 from the start avoids the trap.
:::

2. **Buffering by hand.** A no-libc program prints 100 000 numbers with one `write` per number. Estimate the cost, and describe how to make it much faster.

:::answer Answer
Each `write` costs on the order of 100 ns to 1 µs including kernel entry, mitigations and the terminal or pipe at the other end, so 100 000 calls take roughly 10 to 100 ms, and the program spends most of its time crossing into the kernel. The fix is what stdio does: format the numbers into a user-space buffer (say 64 KiB) and call `write` only when the buffer is full and once at the end ("flush"). That's about 10 calls instead of 100 000, and the time drops to the cost of the formatting itself, a few milliseconds. Remember to flush before `exit_group`, or the last buffer's contents are lost: exactly the bug of Module 4's "printf without newline then raw exit".
:::

3. **Pointers the kernel can't trust.** Why does `write(1, (void *)16, 1)` return `-EFAULT` instead of crashing the program, and why is that check essential for security?

:::answer Answer
The kernel copies data from user memory with special routines (`copy_from_user` and friends) that check the range lies in the user part of the address space and handle a page fault during the copy by returning an error instead of crashing. Address 16 isn't mapped, so the copy faults, the fault handler sees it came from a user-copy routine and makes the system call return `-EFAULT`.

If the kernel simply dereferenced user pointers, a program could pass a pointer into **kernel** memory and have the kernel read secrets (`write(fd, kernel_address, n)`) or overwrite its own structures (`read` into a kernel address): an instant privilege escalation. Every system call that takes a pointer must validate it; hardware features such as SMAP (Supervisor Mode Access Prevention) make any *unintended* kernel access to user memory fault as well.
:::

## Plan your project: wc without libc

Write `wc` (count lines, words and bytes) for standard input, using only system calls:

```text
$ printf 'hello world\nthe quick brown fox\n' | ./wc
      2       6      32
```

**Design decisions**

- *Reading.* Call `read(0, buf, 65536)` in a loop until it returns 0 (end of input). A return value smaller than the buffer doesn't mean the end: pipes deliver data in pieces. A negative value is an error.
- *Counting.* Bytes: add each `read`'s result. Lines: count `'\n'` bytes. Words: a word starts at a non-space byte that follows a space (or the start of input); keep an "in a word" flag *across* `read` calls, since a word can span two buffers. Whitespace: space, tab, newline, carriage return, vertical tab and form feed.
- *Printing.* Convert each count to decimal (Module 2's method), right-aligned in a field of 7 like GNU `wc`, into one output buffer, then a single `write`.
- *Registers.* The counters live in callee-saved registers so the `syscall`s (which destroy `rcx`, `r11` and `rax`) don't affect them.

**Milestones**: (1) count bytes; (2) lines; (3) words, tested with leading, trailing and repeated spaces; (4) the formatted output; (5) a test where a word spans two `read` calls (use a small buffer, say 4 bytes, to force it).

**Extensions**: read file names from `argv` and open them with `openat`; add `-l`/`-w`/`-c` options; compare the speed with GNU `wc` on a large file.

:::answer Full solution with line-by-line explanation
```asm
# gcc-flags: -nostdlib -static
    .intel_syntax noprefix
    .equ BUFSZ, 65536
    .bss
buf:    .zero BUFSZ
outbuf: .zero 64
    .text
    .globl _start
_start:
    xor r12d, r12d                 # lines
    xor r13d, r13d                 # words
    xor r14d, r14d                 # bytes
    xor r15d, r15d                 # 1 while inside a word
.Lread:
    xor eax, eax                   # read(0, buf, BUFSZ)
    xor edi, edi
    lea rsi, [rip + buf]
    mov edx, BUFSZ
    syscall
    test rax, rax
    jle .Ldone                     # 0 = end of input, < 0 = error
    add r14, rax                   # bytes += n
    lea rsi, [rip + buf]
    lea rdi, [rsi + rax]           # end of the data
.Lbyte:
    movzx eax, byte ptr [rsi]
    cmp al, 10
    jne 1f
    inc r12                        # a newline
1:  cmp al, ' '
    je .Lspace
    lea ecx, [rax - 9]
    cmp ecx, 4
    jbe .Lspace                    # 9..13: \t \n \v \f \r
    test r15d, r15d
    jnz .Lnext                     # already inside a word
    inc r13                        # a new word starts
    mov r15d, 1
    jmp .Lnext
.Lspace:
    xor r15d, r15d
.Lnext:
    inc rsi
    cmp rsi, rdi
    jb .Lbyte
    jmp .Lread
.Ldone:
    lea rdi, [rip + outbuf]        # format the three counts
    mov rax, r12
    call fmt7
    mov rax, r13
    call fmt7
    mov rax, r14
    call fmt7
    mov byte ptr [rdi], 10
    inc rdi
    lea rsi, [rip + outbuf]
    mov rdx, rdi
    sub rdx, rsi                   # length of the output
    mov eax, 1
    mov edi, 1
    syscall                        # one write for everything
    mov eax, 231
    xor edi, edi
    syscall

# fmt7: write rax right-aligned in 8 characters (a space + 7) at [rdi]; rdi += 8
fmt7:
    lea r8, [rdi + 8]              # end of the field
    mov r9, r8
    mov ecx, 10
2:  xor edx, edx
    div rcx
    add dl, '0'
    dec r9
    mov byte ptr [r9], dl          # digits from the right
    test rax, rax
    jnz 2b
3:  cmp r9, rdi
    jbe 4f
    dec r9
    mov byte ptr [r9], ' '         # pad on the left
    jmp 3b
4:  mov rdi, r8
    ret
```
```stdin
hello world
  the quick	brown fox
jumps

over  the lazy dog
```

- **L1** No C library: `_start` and system calls only.
- **L4–L6** A 64 KiB input buffer and a small output buffer in `.bss`.
- **L10–L13** The counters and the in-word flag live in callee-saved registers `r12`–`r15`. Nothing calls C here, but `syscall` destroys `rax`, `rcx` and `r11`, and the convention keeps the code ready for reuse.
- **L14–L21** `read(0, buf, 65536)`. A result ≤ 0 ends the loop (0 is end of input; a negative error also stops the count).
- **L22–L24** Count the bytes and set up a pointer range `[rsi, rdi)` over the data just read.
- **L25–L29** A newline increments the line count; it's also whitespace, handled next.
- **L30–L34** Whitespace: a space, or a byte from 9 to 13 (tab, newline, vertical tab, form feed, carriage return), tested with one unsigned comparison.
- **L35–L39** A non-space byte: if we weren't in a word, a new word starts. Because `r15` survives across `read` calls, a word split between two buffers is counted once.
- **L40–L41** A space ends the current word.
- **L42–L46** Next byte; when the buffer is exhausted, read more.
- **L47–L56** Format the three counts into `outbuf` with `fmt7`, which advances `rdi`, then a newline.
- **L57–L65** One `write` for the whole line, then `exit_group(0)`.
- **L68–L85** `fmt7` writes the number's digits from the right end of an 8-byte field (Module 2's division method, with `rdx` cleared before every `div`), then pads the rest of the field with spaces. The field width matches GNU `wc`'s output for small counts.
- The `stdin` block feeds the program a test input with tabs, repeated spaces, an empty line and leading spaces.

Output for that input:

```text
       5      11      60
```

5 newlines, 11 words ("hello", "world", "the", "quick", "brown", "fox", "jumps", "over", "the", "lazy", "dog") and 60 bytes, the same as `wc` prints. The whole program is a few hundred bytes of code; `strace` shows exactly one `read` per 64 KiB, one `write` and one `exit_group`.
:::

## Five books, one chapter

:::merge
all: The kernel is a function library behind a wall. Know the register convention, check every result, and expect short reads and writes.
csapp | teaches error handling, processes, and robust input and output that copes with short counts (section 13.7 here).
hyde | turns numbers into text by hand, and shows the Windows way: always through a DLL, never by number.
armsmith | wraps Linux calls on ARM64, with file access and error checks.
differ: The *numbers* of the system calls differ between x86-64 and ARM64, and on Windows they aren't stable at all. The *ideas* are the same everywhere: descriptor, buffer, length, result.
:::

**Further reading on this topic**

:::books
ostep | Chapters 4 to 6 | What a process is, `fork` and `exec`, and how the kernel stays in control
duntemann | Chapter 8 | Your first system calls, in small steps
:::
