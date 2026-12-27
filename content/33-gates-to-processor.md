---
title: "From Gates to a Processor"
part: Part VII · The Complete Picture
focus: ★★ Deeper
time: 9 h
tag: Build a processor on paper and in code: from a single gate to a pipeline that runs real machine code.
first: 1,2,4,5
summary: What is under the instruction set. Logic gates and truth tables; half and full adders, ripple carry and carry lookahead; the arithmetic-logic unit and the multiplexer; the control unit as a table; flip-flops, registers, the clock and the critical path; the single-cycle datapath and its five steps; pipeline registers, forwarding and stalling as logic equations. Project - a processor written in C that executes real RISC-V machine code.
---

You have been giving orders to a processor for 32 modules. This one opens the lid. You will find surprisingly little inside: a few kinds of gates, a way to remember bits, and a clock. Everything else is arrangement.

:::start
plain: A light that shines only if *both* switches are on is an AND gate. A light that shines if *at least one* is on is an OR gate. Put a few thousand such lights together so that they add numbers, add some memory and a drummer who gives the beat, and you have a processor.
can: build an adder from AND, OR and XOR
can: explain what sets the clock speed of a processor
can: follow one instruction through fetch, decode, execute, memory and write-back
words: register, pipeline, cycles, opcode, carry flag, two's complement, latency, throughput
:::

## 33.1 Three gates and a table

A **gate** takes one or two bits and gives one bit. Its complete behaviour fits in a truth table:

| a | b | a AND b | a OR b | a XOR b | NOT a |
|---|---|---|---|---|---|
| 0 | 0 | 0 | 0 | 0 | 1 |
| 0 | 1 | 0 | 1 | 1 | 1 |
| 1 | 0 | 0 | 1 | 1 | 0 |
| 1 | 1 | 1 | 1 | 0 | 0 |

These are the instructions `and`, `or`, `xor` and `not`, for one bit. A 64-bit `and` is simply 64 AND gates side by side.

Any table that you can write down can be built from gates, by a simple recipe: for each row with a 1 in the result, build an AND of the inputs (with a NOT where the input is 0), and OR all of these together. This "sum of products" is not always the shortest circuit, but it always exists. That is why hardware can compute anything a table can describe.

The most useful small circuit is the **multiplexer**, a switch: *if s is 1 take b, otherwise a*. In logic: `(a AND NOT s) OR (b AND s)`. You have already written it, as the branch-free select in Modules 9 and 24.

:::quiz single
Which expression gives 1 exactly when a and b are *equal*?
- [ ] a AND b
- [ ] a XOR b
- [x] NOT (a XOR b)
- [ ] NOT (a AND b)
> XOR is "different", so its opposite is "equal". Sixty-four of these with one big AND behind them make the comparator behind `beq`.
:::

## 33.2 How gates add

Adding two bits gives 0, 1 or 2, so we need two result bits. The **sum** bit is `a XOR b`, and the **carry** is `a AND b`. Compare them with the table above: they fit. This is a *half adder*.

In a longer number each column also receives a carry from the right. A **full adder** adds three bits:

- sum = a XOR b XOR carry-in
- carry-out = (a AND b) OR (carry-in AND (a XOR b))

Chain 64 full adders, each carry feeding the next, and you have an `add`. For subtraction, invert b and set the first carry-in to 1. That is two's complement at work (Module 2), and it is why one circuit does both.

**The problem: the carry has to walk.** In the worst case (`0xFFFF…FF + 1`) it passes through all 64 stages, each two gates deep. Real adders look ahead. For each column they compute two facts that need no carry:

- **generate** g = a AND b: this column makes a carry whatever arrives
- **propagate** p = a XOR b: this column passes on a carry that arrives

Two neighbouring columns combine into one block: it generates if the upper one generates, or if the lower one generates and the upper one propagates. Combining in pairs, then pairs of pairs, takes log₂ 64 = 6 steps instead of 64. It is the same doubling idea as in the SIMD prefix sum of section 16.9. Hardware designers call it a *parallel prefix adder*.

:::exercise Add without add
Write `unsigned long add_gates(unsigned long a, unsigned long b)` in x86-64 using only `mov`, `and`, `xor`, `shl` by 1, `test` and jumps. Do what the adder does: sum without carries is `a ^ b`, the carries are `(a & b) << 1`, and repeat until no carry is left.
:::hint
Keep the partial sum in `rdi` and the carries in `rsi`. In each round you need the old values of both, so work out the new carries in a third register first.
:::
```asm starter
    .intel_syntax noprefix
    .text
    .globl add_gates
add_gates:
    mov rax, rdi
    and rax, rsi
    shl rax, 1
    xor rdi, rsi
    xor rax, rdi
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl add_gates
add_gates:
1:  test rsi, rsi
    jz 2f                   # no carries left: finished
    mov rax, rdi
    and rax, rsi            # where both have a 1, a carry is made
    shl rax, 1              # it belongs to the next column
    xor rdi, rsi            # the sum without carries
    mov rsi, rax
    jmp 1b
2:  mov rax, rdi
    ret
```
```c tests
unsigned long add_gates(unsigned long a, unsigned long b);
int main(void) {
    CHECK_UINT(add_gates(5, 7), 12);
    CHECK_UINT(add_gates(0, 0), 0);
    CHECK_UINT(add_gates(0xFFFF, 1), 0x10000);
    CHECK_UINT(add_gates(~0UL, 1), 0);
    CHECK_UINT(add_gates(123456789012UL, 987654321098UL), 1111111110110UL);
    return CM_DONE();
}
```
- **L5–L6** When there are no carries, the partial sum is the answer.
- **L7–L9** The AND finds the columns that generate a carry, and the shift moves each carry one column up.
- **L10** XOR adds without carrying: 64 half adders at once.
- The starter did a single round, so it fails as soon as a carry causes another carry. The number of rounds depends on the data, and the slowest case needs 64: the ripple problem, made visible.
:::

## 33.3 The ALU and the control unit

The **arithmetic-logic unit** (ALU) computes *everything at the same time*: an adder, a row of AND gates, a row of XOR gates and a shifter all receive the same two inputs. A multiplexer at the end picks the one result that the instruction asked for. It sounds wasteful, but all the units work in parallel, so choosing at the end costs no time.

Who tells the multiplexer what to pick? The **control unit**. It looks at the opcode and sets a handful of wires. For a small RISC-V processor the whole control unit is this table:

| Instruction | opcode | RegWrite | ALUSrc | MemRead | MemWrite | Branch |
|---|---|---|---|---|---|---|
| `add`, `sub` … (R-type) | `0x33` | 1 | 0 | 0 | 0 | 0 |
| `addi` … (I-type) | `0x13` | 1 | 1 | 0 | 0 | 0 |
| `ld` | `0x03` | 1 | 1 | 1 | 0 | 0 |
| `sd` | `0x23` | 0 | 1 | 0 | 1 | 0 |
| `beq` … | `0x63` | 0 | 0 | 0 | 0 | 1 |

*RegWrite* means that a result goes into a register. *ALUSrc* means that the second ALU input is the immediate instead of a register. The rest say what they mean. A table is a truth table, and a truth table is gates. So "understanding an instruction" is, in hardware, just looking up a row.

:::exercise Write the control unit
Write `control` in RISC-V assembly. `a0` holds a 32-bit instruction word. Return the five control bits as one number: RegWrite = 16, ALUSrc = 8, MemRead = 4, MemWrite = 2, Branch = 1. Return 0 for any other opcode.
:::hint
The opcode is `word & 0x7f`. Compare it with each row and return the sum of the bits, for example 16 + 8 + 4 = 28 for `ld`.
:::
```riscv starter
    .globl control
    .text
control:
    andi t0, a0, 0x7f
    li a0, 16
    li t1, 0x33
    beq t0, t1, 1f
    li a0, 24
    li t1, 0x13
    beq t0, t1, 1f
    li a0, 24
    li t1, 0x03
    beq t0, t1, 1f
    li a0, 26
    li t1, 0x23
    beq t0, t1, 1f
    li a0, 1
    li t1, 0x63
    beq t0, t1, 1f
    li a0, 0
1:  ret
```
```riscv solution
    .globl control
    .text
control:
    andi t0, a0, 0x7f       # the opcode: the low 7 bits
    li a0, 16               # R-type: RegWrite
    li t1, 0x33
    beq t0, t1, 1f
    li a0, 24               # I-type: RegWrite + ALUSrc
    li t1, 0x13
    beq t0, t1, 1f
    li a0, 28               # load: RegWrite + ALUSrc + MemRead
    li t1, 0x03
    beq t0, t1, 1f
    li a0, 10               # store: ALUSrc + MemWrite
    li t1, 0x23
    beq t0, t1, 1f
    li a0, 1                # branch
    li t1, 0x63
    beq t0, t1, 1f
    li a0, 0                # unknown: do nothing at all
1:  ret
```
```riscv tests
    .globl tests
    .text
tests:
    addi sp, sp, -16
    sd ra, 8(sp)
    li a0, 0x00a585b3
    call control
    CHECK_EQ a0, 16, "add a1, a1, a0"
    li a0, 0xfff50513
    call control
    CHECK_EQ a0, 24, "addi a0, a0, -1"
    li a0, 0x04003603
    call control
    CHECK_EQ a0, 28, "ld a2, 64(zero)"
    li a0, 0x04b03023
    call control
    CHECK_EQ a0, 10, "sd a1, 64(zero)"
    li a0, 0xfe051ce3
    call control
    CHECK_EQ a0, 1, "bnez a0, loop"
    li a0, 0x73
    call control
    CHECK_EQ a0, 0, "ecall"
    ld ra, 8(sp)
    addi sp, sp, 16
    ret
```
- **L4** RISC-V keeps the opcode in the same seven bits of every instruction, so decoding can start at once.
- **L11** A load needs the ALU too: it adds the offset to the base register. The starter forgot MemRead.
- **L14** A store writes no register. The starter's 26 would have overwritten a register with an address, a bug that a simulator finds and a finished chip does not forgive.
- **L20** The safe default is "change nothing".
:::

## 33.4 Remembering, and the beat of the clock

Gates forget: change the input, and the output changes. To remember, a **flip-flop** feeds its output back to its input. It takes over a new value only at one moment, the rising edge of the **clock**, and holds it until the next edge. Sixty-four flip-flops are a register. Thirty-two registers with two reading multiplexers and one writing decoder are the register file.

Now the clock makes sense. Between two beats, signals run through the gates from one register to the next. The next beat may come only when the *slowest* path has settled. This **critical path** sets the clock speed:

**highest frequency = 1 / (delay of the longest path between two registers)**

:::quiz single
In a processor, the slowest path between two registers takes 500 ps, including the registers themselves. How fast can the clock run?
- [ ] 500 MHz
- [x] 2 GHz
- [ ] 5 GHz
- [ ] As fast as the average path allows
> 1 / 500 ps = 2 · 10⁹ per second. The average doesn't matter. One slow path holds everybody up, so designers spend months on the last few.
:::

## 33.5 The datapath: five steps for every instruction

Connect the pieces, and an instruction flows through them in five steps:

:::flow
Fetch -> [Decode + registers] -> [ALU] -> [Memory] -> Write back
:::

| Step | `add x1, x2, x3` | `ld x1, 16(x2)` | `sd x3, 16(x2)` | `beq x2, x3, L` |
|---|---|---|---|---|
| Fetch | read the word at `pc` | same | same | same |
| Decode | read x2, x3 | read x2 | read x2, x3 | read x2, x3 |
| ALU | x2 + x3 | x2 + 16 | x2 + 16 | x2 − x3: zero? |
| Memory | — | read | write x3 | — |
| Write back | x1 | x1 | — | — |

A **single-cycle** processor does all of this between two beats. It is correct and simple, and slow, because the clock has to wait for the longest case, the load.

**Pipelining** puts registers between the steps. If each step takes 200 ps, the clock can tick every 200 ps instead of every 1,000. A single instruction is no faster. (It is even slightly slower, because the extra registers cost time.) But five are in progress at once, so one finishes on every beat. *Latency stays, throughput grows.*

:::quiz single
The five steps of a processor take 200, 100, 200, 200 and 100 ps. How much faster is a pipelined version at best, ignoring the pipeline registers?
- [ ] 5×
- [x] 4×
- [ ] 8×
- [ ] 2×
> Single-cycle: 800 ps per instruction. Pipelined: the clock follows the slowest step, 200 ps. 800 / 200 = 4. Unequal steps waste part of the gain.
:::

## 33.6 Hazards as logic equations

Section 3.9 described forwarding in words. In hardware it is a comparison of register numbers. The instruction in the ALU stage needs register `rs`. Two older instructions may hold a newer value: the one just ahead (in the Memory stage) and the one before that (in Write back).

- If the instruction in **Memory** writes a register, and it isn't x0, and its `rd` equals `rs`: take that value (it is the newest).
- Otherwise, the same question for **Write back**.
- Otherwise, use the value read from the register file.

One case can't be saved: a *load* directly ahead. Its value doesn't exist yet. Then the control unit inserts a bubble: it holds the fetch and decode stages for one beat.

:::exercise The forwarding unit
Write `int forward(int rs, int mem_rd, int mem_writes, int wb_rd, int wb_writes)` in x86-64. Return 2 to forward from the Memory stage, 1 from Write back, and 0 for no forwarding. Register 0 is never forwarded. `mem_writes` and `wb_writes` are 0 or 1.
:::hint
Arguments: `edi`, `esi`, `edx`, `ecx`, `r8d`. Check the Memory stage first, because it holds the newer value.
:::
```asm starter
    .intel_syntax noprefix
    .text
    .globl forward
forward:
    xor eax, eax
    test edi, edi
    jz 9f
    test r8d, r8d
    jz 1f
    cmp edi, ecx
    jne 1f
    mov eax, 1
    ret
1:  test edx, edx
    jz 9f
    cmp edi, esi
    jne 9f
    mov eax, 2
9:  ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl forward
forward:
    xor eax, eax            # 0: use the register file
    test edi, edi
    jz 9f                   # x0 is always 0
    test edx, edx
    jz 1f
    cmp edi, esi
    jne 1f
    mov eax, 2              # the newest value is in the Memory stage
    ret
1:  test r8d, r8d
    jz 9f
    cmp edi, ecx
    jne 9f
    mov eax, 1              # otherwise the one in Write back
9:  ret
```
```c tests
int forward(int rs, int mem_rd, int mem_writes, int wb_rd, int wb_writes);
int main(void) {
    CHECK_INT(forward(5, 5, 1, 9, 1), 2);
    CHECK_INT(forward(5, 9, 1, 5, 1), 1);
    CHECK_INT(forward(5, 5, 1, 5, 1), 2);
    CHECK_INT(forward(5, 5, 0, 5, 1), 1);
    CHECK_INT(forward(5, 6, 1, 7, 1), 0);
    CHECK_INT(forward(0, 0, 1, 0, 1), 0);
    return CM_DONE();
}
```
- **L6–L7** x0 can be named as a destination, but its value stays 0.
- **L8–L13** The younger producer first. For `add x5,…; add x5,…; sub …, x5`, both older instructions write x5, and only the second is right. The starter asked them in the wrong order, and the third test catches it.
- **L9** An instruction that writes nothing (a store, a branch) must not forward, even if its `rd` bits happen to match.
:::

:::quiz multi
Why does the hardware compare register *numbers* and not values?
- [x] The numbers are known early, in the Decode stage
- [x] A 5-bit comparison is much smaller and faster than a 64-bit one
- [ ] Two registers never hold equal values
- [x] Equal values in different registers would not mean a dependency
> A dependency is about *which register*, not about what is in it.
:::

## This module on one page

- Gates compute, flip-flops remember, and the clock says when.
- Full adder: sum = a ⊕ b ⊕ c, carry = ab + c(a ⊕ b). Looking ahead reduces 64 steps to 6.
- The ALU computes everything, and a multiplexer picks one result.
- The control unit is a table from opcodes to wires.
- Clock speed = 1 / longest path. Pipelining shortens the path.
- Forwarding = comparing register numbers. A load followed by its user costs one bubble.

| People think | In fact |
|---|---|
| "Pipelining makes an instruction faster" | it lets more of them overlap |
| "The processor understands instructions" | it looks up a row of control bits |
| "More stages are always better" | longer pipelines lose more on a wrong branch |

## Challenge questions

1. **Overflow in gates.** The adder has 64 carries. Show that signed overflow is the XOR of the last two (the carry into bit 63 and the carry out of it).

:::answer Answer
Overflow happens in two cases. Two positive numbers (sign bits 0 and 0) overflow if a carry *enters* bit 63 and makes the sign 1. Then the carry out is 0, because 0 + 0 + 1 = 1. Two negative numbers (1 and 1) overflow if *no* carry enters: 1 + 1 + 0 = 0 with a carry out of 1. In both cases exactly one of the two carries is 1. With different signs, 0 + 1 + c gives a carry out of c, so the two carries are equal, and indeed such a sum can't overflow. Hence OF = carry-in XOR carry-out. CF is simply the carry out (inverted for a subtraction on x86).
:::

2. **How many bubbles?** In the five-stage pipeline with forwarding, how many cycles does this take, counted from the first fetch to the last write-back? `ld x1, 0(x2)`, `add x3, x1, x1`, `sd x3, 8(x2)`, `add x4, x3, x1`.

:::answer Answer
Without bubbles, n instructions take n + 4 cycles, here 8. The `add` right behind the load needs `x1` one cycle too early, so there is one bubble: 9 cycles. `sd` needs `x3`, which the `add` computed in its ALU stage: forwarding is enough. The last `add` needs `x3` from two instructions back, forwarded from Write back, and `x1` from the register file. So the answer is 9. Moving an independent instruction between the load and the first `add` would fill the bubble.
:::

## Plan your project: a processor in 40 lines

Write a program that executes real RISC-V machine code, using the five steps of section 33.5: fetch, decode, execute, memory, write back. Support `add`, `sub`, `addi`, `ld`, `sd`, `beq` and `bne`. That is enough for loops, sums and arrays.

**Design decisions**

- *Mirror the hardware.* Decode every field of every instruction, whether it is needed or not. That is what wires do.
- *One ALU.* Addresses, sums and comparisons all go through the same line of code, with a multiplexer in front of it.
- *Test program*: sum the numbers 1 to 10, store the result, and load it back. Get the machine code from the assembler (`riscv64-linux-gnu-as` and `objdump -d`, or the **Machine code** button).

**Milestones**: (1) fetch and print the fields; (2) `addi` and `add`; (3) branches; (4) loads and stores.

**Extensions**: add `lui`, `jal` and shifts; count the bubbles that a pipeline would need; print each step like the tracer in this course.

:::answer Full solution with line-by-line explanation
```c norun
#include <stdio.h>
#include <stdint.h>

static uint64_t x[32], pc;                 // the state: registers and program counter
static uint8_t mem[4096];                  // data memory

static int32_t bits(uint32_t i, int hi, int lo) { return (i >> lo) & ((1u << (hi - lo + 1)) - 1); }

int main(void) {
    static const uint32_t rom[] = {        // the program, as machine code
        0x00a00513,                        //  0: li   a0, 10
        0x00000593,                        //  4: li   a1, 0
        0x00a585b3,                        //  8: add  a1, a1, a0
        0xfff50513,                        // 12: addi a0, a0, -1
        0xfe051ce3,                        // 16: bnez a0, 8
        0x04b03023,                        // 20: sd   a1, 64(zero)
        0x04003603,                        // 24: ld   a2, 64(zero)
        0x00000073 };                      // 28: ecall (stop)
    long cycles = 0;
    for (;;) {
        uint32_t i = rom[pc / 4];                              // 1. fetch
        int op = bits(i, 6, 0), rd = bits(i, 11, 7), f3 = bits(i, 14, 12);
        int rs1 = bits(i, 19, 15), rs2 = bits(i, 24, 20);      // 2. decode
        int64_t immI = (int32_t)i >> 20;
        int64_t immS = ((int32_t)i >> 25) * 32 + rd;
        int64_t immB = ((int32_t)i >> 31) * 4096 + bits(i, 7, 7) * 2048 + bits(i, 30, 25) * 32 + bits(i, 11, 8) * 2;
        int isR = op == 0x33, isI = op == 0x13, isLd = op == 0x03, isSt = op == 0x23, isBr = op == 0x63;
        if (!(isR | isI | isLd | isSt | isBr)) break;          // ecall: stop
        uint64_t a = x[rs1];                                   // 3. execute: the ALU and its input multiplexer
        uint64_t b = isR | isBr ? x[rs2] : (uint64_t)(isSt ? immS : immI);
        uint64_t alu = isBr || (isR && bits(i, 30, 30)) ? a - b : a + b;
        uint64_t data = 0;                                     // 4. memory
        if (isLd) for (int k = 7; k >= 0; k--) data = data << 8 | mem[alu + k];
        if (isSt) for (int k = 0; k < 8; k++) mem[alu + k] = x[rs2] >> 8 * k;
        if ((isR | isI | isLd) && rd) x[rd] = isLd ? data : alu;   // 5. write back; x0 stays 0
        int taken = isBr && (f3 == 0 ? alu == 0 : alu != 0);   // beq or bne
        pc += taken ? (uint64_t)immB : 4;
        cycles++;
    }
    printf("a1 = %lu, a2 = %lu after %ld instructions\n", x[11], x[12], cycles);
    return 0;
}
```

- **L4–L5** The entire state of the machine: 32 registers, a program counter and memory.
- **L7** Picks out a field, as wires would.
- **L10–L18** The program is an array of numbers. Compare the first with the encoding exercise in section 27.8.
- **L21–L23** *Fetch* and *decode*. All the register fields are at fixed places.
- **L24–L26** The immediates. The casts to a signed type repeat bit 31, which is the sign extension. The branch offset is scrambled so that most of its bits share their places with the store format.
- **L27–L28** The control unit, as a few comparisons.
- **L29–L31** The multiplexer in front of the ALU, and the ALU itself. A branch subtracts, in order to compare.
- **L32–L34** Memory, byte by byte in little-endian order.
- **L35** *Write back*, with x0 protected.
- **L36–L37** The next program counter: another multiplexer.

Output:

```text
$ gcc -O2 cpu.c -o cpu && ./cpu
a1 = 55, a2 = 55 after 34 instructions
```

Check the count by hand: 2 instructions to set up, 10 rounds of 3, then the store and the load: 2 + 30 + 2 = 34.
:::

## Twenty books, one chapter

:::merge
all: A processor is a table of control bits, an ALU, and registers that wait for the clock. Pipelining overlaps the steps, and forwarding repairs the consequences.
csapp | writes the control logic in a small language (HCL) and arrives at a working pipelined processor for Y86-64.
cod | builds the datapath for RISC-V wire by wire. The appendices add the gates, the fast adder and the control unit.
differ: One uses a simplified x86, the other RISC-V. The x86 variant shows why instructions of different lengths make decoding hard, and the RISC-V variant why regular formats make it easy. Read one of them completely, and the other for comparison.
:::
