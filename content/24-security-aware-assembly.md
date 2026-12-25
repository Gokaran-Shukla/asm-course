---
title: "Security-Aware Assembly"
part: Part IV · Systems
focus: ★★ Advanced
time: 10 h
summary: Writing and reading assembly with the defences of modern systems in mind. Memory-safety failures at the machine level and why they matter; the protections the toolchain and the OS add - stack canaries (fs:40 and __stack_chk_fail), _FORTIFY_SOURCE, non-executable memory (NX, W^X), ASLR and PIE, RELRO; control-flow integrity - Intel CET shadow stacks and endbr64, ARM64 pointer authentication (paciasp/autiasp) and BTI; keeping hand-written assembly compatible with all of them; side channels - constant-time code without secret-dependent branches or addresses, branch-free selection, and measuring a timing leak; wiping secrets so the compiler can't remove it; speculative execution in brief - bounds-check bypass and index masking, lfence, retpolines. Project - a timing-leak lab comparing an early-exit comparison with a constant-time one.
tag: Write assembly that cooperates with modern defences, and doesn't leak secrets through its timing.
first: 1,2,3,5,9
---

Assembly gives you full control, including the control to break every safety property a system relies on. This module looks at security from the defender's side: what the compiler, the linker, the kernel and the processor do to contain memory-safety bugs, how hand-written assembly must cooperate with those defences, and how to write code whose timing doesn't reveal secrets. (How attacks work in detail is deliberately out of scope; the references at the end of the module point to the defensive literature.)

:::start
plain: Compilers and processors put many locks on the doors of a modern program: guarded return addresses, memory that can't be executed, random addresses. Hand-written assembly can leave a window open next to all those locks. This module shows how to close it.
can: name the standard protections and what each one stops
can: check sizes and offsets so that no input can fool the check
can: write a comparison whose timing says nothing about the secret
words: canary, ASLR, position-independent code, speculative execution, branch-free, mask, return address, carry flag
:::

## 24.1 Why memory-safety bugs are dangerous

Module 19 showed a crash at `ret` with `rip = 0x4141414141414141`: a string copied past the end of a stack buffer overwrote the saved return address. In C and assembly, out-of-bounds writes, use-after-free and type confusion let data overwrite **control data** (return addresses, function pointers, vtable pointers) or security-relevant variables. Decades of real incidents come from such bugs, so systems now layer several mitigations, each of which makes exploitation harder rather than impossible. The real fix remains not having the bug: bounds checks, safe languages for new code, and testing with sanitisers (`-fsanitize=address,undefined`).

## 24.2 Stack canaries

`-fstack-protector-strong` (enabled by default on most distributions) makes functions with local arrays place a secret value, the **canary**, between the locals and the saved return address, and check it before returning. Real gcc output for a function with a 16-byte buffer (compiled with `-D_FORTIFY_SOURCE=0` so `strcpy` isn't replaced by its checked version):

```asm norun
copy_name:
    sub rsp, 40
    mov rsi, rdi
    mov rax, QWORD PTR fs:40          # the canary, from the thread control block
    mov QWORD PTR 24[rsp], rax        # store it above the buffer at [rsp]
    xor eax, eax                      # don't leave the canary in a register
    mov rdi, rsp
    call strcpy@PLT
    lea rdi, .LC0[rip]
    mov rsi, rax
    xor eax, eax
    call printf@PLT
    mov rax, QWORD PTR 24[rsp]
    sub rax, QWORD PTR fs:40          # unchanged?
    jne .L5
    add rsp, 40
    ret
.L5:
    call __stack_chk_fail@PLT         # no: abort before using the corrupted frame
```

A linear overflow of `buf` must overwrite the canary before it reaches the return address, and the check catches it. Running the program with a 40-character argument prints `*** stack smashing detected ***: terminated` and aborts (exit status 134, SIGABRT). With the distribution's default `_FORTIFY_SOURCE`, the same bug is caught even earlier, inside `__strcpy_chk`: `*** buffer overflow detected ***: terminated`.

The canary is random per process (from the kernel's `AT_RANDOM`), stored at `fs:40` (offset 0x28 in the thread control block), and its lowest byte is 0 so string functions stop at it. Hand-written assembly that has stack buffers should follow the same pattern.

:::quiz single
In the listing above, why does the function execute `xor eax, eax` right after storing the canary?
- [ ] to set the return value
- [x] so the secret canary value doesn't stay in a register where later code could leak or spill it
- [ ] because `strcpy` requires `eax` = 0
- [ ] to clear the carry flag
> The canary must stay secret; leaving it in `rax` would expose it to anything that copies registers to memory. (The `xor eax, eax` before `printf` has a different reason: the variadic-call convention.)
:::

:::quiz multi
Which statements about stack canaries are true?
- [x] they detect a contiguous overflow of a stack buffer that reaches the return address
- [ ] they detect any write to any stack variable
- [x] the check happens only when the function returns
- [x] a function with no arrays on the stack usually gets no canary under `-fstack-protector-strong`
> The canary sits between the locals and the return address; an overflow that changes other locals, or a write that skips over the canary, isn't detected. Functions without arrays or address-taken locals are not instrumented.
:::

## 24.3 Non-executable memory, ASLR and RELRO

- **NX / W^X**: pages are writable *or* executable, not both (the NX bit of Module 23). The stack, heap and data are non-executable, so injected bytes can't run as code. That's why every assembly file linked with C needs `.section .note.GNU-stack,"",@progbits`: without it the linker assumes the code needs an executable stack and turns the protection off for the whole program. JIT compilers map pages writable, fill them, then switch them to executable (`mprotect`), or use two mappings.
- **ASLR + PIE** (Module 22): code, libraries, stack and heap are at random addresses each run, so absolute addresses can't be hard-coded. Hand-written code must be position-independent: RIP-relative addressing, no `R_X86_64_32S` relocations.
- **RELRO** (`-z relro -z now`): the GOT and other relocated data become read-only after start-up, so a write primitive can't redirect library calls through them.

`checksec --file=prog` (or `readelf -lW` and `readelf -d`) reports which of these a binary has.

:::exercise Wipe exactly n bytes
Write `void wipe(void *p, long n)` in x86-64 that sets `n` bytes at `p` to zero with `rep stosb`. It must not touch the byte after the buffer. (Secrets such as keys should be wiped when no longer needed; 24.6 explains why a C `memset` isn't always enough.)
```asm starter
    .intel_syntax noprefix
    .text
    .globl wipe
wipe:
    mov rcx, rsi
    xor eax, eax
    rep stosq
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl wipe
wipe:
    mov rcx, rsi              # count: n bytes
    xor eax, eax              # the byte value to store (al = 0)
    rep stosb                 # rdi = p; store al rcx times, rdi += 1 each (DF = 0 by the ABI)
    ret
```
```c tests
void wipe(void *p, long n);
int main(void) {
    unsigned char buf[40];
    for (int i = 0; i < 40; i++) buf[i] = 0xAA;
    wipe(buf + 1, 13);
    CHECK_INT(buf[0], 0xAA);
    CHECK_INT(buf[1], 0);
    CHECK_INT(buf[13], 0);
    CHECK_INT(buf[14], 0xAA);
    wipe(buf, 0);
    CHECK_INT(buf[0], 0xAA);
    return CM_DONE();
}
```
- **L5–L7** `rep stosb` stores `al` to `[rdi]` `rcx` times. The starter used `stosq`, which stores 8 bytes per repetition: 13 repetitions wrote 104 bytes, far past the buffer. A wipe that overruns is itself a memory-safety bug.
- With `n` = 0, `rep` executes no iterations.
:::


:::quiz multi
Which of these must hand-written assembly linked into a hardened Linux program provide?
- [x] a `.note.GNU-stack` section so the stack stays non-executable
- [x] position-independent addressing (RIP-relative), for PIE and ASLR
- [ ] its own copy of the stack canary
- [x] `endbr64` at the start of functions called indirectly, when the build enables CET
> The canary is per-process data at `fs:40`; a function with stack buffers should check it, but it doesn't own a copy. The other three are needed for the protections to stay enabled.
:::

## 24.4 Control-flow integrity: CET, PAC and BTI

Canaries detect damage after the fact; **control-flow integrity** makes the processor refuse to follow corrupted control data.

- **Intel CET shadow stack** (and AMD's equivalent): `call` pushes the return address on both the normal stack and a protected **shadow stack** that ordinary stores can't modify; `ret` compares the two and faults (#CP) on a mismatch. Enabled per process by the kernel when the binary is marked compatible (Linux 6.6+ for user space).
- **Indirect branch tracking** (IBT): every valid target of an indirect `call`/`jmp` must begin with `endbr64`; jumping elsewhere faults. That's why `-fcf-protection` (default on Ubuntu, Fedora and others) puts `endbr64` at the start of every function whose address may be taken.
- **ARM64 pointer authentication** (PAC, ARMv8.3): `paciasp` at function entry signs the return address in `x30` using a secret key and `sp` as context (in the unused top bits); `autiasp` before `ret` verifies it, and a corrupted address becomes invalid. **BTI** (ARMv8.5) is the counterpart of IBT: indirect-branch targets start with `bti c` / `bti j`.

Hand-written assembly in a hardened program must play along: start indirectly-callable functions with `endbr64` (x86) or `bti c` / `paciasp` (ARM64), keep `call`/`ret` balanced (no `push` + `ret` tricks, no manual return-address edits, which shadow stacks reject), and mark the object file with the corresponding GNU property note (gcc's `-fcf-protection` does it for C; for `.S` files, `#include <cet.h>` emits it). A single unmarked object file disables the feature for the whole program.

:::quiz single
A program is built with CET enabled, and one hand-written assembly function implements a jump table with `jmp rax` to labels inside itself. What must the targets have?
- [ ] nothing: jumps inside a function are always allowed
- [x] an `endbr64` at each target, or the jump must be marked `notrack` (`notrack jmp rax`), as compilers do for switch tables
- [ ] a canary
- [ ] a shadow-stack entry
> With indirect branch tracking every indirect jump target must be an `endbr64`. Compilers emit `notrack jmp` for jump tables they generate from a bounds-checked index, which exempts that jump.
:::

## 24.5 Constant-time code

A **side channel** leaks information through something other than the output: time, power, cache state. Cryptographic code must not let **secret** data influence:

1. **branches**: `if (secret_bit) …` makes the run time (and branch-predictor state) depend on the secret;
2. **memory addresses**: `table[secret]` leaves secret-dependent traces in the cache that another process can probe;
3. **variable-time instructions**: integer division and (on some cores) multiplication latency can depend on operand values.

Techniques: compute both alternatives and **select with masks** (`mask = −bit`, `(a & mask) | (b & ~mask)`) or `cmov`; accumulate differences instead of exiting early; scan whole tables instead of indexing them. Compilers may turn branch-free C back into branches, which is one reason cryptographic libraries write these routines in assembly or check the compiler's output. The project measures a real leak.

:::exercise Constant-time select
Write `unsigned long ct_select(unsigned long bit, unsigned long a, unsigned long b)` in x86-64 returning `a` if `bit` is 1 and `b` if `bit` is 0, with no branch and no `cmov` (masks only): mask = −bit (all ones or all zeros), result = (a AND mask) OR (b AND NOT mask).
```asm starter
    .intel_syntax noprefix
    .text
    .globl ct_select
ct_select:
    lea rax, [rdi - 1]
    and rsi, rax
    andn rax, rax, rdx
    or rax, rsi
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl ct_select
ct_select:
    mov rax, rdi
    neg rax                   # mask = -bit: all ones if bit = 1, zero if bit = 0
    and rsi, rax              # a & mask
    andn rax, rax, rdx        # b & ~mask (BMI1: rax = ~rax & rdx)
    or rax, rsi
    ret
```
```c tests
unsigned long ct_select(unsigned long bit, unsigned long a, unsigned long b);
int main(void) {
    CHECK_HEX(ct_select(1, 0x1111, 0x2222), 0x1111);
    CHECK_HEX(ct_select(0, 0x1111, 0x2222), 0x2222);
    CHECK_HEX(ct_select(1, 0xFFFFFFFFFFFFFFFFUL, 0), 0xFFFFFFFFFFFFFFFFUL);
    CHECK_HEX(ct_select(0, 0xFFFFFFFFFFFFFFFFUL, 5), 5);
    return CM_DONE();
}
```
- **L5–L6** −1 is all ones and −0 is 0: `neg` turns the bit into a full-width mask. The starter computed bit − 1, the inverted mask, and so selected the wrong operand every time.
- **L7–L9** Both operands are always read and combined; the instruction sequence and its timing are the same whatever `bit` is.
- `cmovnz` is also constant-time on current x86 cores (it reads both operands), which is why compilers and libraries use it; the mask form is portable to architectures without conditional moves (RISC-V without Zicond).
:::

:::exercise A constant-time comparison
Write `int ct_eq(const unsigned char *a, const unsigned char *b, long n)` in x86-64 returning 1 if the `n` bytes are equal and 0 otherwise. Read all `n` bytes every time: OR together the XOR of each pair, and only at the end turn "accumulator is zero" into 1 without a branch.
```asm starter
    .intel_syntax noprefix
    .text
    .globl ct_eq
ct_eq:
    xor eax, eax
    xor ecx, ecx
1:  cmp rcx, rdx
    jae 2f
    movzx r8d, byte ptr [rdi + rcx]
    xor r8b, byte ptr [rsi + rcx]
    or eax, r8d
    inc rcx
    jmp 1b
2:  ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl ct_eq
ct_eq:
    xor eax, eax                   # accumulated differences
    xor ecx, ecx
1:  cmp rcx, rdx                   # the loop depends only on n, not on the data
    jae 2f
    movzx r8d, byte ptr [rdi + rcx]
    xor r8b, byte ptr [rsi + rcx]  # nonzero where the bytes differ
    or eax, r8d                    # remember any difference
    inc rcx
    jmp 1b
2:  sub eax, 1                     # 0 -> 0xFFFFFFFF; 1..255 -> 0..254
    shr eax, 31                    # 1 exactly when there was no difference
    ret
```
```c tests
int ct_eq(const unsigned char *a, const unsigned char *b, long n);
int main(void) {
    unsigned char x[8] = {1, 2, 3, 4, 5, 6, 7, 8}, y[8] = {1, 2, 3, 4, 5, 6, 7, 8};
    CHECK_INT(ct_eq(x, y, 8), 1);
    y[7] = 9;
    CHECK_INT(ct_eq(x, y, 8), 0);
    CHECK_INT(ct_eq(x, y, 7), 1);
    y[0] = 0x81;
    CHECK_INT(ct_eq(x, y, 8), 0);
    CHECK_INT(ct_eq(x, y, 0), 1);
    return CM_DONE();
}
```
- **L7–L11** Every byte is read and XORed; differences accumulate with OR. No branch depends on the data.
- **L14–L15** The accumulator is 0 (equal) or 1–255. Subtracting 1 makes 0 wrap to 0xFFFFFFFF (top bit set) and keeps every other value below 2³¹ (top bit clear), so the top bit is the answer. The starter returned the raw accumulator: 0 for equal and nonzero for different, the reverse of the required meaning.
:::

## 24.6 Wiping secrets

`memset(key, 0, sizeof key)` just before `key` goes out of scope is a **dead store** the optimiser may delete: nothing reads `key` afterwards. Use `explicit_bzero` (glibc, BSD), `memset_s` (C11 Annex K), or C23's `memset_explicit`, which are guaranteed to happen; or write the wipe in assembly (or follow `memset` with `asm volatile("" : : "r"(key) : "memory")` so the compiler must assume the memory is used). Secrets also survive in registers, on the stack of returned functions, and in swap: libraries such as libsodium wipe temporary buffers and lock key pages into memory (`mlock`).

:::quiz single
Why can a C compiler delete `memset(key, 0, 32)` placed right before a function returns?
- [ ] `memset` is slower than a loop
- [x] the writes are never read afterwards, so they don't affect the program's observable behaviour: a dead store
- [ ] `key` is in a register
- [ ] the C standard forbids clearing local arrays
> The C abstract machine has no notion of "an attacker reading memory later". Functions like `explicit_bzero` are defined so the stores must happen.
:::


:::quiz single
Why is `table[secret_byte]` a timing leak even if the code has no branches?
- [ ] memory loads are slower than arithmetic
- [x] which cache line is loaded depends on the secret, and another process (or a later measurement) can detect which lines are cached
- [ ] the index must be sign-extended
- [ ] the compiler adds a branch
> Cache-timing attacks recover table indices from cache state. Constant-time code avoids secret-dependent addresses (bitsliced or arithmetic implementations, or touching the whole table).
:::

## 24.7 Speculative execution in brief

Out-of-order cores execute instructions **speculatively** past predicted branches (Module 20). Architecturally the wrong-path results are discarded, but their effects on caches remain measurable. In the classic **bounds-check bypass** (Spectre variant 1), code such as `if (i < n) x = table[array[i] * 64];` can, while the branch is still unresolved, load `array[i]` out of bounds and touch a cache line that depends on it.

Defences used in kernels and browsers:

- **Index masking**: clamp the index with a branch-free computation that holds even during speculation, so a mispredicted bounds check can't produce an out-of-range address (Linux's `array_index_nospec`). The exercise below builds one.
- **`lfence`** after the bounds check stops later loads from executing speculatively (correct but slower).
- **Retpolines**, IBRS/eIBRS and IBPB for indirect-branch poisoning (variant 2); **return stack** refilling; kernel page-table isolation for Meltdown-affected processors.

:::exercise A speculation-safe bounded load
Write `long safe_load(const long *arr, long n, long i)` in x86-64: return `arr[i]` if 0 ≤ i < n (unsigned comparison), else 0. Compute a mask without a branch, use it to force the index to 0 when out of range (so even a mispredicted path can't load out of bounds), load, and AND the loaded value with the mask.
```asm starter
    .intel_syntax noprefix
    .text
    .globl safe_load
safe_load:
    cmp rdx, rsi
    sbb rax, rax
    not rax
    and rdx, rax
    mov rdx, qword ptr [rdi + rdx*8]
    and rax, rdx
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl safe_load
safe_load:
    cmp rdx, rsi                       # CF = 1 exactly when i < n (unsigned)
    sbb rax, rax                       # rax = -CF: all ones if in range, else 0
    and rdx, rax                       # out of range: index forced to 0
    mov rdx, qword ptr [rdi + rdx*8]   # always an in-bounds address (n >= 1)
    and rax, rdx                       # out of range: result forced to 0
    ret
```
```c tests
long safe_load(const long *arr, long n, long i);
int main(void) {
    long a[5] = {10, 20, 30, 40, 999};
    CHECK_INT(safe_load(a, 4, 0), 10);
    CHECK_INT(safe_load(a, 4, 3), 40);
    CHECK_INT(safe_load(a, 4, 4), 0);
    CHECK_INT(safe_load(a, 4, -1), 0);
    CHECK_INT(safe_load(a, 4, 1000000000), 0);
    return CM_DONE();
}
```
- **L5–L6** `cmp` computes i − n; as unsigned, it borrows (CF = 1) exactly when i < n, which also rejects negative i (huge as unsigned). `sbb rax, rax` computes rax − rax − CF = −CF: a mask from the flag with no branch, so the processor can't speculate past it.
- **L7–L8** The masked index is i when valid and 0 otherwise; the load address is always inside the array (the function assumes n ≥ 1). The starter inverted the mask with `not`, so valid indices became 0 and invalid ones were used unchanged: `safe_load(a, 4, 3)` returned 0, and out-of-range indices read outside the array.
- **L9** The result is also masked, so an out-of-range request returns 0.
:::

## 24.8 ARM64 and RISC-V

ARM64 code uses `csel`, `csetm` (set mask) and `cneg` for constant-time selection, PAC (`paciasp`/`autiasp`, or `pacibsp`/`autibsp`) and BTI landing pads (`bti c`) in hardened builds, and `csdb` (a speculation barrier) after masked bounds checks. RISC-V code builds masks from `sltu` and `neg`; the Zkt extension guarantees that a listed set of instructions takes data-independent time, and the Zicond extension adds `czero.eqz`/`czero.nez` for branch-free selection.

:::exercise ARM64: constant-time equality of two words
Write `long ct_eq64(unsigned long a, unsigned long b)` in ARM64 returning 1 if a == b and 0 otherwise, without branches: compare and use `cset`.
```arm64 starter
    .text
    .globl ct_eq64
ct_eq64:
    eor x0, x0, x1
    ret
```
```arm64 solution
    .text
    .globl ct_eq64
ct_eq64:
    cmp x0, x1
    cset x0, eq                // 1 if equal, else 0: no branch
    ret
```
```c tests
long ct_eq64(unsigned long a, unsigned long b);
int main(void) {
    CHECK_INT(ct_eq64(5, 5), 1);
    CHECK_INT(ct_eq64(5, 6), 0);
    CHECK_INT(ct_eq64(0, 0x8000000000000000UL), 0);
    CHECK_INT(ct_eq64(-1UL, -1UL), 1);
    return CM_DONE();
}
```
- **L4–L5** `cmp` sets the flags and `cset` materialises the "equal" condition as 0 or 1; both execute in fixed time. The starter returned `a ^ b`, which is 0 when equal and nonzero otherwise: useful as an intermediate, but not the required 0/1 result.
- `csetm x0, eq` would give an all-ones mask instead, ready for AND-based selection.
:::

:::exercise RISC-V: branch-free select
Write `ct_select(bit, a, b)` in RISC-V returning `a` if `bit` (in `a0`) is 1 and `b` if it's 0, with masks: mask = −bit.
```riscv starter
    .globl ct_select
    .text
ct_select:
    addi t0, a0, -1
    and t1, a1, t0
    not t0, t0
    and t2, a2, t0
    or a0, t1, t2
    ret
```
```riscv solution
    .globl ct_select
    .text
ct_select:
    neg t0, a0                 # mask = -bit
    and t1, a1, t0             # a & mask
    not t0, t0
    and t2, a2, t0             # b & ~mask
    or a0, t1, t2
    ret
```
```riscv tests
    .globl tests
    .text
tests:
    addi sp, sp, -16
    sd ra, 8(sp)
    li a0, 1
    li a1, 111
    li a2, 222
    call ct_select
    CHECK_EQ a0, 111, "bit 1 selects a"
    li a0, 0
    li a1, 111
    li a2, 222
    call ct_select
    CHECK_EQ a0, 222, "bit 0 selects b"
    ld ra, 8(sp)
    addi sp, sp, 16
    ret
```
- **L4** `neg` (a pseudo-instruction for `sub t0, zero, a0`) builds the mask. The starter's `addi t0, a0, -1` built the inverted mask and selected the wrong operand.
- **L5–L8** Both operands are combined unconditionally. With Zicond, `czero.eqz`/`czero.nez` plus an `or` do the same in three instructions.
:::

:::quiz multi
Which code patterns can leak a secret through timing or cache state?
- [x] `if (secret_byte == guess[i]) …` in a loop that stops at the first mismatch
- [x] `y = sbox[secret_byte]` with a 256-byte table
- [x] `q = x / secret` with a variable-latency divider
- [ ] `y = a ^ secret` with plain XOR
> Early exits, secret-indexed loads and variable-time instructions all make timing depend on the secret. XOR has a fixed latency on all mainstream processors.
:::

:::quiz single
A hand-written assembly file lacks the `.note.GNU-stack` section. What happens when it's linked into a program?
- [ ] the link fails
- [x] the linker marks the program as needing an executable stack, disabling NX for the stack (recent linkers also warn)
- [ ] the program runs without a stack
- [ ] nothing at all
> The absence of the note is interpreted as "may need an executable stack" for compatibility with old code. Always add `.section .note.GNU-stack,"",@progbits`.
:::

## 24.9 Checks that can't be tricked

Many security holes are not missing checks but *wrong* ones. Suppose a file says "there are `len` bytes of data at offset `off`", and your buffer has `size` bytes. The obvious test is

```asm norun
    lea rax, [rdi + rsi]        # off + len
    cmp rax, rdx                # <= size ?
    ja reject
```

Now an attacker writes `off` = 16 and `len` = 2⁶⁴ − 8. The sum wraps around to 8, the check passes, and the copy that follows runs far beyond the buffer.

There are two sound ways to do it:

- **Look at the carry.** Use a real `add`, and reject if CF is set.
- **Rearrange so that nothing can wrap.** First `off <= size`. Then `len <= size − off`, where the subtraction is safe because of the first test.

Three rules cover most cases:

1. Treat sizes and offsets as **unsigned** (`ja`, `jb`). With `jg`, a "negative" length slips through.
2. Never add numbers from outside without looking at the carry.
3. Check, then use **the same copy** of the value. If you load it from shared memory a second time, someone may have changed it in between.

:::exercise Is the range inside the buffer?
Write `int range_ok(unsigned long off, unsigned long len, unsigned long size)` in x86-64: return 1 if the bytes `off` … `off + len − 1` all lie inside a buffer of `size` bytes, otherwise 0. An empty range at the very end (`off` = `size`, `len` = 0) is allowed.
:::hint
`sub rdx, rdi` sets the carry flag if `off > size`. Otherwise `rdx` now holds the space that is left.
:::
```asm starter
    .intel_syntax noprefix
    .text
    .globl range_ok
range_ok:
    add rdi, rsi
    xor eax, eax
    cmp rdi, rdx
    setbe al
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl range_ok
range_ok:
    xor eax, eax            # first assume "no"
    sub rdx, rdi            # the space after off
    jb 1f                   # borrowed: off > size
    cmp rsi, rdx
    setbe al                # does len fit into that space?
1:  ret
```
```c tests
int range_ok(unsigned long off, unsigned long len, unsigned long size);
int main(void) {
    CHECK_INT(range_ok(0, 100, 100), 1);
    CHECK_INT(range_ok(50, 50, 100), 1);
    CHECK_INT(range_ok(50, 51, 100), 0);
    CHECK_INT(range_ok(100, 0, 100), 1);
    CHECK_INT(range_ok(101, 0, 100), 0);
    CHECK_INT(range_ok(16, -8UL, 100), 0);
    CHECK_INT(range_ok(-8UL, 16, 100), 0);
    CHECK_INT(range_ok(0, 0, 0), 1);
    return CM_DONE();
}
```
- **L5** The safe default is "reject", and it is set before the flags matter.
- **L6–L7** `size − off` with the borrow checked. From here on, `rdx` is an honest number.
- **L8–L9** Nothing is added, so nothing can wrap. The starter's sum wrapped to 8 and accepted a range of almost 2⁶⁴ bytes.
:::

## 24.10 A review list for assembly that handles outside data

Go through this list before hand-written assembly meets data from a file or a network. Each line corresponds to a mistake that has really happened.

- **Lengths.** Is every length checked, as an unsigned number, before the first access? What happens for 0?
- **Reading ahead.** Can a 16- or 32-byte load run past the end into an unmapped page?
- **Registers.** Are the callee-saved ones restored on *every* exit, including the error exits?
- **Stack marking.** Does the file end with `.section .note.GNU-stack,"",@progbits`? Without it, the linker may make the whole program's stack executable.
- **Landing pads.** With CET or BTI, do functions that are called through pointers start with `endbr64` or `bti c`?
- **Secrets.** Do any branches, memory addresses or divisions depend on secret values? Are the secrets wiped at the end?
- **Tests.** Is there a plain C version to compare with, on random inputs and on the edge cases?

:::quiz single
You link one assembly file without a `.note.GNU-stack` section into a large C program. What is the risk?
- [ ] The program won't link
- [ ] Only that file runs without protection
- [x] The stack of the *whole program* may become executable
- [ ] The assembly functions become slower
> The linker combines the markings of all the files. One file that doesn't say "I need no executable stack" can weaken the protection for everything. Newer linkers print a warning, and it is easy to miss.
:::

## This module on one page

- **Canary**: detects an overflow before the return. **NX**: data can't run. **ASLR**: addresses can't be guessed. **CET/PAC/BTI**: jumps and returns must go where they should.
- Always add `.section .note.GNU-stack,"",@progbits`.
- Check ranges without adding: `off <= size`, then `len <= size − off`.
- Constant time means: no secret decides a branch, an address, or an instruction with variable speed.
- Compare secrets by collecting XOR differences with OR, and decide once at the end.
- Wipe secrets with a function that the compiler can't remove.

**Common mistakes**

| Mistake | Remedy |
|---|---|
| `memcmp` on passwords or tags | it stops at the first difference: use a constant-time comparison |
| A table lookup with a secret index | the cache reveals the index: read the whole table, or calculate |
| `cmp off + len, size` | rearrange, or test the carry |
| Testing security by trying | absence of a crash proves nothing: review, and test edge cases |

## Challenge questions

1. **Canary placement.** Why does gcc place the canary *above* the local buffer (at a higher address) rather than below it?

:::answer Answer
Stack buffers usually overflow upwards: `strcpy`, `memcpy` and loops write from lower to higher addresses, towards the saved registers and the return address of the current frame (the stack grows down, so older frames are at higher addresses). The canary must lie between the buffer and what it protects, so on the path an overflow takes. Compilers also reorder locals so that arrays sit above scalars and pointers (closest to the canary), so an overflow can't silently change a pointer before the canary check runs.
:::

2. **Is `cmov` constant-time?** A colleague says "just use `cmov`; it's constant time". When is that true, and what could still go wrong?

:::answer Answer
On current x86 cores `cmov` reads both sources and the flags and takes the same time whatever the condition, so the instruction itself is fine. Problems arise around it: the compiler may not emit it (C code with a ternary can become a branch, and future compiler versions may change), a `cmov` with a memory source whose address depends on the secret still leaks through the cache, and the values being selected may themselves have been computed with variable-time operations. Constant-time code must be checked in the final binary (tools such as `ctgrind`/Valgrind memcheck with secrets marked undefined, or dudect-style timing tests like the project) for each compiler version and target.
:::

3. **Why mask the result too?** In `safe_load`, the index is already forced to 0 when out of range. Why also AND the loaded value with the mask?

:::answer Answer
Masking the index makes the *address* safe (always in bounds, even under speculation), but for an out-of-range request it loads `arr[0]`, a real element. The function's contract says to return 0 for invalid indices, and returning `arr[0]` could leak that element to a caller who passed a bad index. ANDing with the same mask turns the result into 0 for invalid indices without a branch, keeping the whole function free of data-dependent control flow.
:::

## Plan your project: a timing-leak lab

Show, by measurement, why comparisons of secret data (passwords, MAC tags) must be constant-time.

**Design**

- `leaky_eq(a, b, n)`: the obvious byte-by-byte comparison that returns at the first difference.
- `ct_eq(a, b, n)`: the constant-time version from 24.5.
- A C driver holds a 64-byte "secret" and builds guesses whose first difference is at position 0, 16, 32, 48, or nowhere (64). For each guess it times each function 2 001 times with `rdtscp` and reports the **median** (robust against interrupts).
- Both functions must agree on the results.

**Milestones**: (1) the two functions with correctness tests; (2) a timing loop for one guess; (3) the table over positions; (4) interpret the numbers.

**Extensions**: recover a secret byte by byte through the timing difference alone, against your own leaky function, to see how little a real attacker needs (and why remote attacks average thousands of measurements); add `lfence` and observe; test with dudect's statistical method.

:::answer Full solution with line-by-line explanation
```asm norun
    .intel_syntax noprefix
    .section .note.GNU-stack,"",@progbits
    .text

# int leaky_eq(const unsigned char *a, const unsigned char *b, long n)
# returns 1 if equal; stops at the first difference (time depends on the data)
    .globl leaky_eq
leaky_eq:
    xor ecx, ecx
1:  cmp rcx, rdx
    jae 3f                         # all n bytes equal
    movzx eax, byte ptr [rdi + rcx]
    cmp al, byte ptr [rsi + rcx]
    jne 2f                         # early exit: leaks the position of the difference
    inc rcx
    jmp 1b
2:  xor eax, eax
    ret
3:  mov eax, 1
    ret

# int ct_eq(const unsigned char *a, const unsigned char *b, long n)
# returns 1 if equal; always reads all n bytes, no data-dependent branch
    .globl ct_eq
ct_eq:
    xor eax, eax                   # accumulated differences
    xor ecx, ecx
1:  cmp rcx, rdx                   # the loop branch depends only on n
    jae 2f
    movzx r8d, byte ptr [rdi + rcx]
    xor r8b, byte ptr [rsi + rcx]  # nonzero where the bytes differ
    or eax, r8d                    # remember any difference
    inc rcx
    jmp 1b
2:  sub eax, 1                     # 0 -> -1 (borrow), 1..255 -> 0..254
    shr eax, 31                    # top bit: 1 only if there was no difference
    ret
```

- **L2** Non-executable stack note.
- **L5–L20** `leaky_eq`: compares bytes in order and jumps out at the first mismatch (L14), so the number of loop iterations, and the time, equals the length of the matching prefix.
- **L22–L37** `ct_eq`: the loop runs exactly `n` times whatever the data; the XOR/OR accumulation (L31–L32) and the final arithmetic (L35–L36) contain no data-dependent branch.

The driver:

```c norun
#include <stdio.h>
#include <string.h>
#include <x86intrin.h>

int leaky_eq(const unsigned char *a, const unsigned char *b, long n);
int ct_eq(const unsigned char *a, const unsigned char *b, long n);

#define N 64

/* median of 2001 timings of f(secret, guess) */
static unsigned long timeit(int (*f)(const unsigned char *, const unsigned char *, long),
                            const unsigned char *s, const unsigned char *g) {
    static unsigned long t[2001];
    for (int r = 0; r < 2001; r++) {
        unsigned aux;
        unsigned long t0 = __rdtscp(&aux);
        volatile int x = f(s, g, N);
        unsigned long t1 = __rdtscp(&aux);
        (void)x;
        t[r] = t1 - t0;
    }
    for (int i = 1; i < 2001; i++) {               /* insertion sort: fine for a lab */
        unsigned long v = t[i]; int j = i - 1;
        while (j >= 0 && t[j] > v) { t[j + 1] = t[j]; j--; }
        t[j + 1] = v;
    }
    return t[1000];
}

int main(void) {
    unsigned char secret[N], guess[N];
    for (int i = 0; i < N; i++) secret[i] = (unsigned char)(i * 37 + 11);
    printf("matching prefix   leaky (ticks)   constant-time (ticks)\n");
    for (int k = 0; k <= N; k += 16) {
        memcpy(guess, secret, N);
        if (k < N) guess[k] ^= 1;                      /* first difference at position k */
        printf("%9d %15lu %18lu\n", k, timeit(leaky_eq, secret, guess), timeit(ct_eq, secret, guess));
    }
    memcpy(guess, secret, N);
    printf("results: leaky %d, ct %d (equal); ", leaky_eq(secret, guess, N), ct_eq(secret, guess, N));
    guess[5] ^= 0x80;
    printf("leaky %d, ct %d (different)\n", leaky_eq(secret, guess, N), ct_eq(secret, guess, N));
    return 0;
}
```

Output on the test machine (two runs; TSC ticks, median of 2 001 measurements including the `rdtscp` overhead):

```text
matching prefix   leaky (ticks)   constant-time (ticks)
        0              50                102
       16              68                100
       32              76                100
       48              94                102
       64             114                102
results: leaky 1, ct 1 (equal); leaky 0, ct 0 (different)
matching prefix   leaky (ticks)   constant-time (ticks)
        0              52                102
       16              70                102
       32              76                102
       48              90                102
       64             108                100
results: leaky 1, ct 1 (equal); leaky 0, ct 0 (different)
```

The leaky comparison's time grows steadily with the length of the matching prefix, about 1 tick per matching byte: an observer who can time it learns how many leading bytes of a guess are right, and can recover the secret one byte at a time with 256 guesses per byte instead of 256⁶⁴ guesses in total. The constant-time version takes the same ~100 ticks for every guess (within ±2 ticks of noise), so its timing reveals nothing about where the difference is. It's slower than the leaky version for early mismatches, and that cost is the price of not leaking. Both return the same results.
:::

## Five books, one chapter

:::merge
all: Never trust a length, protect the return address, and don't let secrets decide the timing.
csapp | shows what an overflow does to the stack, and the three standard answers: canaries, random addresses, non-executable memory.
armsmith | shows the same weakness on ARM64 and how to prevent it.
differ: Both explain the problem with a deliberate overflow. This course describes the defences, the checks that prevent it (section 24.9) and constant-time code, which neither of them covers.
:::

**Further reading on this topic**

:::books
andriesse | Chapter 1 and the parts on instrumentation | Tools that analyse and harden programs
ostep | Chapters 13 to 16 | Memory protection from the point of view of the system
agner | Manual 5 | The details of the ABI that protections rely on
:::
