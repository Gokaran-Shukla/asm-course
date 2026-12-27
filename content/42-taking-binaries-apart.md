---
title: "Taking Programs Apart by Machine"
part: Part VII · The Complete Picture
focus: ★★ Deeper
time: 8 h
tag: How disassemblers, coverage tools, taint trackers and automatic test finders work, each one built small enough to read.
first: 1,2,3
summary: The tools that examine machine code, from the inside. Why it is hard to know where an instruction begins; linear sweep and recursive traversal; an instruction-length decoder; instrumentation with counters that leave the flags alone; following untrusted input with taint tracking, exact to the bit; exploring every path of a program with symbolic execution. Project - a small disassembler that isn't fooled by data between the code.
---

In Module 19 *you* read machine code. This module is about programs that read it: disassemblers, coverage counters, taint trackers and symbolic executors. They sound like magic, but each one rests on a single idea that fits on a page. You will build all four in miniature, on programs of your own.

:::start
plain: A watchmaker can open a watch in several ways. She can take it apart and draw every wheel (a disassembler). She can put a tiny counter on a wheel and let the watch run (instrumentation). She can put dye on one wheel and see where the colour turns up (taint tracking). Or she can work out on paper which position of the crown makes the bell ring (symbolic execution).
can: explain why two disassemblers can disagree about the same bytes
can: insert a counter into a loop without changing what the loop does
can: follow which output bits depend on untrusted input
can: let a program find the input that reaches a rare branch
words: opcode, immediate, machine code, basic block, flags, red zone, mask
:::

## 42.1 Where does an instruction begin?

x86 instructions are 1 to 15 bytes long, and nothing marks their beginnings. You know where the second one starts only when you have decoded the first. On ARM64 every instruction has four bytes, and the problem hardly exists.

The simple method is a **linear sweep**: start at the first byte, decode, move on by the length, repeat. `objdump -d` works this way. It goes wrong when *data* lies between the instructions, such as a jump table or a constant.

The program below holds three data bytes that a `jmp` skips. The first is `B8`, which is also the opcode of `mov eax, imm32`:

```c
#include <stdio.h>
/* mov eax,5 | jmp +3 | three data bytes | add eax,edi | ret */
static const unsigned char code[] = {0xB8,5,0,0,0, 0xEB,3, 0xB8,0x90,0x48, 0x01,0xF8, 0xC3};

static int show(int at) {                       /* prints one instruction, returns its length */
    const unsigned char *p = code + at;
    printf("%3d: ", at);
    if (*p == 0xB8) { printf("mov eax, 0x%x\n", p[1] | p[2] << 8 | p[3] << 16 | (unsigned)p[4] << 24); return 5; }
    if (*p == 0xEB) { printf("jmp %d\n", at + 2 + (signed char)p[1]); return 2; }
    if (*p == 0x01) { printf("add eax, edi\n"); return 2; }
    if (*p == 0xC3) { printf("ret\n"); return 1; }
    printf(".byte 0x%02x\n", *p); return 1;
}
int main(void) {
    puts("linear sweep:");
    for (int at = 0; at < (int)sizeof code; ) at += show(at);
    puts("following the jumps:");
    for (int at = 0; ; ) {
        int len = show(at);
        if (code[at] == 0xC3) break;
        at = code[at] == 0xEB ? at + 2 + (signed char)code[at + 1] : at + len;
    }
    return 0;
}
```

The linear sweep takes the data byte for a `mov` and swallows the `add` with it. The `add` has vanished from the listing. The second method, **recursive traversal**, decodes only what the program can reach: after a `jmp` it goes on at the target, and after a conditional jump at both places. IDA and Ghidra work this way.

It has its own blind spot: `jmp rax`. The target is known only when the program runs. Real tools recognise the usual patterns of jump tables (section 9.4) and guess the rest. In general, separating code from data can't be solved exactly. So treat a disassembly as a very good opinion.

:::exercise How long is this instruction?
Write `int insn_len(const unsigned char *p)` in x86-64. It returns the length for these opcodes, and 0 for all the others:

| Opcode byte | Instruction | Length |
|---|---|---|
| `50`–`5F` | push, pop | 1 |
| `70`–`7F` | jcc rel8 | 2 |
| `90`, `C3` | nop, ret | 1 |
| `B8`–`BF` | mov r32, imm32 | 5 |
| `E8`, `E9` | call, jmp rel32 | 5 |
| `EB` | jmp rel8 | 2 |
:::hint
Opcodes above 7F are negative as signed bytes. A range test needs only one comparison: subtract the lower end, then compare *unsigned* with the width.
:::
```asm starter
    .intel_syntax noprefix
    .text
    .globl insn_len
insn_len:
    movsx ecx, byte ptr [rdi]
    mov eax, 1
    lea edx, [rcx - 0x50]
    cmp edx, 0x0f
    jbe 9f
    cmp ecx, 0x90
    je 9f
    cmp ecx, 0xc3
    je 9f
    mov eax, 2
    lea edx, [rcx - 0x70]
    cmp edx, 0x0f
    jbe 9f
    cmp ecx, 0xeb
    je 9f
    mov eax, 5
    lea edx, [rcx - 0xb8]
    cmp edx, 7
    jbe 9f
    lea edx, [rcx - 0xe8]
    cmp edx, 1
    jbe 9f
    xor eax, eax
9:  ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl insn_len
insn_len:
    movzx ecx, byte ptr [rdi]            # an opcode is an unsigned byte
    mov eax, 1
    lea edx, [rcx - 0x50]
    cmp edx, 0x0f                        # 50..5F: push and pop
    jbe 9f
    cmp ecx, 0x90
    je 9f
    cmp ecx, 0xc3
    je 9f
    mov eax, 2
    lea edx, [rcx - 0x70]
    cmp edx, 0x0f                        # 70..7F: conditional jumps
    jbe 9f
    cmp ecx, 0xeb
    je 9f
    mov eax, 5
    lea edx, [rcx - 0xb8]
    cmp edx, 7                           # B8..BF: mov r32, imm32
    jbe 9f
    lea edx, [rcx - 0xe8]
    cmp edx, 1                           # E8, E9: call and jmp
    jbe 9f
    xor eax, eax                         # unknown
9:  ret
```
```c tests
int insn_len(const unsigned char *p);
int main(void) {
    unsigned char b[1]; int bad = 0;
    for (int i = 0; i < 256; i++) {
        int want = 0;
        if ((i >= 0x50 && i <= 0x5f) || i == 0x90 || i == 0xc3) want = 1;
        if ((i >= 0x70 && i <= 0x7f) || i == 0xeb) want = 2;
        if ((i >= 0xb8 && i <= 0xbf) || i == 0xe8 || i == 0xe9) want = 5;
        b[0] = (unsigned char)i;
        bad += insn_len(b) != want;
    }
    CHECK_INT(bad, 0);
    b[0] = 0xc3; CHECK_INT(insn_len(b), 1);
    b[0] = 0xb8; CHECK_INT(insn_len(b), 5);
    b[0] = 0x55; CHECK_INT(insn_len(b), 1);
    return CM_DONE();
}
```
- **L5** `movzx` instead of `movsx`. With sign extension, C3 becomes FFFFFFC3 and never equals 0xc3.
- **L7–L9** One comparison for a range. Values below 50 wrap around to huge unsigned numbers, so `jbe` refuses them too.
- **L6, L14, L20** The answer is loaded *before* the comparisons, because `mov` doesn't touch the flags, and all the exits share one `ret`.
:::

:::quiz single
Why does recursive traversal find the `add` in the example, although linear sweep doesn't?
- [ ] It knows the x86 opcodes better
- [x] It goes on decoding at the target of the `jmp`, so it never looks at the data bytes
- [ ] It runs the program
- [ ] It decodes from the end to the beginning
> Both use the same decoder. The difference is only *where* they start decoding next.
:::

## 42.2 Instrumentation: counters in the works

Which parts of your program did the tests reach? How often did the loop run? **Instrumentation** answers by inserting small pieces of code. The natural place is once per **basic block**, a stretch without jumps in or out, because its instructions always run together. `gcc --coverage` inserts counters at compile time. Valgrind, Pin and DynamoRIO do it while the program runs, without the source.

The inserted code must be invisible to the program. In assembly that means: no register changed, no flag changed, no byte of the red zone touched.

```asm
    .intel_syntax noprefix
    .bss
hits:   .zero 24                         # one counter for each basic block
    .section .rodata
fmt:    .string "steps %ld  even %ld  odd %ld\n"
    .text
.macro HIT n
    inc qword ptr hits[rip + 8*\n]
.endm
    .globl main
main:
    push rbx
    mov rbx, 27                          # the famous start value of the Collatz rule
1:  cmp rbx, 1
    je 4f
    HIT 0
    test bl, 1
    jnz 2f
    HIT 1
    shr rbx                              # even: halve it
    jmp 1b
2:  HIT 2
    lea rbx, [rbx + 2*rbx + 1]           # odd: 3x + 1
    jmp 1b
4:  lea rdi, fmt[rip]
    mov rsi, hits[rip]
    mov rdx, hits[rip + 8]
    mov rcx, hits[rip + 16]
    xor eax, eax
    call printf@PLT
    xor eax, eax
    pop rbx
    ret
```

Here `inc` is harmless, because at each `HIT` no flag is still needed. Notice that one counter is superfluous: steps = even + odd. Good tools count only as many places as necessary and calculate the rest.

:::exercise A counter nobody notices
`sum_below(n)` adds 0 + 1 + … + (n − 1) for n ≥ 1. The counter `blocks` stands at a nasty place: between the `cmp` and the `jb`. The starter's `add` overwrites the carry flag, and the loop ends too early. Repair the counter so that it works *between any two instructions*: it may not change a flag or a register. (Here it may use the stack, because the function has no data in the red zone.)
:::hint
`mov`, `lea`, `push` and `pop` don't touch the flags. Is there an addition that isn't called `add`?
:::
```asm starter
    .intel_syntax noprefix
    .bss
    .globl blocks
blocks: .zero 8
    .text
    .globl sum_below
sum_below:
    xor eax, eax
    xor edx, edx
1:  add rax, rdx
    lea rdx, [rdx + 1]
    cmp rdx, rdi
    add qword ptr blocks[rip], 1
    jb 1b
    ret
```
```asm solution
    .intel_syntax noprefix
    .bss
    .globl blocks
blocks: .zero 8
    .text
    .globl sum_below
sum_below:
    xor eax, eax
    xor edx, edx
1:  add rax, rdx
    lea rdx, [rdx + 1]
    cmp rdx, rdi
    push rax                             # borrow a register
    mov rax, blocks[rip]
    lea rax, [rax + 1]                   # an addition without flags
    mov blocks[rip], rax
    pop rax                              # and give it back
    jb 1b                                # still sees the flags of cmp
    ret
```
```c tests
long sum_below(long n);
extern long blocks;
int main(void) {
    CHECK_INT(sum_below(1), 0);  CHECK_INT(blocks, 1);
    CHECK_INT(sum_below(10), 45); CHECK_INT(blocks, 11);
    CHECK_INT(sum_below(1000), 499500); CHECK_INT(blocks, 1011);
    return CM_DONE();
}
```
- **L13, L17** `push` and `pop` leave the flags alone. In a leaf function that keeps data in the red zone, first move `rsp` down with `lea rsp, [rsp - 128]`.
- **L15** `lea` calculates without touching a flag. `inc` would do here too, because it spares the carry flag, but it changes the zero flag, and the next place may be a `jz`.
- **L18** The jump sees exactly what `cmp` left behind.
- The price is five instructions instead of one. That is why real tools first check whether the flags are still needed ("liveness analysis"), and usually they aren't.
:::

:::quiz multi
Which of these can change the behaviour of an instrumented program?
- [x] The counter uses a register that the program needs later
- [x] The counter pushes onto the stack inside a leaf function that uses the red zone
- [x] Two threads increase the same counter, and the program becomes much slower
- [ ] The counter is placed at the start of a block, and all the flags are dead there
> The third point doesn't change the *results* but the timing: the cache line of the counter travels between the cores (Module 21). A race that you were hunting may disappear.
:::

## 42.3 Taint tracking: where does the input go?

Mark all the bytes that come from outside: they are **tainted**. Let every instruction pass the mark on. If a tainted value reaches a sensitive place, such as an array index, a jump target or a length for `memcpy`, raise the alarm. Tools like libdft, or Clang's DataFlowSanitizer, do this for real programs with a second, *shadow* memory that holds the marks.

The rule per instruction is the interesting part:

| Instruction | Simple rule: the result is tainted if | Exact, bit by bit |
|---|---|---|
| `mov d, s` | s is | copy the marks |
| `mov d, imm` | never | clear the marks |
| `xor d, s` | either is | or of the marks |
| `xor d, d` | never! The result is always 0 | clear the marks |
| `add d, s` | either is | a mark can travel upwards with the carries |
| `and d, s` | either is | see the exercise |

A rule that marks too much gives false alarms (**overtainting**). A rule that forgets marks misses real problems (**undertainting**). And one path remains that no such rule sees:

```c
#include <stdio.h>
typedef struct { unsigned v, t; } tv;                       /* a value and its marks */
static tv k(unsigned v)     { return (tv){v, 0}; }          /* a constant is clean */
static tv input(unsigned v) { return (tv){v, ~0u}; }        /* input is dirty */
static tv xor_(tv a, tv b)  { return (tv){a.v ^ b.v, a.t | b.t}; }
static tv shr_(tv a, int n) { return (tv){a.v >> n, a.t >> n}; }
int main(void) {
    tv x = input(0xABCD1234);
    tv y = shr_(x, 24);
    printf("x >> 24        value %08x  marks %08x\n", y.v, y.t);
    tv z = xor_(y, k(0xFF00));
    printf("... ^ 0xFF00   value %08x  marks %08x\n", z.v, z.t);
    tv copy = k(0);                                          /* copy x bit by bit, using only if */
    for (int i = 0; i < 32; i++) if (x.v >> i & 1) copy.v |= 1u << i;
    printf("copied by if   value %08x  marks %08x\n", copy.v, copy.t);
    return 0;
}
```

The last line shows an exact copy of the input that is completely "clean". The information went through the *jumps*, not through the data. This is an **implicit flow**. Constant-time code (section 24.5) avoids secret-dependent branches for a related reason.

:::exercise The exact marks of `and`
Write `unsigned long and_taint(unsigned long a, unsigned long ta, unsigned long b, unsigned long tb)`. `ta` and `tb` hold a 1 for each tainted bit. Return the marks of `a & b`, exactly: a result bit is tainted only if changing tainted input bits can change it. A clean 0 on one side makes the result 0, whatever the other side is.
:::hint
Three cases make a bit tainted: both sides are tainted, or one side is tainted and the other one is a 1.
:::
```asm starter
    .intel_syntax noprefix
    .text
    .globl and_taint
and_taint:
    mov rax, rsi
    or rax, rcx
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl and_taint
and_taint:
    or rdi, rsi                          # a, or tainted: "can be 1"
    or rdx, rcx                          # b, or tainted: "can be 1"
    lea rax, [rsi]
    or rax, rcx                          # at least one side is tainted
    and rax, rdi
    and rax, rdx                         # and both sides can be 1
    ret
```
```c tests
unsigned long and_taint(unsigned long a, unsigned long ta, unsigned long b, unsigned long tb);
int main(void) {
    int bad = 0;                                          /* try every change of every tainted bit */
    for (int a = 0; a < 8; a++) for (int ta = 0; ta < 8; ta++)
    for (int b = 0; b < 8; b++) for (int tb = 0; tb < 8; tb++) {
        unsigned long want = 0;
        for (int i = 0; i < 8; i++) for (int j = 0; j < 8; j++)
            want |= ((a ^ (i & ta)) & (b ^ (j & tb))) ^ (a & b);
        bad += and_taint(a, ta, b, tb) != want;
    }
    CHECK_INT(bad, 0);
    CHECK_UINT(and_taint(~0UL, ~0UL, 0xFF, 0), 0xFF);     /* x & 0xFF: only the low byte is dirty */
    CHECK_UINT(and_taint(5, ~0UL, 0, 0), 0);              /* x & 0 is clean */
    return CM_DONE();
}
```
- **L5–L6** A bit "can be 1" if it is 1 now, or if somebody outside controls it.
- **L7–L8** `lea rax, [rsi]` is a plain copy. Something must be tainted, or the result can't change.
- **L9–L10** If one side can't be 1, the result is always 0. This gives the three cases of the hint at once.
- The test needs no formula: it changes the tainted bits in every possible way and collects which result bits move. When you invent a rule, test it against its *definition*.
:::

:::quiz single
A program calculates `index = input & 15` and then reads `table[index]`, where the table has 16 elements. An exact taint tracker raises an alarm. Is the program broken?
- [ ] Yes: a tainted index is always a bug
- [x] No: the index is tainted, but it is always in range. Taint says "influenced", not "dangerous"
- [ ] No: `and` always clears the marks
- [ ] The question can't be answered without running it
> Four bits of the index stay tainted, and that is correct. Whether an influenced value is *checked* is another question. Tools therefore let you name places that clean a value ("sanitizers").
:::

## 42.4 Symbolic execution: calculate with "x"

A test runs the program with one value. **Symbolic execution** runs it with an *unknown*, x, and carries formulas instead of numbers. At a branch it follows both sides and writes down the condition of each. At the end of every path stands a list of conditions, and a **solver** finds an x that satisfies them all, or proves that there is none.

This little machine has one register, which starts with an input byte x. Its content is always of the form a·x + b:

```c
#include <stdio.h>
enum { MUL, ADD, JGT, JEQ, END };
struct ins { int op, arg, to; };
static const struct ins prog[] = {
    {MUL, 3, 0}, {ADD, 10, 0},             /* r = 3x + 10 */
    {JGT, 400, 5},                          /* if r > 400 goto 5 */
    {JEQ, 100, 7},                          /* if r == 100 goto 7 */
    {END, 'A', 0},
    {JEQ, 402, 8},                          /* if r == 402 goto 8 */
    {END, 'B', 0}, {END, 'C', 0}, {END, 'D', 0}};
struct cond { int a, b, kind, k; };         /* a*x + b  (kind)  k */
static const char *name[] = {">", "<=", "==", "!="};
static int holds(struct cond c, int x) {
    int r = c.a * x + c.b;
    return c.kind == 0 ? r > c.k : c.kind == 1 ? r <= c.k : c.kind == 2 ? r == c.k : r != c.k;
}
static void explore(int pc, int a, int b, struct cond *cs, int n) {
    for (;; pc++) {
        struct ins i = prog[pc];
        if (i.op == MUL) { a *= i.arg; b *= i.arg; }
        else if (i.op == ADD) b += i.arg;
        else if (i.op == END) {
            printf("%c:", i.arg);
            for (int j = 0; j < n; j++) printf(" %dx+%d %s %d%s", cs[j].a, cs[j].b, name[cs[j].kind], cs[j].k, j < n - 1 ? " and" : "");
            for (int x = 0; x < 256; x++) {               /* the solver: 256 values are quickly tried */
                int ok = 1;
                for (int j = 0; j < n; j++) ok &= holds(cs[j], x);
                if (ok) { printf("  ->  x = %d\n", x); return; }
            }
            puts("  ->  impossible"); return;
        } else {
            int kind = i.op == JGT ? 0 : 2;
            struct cond left[8];
            for (int j = 0; j < n; j++) left[j] = cs[j];
            left[n] = (struct cond){a, b, kind, i.arg};
            explore(i.to, a, b, left, n + 1);              /* the jump is taken ... */
            cs[n++] = (struct cond){a, b, kind + 1, i.arg}; /* ... or not: go on here */
        }
    }
}
int main(void) { struct cond cs[8]; explore(0, 1, 0, cs, 0); return 0; }
```

Read the output line by line. For three endings the machine has invented a test input. For D it has *proved* that no input gets there: 3x + 10 = 402 has no whole-number solution. Random testing would find the C branch only once in 256 tries, and with a 32-bit input once in four billion.

Real tools (KLEE, angr, Triton) do the same with real instructions, and use an SMT solver such as Z3 instead of the loop over 256 values. Their natural enemy is **path explosion**: a loop with 30 independent `if`s has 2³⁰ paths. **Concolic** execution, a mixture of concrete and symbolic, therefore follows one real run and turns round one condition at a time.

:::quiz single
A program compares `sha256(input)` with a fixed value. What does symbolic execution make of it?
- [ ] It finds the input at once
- [ ] It proves that the branch can't be reached
- [x] It writes down a huge formula, and the solver gives up
- [ ] It ignores the branch
> The conditions are correct but as hard as breaking the hash. Solvers aren't magic, and this is good news for cryptography.
:::

## This module on one page

- Linear sweep: decode, step on by the length. Data between the code confuses it.
- Recursive traversal: follow the jumps. Indirect jumps confuse it.
- Instrumentation: one counter per basic block, and no trace in registers, flags or red zone.
- Taint: marks travel with the data. Exact rules reduce false alarms. Implicit flows escape.
- Symbolic execution: formulas instead of values, both sides of every branch, and a solver at the end.

| Symptom | Likely cause |
|---|---|
| The listing shows nonsense in the middle of a function | data between the code, or a wrong start address |
| The program behaves differently with counters | flags, red zone, or changed timing |
| Everything is tainted after a second | overtainting: missing rules for `xor r, r` and constants |
| The path explorer never ends | path explosion in a loop: limit the depth |

## Challenge questions

1. **Hidden instructions.** Can a sequence of bytes be *two* valid programs, depending on where you start?

:::answer Answer
Yes. In `EB FF C0`, the jump at offset 0 goes to offset 1, in the middle of itself. There `FF C0` is `inc eax`. The byte `FF` belongs to two instructions, and both really run. Neither of the two listings alone is right. Because of overlapping instructions, a disassembler has to record *for each start address* what is there, instead of cutting the bytes into slices once. On processors with fixed-length, aligned instructions this can't happen.
:::

2. **How few counters?** A function consists of an `if`/`else` followed by common code: blocks A (test), B (then), C (else), D (after). How many counters do you need to know how often each block ran?

:::answer Answer
Two. A and D always run equally often, and A = B + C. So count, for example, A and B; then C = A − B and D = A. In general you need counters only on the edges of the flow graph that are *not* part of a spanning tree: (edges) − (blocks) + 1, when the exit is connected with the entry. Here: 5 edges (including D → A), 4 blocks, 2 counters. Put the tree on the edges that run most often, and the program hardly slows down.
:::

## Plan your project: a disassembler that isn't fooled

Write a disassembler for a small part of x86-64. It takes the bytes of a function, finds out by recursive traversal which are code, and prints a listing in which the rest appears as data.

**Design decisions**

- *Two passes.* First mark the beginning of every instruction that can be reached. Print afterwards, in the order of the addresses.
- *A work list.* Conditional jumps have two successors. Put one on a list, and go on with the other.
- *A mark per byte.* "Seen already" ends the loops, because loops in the program would otherwise be loops in your tool.
- *Honesty.* An unknown opcode ends the path, and is printed as data.

**Milestones**: (1) the length decoder; (2) traversal without conditional jumps; (3) the work list; (4) the listing; (5) a function with a loop and a data island as the test.

**Extensions**: REX prefixes; labels at jump targets; read the bytes from an ELF file of your own with the header reader of section 22.10.

:::answer Full solution with line-by-line explanation
```c
#include <stdio.h>
#include <string.h>
/* count to 10 with a loop, then jump over an island of data */
static const unsigned char code[] = {
    0x31,0xC0,                    /*  0  xor eax, eax   */
    0xB9,10,0,0,0,                /*  2  mov ecx, 10    */
    0x01,0xC8,                    /*  7  add eax, ecx   */
    0x83,0xE9,1,                  /*  9  sub ecx, 1     */
    0x75,0xF9,                    /* 12  jnz 7          */
    0xEB,4,                       /* 14  jmp 20         */
    0xB8,'a','s','m',             /* 16  data           */
    0xC3 };                       /* 20  ret            */
enum { N = sizeof code };
static const char *reg[] = {"eax","ecx","edx","ebx","esp","ebp","esi","edi"};
static const char *cc[] = {"o","no","b","ae","z","nz","be","a","s","ns","p","np","l","ge","le","g"};

/* decode one instruction: text, length (0 = unknown), jump target or -1, does it go on afterwards? */
static int decode(int at, char *txt, int *target, int *falls) {
    const unsigned char *p = code + at;
    int op = p[0], left = N - at;
    *target = -1; *falls = 1;
    if (op == 0xC3) { strcpy(txt, "ret"); *falls = 0; return 1; }
    if (op >= 0xB8 && op <= 0xBF && left >= 5) {
        sprintf(txt, "mov %s, %d", reg[op - 0xB8], p[1] | p[2] << 8 | p[3] << 16 | p[4] << 24); return 5; }
    if ((op == 0x01 || op == 0x29 || op == 0x31) && left >= 2 && p[1] >= 0xC0) {
        sprintf(txt, "%s %s, %s", op == 0x01 ? "add" : op == 0x29 ? "sub" : "xor", reg[p[1] & 7], reg[p[1] >> 3 & 7]); return 2; }
    if (op == 0x83 && left >= 3 && p[1] >= 0xC0) {
        static const char *alu[] = {"add","or","adc","sbb","and","sub","xor","cmp"};
        sprintf(txt, "%s %s, %d", alu[p[1] >> 3 & 7], reg[p[1] & 7], (signed char)p[2]); return 3; }
    if (((op >= 0x70 && op <= 0x7F) || op == 0xEB) && left >= 2) {
        *target = at + 2 + (signed char)p[1]; *falls = op != 0xEB;
        if (op == 0xEB) sprintf(txt, "jmp %d", *target); else sprintf(txt, "j%s %d", cc[op - 0x70], *target);
        return 2; }
    return 0;
}
int main(void) {
    char start[N] = {0}, txt[40];
    int list[N], n = 0, target, falls;
    list[n++] = 0;
    while (n) {
        int at = list[--n];
        while (at >= 0 && at < N && !start[at]) {
            int len = decode(at, txt, &target, &falls);
            if (!len) break;
            start[at] = 1;
            if (target >= 0 && target < N && !start[target]) list[n++] = target;
            if (!falls) break;
            at += len;
        }
    }
    for (int at = 0; at < N; ) {
        if (start[at]) { int len = decode(at, txt, &target, &falls); printf("%3d  %s\n", at, txt); at += len; }
        else { printf("%3d  .byte 0x%02x\n", at, code[at]); at++; }
    }
    return 0;
}
```

- **L18–L35** `decode` has no side effects. It returns the text, the length and the two facts that the traversal needs: where a jump goes, and whether the next instruction can be reached.
- **L25–L26** The ModRM byte: with the two top bits set, both operands are registers. The lower three bits name the destination, the middle three the source (section 3.7).
- **L28–L29** Opcode 83 is eight instructions in one: the middle bits of ModRM choose the operation.
- **L40–L50** The inner loop follows one path until it ends or meets known ground. The outer one takes the next start from the list.
- **L46** The jump target goes onto the list, and the path itself goes straight on.
- **L51–L54** Everything that nobody reached appears as `.byte`. The island at 16 begins with B8, but the tool isn't fooled.
:::

## Twenty books, one chapter

:::merge
all: No tool sees the whole truth. Static analysis sees all the paths but not the values, dynamic analysis sees the values but only one path.
andriesse | is the main source of topics here: disassembly, instrumentation, taint and symbolic execution, a chapter or two for each, with real tools.
yurichev | trains the eye with hundreds of small compiled examples, so that you can judge what a tool shows you.
levine | explains the file formats that every such tool has to read first.
csapp | gives the training ground: its well-known "bomb" exercise is reverse engineering with gdb.
nystrom | shows the same decode-and-dispatch loop from the other side, as an interpreter.
differ: Andriesse uses finished frameworks (Capstone, Pin, libdft, Triton), so that you quickly reach real binaries. Here everything is home-made and tiny, so that you see the idea. Do both, in this order.
:::
