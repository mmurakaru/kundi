const std = @import("std");
const Io = std.Io;
const process = std.process;
const c = std.c;

const runs = 20;
const isolated = "packages/tui/isolated.mjs";
const cursorVisible = "\x1b[?25h";
const footer = "\x1b[32;3H\x1b[2K";
const echoedKey = "\x1b[2KK";
const usage =
    \\Usage: pnpm bench:tui [--cli <entry> | --executable <program> [args...]]
    \\
    \\  (no arguments)  Run the isolated TUI with Node.
    \\  --cli           Run a source or packaged entry with Node.
    \\  --executable    Launch the program directly with the supplied arguments.
    \\
;

extern "c" fn openpty(master: *c_int, slave: *c_int, name: ?[*:0]u8, settings: ?*const c.termios, size: *const c.winsize) c_int;

pub fn main(init: process.Init) !void {
    const arguments = try init.minimal.args.toSlice(init.arena.allocator());
    const io = init.io;

    if (arguments.len == 1) return benchmark(io, &.{ "node", isolated });
    if (arguments.len == 3 and std.mem.eql(u8, arguments[1], "--cli"))
        return benchmark(io, &.{ "node", arguments[2] });
    if (arguments.len >= 3 and std.mem.eql(u8, arguments[1], "--executable"))
        return benchmark(io, arguments[2..]);
    if (arguments.len == 2 and std.mem.eql(u8, arguments[1], "--help"))
        return Io.File.stdout().writeStreamingAll(io, usage);

    try Io.File.stderr().writeStreamingAll(io, usage);
    process.exit(1);
}

fn benchmark(io: Io, command: []const []const u8) !void {
    var frames: [runs]f64 = undefined;
    var characters: [runs]f64 = undefined;
    _ = try measure(io, command);
    for (&frames, &characters) |*frame, *character| {
        const sample = try measure(io, command);
        frame.* = sample.frame;
        character.* = sample.character;
    }
    try report(io, "First frame", &frames);
    try report(io, "First character", &characters);
}

fn report(io: Io, label: []const u8, samples: *[runs]f64) !void {
    std.mem.sort(f64, samples, {}, std.sort.asc(f64));
    const median = (samples[(runs - 1) / 2] + samples[runs / 2]) / 2;
    const percentile = samples[(runs * 95 + 99) / 100 - 1];
    var buffer: [128]u8 = undefined;
    const line = try std.fmt.bufPrint(&buffer, "{s}: median {d:.1} ms, p95 {d:.1} ms\n", .{ label, median, percentile });
    try Io.File.stdout().writeStreamingAll(io, line);
}

const Sample = struct { frame: f64, character: f64 };

fn measure(io: Io, command: []const []const u8) !Sample {
    var master: c_int = undefined;
    var slave: c_int = undefined;
    const size = c.winsize{ .row = 32, .col = 120, .xpixel = 0, .ypixel = 0 };
    if (openpty(&master, &slave, null, null, &size) != 0) return error.OpenTerminalFailed;
    defer {
        _ = c.close(master);
        _ = c.close(slave);
    }

    for ([_]c_int{ master, slave }) |descriptor| {
        if (c.fcntl(descriptor, c.F.SETFD, @as(c_int, c.FD_CLOEXEC)) < 0) return error.CloseOnExecFailed;
    }

    const terminal: process.SpawnOptions.StdIo = .{ .file = .{ .handle = slave, .flags = .{ .nonblocking = false } } };
    const start = Io.Clock.awake.now(io);
    var child = try process.spawn(io, .{
        .argv = command,
        .stdin = terminal,
        .stdout = terminal,
        .stderr = terminal,
        .pgid = 0,
    });
    defer child.kill(io);

    const frame = try waitFor(io, master, start, cursorVisible);
    if (c.write(master, "K", 1) != 1) return error.InputFailed;
    const character = try waitFor(io, master, start, echoedKey);
    if (c.write(master, "\x03", 1) != 1) return error.InterruptFailed;
    try waitForExit(io, &child);
    return .{ .frame = frame, .character = character };
}

fn waitFor(io: Io, master: c_int, start: Io.Timestamp, marker: []const u8) !f64 {
    var output: [65536]u8 = undefined;
    var length: usize = 0;
    errdefer std.debug.print("Terminal output: {s}\n", .{output[length -| 300..length]});

    while (std.mem.indexOf(u8, output[0..length], marker) == null) {
        const remaining = 5000 - start.durationTo(Io.Clock.awake.now(io)).toMilliseconds();
        if (remaining <= 0) return error.TerminalTimeout;
        var descriptors = [_]c.pollfd{.{ .fd = master, .events = c.POLL.IN, .revents = 0 }};
        const ready = c.poll(&descriptors, 1, @intCast(remaining));
        if (ready == 0) return error.TerminalTimeout;
        if (ready < 0) return error.PollFailed;
        if (length == output.len) return error.OutputTooLong;
        const count = c.read(master, output[length..].ptr, output.len - length);
        if (count <= 0) return error.TerminalClosed;
        length += @intCast(count);
    }

    const elapsed = start.durationTo(Io.Clock.awake.now(io)).toNanoseconds();
    if (std.mem.eql(u8, marker, cursorVisible) and std.mem.indexOf(u8, output[0..length], footer) == null)
        return error.MissingFooter;
    return @as(f64, @floatFromInt(elapsed)) / 1e6;
}

fn waitForExit(io: Io, child: *process.Child) !void {
    const start = Io.Clock.awake.now(io);
    while (start.durationTo(Io.Clock.awake.now(io)).toMilliseconds() < 3000) {
        var status: c_int = undefined;
        const result = c.waitpid(child.id.?, &status, c.W.NOHANG);
        if (result < 0) return error.WaitFailed;
        if (result > 0) {
            child.id = null;
            if (status != 0) return error.UncleanExit;
            return;
        }
        try Io.sleep(io, .fromMilliseconds(1), .awake);
    }
    return error.ExitTimeout;
}
