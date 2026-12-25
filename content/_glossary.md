# Glossary: one entry per line, "term, alias :: definition". The first use of each term in a module becomes tappable.
ABI, application binary interface :: The rules that let separately compiled code work together: which registers carry arguments, who saves what, how structures are laid out.
addressing mode, addressing modes :: A way for an instruction to describe a memory address, such as `[rdi + rcx*8 + 16]`.
alignment :: An address is aligned to N when it is a multiple of N. Some instructions demand it, and others are faster with it.
aliasing :: Two pointers that refer to the same memory. The compiler must assume it can happen unless you say otherwise.
arena :: A block of memory that you hand out in pieces and free all at once.
ASLR, address space layout randomisation :: The kernel loads code, stack and heap at random addresses on each run, so that an attacker can't predict them.
assembler :: The program that translates assembly text into machine code.
atomic, atomically :: Happening as one indivisible step, so that no other core can see it half done.
base register :: The register that holds the starting address in an addressing mode.
basic block, basic blocks :: A run of instructions with one way in (the top) and one way out (the bottom).
big-endian :: Stores the most significant byte first. Network protocols use it.
branch prediction, branch predictor :: The processor guesses which way a jump will go and starts working on that path before it knows.
branch-free, branchless :: Code that picks between results without a jump, for example with `cmov`.
bytecode :: Instructions for a virtual machine, executed by a program instead of by the processor.
cache :: Small, fast memory that keeps recently used data close to the core.
cache line, cache lines :: The block, usually 64 bytes, in which data moves between memory and the caches.
callee :: The function that is being called.
callee-saved :: Registers a function must give back unchanged. If you use one, save it first and restore it before returning.
caller :: The function that makes the call.
caller-saved :: Registers a call may overwrite. If you still need the value afterwards, keep a copy.
calling convention, calling conventions :: The agreement about where arguments and results go and which registers survive a call.
canary, stack canary, stack canaries :: A secret value placed before the return address. If it has changed when the function returns, something overran a buffer.
carry flag, CF :: The flag that records a carry or borrow out of the top bit. It means "unsigned overflow".
compare-and-swap, CAS :: An atomic instruction that writes a new value only if memory still holds the value you expected.
condition code, condition codes :: The suffix that names a test of the flags: `e`, `ne`, `l`, `b` and so on.
context switch :: The kernel stores one thread's registers and loads another's, so that several can share a core.
cycle, cycles :: One tick of the processor's clock. At 3 GHz there are three billion a second.
data race, data races :: Two threads use the same memory at once, at least one writes, and nothing orders them.
dependency chain, dependency chains :: Instructions that each need the previous result, so they can't overlap.
directive, directives :: A line that instructs the assembler rather than the processor, such as `.globl` or `.quad`.
displacement :: The constant added in an address, like the 16 in `[rdi + 16]`.
dynamic linker :: The program that loads shared libraries and connects their functions when your program starts.
effective address :: The final address, after base, index, scale and displacement have been added.
ELF :: The file format of object files, executables and shared libraries on Linux.
endianness, byte order :: The order in which the bytes of a multi-byte value sit in memory.
entry point :: The address where execution starts, normally the label `_start`.
epilogue :: The instructions at the end of a function that restore registers and return.
errno :: The number that says why a system call or library call failed.
exception, exceptions :: An event raised by the instruction being executed, such as a division by zero or a page fault.
false sharing :: Two threads use different variables that share a cache line, and slow each other down for no logical reason.
fixed-point :: Storing fractions as integers with an agreed scale, for example in units of 1/65536.
flag, flags :: Single bits that record facts about the last result: was it zero, negative, did it carry?
FMA, fused multiply-add :: Computes a×b + c with one rounding instead of two.
frame pointer :: A register (`rbp`, `x29`, `s0`) that stays fixed during a function and marks its stack frame.
gather :: A SIMD load that collects elements from several different addresses.
gdb :: The GNU debugger: stops a program and lets you inspect registers and memory.
GOT, global offset table :: A table of addresses that the dynamic linker fills in, so that code can reach symbols whose location isn't known in advance.
heap :: The memory area that `malloc` manages.
hexadecimal, hex :: Base 16. Each digit stands for exactly four bits, which makes it the natural shorthand for binary.
idiom, idioms :: A short instruction sequence that experienced readers recognise at a glance, like `xor eax, eax` for zero.
immediate, immediates :: A constant written inside the instruction itself, like the 5 in `add rax, 5`.
index register :: The register that is scaled and added to the base in an address.
inline assembly :: Assembly written inside a C function.
instruction set, instruction set architecture, ISA :: The complete list of instructions and registers a processor offers to programs.
interrupt, interrupts :: A signal from a device or timer that makes the processor pause and run a kernel routine.
intrinsic, intrinsics :: A C function that the compiler turns into one particular instruction.
IPC :: Instructions per cycle: how much work the core completes on each tick.
JIT, just-in-time compiler :: A program that writes machine code into memory while running, then executes it.
jump table, jump tables :: An array of code addresses, used to go straight to the right case of a `switch`.
kernel :: The core of the operating system. It runs with full privilege and controls the hardware.
label, labels :: A name for an address in your program.
lane, lanes :: One element's slot inside a vector register.
latency :: How many cycles pass before the result of an instruction can be used.
leaf function, leaf functions :: A function that calls no other function.
linker :: The program that joins object files into an executable and fills in the addresses.
link register :: The register that receives the return address on ARM64 (`x30`) and RISC-V (`ra`).
little-endian :: Stores the least significant byte first. All three processors in this course work this way.
load/store architecture :: A design in which only loads and stores touch memory. Arithmetic works on registers only.
loop invariant, loop invariants :: A statement that is true every time the loop reaches the same point. It is how you prove that a loop is right.
loader :: The part of the system that places a program in memory and starts it.
machine code :: The bytes that the processor executes.
macro, macros :: A named piece of text that the assembler expands wherever you use it.
mask, masks :: A pattern of bits used to select some bits, or some lanes, and ignore the rest.
memory barrier, fence :: An instruction that stops loads and stores from being reordered across it.
memory model :: The rules about the order in which one core sees another core's loads and stores.
misprediction, mispredictions :: The processor guessed a jump wrongly and must throw work away, which costs about 15 to 20 cycles.
mnemonic, mnemonics :: The readable name of an instruction, such as `mov`.
NaN :: "Not a number": the floating-point result of something like 0/0. It is not equal to anything, not even itself.
object file, object files :: The assembler's output: machine code with gaps where the linker must fill in addresses.
opcode, opcodes :: The part of an instruction's bytes that says which operation to do.
operand, operands :: What an instruction works on: a register, a constant or a memory location.
out-of-order :: The processor starts instructions as soon as their inputs are ready, and still makes the results appear in program order.
overflow flag, OF :: The flag that says a signed result did not fit.
page fault, page faults :: The exception raised when an address has no valid page behind it. The kernel either repairs the mapping or stops the program.
page table, page tables :: The tree of tables that translates virtual addresses to physical ones.
physical address :: The address of a byte in the real memory chips.
pipeline :: The processor's assembly line: while one instruction executes, the next is being decoded.
PLT, procedure linkage table :: Small pieces of code through which a program calls functions in shared libraries.
position-independent code :: Code that works at whatever address it is loaded.
prologue :: The instructions at the start of a function that save registers and reserve stack space.
pseudo-instruction, pseudo-instructions :: A convenience the assembler translates into one or more real instructions, like RISC-V's `li`.
red zone :: The 128 bytes below `rsp` that an x86-64 Linux leaf function may use without moving `rsp`.
reduction, reductions :: Combining many values into one, such as a sum or a maximum.
register, registers :: A named slot inside the processor that holds one value. It is the fastest storage there is.
relocation, relocations :: A note in an object file that says "put the address of this symbol here".
return address :: Where execution continues when a function returns.
saturating :: Arithmetic that stops at the largest or smallest value instead of wrapping around.
segmentation fault :: The error you get when a program touches memory that it has no right to.
sign extension, sign-extended, sign-extends :: Widening a signed value by copying its top bit, so that its value stays the same.
SIMD :: "Single instruction, multiple data": one instruction works on several values at once.
SoA, structure of arrays :: One array per field instead of an array of structures. SIMD code usually prefers it.
speculative execution :: Running instructions ahead of a decision that is not known yet, then keeping or discarding the results.
stack :: The memory that holds return addresses, saved registers and local variables. It grows towards lower addresses.
stack frame, stack frames :: The part of the stack that belongs to one function call.
stack pointer :: The register that holds the address of the top of the stack (`rsp` or `sp`).
store buffer :: A queue where a core keeps its stores until the cache accepts them.
SWAR :: "SIMD within a register": treating an ordinary 64-bit register as eight small lanes.
symbol, symbols :: A name in an object file that stands for an address.
system call, system calls :: A request from a program to the kernel, made with a special instruction.
tail call, tail calls :: A call in the last position of a function. It can be a plain jump, so it uses no extra stack.
throughput :: How many instructions of a kind can start each cycle. Not the same as latency.
TLB, translation lookaside buffer :: A small cache of recent virtual-to-physical address translations.
two's complement :: The way integers store negative numbers: flip every bit, then add one.
ulp :: "Unit in the last place": the gap between a floating-point number and the next one.
undefined behaviour, UB :: Something the C language gives no meaning to. The compiler may assume that it never happens.
unrolling :: Repeating a loop's body several times per iteration, so that there are fewer jumps and more work can overlap.
variadic :: A function that accepts a varying number of arguments, like `printf`.
vector register, vector registers :: A wide register that holds several values for SIMD instructions.
vectorisation, vectorised :: Rewriting a loop so that it uses SIMD instructions.
virtual address, virtual addresses :: The address your program uses. The hardware translates it to a physical one.
virtual memory :: The system that gives every program its own private range of addresses.
zero extension, zero-extends, zero-extended :: Widening an unsigned value by filling the new upper bits with zeros.
µop, µops :: A micro-operation: the small internal step into which the processor splits an instruction.
combinational logic :: Gates whose output depends only on the present inputs. They compute, but they don't remember.
flip-flop, flip-flops :: A circuit that remembers one bit and takes a new value only on the beat of the clock.
critical path :: The slowest route through the gates between two registers. It sets the highest possible clock rate.
direct-mapped :: A cache in which each memory line has only one possible place.
set-associative :: A cache in which each memory line can go to a few places, called ways.
write-back :: Changed cache lines are written to memory only when they are thrown out.
fragmentation :: Memory that is free, but useless, because it lies in pieces that are too small.
garbage collection, garbage collector :: Freeing memory automatically, once no pointer leads to it any more.
file descriptor, file descriptors :: A small number by which a process refers to an open file, a pipe or a network connection.
signal handler :: A function that the kernel makes your program run when a signal arrives.
network byte order :: Big-endian. Ports and addresses are sent in this order.
convolution :: Replacing each value by a weighted sum of itself and its neighbours.
histogram :: A count of how often each value occurs.
memory-mapped I/O :: Controlling devices by loads and stores to special addresses.
GPIO :: "General-purpose input/output": pins of a chip that a program can switch or read.
DMA, direct memory access :: A device moves data to or from memory by itself, without the processor.
debouncing :: Ignoring the rapid flicker of a mechanical switch when it is pressed.
name mangling :: C++ puts the parameter types into the symbol name, so that overloaded functions differ.
shadow space :: 32 bytes that a Windows x64 caller reserves on the stack for the function it calls.
trampoline, trampolines :: A tiny piece of code that jumps on to a target that is too far away, or adapts the call.
hypervisor :: The program that runs virtual machines and keeps control of the real hardware.
NUMA :: A computer with several processors, in which each reaches its own memory faster than the others'.
Amdahl's law :: The part of a program that can't be sped up limits the speed-up of the whole.
roofline model :: A picture that shows whether arithmetic or memory bandwidth limits a loop.
