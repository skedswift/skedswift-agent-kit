#!/usr/bin/env node
import { runCli } from '../src/cli.mjs';

const { exitCode, stdout, stderr } = await runCli(process.argv.slice(2));
if (stdout) process.stdout.write(stdout);
if (stderr) process.stderr.write(stderr);
process.exitCode = exitCode;
