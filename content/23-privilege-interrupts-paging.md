---
title: "Privilege, Interrupts, Paging and Booting"
part: Part IV · Systems
focus: ★★ Advanced
time: 11 h
summary: What lies under the operating system. Privilege levels - x86 rings and the current privilege level, ARM64 exception levels, RISC-V U/S/M modes - and which instructions are privileged; how a system call crosses into the kernel (syscall, MSRs, swapgs, sysret); exceptions and interrupts - vectors, the IDT and gate descriptors, error codes, the interrupt stack frame and iretq, the APIC timer; virtual memory - 4-level page tables, page-table entries and their bits, CR3 and the TLB, page faults with CR2 and the error code, huge pages; segmentation's remains - GDT, fs and gs; booting from firmware to long mode - real mode at 0x7C00, protected mode, PAE paging and EFER.LME; the same ideas on ARM64 and RISC-V. Project - a 512-byte boot sector that switches from real mode to 32-bit protected mode, run in QEMU.
tag: Under the operating system: privilege, interrupts, and the maps that give each program its own memory.
first: 1,2,3
---

Everything so far ran in **user mode**, inside a process the operating system created. This module looks underneath: the hardware mechanisms the kernel uses to protect itself, handle interrupts and give every process its own address space, and how a computer gets from power-on to running a kernel. You can't execute most of these instructions in a normal program (that's the point of privilege), so the exercises compute the data structures the hardware reads (page-table entries, gate descriptors) and use the few system features available in user mode; the project runs real privileged code in a virtual machine.

:::start
plain: The kernel is the caretaker of a block of flats. Tenants (programs) have keys only to their own rooms. Each has a private map of the building that shows only their own doors. If someone tries a door that isn't on their map, an alarm rings and the caretaker comes: that is a page fault.
can: explain what changes when a program enters the kernel
can: translate a virtual address by hand
can: say what the kernel does on a page fault
words: kernel, interrupt, exception, virtual address, physical address, page table, page fault, TLB, context switch
:::

## 23.1 Privilege levels

| Architecture | Levels | Kernel | User |
|---|---|---|---|
| x86-64 | rings 0–3 (current privilege level, CPL, in the low 2 bits of `cs`) | ring 0 | ring 3 |
| ARM64 | exception levels EL0–EL3 | EL1 (EL2 hypervisor, EL3 firmware) | EL0 |
| RISC-V | modes U, S, M | S (M: firmware) | U |

**Privileged instructions** fault when executed at user level: on x86, `hlt`, `cli`/`sti`, `lgdt`/`lidt`, `mov` to or from `cr0`/`cr3`/`cr4`, `rdmsr`/`wrmsr`, `invlpg`, and port I/O (`in`/`out`, unless the I/O permission bitmap allows it). The processor raises a **general-protection exception** (#GP), and Linux turns it into **SIGSEGV** for the program. Some system state is readable from user mode on purpose: `cpuid`, `rdtsc` (unless disabled), `rdpid`, the `fs`/`gs` bases (with FSGSBASE).

**Entering the kernel** happens only through controlled doors: system calls, exceptions (faults caused by the instruction stream) and interrupts (from devices or timers). On x86-64, `syscall` loads `rip` from the `IA32_LSTAR` MSR (set by the kernel at boot), saves the return address in `rcx` and `rflags` in `r11`, and switches to ring 0; the kernel's entry code uses `swapgs` to reach per-CPU data, switches to the kernel stack, saves registers, and eventually returns with `sysretq`. That's why `rcx` and `r11` are clobbered by system calls (Module 13).

:::quiz single
A user program executes `cli`. What happens on Linux?
- [ ] interrupts are disabled until the program executes `sti`
- [ ] nothing: the instruction is ignored
- [x] the processor raises a general-protection fault and the kernel sends SIGSEGV
- [ ] the program is switched to ring 0
> `cli` requires CPL ≤ IOPL, which is 0 for user programs on Linux. The fault is reported as SIGSEGV ("general protection").
:::

:::quiz single
Why does the `syscall` instruction clobber `rcx` and `r11`?
- [ ] the kernel uses them for arguments
- [x] the processor saves the user `rip` in `rcx` and `rflags` in `r11` so `sysretq` can restore them
- [ ] they hold the system-call number and result
- [ ] it's a convention of glibc, not the hardware
> `syscall` doesn't use the stack (the user stack can't be trusted); it stashes the return state in two registers. That's why the system-call ABI passes the fourth argument in `r10` instead of `rcx`.
:::

:::exercise Read the CPU vendor with cpuid
`cpuid` is an unprivileged way to ask the processor about itself. With `eax` = 0 it returns the 12-character vendor string in **`ebx`, `edx`, `ecx`** (in that order, 4 characters each, little-endian). Write `void cpu_vendor(char out[13])` in x86-64 storing the string and a terminating zero. `cpuid` overwrites `rbx`, which is callee-saved.
```asm starter
    .intel_syntax noprefix
    .text
    .globl cpu_vendor
cpu_vendor:
    push rbx
    mov r8, rdi
    xor eax, eax
    cpuid
    mov dword ptr [r8], ebx
    mov dword ptr [r8 + 4], ecx
    mov dword ptr [r8 + 8], edx
    mov byte ptr [r8 + 12], 0
    pop rbx
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl cpu_vendor
cpu_vendor:
    push rbx                          # cpuid writes ebx: save the callee-saved rbx
    mov r8, rdi                       # keep the output pointer (cpuid doesn't touch r8)
    xor eax, eax                      # leaf 0: highest leaf and vendor string
    cpuid
    mov dword ptr [r8], ebx           # characters 0-3   ("Genu" / "Auth")
    mov dword ptr [r8 + 4], edx       # characters 4-7   ("ineI" / "enti")
    mov dword ptr [r8 + 8], ecx       # characters 8-11  ("ntel" / "cAMD")
    mov byte ptr [r8 + 12], 0
    pop rbx
    ret
```
```c tests
#include <cpuid.h>
#include <string.h>
void cpu_vendor(char out[13]);
int main(void) {
    unsigned a = 0, b = 0, c = 0, d = 0;
    __get_cpuid(0, &a, &b, &c, &d);
    char expect[13];
    memcpy(expect, &b, 4); memcpy(expect + 4, &d, 4); memcpy(expect + 8, &c, 4); expect[12] = 0;
    char got[13] = "xxxxxxxxxxxx";
    cpu_vendor(got);
    CHECK_STR(got, expect);
    return CM_DONE();
}
```
- **L5** `cpuid` writes `eax`, `ebx`, `ecx` and `edx`; `rbx` must be preserved for the caller.
- **L6** The output pointer arrives in `rdi`, which `cpuid` doesn't modify, but copying it to `r8` keeps it clearly separate from the registers `cpuid` fills.
- **L9–L11** The order is `ebx`, `edx`, `ecx`, a historical quirk. The starter stored `ecx` before `edx`, producing "GenuntelineI" (or "AuthcAMDenti").
- Other leaves report features (leaf 1 and 7, as in Module 16), cache sizes (leaf 4), and the brand string (leaves 0x80000002–4).
:::

## 23.2 Exceptions and interrupts

x86 numbers events with **vectors** 0–255. Vectors 0–31 are exceptions defined by the architecture; the rest are available for devices and inter-processor interrupts.

| Vector | Name | Typical cause |
|---|---|---|
| 0 | #DE divide error | `div` by zero or quotient overflow (SIGFPE) |
| 3 | #BP breakpoint | `int3`, used by debuggers (SIGTRAP) |
| 6 | #UD invalid opcode | unsupported instruction (SIGILL) |
| 13 | #GP general protection | privileged instruction, non-canonical address (SIGSEGV) |
| 14 | #PF page fault | access to an unmapped or protected page (SIGSEGV, or handled silently) |
| 32–255 | external interrupts | timer, keyboard, disk, network, IPIs |

The **Interrupt Descriptor Table** (IDT, loaded with `lidt`) holds one 16-byte **gate descriptor** per vector: the handler's 64-bit address split into three pieces, the code-segment selector, an Interrupt Stack Table index, and a type/attribute byte (present bit, the minimum privilege allowed to raise it with `int n`, and the gate type: interrupt gates clear IF, trap gates don't).

When an event occurs, the processor (switching to the kernel stack if coming from user mode) pushes **`ss`, `rsp`, `rflags`, `cs`, `rip`** and, for some exceptions, an **error code**, then jumps to the handler. The handler saves registers, does its work, restores them and returns with **`iretq`**, which pops the five values back. For a page fault, the error code says whether the access was a write, from user mode, an instruction fetch, or to a present page, and **`cr2`** holds the faulting address.

Device interrupts arrive through the **local APIC** of each core (and the I/O APIC or MSI messages); the APIC timer is what drives scheduling ticks. The kernel acknowledges each interrupt by writing to the APIC's end-of-interrupt register.

:::exercise Encode an IDT gate descriptor
Write `void make_gate(unsigned long handler, unsigned short sel, unsigned char attr, unsigned long out[2])` in x86-64, building the 16-byte gate as two quadwords:

- `out[0]` bits 0–15: handler bits 0–15; bits 16–31: `sel`; bits 32–39: 0 (IST and reserved); bits 40–47: `attr`; bits 48–63: handler bits 16–31;
- `out[1]` bits 0–31: handler bits 32–63; bits 32–63: 0.
```asm starter
    .intel_syntax noprefix
    .text
    .globl make_gate
make_gate:
    mov rax, rdi
    and eax, 0xFFFF
    movzx esi, si
    shl rsi, 16
    or rax, rsi
    movzx edx, dl
    shl rdx, 32
    or rax, rdx
    mov r8, rdi
    shr r8, 16
    and r8d, 0xFFFF
    shl r8, 48
    or rax, r8
    mov qword ptr [rcx], rax
    mov rax, rdi
    shr rax, 32
    mov qword ptr [rcx + 8], rax
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl make_gate
make_gate:
    mov rax, rdi
    and eax, 0xFFFF                   # offset bits 0-15
    movzx esi, si
    shl rsi, 16
    or rax, rsi                       # selector in bits 16-31
    movzx edx, dl
    shl rdx, 40
    or rax, rdx                       # type/attributes in bits 40-47 (bits 32-39 stay 0: IST = 0)
    mov r8, rdi
    shr r8, 16
    and r8d, 0xFFFF
    shl r8, 48
    or rax, r8                        # offset bits 16-31 in bits 48-63
    mov qword ptr [rcx], rax
    mov rax, rdi
    shr rax, 32                       # offset bits 32-63; the upper dword is reserved (0)
    mov qword ptr [rcx + 8], rax
    ret
```
```c tests
void make_gate(unsigned long handler, unsigned short sel, unsigned char attr, unsigned long out[2]);
int main(void) {
    unsigned long g[2];
    make_gate(0xFFFFFFFF81234567UL, 0x10, 0x8E, g);
    CHECK_HEX(g[0], 0x81238E0000104567UL);
    CHECK_HEX(g[1], 0x00000000FFFFFFFFUL);
    make_gate(0x0000000000401000UL, 0x08, 0xEF, g);
    CHECK_HEX(g[0], 0x0040EF0000081000UL);
    CHECK_HEX(g[1], 0);
    return CM_DONE();
}
```
- **L5–L9** The low 16 bits of the address and the selector (0x10 or 0x08: the kernel's code segment).
- **L10–L12** The attribute byte goes to bits 40–47. 0x8E = present, ring 0, 64-bit interrupt gate; 0xEF = present, callable from ring 3 (`int n` in user code), trap gate. The starter shifted by 32 into the IST field, which would select an interrupt stack and leave the gate not present.
- **L13–L17** Bits 16–31 of the address go to the top of the first quadword.
- **L19–L21** The high half of the address in the second quadword.
:::

:::quiz multi
Which values does the processor push on the kernel stack when an interrupt arrives while a user program runs (64-bit mode)?
- [x] `ss` and `rsp` of the user program
- [x] `rflags`
- [x] `cs` and `rip`
- [ ] all general-purpose registers
- [ ] `cr3`
> The hardware saves only what it must change to enter the handler. The handler saves the general-purpose registers it uses; `iretq` restores the five pushed values.
:::

## 23.3 Virtual memory and paging

Every user-space address you've seen is **virtual**. The processor translates it to a physical address through **page tables** set up by the kernel; each process has its own, which is how processes are isolated. x86-64 with 4-level paging uses 48-bit virtual addresses (bits 48–63 must copy bit 47: "canonical" addresses), split as:

| Bits | 47–39 | 38–30 | 29–21 | 20–12 | 11–0 |
|---|---|---|---|---|---|
| Index into | PML4 | PDPT | page directory | page table | offset in the 4 KiB page |

Each table is one 4 KiB page of 512 eight-byte entries. `cr3` holds the physical address of the PML4. An entry's bits:

| Bit | Name | Meaning |
|---|---|---|
| 0 | P | present |
| 1 | R/W | writable |
| 2 | U/S | user-accessible |
| 3, 4 | PWT, PCD | caching control |
| 5 | A | accessed (set by the hardware) |
| 6 | D | dirty (set on write) |
| 7 | PS | in a PDPT or PD entry: a 1 GiB or 2 MiB huge page |
| 12–51 | | physical address of the next table or the page |
| 63 | NX (XD) | no-execute |

The **TLB** caches recent translations; changing a mapping requires `invlpg addr` (one page) or reloading `cr3` (everything, except global pages), and on other cores an inter-processor interrupt ("TLB shootdown"). **PCID** tags TLB entries with an address-space ID so switching `cr3` doesn't flush everything.

A **page fault** (#PF) occurs when a translation is missing or forbids the access. The kernel uses it constantly and legitimately: allocating memory on first touch, copy-on-write after `fork`, loading pages of a mapped file, swapping. Only faults it can't resolve become SIGSEGV.

:::exercise Split a virtual address
Write `void va_split(unsigned long va, unsigned long out[5])` in x86-64 storing the PML4, PDPT, PD and PT indices (9 bits each) and the 12-bit page offset of `va`.
```asm starter
    .intel_syntax noprefix
    .text
    .globl va_split
va_split:
    mov rax, rdi
    shr rax, 39
    and eax, 511
    mov qword ptr [rsi], rax
    mov rax, rdi
    shr rax, 30
    and eax, 511
    mov qword ptr [rsi + 8], rax
    mov rax, rdi
    shr rax, 20
    and eax, 511
    mov qword ptr [rsi + 16], rax
    mov rax, rdi
    shr rax, 12
    and eax, 511
    mov qword ptr [rsi + 24], rax
    mov eax, edi
    and eax, 4095
    mov qword ptr [rsi + 32], rax
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl va_split
va_split:
    mov rax, rdi
    shr rax, 39
    and eax, 511                      # bits 47-39: PML4 index
    mov qword ptr [rsi], rax
    mov rax, rdi
    shr rax, 30
    and eax, 511                      # bits 38-30: PDPT index
    mov qword ptr [rsi + 8], rax
    mov rax, rdi
    shr rax, 21
    and eax, 511                      # bits 29-21: page-directory index
    mov qword ptr [rsi + 16], rax
    mov rax, rdi
    shr rax, 12
    and eax, 511                      # bits 20-12: page-table index
    mov qword ptr [rsi + 24], rax
    mov eax, edi
    and eax, 4095                     # bits 11-0: offset in the page
    mov qword ptr [rsi + 32], rax
    ret
```
```c tests
void va_split(unsigned long va, unsigned long out[5]);
int main(void) {
    unsigned long o[5];
    unsigned long va = 0x00007F1234567ABCUL;
    va_split(va, o);
    CHECK_INT(o[0], (va >> 39) & 511);
    CHECK_INT(o[1], (va >> 30) & 511);
    CHECK_INT(o[2], (va >> 21) & 511);
    CHECK_INT(o[3], (va >> 12) & 511);
    CHECK_INT(o[4], 0xABC);
    va_split((unsigned long)&o, o);
    CHECK_INT(o[4], (unsigned long)&o & 4095);
    return CM_DONE();
}
```
- **L5–L20** Each index is a 9-bit field: shift it down to bit 0, mask with 511. The starter shifted the page-directory index by 20 instead of 21, mixing in one bit of the page-table index.
- **L21–L23** The offset is the low 12 bits.
- With 5-level paging (LA57), a fifth index from bits 56–48 extends virtual addresses to 57 bits.
:::

:::exercise Build a page-table entry
Write `unsigned long make_pte(unsigned long phys, int writable, int user, int nx)` in x86-64: keep bits 12–51 of `phys`, set the present bit, and set R/W (bit 1), U/S (bit 2) and NX (bit 63) from the three flags (each 0 or 1).
```asm starter
    .intel_syntax noprefix
    .text
    .globl make_pte
make_pte:
    movabs rax, 0x000FFFFFFFFFF000
    and rax, rdi
    or rax, 1
    and esi, 1
    shl esi, 1
    or rax, rsi
    and edx, 1
    shl edx, 2
    or rax, rdx
    and ecx, 1
    shl rcx, 62
    or rax, rcx
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl make_pte
make_pte:
    movabs rax, 0x000FFFFFFFFFF000    # bits 12-51: the physical frame
    and rax, rdi
    or rax, 1                         # P: present
    and esi, 1
    shl esi, 1
    or rax, rsi                       # R/W (bit 1)
    and edx, 1
    shl edx, 2
    or rax, rdx                       # U/S (bit 2)
    and ecx, 1
    shl rcx, 63
    or rax, rcx                       # NX (bit 63)
    ret
```
```c tests
unsigned long make_pte(unsigned long phys, int writable, int user, int nx);
int main(void) {
    CHECK_HEX(make_pte(0x12345000, 1, 1, 0), 0x12345007);
    CHECK_HEX(make_pte(0x12345678, 0, 0, 0), 0x12345001);
    CHECK_HEX(make_pte(0xABC000, 1, 0, 1), 0x8000000000ABC003UL);
    CHECK_HEX(make_pte(0xFFF0000000001000UL, 0, 1, 0), 0x0000000000001005UL);
    return CM_DONE();
}
```
- **L5–L6** The mask keeps the frame address and discards the low 12 bits (an offset has no place in a page-table entry) and the bits above 51.
- **L7–L13** Each flag is reduced to 0 or 1, shifted to its bit, and ORed in. The `and esi, 1` writes `esi`, which also zero-extends into `rsi`.
- **L14–L16** NX is bit 63. The starter put it at bit 62 (a bit used for protection keys on some processors), so data pages would remain executable.
:::

:::quiz single
A process reads address `0x00007f0000001000` for the first time after `mmap`ing an anonymous region there. What happens?
- [ ] SIGSEGV, because the page isn't in the page tables yet
- [x] a page fault; the kernel finds the address belongs to a valid mapping, allocates a zeroed physical page, installs the entry and restarts the instruction
- [ ] the TLB returns zero
- [ ] the read returns uninitialised memory
> `mmap` only records the mapping. Physical memory is allocated on first touch, through a page fault the program never notices (except for its cost).
:::

:::quiz single
Why are addresses like `0x0000800000000000` invalid on x86-64 with 4-level paging?
- [ ] they belong to the kernel
- [x] they are non-canonical: bits 63–48 must all equal bit 47; using one raises #GP
- [ ] they are reserved for the GPU
- [ ] they are valid, just unmapped
> Canonical addresses are 0 … 0x00007FFFFFFFFFFF (user half on Linux) and 0xFFFF800000000000 … (kernel half). The gap in between can't be used at all.
:::

:::quiz multi
Which of these page faults does Linux resolve without the program noticing?
- [x] the first write to a page of memory obtained with `mmap` or `malloc`
- [x] a write to a page shared copy-on-write after `fork`
- [x] a read of a page of a memory-mapped file not yet loaded from disk
- [ ] a write to a page of the program's own `.text` section
> The first three are part of normal operation. `.text` is mapped read-only and executable: a write is a protection violation the kernel reports as SIGSEGV.
:::

## 23.4 Segmentation's remains

64-bit mode ignores segment bases and limits for `cs`, `ds`, `es` and `ss`, but segmentation hasn't vanished:

- The **GDT** (global descriptor table, `lgdt`) still holds descriptors for the code and data segments, whose **privilege bits** define ring 0 and ring 3, and for the **task state segment** (TSS), which holds the kernel stack pointer used on entry from user mode and the IST stacks.
- **`fs` and `gs`** keep a base address (set with `wrfsbase`/`wrgsbase` or MSRs): Linux uses `fs` for user thread-local storage (Module 22) and `gs` for per-CPU data in the kernel, swapped with `swapgs` on entry.
- Selectors (like 0x08 and 0x10 in the project) are byte offsets into the GDT plus a requested privilege level in the low 2 bits; user code segments on Linux use selectors ending in 3 (`cs` = 0x33).

:::quiz single
What is in the low two bits of the `cs` selector of a running user program on Linux x86-64 (`cs` = 0x33)?
- [ ] the segment type
- [x] the current privilege level, 3
- [ ] the GDT index
- [ ] nothing: they're always 0
> A selector is index × 8 + table indicator × 4 + privilege level. 0x33 = 6 × 8 + 3: GDT entry 6, ring 3. The kernel's code selector is 0x10 (ring 0).
:::

## 23.5 From power-on to long mode

1. The processor starts in **real mode** (16-bit, segment × 16 + offset addressing, 1 MiB address space) executing firmware at the top of memory.
2. **Legacy BIOS** firmware initialises hardware, then loads the first 512-byte sector of the boot disk at physical address **0x7C00** and jumps to it, if its last two bytes are 0x55 0xAA. **UEFI** firmware instead loads a PE executable from a FAT partition and starts it already in 64-bit mode with paging enabled (identity-mapped), which is how modern systems boot.
3. A BIOS bootloader switches to **protected mode**: load a GDT with 32-bit code and data descriptors, set CR0.PE, and far-jump to reload `cs` (the project does exactly this).
4. To reach **long mode** (64-bit): build page tables, enable PAE (CR4.PAE), load CR3, set EFER.LME (MSR 0xC0000080), enable paging (CR0.PG), and far-jump to a 64-bit code segment.
5. The kernel then sets up its own GDT, IDT, page tables for the kernel half of the address space, the APIC, and the other cores (which start in real mode too, woken by inter-processor interrupts).

:::quiz multi
Which steps are needed to switch from 32-bit protected mode to 64-bit long mode?
- [x] set up page tables and load `cr3`
- [x] enable PAE in `cr4`
- [x] set LME in the EFER MSR, then enable paging in `cr0`
- [x] jump to a code segment whose descriptor has the L (64-bit) bit
- [ ] disable the GDT
> Long mode requires paging, so the page tables come first. The far jump to a 64-bit code segment completes the switch.
:::

## 23.6 ARM64 and RISC-V

**ARM64**: exceptions go to the vector table at `VBAR_EL1` (16 entries: synchronous, IRQ, FIQ, SError × 4 origins); `svc #0` is the system call; `eret` returns. System registers are accessed with `mrs`/`msr` (`TTBR0_EL1` and `TTBR1_EL1` hold the user and kernel page-table bases, `ESR_EL1` the exception syndrome, `FAR_EL1` the faulting address). A few are readable at EL0, such as the generic timer's frequency `CNTFRQ_EL0` and counter `CNTVCT_EL0`.

**RISC-V**: three modes, M (machine: firmware, OpenSBI), S (supervisor: the kernel) and U. Trap handling is configured with CSRs: `stvec` (handler address), `scause` (cause), `stval` (faulting address), `sepc` (return address), `sstatus` (with the previous privilege `SPP` and interrupt-enable bits), and `sret` returns. Paging (Sv39, Sv48, Sv57) is enabled through `satp`. The kernel calls firmware services (timers, IPIs, console) through the **SBI** with `ecall` from S-mode, just as user code calls the kernel with `ecall` from U-mode.

:::exercise ARM64: read the timer frequency
Write `unsigned long timer_freq(void)` in ARM64 returning the generic timer's frequency in Hz from the system register `CNTFRQ_EL0`, which user code (EL0) may read.
```arm64 starter
    .text
    .globl timer_freq
timer_freq:
    mrs x0, cntvct_el0
    ret
```
```arm64 solution
    .text
    .globl timer_freq
timer_freq:
    mrs x0, cntfrq_el0         // counter frequency in Hz (set by firmware, read-only at EL0)
    ret
```
```c tests
unsigned long timer_freq(void);
int main(void) {
    unsigned long f;
    __asm__ volatile("mrs %0, cntfrq_el0" : "=r"(f));
    CHECK_UINT(timer_freq(), f);
    CHECK(timer_freq() > 0);
    return CM_DONE();
}
```
- **L4** `mrs` reads a system register. `CNTFRQ_EL0` is the frequency; the starter read `CNTVCT_EL0`, the counter's current value (a large, ever-changing number). Elapsed time in seconds is a difference of two counter readings divided by the frequency.
- Reading a register that EL0 isn't allowed to access (such as `TTBR0_EL1`) traps to the kernel, which sends SIGILL.
:::

:::exercise RISC-V: decode a status register
In RISC-V's `mstatus` CSR, bits 12–11 (MPP) record the privilege mode a trap came from (0 = U, 1 = S, 3 = M), and bit 7 (MPIE) the previous interrupt-enable state. Write `mpp(x)` returning the MPP field of an `mstatus` value passed in `a0`.
```riscv starter
    .globl mpp
    .text
mpp:
    srli a0, a0, 12
    andi a0, a0, 3
    ret
```
```riscv solution
    .globl mpp
    .text
mpp:
    srli a0, a0, 11            # bring bits 12-11 down to bits 1-0
    andi a0, a0, 3             # keep the 2-bit field
    ret
```
```riscv tests
    .globl tests
    .text
tests:
    addi sp, sp, -16
    sd ra, 8(sp)
    li a0, 0x1880              # MPP = 3 (M), MPIE = 1
    call mpp
    CHECK_EQ a0, 3, "MPP = M-mode"
    li a0, 0x0880              # MPP = 1 (S)
    call mpp
    CHECK_EQ a0, 1, "MPP = S-mode"
    li a0, 0x0080              # MPP = 0 (U)
    call mpp
    CHECK_EQ a0, 0, "MPP = U-mode"
    ld ra, 8(sp)
    addi sp, sp, 16
    ret
```
- **L4** The field starts at bit 11. The starter shifted by 12, keeping bit 12 and bit 13 instead: M-mode (3) came out as 1, S-mode (1) as 0.
- **L5** `andi` with 3 keeps two bits. A trap handler reads `mstatus` with `csrr t0, mstatus` (privileged: only in M-mode); `mret` returns to the mode recorded in MPP.
:::

:::quiz single
On RISC-V, how does the kernel ask the firmware to set the next timer interrupt?
- [ ] by writing directly to `mtimecmp` from S-mode
- [x] with an `ecall` from S-mode into the M-mode SBI firmware (or with the Sstc extension's `stimecmp`)
- [ ] by executing `wfi`
- [ ] through the PLT
> M-mode resources are reached through SBI calls, the same `ecall` mechanism user code uses to reach the kernel, one level down. Newer cores with Sstc let S-mode program its timer directly.
:::

## 23.7 One address, translated by hand

Page tables stop being mysterious once you've done a translation with real numbers. An x86-64 virtual address splits into five pieces: four 9-bit indexes and a 12-bit offset.

Take `0x00007f1234567abc`:

| Piece | Bits | Value |
|---|---|---|
| level 4 index | 47–39 | `0x0fe` = 254 |
| level 3 index | 38–30 | `0x048` = 72 |
| level 2 index | 29–21 | `0x1a2` = 418 |
| level 1 index | 20–12 | `0x167` = 359 |
| offset | 11–0 | `0xabc` |

Now follow the chain. `CR3` holds the physical address of the level-4 table. Read its entry 254: that is the address of a level-3 table. Read *its* entry 72, and so on. The level-1 entry holds the physical address of the page itself. Add the offset, and you're done.

That makes four memory reads just to find out where one byte is! This is why the processor keeps recent results in the **TLB**. It is also why programs that jump around in huge amounts of memory are slow even when the data itself is in the cache.

:::exercise Be the memory management unit
Write `unsigned long translate(const unsigned long *root, unsigned long va)` in x86-64. It walks four levels as described. In every entry, bit 0 means "present", and bits 12–51 hold the address of the next table (or of the page). Return the final address plus the offset, or −1 if an entry isn't present. (In this simulation the tables lie in ordinary memory, so their "physical" addresses are normal pointers.)
:::hint
Shift the address right by 39, 30, 21 and 12, and AND with 511. For the address in an entry, shift left by 12, then right by 24, then left by 12: this clears bits 0–11 and 52–63.
:::
```asm starter
    .intel_syntax noprefix
    .text
    .globl translate
translate:
    mov ecx, 39
1:  mov rax, rsi
    shr rax, cl
    and eax, 511
    mov rdi, qword ptr [rdi + rax*8]
    shl rdi, 12
    shr rdi, 24
    shl rdi, 12
    sub ecx, 9
    cmp ecx, 12
    jge 1b
    lea rax, [rdi]
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl translate
translate:
    mov ecx, 39                           # level 4 uses bits 39 to 47
1:  mov rax, rsi
    shr rax, cl
    and eax, 511                          # the index at this level
    mov rdi, qword ptr [rdi + rax*8]      # the entry
    test dil, 1
    jz 9f                                 # not present: a page fault
    shl rdi, 12                           # keep only bits 12 to 51
    shr rdi, 24
    shl rdi, 12
    sub ecx, 9                            # the next level: 30, 21, 12
    cmp ecx, 12
    jge 1b
    mov eax, esi
    and eax, 4095                         # the offset inside the page
    add rax, rdi
    ret
9:  mov rax, -1
    ret
```
```c tests
unsigned long translate(const unsigned long *root, unsigned long va);
static unsigned long l4[512] __attribute__((aligned(4096))), l3[512] __attribute__((aligned(4096))),
                     l2[512] __attribute__((aligned(4096))), l1[512] __attribute__((aligned(4096)));
static char page[4096] __attribute__((aligned(4096)));
int main(void) {
    unsigned long va = 0x00007f1234567abcUL, nx = 1UL << 63;
    l4[254] = (unsigned long)l3 | 7;
    l3[72] = (unsigned long)l2 | 7;
    l2[418] = (unsigned long)l1 | 7;
    l1[359] = (unsigned long)page | 0x67 | nx;
    CHECK(translate(l4, va) == (unsigned long)page + 0xabc);
    CHECK(translate(l4, va & ~0xfffUL) == (unsigned long)page);
    CHECK(translate(l4, va + 0x1000) == -1UL);
    CHECK(translate(l4, 0) == -1UL);
    l2[418] &= ~1UL;
    CHECK(translate(l4, va) == -1UL);
    return CM_DONE();
}
```
- **L5** `cl` holds the shift count, and it doubles as the loop counter: 39, 30, 21, 12.
- **L10–L11** The present bit has to be tested *before* the address is used. The starter followed empty entries to address 0 and crashed.
- **L12–L14** The low 12 bits are flags, and bit 63 is "no execute". Three shifts remove both groups without a 64-bit constant.
- **L18–L20** The offset is copied unchanged: it is never translated. A 32-bit move is enough for 12 bits.
:::

## 23.8 A page fault is usually good news

Beginners meet page faults as crashes. In a healthy system they are everyday events: thousands happen each second, and your program never notices. The processor reports *where* (in `CR2`) and *why* (in the error code). The kernel then compares this with its own notes about which areas belong to the program:

| Situation | What the kernel does |
|---|---|
| The area is valid, but was never used | find a free page, fill it with zeros, map it (**demand paging**) |
| The page belongs to a file | read it from disk, then map it |
| A write to a shared page after `fork` | copy it, and map the copy as writable (**copy-on-write**) |
| Just below the stack | make the stack larger |
| The page was moved to swap | bring it back |
| None of these | send SIGSEGV: "Segmentation fault" |

In all but the last case the kernel returns to the *same instruction*, which now succeeds. The program sees nothing except a small delay.

This explains several mysteries: why `malloc` of 10 GB returns at once (nothing is mapped yet), why the *first* pass through a new array is slower than the second, and why starting the same program twice needs hardly any extra memory for its code.

:::quiz multi
Which statements about page faults are true?
- [x] After repairing the mapping, the kernel runs the faulting instruction again
- [ ] Every page fault ends the program
- [x] `fork` can be fast because pages are copied only when someone writes to them
- [x] Measuring the first use of a freshly allocated buffer also measures page faults
- [ ] Page faults are caused by devices, like interrupts
> A page fault is an exception, raised by an instruction, and not an interrupt from a device. In benchmarks, touch the memory once before you start the clock.
:::

## This module on one page

- Programs run in user mode (ring 3), the kernel in ring 0. Only fixed doors lead in: system calls, exceptions, interrupts.
- An **exception** comes from the current instruction. An **interrupt** comes from outside.
- The processor saves `rip`, `cs`, `rflags`, `rsp` and `ss`, then jumps through the IDT. `iretq` goes back.
- Virtual address = four 9-bit indexes and a 12-bit offset.
- Page-table entry: the address plus flags (present, writable, user, no-execute).
- The TLB remembers translations. Changing `CR3` flushes most of it.

**The same ideas, three names**

| | x86-64 | ARM64 | RISC-V |
|---|---|---|---|
| user / kernel | ring 3 / ring 0 | EL0 / EL1 | U / S |
| enter the kernel | `syscall` | `svc` | `ecall` |
| return | `sysretq`, `iretq` | `eret` | `sret` |
| page-table base | `CR3` | `TTBR0/1_EL1` | `satp` |

## Challenge questions

1. **How expensive is a system call?** A `getpid` system call in a loop costs about 100 ns on a modern Linux machine, although the kernel function does almost nothing. Where does the time go?

:::answer Answer
`syscall` itself and `sysretq` are serialising-ish transitions that take dozens of cycles each. On entry the kernel executes `swapgs`, switches stacks, saves the user registers, and (on processors affected by Meltdown, with page-table isolation) switches `cr3` to the kernel page tables and back on exit; mitigations for speculative-execution attacks add more work (return-stack and branch-predictor flushes, `verw` for MDS). Then come the system-call dispatch, tracing and accounting hooks, and the return path's checks for pending signals and rescheduling. The useful work is a few instructions; the rest is the cost of crossing the privilege boundary safely. That's why `vDSO` functions (`clock_gettime`, `gettimeofday`) run in user mode without a system call, and why I/O APIs such as `io_uring` batch many operations per crossing.
:::

2. **Huge pages.** A program randomly accesses a 16 GiB array. Why can 2 MiB pages make it much faster than 4 KiB pages?

:::answer Answer
With 4 KiB pages the array spans 4 million pages; the TLB holds a few thousand translations at most, so almost every random access misses the TLB and needs a page walk (up to 4 dependent memory accesses, though the upper levels are usually cached). With 2 MiB pages the array needs 8 192 translations, close to the second-level TLB's capacity, and each walk is one level shorter. Fewer TLB misses and shorter walks can save tens of percent of the run time for random-access workloads (databases, graph analytics, large hash tables). On Linux: transparent huge pages (`madvise(MADV_HUGEPAGE)`) or `hugetlbfs`.
:::

3. **Why 0x7C00?** The BIOS loads the boot sector at 0x7C00 and the project sets `sp` to 0x7C00. Why does the stack not overwrite the boot sector?

:::answer Answer
The stack grows **down**: `push` decrements `sp` first, then writes at the new address, so the first pushed word lands at 0x7BFE–0x7BFF, just below the boot sector (0x7C00–0x7DFF). Memory from 0x500 to 0x7BFF is free conventional memory in the classic PC layout (below it are the interrupt vector table and BIOS data area), so the stack has about 30 KiB before it reaches anything important. The address 0x7C00 itself comes from the IBM PC 5150's BIOS, which placed the boot sector 1 KiB below the end of the 32 KiB minimum memory configuration, leaving room for the stack and data.
:::

## Plan your project: a boot sector that enters protected mode

Write a 512-byte boot sector that a PC (here QEMU) loads at 0x7C00 and that:

1. prints a message from 16-bit real mode;
2. enables the A20 address line (the "fast A20" port 0x92);
3. loads a GDT with a null descriptor, a 32-bit ring-0 code segment and a data segment (base 0, limit 4 GiB);
4. sets CR0.PE and far-jumps to 32-bit code;
5. prints a second message from protected mode, including the value of the PE bit read from CR0, a privileged register;
6. exits QEMU.

**Design decisions**

- *Output*: write bytes to the first serial port (I/O port 0x3F8) with `out`. QEMU's `-nographic` connects it to the terminal, and port I/O works the same in real and protected mode (both run at ring 0).
- *Exiting*: QEMU's `isa-debug-exit` device makes `out 0xF4, al` terminate the emulator with exit status `(al << 1) | 1`.
- *Building a flat binary*: assemble with `as --32`, link with `ld -m elf_i386 -Ttext 0x7C00 --oformat binary` so that addresses are computed for the load address 0x7C00 and the output has no ELF headers.
- *The boot signature*: pad to byte 510 with `.org 510` and end with `.word 0xAA55`.

**Run**: `qemu-system-x86_64 -drive format=raw,file=boot.bin -nographic -no-reboot -device isa-debug-exit,iobase=0xf4,iosize=0x04`.

**Extensions**: switch on to 64-bit long mode (identity-map the first 2 MiB with one huge page, PAE, EFER.LME, a 64-bit code descriptor); install an IDT with a handler for #DE and trigger it with a division by zero; read a second sector from disk with BIOS `int 0x13` to escape the 512-byte limit.

:::answer Full solution with line-by-line explanation
```asm norun
# boot.s: a 512-byte boot sector. Real mode -> 32-bit protected mode,
# output on the serial port COM1, exit QEMU through its debug-exit port.
    .code16
    .intel_syntax noprefix
    .text
    .globl _start
_start:
    cli                                  # no interrupts while we set up
    xor ax, ax
    mov ds, ax                           # data segment base 0
    mov ss, ax
    mov sp, 0x7C00                       # stack grows down below the boot sector
    lea si, [msg16]
    call puts16                          # print from 16-bit real mode

    in al, 0x92                          # enable the A20 line ("fast A20")
    or al, 2
    out 0x92, al

    lgdt [gdt_desc]                      # load the global descriptor table
    mov eax, cr0
    or eax, 1                            # CR0.PE = 1: protected mode
    mov cr0, eax
    ljmp 0x08, offset pm32               # far jump: load CS with the 32-bit code selector

# puts16: print the zero-terminated string at ds:si on COM1
puts16:
    mov dx, 0x3F8
1:  lodsb                                # al = [si], si += 1
    test al, al
    jz 2f
    out dx, al                           # write the byte to the serial port
    jmp 1b
2:  ret

    .code32
pm32:
    mov ax, 0x10                         # data selector
    mov ds, ax
    mov es, ax
    mov ss, ax
    mov esp, 0x7C00
    mov esi, offset msg32
    mov dx, 0x3F8
3:  lodsb
    test al, al
    jz 4f
    out dx, al
    jmp 3b
4:  mov eax, cr0                         # show we're privileged: read CR0 ...
    and eax, 1                           # ... and print its PE bit as a digit
    add al, '0'
    out dx, al
    mov al, '\n'
    out dx, al
    mov al, 0x10                         # QEMU isa-debug-exit: exit status (0x10 << 1) | 1 = 33
    out 0xF4, al
5:  hlt
    jmp 5b

    .p2align 3
gdt:
    .quad 0                              # entry 0: the null descriptor
    .quad 0x00CF9A000000FFFF             # 0x08: code, base 0, limit 4 GiB, ring 0, 32-bit
    .quad 0x00CF92000000FFFF             # 0x10: data, base 0, limit 4 GiB, ring 0, writable
gdt_desc:
    .word gdt_desc - gdt - 1             # limit (size - 1)
    .long gdt                            # linear address of the table

msg16: .asciz "16-bit real mode: hello from the boot sector\r\n"
msg32: .asciz "32-bit protected mode: CR0.PE = "

    .org 510                             # pad to byte 510
    .word 0xAA55                         # boot signature: bytes 55 AA
```

- **L3** `.code16`: the BIOS jumps here in real mode, so instructions are encoded for 16-bit operand and address size.
- **L8–L12** Disable interrupts, set `ds` and `ss` to segment 0 (so offsets are linear addresses) and put the stack just below the boot sector.
- **L13–L14** Print the first message with the helper below. `[msg16]` is a 16-bit absolute address; the link address 0x7C00 makes it correct.
- **L16–L18** Fast A20: setting bit 1 of port 0x92 enables address line 20, so addresses above 1 MiB don't wrap around (a compatibility feature of the original PC).
- **L20** `lgdt` loads the GDT register from the 6-byte descriptor at `gdt_desc` (limit and base). Privileged: allowed here because we run at ring 0.
- **L21–L23** Set the PE bit of CR0: the processor is now in protected mode, but `cs` still holds a real-mode value.
- **L24** The far jump loads `cs` with selector 0x08 (the second GDT entry, 32-bit code) and continues at `pm32`, decoding 32-bit instructions from there on.
- **L26–L34** `puts16`: `lodsb` loads the byte at `ds:si` and increments `si`; each byte goes to the serial port with `out dx, al`.
- **L36** `.code32`: the following instructions are encoded for 32-bit mode.
- **L38–L42** Load the data segments with selector 0x10 (the data descriptor) and set a 32-bit stack pointer.
- **L43–L49** Print the second message the same way, with 32-bit registers.
- **L50–L55** Read CR0 (privileged) and print its PE bit as the character '0' or '1', then a newline.
- **L56–L57** Write to QEMU's debug-exit port: the emulator stops with status (0x10 << 1) | 1 = 33.
- **L58–L59** On real hardware there's no such port: halt forever (an interrupt would resume `hlt`, hence the loop).
- **L61–L65** The GDT: entry 0 must be null; 0x00CF9A000000FFFF describes a code segment with base 0, limit 0xFFFFF in 4 KiB units (4 GiB), present, ring 0, executable and readable, 32-bit; 0x00CF92000000FFFF the matching writable data segment.
- **L66–L68** The GDT descriptor: the table's size minus 1 and its linear address.
- **L70–L71** The two messages (`\r\n` for terminals expecting both).
- **L73–L74** Pad to byte 510 and append the boot signature 0x55 0xAA (`.word` is little-endian).

Build and run:

```text
$ as --32 -o boot.o boot.s
$ ld -m elf_i386 -Ttext 0x7C00 --oformat binary -o boot.bin boot.o
$ ls -l boot.bin
-rwxr-xr-x 1 root root 512 ... boot.bin
$ od -A x -t x1 boot.bin | tail -2
0001f0 00 00 00 00 00 00 00 00 00 00 00 00 00 00 55 aa
000200
$ qemu-system-x86_64 -drive format=raw,file=boot.bin -nographic -no-reboot \
      -device isa-debug-exit,iobase=0xf4,iosize=0x04; echo "exit=$?"
SeaBIOS (version 1.16.3-debian-1.16.3-2)

iPXE (https://ipxe.org) 00:03.0 CA00 PCI2.10 PnP PMM+06FCAF60+06F0AF60 CA00
Press Ctrl-B to configure iPXE (PCI 00:03.0)...

Booting from Hard Disk..16-bit real mode: hello from the boot sector
32-bit protected mode: CR0.PE = 1
exit=33
```

The first lines come from QEMU's firmware (SeaBIOS) and its network boot ROM; "Booting from Hard Disk.." is the BIOS loading our sector, and the last two lines are our code in real and protected mode. The program reads CR0 directly, something no user-mode program can do.
:::

## Five books, one chapter

:::merge
all: The hardware offers a few guarded entrances to the kernel, and a map for each process. The operating system is built on these two mechanisms.
csapp | explains exceptions and address translation as the programmer sees them, with worked numbers (section 23.7 here).
cod | explains them from the side of the processor: what happens in the pipeline and in the TLB when something goes wrong.
differ: The number of levels differs (3 or 4 in the examples, 5 on the newest servers), and so do the names of the bits. The walk is always the same.
:::

**Further reading on this topic**

:::books
ostep | Chapters 13 to 23 | Virtual memory from the idea to a complete system
rvreader | Chapter 10 | RISC-V's privileged architecture: the clearest one to learn from
:::
