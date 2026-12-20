# ---------------- Assembly Mastery RISC-V test harness ----------------
# The tests define a global function `tests` that calls your code and then uses
#     CHECK_EQ  reg, expected, "description"     (64-bit integer equality; expected is a constant)
#     CHECK_REG reg1, reg2, "description"        (two registers must be equal)
# The harness supplies _start, which calls tests, prints a summary and exits.
.macro CHECK_EQ got, exp, name
    mv a0, \got
    li a1, \exp
    la a2, .Lcm_name\@
    call cm_check
    .pushsection .rodata
.Lcm_name\@: .asciz "\name"
    .popsection
.endm
.macro CHECK_REG got, exp, name
    mv a0, \got
    mv a1, \exp
    la a2, .Lcm_name\@
    call cm_check
    .pushsection .rodata
.Lcm_name\@: .asciz "\name"
    .popsection
.endm
    .text
    .globl _start
_start:
    call tests
    la a0, cm_s_end
    call cm_puts
    la t0, cm_pass
    ld a0, 0(t0)
    call cm_putd
    la a0, cm_s_slash
    call cm_puts
    la t0, cm_pass
    ld a0, 0(t0)
    la t0, cm_fail
    ld t1, 0(t0)
    add a0, a0, t1
    call cm_putd
    la a0, cm_s_nl
    call cm_puts
    li a0, 0
    li a7, 93
    ecall
# cm_check(a0 = got, a1 = expected, a2 = description)
    .globl cm_check
cm_check:
    addi sp, sp, -32
    sd ra, 24(sp)
    sd s0, 16(sp)
    sd s1, 8(sp)
    sd s2, 0(sp)
    mv s0, a0
    mv s1, a1
    mv s2, a2
    bne s0, s1, 1f
    la t0, cm_pass
    ld t1, 0(t0)
    addi t1, t1, 1
    sd t1, 0(t0)
    la a0, cm_s_pass
    call cm_puts
    mv a0, s2
    call cm_puts
    la a0, cm_s_nl
    call cm_puts
    j 2f
1:  la t0, cm_fail
    ld t1, 0(t0)
    addi t1, t1, 1
    sd t1, 0(t0)
    la a0, cm_s_fail
    call cm_puts
    mv a0, s2
    call cm_puts
    la a0, cm_s_got
    call cm_puts
    mv a0, s0
    call cm_putd
    la a0, cm_s_exp
    call cm_puts
    mv a0, s1
    call cm_putd
    la a0, cm_s_nl
    call cm_puts
2:  ld ra, 24(sp)
    ld s0, 16(sp)
    ld s1, 8(sp)
    ld s2, 0(sp)
    addi sp, sp, 32
    ret
# cm_puts(a0 = NUL-terminated string)
cm_puts:
    mv t0, a0
1:  lbu t1, 0(t0)
    beqz t1, 2f
    addi t0, t0, 1
    j 1b
2:  sub a2, t0, a0
    mv a1, a0
    li a0, 1
    li a7, 64
    ecall
    ret
# cm_putd(a0 = signed 64-bit integer)
cm_putd:
    addi sp, sp, -48
    sd ra, 40(sp)
    addi t0, sp, 32          # build the digits backwards from sp+32
    mv t1, a0
    li t3, 10
    bgez t1, 1f
    neg t1, t1
1:  remu t2, t1, t3
    addi t2, t2, '0'
    addi t0, t0, -1
    sb t2, 0(t0)
    divu t1, t1, t3
    bnez t1, 1b
    bgez a0, 2f
    li t2, '-'
    addi t0, t0, -1
    sb t2, 0(t0)
2:  addi a2, sp, 32
    sub a2, a2, t0
    mv a1, t0
    li a0, 1
    li a7, 64
    ecall
    ld ra, 40(sp)
    addi sp, sp, 48
    ret
    .section .rodata
cm_s_pass:  .asciz "\n@@CM:PASS@@"
cm_s_fail:  .asciz "\n@@CM:FAIL@@"
cm_s_got:   .asciz "@@got "
cm_s_exp:   .asciz ", expected "
cm_s_end:   .asciz "\n@@CM:END@@"
cm_s_slash: .asciz "/"
cm_s_nl:    .asciz "\n"
    .data
    .balign 8
cm_pass: .dword 0
cm_fail: .dword 0
# ---------------- end of harness ----------------
