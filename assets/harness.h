/* ---------------- Assembly Mastery test harness ---------------- */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include <stdint.h>
static int cm_pass_, cm_fail_;
#define CM_REPORT_(ok, expr, fmt, ...) do { \
    if (ok) { cm_pass_++; printf("\n@@CM:PASS@@%s\n", expr); } \
    else { cm_fail_++; printf("\n@@CM:FAIL@@%s@@" fmt "\n", expr, __VA_ARGS__); } fflush(stdout); } while (0)
#define CHECK(c) CM_REPORT_((c), #c, "%s", "condition is false")
#define CHECK_INT(a, b) do { long long a_ = (long long)(a), b_ = (long long)(b); \
    CM_REPORT_(a_ == b_, #a " == " #b, "got %lld, expected %lld", a_, b_); } while (0)
#define CHECK_DBL(a, b, tol) do { double a_ = (double)(a), b_ = (double)(b); \
    CM_REPORT_(fabs(a_ - b_) <= (tol), #a " == " #b, "got %.10g, expected %.10g", a_, b_); } while (0)
/* unsigned and bit-pattern comparisons, useful for assembly results */
#define CHECK_UINT(a, b) do { unsigned long long a_ = (unsigned long long)(a), b_ = (unsigned long long)(b); \
    CM_REPORT_(a_ == b_, #a " == " #b, "got %llu, expected %llu", a_, b_); } while (0)
#define CHECK_HEX(a, b) do { unsigned long long a_ = (unsigned long long)(a), b_ = (unsigned long long)(b); \
    CM_REPORT_(a_ == b_, #a " == " #b, "got 0x%llx, expected 0x%llx", a_, b_); } while (0)
#define CHECK_STR(a, b) do { const char *a_ = (a), *b_ = (b); \
    CM_REPORT_(a_ && strcmp(a_, b_) == 0, #a " == " #b, "got \"%s\", expected \"%s\"", a_ ? a_ : "(null)", b_); } while (0)
#define CHECK_MEM(a, b, n) do { CM_REPORT_(memcmp((a), (b), (n)) == 0, #a " matches " #b, "%s", "the bytes differ"); } while (0)
/* prints the summary line the page reads */
#define CM_DONE() (printf("\n@@CM:END@@%d/%d\n", cm_pass_, cm_pass_ + cm_fail_), fflush(stdout), 0)
/* ---------------- end of harness ---------------- */
