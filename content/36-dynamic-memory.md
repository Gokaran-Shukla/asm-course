---
title: "Dynamic Memory: Write Your Own malloc"
part: Part VII · The Complete Picture
focus: ★★★ Core
time: 9 h
tag: What happens between malloc and free, and how a garbage collector knows what is garbage.
first: 1,2,3,4,7
summary: Managing the heap by hand. What an allocator must promise - alignment, no overlap, reuse; internal and external fragmentation; the arena or bump allocator; block headers, the implicit free list and first fit; splitting and merging; size classes, thread caches and large blocks in real allocators; automatic memory management by reference counting and by mark and sweep; the classic memory bugs and the tools that find them. Project - my_malloc and my_free in x86-64 assembly, tested with 200,000 random operations.
---

You have called `malloc` since Module 11. It isn't a system call, and it isn't magic. It is an ordinary function that manages one large piece of memory with a little bookkeeping. Writing one is the best way to understand memory bugs, because you'll see exactly what they destroy.

:::start
plain: The heap is a long shelf. Customers ask for space ("I need 30 cm"), get a place, and later give it back. The shopkeeper must never give the same place to two people, should not leave useless little gaps, and has only small labels on the shelf itself to keep track. That is the whole job of `malloc`.
can: write three allocators, from trivial to realistic
can: explain fragmentation, and what splitting and merging do about it
can: recognise a use-after-free by its symptoms
words: heap, alignment, arena, page fault, cache line, virtual memory, segmentation fault, stack
:::

## 36.1 The promises of malloc

`malloc(n)` promises:

- at least `n` bytes that nobody else is using, until you call `free`;
- an address that is a multiple of 16 on 64-bit systems, so that any type fits, SSE registers included;
- 0 (NULL) if there is no space.

It does *not* promise that the memory is zero, or that two blocks lie next to each other.

The allocator asks the kernel for large pieces (`brk` and `mmap`, Module 13) and cuts them up itself, because a system call for each small request would be far too slow.

Two kinds of waste limit it. **Internal fragmentation** is space lost *inside* a block: rounding up, and the label. **External fragmentation** is free space that is useless because it is in small pieces: 1,000 gaps of 32 bytes don't help someone who needs 1,000 bytes.

:::exercise How large must the block be?
Our allocator puts an 8-byte header in front of each block. The whole block (header included) must be a multiple of 16, and at least 32 bytes. Write `unsigned long block_size(unsigned long n)` in x86-64 for a request of `n` bytes.
:::hint
Rounding up to a multiple of 16: add 15, then clear the low four bits.
:::
```asm starter
    .intel_syntax noprefix
    .text
    .globl block_size
block_size:
    lea rax, [rdi + 16]
    and rax, -16
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl block_size
block_size:
    lea rax, [rdi + 8 + 15]     # the header, and round up ...
    and rax, -16                # ... to a multiple of 16
    mov ecx, 32
    cmp rax, rcx
    cmovb rax, rcx              # never less than 32
    ret
```
```c tests
unsigned long block_size(unsigned long n);
int main(void) {
    CHECK_UINT(block_size(0), 32);
    CHECK_UINT(block_size(1), 32);
    CHECK_UINT(block_size(24), 32);
    CHECK_UINT(block_size(25), 48);
    CHECK_UINT(block_size(40), 48);
    CHECK_UINT(block_size(1000), 1008);
    return CM_DONE();
}
```
- **L5** n + 8 is what we need. Adding 15 makes sure that the next step never cuts below it.
- **L6** −16 is a mask of ones with four zeros at the end.
- **L8–L9** A tiny block would be too small to be useful after `free`.
- A request for 25 bytes costs 48. That is internal fragmentation in one line.
:::

## 36.2 The simplest allocator: an arena

If everything dies at the same time, you don't need `free` at all. An **arena** (or *bump allocator*) keeps one pointer. Allocation moves it forward, and at the end you throw away everything at once. Compilers, games (one arena per frame) and web servers (one per request) work like this, because it costs just a few instructions and there is no fragmentation.

:::exercise A bump allocator
The arena is `struct arena { char *next, *end; }`. Write `void *arena_alloc(struct arena *a, unsigned long n)` in x86-64: return `n` bytes, aligned to 16, or 0 if they don't fit. `next` is always a multiple of 16. Watch out for huge `n`.
:::hint
Compare `n` with the space that is left (`end − next`) *before* you round up or add anything.
:::
```asm starter
    .intel_syntax noprefix
    .text
    .globl arena_alloc
arena_alloc:
    mov rax, qword ptr [rdi]
    lea rcx, [rax + rsi + 15]
    and rcx, -16
    cmp rcx, qword ptr [rdi + 8]
    ja 1f
    mov qword ptr [rdi], rcx
    ret
1:  xor eax, eax
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl arena_alloc
arena_alloc:
    mov rax, qword ptr [rdi]            # next
    mov rdx, qword ptr [rdi + 8]
    sub rdx, rax                        # the space that is left
    cmp rsi, rdx
    ja 1f                               # too much, however huge n is
    lea rcx, [rax + rsi + 15]
    and rcx, -16                        # the new next, aligned
    cmp rcx, qword ptr [rdi + 8]
    ja 1f                               # the rounding went over the end
    mov qword ptr [rdi], rcx
    ret                                 # the old next is the block
1:  xor eax, eax
    ret
```
```c tests
struct arena { char *next, *end; };
void *arena_alloc(struct arena *a, unsigned long n);
int main(void) {
    static char mem[256] __attribute__((aligned(16)));
    struct arena a = {mem, mem + sizeof mem};
    CHECK((char *)arena_alloc(&a, 10) == mem);
    CHECK((char *)arena_alloc(&a, 16) == mem + 16);
    CHECK((char *)arena_alloc(&a, 1) == mem + 32);
    CHECK(arena_alloc(&a, 1000) == 0);
    CHECK(arena_alloc(&a, -20UL) == 0);
    CHECK((char *)arena_alloc(&a, 208) == mem + 48);
    CHECK(arena_alloc(&a, 1) == 0);
    a.next = mem;                                  /* free everything at once */
    CHECK((char *)arena_alloc(&a, 5) == mem);
    return CM_DONE();
}
```
- **L6–L9** The safe order from section 24.9: work out what is left, then compare. The starter added first. For n = 2⁶⁴ − 20 the sum wrapped around to a small address, and the check was fooled.
- **L10–L14** Round up only now, when nothing can overflow.
- "Freeing" is a single assignment, whatever the number of objects.
:::

## 36.3 Blocks with labels: the implicit list

For a real `free`, every block needs a label. Put it directly in front of the memory that you hand out: 8 bytes with the **size** of the block. Sizes are multiples of 16, so the lowest four bits are always 0. One of them can store whether the block is **in use**:

```text
 header        payload (what the user gets)            next header
[ 48 | used ][ ................ 40 bytes ........... ][ 96 | free ][ ...
             ▲ the address that malloc returns
```

Now `free(p)` is a single instruction: clear the bit at `p − 8`. And the blocks form a list *without any pointers*: header address + size = next header. This is an **implicit free list**. The end is marked with a block of size 0 that counts as "used".

To allocate, walk along the list and take the first free block that is large enough (**first fit**). *Best fit* searches for the tightest one. It wastes less, takes longer, and leaves many tiny leftovers.

:::exercise First fit
Write `unsigned long *first_fit(unsigned long *h, unsigned long need)` in x86-64: starting at header `h`, find the first free block of at least `need` bytes. Return the address of its header, or 0 if the end (size 0) is reached. Bit 0 of a header means "in use".
:::hint
Load the header. If bit 0 is clear and the size is at least `need`, you are done. Otherwise clear the low bit to get the size, stop if it is 0, and add it to the address.
:::
```asm starter
    .intel_syntax noprefix
    .text
    .globl first_fit
first_fit:
    mov rax, rdi
1:  mov rdx, qword ptr [rax]
    cmp rdx, rsi
    jae 2f
    and rdx, -2
    jz 3f
    add rax, rdx
    jmp 1b
3:  xor eax, eax
2:  ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl first_fit
first_fit:
    mov rax, rdi
1:  mov rdx, qword ptr [rax]        # size | used
    test dl, 1
    jnz 4f                          # in use
    cmp rdx, rsi
    jae 2f                          # free and large enough
4:  and rdx, -2                     # the size alone
    jz 3f                           # size 0: the end
    add rax, rdx                    # the next header
    jmp 1b
3:  xor eax, eax
2:  ret
```
```c tests
unsigned long *first_fit(unsigned long *h, unsigned long need);
int main(void) {
    unsigned long m[64] = {0};
    m[0] = 32 | 1;  m[4] = 48;  m[10] = 96 | 1;  m[22] = 128;  m[38] = 0 | 1;
    CHECK(first_fit(m, 32) == m + 4);
    CHECK(first_fit(m, 48) == m + 4);
    CHECK(first_fit(m, 64) == m + 22);
    CHECK(first_fit(m, 144) == 0);
    m[4] |= 1;
    CHECK(first_fit(m, 16) == m + 22);
    return CM_DONE();
}
```
- **L7–L8** Only free blocks count. The starter ignored the bit and handed out memory that someone was already using.
- **L11** Clearing bit 0 leaves the size, and the flags tell at once whether it is 0.
- **L13** `rdx` is a number of *bytes*, so it is added to the address directly.
- The search visits every block, used or free. With a million blocks that is slow, and section 36.5 shows what real allocators do.
:::

## 36.4 Splitting and merging

Two more operations keep the shelf tidy:

- **Split.** If the block found is much larger than needed, cut it in two: the front is handed out, and the rest gets its own label and stays free.
- **Merge** (*coalesce*). When two neighbouring blocks are both free, join them: add the sizes. Without this, the heap crumbles into small pieces, and one day a large request fails although half the memory is free.

Merging with the block *behind* is easy, because its header is at a known place. The block *in front* is the problem: where does it begin? Knuth's answer is the **boundary tag**: write the size at the *end* of each free block as well. Then 8 bytes before your own header you can read how large your neighbour is. The project uses a simpler way: it merges while it searches.

:::quiz single
A heap contains the blocks `64 free | 64 used | 64 free | 64 free`. A request needs 128 bytes in total. What happens in an allocator that never merges?
- [ ] It returns the last two blocks
- [x] It fails, or asks the kernel for more memory, although 192 bytes are free
- [ ] It moves the used block
- [ ] It returns the first block, and 64 bytes overlap
> Each label says 64. Merging would turn the last two into one block of 128. Used blocks can't be moved, because the program holds pointers into them.
:::

## 36.5 How real allocators get fast

The allocators in real systems (glibc, jemalloc, tcmalloc, mimalloc) share a few ideas:

| Idea | Why |
|---|---|
| **Size classes**: separate lists for 16, 32, 48, 64 … bytes | no search: take the first element of the right list |
| **Links inside the free blocks**: the unused payload holds the pointers | the lists cost no extra memory |
| **A cache for each thread** | no lock in the common case |
| **Large blocks** (from about 128 KiB) directly with `mmap` | they go back to the kernel at once on `free` |
| **Pages for one size only** | the size follows from the address, so no headers are needed |

In the common case, `malloc` is about 20 instructions: find the class, take the first block of this thread's list, done. `free` puts it back at the front, so the next `malloc` of that size returns the *same* memory, still warm in the cache.

:::quiz multi
Why can a program use much more memory than all its live objects together?
- [x] Rounding up to size classes
- [x] Free blocks scattered between used ones
- [x] Memory kept for each thread, for the next allocation
- [ ] `free` writes a copy to the disk
> A process rarely shrinks after `free`. That is not necessarily a leak: the allocator keeps the memory, because it expects you to ask again.
:::

## 36.6 Garbage collection: who still needs this?

Python, Java, Go and JavaScript call `free` for you. How can they know?

**Reference counting.** Each object counts how many pointers point to it. When the count falls to 0, it is garbage. It is simple and immediate, but every pointer copy costs an update, and two objects that point to *each other* never reach 0.

**Tracing.** An object is alive if you can *reach* it: start at the roots (registers, stack, global variables), follow every pointer, and **mark** what you find. Then **sweep** over the heap and free whatever has no mark. Cycles are no problem, because an unreachable cycle is simply not found. The price is a pause, and modern collectors go to great lengths to keep it short.

:::exercise Mark everything reachable
Objects are `struct obj { long marked; struct obj *left, *right; }`. Write `void mark(struct obj *o)` in x86-64: set `marked` to 1 in every object reachable from `o`. There may be cycles, and `o` may be 0.
:::hint
Return at once if the pointer is 0 or the object is already marked. Mark *before* you follow the pointers, otherwise a cycle never ends. The last call can be a jump.
:::
```asm starter
    .intel_syntax noprefix
    .text
    .globl mark
mark:
    test rdi, rdi
    jz 1f
    cmp qword ptr [rdi], 0
    jne 1f
    mov qword ptr [rdi], 1
    mov rdi, qword ptr [rdi + 8]
    jmp mark
1:  ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl mark
mark:
    test rdi, rdi
    jz 1f                           # no object
    cmp qword ptr [rdi], 0
    jne 1f                          # been here: this also ends cycles
    mov qword ptr [rdi], 1          # mark first ...
    push rdi                        # keep o (and align the stack)
    mov rdi, qword ptr [rdi + 8]
    call mark                       # ... then everything on the left
    pop rdi
    mov rdi, qword ptr [rdi + 16]
    jmp mark                        # and on the right: a tail call
1:  ret
```
```c tests
struct obj { long marked; struct obj *left, *right; };
void mark(struct obj *o);
int main(void) {
    struct obj a = {0}, b = {0}, c = {0}, d = {0}, lost1 = {0}, lost2 = {0};
    a.left = &b; a.right = &c; c.left = &d; d.right = &a;          /* a cycle back to a */
    lost1.left = &lost2; lost2.left = &lost1;                       /* garbage that points at itself */
    mark(&a);
    CHECK_INT(a.marked + b.marked + c.marked + d.marked, 4);
    CHECK_INT(lost1.marked + lost2.marked, 0);
    mark(0);
    mark(&lost1);
    CHECK_INT(lost1.marked + lost2.marked, 2);
    return CM_DONE();
}
```
- **L7–L8** "Already marked" is what stops the recursion on a cycle.
- **L10–L13** One `push` saves the pointer and also aligns the stack. The starter followed only the left side.
- **L15** The second call is in tail position, so it can reuse the frame. For a long chain on the right, the stack doesn't grow at all.
- A real collector avoids recursion altogether, because a list of a million elements on the left would overflow the stack. It keeps its own list of objects to visit.
:::

## 36.7 Memory bugs, and what they look like

Now that you know where the labels are, the classic bugs explain themselves:

| Bug | What really happens | Typical symptom |
|---|---|---|
| **Overflow** by a few bytes | the *next block's label* is overwritten | a crash later, inside `malloc` or `free` |
| **Use after free** | the memory already belongs to someone else | data changes "by itself" |
| **Double free** | the same block is on the free list twice | two owners of one block |
| **Leak** | nobody holds the pointer any more | memory use grows for hours |
| **Uninitialised read** | you see what the last owner left | works in the test, fails in production |
| `malloc(n)` instead of `malloc(n * 8)` | an overflow, sooner or later | see the first line |

The crash is almost never where the bug is. So let tools look for it: `gcc -fsanitize=address` places forbidden zones around each block and keeps freed blocks closed for a while. `valgrind ./prog` does it without recompiling, and it also sees what your assembly code does.

:::quiz single
A program crashes inside `free` with "corrupted size vs. prev_size". What is the most likely cause?
- [ ] A bug in the C library
- [x] Some earlier code wrote past the end of a block and damaged the label behind it
- [ ] The computer has run out of memory
- [ ] `free` was called with a null pointer
> `free` only discovers the damage. `free(NULL)` is allowed and does nothing. Run the program with `-fsanitize=address` to find the instruction that wrote too far.
:::

## This module on one page

- Block = header (size | used bit) + payload, rounded up to a multiple of 16.
- Arena: one pointer, free everything at once. Use it whenever lifetimes allow.
- First fit: walk, take the first one that fits. Split what is left over, merge free neighbours.
- Real allocators: one list per size class, one cache per thread.
- Collectors: count references, or mark what is reachable and free the rest.
- A crash in `malloc` or `free` means that somebody damaged a label earlier.

| Habit | Protects against |
|---|---|
| Check `n * size` for overflow | blocks that are far too small |
| Set the pointer to 0 after `free` | use after free, double free |
| One clear owner for each block | leaks |
| Test with AddressSanitizer | all of the above |

## Challenge questions

1. **Why not one list for everything?** An allocator with one explicit free list always puts freed blocks at the front. Give a simple pattern of `malloc` and `free` that makes it slow, and say how size classes help.

:::answer Answer
Free 10,000 blocks of 32 bytes that aren't neighbours, then ask for 1,000 bytes again and again. Every search passes 10,000 small, useless blocks first, so each `malloc` costs 10,000 steps, and each step is probably a cache miss, since the blocks are scattered. With size classes the small blocks are in their own list, and the request for 1,000 bytes never sees them. The cost per operation becomes constant.
:::

2. **The cost of a header.** A program allocates a hundred million objects of 24 bytes with our allocator. How much memory is overhead? How do allocators without headers find the size at `free`?

:::answer Answer
24 + 8 = 32 bytes per block: 8 of 32 bytes, or 25 %, are the label: 800 MB. For 16-byte objects it would be half. Allocators without headers put only blocks of one size on a page (or a run of pages), and write the size once at the start of that page. `free(p)` clears the low bits of `p`, which gives the address of the page's description, and reads the size there. That costs one AND and one load, and serves thousands of blocks.
:::

## Plan your project: malloc and free in assembly

Write `void *my_malloc(unsigned long n)` and `void my_free(void *p)` in x86-64 for a heap of 1 MiB in `.bss`. Use headers as in section 36.3, first fit, splitting, and merging of free neighbours.

**Design decisions**

- *Alignment.* The payload has to be a multiple of 16, so the headers sit at addresses that are 8 more than a multiple of 16. Start the heap there.
- *Merging lazily.* `free` only clears the bit. The search joins free neighbours whenever it meets them. That keeps `free` at two instructions, and needs no boundary tags.
- *The end marker.* A header with size 0 that is "in use" stops both the search and the merging, with no extra test.
- *First call.* A flag says whether the heap has been set up.

**Milestones**: (1) allocate without splitting; (2) split; (3) `free` and reuse; (4) merge; (5) a random test that fills each block with a pattern and checks it before freeing.

**Extensions**: size classes; grow the heap with `mmap`; `realloc`; check for double frees; make it safe for threads with the spinlock of Module 21.

:::answer Full solution with line-by-line explanation
```asm norun
    .intel_syntax noprefix
    .section .note.GNU-stack,"",@progbits
    .equ SIZE, 1 << 20
    .bss
    .balign 16
        .zero 8                     # so that payloads are 16-byte aligned
heap:   .zero SIZE - 8
end:
ready:  .zero 1
    .text
# Block: [header: size | used bit][payload ...]; the size includes the header.
# void *my_malloc(unsigned long n)
    .globl my_malloc
my_malloc:
    cmp byte ptr [rip + ready], 0
    jne 1f
    lea rax, [rip + heap]           # first call: one big free block
    mov qword ptr [rax], SIZE - 16
    mov qword ptr [rax + SIZE - 16], 1   # end marker: size 0, "used"
    mov byte ptr [rip + ready], 1
1:  cmp rdi, SIZE
    ja 9f                           # hopeless, and it could overflow below
    add rdi, 8 + 15
    and rdi, -16                    # payload + header, rounded up
    mov eax, 32
    cmp rdi, rax
    cmovb rdi, rax                  # never smaller than 32
    lea rax, [rip + heap]           # first fit: walk over the blocks
2:  mov rdx, qword ptr [rax]
    test dl, 1
    jnz 4f                          # used
3:  mov rcx, qword ptr [rax + rdx]  # the following block
    test cl, 1
    jnz 5f
    add rdx, rcx                    # it is free too: merge the two
    mov qword ptr [rax], rdx
    jmp 3b
5:  cmp rdx, rdi
    jae 6f                          # large enough
4:  and rdx, -2
    jz 9f                           # the end marker: out of memory
    add rax, rdx
    jmp 2b
6:  mov rcx, rdx
    sub rcx, rdi                    # what would be left over
    cmp rcx, 32
    jb 7f                           # too little for a block of its own
    mov qword ptr [rax + rdi], rcx  # split: the rest stays free
    mov rdx, rdi
7:  or rdx, 1
    mov qword ptr [rax], rdx        # mark as used
    add rax, 8                      # the payload
    ret
9:  xor eax, eax
    ret

# void my_free(void *p)
    .globl my_free
my_free:
    test rdi, rdi
    jz 1f
    and qword ptr [rdi - 8], -2     # clear the used bit
1:  ret
```

- **L4–L9** `.zero 8` shifts the first header, so that every payload is a multiple of 16. `.bss` costs nothing in the file.
- **L15–L20** The first call creates one big free block and the end marker behind it.
- **L21–L22** Refuse absurd sizes at once. This also makes the addition below safe.
- **L23–L27** The block size from section 36.1.
- **L28–L31** The walk. Used blocks are skipped.
- **L32–L37** Merging: as long as the block behind is free too, swallow it. The end marker counts as used, so the loop can't run past the end.
- **L38–L39** Large enough? The check comes *after* merging.
- **L40–L43** On to the next block. Size 0 means that there is none.
- **L44–L49** Split, if the rest can stand on its own (32 bytes).
- **L50–L53** Mark as used, and return the address behind the header.
- **L59–L63** `free`: one `and`. `free(0)` is allowed.

The test program checks distances, reuse and merging. Then it performs 200,000 random steps, fills every block with a pattern, and verifies the pattern before freeing:

```text
b - a = 112, c - b = 208, aligned: 1
a and b were merged and reused: 1
too large: (nil)
200000 random steps: 0 damaged bytes, 0 failed requests
everything free again, one large block fits: 1
```

No damaged byte means that no two blocks ever overlapped. The last line shows that merging works: after 200,000 random steps, one block nearly as large as the whole heap can still be allocated.
:::

## Twenty books, one chapter

:::merge
all: Hand out memory quickly, waste little, and never give the same byte to two owners.
csapp | is the only one of the five with a chapter about it: from an implicit list to segregated lists and garbage collection. Its Malloc Lab is legendary.
differ: The other four simply call `malloc`. That is an interesting gap: a program can be written for years without knowing what it costs. The exercises here do in assembly what CS:APP does in C.
:::
