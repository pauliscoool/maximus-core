const std = @import("std");

// Change this first: how high to count.
const last = 20;

pub fn main() void {
    var n: u32 = 1;
    while (n <= last) : (n += 1) {
        if (n % 15 == 0) {
            std.debug.print("FizzBuzz\n", .{});
        } else if (n % 3 == 0) {
            std.debug.print("Fizz\n", .{});
        } else if (n % 5 == 0) {
            std.debug.print("Buzz\n", .{});
        } else {
            std.debug.print("{d}\n", .{n});
        }
    }
}
