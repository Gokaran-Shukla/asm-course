---
title: "Capstone: A Bytecode Virtual Machine"
part: Part VI · Putting It Together
focus: ★★★ Core
time: 16 h
summary: The final project brings the course together - designing and implementing a stack-based bytecode virtual machine in x86-64 assembly. Instruction-set design for an interpreter (opcodes, operands, encodings, relative jumps); the fetch-decode-dispatch loop with a position-independent jump table; the operand stack in memory and register allocation for the interpreter state; calling back into C from the interpreter while keeping the ABI; variable-length immediates (LEB128); a tiny assembler in C with labels and back-patching; testing the VM against a reference interpreter; performance - dispatch cost, branch prediction of indirect jumps, threaded code, top-of-stack caching, superinstructions, and how JIT compilers go further by emitting machine code; ports to ARM64 and RISC-V. Project - the complete VM running a prime-counting program, compared with a C switch interpreter and native code.
tag: The grand finale: build a small computer in software, with its own instruction set.
first: 1,2,3,6,8
---

Interpreters are everywhere: Python, Lua, the JVM and WebAssembly runtimes (before and alongside their JITs), regular-expression engines, eBPF, game scripting, emulators. An interpreter's core is a loop of a few dozen instructions executed billions of times, exactly the kind of code where assembly knowledge pays: register allocation, branch prediction and memory layout decide its speed. This capstone builds one.

:::start
plain: Java, Python and many games run on an imaginary processor, a **virtual machine**. A small, fast loop reads its instructions, called **bytecode**, and carries them out. Building one uses everything you've learned: fetch and decode, jump tables, the stack, registers, performance. When it runs, you've written a processor.
can: design a small instruction set and write its interpreter
can: turn a formula such as 1+2*3 into code for your machine
can: explain what a JIT compiler does
words: bytecode, jump table, JIT, opcode, stack, misprediction, instruction set, callee-saved
:::

## 32.1 Designing the virtual instruction set

A **stack machine** keeps operands on a stack: `PUSH 3`, `PUSH 4`, `ADD` leaves 7. Instructions need no register fields, so encodings are short and the compiler that generates them is simple (the JVM, CPython, WebAssembly and .NET IL are stack machines; Lua and Dalvik use virtual registers, which need fewer instructions but longer ones).

The capstone VM's instructions (1-byte opcode, then operands):

| Opcode | Name | Operands | Effect on the stack (top on the right) |
|---|---|---|---|
| 0 | HALT | | stop, return the top |
| 1 | PUSH | imm64 | … → … imm |
| 2, 3, 4, 13 | ADD, SUB, MUL, MOD | | … a b → … (a op b) |
| 5 | LT | | … a b → … (a < b ? 1 : 0) |
| 6, 7, 8, 12 | DUP, SWAP, DROP, OVER | | … a → … a a; … a b → … b a; … a → …; … a b → … a b a |
| 9 | JMP | rel32 | jump relative to the next instruction |
| 10 | JZ | rel32 | pop; jump if it was 0 |
| 11 | PRINT | | pop and print (calls back into C) |
| 14, 15 | LOAD, STORE | idx8 | push `vars[idx]`; pop into `vars[idx]` |

Design choices worth noting: jumps are **relative** (the bytecode can be loaded anywhere), immediates are little-endian like the host (a plain `mov` reads them; a portable VM would fix the byte order), and unknown opcodes stop the machine instead of jumping through an out-of-range table entry.

:::quiz single
Why does the VM encode jumps as offsets relative to the next instruction instead of absolute bytecode addresses?
- [ ] relative jumps are faster to execute
- [x] the bytecode can be loaded at any address (and copied or concatenated) without patching, and offsets are smaller
- [ ] the x86 `jmp` instruction requires it
- [ ] absolute addresses can't be stored in bytes
> The same reasoning as position-independent machine code (Module 22): relocatable bytecode needs no fix-ups.
:::

## 32.2 The interpreter loop

Every instruction goes through **fetch** (load the opcode byte, advance the instruction pointer), **decode** (find the handler) and **dispatch** (jump to it):

```asm norun
next:
    movzx eax, byte ptr [rbx]          # fetch
    inc rbx
    cmp eax, NOPS
    jae op_halt                        # validate
    movsxd rax, dword ptr [r13 + rax*4]
    add rax, r13                       # decode through a relative table (Module 22)
    jmp rax                            # dispatch
```

The interpreter's state lives in **callee-saved registers** (`rbx` = instruction pointer, `r12` = stack top, `r13` = table, `r14` = variables), so it survives calls to C functions without saving and restoring around each call. Each handler does its work and jumps back to `next`.

:::exercise A tiny dispatch loop
Write `long run(const unsigned char *code)` in x86-64: an accumulator machine starting with acc = 1, with opcodes 0 = HALT (return acc), 1 = INC (acc + 1), 2 = DBL (acc · 2), 3 = NEG (−acc). Dispatch through a jump table of **4-byte relative offsets** (`.long label - table`). Opcodes are always 0–3.
```asm starter
    .intel_syntax noprefix
    .text
    .globl run
run:
    mov eax, 1
    lea rdx, [rip + table]
next:
    movzx ecx, byte ptr [rdi]
    inc rdi
    movsxd rcx, dword ptr [rdx + rcx*8]
    add rcx, rdx
    jmp rcx
op_halt:
    ret
op_inc:
    inc rax
    jmp next
op_dbl:
    add rax, rax
    jmp next
op_neg:
    neg rax
    jmp next
    .section .rodata
    .balign 4
table: .long op_halt - table, op_inc - table, op_dbl - table, op_neg - table
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl run
run:
    mov eax, 1                            # acc = 1
    lea rdx, [rip + table]
next:
    movzx ecx, byte ptr [rdi]             # fetch the opcode
    inc rdi
    movsxd rcx, dword ptr [rdx + rcx*4]   # 4-byte offsets: scale by 4
    add rcx, rdx                          # handler address
    jmp rcx                               # dispatch
op_halt:
    ret                                   # acc is already in rax
op_inc:
    inc rax
    jmp next
op_dbl:
    add rax, rax
    jmp next
op_neg:
    neg rax
    jmp next
    .section .rodata
    .balign 4
table: .long op_halt - table, op_inc - table, op_dbl - table, op_neg - table
```
```c tests
long run(const unsigned char *code);
int main(void) {
    unsigned char p1[] = {0};
    unsigned char p2[] = {1, 2, 2, 0};          /* (1 + 1) * 2 * 2 */
    unsigned char p3[] = {2, 3, 1, 0};          /* -(1 * 2) + 1 */
    CHECK_INT(run(p1), 1);
    CHECK_INT(run(p2), 8);
    CHECK_INT(run(p3), -1);
    return CM_DONE();
}
```
- **L10** The table holds 4-byte entries. The starter scaled the opcode by 8, so opcode 1 read the entries for opcodes 2 and 3 as one value (and higher opcodes read past the table): jumps to wrong handlers or garbage addresses.
- **L11–L12** Turn the relative offset into an address and jump.
- **L13–L23** The handlers: tiny, each ending with a jump back to the dispatcher.
:::

## 32.3 The operand stack and stack-effect handlers

The operand stack is an array in memory; `r12` points at the top element (it starts one slot below the array, meaning "empty"). A binary operation reads the top, moves `r12` down and combines into the new top:

```asm norun
op_sub:                         # ... a b -> ... a-b
    mov rax, qword ptr [r12]    # b
    sub r12, 8
    sub qword ptr [r12], rax    # a - b, in place
    jmp next
```

The operand order matters: the **second** operand is on top. Mistakes here are the most common interpreter bug (the next exercise's starter has one).

:::exercise Evaluate reverse Polish notation
Write `long eval_rpn(const long *ops, long n)` in x86-64 evaluating a program in reverse Polish notation, using the **machine stack** (`push`/`pop`) as the operand stack: each element of `ops` is either a number ≥ 0 (push it) or an operator: −1 = add, −2 = multiply, −3 = subtract (second-from-top minus top). Return the single value left on the stack. Programs are always well-formed.
```asm starter
    .intel_syntax noprefix
    .text
    .globl eval_rpn
eval_rpn:
    mov r8, rsp
    xor ecx, ecx
1:  cmp rcx, rsi
    jae 9f
    mov rax, qword ptr [rdi + rcx*8]
    inc rcx
    test rax, rax
    js 2f
    push rax
    jmp 1b
2:  pop rdx
    pop r9
    cmp rax, -1
    je 3f
    cmp rax, -2
    je 4f
    sub rdx, r9
    push rdx
    jmp 1b
3:  add r9, rdx
    push r9
    jmp 1b
4:  imul r9, rdx
    push r9
    jmp 1b
9:  pop rax
    mov rsp, r8
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl eval_rpn
eval_rpn:
    mov r8, rsp                           # remember rsp: restore it whatever happens
    xor ecx, ecx
1:  cmp rcx, rsi
    jae 9f
    mov rax, qword ptr [rdi + rcx*8]
    inc rcx
    test rax, rax
    js 2f                                 # negative: an operator
    push rax                              # a number: push it
    jmp 1b
2:  pop rdx                               # b (top)
    pop r9                                # a (second)
    cmp rax, -1
    je 3f
    cmp rax, -2
    je 4f
    sub r9, rdx                           # subtract: a - b
    push r9
    jmp 1b
3:  add r9, rdx
    push r9
    jmp 1b
4:  imul r9, rdx
    push r9
    jmp 1b
9:  pop rax                               # the result
    mov rsp, r8                           # rsp exactly as on entry
    ret
```
```c tests
long eval_rpn(const long *ops, long n);
int main(void) {
    long p1[] = {3, 4, -1};                       /* 3 + 4 */
    long p2[] = {10, 3, -3};                      /* 10 - 3 */
    long p3[] = {2, 3, -1, 5, 1, -3, -2};         /* (2 + 3) * (5 - 1) */
    long p4[] = {42};
    CHECK_INT(eval_rpn(p1, 3), 7);
    CHECK_INT(eval_rpn(p2, 3), 7);
    CHECK_INT(eval_rpn(p3, 7), 20);
    CHECK_INT(eval_rpn(p4, 1), 42);
    return CM_DONE();
}
```
- **L5** The function pushes a variable number of values, so it saves `rsp` in `r8` and restores it at the end: the return address must be at `[rsp]` when `ret` executes.
- **L12–L13** Non-negative values are pushed; `js` detects operators.
- **L15–L16** Pop the top (b), then the second (a).
- **L21–L22** Subtraction is a − b, the second-from-top minus the top. The starter computed b − a (10 3 − gave −7).
- No calls happen inside, so the temporary misalignment of `rsp` doesn't matter; a version calling C would have to keep 16-byte alignment at each call.
:::

:::quiz single
In the VM's handler for SUB, which value ends up on the stack for the bytecode `PUSH 10, PUSH 3, SUB`?
- [x] 7
- [ ] −7
- [ ] 13
- [ ] 3
> The top (3) is the second operand: 10 − 3. Handlers must pop operands in the right order; reversing them is the classic bug.
:::

## 32.4 Variable-length operands

The capstone VM uses fixed-size immediates for simplicity, but real bytecode formats (WebAssembly, DWARF, Protocol Buffers, Android's DEX) encode integers in **LEB128**: 7 bits per byte, low groups first, with the top bit of each byte set when more bytes follow. Small values take one byte. Decoding is a loop of shift-and-OR:

:::exercise Decode an unsigned LEB128 number
Write `unsigned long uleb128(const unsigned char *p, long *len)` in x86-64: decode the LEB128 number at `p`, store the number of bytes consumed in `*len`, and return the value.
```asm starter
    .intel_syntax noprefix
    .text
    .globl uleb128
uleb128:
    xor eax, eax
    xor ecx, ecx
    xor r8d, r8d
1:  movzx edx, byte ptr [rdi + r8]
    inc r8
    mov r9, rdx
    and edx, 0x7F
    shl rdx, cl
    or rax, rdx
    test r9b, 0x80
    jnz 1b
    mov qword ptr [rsi], r8
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl uleb128
uleb128:
    xor eax, eax                          # result
    xor ecx, ecx                          # shift: 0, 7, 14, ...
    xor r8d, r8d                          # bytes consumed
1:  movzx edx, byte ptr [rdi + r8]
    inc r8
    mov r9, rdx                           # keep the continuation bit
    and edx, 0x7F                         # the 7 payload bits
    shl rdx, cl
    or rax, rdx                           # place them at the current shift
    add ecx, 7                            # next group goes 7 bits higher
    test r9b, 0x80
    jnz 1b                                # top bit set: more bytes follow
    mov qword ptr [rsi], r8
    ret
```
```c tests
unsigned long uleb128(const unsigned char *p, long *len);
int main(void) {
    long len;
    unsigned char a[] = {0x02};
    unsigned char b[] = {0xE5, 0x8E, 0x26};               /* 624485, the classic example */
    unsigned char c[] = {0x80, 0x01};                     /* 128 */
    CHECK_UINT(uleb128(a, &len), 2);
    CHECK_INT(len, 1);
    CHECK_UINT(uleb128(b, &len), 624485);
    CHECK_INT(len, 3);
    CHECK_UINT(uleb128(c, &len), 128);
    CHECK_INT(len, 2);
    return CM_DONE();
}
```
- **L8–L13** Each byte contributes its low 7 bits at the current shift (`shl` by `cl`, then `or`).
- **L14** The shift grows by 7 per byte. The starter never advanced it, so all groups were ORed on top of each other at bit 0 (624485 decoded as 0x65 | 0x0E | 0x26 = 0x6F).
- **L15–L16** Continue while the byte's top bit is set.
- A robust decoder also stops after 10 bytes (64 bits) to reject malformed input that would shift past the register width.
:::

## 32.5 Calling back into C

PRINT calls a C function from the middle of the interpreter. Because the interpreter state is in callee-saved registers, the call needs no saving; the stack must be 16-byte aligned at the `call`, which the prologue arranged once (four pushes plus `sub rsp, 8`). This is the payoff of planning register allocation around the ABI (Modules 10–11) instead of patching each call site.

:::quiz single
In the capstone VM, why is the instruction pointer kept in `rbx` rather than in `rsi`?
- [ ] `rsi` can't be used for addresses
- [x] `rbx` is callee-saved, so it survives the call to `vm_print` without being saved and restored around it
- [ ] `rbx` is faster
- [ ] the ABI requires the first argument in `rbx`
> `rsi` is caller-saved: any C function may overwrite it. Putting long-lived state in `rbx`, `r12`–`r15` means only the prologue and epilogue pay for saving them.
:::


:::quiz multi
Which checks does the capstone VM perform at run time?
- [x] the opcode is below the number of opcodes (otherwise it halts)
- [ ] the operand stack doesn't overflow
- [ ] jump targets are on instruction boundaries
- [ ] MOD doesn't divide by zero
> Only the opcode check exists; the VM trusts its bytecode. Challenge 3 lists what a VM for untrusted code must add, ideally as static validation before execution.
:::

## 32.6 Performance of interpreters

Where an interpreter spends its time:

- **Dispatch**: the indirect `jmp rax` at the end of the shared dispatcher is one branch predicted for *all* opcodes, so it mispredicts often. **Threaded code** copies the dispatch sequence to the end of every handler (or uses GCC's computed goto, `goto *table[op]`): each handler's indirect jump gets its own prediction history, and patterns like "LOAD is usually followed by PUSH" become predictable. Modern predictors (since Haswell) learn much of this even with one dispatch site, which narrows the gap.
- **Stack traffic**: every operation reads and writes memory. **Top-of-stack caching** keeps the top element in a register, removing a load and a store from most handlers.
- **Instruction count**: **superinstructions** combine frequent sequences (`LOAD d; LOAD d; MUL` → `SQUARE_VAR d`), reducing dispatches.
- **JIT compilation** removes interpretation entirely: translate bytecode into machine code once (writing bytes like `48 01 d0` for `add rax, rdx` into an executable buffer, following W^X rules from Module 24), and run it. The project's native-C time shows the size of the prize: about 10× over the interpreter.

:::exercise Emit machine code
A JIT compiler writes instruction bytes into a buffer. Write `void emit_mov_eax(unsigned char *buf, unsigned imm)` in C storing the 5-byte encoding of `mov eax, imm32`: the opcode byte 0xB8 followed by the immediate in **little-endian** order.
```c starter
void emit_mov_eax(unsigned char *buf, unsigned imm) {
    buf[0] = 0xB8;
    buf[1] = (unsigned char)(imm >> 24);
    buf[2] = (unsigned char)(imm >> 16);
    buf[3] = (unsigned char)(imm >> 8);
    buf[4] = (unsigned char)imm;
}
```
```c solution
void emit_mov_eax(unsigned char *buf, unsigned imm) {
    buf[0] = 0xB8;                         /* mov eax, imm32 (B8 + register number 0) */
    buf[1] = (unsigned char)imm;           /* immediate: least significant byte first */
    buf[2] = (unsigned char)(imm >> 8);
    buf[3] = (unsigned char)(imm >> 16);
    buf[4] = (unsigned char)(imm >> 24);
}
```
```c tests
void emit_mov_eax(unsigned char *buf, unsigned imm);
int main(void) {
    unsigned char b[5];
    emit_mov_eax(b, 0x12345678);
    unsigned char want[5] = {0xB8, 0x78, 0x56, 0x34, 0x12};
    CHECK_MEM(b, want, 5);
    emit_mov_eax(b, 42);
    CHECK_INT(b[1], 42);
    CHECK_INT(b[4], 0);
    return CM_DONE();
}
```
- **L2** 0xB8 + r is `mov r32, imm32` for register number r (eax = 0, ecx = 1, …): the register is encoded in the opcode byte itself.
- **L3–L6** x86 immediates are little-endian. The starter wrote the bytes in big-endian order, so the CPU would load 0x78563412.
- Press **Machine code** on any `mov eax, …` instruction in the playground to compare. A complete JIT then maps the buffer executable (`mmap` writable, fill, `mprotect` to read+execute) and calls it through a function pointer.
:::

:::quiz multi
Which techniques reduce the cost of instruction dispatch in an interpreter?
- [x] replicating the dispatch sequence at the end of each handler (threaded code)
- [x] superinstructions that combine common opcode sequences
- [x] JIT compilation to native code
- [ ] adding more opcodes that each do less work
> The first two make dispatch cheaper or rarer; a JIT eliminates it. Smaller opcodes increase the number of dispatches per unit of work.
:::


:::quiz single
What does top-of-stack caching change in an interpreter like the capstone VM?
- [ ] it stores the whole operand stack in registers
- [x] it keeps the top element in a register, so most handlers avoid a memory load and store
- [ ] it caches compiled machine code
- [ ] it makes the stack grow downwards
> Binary operations then read only one operand from memory and write their result to the register. The cost is a little bookkeeping in handlers that push or pop several values.
:::

:::quiz single
A JIT writes machine code into a buffer and then wants to run it. Which sequence respects W^X?
- [ ] map the buffer read+write+execute once and keep it that way
- [x] map it read+write, fill it, then `mprotect` it to read+execute before calling it
- [ ] put the code on the stack
- [ ] write the code into the `.text` section of the running program
> Pages are never writable and executable at the same time (Module 24). Some JITs use two mappings of the same memory, one writable and one executable.
:::

## 32.7 Ports to ARM64 and RISC-V

The design carries over directly. ARM64: state in `x19`–`x22`, `ldrb w0, [x19], #1` fetches and advances in one instruction, the table lookup is `ldrsw x1, [x21, x0, lsl #2]` + `add` + `br x1`, and `br` targets need `bti j` landing pads in BTI-enabled builds. RISC-V: state in `s1`–`s4`, `lbu` + `addi`, `sh2add` (Zba) for the table index, `lw` + `add` + `jr`. The exercises below build pieces of each.

:::exercise ARM64: RPN evaluation with a memory stack
Write `long eval_rpn_arm(const long *ops, long n)` in ARM64 with the same encoding as the x86 exercise (numbers ≥ 0 are pushed; −1 add, −2 multiply, −3 subtract second-from-top minus top), using a 16-slot operand stack on the machine stack, addressed through `x9` as the top-of-stack pointer.
```arm64 starter
    .text
    .globl eval_rpn_arm
eval_rpn_arm:
    sub sp, sp, #128
    mov x9, sp
    sub x9, x9, #8
1:  cbz x1, 9f
    ldr x2, [x0], #8
    sub x1, x1, #1
    tbnz x2, #63, 2f
    str x2, [x9, #8]!
    b 1b
2:  ldr x3, [x9], #-8
    ldr x4, [x9]
    cmn x2, #1
    b.eq 3f
    cmn x2, #2
    b.eq 4f
    sub x4, x3, x4
    b 5f
3:  add x4, x4, x3
    b 5f
4:  mul x4, x4, x3
5:  str x4, [x9]
    b 1b
9:  ldr x0, [x9]
    add sp, sp, #128
    ret
```
```arm64 solution
    .text
    .globl eval_rpn_arm
eval_rpn_arm:
    sub sp, sp, #128               // 16 slots of 8 bytes
    mov x9, sp
    sub x9, x9, #8                 // empty stack: top below the first slot
1:  cbz x1, 9f
    ldr x2, [x0], #8               // next op
    sub x1, x1, #1
    tbnz x2, #63, 2f               // negative: operator
    str x2, [x9, #8]!              // push: pre-increment then store
    b 1b
2:  ldr x3, [x9], #-8              // b = pop
    ldr x4, [x9]                   // a = new top
    cmn x2, #1                     // op == -1 ?
    b.eq 3f
    cmn x2, #2                     // op == -2 ?
    b.eq 4f
    sub x4, x4, x3                 // subtract: a - b
    b 5f
3:  add x4, x4, x3
    b 5f
4:  mul x4, x4, x3
5:  str x4, [x9]                   // replace the top with the result
    b 1b
9:  ldr x0, [x9]
    add sp, sp, #128
    ret
```
```c tests
long eval_rpn_arm(const long *ops, long n);
int main(void) {
    long p1[] = {10, 3, -3};
    long p2[] = {2, 3, -1, 5, 1, -3, -2};
    long p3[] = {6, 7, -2};
    CHECK_INT(eval_rpn_arm(p1, 3), 7);
    CHECK_INT(eval_rpn_arm(p2, 7), 20);
    CHECK_INT(eval_rpn_arm(p3, 3), 42);
    return CM_DONE();
}
```
- **L4–L6** Reserve 128 bytes (keeping `sp` 16-byte aligned) and point `x9` one slot below them.
- **L11** `str x2, [x9, #8]!` pre-increments the top pointer and stores: a push in one instruction.
- **L13–L14** `ldr x3, [x9], #-8` loads the top and then moves the pointer down: a pop.
- **L15–L18** `cmn x2, #1` compares x2 with −1 (it adds 1 and sets flags).
- **L19** a − b. The starter computed b − a.
- **L24–L26** The result is the remaining top; release the frame.
:::

:::exercise RISC-V: walk a bytecode stream
Variable-length instructions must be decoded just to find where the next one starts. Write `count_insns(code)` in RISC-V returning the number of instructions before and including the first HALT in a byte stream where opcode 0 = HALT (1 byte), 1 = PUSH8 (opcode + 1-byte operand), 2 = PUSH32 (opcode + 4-byte operand), anything else = 1 byte.
```riscv starter
    .globl count_insns
    .text
count_insns:
    li t0, 0
1:  lbu t1, 0(a0)
    addi t0, t0, 1
    beqz t1, 9f
    li t2, 1
    beq t1, t2, 2f
    li t2, 2
    beq t1, t2, 3f
    addi a0, a0, 1
    j 1b
2:  addi a0, a0, 2
    j 1b
3:  addi a0, a0, 4
    j 1b
9:  mv a0, t0
    ret
```
```riscv solution
    .globl count_insns
    .text
count_insns:
    li t0, 0                   # instructions seen
1:  lbu t1, 0(a0)              # opcode
    addi t0, t0, 1
    beqz t1, 9f                # HALT: done (counted)
    li t2, 1
    beq t1, t2, 2f
    li t2, 2
    beq t1, t2, 3f
    addi a0, a0, 1             # other opcodes: 1 byte
    j 1b
2:  addi a0, a0, 2             # PUSH8: opcode + 1
    j 1b
3:  addi a0, a0, 5             # PUSH32: opcode + 4
    j 1b
9:  mv a0, t0
    ret
```
```riscv tests
    .globl tests
    .data
code: .byte 2, 0, 0, 0, 0, 1, 7, 9, 0
code2: .byte 2, 1, 1, 1, 1, 0
    .text
tests:
    addi sp, sp, -16
    sd ra, 8(sp)
    la a0, code
    call count_insns
    CHECK_EQ a0, 4, "PUSH32, PUSH8, op 9, HALT"
    la a0, code2
    call count_insns
    CHECK_EQ a0, 2, "PUSH32 whose operand bytes look like opcodes, then HALT"
    ld ra, 8(sp)
    addi sp, sp, 16
    ret
```
- **L5** `lbu`: opcodes are unsigned bytes.
- **L16** PUSH32 occupies 5 bytes: the opcode and a 4-byte operand. The starter advanced by 4, landing on the operand's last byte and decoding it as an opcode: in the first test the operand byte 0 was taken as HALT after 2 instructions; in the second, the operand's bytes (1, 1 …) were decoded as PUSH8 instructions.
- Decoding errors like this desynchronise the whole stream, which is why instruction-set designers either keep lengths simple (fixed 4 bytes in RISC-V's base, ARM64) or make the length easy to compute from the first byte.
:::

:::quiz single
The VM's JZ handler uses `cmovz rbx, rdx` instead of a conditional branch to update the instruction pointer. What does that change?
- [ ] nothing: the processor converts it into a branch
- [x] there's no conditional branch to mispredict inside the handler, but the next dispatch's indirect jump depends on the selected address, so prediction moves there
- [ ] it makes JZ slower in all cases
- [ ] it breaks relative jumps
> Branch-free selection avoids one misprediction source; the indirect dispatch jump must still guess the next handler. Both versions are correct.
:::

## 32.8 A tiny compiler: from 1+2*3 to instructions

Your virtual machine has a stack, so it wants its instructions in this order: *push 1, push 2, push 3, multiply, add*. People write `1+2*3`. A **compiler** bridges the gap, and for formulas it is surprisingly short.

The key is to describe the formula as a grammar with one rule for each level of precedence:

```text
expression  =  term   { ("+" | "-") term }
term        =  factor { ("*" | "/") factor }
factor      =  digit  |  "(" expression ")"
```

Read it aloud: an expression is one or more terms with plus or minus between them. A term is one or more factors, multiplied or divided. Because a *term* is finished before the plus is applied, multiplication binds more tightly, without any special rule.

Now write **one function per rule**. Each one reads its part of the text, and emits the instructions for it. This is called *recursive descent*, and many production compilers work this way.

The trick for a stack machine: emit the operator **after** both operands.

:::exercise Compile a formula to stack code
Write `char *expression(const char **s, char *out)` in C. It reads a formula made of single digits, `+ - * /` and brackets, and writes the stack order as text: a digit means "push", an operator means "take two, calculate, push". For example, `1+2*3` becomes `123*+`. Each function returns the new end of the output. The starter treats all operators alike.
:::hint
You need three functions that call each other: `expression` calls `term`, `term` calls `factor`, and `factor` calls `expression` for brackets. Declare `expression` first.
:::
```c starter
static char *factor(const char **s, char *out) {
    *out++ = *(*s)++;
    return out;
}
char *expression(const char **s, char *out) {
    out = factor(s, out);
    while (**s == '+' || **s == '-' || **s == '*' || **s == '/') {
        char op = *(*s)++;
        out = factor(s, out);
        *out++ = op;
    }
    return out;
}
```
```c solution
char *expression(const char **s, char *out);
static char *factor(const char **s, char *out) {
    if (**s == '(') {
        (*s)++;                              // skip "("
        out = expression(s, out);
        (*s)++;                              // skip ")"
        return out;
    }
    *out++ = *(*s)++;                        // a digit: push it
    return out;
}
static char *term(const char **s, char *out) {
    out = factor(s, out);
    while (**s == '*' || **s == '/') {
        char op = *(*s)++;
        out = factor(s, out);
        *out++ = op;                         // the operator comes after its operands
    }
    return out;
}
char *expression(const char **s, char *out) {
    out = term(s, out);
    while (**s == '+' || **s == '-') {
        char op = *(*s)++;
        out = term(s, out);
        *out++ = op;
    }
    return out;
}
```
```c tests
char *expression(const char **s, char *out);
static const char *comp(const char *src) {
    static char buf[64];
    memset(buf, 0, sizeof buf);
    *expression(&src, buf) = 0;
    return buf;
}
int main(void) {
    CHECK_STR(comp("7"), "7");
    CHECK_STR(comp("1+2"), "12+");
    CHECK_STR(comp("1+2*3"), "123*+");
    CHECK_STR(comp("(1+2)*3"), "12+3*");
    CHECK_STR(comp("9-4-3"), "94-3-");
    CHECK_STR(comp("2*(3+4)*5"), "234+*5*");
    return CM_DONE();
}
```
- **L2–L8** An opening bracket starts a complete new expression. The recursion does all the bookkeeping, on the ordinary call stack.
- **L12–L20** `term` handles `*` and `/`. It returns only when the whole product has been emitted.
- **L21–L29** `expression` has the same shape, one level lower in precedence. The starter had only one level, so `1+2*3` became (1+2)·3.
- **L23–L27** `9-4-3` must mean (9−4)−3. The loop emits each operator as soon as its right operand is complete, which gives exactly this left-to-right order.
- Replace the characters by your real opcodes, and you have a compiler for the machine in this module's project.
:::

## 32.9 The last step: a program that writes machine code

An interpreter reads each bytecode instruction again and again. A **just-in-time compiler** (JIT) translates it once into real machine code, then runs that at full speed. JavaScript engines, the Java virtual machine and the Linux kernel's packet filters all do this.

You already have every piece. Instructions are bytes (Module 1), `mmap` gives you memory (Module 13), and a function is just an address (Module 10). This program builds the function "multiply by k, then add c", with the constants written *into the instructions*:

```c
#include <stdio.h>
#include <string.h>
#include <sys/mman.h>

int main(void) {
    int k = 7, c = 100;
    unsigned char code[] = {
        0x48, 0x69, 0xc7, 0, 0, 0, 0,     // imul rax, rdi, k     (bytes 3-6 = k)
        0x48, 0x05, 0, 0, 0, 0,           // add  rax, c          (bytes 9-12 = c)
        0xc3 };                           // ret
    memcpy(code + 3, &k, 4);              // patch in the constants
    memcpy(code + 9, &c, 4);

    void *page = mmap(0, 4096, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
    if (page == MAP_FAILED) { puts("no memory"); return 1; }
    memcpy(page, code, sizeof code);
    if (mprotect(page, 4096, PROT_READ | PROT_EXEC)) { puts("not allowed to run generated code here"); return 0; }

    long (*f)(long);
    memcpy(&f, &page, sizeof f);          // the address of the page is the function
    printf("f(6) = %ld\n", f(6));         // 6 * 7 + 100
    munmap(page, 4096);
    return 0;
}
```

It prints `f(6) = 142`. Two details matter:

- **Never writable and executable at the same time.** Fill the page first, and then swap the write permission for the execute permission. This rule is called W^X.
- **On ARM64 and RISC-V you must also flush the instruction cache** (`__builtin___clear_cache`), because those processors may still hold the old bytes. x86-64 keeps the two caches in step by itself.

For a stack machine, a simple JIT copies a small template of machine code for each bytecode instruction and patches in the constants. Even this "template JIT" is typically several times faster than an interpreter, because all the fetching, decoding and dispatching has disappeared.

:::quiz multi
Why is JIT-compiled code faster than interpreting the same bytecode?
- [x] No instruction has to be fetched and decoded in software while it runs
- [x] The unpredictable indirect jump after every bytecode instruction is gone
- [ ] Machine code in `mmap` memory runs faster than normal code
- [x] Constants can be written directly into the instructions
> The generated code is ordinary machine code at ordinary speed. The gain is everything that *isn't* there any more. In return, compiling costs time, so real systems interpret first and compile only the parts that run often.
:::

## This module on one page

- An interpreter is a loop: fetch the opcode, jump to its handler, and repeat.
- Keep the hot state (instruction pointer, stack top) in callee-saved registers.
- Dispatch at the end of *each* handler gives the branch predictor more to work with than one shared jump.
- Check the bytecode once, before running it, instead of at every instruction.
- A compiler for formulas is one function per level of precedence.
- A JIT writes real machine code into memory, then makes it executable.

**Where to go from here**

| If you enjoyed … | Try next |
|---|---|
| the interpreter | add functions and local variables to your machine |
| the compiler | *Crafting Interpreters*, from start to finish |
| the JIT | compile your loop to x86-64, and compare the speed |
| the low-level side | a small RISC-V kernel in QEMU |
| performance | take one kernel from your own work, and bring it to 80 % of peak |

## Challenge questions

1. **Count the work.** The prime-counting program runs about 10× slower in the interpreter than as native code. Estimate how many bytecode instructions it executes and the time per instruction, and say where that time goes.

:::answer Answer
The inner loop (`LOAD D, DUP, MUL, LOAD N, PUSH 1, ADD, LT, JZ, LOAD N, LOAD D, MOD, JZ, LOAD D, PUSH 1, ADD, STORE D, JMP`) is 17 bytecode instructions per trial division. Counting primes below 20 000 this way performs 301 275 trial divisions (computed by replaying the loop), plus about 25 instructions of outer-loop work for each of the 19 998 candidates: roughly 5.1 × 10⁶ + 0.5 × 10⁶ ≈ 5.6 × 10⁶ bytecode instructions in ~11 ms, about 2 ns or 5–6 core cycles per bytecode instruction. Each instruction costs a dispatch (load, bounds check, table load, indirect jump: the jump is well predicted because the loop's opcode sequence repeats exactly) and a handler with a few memory operations on the operand stack. The native version performs the same 301 275 `idiv`s but none of the ~16 dispatches and stack round-trips around each one, hence the ~10× gap.
:::

2. **Why is the assembly interpreter only ~20 % faster than the C switch?** Look at what gcc generates for `c_run` and explain.

:::answer Answer
gcc compiles the `switch` into a jump table, the same fetch–bounds-check–indirect-jump structure as the hand-written dispatcher, and keeps `ip`, `sp` and `vars` in registers. The remaining differences are small: the C version re-checks the bound at the top of the switch, may keep some values in caller-saved registers that need saving around `vm_print`, and uses `memcpy` for immediates (compiled to plain loads). Big speedups over a good C switch come from structural changes, not from re-expressing the same structure in assembly: threaded dispatch, top-of-stack caching, superinstructions, register-based bytecode, or a JIT. This is the general lesson of Module 31: measure, and write assembly where it changes what the machine does.
:::

3. **Making it safe.** The VM trusts its bytecode. List the checks a VM must add before running untrusted bytecode (like a browser's WebAssembly engine), and where each goes.

:::answer Answer
(1) **Operand-stack bounds**: overflow on push and underflow on pop, either checked in each handler or, better, verified statically: compute the stack depth at every instruction ahead of time (as the JVM verifier and WebAssembly validation do) and reject programs whose depth isn't consistent or exceeds the limit. (2) **Jump targets**: every JMP/JZ must land on an instruction boundary inside the code; check while validating. (3) **Variable indices** must be in range (check at validation: LOAD/STORE operands are constants). (4) **Opcode validity** (already handled: unknown opcodes halt). (5) **Truncated instructions** at the end of the code. (6) **Arithmetic traps**: MOD by zero (and INT_MIN % −1) raise SIGFPE in the handler: check the divisor. (7) **Termination**: limit the instruction count or time (fuel) to stop infinite loops. Static validation keeps the hot handlers free of checks, which is how fast and safe interpreters are built.
:::

## Plan your project: the bytecode virtual machine

Build the complete VM of 32.1 in x86-64 assembly and run a real program on it.

**Components**

1. **`vm.s`**: `long vm_run(const unsigned char *code, long *stack, long *vars)` with the dispatch loop, 16 handlers and a relative jump table; interpreter state in callee-saved registers; PRINT calls `vm_print` in C.
2. **`main.c`**: a tiny assembler (functions that append opcodes and immediates, `jump`/`patch` for forward jumps and `jump_to` for backward ones), a program that counts the primes below 20 000 by trial division using variables N, D, ISP and COUNT, the same interpreter written in C with a `switch` as a reference, and the same algorithm in native C.
3. Checks: all three must print 2 262 (the number of primes below 20 000); timings of each.

**Milestones**: (1) HALT, PUSH, ADD and PRINT with a three-instruction program; (2) the remaining arithmetic and stack operations, each tested against the C interpreter; (3) jumps and the assembler's back-patching; (4) LOAD/STORE and the full program; (5) timing.

**Extensions**: threaded dispatch (copy the `next` sequence into each handler) and top-of-stack caching in a register, measuring each; superinstructions for the inner loop; static validation of jump targets and stack depth; a port to ARM64 or RISC-V; a minimal JIT that translates PUSH/ADD/MUL sequences into x86-64 machine code in an `mmap`ed buffer.

:::answer Full solution with line-by-line explanation
```asm norun
    .intel_syntax noprefix
    .section .note.GNU-stack,"",@progbits
# long vm_run(const unsigned char *code, long *stack, long *vars)
# A stack-based bytecode interpreter. Registers during execution:
#   rbx = instruction pointer, r12 = address of the top stack element,
#   r13 = jump table, r14 = variables. Returns the top of the stack at HALT.
    .equ NOPS, 16
    .text
    .globl vm_run
vm_run:
    push rbx
    push r12
    push r13
    push r14
    sub rsp, 8                            # 4 pushes + 8: rsp aligned for calls (PRINT)
    mov rbx, rdi
    lea r12, [rsi - 8]                    # empty stack: top is below the first slot
    mov r14, rdx
    lea r13, [rip + optab]

next:                                     # fetch, decode, dispatch
    movzx eax, byte ptr [rbx]
    inc rbx
    cmp eax, NOPS
    jae op_halt                           # unknown opcode: stop
    movsxd rax, dword ptr [r13 + rax*4]
    add rax, r13
    jmp rax

op_halt:
    mov rax, qword ptr [r12]              # result: the top of the stack
    add rsp, 8
    pop r14
    pop r13
    pop r12
    pop rbx
    ret
op_push:                                  # PUSH imm64
    mov rax, qword ptr [rbx]
    add rbx, 8
    add r12, 8
    mov qword ptr [r12], rax
    jmp next
op_add:
    mov rax, qword ptr [r12]
    sub r12, 8
    add qword ptr [r12], rax
    jmp next
op_sub:                                   # ... a b -> ... a-b
    mov rax, qword ptr [r12]
    sub r12, 8
    sub qword ptr [r12], rax
    jmp next
op_mul:
    mov rax, qword ptr [r12]
    sub r12, 8
    imul rax, qword ptr [r12]
    mov qword ptr [r12], rax
    jmp next
op_lt:                                    # ... a b -> ... (a < b)
    mov rax, qword ptr [r12]
    sub r12, 8
    xor ecx, ecx
    cmp qword ptr [r12], rax
    setl cl
    mov qword ptr [r12], rcx
    jmp next
op_dup:
    mov rax, qword ptr [r12]
    add r12, 8
    mov qword ptr [r12], rax
    jmp next
op_swap:
    mov rax, qword ptr [r12]
    mov rcx, qword ptr [r12 - 8]
    mov qword ptr [r12], rcx
    mov qword ptr [r12 - 8], rax
    jmp next
op_drop:
    sub r12, 8
    jmp next
op_jmp:                                   # JMP rel32 (relative to the next instruction)
    movsxd rax, dword ptr [rbx]
    lea rbx, [rbx + rax + 4]
    jmp next
op_jz:                                    # JZ rel32: pop; jump if it was 0
    mov rcx, qword ptr [r12]
    sub r12, 8
    movsxd rax, dword ptr [rbx]
    add rbx, 4
    lea rdx, [rbx + rax]
    test rcx, rcx
    cmovz rbx, rdx
    jmp next
op_print:                                 # pop and call vm_print(value) in C
    mov rdi, qword ptr [r12]
    sub r12, 8
    call vm_print@PLT                     # rbx, r12-r14 are callee-saved: they survive
    jmp next
op_over:                                  # ... a b -> ... a b a
    mov rax, qword ptr [r12 - 8]
    add r12, 8
    mov qword ptr [r12], rax
    jmp next
op_mod:                                   # ... a b -> ... a % b
    mov rcx, qword ptr [r12]
    sub r12, 8
    mov rax, qword ptr [r12]
    cqo
    idiv rcx
    mov qword ptr [r12], rdx
    jmp next
op_load:                                  # LOAD idx8: push vars[idx]
    movzx eax, byte ptr [rbx]
    inc rbx
    mov rax, qword ptr [r14 + rax*8]
    add r12, 8
    mov qword ptr [r12], rax
    jmp next
op_store:                                 # STORE idx8: vars[idx] = pop
    movzx eax, byte ptr [rbx]
    inc rbx
    mov rcx, qword ptr [r12]
    sub r12, 8
    mov qword ptr [r14 + rax*8], rcx
    jmp next

    .section .rodata
    .balign 4
optab:                                    # offsets from optab: position independent
    .long op_halt - optab, op_push - optab, op_add - optab, op_sub - optab
    .long op_mul - optab, op_lt - optab, op_dup - optab, op_swap - optab
    .long op_drop - optab, op_jmp - optab, op_jz - optab, op_print - optab
    .long op_over - optab, op_mod - optab, op_load - optab, op_store - optab
```

- **L2** Non-executable stack note.
- **L7** The number of opcodes, used to validate fetched opcodes.
- **L10–L15** Save the callee-saved registers that will hold the interpreter state, and align `rsp` for the call in PRINT.
- **L16–L19** `rbx` = instruction pointer, `r12` = address of the top element (one slot below the stack: empty), `r14` = variables, `r13` = the jump table.
- **L21–L28** The dispatcher: fetch, advance, validate, look up the handler's offset, add the table address, jump.
- **L30–L37** HALT returns the top of the stack and restores the saved registers.
- **L38–L43** PUSH reads an 8-byte immediate after the opcode and pushes it.
- **L44–L53** ADD and SUB: pop the top (b), combine into the new top (a op b) in place.
- **L54–L59** MUL needs the product in a register (`imul` can't write memory), then stores it.
- **L60–L67** LT compares a with b and stores 0 or 1 with `setl`.
- **L68–L81** DUP, SWAP and DROP manipulate the top elements directly.
- **L82–L85** JMP adds the sign-extended 32-bit offset to the address of the next instruction (after the 4 operand bytes).
- **L86–L94** JZ pops the condition, computes the target, and selects it with `cmovz` if the value was 0.
- **L95–L99** PRINT pops into `rdi` and calls C; the state registers are callee-saved and the stack is aligned.
- **L100–L104** OVER copies the second element to the top.
- **L105–L112** MOD: `cqo` sign-extends the dividend into `rdx:rax`, `idiv` leaves the remainder in `rdx`.
- **L113–L126** LOAD and STORE read a 1-byte variable index and copy between the stack and `vars`.
- **L128–L134** The jump table in `.rodata`, as 32-bit offsets from its own start: no relocations needed.

The driver with the assembler, the C interpreter and the native version:

```c norun
#include <stdio.h>
#include <string.h>
#include <time.h>

enum { HALT, PUSH, ADD, SUB, MUL, LT, DUP, SWAP, DROP, JMP, JZ, PRINT, OVER, MOD, LOAD, STORE };

long vm_run(const unsigned char *code, long *stack, long *vars);
void vm_print(long v) { printf("vm: %ld\n", v); }

/* --- a tiny assembler for the bytecode --- */
static unsigned char code[4096];
static int pc;
static void op(int o) { code[pc++] = (unsigned char)o; }
static void push(long v) { op(PUSH); memcpy(code + pc, &v, 8); pc += 8; }
static void var(int o, int i) { op(o); code[pc++] = (unsigned char)i; }
static int jump(int o) { op(o); pc += 4; return pc; }            /* returns the patch position */
static void patch(int at, int target) { int rel = target - at; memcpy(code + at - 4, &rel, 4); }
static void jump_to(int o, int target) { int at = jump(o); patch(at, target); }

/* the same interpreter in C, with a switch, for comparison */
static long c_run(const unsigned char *ip, long *sp, long *vars) {
    sp--;
    for (;;) {
        long a, b; int rel;
        switch (*ip++) {
        case PUSH: memcpy(&a, ip, 8); ip += 8; *++sp = a; break;
        case ADD: b = *sp--; *sp += b; break;
        case SUB: b = *sp--; *sp -= b; break;
        case MUL: b = *sp--; *sp *= b; break;
        case LT: b = *sp--; *sp = *sp < b; break;
        case DUP: a = *sp; *++sp = a; break;
        case SWAP: a = sp[0]; sp[0] = sp[-1]; sp[-1] = a; break;
        case DROP: sp--; break;
        case JMP: memcpy(&rel, ip, 4); ip += 4 + rel; break;
        case JZ: a = *sp--; memcpy(&rel, ip, 4); ip += 4; if (a == 0) ip += rel; break;
        case PRINT: vm_print(*sp--); break;
        case OVER: a = sp[-1]; *++sp = a; break;
        case MOD: b = *sp--; *sp %= b; break;
        case LOAD: *++sp = vars[*ip++]; break;
        case STORE: vars[*ip++] = *sp--; break;
        default: return *sp;
        }
    }
}

static double now(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec + 1e-9 * t.tv_nsec; }

int main(void) {
    enum { N, D, ISP, COUNT };                    /* variable slots */
    const long LIMIT = 20000;
    /* count = 0; n = 2 */
    push(0); var(STORE, COUNT);
    push(2); var(STORE, N);
    int loop_n = pc;                              /* while (n < LIMIT) */
    var(LOAD, N); push(LIMIT); op(LT);
    int exit_n = jump(JZ);
    push(2); var(STORE, D);                       /*   d = 2; isp = 1 */
    push(1); var(STORE, ISP);
    int loop_d = pc;                              /*   while (d*d < n+1) */
    var(LOAD, D); op(DUP); op(MUL);
    var(LOAD, N); push(1); op(ADD); op(LT);
    int exit_d = jump(JZ);
    var(LOAD, N); var(LOAD, D); op(MOD);          /*     if (n % d == 0) { isp = 0; break; } */
    int not_div = jump(JZ);
    var(LOAD, D); push(1); op(ADD); var(STORE, D);/*     d++ */
    jump_to(JMP, loop_d);
    patch(not_div, pc);
    push(0); var(STORE, ISP);
    patch(exit_d, pc);                            /*   count += isp; n++ */
    var(LOAD, COUNT); var(LOAD, ISP); op(ADD); var(STORE, COUNT);
    var(LOAD, N); push(1); op(ADD); var(STORE, N);
    jump_to(JMP, loop_n);
    patch(exit_n, pc);
    var(LOAD, COUNT); op(DUP); op(PRINT);         /* print count, and leave it as the result */
    op(HALT);

    long stack[256], vars[8] = {0};
    printf("bytecode: %d bytes\n", pc);
    double t0 = now(); long r1 = vm_run(code, stack, vars); double t1 = now();
    memset(vars, 0, sizeof vars);
    long r2 = c_run(code, stack, vars); double t2 = now();
    long count = 0;                               /* the same algorithm, compiled directly */
    for (long n = 2; n < LIMIT; n++) { int isp = 1; for (long d = 2; d * d < n + 1; d++) if (n % d == 0) { isp = 0; break; } count += isp; }
    double t3 = now();
    printf("asm interpreter : %ld primes below %ld, %6.1f ms\n", r1, LIMIT, 1e3 * (t1 - t0));
    printf("C switch interp.: %ld primes,           %6.1f ms\n", r2, 1e3 * (t2 - t1));
    printf("native C        : %ld primes,           %6.1f ms\n", count, 1e3 * (t3 - t2));
    return 0;
}
```

Output (`gcc -O2 -o vm main.c vm.s && ./vm`, two runs on the test machine):

```text
bytecode: 154 bytes
vm: 2262
vm: 2262
asm interpreter : 2262 primes below 20000,   11.1 ms
C switch interp.: 2262 primes,             13.8 ms
native C        : 2262 primes,              1.2 ms
bytecode: 154 bytes
vm: 2262
vm: 2262
asm interpreter : 2262 primes below 20000,   11.5 ms
C switch interp.: 2262 primes,             14.1 ms
native C        : 2262 primes,              1.2 ms
```

The two `vm:` lines come from the PRINT instruction in each interpreter. All three implementations agree on 2 262, the number of primes below 20 000. The assembly interpreter is about 20 % faster than the C switch version and about 9–10× slower than native code; challenges 1 and 2 explain both ratios, and the extensions list the next steps an interpreter designer would take.
:::

## Five books, one chapter

:::merge
all: Fetch, decode, execute: a processor, an interpreter and a virtual machine are the same loop in different materials.
csapp | builds a processor for its own instruction set, with the same questions that you face here: encoding, registers, errors.
hyde | contributes the state machine and the indirect jump, the heart of the dispatch loop.
cod | shows how C is compiled and how Java bytecode is interpreted.
differ: The hardware does the steps at the same time, software one after the other. That is why an interpreter is 10 to 50 times slower than the machine it runs on, and why JIT compilers exist.
:::

**Further reading on this topic**

:::books
nystrom | Part III, A Bytecode Virtual Machine | Builds a complete language in C, with the same dispatch loop as yours
nystrom | Chapter 6, Parsing Expressions | Recursive descent, explained with patience
agner | Manual 3, the parts on indirect branches | Why dispatch costs what it costs
:::
