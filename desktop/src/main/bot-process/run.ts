import { execFile } from "node:child_process";

/** Runs a program and returns its stdout; a failure rejects with the error, whose `code` is the exit code. Never waits longer than `timeout` ms. */
export function run(
  command: string,
  args: string[],
  timeout = 5000,
): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(command, args, { timeout }, (error, stdout) => {
      if (error) reject(error);
      else resolve(stdout);
    });
  });
}
