---
title: "Strings and Memory Blocks"
part: Part II · x86-64 Core
focus: ★★☆ Important
time: 11 h
summary: Processing bytes, strings and blocks of memory. C strings and their length; the x86 string instructions (movs, stos, lods, scas, cmps) with the rep, repe and repne prefixes and the direction flag; how fast rep movsb and rep stosb really are (ERMS, FSRM); writing memcpy, memset, strlen, strcmp and memchr; word-at-a-time techniques (the has-zero-byte trick) and the alignment rule that makes over-reading safe; overlapping copies (memmove); a preview of SIMD string scanning; byte loops on ARM64 and RISC-V. Project - strlen three ways (byte loop, 8 bytes at a time, 16 bytes with SSE2), checked against the C library and timed on a long string.
tag: Work with text and blocks of memory, first one byte at a time, then eight, then sixteen.
first: 1,2,3,8,9
---

Text and raw memory are processed byte by byte in principle, but never in practice when speed matters: production `memcpy` and `strlen` move 16, 32 or 64 bytes per instruction. This module starts from the simple loops, introduces x86's dedicated string instructions, and ends with the word-at-a-time and SIMD techniques that real C libraries use.

:::start
plain: A string in memory is a row of numbered boxes with one character in each, and a 0 in the last box to say "stop". Almost every string function is a walk along that row. The craft lies in walking fast without falling off the end.
can: write `strlen`, `strcmp` and `memcpy` yourself
can: print any memory as a hex dump
can: explain why reading eight bytes at once can be safe, and when it isn't
words: SWAR, SIMD, alignment, cache line, page fault, segmentation fault, flags, mask
:::

## 12.1 C strings and byte loops

A C string is a sequence of bytes ending with a **zero byte** (NUL). Its length is not stored anywhere: it has to be found by scanning. The simplest `strlen` loads one byte per iteration:

```asm norun
strlen_bytes:                    # rdi = s
    mov rax, rdi
1:  cmp byte ptr [rax], 0
    je 2f
    inc rax
    jmp 1b
2:  sub rax, rdi                 # length = end - start
    ret
```

Byte loops run at about one byte per cycle at best: fine for short strings, slow for long ones. Two families of faster techniques follow: x86's string instructions, and processing a whole register (8 bytes) or vector (16–64 bytes) at a time.

:::quiz multi
Which statements about C strings are true?
- [x] The length isn't stored: it's found by scanning for the zero byte
- [x] `strlen("")` is 0, and the empty string occupies one byte
- [ ] A string can contain zero bytes in the middle
- [x] `.asciz "abc"` emits 4 bytes
- [ ] Bytes ≥ 0x80 can't appear in a C string
> A zero byte *ends* a C string, so it can't occur inside one (raw byte buffers with zeros use pointer + length instead). Any non-zero byte value is allowed, including UTF-8 bytes ≥ 0x80.
:::

## 12.2 The x86 string instructions

| Instruction | Operation (for the byte form; `w`, `d`, `q` forms move 2, 4, 8 bytes) |
|---|---|
| `movsb` | `[rdi] = [rsi]`; `rsi++`, `rdi++` (memory to memory!) |
| `stosb` | `[rdi] = al`; `rdi++` |
| `lodsb` | `al = [rsi]`; `rsi++` |
| `scasb` | compare `al` with `[rdi]` (flags as `cmp al, [rdi]`); `rdi++` |
| `cmpsb` | compare `[rsi]` with `[rdi]`; `rsi++`, `rdi++` |

The **direction flag** DF chooses whether the pointers increment (DF = 0, `cld`) or decrement (DF = 1, `std`). The ABI guarantees DF = 0 at function boundaries; if you ever `std`, `cld` again before calling or returning.

**Repeat prefixes** turn each into a loop on `rcx`:

| Prefix | Repeats while | Typical use |
|---|---|---|
| `rep` | `rcx ≠ 0` (decrementing `rcx` each time) | `rep movsb` (copy), `rep stosb` (fill) |
| `repe` / `repz` | `rcx ≠ 0` and ZF = 1 (equal) | `repe cmpsb`: compare two blocks until a difference |
| `repne` / `repnz` | `rcx ≠ 0` and ZF = 0 (not equal) | `repne scasb`: search for the byte in `al` |

Step through a copy and a search:

:::trace rep movsb copies, repne scasb searches
@ mem dst
    .intel_syntax noprefix
    .data
src: .asciz "hello"
dst: .zero 8
    .text
    .globl main
main:
    lea rsi, [rip + src]
    lea rdi, [rip + dst]
    mov ecx, 6                 # 5 characters + the terminator
    rep movsb                  # copy rcx bytes from [rsi] to [rdi]
    lea rdi, [rip + src]
    xor eax, eax               # search for the byte 0
    mov rcx, -1                # "unlimited" count
    repne scasb                # scan until [rdi] == al
    not rcx                    # rcx = -1 - (bytes scanned) ... becomes bytes scanned
    dec rcx                    # minus the terminator itself
    mov rax, rcx               # strlen = 5
    ret
:::

The `repne scasb` idiom for `strlen` is famous but **slow** on modern cores (it processes one byte per cycle or worse). `rep movsb` and `rep stosb`, on the other hand, are **fast**: processors with ERMS (enhanced rep movsb/stosb, Intel since Ivy Bridge, AMD Zen) implement them in microcode that moves whole cache lines, and FSRM (fast short rep mov, Ice Lake and later) makes them fast for short copies too. glibc's `memcpy` uses `rep movsb` for medium and large sizes on such processors, and SIMD loads and stores for small ones.

:::quiz single
After `mov rcx, -1` / `repne scasb` scans the string "abc" (stopping at its terminator), what is in `rcx`?
- [ ] 3
- [ ] −4 (i.e. it counted 4 bytes)
- [x] −5: it started at −1 and was decremented once for each of the 4 bytes scanned (a, b, c and the 0)
- [ ] 0
> Each iteration decrements `rcx`, including the one that finds the match. −1 − 4 = −5. `not rcx` gives 4 (bytes scanned, including the terminator) and `dec` gives the length 3.
:::

:::quiz single
Which registers does `rep movsb` read and modify?
- [ ] `rax`, `rbx`, `rcx`
- [x] `rsi` (source), `rdi` (destination) and `rcx` (count); all three are advanced or decremented
- [ ] `rdi` and `rcx` only
- [ ] It takes explicit operands like `rep movsb rdi, rsi, rcx`
> String instructions have implicit operands: the source pointer `rsi`, the destination pointer `rdi`, the count `rcx`, and `al`/`ax`/`eax`/`rax` for `stos`, `lods` and `scas`. After a `rep movsb`, `rcx` = 0 and both pointers point just past the copied blocks.
:::

:::quiz single
What does the System V ABI guarantee about the direction flag?
- [ ] Nothing: always execute `cld` before string instructions
- [x] DF = 0 on function entry and must be 0 on return, so string instructions go forward unless a function sets DF and clears it again
- [ ] DF = 1 at program start
- [ ] DF only affects `rep movsb`
> Because DF = 0 is guaranteed, functions don't need a `cld`. A function that uses `std` (for a backward copy) must `cld` before calling anything or returning.
:::

:::exercise memset with rep stosb
Write `void *my_memset(void *s, int c, unsigned long n)` in x86-64 with `rep stosb`: fill `n` bytes at `s` with the byte `c`, and return `s`. Mind which registers `rep stosb` uses: `rdi` (destination), `al` (value), `rcx` (count). The arguments arrive in `rdi`, `esi`, `rdx`.
```asm starter
    .intel_syntax noprefix
    .text
    .globl my_memset
my_memset:
    mov eax, esi
    rep stosb
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl my_memset
my_memset:
    mov r8, rdi            # remember s: rep stosb advances rdi
    mov eax, esi           # the fill byte in al
    mov rcx, rdx           # the count in rcx
    rep stosb              # store al into rcx bytes at [rdi]
    mov rax, r8            # return s
    ret
```
```c tests
#include <string.h>
void *my_memset(void *s, int c, unsigned long n);
int main(void) {
    char buf[16];
    memset(buf, 'x', 16);
    CHECK(my_memset(buf + 2, 'A', 5) == buf + 2);
    CHECK_INT(buf[1], 'x');
    CHECK_INT(buf[2], 'A');
    CHECK_INT(buf[6], 'A');
    CHECK_INT(buf[7], 'x');
    my_memset(buf, 0, 0);                    /* n = 0 must write nothing */
    CHECK_INT(buf[0], 'x');
    my_memset(buf, 0x1FF, 1);                /* only the low byte of c is used */
    CHECK_INT((unsigned char)buf[0], 0xFF);
    return CM_DONE();
}
```
- **L5** `rep stosb` moves `rdi` forward, so the original pointer (the return value) is copied first. `r8` is a free caller-saved register.
- **L6** Only `al` is stored: the upper bits of `c` are ignored, as the C standard says (`c` is converted to `unsigned char`).
- **L7** The count must be in `rcx`. The starter forgot this, so `rep stosb` used whatever happened to be in `rcx`: possibly a huge count that overran the buffer, or zero.
- **L8–L10** Fill, then return `s`. With `n` = 0, `rep` executes no iteration at all.
:::

:::exercise memcpy with rep movsb
Write `void *my_memcpy(void *dst, const void *src, unsigned long n)` with `rep movsb`, returning `dst`. (Like C's `memcpy`, it may assume the blocks don't overlap.)
```asm starter
    .intel_syntax noprefix
    .text
    .globl my_memcpy
my_memcpy:
    mov rcx, rdx
    rep movsb
    mov rax, rdi
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl my_memcpy
my_memcpy:
    mov rax, rdi           # return value: the original dst
    mov rcx, rdx           # count
    rep movsb              # copy rcx bytes from [rsi] to [rdi]
    ret
```
```c tests
#include <string.h>
void *my_memcpy(void *dst, const void *src, unsigned long n);
int main(void) {
    char a[32] = "The quick brown fox", b[32];
    memset(b, '-', 32);
    CHECK(my_memcpy(b, a, 10) == b);
    CHECK(memcmp(b, "The quick ", 10) == 0);
    CHECK_INT(b[10], '-');
    long big[100], copy[100];
    for (int i = 0; i < 100; i++) big[i] = i * 1000003L;
    my_memcpy(copy, big, sizeof big);
    CHECK_INT(copy[99], 99 * 1000003L);
    CHECK(my_memcpy(b, a, 0) == b);
    return CM_DONE();
}
```
- **L5** Save `dst` before the copy changes `rdi`. The starter read `rdi` *after* `rep movsb` had advanced it by `n`, returning `dst + n`.
- **L6–L7** `rsi` is already the source and `rdi` the destination: `memcpy`'s argument order matches the string instructions'. The count goes in `rcx`.
- On processors with ERMS this is a respectable `memcpy` for large blocks; for small, fixed sizes, plain register or SIMD moves are faster (no microcode start-up cost).
:::

## 12.3 Comparing and searching

`strcmp(a, b)` compares bytes until they differ or the first string ends, and returns a negative, zero or positive value according to the first differing byte, compared as **unsigned char**. A byte loop is short:

:::exercise strcmp
Write `int my_strcmp(const char *a, const char *b)` in x86-64: compare byte by byte; at the first difference (or when `a` ends) return the difference of the two bytes taken as `unsigned char`. The result only needs the right sign.
```asm starter
    .intel_syntax noprefix
    .text
    .globl my_strcmp
my_strcmp:
1:  movsx eax, byte ptr [rdi]
    movsx ecx, byte ptr [rsi]
    cmp eax, ecx
    jne 2f
    inc rdi
    inc rsi
    jmp 1b
2:  sub eax, ecx
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl my_strcmp
my_strcmp:
1:  movzx eax, byte ptr [rdi]      # unsigned bytes: 0..255
    movzx ecx, byte ptr [rsi]
    cmp eax, ecx
    jne 2f                         # first difference
    test eax, eax
    jz 2f                          # both strings ended together: equal
    inc rdi
    inc rsi
    jmp 1b
2:  sub eax, ecx                   # negative, zero or positive
    ret
```
```c tests
int my_strcmp(const char *a, const char *b);
int main(void) {
    CHECK(my_strcmp("abc", "abc") == 0);
    CHECK(my_strcmp("abc", "abd") < 0);
    CHECK(my_strcmp("abd", "abc") > 0);
    CHECK(my_strcmp("ab", "abc") < 0);
    CHECK(my_strcmp("abc", "ab") > 0);
    CHECK(my_strcmp("", "") == 0);
    CHECK(my_strcmp("\xe9t\xe9", "et") > 0);        /* bytes >= 0x80 sort after ASCII */
    return CM_DONE();
}
```
- **L5–L6** Bytes are compared as `unsigned char`, as the C standard requires, so `movzx`. The starter's `movsx` made bytes ≥ 0x80 negative: "été" (in Latin-1) sorted before "et".
- **L7–L8** Stop at the first difference.
- **L9–L10** If the bytes are equal *and* zero, both strings ended: equal. The starter had no end test, so for equal strings it ran past the terminators, comparing whatever followed in memory.
- **L14** The difference of the two unsigned bytes has the required sign.
:::

## 12.4 Word at a time: the has-zero-byte trick

Loading 8 bytes at once and testing whether **any** of them is zero needs a trick, because there is no "is any byte zero" instruction for general-purpose registers. The classic expression:

```text
haszero(x) = (x − 0x0101010101010101) & ~x & 0x8080808080808080
```

is non-zero exactly when some byte of x is zero. Why: subtracting 1 from a zero byte borrows and sets its top bit (`0x00 − 0x01 = 0xFF`); `& ~x` discards bytes whose top bit was already set in x (bytes ≥ 0x80); `& 0x80…80` keeps only the top bits. Borrows can make bytes *above* the first zero byte look like zeros too, but the lowest flagged byte is always a real zero, so `tzcnt(result) / 8` gives the index of the first zero byte (little-endian).

:::exercise Does a word contain a zero byte?
Write `int haszero(unsigned long x)` in x86-64: return 1 if any of the 8 bytes of `x` is zero, else 0, using the formula above (no loops).
```asm starter
    .intel_syntax noprefix
    .text
    .globl haszero
haszero:
    xor eax, eax
    test rdi, rdi
    setz al
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl haszero
haszero:
    movabs rax, 0x0101010101010101
    mov rcx, rdi
    sub rcx, rax               # x - 0x0101...01
    mov rax, rdi
    not rax                    # ~x
    and rcx, rax
    movabs rax, 0x8080808080808080
    and rcx, rax               # keep the top bit of each byte
    setnz al                   # any bit left: some byte was zero
    movzx eax, al
    ret
```
```c tests
int haszero(unsigned long x);
int main(void) {
    CHECK_INT(haszero(0x0102030405060708UL), 0);
    CHECK_INT(haszero(0x0102030405060700UL), 1);
    CHECK_INT(haszero(0x0002030405060708UL), 1);
    CHECK_INT(haszero(0x8080808080808080UL), 0);
    CHECK_INT(haszero(0xFFFFFFFFFFFF00FFUL), 1);
    CHECK_INT(haszero(0x0101010101010101UL), 0);
    CHECK_INT(haszero(0), 1);
    return CM_DONE();
}
```
- **L5–L7** Subtract 1 from every byte at once. A zero byte becomes `0xFF` (borrowing from the byte above, which can only create false positives *above* a real zero).
- **L8–L10** Mask with `~x`: a byte whose top bit was already 1 in `x` (values ≥ 0x80) must not count, and the AND removes it. `not` doesn't change the flags, which doesn't matter here.
- **L11–L12** Keep only the top bit of each byte. The 64-bit constants need `movabs` into a register first.
- **L13–L14** `and` set ZF: any surviving bit means a zero byte. The starter only detected the case where *all* bytes are zero.
:::

**The over-read problem.** A word-at-a-time `strlen` reads 8 bytes even when the string ends in the first one, so it can read past the end of the string. That's only safe if those bytes can't be on an unmapped page. The rule every C library follows: **an aligned load never crosses a page boundary** (pages are 4096 bytes, a multiple of 8, 16, 32 and 64), and if the string's first byte is on a mapped page, the whole aligned word containing it is too. So the fast `strlen` first rounds the pointer *down* to an aligned address, masks off the bytes before the string's start in the first word, and then reads aligned words. Tools like Valgrind and AddressSanitizer know about this trick and don't report these reads.

:::quiz multi
A word-at-a-time `strlen` reads 8 bytes at a time. Which statements are true?
- [x] Reading aligned 8-byte words never crosses a page boundary
- [x] It may read up to 7 bytes past the terminator, which is safe if those reads are aligned
- [ ] It's safe to read 8 unaligned bytes starting at any string position
- [x] The bytes before the start of the string in the first aligned word must be masked so they aren't taken for the terminator
- [ ] The has-zero trick finds the zero byte with a loop over the 8 bytes
> An unaligned 8-byte read starting near the end of a page can touch the next page, which may be unmapped. Aligned reads stay within one page, and the first word's leading bytes are masked. The position comes from `tzcnt`, not a loop.
:::

## 12.5 Overlapping blocks: memmove

`memcpy` assumes the source and destination don't overlap. `memmove` handles overlap: if `dst` is below `src`, copy forward; if `dst` is above `src` (and within the source block), copy **backward**, from the end, so that each byte is read before it's overwritten. With string instructions, backward copying is `std` / `rep movsb` / `cld`, with `rsi` and `rdi` pointing at the *last* bytes.

:::quiz single
Shifting a buffer right by one byte in place, `memmove(buf + 1, buf, 100)`, why does a forward byte copy produce the wrong result?
- [ ] It doesn't: forward is always correct
- [x] Copying forward overwrites `buf[1]` with `buf[0]` before `buf[1]` has been read, so the first byte gets repeated 101 times
- [ ] Forward copies can't handle odd sizes
- [ ] The direction flag must be set for all copies
> With the destination above the source, a forward copy reads bytes it has already overwritten. Copying backward (last byte first) reads each byte before it's overwritten. When the destination is below the source, forward is the safe direction.
:::

## 12.6 A preview of SIMD scanning

With SSE2 (part of every x86-64 processor), 16 bytes are compared at once:

```asm norun
    pxor xmm0, xmm0                   # 16 zero bytes
    movdqa xmm1, xmmword ptr [rdi]    # 16 bytes of the string (aligned load)
    pcmpeqb xmm1, xmm0                # each byte: 0xFF if it was zero, else 0x00
    pmovmskb eax, xmm1                # gather the top bit of each byte into a 16-bit mask
    test eax, eax                     # any zero byte in these 16?
    jnz found                         # tzcnt eax gives its position
```

AVX2 does 32 bytes and AVX-512 64 bytes per instruction. With the alignment rule of 12.4, this is how glibc's `strlen`, `memchr` and `strchr` reach tens of bytes per cycle. Module 15 covers SSE in detail; this module's project uses the five instructions above.

:::quiz single
In the SSE2 scan, what does `pmovmskb eax, xmm1` produce after `pcmpeqb xmm1, xmm0` (with `xmm0` = 0)?
- [ ] The number of zero bytes
- [x] A 16-bit mask in `eax`: bit k is 1 if byte k of the block was zero
- [ ] The index of the first zero byte
- [ ] 16 copies of the comparison result
> `pcmpeqb` turns each zero byte into `0xFF` and each other byte into `0x00`; `pmovmskb` takes the top bit of each of the 16 bytes. `tzcnt` of the mask gives the first zero's index.
:::

## 12.7 Strings on ARM64 and RISC-V

Neither architecture has string instructions (ARM64 recently added `CPYP`/`SETP` "memcpy/memset instructions" in the v8.8/v9.3 extensions). Byte loops use post-indexed loads (`ldrb w2, [x0], 1`) on ARM64 and `lbu` + `addi` on RISC-V, and fast library versions use the vector units (NEON `cmeq` + `umaxv`, or RVV's `vle8ff` "fault-only-first" load, designed precisely for the over-read problem of `strlen`).

:::exercise ARM64: strchr
Write `char *my_strchr(const char *s, int c)` in ARM64: return a pointer to the first occurrence of the byte `c` in `s`, or `NULL` (0) if it doesn't occur. As in C, the terminator itself can be searched for: `my_strchr(s, 0)` returns a pointer to it.
```arm64 starter
    .text
    .globl my_strchr
my_strchr:
1:  ldrb w2, [x0], 1
    cmp w2, w1
    b.eq 2f
    cbnz w2, 1b
    mov x0, 0
    ret
2:  ret
```
```arm64 solution
    .text
    .globl my_strchr
my_strchr:
    and w1, w1, 0xff         // c is converted to a byte
1:  ldrb w2, [x0]            // current byte
    cmp w2, w1
    b.eq 2f                  // found: x0 points at it
    cbz w2, 3f               // end of string: not found
    add x0, x0, 1
    b 1b
3:  mov x0, 0                // NULL
2:  ret
```
```c tests
#include <stddef.h>
char *my_strchr(const char *s, int c);
int main(void) {
    const char *s = "hello, world";
    CHECK(my_strchr(s, 'o') == s + 4);
    CHECK(my_strchr(s, 'h') == s);
    CHECK(my_strchr(s, 'z') == NULL);
    CHECK(my_strchr(s, 0) == s + 12);
    CHECK(my_strchr(s, 'd' + 256) == s + 11);
    return CM_DONE();
}
```
- **L4** `c` arrives as an `int`; only its low byte counts. The starter compared all 32 bits, so `'d' + 256` was never found.
- **L5** A plain (not post-indexed) load: `x0` must still point *at* the matching byte when we return it. The starter's post-indexed load had already advanced `x0`, so it returned a pointer one byte past the match.
- **L6–L8** Found: return the pointer. Otherwise, if this byte is the terminator, the character isn't in the string. Testing for a match first means that searching for 0 finds the terminator.
- **L9–L10** Advance and loop.
:::

:::exercise RISC-V: strcpy
Write `rv_strcpy(dst, src)` in RISC-V: copy the string at `src` (including its terminator) to `dst` and return `dst`.
```riscv starter
    .globl rv_strcpy
    .text
rv_strcpy:
1:  lbu t0, 0(a1)
    beqz t0, 2f
    sb t0, 0(a0)
    addi a0, a0, 1
    addi a1, a1, 1
    j 1b
2:  ret
```
```riscv solution
    .globl rv_strcpy
    .text
rv_strcpy:
    mv t1, a0              # keep dst for the return value
1:  lbu t0, 0(a1)          # load a byte
    sb t0, 0(t1)           # store it (including the final 0)
    addi a1, a1, 1
    addi t1, t1, 1
    bnez t0, 1b            # stop after copying the terminator
    ret                    # a0 still holds dst
```
```riscv tests
    .globl tests
    .text
tests:
    addi sp, sp, -16
    sd ra, 8(sp)
    la a0, buf
    la a1, msg
    call rv_strcpy
    la t0, buf
    sub t1, a0, t0
    CHECK_EQ t1, 0, "returns dst"
    la t0, buf
    lbu t1, 0(t0)
    CHECK_EQ t1, 'h', "buf[0] == 'h'"
    la t0, buf
    lbu t1, 4(t0)
    CHECK_EQ t1, 'o', "buf[4] == 'o'"
    la t0, buf
    lbu t1, 5(t0)
    CHECK_EQ t1, 0, "buf[5] == 0 (terminator copied)"
    ld ra, 8(sp)
    addi sp, sp, 16
    ret
    .data
msg: .asciz "hello"
buf: .ascii "XXXXXXXX"
```
- **L4** Work on a copy of the destination pointer so that `a0` can be returned unchanged. The starter advanced `a0` itself and returned the end of the string.
- **L5–L8** Load, store, advance. The store comes before the test, so the terminating zero is copied too; the starter tested first and stopped *before* storing it, leaving "helloXXX" without a terminator.
- **L9** Loop until the byte just copied was 0.
:::

:::quiz single
Why does `my_strcmp` compare the bytes as unsigned?
- [ ] Signed comparisons are slower
- [x] The C standard defines `strcmp`'s ordering on `unsigned char` values; with signed bytes, characters ≥ 0x80 would sort before ASCII
- [ ] Strings never contain bytes ≥ 0x80
- [ ] `cmp` only works on unsigned values
> `movsx` would turn 0xE9 into −23, smaller than every ASCII letter. `movzx` keeps it as 233, so it sorts after them, as the standard requires.
:::

## 12.8 The hex dump: see what is really there

When text looks right but behaves wrongly, look at the bytes. A hex dump shows an invisible carriage return, a missing terminator or a wrong encoding at once:

```text
00000000  48 65 6c 6c 6f 2c 20 77  6f 72 6c 64 0d 0a 00     |Hello, world...|
```

The `0d 0a` is a Windows line ending, which you'd never notice on the screen. On Linux you can get this picture from `hexdump -C file` or `xxd file`, and writing your own is a classic exercise.

The heart of it is turning one byte into two characters:

1. The **high digit** is `byte >> 4`, and the **low digit** is `byte & 15`.
2. A digit from 0 to 15 becomes a character through a 16-entry table, `"0123456789abcdef"`.

:::exercise Bytes to hex text
Write `void to_hex(char *out, const unsigned char *p, long n)` in x86-64: write two lower-case hex digits for each of the `n` bytes at `p`, then a terminating 0. `out` has room for `2n + 1` characters.
:::hint
Load the byte into two registers. Shift one right by 4, and AND the other with 15. Use both as indexes into the table.
:::
```asm starter
    .intel_syntax noprefix
    .section .rodata
digits: .ascii "0123456789abcdef"
    .text
    .globl to_hex
to_hex:
    lea r8, [rip + digits]
    jmp 2f
1:  movzx eax, byte ptr [rsi]
    inc rsi
    mov ecx, eax
    shr eax, 4
    and ecx, 15
    mov al, byte ptr [r8 + rax]
    mov cl, byte ptr [r8 + rcx]
    mov byte ptr [rdi], cl
    mov byte ptr [rdi + 1], al
    add rdi, 2
2:  dec rdx
    jns 1b
    ret
```
```asm solution
    .intel_syntax noprefix
    .section .rodata
digits: .ascii "0123456789abcdef"
    .text
    .globl to_hex
to_hex:
    lea r8, [rip + digits]
    jmp 2f
1:  movzx eax, byte ptr [rsi]
    inc rsi
    mov ecx, eax
    shr eax, 4                      # the high digit
    and ecx, 15                     # the low digit
    mov al, byte ptr [r8 + rax]     # as characters
    mov cl, byte ptr [r8 + rcx]
    mov byte ptr [rdi], al          # the high digit comes first
    mov byte ptr [rdi + 1], cl
    add rdi, 2
2:  dec rdx
    jns 1b                          # while --n >= 0
    mov byte ptr [rdi], 0           # end the string
    ret
```
```c tests
void to_hex(char *out, const unsigned char *p, long n);
int main(void) {
    char b[20];
    memset(b, '#', 19); b[19] = 0;
    to_hex(b, (const unsigned char *)"Hi!", 3);
    CHECK_STR(b, "486921");
    unsigned char v[] = {0x00, 0x0f, 0xf0, 0xff};
    to_hex(b, v, 4);
    CHECK_STR(b, "000ff0ff");
    to_hex(b, v, 0);
    CHECK_STR(b, "");
    return CM_DONE();
}
```
- **L8, L19–L20** The loop starts at its test, so `n` = 0 writes only the terminator.
- **L9** `movzx` gives a clean index.
- **L12–L13** Splitting a byte into two 4-bit halves: one shift, one mask.
- **L16–L17** People write the most significant digit first, so it goes to the lower address. The starter swapped them, a mistake that `0x00` and `0xff` never reveal.
- **L21** The terminator is easy to forget, because the first test often passes by luck.
:::

## 12.9 Text that isn't English

In UTF-8, `A` takes 1 byte, `é` takes 2, `₹` takes 3 and `😀` takes 4. So the number of bytes is not the number of characters, and `strlen("₹5")` is 4.

The design makes counting easy. Look at the top bits of each byte:

| First bits | Meaning |
|---|---|
| `0xxxxxxx` | a complete 1-byte character (plain ASCII) |
| `110xxxxx` | the start of a 2-byte character |
| `1110xxxx` | the start of a 3-byte character |
| `11110xxx` | the start of a 4-byte character |
| `10xxxxxx` | a **continuation**: never the start of anything |

Every character has exactly one byte that *isn't* a continuation. To count characters, count those bytes. As signed numbers, continuation bytes run from −128 to −65, so a single comparison decides: a byte starts a character if it is **greater than −65**.

:::exercise Count characters, not bytes
Write `long utf8_len(const char *s)` in x86-64: the number of characters in a valid, zero-terminated UTF-8 string.
:::hint
`cmp cl, -65` followed by `setg al`, or add the condition to a counter in any way you like.
:::
```asm starter
    .intel_syntax noprefix
    .text
    .globl utf8_len
utf8_len:
    xor eax, eax
1:  mov cl, byte ptr [rdi]
    inc rdi
    test cl, cl
    jz 2f
    cmp cl, 0
    jl 1b
    inc rax
    jmp 1b
2:  ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl utf8_len
utf8_len:
    xor eax, eax                 # characters so far
1:  movzx ecx, byte ptr [rdi]
    inc rdi
    test ecx, ecx
    jz 2f                        # the terminator
    xor edx, edx
    cmp cl, -65                  # signed: 10xxxxxx is -128 ... -65
    setg dl                      # 1 for every byte that starts a character
    add rax, rdx
    jmp 1b
2:  ret
```
```c tests
long utf8_len(const char *s);
int main(void) {
    CHECK_INT(utf8_len(""), 0);
    CHECK_INT(utf8_len("hello"), 5);
    CHECK_INT(utf8_len("caf\xc3\xa9"), 4);
    CHECK_INT(utf8_len("\xe2\x82\xb9" "5"), 2);
    CHECK_INT(utf8_len("\xf0\x9f\x98\x80\xf0\x9f\x98\x80"), 2);
    return CM_DONE();
}
```
- **L10** `edx` is cleared before `cmp`, because `xor` changes the flags.
- **L11–L12** One signed comparison sorts all 256 byte values into "starts a character" and "doesn't". The starter skipped every byte above 127, so it lost the *starting* bytes of accented letters as well.
- **L13** Adding 0 or 1 avoids a second branch, so mixed text causes no mispredictions.
:::

## 12.10 SSE4.2: string instructions for vector registers

SSE4.2 brought four instructions that compare 16 characters with 16 others *in all combinations*. The most useful one is `pcmpistri`. It treats both operands as text that ends at the first 0. An immediate byte chooses the question:

| Immediate | Question | Use |
|---|---|---|
| `0x00` | which character of the text is one of *this set*? | find any separator |
| `0x04` | which character lies in one of *these ranges*? | find a letter or digit |
| `0x08` | where do the two strings differ? (with `0x10` negation) | compare |
| `0x0C` | where does *this word* begin? | search |

The answer comes in `ecx` (the position of the first hit, or 16) and in the flags: **CF = 1** if there was a hit, and **ZF = 1** if the text ended in this block.

It looks like magic, but it takes about 10 cycles. For a single character, `pcmpeqb` with `pmovmskb` (section 12.6) is faster. For a set of up to 16 characters, `pcmpistri` is very convenient. For heavy work, modern parsers use `pshufb` as a table instead.

:::exercise Find the first separator
Write `long find_any(const char *s, const char *set)` in x86-64: the position of the first character of `s` that occurs in `set`, or −1. `s` is aligned to 16 bytes, and `set` is a 16-byte block, padded with zeros.
:::hint
Load the set once. In the loop: `pcmpistri xmm0, xmmword ptr [rdi + rax], 0`, then `jc` for a hit and `jz` for the end, in this order.
:::
```asm starter
    .intel_syntax noprefix
    .text
    .globl find_any
find_any:
    movdqu xmm0, xmmword ptr [rsi]
    xor eax, eax
1:  pcmpistri xmm0, xmmword ptr [rdi + rax], 0
    jz 3f
    jc 2f
    add rax, 16
    jmp 1b
2:  add rax, rcx
    ret
3:  mov rax, -1
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl find_any
find_any:
    movdqu xmm0, xmmword ptr [rsi]                 # the set
    xor eax, eax
1:  pcmpistri xmm0, xmmword ptr [rdi + rax], 0     # equal to any of them?
    jc 2f                                          # a hit in this block
    jz 3f                                          # no hit, and the text ends here
    add rax, 16
    jmp 1b
2:  add rax, rcx                                   # block start + position in the block
    ret
3:  mov rax, -1
    ret
```
```c tests
long find_any(const char *s, const char *set);
int main(void) {
    static const char set[16] = " ,;\t\n";
    static char s[64] __attribute__((aligned(16)));
    strcpy(s, "assembly");
    CHECK_INT(find_any(s, set), -1);
    strcpy(s, "name;value");
    CHECK_INT(find_any(s, set), 4);
    strcpy(s, "averyveryverylongword, then more");
    CHECK_INT(find_any(s, set), 21);
    strcpy(s, "exactly16letters");
    CHECK_INT(find_any(s, set), -1);
    strcpy(s, "");
    CHECK_INT(find_any(s, set), -1);
    return CM_DONE();
}
```
- **L7** The block is aligned, so reading 16 bytes never crosses into the next page (section 12.4).
- **L8–L9** Hit first, then the end. The starter asked in the other order, and so it missed hits in the *last* block, where both flags are set.
- **L12** `ecx` counts from the start of the block.
:::

## This module on one page

- A C string ends with a 0 byte. Its length isn't stored anywhere.
- `rep movsb` copies and `rep stosb` fills. `rcx` holds the count, `rdi` the destination, `rsi` the source.
- Compare characters as **unsigned** bytes in `strcmp`.
- Reading beyond the end is safe only inside the same 4 KiB page. Aligned 8- or 16-byte reads never cross one.
- If the blocks overlap, copy backwards when the destination is above the source.
- In UTF-8, count the bytes that are not `10xxxxxx`.

**Common mistakes**

| Mistake | Remedy |
|---|---|
| A buffer without room for the final 0 | reserve length + 1 |
| `repne scasb` leaves `rdi` one too far | it points *after* the match |
| Using `rep` with the direction flag set | leave DF clear (`cld`): the ABI expects that |
| Printing garbage after the text | the terminator is missing |

## Challenge questions

1. **Why is `repne scasb` slow?** Explain why `repne scasb` (a single instruction) is slower than a loop of simple instructions, while `rep movsb` (also a single instruction) can be faster than any loop for large copies.

:::answer Answer
Both are microcoded, but the microcode is optimised very differently. `rep movsb`/`rep stosb` were deliberately accelerated (ERMS): for large sizes the microcode copies whole cache lines internally, without per-byte work, approaching the memory bandwidth, and it can avoid reading destination lines that will be completely overwritten. `repne scasb` and `repe cmpsb` were never given that treatment: they still process one element per iteration with a data-dependent exit after each one, at roughly 1 byte per 1–2 cycles. That's slower than a simple byte loop on modern cores (which can run more than one iteration per cycle) and far slower than SSE2 (16 bytes per compare). The lesson: an instruction's existence says nothing about its speed; check the optimisation manuals or measure.
:::

2. **Finding the zero after haszero.** Once `haszero` reports a zero byte in the 8 bytes loaded from `p`, how do you compute the index of the first zero byte, and why is the lowest flagged byte always correct even though higher bytes can be false positives?

:::answer Answer
Compute `m = (x − 0x01…01) & ~x & 0x80…80`; then `tzcnt rax, m` / `shr rax, 3` gives the byte index (each byte contributes its bit 7, so bit 8k + 7 for byte k; dividing the bit index by 8 gives k). On a little-endian machine the byte at the lowest address is the least significant, so the lowest set bit is the first zero byte in memory order.

False positives arise only from borrows: subtracting `0x01` from a zero byte borrows from the byte above it, which can turn a `0x01` byte into `0xFF` and flag it. A borrow can only propagate *upward* from a real zero byte, so every false positive lies above (at a higher address than) a true zero byte. Below the first real zero, no borrow can occur, so no byte is flagged. Hence the lowest flagged byte is always a real zero.
:::

3. **memmove with string instructions.** Write the x86-64 core of `memmove(dst, src, n)` using `rep movsb`, handling both overlap directions.

:::answer Answer
```asm norun
my_memmove:                    # rdi = dst, rsi = src, rdx = n
    mov rax, rdi               # return value
    mov rcx, rdx
    cmp rdi, rsi
    jbe 1f                     # dst <= src: forward is safe
    lea r8, [rsi + rdx]
    cmp rdi, r8
    jae 1f                     # dst beyond the end of src: no overlap, forward is fine
    lea rsi, [rsi + rdx - 1]   # overlap with dst above src: copy backward
    lea rdi, [rdi + rdx - 1]   # from the last byte
    std                        # direction flag: decrement
    rep movsb
    cld                        # the ABI requires DF = 0 on return
    ret
1:  rep movsb                  # forward
    ret
```

Comparisons are unsigned because they compare addresses. The backward path must restore DF = 0 before returning, or every subsequent string instruction in the program (including inside the C library) would run backward. Backward `rep movsb` isn't accelerated by ERMS, so real implementations copy backward with SIMD loads and stores instead.
:::

## Plan your project: strlen three ways

Implement `strlen` three ways in x86-64, check them against the C library's `strlen` on many strings, and time them on a 1 MiB string:

1. `strlen_byte`: the byte loop of 12.1.
2. `strlen_word`: 8 bytes per iteration with the has-zero-byte trick, reading **aligned** words only (round the start down to a multiple of 8 and mask off the bytes before the string).
3. `strlen_sse2`: 16 bytes per iteration with `pcmpeqb`/`pmovmskb`, aligned loads, the same masking.

**Design decisions**

- *Alignment and the first word.* For `p` not a multiple of 8, load the aligned word containing `p` and make the bytes *before* `p` non-zero, so they can't be mistaken for the terminator: OR them with `0xFF` (a mask built by shifting all ones left by 8 × (p mod 8) bits, then inverted).
- *Finding the position.* `tzcnt` of the has-zero mask (word version) or of the `pmovmskb` mask (SSE2 version).
- *Testing.* Strings of every length from 0 to 100, starting at every offset from 0 to 31 within a buffer: 3 300 comparisons with glibc's `strlen`. Include bytes ≥ 0x80 and bytes equal to 0x01 and 0x80, which stress the has-zero trick.
- *Timing.* A 1 MiB string of `'a'`, `rdtsc`, best of several runs, reported in bytes per cycle.

**Milestones**: (1) `strlen_byte` and the test harness; (2) `strlen_word` on aligned strings; (3) the misaligned start; (4) `strlen_sse2`; (5) timings.

**Extensions**: an AVX2 version (32 bytes, `vpcmpeqb`/`vpmovmskb`); `memchr` with the same structure; compare with glibc, which also unrolls and uses several vectors per iteration.

:::answer Full solution with line-by-line explanation
```c perf
#include <stdio.h>
#include <string.h>
#include <stdlib.h>
#include <x86intrin.h>

size_t strlen_byte(const char *s);
size_t strlen_word(const char *s);
size_t strlen_sse2(const char *s);

__asm__(
".intel_syntax noprefix\n"
"    .text\n"
"    .globl strlen_byte, strlen_word, strlen_sse2\n"
"strlen_byte:\n"
"    mov rax, rdi\n"
"1:  cmp byte ptr [rax], 0\n"
"    je 2f\n"
"    inc rax\n"
"    jmp 1b\n"
"2:  sub rax, rdi\n"
"    ret\n"
"strlen_word:\n"
"    mov rax, rdi\n"
"    and rax, -8\n"                        /* aligned word containing s[0] */
"    mov ecx, edi\n"
"    and ecx, 7\n"
"    shl ecx, 3\n"                         /* bits before the string start */
"    mov rdx, -1\n"
"    shl rdx, cl\n"
"    not rdx\n"                            /* ones in the bytes before s */
"    mov r8, qword ptr [rax]\n"
"    or r8, rdx\n"                         /* those bytes can't look like a zero */
"    movabs r9, 0x0101010101010101\n"
"    movabs r10, 0x8080808080808080\n"
"3:  mov rcx, r8\n"
"    sub rcx, r9\n"
"    not r8\n"
"    and rcx, r8\n"
"    and rcx, r10\n"                       /* haszero mask */
"    jnz 4f\n"
"    add rax, 8\n"
"    mov r8, qword ptr [rax]\n"            /* next aligned word */
"    jmp 3b\n"
"4:  tzcnt rcx, rcx\n"
"    shr ecx, 3\n"                         /* index of the zero byte in the word */
"    add rax, rcx\n"
"    sub rax, rdi\n"
"    ret\n"
"strlen_sse2:\n"
"    mov rax, rdi\n"
"    and rax, -16\n"                       /* aligned 16-byte block containing s[0] */
"    mov ecx, edi\n"
"    and ecx, 15\n"                        /* offset of s in the block */
"    pxor xmm0, xmm0\n"
"    movdqa xmm1, xmmword ptr [rax]\n"
"    pcmpeqb xmm1, xmm0\n"
"    pmovmskb edx, xmm1\n"                 /* bit k = 1 if byte k is zero */
"    shr edx, cl\n"                        /* drop the bytes before s ... */
"    shl edx, cl\n"                        /* ... keeping positions aligned */
"5:  test edx, edx\n"
"    jnz 6f\n"
"    add rax, 16\n"
"    movdqa xmm1, xmmword ptr [rax]\n"
"    pcmpeqb xmm1, xmm0\n"
"    pmovmskb edx, xmm1\n"
"    jmp 5b\n"
"6:  tzcnt edx, edx\n"
"    add rax, rdx\n"
"    sub rax, rdi\n"
"    ret\n"
".att_syntax prefix\n");

static double best_rate(size_t (*f)(const char *), const char *s, size_t n) {
    unsigned long long best = ~0ULL;
    for (int r = 0; r < 20; r++) {
        unsigned long long t0 = __rdtsc();
        size_t len = f(s);
        unsigned long long t = __rdtsc() - t0;
        if (len != n) { printf("wrong length!\n"); exit(1); }
        if (t < best) best = t;
    }
    return (double)n / best;
}

int main(void) {
    static char buf[256];
    long errors = 0;
    for (int off = 0; off < 32; off++)
        for (int len = 0; len <= 100; len++) {
            memset(buf, 0xFF, sizeof buf);
            for (int i = 0; i < len; i++) buf[off + i] = (char)("\x01\x80za\xfe"[i % 5]);
            buf[off + len] = 0;
            size_t want = strlen(buf + off);
            errors += strlen_byte(buf + off) != want;
            errors += strlen_word(buf + off) != want;
            errors += strlen_sse2(buf + off) != want;
        }
    printf("correctness: %ld errors in %d calls\n", errors, 32 * 101 * 3);
    size_t n = 1 << 20;
    char *big = aligned_alloc(64, n + 64);
    memset(big, 'a', n);
    big[n] = 0;
    printf("strlen_byte %6.2f bytes/cycle\n", best_rate(strlen_byte, big, n));
    printf("strlen_word %6.2f bytes/cycle\n", best_rate(strlen_word, big, n));
    printf("strlen_sse2 %6.2f bytes/cycle\n", best_rate(strlen_sse2, big, n));
    printf("glibc       %6.2f bytes/cycle\n", best_rate(strlen, big, n));
    free(big);
    return 0;
}
```

- **L6–L8** The three assembly functions' prototypes.
- **L14–L21** `strlen_byte`: the byte loop of 12.1.
- **L22–L24** `strlen_word` starts at the aligned word containing the first byte (`and rax, -8` clears the low 3 bits).
- **L25–L32** Build a mask of ones over the bytes that precede the string within that word: shift all ones left by 8 × offset bits (that marks the bytes *from* the string start upward) and invert. ORing it into the first word forces those bytes to `0xFF`, so they can't be mistaken for a terminator. For an aligned string the shift is 0 and the mask is 0.
- **L33–L34** The two magic constants, loaded once.
- **L35–L43** The loop: compute the has-zero mask for the current word; if non-zero, stop; otherwise load the next aligned word. Every load is aligned, so none crosses a page boundary.
- **L44–L48** The lowest flagged bit is bit 8k + 7 for the first zero byte k: `tzcnt` / 8 gives k. The length is the address of that byte minus the start.
- **L49–L53** `strlen_sse2` aligns down to 16 bytes and computes the offset of the string within the block.
- **L54–L57** Compare 16 bytes with zero: `pcmpeqb` sets each byte to `0xFF` where the string byte was 0, and `pmovmskb` collects the top bit of each byte into a 16-bit mask in `edx`.
- **L58–L59** Shifting right then left by the offset clears the mask bits of the bytes before the string, while keeping the other bits in their positions.
- **L60–L66** Loop over aligned 16-byte blocks until a zero byte appears.
- **L67–L70** `tzcnt` gives the position of the first zero within the block.
- **L73–L83** `best_rate` times a function with `__rdtsc()` (the compiler intrinsic for `rdtsc`), keeps the best of 20 runs and checks the result.
- **L85–L98** The correctness test: every offset 0–31 and length 0–100, with bytes `0x01`, `0x80`, `0xFE` and letters that stress the has-zero trick, and `0xFF` bytes around the string so a function that reads before the start or past the end in the wrong way would see non-zero garbage.
- **L99–L107** Timing on a 1 MiB string of `'a'`, against glibc's own `strlen`.

Output from one run on an x86-64 cloud server (bytes per time-stamp-counter tick, which runs at the processor's nominal frequency, so a value above 1 for the byte loop just means the core ran faster than nominal; your numbers will differ):

```text
correctness: 0 errors in 9696 calls
strlen_byte   1.38 bytes/cycle
strlen_word   8.55 bytes/cycle
strlen_sse2  17.94 bytes/cycle
glibc        51.57 bytes/cycle
```

The word version is about 6 times faster than the byte loop and SSE2 about 13 times. glibc is faster still: it uses AVX2 (32 bytes per compare), processes several vectors per iteration, and combines their masks before branching once. The structure, though, is exactly this one: aligned loads, a mask for the first block, compare, move-mask, `tzcnt`.
:::

## Five books, one chapter

:::merge
all: A string is a loop with a condition for the end. Make it correct byte by byte, then make it fast with larger steps.
hyde | has two chapters for it: number-to-text conversion, and the string instructions including the SIMD ones and the danger at page borders.
kusswurm | counts, compares, copies and reverses arrays with the string instructions, and returns to text with SIMD in the advanced chapter.
differ: Hyde also uses strings that carry their length, while C strings end with a zero. The zero costs a search for the end every time, and the length costs a few bytes. Sections 12.4 and 12.10 are about making the search cheap.
:::

**Further reading on this topic**

:::books
duntemann | Chapters 9 and 11 | Builds a hex-dump program step by step, then covers the string instructions
hackers | Chapter 6 | Finding a zero byte in a word, and similar searches
:::
