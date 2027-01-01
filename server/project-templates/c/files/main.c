#include <math.h>
#include <stdio.h>

// Change these first: how far the table goes.
#define FIRST 1
#define LAST 10

int main(void) {
    printf("%6s %8s %8s %10s\n", "n", "square", "cube", "root");

    for (int n = FIRST; n <= LAST; n++) {
        printf("%6d %8d %8d %10.4f\n", n, n * n, n * n * n, sqrt(n));
    }

    return 0;
}
