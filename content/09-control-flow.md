---
title: "Control Flow: Branches, Loops and Switches"
part: Part II · x86-64 Core
focus: ★★★ Core
time: 11 h
summary: Turning decisions and repetition into jumps. Unconditional and conditional jumps and how they're encoded; translating if/else, &&, || and the ternary operator; the three loop shapes (while, do-while, and the rotated loop compilers prefer) and counting down to zero; switch statements as compare chains, binary searches and jump tables with relative offsets; branch-free code with setcc, cmov and arithmetic, and when it pays; branch prediction and its cost; the loop and jrcxz instructions and why compilers avoid them; ARM64 control flow (b.cond, cbz, tbz, csel, cset, csinc) and RISC-V branches (two-register compares, slt). Project - a branch-prediction lab that measures the same loop on predictable and random data, with a branchy and a branch-free kernel.
tag: Build every if, loop and switch from one simple tool: the jump.
first: 1,2,3,4,9
---

High-level languages have `if`, `while`, `for`, `switch`, `&&` and `?:`. Assembly has one idea: **jump**, either always or when a condition holds. Every control structure is a pattern of jumps, and once you know the patterns you can write them quickly and recognise them instantly in compiler output.

:::start
plain: A program is read from top to bottom, like a recipe. A jump says "now continue at step 4". With "if the pan is hot, go to step 7", you can build any decision and any repetition. High-level languages hide these jumps, and here you place them yourself.
can: translate `if`, `while`, `for` and `switch` into jumps without thinking hard
can: convince yourself that a loop is correct before you run it
can: tell when a branch is expensive and what to use instead
words: label, flags, condition code, jump table, branch prediction, misprediction, branch-free, loop invariant, basic block
:::

## 9.1 Jumps

| Instruction | Effect |
|---|---|
| `jmp label` | always jump (direct) |
| `jmp rax` / `jmp qword ptr [rax]` | indirect jump to the address in a register or in memory |
| `j`*cc* `label` | jump if the condition holds (Module 7's table: `je`, `jne`, `jl`, `jb`, …) |
| `call` / `ret` | jump and remember / return (Module 10) |

A direct jump stores the **distance** to the target relative to the next instruction: a 1-byte offset (−128 to 127, "short jump", 2 bytes in total) or a 4-byte offset (±2 GiB). The assembler picks the short form when it can. Because offsets are relative, code can be moved anywhere in memory without changing its jumps.

Conditional jumps only test flags, so a condition is always computed by a preceding `cmp`, `test` or arithmetic instruction. Modern x86 cores even **fuse** a `cmp`/`test` (or `add`, `sub`, `and`, `inc`, `dec`) with the following `j`*cc* into a single micro-operation, so keep them adjacent.

:::quiz multi
Which statements about x86-64 jumps are true?
- [x] A direct jump stores the distance to its target, relative to the next instruction
- [x] A jump within −128 to +127 bytes can be encoded in 2 bytes
- [ ] Conditional jumps compare two registers themselves
- [x] `cmp` followed directly by `jl` can be fused into one micro-operation on modern cores
- [ ] Moving a function to another address requires patching all its internal jumps
> Conditional jumps only read the flags; the comparison is a separate instruction (macro-fused with the jump when adjacent). Relative offsets make code position-independent: internal jumps never need patching.
:::

## 9.2 if / else

The general pattern jumps *around* the code that shouldn't run, so the condition is usually inverted:

```c norun
if (a < b) x = 1; else x = 2;
```

```asm norun
    cmp rdi, rsi           # a < b ?
    jge .Lelse             # inverted: if a >= b, skip the "then" part
    mov eax, 1             # then
    jmp .Lend
.Lelse:
    mov eax, 2             # else
.Lend:
```

Compound conditions use **short-circuit evaluation**, which in assembly is just more jumps:

- `if (a > 0 && b > 0)`: `test rdi, rdi` / `jle .Lskip` / `test rsi, rsi` / `jle .Lskip` / then-part.
- `if (a == 0 || b == 0)`: `test rdi, rdi` / `je .Lthen` / `test rsi, rsi` / `jne .Lskip` / `.Lthen:` then-part.

Range checks fold into a single unsigned comparison: `if (lo <= x && x <= hi)` becomes `x − lo ≤ hi − lo` as unsigned (Module 2's `to_upper`).

:::quiz single
Which code implements `if (x != 0 && y > 5) z = 1;` correctly (with `x` in `rdi`, `y` in `rsi`)?
- [x] `test rdi, rdi` / `je .Lskip` / `cmp rsi, 5` / `jle .Lskip` / `mov eax, 1` / `.Lskip:`
- [ ] `test rdi, rdi` / `jne .Lskip` / `cmp rsi, 5` / `jg .Lskip` / `mov eax, 1` / `.Lskip:`
- [ ] `cmp rsi, 5` / `jle .Lskip` / `test rdi, rdi` / `jne .Lskip` / `mov eax, 1` / `.Lskip:`
- [ ] `test rdi, rdi` / `je .Lskip` / `cmp rsi, 5` / `jl .Lskip` / `mov eax, 1` / `.Lskip:`
> Each part jumps to the end when *it* fails: `x == 0` skips, then `y <= 5` skips. The second option inverts both tests; the third jumps away when `x != 0`; the fourth sets `z` for `y == 5`.
:::

:::quiz single
How do you implement `if (x < 0 || x > 99) error();` with one comparison and one jump (`x` in `rdi`, signed)?
- [ ] `cmp rdi, 99` / `jg error`
- [x] `cmp rdi, 99` / `ja error`
- [ ] `test rdi, rdi` / `js error`
- [ ] `cmp rdi, 0` / `jb error`
> Viewed as unsigned, negative values are huge, so a single unsigned "above 99" test catches both `x < 0` and `x > 99`: the range check of section 9.2 with `lo = 0`.
:::

## 9.3 Loops

There are three loop shapes:

```asm norun
# while (i < n) { body; i++; }        -- test at the top: 2 jumps per iteration
.Ltop:
    cmp rcx, rsi
    jge .Ldone
    ...body...
    inc rcx
    jmp .Ltop
.Ldone:

# do { body; i++; } while (i < n);    -- test at the bottom: 1 jump per iteration, body runs at least once
.Ltop:
    ...body...
    inc rcx
    cmp rcx, rsi
    jl .Ltop

# rotated while: a guard, then a do-while   -- what compilers emit for for/while loops
    cmp rcx, rsi
    jge .Ldone          # skip the loop entirely if it would run 0 times
.Ltop:
    ...body...
    inc rcx
    cmp rcx, rsi
    jl .Ltop
.Ldone:
```

The rotated form executes one conditional branch per iteration instead of a conditional plus an unconditional one, and its loop branch is taken every time except the last, which the predictor learns perfectly. When the index isn't needed in the body, **count down to zero**: `dec rcx` / `jnz .Ltop` sets ZF for free and needs no `cmp`.

:::trace A rotated loop: sum the integers from n down to 1
@ rdi=4
    .intel_syntax noprefix
    .globl main
main:
    xor eax, eax          # sum = 0
    mov rcx, rdi          # counter = n
    test rcx, rcx
    jle .Ldone            # guard: n <= 0 runs zero iterations
.Ltop:
    add rax, rcx          # sum += counter
    dec rcx               # counter-- (sets ZF when it reaches 0)
    jnz .Ltop             # one branch per iteration
.Ldone:
    ret
:::

:::quiz single
For a loop that runs n = 1000 times, how many branch instructions execute with the rotated form and with the "while" form?
- [ ] 1000 and 1000
- [x] about 1001 (one guard plus 1000 loop branches) and about 2001
- [ ] 1 and 1000
- [ ] 1000 and 3000
> The while form executes a conditional jump at the top of every iteration (1001 times, including the final exit) plus the unconditional `jmp` at the bottom (1000 times). The rotated form has the guard plus one conditional branch per iteration.
:::

:::exercise Euclid's algorithm
Write `unsigned long gcd(unsigned long a, unsigned long b)` in x86-64 using Euclid's algorithm: while `b ≠ 0`: `(a, b) = (b, a mod b)`; return `a`. Use `div` for the remainder (and clear `rdx` before it).
```asm starter
    .intel_syntax noprefix
    .text
    .globl gcd
gcd:
    mov rax, rdi
1:  xor edx, edx
    div rsi
    mov rax, rsi
    mov rsi, rdx
    test rsi, rsi
    jnz 1b
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl gcd
gcd:
    mov rax, rdi           # rax = a
    test rsi, rsi
    jz 2f                  # b == 0: the answer is a
1:  xor edx, edx           # rdx:rax = a
    div rsi                # rdx = a mod b
    mov rax, rsi           # a = b
    mov rsi, rdx           # b = a mod b
    test rsi, rsi
    jnz 1b                 # while b != 0
2:  ret
```
```c tests
unsigned long gcd(unsigned long a, unsigned long b);
int main(void) {
    CHECK_UINT(gcd(48, 18), 6);
    CHECK_UINT(gcd(18, 48), 6);
    CHECK_UINT(gcd(17, 5), 1);
    CHECK_UINT(gcd(0, 7), 7);
    CHECK_UINT(gcd(7, 0), 7);
    CHECK_UINT(gcd(1000000007UL * 3, 1000000007UL * 5), 1000000007UL);
    return CM_DONE();
}
```
- **L5–L7** The guard of the rotated loop. Without it, `gcd(7, 0)` divides by zero: the starter's do-while form crashed with SIGFPE on that test.
- **L8–L9** `div rsi` divides `rdx:rax` by `b`; clearing `rdx` first is mandatory (Module 7). The remainder lands in `rdx`.
- **L10–L11** The simultaneous assignment `(a, b) = (b, a mod b)` as two moves: the old `b` is still in `rsi` when it's copied, and the remainder is safe in `rdx`.
- **L12–L13** Loop while `b ≠ 0`. When it exits, `rax` holds `a`, the result.
- Euclid's algorithm needs at most about 1.44 log₂(min(a, b)) iterations. Division is slow, so `gcd` in performance-critical code uses the *binary* GCD (subtractions, shifts and `tzcnt`), which avoids `div` entirely.
:::

## 9.4 switch: compare chains and jump tables

A `switch` with a few cases compiles to a chain of compares; with many sparse cases, to a binary search of compares; with dense cases, to a **jump table**: an array of code addresses indexed by the case value. gcc -O2 compiles a six-case `switch (op)` like this:

```text
f:
        cmp     rdi, 5
        ja      .L10                         # out of range (unsigned!): default
        lea     rcx, .L4[rip]                # address of the table
        movsx   rax, DWORD PTR [rcx+rdi*4]   # load a 32-bit offset
        add     rax, rcx                     # table address + offset = target
        jmp     rax                          # indirect jump
        .section .rodata
.L4:
        .long   .L9-.L4                      # case 0
        .long   .L8-.L4                      # case 1
        ...
```

Three details:

- One **unsigned** comparison `cmp rdi, 5` / `ja default` rejects both values above 5 and negative values (which become huge unsigned numbers).
- The table stores **32-bit offsets relative to the table**, not 64-bit addresses. That keeps the table small and position-independent: absolute addresses would need relocations at load time in a PIE.
- `jmp rax` is an **indirect jump**: its target is predicted by the branch target buffer, which works well when the same case repeats.

:::exercise A jump table
Write `long dispatch(long op, long a, long b)` in x86-64 with a jump table: op 0 → `a + b`, 1 → `a − b`, 2 → `a * b`, 3 → `a & b`, 4 → `a | b`; any other `op` (including negative ones) → 0. Use the relative-offset table shown above.
```asm starter
    .intel_syntax noprefix
    .text
    .globl dispatch
dispatch:
    cmp rdi, 4
    jg .Ldefault
    lea rcx, [rip + .Ltable]
    movsxd rax, dword ptr [rcx + rdi*4]
    add rax, rcx
    jmp rax
.Lcase0:
    lea rax, [rsi + rdx]
    ret
.Lcase1:
    mov rax, rsi
    sub rax, rdx
    ret
.Lcase2:
    mov rax, rsi
    imul rax, rdx
    ret
.Lcase3:
    mov rax, rsi
    and rax, rdx
    ret
.Lcase4:
    mov rax, rsi
    or rax, rdx
    ret
.Ldefault:
    xor eax, eax
    ret
    .section .rodata
    .balign 4
.Ltable:
    .long .Lcase0 - .Ltable
    .long .Lcase0 - .Ltable
    .long .Lcase2 - .Ltable
    .long .Lcase3 - .Ltable
    .long .Lcase4 - .Ltable
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl dispatch
dispatch:
    cmp rdi, 4
    ja .Ldefault                         # unsigned: also catches negative op
    lea rcx, [rip + .Ltable]
    movsxd rax, dword ptr [rcx + rdi*4]  # offset of the case from the table
    add rax, rcx                         # absolute target address
    jmp rax
.Lcase0:
    lea rax, [rsi + rdx]
    ret
.Lcase1:
    mov rax, rsi
    sub rax, rdx
    ret
.Lcase2:
    mov rax, rsi
    imul rax, rdx
    ret
.Lcase3:
    mov rax, rsi
    and rax, rdx
    ret
.Lcase4:
    mov rax, rsi
    or rax, rdx
    ret
.Ldefault:
    xor eax, eax
    ret
    .section .rodata
    .balign 4
.Ltable:
    .long .Lcase0 - .Ltable
    .long .Lcase1 - .Ltable
    .long .Lcase2 - .Ltable
    .long .Lcase3 - .Ltable
    .long .Lcase4 - .Ltable
```
```c tests
long dispatch(long op, long a, long b);
int main(void) {
    CHECK_INT(dispatch(0, 6, 3), 9);
    CHECK_INT(dispatch(1, 6, 3), 3);
    CHECK_INT(dispatch(2, 6, 3), 18);
    CHECK_INT(dispatch(3, 6, 3), 2);
    CHECK_INT(dispatch(4, 6, 3), 7);
    CHECK_INT(dispatch(5, 6, 3), 0);
    CHECK_INT(dispatch(-1, 6, 3), 0);
    CHECK_INT(dispatch(1000000, 6, 3), 0);
    return CM_DONE();
}
```
- **L5–L6** Range check with an **unsigned** condition. The starter used the signed `jg`, so `op = −1` passed the check and indexed the table at offset −4: a jump to a garbage address and a crash.
- **L7–L10** The jump: load the 32-bit offset for case `op`, sign-extend it (`movsxd`), add the table's address, and jump there.
- **L11–L32** The five cases and the default, each ending in its own `ret` (in a real `switch` they would jump to common code after the switch instead).
- **L35–L40** The table: each entry is the distance from the table to a case label, computed by the assembler and linker. The starter's table had a copy-paste error: entry 1 pointed to case 0, so `dispatch(1, 6, 3)` returned 9.
:::

:::quiz single
In a jump table of 32-bit offsets relative to the table, why does gcc use `movsx rax, dword ptr [rcx + rdi*4]` rather than `mov eax, dword ptr [rcx + rdi*4]`?
- [ ] `mov` can't load from a scaled address
- [x] The offsets can be negative (a case placed before the table in memory), so they must be sign-extended before being added to a 64-bit address
- [ ] `movsx` is faster
- [ ] The table holds 64-bit values
> The case labels and the table are in different sections, and their relative order is up to the linker; an offset can be negative. `mov eax, …` would zero-extend a negative offset into a huge positive one.
:::

## 9.5 Branch-free code: setcc, cmov and arithmetic

A conditional branch is cheap when predicted correctly and costs about 15–20 cycles when mispredicted (Module 3). When a condition is essentially random, it's often faster to compute both outcomes and **select** one without branching:

- **`set`*cc* `r8`**: store 0 or 1 according to a condition (`setl al`, then `movzx eax, al`).
- **`cmov`*cc* `dst, src`**: copy `src` into `dst` if the condition holds. The source can be memory (but the load always happens, even if the move doesn't: it can fault). There's no immediate form.
- **Arithmetic with masks**: `sbb reg, reg` (all ones from CF), `neg` + `sbb`, `sar 63` for a sign mask (Module 8's branch-free `min`).

```asm norun
    # x = (a < b) ? c : d      with a, b, c, d in rdi, rsi, rdx, rcx
    mov rax, rdx           # rax = c, the value if a < b
    cmp rdi, rsi
    cmovge rax, rcx        # if a >= b, take d instead
```

Branch-free code isn't automatically faster: it always pays for both paths, and `cmov` creates a data dependency where a well-predicted branch creates none (the core speculates past it). Rules of thumb: use branches when the condition is predictable (loop bounds, rare errors), `cmov`/`set`*cc* when it depends on random data and both sides are cheap. Measure: the project of this module does exactly that.

:::quiz multi
Which statements about `cmov` are true?
- [x] `cmovl rax, rbx` copies `rbx` into `rax` only if SF ≠ OF
- [ ] `cmovl rax, 5` is valid
- [x] `cmovz rax, qword ptr [rdi]` reads memory even when ZF = 0
- [x] A 32-bit `cmov` (`cmovl eax, ebx`) zeroes the upper half of `rax` even when the move doesn't happen
- [ ] `cmov` is always faster than a branch
> There's no immediate form: load the constant into a register first. The memory operand is always read, so `cmov` can't guard a null-pointer dereference. And a 32-bit `cmov` always writes its destination (with either the old or the new value), so the zero-extension rule applies.
:::

:::exercise Clamp without branches
Write `long clamp(long x, long lo, long hi)` in x86-64 returning `lo` if `x < lo`, `hi` if `x > hi`, else `x` (assume `lo ≤ hi`). Use `cmp` and `cmov`, no jumps.
```asm starter
    .intel_syntax noprefix
    .text
    .globl clamp
clamp:
    mov rax, rdi
    cmp rax, rsi
    cmovb rax, rsi
    cmp rax, rdx
    cmova rax, rdx
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl clamp
clamp:
    mov rax, rdi           # result = x
    cmp rax, rsi
    cmovl rax, rsi         # if x < lo (signed): result = lo
    cmp rax, rdx
    cmovg rax, rdx         # if result > hi (signed): result = hi
    ret
```
```c tests
long clamp(long x, long lo, long hi);
int main(void) {
    CHECK_INT(clamp(5, 0, 10), 5);
    CHECK_INT(clamp(-3, 0, 10), 0);
    CHECK_INT(clamp(42, 0, 10), 10);
    CHECK_INT(clamp(-50, -20, -10), -20);
    CHECK_INT(clamp(-15, -20, -10), -15);
    CHECK_INT(clamp(0, -20, -10), -10);
    return CM_DONE();
}
```
- **L5–L7** Start with `x`; if `x < lo`, replace it with `lo`.
- **L8–L9** Then if the result exceeds `hi`, replace it with `hi`.
- The starter used the unsigned conditions `cmovb`/`cmova`: with negative bounds, −50 compared as a huge unsigned number, so `clamp(-50, -20, -10)` returned −10. Signed data needs `l`/`g`, unsigned data `b`/`a`: the most common bug in hand-written comparisons.
:::

:::exercise Count without branching
Write `long count_less(const long *a, long n, long t)` in x86-64: return how many of the `n` elements are less than `t` (signed). Use `setl` (or `adc` with a carry from an unsigned trick) inside the loop instead of a conditional jump around an increment.
```asm starter
    .intel_syntax noprefix
    .text
    .globl count_less
count_less:
    xor eax, eax
    test rsi, rsi
    jle 2f
    xor ecx, ecx
1:  cmp qword ptr [rdi + rcx*8], rdx
    setg r8b
    add rax, r8
    inc rcx
    cmp rcx, rsi
    jl 1b
2:  ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl count_less
count_less:
    xor eax, eax                      # count = 0
    test rsi, rsi
    jle 2f                            # n <= 0
    xor ecx, ecx                      # i = 0
1:  xor r8d, r8d                      # clear the whole register BEFORE the compare
    cmp qword ptr [rdi + rcx*8], rdx  # a[i] vs t
    setl r8b                          # r8 = (a[i] < t)
    add rax, r8                       # count += 0 or 1
    inc rcx
    cmp rcx, rsi
    jl 1b
2:  ret
```
```c tests
long count_less(const long *a, long n, long t);
int main(void) {
    long a[8] = {5, -3, 10, 7, 0, -100, 7, 8};
    CHECK_INT(count_less(a, 8, 7), 4);
    CHECK_INT(count_less(a, 8, 100), 8);
    CHECK_INT(count_less(a, 8, -100), 0);
    CHECK_INT(count_less(a, 0, 5), 0);
    CHECK_INT(count_less(a, 3, 6), 2);
    return CM_DONE();
}
```
- **L5–L8** Zero the count, skip everything if `n ≤ 0`, start at `i = 0`.
- **L9** `setl` writes only the low byte of `r8`, so the rest of the register must be zero for `add rax, r8` to add 0 or 1. The zeroing must come *before* the `cmp` because `xor` changes the flags. The starter never cleared `r8`: its upper bytes held whatever the caller left there, and it also used `setg`, counting the elements *greater* than `t`.
- **L10–L12** Compare, store the condition as 0/1, accumulate. No branch depends on the data, so random data costs nothing extra.
- **L13–L15** The loop branch is predictable (taken until the end).
:::

:::quiz single
After `cmp rdi, rsi` / `setb al`, what is in `rax` if it held `0xFFFFFFFFFFFFFFFF` before and `rdi < rsi` (unsigned)?
- [ ] 1
- [x] `0xFFFFFFFFFFFFFF01`
- [ ] `0x0000000000000001` (setb clears the upper bits)
- [ ] `0xFFFFFFFFFFFFFFFF`
> `set`*cc* writes only the 8-bit register. That's why it's normally followed by `movzx eax, al`, or preceded by a `xor` of the full register (before the `cmp`, since `xor` changes the flags).
:::

## 9.6 Branch prediction, `loop` and `jrcxz`

The **branch predictor** records each branch's recent history (and the global history of recent branches) and predicts its direction; the **branch target buffer** predicts the target of indirect jumps; a **return stack buffer** predicts `ret`. Predictors are excellent at loops and regular patterns, and helpless on random data (about 50% mispredictions on a coin flip). Practical consequences:

- Sorted or regular data makes data-dependent branches nearly free.
- Rare cases (error checks) cost almost nothing: keep them as branches.
- Unpredictable selections are candidates for `cmov`, `set`*cc* or SIMD masks.
- Indirect jumps in interpreters (Module 32) are a classic source of mispredictions; threaded code spreads them over many jump sites, each with its own history.

x86 also has `loop label` (decrement `rcx` and jump if non-zero, without touching flags) and `jrcxz label` (jump if `rcx` = 0). `loop` is slow on Intel cores (several µops) and compilers never emit it; `dec rcx` / `jnz` is better. `jrcxz` has a short range and is rarely used.

:::quiz single
A loop tests `if (a[i] > 128)` on 32 768 random bytes, and the same loop on the bytes sorted. Why can the sorted version be several times faster when the comparison is a branch?
- [ ] Sorted data fits better in the cache
- [x] On sorted data the branch goes one way for the first half and the other way for the second half, so the predictor is almost always right; on random data it's wrong about half the time
- [ ] The compiler removes the branch for sorted data
- [ ] Sorting changes the number of instructions executed
> Both versions execute the same instructions on the same amount of data. The difference is entirely mispredictions: about 16 000 of them × 15–20 cycles on random data. (This is the famous "why is processing a sorted array faster" effect; a `cmov` version runs at the same speed on both.)
:::

## 9.7 Control flow on ARM64

| Operation | ARM64 |
|---|---|
| unconditional | `b label`; indirect `br x0` |
| conditional | `b.eq`, `b.ne`, `b.lt`, `b.ge`, `b.gt`, `b.le` (signed), `b.lo`, `b.hs`, `b.hi`, `b.ls` (unsigned), `b.mi`/`b.pl` (negative/non-negative), `b.vs`/`b.vc` |
| compare with zero and branch | `cbz x0, label`, `cbnz x0, label` (no flags needed) |
| test a bit and branch | `tbz x0, 5, label`, `tbnz x0, 63, label` |
| select | `csel x0, x1, x2, lt` (x0 = lt ? x1 : x2) |
| select + increment / invert / negate | `csinc`, `csinv`, `csneg` |
| set 0/1 or 0/−1 | `cset x0, eq`, `csetm x0, eq` |
| conditional compare | `ccmp x1, x2, #flags, cond` (chains `&&` without branches) |

`csinc` and friends make many idioms branch-free: `cinc x0, x0, lt` increments `x0` if `lt`; `cneg x0, x0, mi` gives the absolute value.

:::exercise ARM64: the sign function
Write `long sign(long x)` in ARM64 returning 1 for positive `x`, 0 for zero and −1 for negative `x`, without branches: compare with 0, then use `cset` to turn conditions into 0/1 values.
```arm64 starter
    .text
    .globl sign
sign:
    cmp x0, 0
    cset x0, gt
    ret
```
```arm64 solution
    .text
    .globl sign
sign:
    cmp x0, 0
    cset x1, gt              // x1 = (x > 0)
    cset x2, lt              // x2 = (x < 0)
    sub x0, x1, x2           // 1 - 0, 0 - 0 or 0 - 1
    ret
```
```c tests
long sign(long x);
int main(void) {
    CHECK_INT(sign(42), 1);
    CHECK_INT(sign(0), 0);
    CHECK_INT(sign(-7), -1);
    CHECK_INT(sign(0x7FFFFFFFFFFFFFFFL), 1);
    CHECK_INT(sign(-0x7FFFFFFFFFFFFFFFL - 1), -1);
    return CM_DONE();
}
```
- **L4** One comparison sets NZCV; both `cset`s read the same flags (they don't change them).
- **L5–L6** `cset x1, gt` is an alias of `csinc x1, xzr, xzr, le`: 1 if greater, else 0. The starter only computed the positive case, returning 0 for negative numbers.
- **L7** The difference is 1, 0 or −1. An alternative: `cset x0, ne` then `cneg x0, x0, lt`.
:::

:::quiz multi
Which ARM64 instructions branch without needing a preceding flag-setting instruction?
- [x] `cbz x0, label`
- [x] `tbnz x1, 3, label`
- [ ] `b.eq label`
- [x] `cbnz w2, label`
- [ ] `b.lt label`
> `cbz`/`cbnz` compare a register with zero and `tbz`/`tbnz` test one bit, inside the branch itself. `b.cond` reads the NZCV flags set by an earlier `cmp`, `subs`, `adds`, `tst`, ….
:::

## 9.8 Control flow on RISC-V

RISC-V branches compare **two registers** directly: `beq`, `bne`, `blt`, `bge`, `bltu`, `bgeu` (with pseudo-instructions `bgt`, `ble`, `bgtu`, `bleu`, `beqz`, `bnez`, `blez`, `bgez`, `bltz`, `bgtz`). There are no flags, no conditional moves in the base ISA (the Zicond extension adds `czero.eqz`/`czero.nez`), and `slt`/`sltu`/`slti`/`sltiu` produce 0 or 1 like `set`*cc*. Branch offsets are 13-bit (±4 KiB); `jal` reaches ±1 MiB; `jalr` jumps through a register (for returns, jump tables and calls through pointers).

:::exercise RISC-V: Collatz steps
Write `collatz(n)` in RISC-V: count the steps for `n` (≥ 1) to reach 1, where each step replaces `n` by `n/2` if `n` is even and by `3n + 1` if it's odd. For example, 6 → 3 → 10 → 5 → 16 → 8 → 4 → 2 → 1 is 8 steps.
```riscv starter
    .globl collatz
    .text
collatz:
    li t0, 0
1:  li t1, 1
    beq a0, t1, 3f
    andi t2, a0, 1
    bnez t2, 2f
    srai a0, a0, 1
    addi t0, t0, 1
    j 1b
2:  slli t3, a0, 1
    add a0, a0, t3
    j 1b
3:  mv a0, t0
    ret
```
```riscv solution
    .globl collatz
    .text
collatz:
    li t0, 0               # steps = 0
    li t1, 1
1:  beq a0, t1, 3f         # n == 1: done
    andi t2, a0, 1         # n odd?
    bnez t2, 2f
    srli a0, a0, 1         # even: n = n / 2
    j 4f
2:  slli t3, a0, 1         # odd: n = 3n + 1
    add a0, a0, t3
    addi a0, a0, 1
4:  addi t0, t0, 1         # steps++ (for both kinds of step)
    j 1b
3:  mv a0, t0
    ret
```
```riscv tests
    .globl tests
    .text
tests:
    addi sp, sp, -16
    sd ra, 8(sp)
    li a0, 1
    call collatz
    CHECK_EQ a0, 0, "collatz(1) == 0"
    li a0, 6
    call collatz
    CHECK_EQ a0, 8, "collatz(6) == 8"
    li a0, 27
    call collatz
    CHECK_EQ a0, 111, "collatz(27) == 111"
    li a0, 1024
    call collatz
    CHECK_EQ a0, 10, "collatz(1024) == 10"
    ld ra, 8(sp)
    addi sp, sp, 16
    ret
```
- **L5** Load the constant 1 once, outside the loop: RISC-V branches compare registers, so the comparison needs it in a register.
- **L6** `beq` with two registers is the whole test: no `cmp`.
- **L7–L8** The low bit decides even or odd; `bnez` (= `bne t2, zero, …`) jumps for odd.
- **L9–L10** Even: shift right by one (logical, since `n` is positive) and go to the common counting step.
- **L11–L13** Odd: `3n + 1` computed as `n + 2n + 1`. The starter forgot the `+ 1` and also forgot to count odd steps, so it looped forever on odd numbers.
- **L14–L15** Count every step, then loop. 27 takes a famously long 111 steps, climbing as high as 9232 before falling back to 1.
:::

:::quiz single
How does RISC-V compute `a0 = (a1 < a2) ? 1 : 0` for signed values?
- [ ] `cmp a1, a2` / `setl a0`
- [x] `slt a0, a1, a2`
- [ ] `blt a1, a2, a0`
- [ ] `sub a0, a1, a2` / `srli a0, a0, 63`
> "Set if less than" writes 0 or 1 directly (`sltu` for unsigned). The subtract-and-shift trick fails when `a1 − a2` overflows.
:::

:::quiz single
Why do compilers emit `dec rcx` / `jnz top` instead of `loop top`?
- [ ] `loop` doesn't exist in 64-bit mode
- [x] `loop` is decoded into several micro-operations on Intel cores and is slower than the two simple instructions, which fuse into one
- [ ] `loop` changes the flags
- [ ] `loop` can only jump forward
> `loop` does exactly `dec rcx` + `jnz` without touching the flags, but it's microcoded on Intel processors. The pair `dec`/`jnz` macro-fuses into a single micro-operation.
:::

## 9.9 How to get a loop right the first time

Most loop bugs are off by one: the loop runs once too often or once too few. Testing finds some of them. A better habit is to write one sentence before you write the code, the **loop invariant**: something that is true *every time* the loop reaches its top.

Take the largest element of an array:

```asm norun
# long max(const long *a, long n), n >= 1
max:
    mov rax, qword ptr [rdi]              # best so far = a[0]
    mov ecx, 1                            # i = 1
1:  # INVARIANT: rax is the largest of a[0] ... a[i-1]
    cmp rcx, rsi
    jge 2f
    mov rdx, qword ptr [rdi + rcx*8]
    cmp rax, rdx
    cmovl rax, rdx
    inc rcx
    jmp 1b
2:  ret
```

Ask three questions:

1. **Is it true at the start?** `i` = 1 and `rax` = `a[0]`, the largest of one element. Yes.
2. **Does one round keep it true?** We look at `a[i]`, keep the larger one, then increase `i`. Yes.
3. **What does it say at the end?** The loop stops with `i` = `n`, so `rax` is the largest of `a[0]` … `a[n−1]`. That is the answer.

Three yeses are a small proof. If you change `mov ecx, 1` to `mov ecx, 2`, question 1 fails at once, and you have found the bug without running anything.

**Then test the edges.** For a length `n`, try 0, 1, 2 and one ordinary size. Nearly every loop bug shows up in one of the first three.

:::quiz single
A loop adds the elements of an array, with the invariant "`rax` = a[0] + … + a[i−1]". What must `rax` and `i` be before the first round?
- [ ] `rax` = a[0] and `i` = 0
- [x] `rax` = 0 and `i` = 0
- [ ] `rax` = 0 and `i` = 1
- [ ] It doesn't matter, because the loop corrects it
> With i = 0 the sum a[0] + … + a[−1] is empty, so it must be 0. The first option would count a[0] twice.
:::

## 9.10 State machines: when the answer depends on what came before

Is `-42` a number? Is `4-2`? The character `-` is fine in one place and wrong in another. When the meaning of the next input depends on the past, draw a **state machine**: a few circles, each with a name, and arrows for the possible inputs.

For an optional sign followed by at least one digit:

| Now in state | sign | digit | anything else | end of text |
|---|---|---|---|---|
| **Start** | → Signed | → Digits | reject | reject |
| **Signed** | reject | → Digits | reject | reject |
| **Digits** | reject | → Digits | reject | **accept** |

There are two standard ways to turn the table into assembly:

- **One label per state.** The current state is simply *where you are in the code*. This is fast and easy to read for a few states.
- **A table in memory.** The state is a number, and each step is one load: `state = next[state][class[c]]`. There is no branch that depends on the data, so nothing can be mispredicted. Scanner generators such as `lex` work this way.

:::exercise Is it a whole number?
Write `int is_int(const char *s)` in x86-64: return 1 if the text is an optional `+` or `-` followed by one or more digits and nothing else. Otherwise return 0. Use one label per state.
:::hint
To test for a digit with a single comparison, subtract `'0'` and compare unsigned with 9. Everything outside `'0'`…`'9'` becomes larger than 9.
:::
```asm starter
    .intel_syntax noprefix
    .text
    .globl is_int
is_int:
    movzx ecx, byte ptr [rdi]
    cmp cl, '-'
    jne digits
    inc rdi
digits:
    movzx ecx, byte ptr [rdi]
    inc rdi
    test ecx, ecx
    jz accept
    sub ecx, '0'
    cmp ecx, 9
    jbe digits
    xor eax, eax
    ret
accept:
    mov eax, 1
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl is_int
is_int:                             # state Start
    movzx ecx, byte ptr [rdi]
    cmp cl, '-'
    je 1f
    cmp cl, '+'
    jne 2f
1:  inc rdi                         # state Signed: step over the sign
2:  movzx ecx, byte ptr [rdi]       # at least one digit is required
    sub ecx, '0'
    cmp ecx, 9
    ja 9f
3:  inc rdi                         # state Digits
    movzx ecx, byte ptr [rdi]
    test ecx, ecx
    jz 8f                           # the text ends here: accept
    sub ecx, '0'
    cmp ecx, 9
    jbe 3b                          # another digit: stay in this state
9:  xor eax, eax                    # reject
    ret
8:  mov eax, 1                      # accept
    ret
```
```c tests
int is_int(const char *s);
int main(void) {
    CHECK_INT(is_int("42"), 1);
    CHECK_INT(is_int("-7"), 1);
    CHECK_INT(is_int("+100"), 1);
    CHECK_INT(is_int(""), 0);
    CHECK_INT(is_int("-"), 0);
    CHECK_INT(is_int("4-2"), 0);
    CHECK_INT(is_int("--4"), 0);
    CHECK_INT(is_int("12a"), 0);
    return CM_DONE();
}
```
- **L5–L9** In state Start, both signs lead to the same place. A digit skips over it.
- **L11–L14** The first digit is checked separately. This is the difference between "zero or more" and "one or more", and the starter missed it: it accepted the empty text and a lone `-`.
- **L12–L13** One unsigned comparison replaces two. The end of the text (0) becomes a huge number after the subtraction, so it is rejected here too.
- **L15–L21** State Digits loops on itself. Only here does the end of the text mean success.
:::

## This module on one page

- `cmp` followed by `jcc` is every decision. To skip a block, jump on the **opposite** condition.
- A `while` loop is best written as a guard followed by a `do … while`: one jump per round.
- A dense `switch` becomes a jump table. A sparse one becomes a tree of comparisons.
- A branch costs almost nothing when it is predictable, and 15 to 20 cycles when it is guessed wrongly.
- `cmov` and `setcc` remove a branch by calculating both sides.
- Write the invariant, then test n = 0, 1 and 2.

**Common mistakes**

| Mistake | Remedy |
|---|---|
| Falling through from one case into the next | end each case with a `jmp`, as `break` does in C |
| Changing the flags between `cmp` and `jcc` | keep them next to each other |
| `jg` on addresses or sizes | `ja` |
| `cmov` with a memory operand that may be invalid | the load happens anyway: use a branch |

## Challenge questions

1. **Translate a loop.** Write the x86-64 assembly a good compiler would produce for `for (long i = n - 1; i >= 0; i--) if (a[i] == x) return i; return -1;` (`a` in `rdi`, `n` in `rsi`, `x` in `rdx`), using the rotated loop shape.

:::answer Answer
```asm norun
find_last:
    lea rax, [rsi - 1]               # i = n - 1
    test rax, rax
    js .Lnotfound                    # guard: n <= 0 means i < 0 at once
.Lloop:
    cmp qword ptr [rdi + rax*8], rdx
    je .Lfound                       # a[i] == x: return i (already in rax)
    sub rax, 1                       # i-- (sets SF when i becomes -1)
    jns .Lloop                       # while i >= 0
.Lnotfound:
    mov rax, -1
.Lfound:
    ret
```

The index lives in `rax`, so "return i" needs no move. The guard and the loop test both use the sign flag: `sub rax, 1` (or `dec rax`) makes SF = 1 exactly when `i` goes from 0 to −1, so `jns` replaces a separate compare with 0. The loop body has two branches (the `je` exit and the loop branch), both predictable until the end.
:::

2. **Which is faster?** For `max = (a > b) ? a : b` with random `a` and `b`, compare a branch with a `cmov` version, and say when the branch version would win.

:::answer Answer
With random data the branch is mispredicted about half the time, costing roughly 8 cycles on average (half of a ~16-cycle penalty), while `mov rax, rdi; cmp rdi, rsi; cmovl rax, rsi` costs about 2 cycles and never mispredicts. So `cmov` wins clearly on random data.

The branch wins when the outcome is predictable (for example, nearly always `a > b`): a predicted branch costs essentially nothing, and it lets the core continue speculatively without waiting for `a` and `b` to be computed, whereas `cmov` must wait for both inputs (a data dependency). In a loop that carries the result to the next iteration (a running maximum, `max = max(max, x[i])`), the `cmov` adds its latency to the loop-carried chain every iteration; on predictable data the branchy version can then be faster. This is why compilers use heuristics and profile data to choose, and why it's worth measuring.
:::

3. **An indirect jump without a table.** Explain what `lea rax, [rip + 1f]; jmp rax; 1:` does, and why x86-64 code with Intel CET (indirect branch tracking) would need an `endbr64` instruction at some jump targets.

:::answer Answer
`lea` computes the address of the label `1` (relative to `rip`, so it's position-independent) and `jmp rax` jumps there indirectly: a convoluted way of writing `jmp 1f`. Indirect jumps through registers are what jump tables, function pointers, virtual calls and computed gotos compile to.

With Intel CET's **indirect branch tracking** enabled, every target of an indirect `jmp` or `call` must start with an `endbr64` instruction (a no-op on older processors); otherwise the processor raises a control-protection fault. This stops attacks that redirect indirect jumps into the middle of existing code (jump-oriented programming): only places explicitly marked as legitimate targets can be reached. That's why gcc emits `endbr64` at the start of every function whose address may be taken (Ubuntu's gcc enables `-fcf-protection` by default), and why a jump table under CET either marks each case or uses `notrack jmp`. Module 24 covers CET and its shadow stack.
:::

## Plan your project: a branch-prediction lab

Measure the cost of branch mispredictions on the machine that runs your code:

- Fill an array of 65 536 bytes with values 0–255 in two ways: **random** (a simple pseudo-random generator) and **sorted-like** (an increasing ramp, which makes the comparison outcome predictable).
- Kernel A (**branchy**): `sum += a[i]` only if `a[i] >= 128`, with a conditional jump around the addition.
- Kernel B (**branch-free**): the same with `cmov` (or with a mask computed with `setae`/`neg`/`and`).
- Run each kernel over each array several times, time with `rdtsc`, and print the cycles per element and the sums (which must agree).

**Design decisions**

- *The random generator*: a 64-bit linear congruential generator (`x = x * 6364136223846793005 + 1442695040888963407`), taking the top 8 bits of each value.
- *Timing*: `rdtsc` returns a cycle counter in `edx:eax`; combine with `shl rdx, 32` / `or rax, rdx`. Repeat each measurement and keep the minimum, because the runner is shared and noisy.
- *Keeping the comparison honest*: the compiler isn't involved, but the processor may still recognise patterns; the ramp is the predictable case, the random data the unpredictable one.
- *Registers for the loops*: the array pointer, the index, the sum, and a temporary; no calls inside the kernels.

**Milestones**: (1) fill both arrays; (2) the branchy kernel and its sum; (3) the `cmov` kernel and a check that the sums match; (4) timing with `rdtsc`; (5) a printed table and its interpretation.

**Extensions**: try thresholds other than 128 (the misprediction rate is highest at 50%); add a SIMD version later (Module 15); count mispredictions directly with `perf stat -e branch-misses` on your own machine.

:::answer Full solution with line-by-line explanation
```asm perf
    .intel_syntax noprefix
    .equ N, 65536
    .equ REPS, 20
    .section .rodata
fmt: .asciz "%-8s %-12s sum %9ld   %6.2f cycles/element\n"
s_ramp: .asciz "ramp"
s_rand: .asciz "random"
s_br:   .asciz "branchy"
s_cm:   .asciz "cmov"
    .bss
    .balign 64
ramp: .zero N
rand: .zero N

    .text
# long k_branchy(const unsigned char *a): sum of the elements >= 128
k_branchy:
    xor eax, eax
    xor ecx, ecx
1:  movzx edx, byte ptr [rdi + rcx]
    cmp edx, 128
    jb 2f                           # the data-dependent branch
    add rax, rdx
2:  inc rcx
    cmp rcx, N
    jb 1b
    ret

# long k_cmov(const unsigned char *a): the same without a data-dependent branch
k_cmov:
    xor eax, eax
    xor ecx, ecx
    xor r8d, r8d                    # a zero to select
1:  movzx edx, byte ptr [rdi + rcx]
    cmp edx, 128
    cmovb edx, r8d                  # below 128: add 0 instead
    add rax, rdx
    inc rcx
    cmp rcx, N
    jb 1b
    ret

# measure(rdi = kernel, rsi = array) -> rax = best cycles, rdx = sum
measure:
    push rbx
    push r12
    push r13
    push r14
    push r15
    mov r12, rdi
    mov r13, rsi
    mov r14, -1                     # best = maximum unsigned
    mov ebx, REPS
1:  rdtsc
    shl rdx, 32
    or rax, rdx
    mov r15, rax                    # start time
    mov rdi, r13
    call r12                        # indirect call through the pointer
    push rax                        # keep the sum
    rdtsc
    shl rdx, 32
    or rax, rdx
    sub rax, r15                    # elapsed cycles
    cmp rax, r14
    cmovb r14, rax                  # best = min(best, elapsed)
    pop r15                         # sum (r15 is free again)
    dec ebx
    jnz 1b
    mov rax, r14
    mov rdx, r15
    pop r15
    pop r14
    pop r13
    pop r12
    pop rbx
    ret

# report(rdi = data name, rsi = kernel name, rdx = kernel, rcx = array)
report:
    push rbx
    push r12
    sub rsp, 8
    mov rbx, rdi
    mov r12, rsi
    mov rdi, rdx
    mov rsi, rcx
    call measure
    cvtsi2sd xmm0, rax              # cycles as a double
    mov eax, N
    cvtsi2sd xmm1, rax
    divsd xmm0, xmm1                # cycles per element
    mov rcx, rdx                    # sum: 4th printf argument
    lea rdi, [rip + fmt]
    mov rsi, rbx
    mov rdx, r12
    mov eax, 1                      # one vector register (xmm0) carries an argument
    call printf@PLT
    add rsp, 8
    pop r12
    pop rbx
    ret

    .globl main
main:
    push rbx
    lea rdi, [rip + ramp]           # ramp: 0, 1, ..., 255, 0, 1, ... in blocks of 256
    xor ecx, ecx
3:  mov eax, ecx
    shr eax, 8                      # i / 256: each value repeated 256 times
    mov byte ptr [rdi + rcx], al
    inc ecx
    cmp ecx, N
    jb 3b
    lea rdi, [rip + rand]           # random bytes from an LCG
    movabs rax, 0x9E3779B97F4A7C15  # seed
    movabs rsi, 6364136223846793005
    movabs rdx, 1442695040888963407
    xor ecx, ecx
4:  imul rax, rsi
    add rax, rdx
    mov r8, rax
    shr r8, 56                      # the top 8 bits are the best ones
    mov byte ptr [rdi + rcx], r8b
    inc ecx
    cmp ecx, N
    jb 4b
    lea rdi, [rip + s_ramp]
    lea rsi, [rip + s_br]
    lea rdx, [rip + k_branchy]
    lea rcx, [rip + ramp]
    call report
    lea rdi, [rip + s_ramp]
    lea rsi, [rip + s_cm]
    lea rdx, [rip + k_cmov]
    lea rcx, [rip + ramp]
    call report
    lea rdi, [rip + s_rand]
    lea rsi, [rip + s_br]
    lea rdx, [rip + k_branchy]
    lea rcx, [rip + rand]
    call report
    lea rdi, [rip + s_rand]
    lea rsi, [rip + s_cm]
    lea rdx, [rip + k_cmov]
    lea rcx, [rip + rand]
    call report
    xor eax, eax
    pop rbx
    ret
```

- **L2–L3** 65 536 elements, 20 repetitions of each measurement.
- **L12–L13** Two 64 KiB arrays: both fit in L2, so memory isn't the bottleneck; branches are.
- **L17–L27** The branchy kernel: load a byte, compare with 128, and jump over the addition when it's smaller. On the ramp the branch goes the same way for 128 × 256 consecutive elements; on random data it's a coin flip.
- **L30–L41** The `cmov` kernel: same loop, but a value below 128 is replaced by 0 and always added. The loop branch (`jb 1b`) remains, but it's perfectly predictable.
- **L44–L77** `measure` calls a kernel through a function pointer (`call r12`) `REPS` times and keeps the smallest elapsed cycle count. `rdtsc` puts the time-stamp counter in `edx:eax`, so it's assembled into one 64-bit value. The sum is pushed across the second `rdtsc` (which overwrites `rax` and `rdx`) and then kept in `r15`. Five callee-saved registers are saved; with the return address that's 48 bytes, so the stack is aligned at `call r12` (the `push rax` inside the loop is popped before the next call).
- **L80–L102** `report` converts the cycle count to cycles per element in floating point (`cvtsi2sd`, `divsd`: Module 14) and prints it. For a variadic call with a `double` argument, `al` must hold the number of vector registers used: 1.
- **L107–L114** The ramp: element `i` holds `i / 256`, so the values increase slowly and the comparison with 128 changes only once (in the middle).
- **L115–L127** The random bytes, from the high bits of an LCG.
- **L128–L147** Four measurements: each kernel on each array.

Output from one run on an x86-64 cloud server (the cycles are time-stamp-counter ticks at the processor's nominal frequency; your numbers will differ):

```text
ramp     branchy      sum   6275072     1.02 cycles/element
ramp     cmov         sum   6275072     0.70 cycles/element
random   branchy      sum   6268200     8.78 cycles/element
random   cmov         sum   6268200     0.70 cycles/element
```

The sums match for each array, so the kernels are equivalent (for the ramp, 256 × (128 + 129 + … + 255) = 6 275 072). On the ramp both run at around one cycle per element or less. On random data the branchy kernel is about 12 times slower: about half of its 65 536 data-dependent branches mispredict, and at roughly 16 cycles per misprediction that adds about 8 cycles per element, exactly the difference measured. The `cmov` kernel doesn't care about the data: same instructions, same data size, same caches, and the entire difference is the branch predictor.
:::

## Five books, one chapter

:::merge
all: Every control structure is a pattern of compare and jump. Write the C version with `goto` first if you are unsure, then translate line by line.
csapp | makes exactly this its method: `if`, loops and `switch` as goto code, then as assembly. It also explains when a conditional move is safe.
hyde | adds state machines, jump tables, and moving work out of loops.
kusswurm | shows compact loops around array code.
armsmith | covers ARM64's branches, and design patterns for loops.
cod | uses RISC-V's compare-and-branch in one instruction.
differ: Hyde builds structures with macros, and CS:APP reads them out of compiler output. One goes from the idea to the code, the other backwards. You need both directions, so this module asks you to write *and* to recognise.
:::

**Further reading on this topic**

:::books
duntemann | Chapters 7 and 9 | Flags, tests and jumps for beginners
:::
