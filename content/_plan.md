## Study plan and how the course is weighted

The course runs to about **457 hours** and is deliberately **unequal**. Assembly is learned on one architecture in depth, then carried to others. Part II (the x86-64 core) is the heaviest part, about a third of the course: registers, addressing, flags, control flow, the stack and the ABI, strings, system calls, floating point and SIMD. Everything later builds on it: tools and performance (Part III), the systems view (Part IV), ARM64 and RISC-V (Part V), real algorithms, kernels and a virtual machine (Part VI), and the wider picture: gates, `malloc`, networks, images, devices, other languages and parallel machines (Part VII). Every module asks the same three questions: **what does the machine actually do, what does it cost, and how do I know it's correct?**

| Part | Modules | Level | Hours | Share |
|---|---|---|---|---|
| I · Foundations | 01–04 | Beginner | 39 h | 9% |
| II · x86-64 Core ★ | 05–16 | Core | 139 h | 31% |
| III · Tools and Techniques | 17–22 | Core / Advanced | 67 h | 15% |
| IV · Systems | 23–24 | Advanced | 21 h | 5% |
| V · Other Architectures | 25–28 | Core / Advanced | 48 h | 11% |
| VI · Putting It Together | 29–32 | Advanced / Expert | 53 h | 12% |
| VII · The Complete Picture | 33–43 | Core / Advanced | 90 h | 20% |

**New to all this? Take two trips.** On the first trip, open each module's contents list and choose *First reading only*. The advanced sections fold away, and you get the ideas and the essential skills. Come back for the second trip when you want the depth. Nobody learns assembly in a single pass.

**Choose a pace**

| Pace | Daily time | Finishes in | Suggested rhythm |
|---|---|---|---|
| Steady | 1 h/day | about 15 months | one section a day, the module project at the weekend |
| Focused | 2 h/day | about 7 to 8 months | one module a week |
| Intensive | 5 h/day | about 13 weeks | one module every 2 days, project included |

**Shorter routes**

- **Read compiler output and debug crashes** (most programmers' real need): Modules 1–11, 13, 18, 19, 20.
- **Performance and SIMD**: Modules 1–11, 14–16, 18, 20, 29–31, 35, 38, 41, 43.
- **Scientific computing**: Modules 1–11, 14–16, 20, 30, 34, 35, 38, 40, 41.
- **Embedded devices**: Modules 1–4, 25–28, 23, 33, 39.
- **Computer architecture**: Modules 1–3, 20, 21, 23, 27, 28, 33–35, 41.
- **Along with one of the twenty books**: open [Twenty books, one course](book-map.html), choose the book, and follow its chapters.
- **Systems and security**: Modules 1–13, 19, 21–24, 31, 35–37, 42.
- **ARM64 or RISC-V first** (you know another assembly language): Modules 1–4, then 25–26 (ARM64) or 27–28 (RISC-V), dipping into 5–16 for the concepts they reference.

**When you are stuck**

1. Tap the underlined words. Often it's just one term.
2. Fill in a trace table (section 1.9) for the smallest input that fails.
3. Look at the "common mistakes" table on the module's last page.
4. Open the hint, if the exercise has one. Then read *one line* of the solution, close it, and try again.
5. Open the book chapter listed at the end of the module. A second explanation in other words often does it.

**The method that works**

1. **Predict, then run.** Before pressing ▶ Run or ⏯ Step, write down what each register will hold. Wrong predictions are where learning happens.
2. **Trace by hand.** Use the step-by-step tracers and the RISC-V debugger until you can predict every flag and every stack slot.
3. **Read the machine code.** Press **Machine code** and **Compiler output** often: what the assembler and the compiler produce is the ground truth.
4. **Break things on purpose.** Remove a `push`, misalign the stack, swap `jb` for `jl`, forget a `vzeroupper`, and watch what happens.
5. **Solve every auto-graded exercise.** Each starter contains a classic bug (a wrong condition, a lost carry, a callee-saved register clobbered, a scale factor off by 2×). Press ▶ Run tests until all pass, then read the line-by-line walkthrough even if you passed.
6. **Do the projects.** Plan from the brief first; compare with the full solution only afterwards. Every project's output in the solution comes from a real run.
7. **Keep the cheat sheet open** (registers, ABIs, instruction groups, condition codes, system calls and tools for all three architectures).
