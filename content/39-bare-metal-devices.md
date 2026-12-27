---
title: "Talking to Devices: Bare Metal Programming"
part: Part VII · The Complete Picture
focus: ★★ Deeper
time: 8 h
tag: Blink a light, send a letter through a serial port, and run on a machine without an operating system.
first: 1,2,3
summary: Assembly where it is at home - directly on the hardware. Memory-mapped registers and why volatile matters; setting fields in shared registers with read-modify-write; GPIO pins, the set and clear registers; debouncing a button; polling and interrupts, timers, DMA and memory barriers for devices; start-up code. Project - a RISC-V program without an operating system that prints over a serial port and is woken by a timer interrupt.
---

In a washing machine, a drone or a keyboard there is no Linux. Your program is alone with the hardware. Assembly is at home here: the first instructions after switching on can't be anything else, and every device is controlled by plain loads and stores.

:::start
plain: Imagine a wall of switches and lamps, and each has an address. Write a 1 to a certain address and a lamp goes on. Read from another address and you learn whether a button is pressed. That is how a processor talks to devices: they pretend to be memory.
can: change three bits in a device register without disturbing the other 29
can: explain what `volatile` is for, and what it isn't for
can: write a program that runs without any operating system
words: load/store architecture, mask, interrupt, exception, memory barrier, cache, stack pointer, linker
:::

## 39.1 Devices that look like memory

Certain addresses don't lead to memory chips but to devices. This is called **memory-mapped I/O**. A store to such an address *does* something, and a load may do something too: reading a receive register removes the character from it.

So device registers are not variables:

| Memory | Device register |
|---|---|
| reading twice gives the same value | the second read may give the next character |
| a store that nobody reads is pointless | every store is an action |
| order doesn't matter to a single thread | order is the whole point |
| caching is good | caching would be a disaster |

In C, the compiler has to be told. **`volatile`** means: perform exactly these loads and stores, in this order. Without it, a loop that waits for a status bit is "optimised" into one load and an endless loop. In assembly you write each access yourself, so nothing gets lost. But the *processor* may still reorder, and that is what barriers are for (section 39.5). `volatile` is not a tool for threads: it gives neither atomicity nor ordering between cores.

:::quiz single
`while (!(*status & 1)) ;` compiles to a single load followed by `jmp` to itself. What is missing?
- [ ] A memory barrier
- [x] `volatile` in the type of `status`
- [ ] Optimisation level `-O0`
- [ ] An interrupt
> The compiler sees that nothing in the loop changes the value, so it loads it once. `-O0` would hide the mistake, not repair it.
:::

## 39.2 Changing a few bits in a shared register

Device registers pack many settings together. On the Raspberry Pi up to model 4, the function of each pin takes 3 bits, so ten pins share a 32-bit register: pins 0–9 are in the first one, pins 10–19 in the second, and so on. To make pin 17 an output, you have to change three bits, and leave the other 29 alone:

1. **Read** the register.
2. **Clear** the field with AND NOT.
3. **Insert** the new value with OR.
4. **Write** it back.

This is a *read-modify-write*, and it has a gap: if an interrupt changes the same register between steps 1 and 4, its change is lost. It is the race of Module 21, on a single core.

:::exercise ARM64: choose the function of a pin
Write `void pin_mode(volatile unsigned *base, unsigned pin, unsigned mode)` in ARM64. `base` points to the function registers described above (10 pins of 3 bits per 32-bit register). Set the field of `pin` to `mode` (0 to 7), and change nothing else.
:::hint
register = pin / 10 and shift = (pin % 10) · 3. There is no remainder instruction: `udiv`, then `msub`.
:::
```arm64 starter
    .text
    .globl pin_mode
pin_mode:
    mov w3, 10
    udiv w4, w1, w3
    msub w5, w4, w3, w1
    add w5, w5, w5, lsl 1
    lsl w2, w2, w5
    str w2, [x0, w4, uxtw 2]
    ret
```
```arm64 solution
    .text
    .globl pin_mode
pin_mode:
    mov w3, 10
    udiv w4, w1, w3                 // which register
    msub w5, w4, w3, w1             // pin % 10
    add w5, w5, w5, lsl 1           // * 3 = the position of the field
    mov w6, 7
    lsl w6, w6, w5                  // a mask over the field
    lsl w2, w2, w5                  // the new value, in place
    ldr w7, [x0, w4, uxtw 2]        // read
    bic w7, w7, w6                  // clear the field
    orr w7, w7, w2                  // insert
    str w7, [x0, w4, uxtw 2]        // write
    ret
```
```c tests
void pin_mode(volatile unsigned *base, unsigned pin, unsigned mode);
int main(void) {
    unsigned r[6] = {0, 0, 0, 0, 0, 0xFFFFFFFF};
    pin_mode(r, 17, 1);
    CHECK_HEX(r[1], 1u << 21);
    pin_mode(r, 10, 4);
    CHECK_HEX(r[1], 1u << 21 | 4);
    pin_mode(r, 17, 0);
    CHECK_HEX(r[1], 4);
    CHECK_HEX(r[0], 0);
    pin_mode(r, 53, 2);
    CHECK_HEX(r[5], 0xFFFFF5FF);
    return CM_DONE();
}
```
- **L5–L6** Quotient and remainder: ARM64 has no remainder instruction, so multiply back and subtract.
- **L7** Times 3 with a shifted operand.
- **L11–L14** Read, clear, insert, write. `bic` is AND NOT in one instruction. The starter wrote only the new field, and so it switched the nine other pins to "input".
- **L11** `[x0, w4, uxtw 2]` extends the 32-bit index and multiplies it by 4: a whole array access in one operand.
:::

## 39.3 Pins, lamps and a nervous button

Hardware designers know about the read-modify-write gap, so output pins have **two** registers: writing a 1 to a bit of the *set* register switches that pin on, and writing it to the *clear* register switches it off. Zeros do nothing. No reading, no gap: one store, and no other pin is touched.

A blinking light, the "Hello, World" of hardware, is then: set, wait, clear, wait, and repeat.

**Inputs lie.** A mechanical button bounces: when pressed, its contact opens and closes for some milliseconds, and a fast program sees ten presses. The usual cure is **debouncing**: sample every millisecond, and believe a new state only when it has been stable for a while. The elegant version keeps the last eight samples as the bits of a byte.

:::exercise Debounce a button
Write `int pressed(unsigned char *history, int level)` in x86-64. It is called once per millisecond with the current level (0 or 1). Shift the level into `*history`. Return 1 exactly once per press: at the moment when the last 7 samples are 1 and the one before them is 0. Otherwise return 0.
:::hint
After shifting, the history byte must be exactly `0x7F`: a 0 followed by seven ones.
:::
```asm starter
    .intel_syntax noprefix
    .text
    .globl pressed
pressed:
    movzx ecx, byte ptr [rdi]
    add ecx, ecx
    or ecx, esi
    mov byte ptr [rdi], cl
    xor eax, eax
    cmp cl, 0xFF
    sete al
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl pressed
pressed:
    movzx ecx, byte ptr [rdi]
    add ecx, ecx                # make room for the new sample
    or ecx, esi
    mov byte ptr [rdi], cl      # the last 8 samples
    xor eax, eax
    cmp cl, 0x7F                # 0, then seven times 1
    sete al
    ret
```
```c tests
int pressed(unsigned char *history, int level);
int main(void) {
    const char *signal = "0001011011111111111111100101000000000111111111000";
    unsigned char h = 0;
    int count = 0, at = -1;
    for (int i = 0; signal[i]; i++) if (pressed(&h, signal[i] - '0')) { count++; if (at < 0) at = i; }
    CHECK_INT(count, 2);
    CHECK_INT(at, 14);
    h = 0; count = 0;
    for (int i = 0; i < 100; i++) count += pressed(&h, i & 1);
    CHECK_INT(count, 0);
    return CM_DONE();
}
```
- **L6–L8** The byte is a tiny film of the last eight milliseconds.
- **L10** `0x7F` is true for only *one* call per press, because on the next call it becomes `0xFF`. The starter tested for `0xFF`, and so it reported a press on every millisecond while the button was held.
- Several filters, one integer comparison: this is why embedded programmers love bit tricks.
:::

## 39.4 Asking or being called

How do you know that a device is ready?

**Polling**: ask again and again. It is simple and reacts at once, but the processor does nothing else and never sleeps.

**Interrupts**: the device calls. The processor finishes the current instruction, saves its place, and jumps to your handler (sections 23.2 and 28.9). In between it can work, or sleep with `wfi`, which saves the battery.

**DMA** (direct memory access): for large amounts, a separate unit moves the data between device and memory by itself, and sends a single interrupt at the end.

| | Reaction time | Cost per event | Use it for |
|---|---|---|---|
| polling | immediate | all the time | very short waits, start-up code |
| interrupt | microseconds | entering and leaving the handler | keys, timers, single characters |
| DMA | after the block | very low per byte | sound, network, disks |

Fast network cards mix them: an interrupt announces the first packet, and then the driver polls as long as more keep coming.

:::quiz single
A serial port delivers 100,000 characters per second, with an interrupt for each. The handler takes 2 µs. How much of the processor's time does it use?
- [ ] 2 %
- [x] 20 %
- [ ] 50 %
- [ ] 200 %
> 100,000 × 2 µs = 0.2 s per second. A small buffer in the device (16 characters per interrupt) brings it down to about 1 %, and DMA close to zero.
:::

## 39.5 Order matters: barriers for devices

Take a device that reads its job from memory. You (1) write the description of the job into memory, and (2) write "go" to the device register. If the second store arrives first, the device reads rubbish.

The processor keeps the order of accesses to device memory among themselves. But between *normal* and *device* memory, ARM64 and RISC-V may reorder. So you need a barrier in the middle: `dsb st` on ARM64, or `fence w, o` on RISC-V ("all earlier memory writes before all later device outputs"). x86 keeps stores in order, so for ordinary memory nothing is needed there, apart from non-temporal stores.

If the device uses DMA and doesn't take part in cache coherence, you also have to clean the cache by hand before "go", so that the data has really reached the memory.

:::quiz multi
What can go wrong if the barrier before "go" is missing on ARM64?
- [x] The device starts before the job description is visible in memory
- [ ] The compiler removes the store
- [x] It works for months, and fails on a newer, more aggressive processor
- [ ] The processor raises an exception
> Missing barriers don't cause errors, only possibilities. That is what makes them so unpleasant to find.
:::

## 39.6 The first instruction

When a small processor starts, it jumps to a fixed address. There the linker has to place your first instruction, with a linker script or an option such as `-Ttext`. At that moment nothing is ready: no stack, no cleared `.bss`, no interrupt handler. Section 28.9 lists the five duties of start-up code. The project shows them at work.

## This module on one page

- Device registers are actions, not variables: `volatile` in C.
- Shared fields: read, clear, insert, write. Prefer set and clear registers where they exist.
- Buttons bounce: keep a history and compare it with a pattern.
- Polling for short waits, interrupts for rare events, DMA for large amounts.
- A barrier between "the data is ready" and "go".
- Start-up: stack, `.bss`, handler, then `main`.

| Symptom | Likely cause |
|---|---|
| Works with `-O0`, hangs with `-O2` | a missing `volatile` |
| Changing one pin switches another off | read-modify-write forgotten, or interrupted |
| One press counts five times | no debouncing |
| The interrupt fires once and never again | the request wasn't acknowledged in the device |

## Challenge questions

1. **The lost character.** A handler receives characters into a ring buffer, and the main program takes them out. Why does this need no lock on a single core, and what is still required?

:::answer Answer
It is the queue with one producer and one consumer from section 21.8. The handler changes only `head`, and the main program only `tail`, so no counter has two writers. What is still required: the data must be stored *before* `head` is advanced (in C both must be `volatile`, or atomic with release order, so that the compiler keeps the order), and the counters must be written with a single instruction. A 64-bit counter on a 32-bit processor would be written in two halves, and an interrupt could see one old and one new half. If the buffer is full, the handler must drop the character and note it, because it can't wait: the main program doesn't run while the handler does.
:::

2. **Sleeping without missing the bell.** The main loop does: if no work, then `wfi`. An interrupt arrives exactly between the test and the `wfi`. What happens, and how do you prevent it?

:::answer Answer
The handler runs, sets the flag "work to do", and returns. Then the main program executes `wfi`, and sleeps although there is work, until the next interrupt comes along: a *lost wake-up*. The cure is to switch interrupts off before the test. `wfi` wakes up on a pending interrupt even if interrupts are disabled. So: disable interrupts, test the flag, `wfi` if there is nothing, enable interrupts (now the handler runs), and repeat. On x86, the pair `sti; hlt` solves it in another way: interrupts are accepted only after the instruction that follows `sti`.
:::

## Plan your project: a program without an operating system

Write a RISC-V program for the board `virt` of the emulator QEMU. It should print a greeting over the serial port, be woken three times by a timer interrupt, and then switch the machine off.

**What the hardware offers**

- Serial port: data register at `0x10000000`. At offset 5, bit 5 says "ready to send".
- Timer: current time at `0x0200bff8` (10 million ticks per second), compare value at `0x02004000`. An interrupt is requested as long as time ≥ compare value.
- Writing `0x5555` to `0x100000` ends QEMU.

**Design decisions**

- *Polling* for sending, since a character is quick. *An interrupt* for the timer, so that the processor sleeps in between.
- *The handler saves every register that it uses*, including `ra`, because it calls functions.
- *Acknowledging*: setting a new compare value in the future withdraws the request.

**Milestones**: (1) one character; (2) a text; (3) the timer by polling; (4) the interrupt.

**Extensions**: receive characters and echo them; a clock that shows the seconds; two tasks that the timer switches between (Module 11's coroutine, driven by the interrupt): the heart of an operating system.

:::answer Full solution with line-by-line explanation
```riscv norun
# bare.s: RISC-V without an operating system (QEMU "virt" board)
    .equ UART, 0x10000000               # serial port: data register
    .equ LSR, 5                         # line status; bit 5 = ready to send
    .equ CLINT_CMP, 0x02004000          # timer: compare register of core 0
    .equ CLINT_TIME, 0x0200bff8         # timer: current time, 10 MHz
    .equ POWER, 0x100000                # writing 0x5555 here switches QEMU off
    .equ TICK, 1000000                  # 0.1 s
    .globl _start
_start:
    la sp, stack_top
    la a0, hello
    call puts
    la t0, trap                         # interrupts and exceptions go here
    csrw mtvec, t0
    call next_tick
    li t0, 0x80                         # allow the timer interrupt ...
    csrs mie, t0
    csrsi mstatus, 8                    # ... and interrupts in general
    li s0, 0                            # ticks seen
1:  wfi                                 # sleep until something happens
    li t0, 3
    blt s0, t0, 1b
    la a0, bye
    call puts
    li t0, POWER
    li t1, 0x5555
    sw t1, 0(t0)
2:  j 2b

    .balign 4
trap:                                   # may come between any two instructions
    addi sp, sp, -64
    sd ra, 0(sp)
    sd t0, 8(sp)
    sd t1, 16(sp)
    sd t2, 24(sp)
    sd a0, 32(sp)
    addi s0, s0, 1                      # shared with the main program on purpose
    la a0, tick
    call puts
    call next_tick                      # also withdraws the request
    ld ra, 0(sp)
    ld t0, 8(sp)
    ld t1, 16(sp)
    ld t2, 24(sp)
    ld a0, 32(sp)
    addi sp, sp, 64
    mret

next_tick:                              # compare = now + TICK
    li t0, CLINT_TIME
    ld t1, 0(t0)
    li t2, TICK
    add t1, t1, t2
    li t0, CLINT_CMP
    sd t1, 0(t0)
    ret

puts:                                   # a0 = text ending in 0
    li t0, UART
1:  lbu t1, 0(a0)
    beqz t1, 3f
2:  lbu t2, LSR(t0)                     # wait until the port is ready
    andi t2, t2, 0x20
    beqz t2, 2b
    sb t1, 0(t0)                        # send one character
    addi a0, a0, 1
    j 1b
3:  ret

hello: .asciz "Hello from a machine without an operating system\n"
tick:  .asciz "tick\n"
bye:   .asciz "three ticks, good night\n"
    .balign 16
    .zero 1024
stack_top:
```

- **L2–L7** The hardware addresses from the description of the board.
- **L10–L12** The very first instruction makes a stack. Before it, no `call` would be safe in general.
- **L13–L15** `mtvec` gets the address of the handler, and the first alarm is set *before* interrupts are allowed.
- **L16–L18** Two switches: this interrupt (bit 7 of `mie`), and interrupts altogether (bit 3 of `mstatus`).
- **L19–L22** Sleep, and count. The loop tests after every wake-up.
- **L23–L28** Say goodbye and switch off.
- **L30–L37** The handler can come between any two instructions, so it saves all the registers that it and its functions change.
- **L38** `s0` is shared deliberately. The main program only reads it.
- **L41–L48** Set the next alarm, restore everything, and `mret` returns to the interrupted place.
- **L50–L57** The next alarm = now + 0.1 s.
- **L59–L69** Sending by polling: wait for "ready", then store the character.
- **L74–L76** A kilobyte of stack behind the program.

Build and run:

```text
$ riscv64-linux-gnu-gcc -nostdlib -static -mcmodel=medany \
      -Wl,-Ttext=0x80000000,--build-id=none bare.s -o bare.elf
$ qemu-system-riscv64 -machine virt -bios none -nographic -kernel bare.elf
Hello from a machine without an operating system
tick
tick
tick
three ticks, good night
```

QEMU loads the program at `0x80000000`, where the memory of this board begins, and jumps there. Nothing runs below your code: no firmware, no kernel, no library.
:::

## Twenty books, one chapter

:::merge
all: Devices are addresses. Read, change and write only your own bits, and mind the order.
armsmith | is the only one of the five that leaves the computer: it programs the pins of a Raspberry Pi, first through Linux and then directly through the registers.
differ: On a Raspberry Pi with Linux, the kernel still stands between you and the hardware. The project here goes one step further and runs with no system at all, in an emulator, so you need no soldering iron.
:::
