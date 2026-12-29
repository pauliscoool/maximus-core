// Windows gives every command-line program its own window when the dashboard runs without one, which it does after an
// update. Import this first: everything started from here on, also by packages, stays out of sight.
// The *Sync commands don't pass through here, so they need `windowsHide: true` themselves.
import { ChildProcess } from 'child_process';

const { spawn } = ChildProcess.prototype;
ChildProcess.prototype.spawn = function hidden(options) { return spawn.call(this, { ...options, windowsHide: true }); };
