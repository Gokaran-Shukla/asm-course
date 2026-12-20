# Cheat sheet

The essentials of the whole course on one page. Each section links back to its module.

## Toolchain ([Module 4](modules/04-toolchain.html), [Module 22](modules/22-linkers-loaders-elf.html))

| Purpose | Command |
|---|---|
| assemble and link with C | `gcc -g prog.s -o prog` (`.S` files go through the C preprocessor) |
| libc-free program | `as prog.s -o prog.o && ld prog.o -o prog` |
| compiler output | `gcc -O2 -S -masm=intel f.c -o -` (add `-fno-asynchronous-unwind-tables -fcf-protection=none` to declutter) |
| disassemble | `objdump -d -M intel prog` (`-S` with `-g` interleaves source; `-dr` shows relocations) |
| inspect | `readelf -h/-S/-l/-s/-r/-d prog`, `nm prog`, `file prog`, `strings prog` |
| trace | `strace ./prog`, `ltrace ./prog`, `perf stat ./prog` |
| ARM64 / RISC-V on x86 | `aarch64-linux-gnu-gcc -static …` + `qemu-aarch64 ./prog`; `riscv64-linux-gnu-gcc -static …` + `qemu-riscv64 ./prog` |

## x86-64 registers and the System V ABI ([Module 5](modules/05-registers-data-movement.html), [Module 10](modules/10-stack-functions.html))

| | |
|---|---|
| 64/32/16/8-bit | `rax eax ax al` · `rbx` · `rcx` · `rdx` · `rsi esi si sil` · `rdi` · `rbp` · `rsp` · `r8 r8d r8w r8b` … `r15` |
| arguments | `rdi rsi rdx rcx r8 r9`, then the stack; floating point `xmm0`–`xmm7` |
| results | `rax` (`rdx:rax` for 128 bits), `xmm0` |
| callee-saved | `rbx rbp r12 r13 r14 r15` (and `rsp`) |
| caller-saved | `rax rcx rdx rsi rdi r8–r11`, all `xmm` |
| stack | 16-byte aligned at every `call`; 128-byte red zone below `rsp` in leaf code |
| variadic calls | `al` = number of vector registers used |
| writes to 32-bit registers | zero the upper 32 bits; 8/16-bit writes don't |

## Addressing and data movement ([Module 6](modules/06-addressing-modes.html))

`[base + index*scale + disp]`, scale 1/2/4/8 · `[rip + label]` for globals · `lea` computes addresses (and arithmetic) · `movzx`/`movsx`/`movsxd` extend · `qword/dword/word/byte ptr` sizes · `xchg` · `cmovcc`.

## Flags and conditions ([Module 7](modules/07-arithmetic-flags.html), [Module 9](modules/09-control-flow.html))

| After `cmp a, b` | signed | unsigned |
|---|---|---|
| a < b | `jl` / `setl` / `cmovl` | `jb` (`jc`) |
| a ≤ b | `jle` | `jbe` |
| a > b | `jg` | `ja` |
| a ≥ b | `jge` | `jae` (`jnc`) |
| a = b / ≠ | `je` (`jz`) / `jne` | same |

Flags: CF carry/borrow (unsigned overflow), OF signed overflow, ZF zero, SF sign. `test a, a` checks zero/sign. `inc`/`dec` don't change CF. `adc`/`sbb` chain carries. Division: `cqo` + `idiv` (signed), `xor edx, edx` + `div` (unsigned).

## Instruction groups ([Modules 7](modules/07-arithmetic-flags.html), [8](modules/08-bitwise.html), [12](modules/12-strings.html))

| Group | Instructions |
|---|---|
| arithmetic | `add sub adc sbb inc dec neg imul mul idiv div` |
| bits | `and or xor not shl shr sar rol ror bt bts btr btc popcnt lzcnt tzcnt bsr bsf andn bzhi pdep pext` |
| strings | `rep movsb/stosb`, `repne scasb`, `cmpsb` (DF = 0 by the ABI) |
| atomics | `lock add/xadd/cmpxchg/inc`, `xchg` (implicitly locked), `mfence`, `pause` |
| special | `cpuid rdtsc rdtscp crc32 endbr64 vzeroupper` |

## Floating point and SIMD ([Modules 14](modules/14-floating-point.html)–[16](modules/16-simd-avx2-avx512.html), [30](modules/30-numerical-kernels.html))

| | |
|---|---|
| scalar | `movsd/movss addsd mulsd divsd sqrtsd minsd ucomisd cvtsi2sd cvttsd2si roundsd` |
| packed | `movups/movaps addps/pd mulps/pd`, `paddd pcmpeqb pmovmskb pshufb pshufd pmaxsd` |
| AVX | 3 operands, `ymm`: `vaddpd vfmadd231pd vbroadcastsd vpermd vextracti128 vpgatherdd vmaskmovps`; `vzeroupper` before returning |
| AVX-512 | `zmm0–31`, masks `k1–k7`, `{k1}{z}`, `vpcompressd`, `vpternlogd` (check support first) |
| reductions | fold halves: `vextractf128` → `pshufd`/`unpckhpd` → add |

## System calls on Linux ([Module 13](modules/13-system-calls.html), [25](modules/25-arm64-fundamentals.html), [27](modules/27-riscv-fundamentals.html))

| | x86-64 | ARM64 | RISC-V |
|---|---|---|---|
| instruction | `syscall` | `svc #0` | `ecall` |
| number in | `rax` | `x8` | `a7` |
| arguments | `rdi rsi rdx r10 r8 r9` | `x0`–`x5` | `a0`–`a5` |
| result | `rax` | `x0` | `a0` |
| read / write / exit | 0 / 1 / 60 | 63 / 64 / 93 | 63 / 64 / 93 |
| clobbered | `rcx r11` | — | — |

## ARM64 (AAPCS64) ([Module 25](modules/25-arm64-fundamentals.html), [26](modules/26-arm64-advanced.html))

| | |
|---|---|
| registers | `x0–x30` (`w` = 32-bit), `sp`, `xzr`, `lr = x30`, `fp = x29`; `v0–v31` (`d s h q b`) |
| arguments / result | `x0–x7` / `x0`; floats `d0–d7` |
| callee-saved | `x19–x28`, `x29`, `x30` (if calling), low halves of `v8–v15` |
| constants | `movz` + `movk …, lsl #16/32/48`; 12-bit arithmetic immediates; bitmask logical immediates |
| addressing | `[x1, #8]`, `[x1, #8]!` (pre), `[x1], #8` (post), `[x1, x2, lsl #3]`, `[x1, w2, sxtw #2]`; `adrp` + `:lo12:` |
| flags | only `adds subs cmp cmn tst ccmp`; carry after subtraction = no borrow (`hs`/`lo`) |
| select | `csel csinc csinv csneg cset csetm cinc cneg` |
| frame | `stp x29, x30, [sp, #-16]!` … `ldp x29, x30, [sp], #16`; `bl` / `blr` / `ret` |
| NEON | `ld1/ld2/ld3/ld4`, `fmla`, `uqadd`, `uaddl/uaddw`, `addv/umaxv/faddp`, `tbl`, `zip1/zip2`, `cnt` |
| atomics | `ldaxr`/`stlxr`, LSE `ldaddal casal swpal`, `ldar`/`stlr`, `dmb ish` |

## RISC-V (RV64GC) ([Module 27](modules/27-riscv-fundamentals.html), [28](modules/28-riscv-advanced.html))

| | |
|---|---|
| registers | `zero ra sp gp tp t0–t6 s0–s11 a0–a7`; `ft* fs* fa*` |
| arguments / result | `a0–a7` / `a0`, `a1`; floats `fa0–fa7`; extra arguments at `0(sp)`, `8(sp)` … |
| callee-saved | `s0–s11`, `sp`, `fs0–fs11` |
| constants | `lui` + `addi` (add 1 to the upper part when bit 11 is set); `li`, `la`, `call` expand |
| loads | `ld lw lwu lh lhu lb lbu`, `offset(base)` only |
| compare | branches `beq bne blt bge bltu bgeu`; values `slt sltu seqz snez`; carry = `sltu sum, a` |
| 32-bit | `addw subw addiw sllw …` sign-extend their results |
| extensions | M `mul mulhu div rem`, A `lr/sc amo*`, F/D, C, Zba `sh1add–sh3add`, Zbb `clz ctz cpop rev8 min max`, V |

## gdb ([Module 19](modules/19-debugging-reverse-engineering.html))

`starti` · `break *addr` · `si` / `ni` · `finish` · `info registers` · `p/x $rax` · `x/8gx $rsp` · `x/s $rdi` · `x/10i $pc` · `display/i $pc` · `watch *(long*)addr` · `bt` · `layout asm` · `set disassembly-flavor intel` · PIE base under gdb: `0x555555554000`.

## Performance rules of thumb ([Module 20](modules/20-performance.html))

Latency: `add` 1, `imul` 3, L1 load 4–5, `addsd`/FMA 4, `divsd` 13–15, `div r64` 15–40 cycles; L2 ~14, L3 ~40–70, DRAM ~250+ cycles. Accumulators needed = latency × throughput. Mispredicted branch ≈ 15–20 cycles. Measure with `rdtsc`/`perf`, best of many runs, results consumed.
