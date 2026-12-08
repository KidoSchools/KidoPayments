#!/usr/bin/env node
/**
 * Runs the Next.js CLI. On Windows with Smart App Control (or other policies
 * that block unsigned native binaries) Next's native SWC compiler can't load,
 * so we point Next at the WebAssembly build in node_modules instead.
 * Set KP_NATIVE_SWC=1 to skip this and use the native compiler.
 * Linux (Docker / Cloud Run) always uses the native compiler.
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const env = { ...process.env };

if (process.platform === 'win32' && env.KP_NATIVE_SWC !== '1') {
  try {
    const wasmDir = path.dirname(require.resolve('@next/swc-wasm-nodejs/package.json'));
    env.NEXT_TEST_WASM = '1';
    env.NEXT_TEST_WASM_DIR = wasmDir;
  } catch {
    // wasm package not installed; let Next try the native compiler
  }
}

const nextBin = require.resolve('next/dist/bin/next');
const child = spawn(process.execPath, [nextBin, ...process.argv.slice(2)], { stdio: 'inherit', env });
child.on('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  process.exit(code ?? 1);
});
