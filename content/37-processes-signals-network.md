---
title: "Files, Signals and the Network Without a Library"
part: Part VII · The Complete Picture
focus: ★★ Deeper
time: 9 h
tag: Connect programs with pipes, react to signals, and answer a web browser from pure assembly.
first: 1,3,4
summary: How programs talk to each other and to the world, seen from the system calls. File descriptors, the open-file table, redirection with dup2 and pipes; file information with fstat; signals - installing a handler with rt_sigaction, the restorer, what a handler may do; network byte order, socket addresses, and the life of a server (socket, bind, listen, accept); reading an HTTP request safely; serving many clients with processes, threads or poll. Project - a web server in under 120 lines of x86-64 assembly without any library.
---

Module 13 made single system calls. This one combines them into the things that real programs do: pass data to each other, notice events, and speak over a network. There is no new instruction in this module. It is `syscall` all the way down.

:::start
plain: To the kernel, a file, a keyboard, a pipe to another program and a connection to a computer in another country are nearly the same: numbered plugs that you can read from and write to. Once you know how to get such a plug, you can already use it.
can: explain what `ls | wc` does, plug by plug
can: catch a signal, and know what is forbidden inside a handler
can: write a small server from scratch
words: system call, kernel, errno, interrupt, big-endian, context switch, stack, red zone
:::

## 37.1 File descriptors, redirection and pipes

A **file descriptor** is a small number: an index into a table that the kernel keeps for each process. Each entry points to an *open file*, which holds the current position. By convention 0 is the input, 1 the output and 2 the error messages.

A program that writes to 1 doesn't know where 1 leads. That is the whole secret of redirection: `./prog > out.txt` means that the shell opens the file, and then uses **`dup2(fd, 1)`** to make entry 1 point to it, *before* it starts the program.

A **pipe** is a small buffer in the kernel with two ends. `pipe` gives you two descriptors: one to read from, and one to write to. For `ls | wc`, the shell creates a pipe, starts two processes, connects output 1 of the first to the writing end, and input 0 of the second to the reading end.

This program sends itself a message through a pipe:

```asm
# gcc-flags: -nostdlib -static
    .intel_syntax noprefix
    .bss
fds:    .zero 8                       # two 32-bit descriptors
buf:    .zero 64
    .section .rodata
msg:    .ascii "through the pipe\n"
    .equ len, . - msg
    .text
    .globl _start
_start:
    lea rdi, [rip + fds]              # pipe(fds)
    mov eax, 22
    syscall
    mov edi, dword ptr [rip + fds + 4]    # write(fds[1], msg, len)
    lea rsi, [rip + msg]
    mov edx, len
    mov eax, 1
    syscall
    mov edi, dword ptr [rip + fds]        # read(fds[0], buf, 64)
    lea rsi, [rip + buf]
    mov edx, 64
    xor eax, eax
    syscall
    mov edx, eax                      # as many bytes as arrived
    mov edi, 1                        # write(1, buf, n)
    lea rsi, [rip + buf]
    mov eax, 1
    syscall
    xor edi, edi
    mov eax, 60
    syscall
```

**Two rules for pipes.** A reader sees the end (0 bytes) only when *every* copy of the writing end is closed, so close the ends you don't need. And writing to a pipe whose reader is gone sends you the signal SIGPIPE, which ends the program unless you ignore it.

:::quiz single
A parent creates a pipe and forks. The child writes and exits. The parent reads in a loop until `read` returns 0, but it hangs. Why?
- [ ] The pipe is too small
- [x] The parent still has the writing end open itself, so the kernel expects more data
- [ ] `read` never returns 0 for a pipe
- [ ] The child must send a newline
> After `fork` there are two copies of each end. The end of the data is reached when the last writer has closed, and that includes the parent.
:::

## 37.2 Signals: a tap on the shoulder

A **signal** is a small message from the kernel: "the user pressed Ctrl-C" (SIGINT), "you touched forbidden memory" (SIGSEGV), "your child has finished" (SIGCHLD). It can arrive between *any* two instructions. You can ignore it, accept the default (usually the end of the program), or run a function of your own, a **handler**.

To deliver one, the kernel saves all the registers on your stack (it skips the red zone), sets `rdi` to the signal number and jumps to the handler. When the handler returns, it lands in a little piece of code, the *restorer*, whose only job is the system call `rt_sigreturn`. This puts all the registers back, and the program continues as if nothing had happened.

```asm
# gcc-flags: -nostdlib -static
    .intel_syntax noprefix
    .data
    .balign 8
act:    .quad handler                 # struct sigaction, as the kernel wants it
        .quad 0x04000000              # SA_RESTORER
        .quad restorer
        .quad 0                       # no other signals blocked
count:  .long 0
m1:     .ascii "in the handler\n"
m2:     .ascii "back in the program\n"
    .text
    .globl _start
_start:
    mov edi, 10                       # rt_sigaction(SIGUSR1, &act, 0, 8)
    lea rsi, [rip + act]
    xor edx, edx
    mov r10d, 8
    mov eax, 13
    syscall
    mov eax, 39                       # getpid()
    syscall
    mov edi, eax                      # kill(pid, SIGUSR1): send it to ourselves
    mov esi, 10
    mov eax, 62
    syscall
    mov edi, 1                        # we come here after the handler
    lea rsi, [rip + m2]
    mov edx, 20
    mov eax, 1
    syscall
    mov edi, dword ptr [rip + count]
    dec edi                           # exit status 0 if it ran exactly once
    mov eax, 60
    syscall
handler:                              # edi = the signal number
    lock inc dword ptr [rip + count]
    mov edi, 1
    lea rsi, [rip + m1]
    mov edx, 15
    mov eax, 1
    syscall
    ret                               # "returns" to the restorer
restorer:
    mov eax, 15                       # rt_sigreturn: the kernel restores everything
    syscall
```

**What may a handler do?** Very little. The interrupted code may be in the middle of `malloc`, with its lists half updated. If the handler calls `malloc` or `printf`, the result can be a deadlock or a damaged heap. Only *async-signal-safe* functions are allowed, mostly plain system calls such as `write`. The golden rule: **set a flag in the handler, and do the work in the main program.**

:::quiz multi
Which actions are safe in a signal handler?
- [x] Storing 1 in a flag that the main loop checks
- [x] The system call `write`
- [ ] `printf`
- [ ] `malloc`
> `printf` and `malloc` use locks and shared data. If the signal interrupts the same function, the handler waits for a lock that its own thread holds: for ever.
:::

## 37.3 Addresses for the network

A network connection needs two numbers: the **IP address** (which computer) and the **port** (which program on it). They travel in **network byte order**, which is big-endian, while your processor is little-endian. So every port and address has to be turned around (`htons` and `htonl` in C, `bswap` or `rol` for you). Forgetting this is the most common first mistake: port 8080 is `0x1F90`, and with the bytes in the wrong order you listen on 36895.

For IPv4, the kernel wants 16 bytes:

| Offset | Size | Content |
|---|---|---|
| 0 | 2 | family, 2 = AF_INET (in *your* byte order) |
| 2 | 2 | port, big-endian |
| 4 | 4 | address, big-endian |
| 8 | 8 | zeros |

:::exercise Fill in a socket address
Write `void make_addr(unsigned char out[16], unsigned ip, unsigned port)` in x86-64. `ip` is given as a normal number: 127.0.0.1 is `0x7F000001`.
:::hint
`bswap` reverses 32 bits. For 16 bits, `rol dx, 8` swaps the two bytes.
:::
```asm starter
    .intel_syntax noprefix
    .text
    .globl make_addr
make_addr:
    mov word ptr [rdi], 2
    mov word ptr [rdi + 2], dx
    mov dword ptr [rdi + 4], esi
    mov qword ptr [rdi + 8], 0
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl make_addr
make_addr:
    mov word ptr [rdi], 2           # AF_INET, in our own byte order
    rol dx, 8                       # the port: high byte first
    mov word ptr [rdi + 2], dx
    bswap esi                       # the address: high byte first
    mov dword ptr [rdi + 4], esi
    mov qword ptr [rdi + 8], 0      # padding must be zero
    ret
```
```c tests
void make_addr(unsigned char out[16], unsigned ip, unsigned port);
int main(void) {
    unsigned char a[16];
    memset(a, 0xAA, 16);
    make_addr(a, 0x7F000001, 8080);
    unsigned char want[16] = {2, 0, 0x1F, 0x90, 127, 0, 0, 1};
    CHECK_MEM(a, want, 16);
    make_addr(a, 0xC0A80105, 80);
    CHECK_INT(a[3], 80);
    CHECK_INT(a[4], 192);
    CHECK_INT(a[7], 5);
    return CM_DONE();
}
```
- **L5** Only the family is in the byte order of the machine, because it never leaves the computer.
- **L6** A rotation by 8 swaps the two bytes of a 16-bit register.
- **L8** `bswap` for four bytes. The starter stored both numbers in little-endian order.
- **L10** Some systems reject an address whose padding isn't zero.
:::

## 37.4 The life of a server, and distrust

A server makes a fixed series of calls:

:::flow
socket -> bind -> listen -> [accept] -> read -> write -> close
:::

`socket` creates the plug, `bind` gives it an address, `listen` makes it a doorbell, and **`accept`** waits for a visitor. It returns a *new* descriptor for the conversation with this client. The first one goes on listening.

What arrives is only bytes. A browser sends text like this:

```text
GET /hello HTTP/1.1
Host: localhost:8080

```

And now the most important lesson: **these bytes come from a stranger.** They may be too long, cut off in the middle, or malicious. TCP also guarantees no message boundaries: one `read` may bring half a request. So a parser needs the *end* of the data at every step, and must never look for a terminating 0 that nobody promised.

:::exercise Find the path in a request
Write `long http_path(const char *p, long n, const char **path)` in x86-64: the `n` bytes at `p` should start with `GET `, followed by a path and a space. Store the start of the path in `*path` and return its length. Return −1 for anything else, for instance if the space is missing within the `n` bytes.
:::hint
First check n ≥ 4, then compare four bytes at once with `0x20544547`. In the loop, compare the pointer with the end *before* you load.
:::
```asm starter
    .intel_syntax noprefix
    .text
    .globl http_path
http_path:
    cmp dword ptr [rdi], 0x20544547
    jne 9f
    lea rax, [rdi + 4]
    mov qword ptr [rdx], rax
1:  cmp byte ptr [rax], ' '
    je 2f
    inc rax
    jmp 1b
2:  sub rax, qword ptr [rdx]
    ret
9:  mov rax, -1
    ret
```
```asm solution
    .intel_syntax noprefix
    .text
    .globl http_path
http_path:
    cmp rsi, 4
    jl 9f                               # not even "GET "
    cmp dword ptr [rdi], 0x20544547     # "GET " as a little-endian number
    jne 9f
    lea r8, [rdi + rsi]                 # the end: never read here or beyond
    lea rax, [rdi + 4]
    mov rcx, rax                        # the start of the path
1:  cmp rax, r8
    jae 9f                              # no space before the end
    cmp byte ptr [rax], ' '
    je 2f
    inc rax
    jmp 1b
2:  mov qword ptr [rdx], rcx
    sub rax, rcx                        # the length
    ret
9:  mov rax, -1
    ret
```
```c tests
long http_path(const char *p, long n, const char **path);
int main(void) {
    const char *q = 0, *r = "GET /hello HTTP/1.1\r\n\r\n";
    CHECK_INT(http_path(r, (long)strlen(r), &q), 6);
    CHECK(q == r + 4);
    CHECK_INT(http_path(r, 8, &q), -1);
    CHECK_INT(http_path(r, 11, &q), 6);
    CHECK_INT(http_path(r, 10, &q), -1);
    CHECK_INT(http_path("POST /x HTTP/1.1", 16, &q), -1);
    CHECK_INT(http_path("GE", 2, &q), -1);
    CHECK_INT(http_path("GET  HTTP/1.1", 13, &q), 0);
    return CM_DONE();
}
```
- **L5–L6** Even the four-byte comparison may read beyond a very short request.
- **L9** One pointer to the end is easier to handle than a counter.
- **L12–L13** First "is there anything left?", then the load. The starter searched on, straight through memory that isn't part of the request, until it found a space somewhere. In a real server an attacker decides what lies there.
- **L18** `*path` is written only on success.
:::

## 37.5 Many visitors at once

A server that handles one client at a time can be blocked by a single slow one. There are three classic answers:

| Method | How | Good for | Price |
|---|---|---|---|
| **A process for each client** | `fork` after `accept` | strong separation | memory, slow start |
| **A thread for each client** | `clone` / `pthread_create` | shared data | locks (Module 21) |
| **One loop, many descriptors** | `poll` or `epoll`: "tell me which of these are ready" | tens of thousands of clients | the program becomes a state machine (section 9.10) |

Modern servers combine them: one event loop per core.

:::quiz single
A chat server has 50,000 connected clients, of which only a few send something at any moment. Which design fits best?
- [ ] 50,000 processes
- [ ] 50,000 threads
- [x] A few threads, each with an `epoll` loop
- [ ] One thread that reads from each client in turn
> Idle clients should cost next to nothing. With `epoll`, the kernel reports only the active ones. Reading in turn would block at the first client that is silent.
:::

## This module on one page

- A descriptor is an index. `dup2` redirects, `pipe` connects.
- The end of a pipe comes when *all* writers have closed.
- A signal can arrive anywhere. In the handler: set a flag, nothing more.
- Ports and addresses are big-endian.
- Server: socket, bind, listen, then accept in a loop.
- Data from outside: always carry the end of the buffer along.

| Mistake | Remedy |
|---|---|
| "Address already in use" after a restart | set `SO_REUSEADDR` before `bind` |
| The server dies when a browser closes early | ignore SIGPIPE |
| Expecting a whole request from one `read` | read in a loop until the blank line |
| Running out of descriptors | close every connection, on error paths too |

## Challenge questions

1. **`ls | wc` by hand.** List the system calls the shell makes, in order, and say who closes what.

:::answer Answer
`pipe` gives r and w. First `fork`: the child calls `dup2(w, 1)`, closes r and w, and calls `execve("ls")`. Second `fork`: the child calls `dup2(r, 0)`, closes r and w, and calls `execve("wc")`. The shell itself closes *both* r and w, and then calls `wait4` twice. If the shell kept w open, `wc` would never see the end of its input. If the first child kept r open, `ls` wouldn't get SIGPIPE when `wc` ends early. Descriptors survive `execve`, and that is what makes the whole arrangement work.
:::

2. **The kernel and the red zone.** Why does the kernel subtract 128 from `rsp` before it builds the signal frame?

:::answer Answer
The ABI allows a leaf function to use the 128 bytes *below* `rsp` without moving `rsp`. A signal can arrive just when such data lies there. If the kernel put its frame directly at `rsp`, it would overwrite it, and after the handler the function would continue with wrong values: a bug that shows up once in a million runs. So the kernel leaves these 128 bytes alone. Code that runs in the kernel itself can't rely on that: the *processor* pushes interrupt frames directly at `rsp`. That is why kernels are compiled with `-mno-red-zone`.
:::

## Plan your project: a web server without a library

Write a server in x86-64 assembly that listens on `127.0.0.1:8080` and answers every `GET` request with a short text that contains the path. Malformed requests get "400 Bad Request". No C library, only system calls.

**Design decisions**

- *Only local.* Bind to 127.0.0.1, so that nobody else on the network can reach your experiment.
- *Callee-saved registers* hold what must survive the system calls: the two descriptors, the start and the length of the path.
- *Distrust.* Length checks before every read of the buffer, as in the exercise.
- *Robustness.* Ignore SIGPIPE, or a client that hangs up early ends your server.

**Milestones**: (1) accept and close; (2) a fixed answer; (3) the path; (4) malformed requests. Test with a browser and with `curl -i http://127.0.0.1:8080/hello`.

**Extensions**: read until the blank line; send a file (and think hard about `..` in the path!); `fork` for each client; a `poll` loop.

:::answer Full solution with line-by-line explanation
```asm norun
# httpd.s: a web server without any library. Linux, x86-64.
    .intel_syntax noprefix
    .section .rodata
addr:   .short 2                        # AF_INET
        .byte 0x1f, 0x90                # port 8080, big-endian
        .byte 127, 0, 0, 1              # only this computer
        .zero 8
one:    .long 1
ok:     .ascii "HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nConnection: close\r\n\r\nYou asked for "
    .equ oklen, . - ok
bad:    .ascii "HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n"
    .equ badlen, . - bad
nl:     .ascii "\n"
    .bss
buf:    .zero 4096
    .text
    .globl _start
_start:
    mov edi, 13                         # SIGPIPE: ignore it, or a client that hangs up kills us
    lea rsi, [rip + ign]
    xor edx, edx
    mov r10d, 8
    mov eax, 13                         # rt_sigaction
    syscall
    mov edi, 2                          # socket(AF_INET, SOCK_STREAM, 0)
    mov esi, 1
    xor edx, edx
    mov eax, 41
    syscall
    test eax, eax
    js fail
    mov ebx, eax                        # rbx = the listening socket
    mov edi, ebx                        # setsockopt(s, SOL_SOCKET, SO_REUSEADDR, &one, 4)
    mov esi, 1
    mov edx, 2
    lea r10, [rip + one]
    mov r8d, 4
    mov eax, 54
    syscall
    mov edi, ebx                        # bind(s, &addr, 16)
    lea rsi, [rip + addr]
    mov edx, 16
    mov eax, 49
    syscall
    test eax, eax
    js fail
    mov edi, ebx                        # listen(s, 16)
    mov esi, 16
    mov eax, 50
    syscall
serve:
    mov edi, ebx                        # accept(s, 0, 0)
    xor esi, esi
    xor edx, edx
    mov eax, 43
    syscall
    test eax, eax
    js serve
    mov ebp, eax                        # rbp = the connection
    mov edi, ebp                        # read(c, buf, 4096)
    lea rsi, [rip + buf]
    mov edx, 4096
    xor eax, eax
    syscall
    cmp rax, 14                         # shortest request: "GET / HTTP/1.1"
    jl reject
    lea r12, [rip + buf]
    lea r13, [r12 + rax]                # r13 = end of what we received
    cmp dword ptr [r12], 0x20544547     # "GET "
    jne reject
    add r12, 4                          # r12 = start of the path
    mov r14, r12
1:  cmp r14, r13
    jae reject                          # no space before the end: malformed
    cmp byte ptr [r14], ' '
    je 2f
    inc r14
    jmp 1b
2:  sub r14, r12                        # r14 = length of the path
    lea rsi, [rip + ok]
    mov edx, oklen
    call send
    mov rsi, r12
    mov rdx, r14
    call send
    lea rsi, [rip + nl]
    mov edx, 1
    call send
    jmp done
reject:
    lea rsi, [rip + bad]
    mov edx, badlen
    call send
done:
    mov edi, ebp                        # close(c)
    mov eax, 3
    syscall
    jmp serve
send:                                   # write(c, rsi, rdx)
    mov edi, ebp
    mov eax, 1
    syscall
    ret
fail:
    mov edi, 1
    mov eax, 60
    syscall
    .data
    .balign 8
ign:    .quad 1, 0, 0, 0                # struct sigaction with SIG_IGN
```

- **L4–L7** The socket address, prepared by the assembler. The port is written byte by byte, high byte first.
- **L19–L24** `rt_sigaction(SIGPIPE, SIG_IGN)`. No handler runs, so no restorer is needed.
- **L25–L32** Create the socket. Check for an error, as always with a negative result.
- **L33–L39** `SO_REUSEADDR` lets you restart the server at once.
- **L40–L50** `bind` and `listen`.
- **L51–L59** `accept` waits. If it fails (say, interrupted by a signal), just try again.
- **L60–L64** One `read`. Our buffer takes at most 4096 bytes, and the kernel never writes more than we allow.
- **L65–L70** The first checks: long enough, and "GET ".
- **L71–L78** Search for the space, but only within the bytes that arrived.
- **L79–L89** The answer in three parts: header, path, newline.
- **L90–L98** Malformed requests, and closing the connection on every path.
- **L99–L103** `send` uses the connection in `ebp`.
- **L108–L110** `SIG_IGN` is the value 1 in place of a handler address.

A session:

```text
$ gcc -nostdlib -static httpd.s -o httpd && ./httpd &
$ curl -i http://127.0.0.1:8080/hello/world
HTTP/1.1 200 OK
Content-Type: text/plain
Connection: close

You asked for /hello/world
$ curl -i -X POST http://127.0.0.1:8080/x
HTTP/1.1 400 Bad Request
Connection: close
```

The finished program is under 10 KB. It still has simplifications: it assumes that a request arrives in one piece and that `write` takes everything at once (sections 37.4 and 13.7). Don't put it on the open internet.
:::

## Twenty books, one chapter

:::merge
all: Everything is a descriptor. Check every result, expect interruptions, and distrust the other side.
csapp | leads from files and signals to a small web server in C, and then makes it handle many clients.
armsmith | contributes files and error checks through raw system calls.
differ: CS:APP wraps each call in a helper that ends the program on an error. That is fine for teaching, and wrong for a server. The project here has to survive bad clients.
:::
