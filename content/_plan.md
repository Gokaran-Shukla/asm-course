## Study plan and how the course is weighted

The course runs to about **332 hours** and is deliberately **unequal**. Assembly is learned on one architecture in depth, then carried to others. Part II (the x86-64 core) is the heaviest part, close to 40 % of the course: registers, addressing, flags, control flow, the stack and the ABI, strings, system calls, floating point and SIMD. Everything later builds on it: tools and performance (Part III), the systems view (Part IV), ARM64 and RISC-V (Part V), and real algorithms, kernels and a virtual machine (Part VI). Every module asks the same three questions: **what does the machine actually do, what does it cost, and how do I know it's correct?**

| Part | Modules | Level | Hours | Share |
|---|---|---|---|---|
| I · Foundations | 01–04 | Beginner | 35 h | 11% |
| II · x86-64 Core ★ | 05–16 | Core | 125 h | 38% |
| III · Tools and Techniques | 17–22 | Core / Advanced | 60 h | 18% |
| IV · Systems | 23–24 | Advanced | 19 h | 6% |
| V · Other Architectures | 25–28 | Core / Advanced | 44 h | 13% |
| VI · Putting It Together | 29–32 | Advanced / Expert | 49 h | 15% |

**Choose a pace**

| Pace | Daily time | Finishes in | Suggested rhythm |
|---|---|---|---|
| Steady | 1 h/day | about 11 months | one section a day, the module project at the weekend |
| Focused | 2 h/day | about 6 months | one module a week |
| Intensive | 5 h/day | about 10 weeks | one module every 2 days, project included |

**Shorter routes**

- **Read compiler output and debug crashes** (most programmers' real need): Modules 1–11, 13, 18, 19, 20.
- **Performance and SIMD**: Modules 1–11, 14–16, 18, 20, 29, 30, 31.
- **Systems and security**: Modules 1–13, 19, 21–24, 31.
- **ARM64 or RISC-V first** (you know another assembly language): Modules 1–4, then 25–26 (ARM64) or 27–28 (RISC-V), dipping into 5–16 for the concepts they reference.

**The method that works**

1. **Predict, then run.** Before pressing ▶ Run or ⏯ Step, write down what each register will hold. Wrong predictions are where learning happens.
2. **Trace by hand.** Use the step-by-step tracers and the RISC-V debugger until you can predict every flag and every stack slot.
3. **Read the machine code.** Press **Machine code** and **Compiler output** often: what the assembler and the compiler produce is the ground truth.
4. **Break things on purpose.** Remove a `push`, misalign the stack, swap `jb` for `jl`, forget a `vzeroupper`, and watch what happens.
5. **Solve every auto-graded exercise.** Each starter contains a classic bug (a wrong condition, a lost carry, a callee-saved register clobbered, a scale factor off by 2×). Press ▶ Run tests until all pass, then read the line-by-line walkthrough even if you passed.
6. **Do the projects.** Plan from the brief first; compare with the full solution only afterwards. Every project's output in the solution comes from a real run.
7. **Keep the cheat sheet open** (registers, ABIs, instruction groups, condition codes, system calls and tools for all three architectures).
