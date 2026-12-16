/**
 * Host-held HMAC key for audit artifacts (sandbox receipts, evidence head
 * checkpoint). See docs/EXPERIMENTAL.md.
 *
 * The key is 32 random bytes in the invoking OS user's state directory, never
 * inside a project or workspace, and is never written into packets, receipts,
 * logs or evidence. Only MACs and a short key id (an HMAC of a fixed label, which
 * reveals nothing about the key) leave this module.
 *
 * Location: `$VLD_STATE_DIR` (tests), else `%LOCALAPPDATA%\vld` on Windows, else
 * `$XDG_STATE_HOME/vld`, else `~/.local/state/vld`. Directory mode 0700, file
 * mode 0600. Creation is atomic: the key is written to an O_EXCL temp file and
 * hard-linked into place, so a concurrent reader never sees a partial key.
 * Symlinked key paths and group/other-accessible key files are refused.
 */

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { chmodSync, closeSync, constants, fstatSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readSync, rmSync, writeSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { extensionError } from './extension-utils.mjs';

export const HOST_KEY_BYTES = 32;
export const HOST_KEY_FILE = 'host-key';
const POSIX = process.platform !== 'win32';
const cache = new Map();

const keyError = (message) => extensionError(message, 'HOST_KEY_UNAVAILABLE');

/** Resolve the host state directory that holds the key. */
export function hostStateDir(env = process.env) {
  const absolute = (value) => (typeof value === 'string' && value && path.isAbsolute(value) ? value : null);
  const override = absolute(env.VLD_STATE_DIR);
  if (override) return path.resolve(override);
  if (!POSIX) {
    const local = absolute(env.LOCALAPPDATA);
    if (local) return path.join(local, 'vld');
    return path.join(os.homedir(), 'AppData', 'Local', 'vld');
  }
  const xdg = absolute(env.XDG_STATE_HOME);
  return path.join(xdg ?? path.join(os.homedir(), '.local', 'state'), 'vld');
}

export function hostKeyPath(env = process.env) {
  return path.join(hostStateDir(env), HOST_KEY_FILE);
}

function ensureStateDir(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stats = lstatSync(dir);
  if (stats.isSymbolicLink() || !stats.isDirectory()) throw keyError(`host key directory ${dir} must be a real directory, not a symbolic link`);
  if (POSIX) {
    if (typeof process.getuid === 'function' && stats.uid !== process.getuid()) throw keyError(`host key directory ${dir} is not owned by the current user`);
    // A directory we own is tightened rather than refused; the key file itself is never loosened.
    if ((stats.mode & 0o077) !== 0) chmodSync(dir, 0o700);
  }
}

function readKey(file) {
  let stats;
  try {
    stats = lstatSync(file);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  if (stats.isSymbolicLink()) throw keyError(`host key ${file} is a symbolic link; refusing to use it`);
  const flags = constants.O_RDONLY | (POSIX ? constants.O_NOFOLLOW : 0);
  let fd;
  try {
    fd = openSync(file, flags);
  } catch (error) {
    if (error.code === 'ELOOP') throw keyError(`host key ${file} is a symbolic link; refusing to use it`);
    throw error;
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) throw keyError(`host key ${file} is not a regular file`);
    if (POSIX) {
      if (typeof process.getuid === 'function' && st.uid !== process.getuid()) throw keyError(`host key ${file} is not owned by the current user`);
      if ((st.mode & 0o077) !== 0) throw keyError(`host key ${file} must not be accessible to group or others (chmod 600)`);
    }
    if (st.size !== HOST_KEY_BYTES) throw keyError(`host key ${file} must be exactly ${HOST_KEY_BYTES} bytes`);
    const key = Buffer.alloc(HOST_KEY_BYTES);
    let read = 0;
    while (read < HOST_KEY_BYTES) {
      const n = readSync(fd, key, read, HOST_KEY_BYTES - read, read);
      if (n === 0) break;
      read += n;
    }
    if (read !== HOST_KEY_BYTES) throw keyError(`host key ${file} is truncated`);
    return key;
  } finally {
    closeSync(fd);
  }
}

function createKey(dir, file) {
  const temp = path.join(dir, `.${HOST_KEY_FILE}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`);
  const fd = openSync(temp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (POSIX ? constants.O_NOFOLLOW : 0), 0o600);
  try {
    writeSync(fd, randomBytes(HOST_KEY_BYTES));
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  try {
    linkSync(temp, file); // atomic, never clobbers: EEXIST means another process won the race
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  } finally {
    rmSync(temp, { force: true });
  }
}

/**
 * Load (creating on first use) the host HMAC key. Throws HOST_KEY_UNAVAILABLE
 * when the key path is unsafe. `create: false` returns null when absent.
 */
export function loadHostKey({ env = process.env, create = true } = {}) {
  const dir = hostStateDir(env);
  const file = path.join(dir, HOST_KEY_FILE);
  const cached = cache.get(file);
  if (cached) {
    // Re-check the path cheaply so a key swapped for a symlink is still refused.
    const stats = lstatSync(file, { throwIfNoEntry: false });
    if (stats && !stats.isSymbolicLink() && stats.isFile() && stats.ino === cached.ino) return cached.key;
    cache.delete(file);
  }
  let key;
  try {
    const exists = lstatSync(dir, { throwIfNoEntry: false });
    if (!exists && !create) return null;
    ensureStateDir(dir);
    key = readKey(file);
    if (!key) {
      if (!create) return null;
      createKey(dir, file);
      key = readKey(file);
    }
  } catch (error) {
    if (error?.code === 'HOST_KEY_UNAVAILABLE') throw error;
    throw keyError(`host key ${file} could not be loaded: ${error.message}`);
  }
  if (!key) throw keyError(`host key ${file} could not be created`);
  cache.set(file, { key, ino: lstatSync(file).ino });
  return key;
}

/** HMAC-SHA256 (hex) over a domain-separated canonical string. */
export function hostMac(domain, canonical, key = loadHostKey()) {
  return createHmac('sha256', key).update(`${domain}\n`).update(canonical).digest('hex');
}

/** Short public identifier of the host key, for diagnostics only. */
export function hostKeyId(key = loadHostKey()) {
  return hostMac('vld-host-key-id-v1', '', key).slice(0, 16);
}

/** Constant-time comparison of two hex MACs. */
export function macEquals(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length || !/^[a-f0-9]+$/.test(a) || !/^[a-f0-9]+$/.test(b)) return false;
  return timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}
