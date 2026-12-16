# The experimental runtime

`vld` ships two things that were built together and are not the same thing.

| | What it is | What it promises |
| --- | --- | --- |
| **The compiler** (`vld init`, `plan`, `compile`, `verify`, `change`, `index`, `catalog`, `store`, `export`) | Deterministic, dependency-free ESM. Reads a profile, writes a specification packet, checks a repository against it. | That the packet is complete, internally consistent and enforced by a command you can run anywhere Node runs. |
| **The runtime** (`vld runtime`, `workspace`, `mission`, `workflow`, `agent`, `studio`, `sandbox`, `build`) | Missions, Git worktrees, sandboxed and unconfined adapters, repair loops, a local HTTP server, forge orchestration. | Explicit per-backend confinement verified by live probes and recorded in sandbox receipts keyed with a host-held HMAC (ADR 0011). |

## Unconfined vs sandboxed adapters

**`local-process` and bare `acp-v1` peers (policy v1) are unconfined same-user host processes on every supported OS.** For those adapters, `read-only`, `network: false`
and `credentialAccess: false` deny VLD authority and inherited environment values;
they do **not** stop the executable from using whatever files, credentials and
network access the invoking OS user already has. A process working directory is not a
sandbox, so policy v1 permanently denies them VLD workspace writes.

**`sandboxed-cli`, `sandboxed-acp` and `delivery-policy` v2 verifiers run through
`factory/lib/sandbox/` (ADR 0011):**

| Backend | Confinement class | Mechanism |
| --- | --- | --- |
| `oci` | `os-container` | Docker/Podman with `--network=none`, `--read-only`, `--cap-drop=ALL`, `no-new-privileges`, `seccomp-default.json`, and a single workspace bind mount. Rootless mode is detected, not assumed (see below). |
| `bwrap` | `os-namespace` | Linux Bubblewrap (`--unshare-all --die-with-parent`), empty `tmpfs` over home/credential paths, read-only system mounts, scoped workspace mount. |
| `linux-ns` | `os-namespace` | Linux `unshare` user + network + mount + PID namespaces (own `/proc`; a timeout kills the whole namespace), isolated unconfigured loopback, `tmpfs`-masked home/temp/credential paths, `ro`/`rw` workspace bind, scrubbed env, and Node `--permission` defense-in-depth. |
| `darwin-seatbelt` | `os-seatbelt` | macOS `sandbox-exec` deny-default profile blocking network egress, credential reads, and writes outside the workspace. |
| `node-permission` | `runtime-permission` | Portable Node >=22 `--permission` boundary restricting filesystem read/write paths and denying child spawns, workers, and outbound TCP/UDP/DNS via preload guard. Node's permission model is not inherited by children, so a run that must spawn processes (`allowChildProcess`, e.g. `sandboxed-agent`) refuses this backend and needs an OS backend. |

**`oci` rootless vs rootful.** Preflight asks the engine whether it is rootless
(Podman `Host.Security.Rootless`, Docker `name=rootless` in `SecurityOptions`) and
records `rootless`, `daemonMode` (`rootless`/`rootful`/`unknown`) and
`containerUser` on the backend in `vld sandbox probe`, with the mode spelled out
in its `detail`. A rootless engine runs as-is (container root maps to the invoking
user). A rootful engine — typically Docker with the user in the `docker` group — or
one whose mode cannot be determined runs the container with `--user <uid>:<gid>`
of the invoking user, so the confined process is never root inside the container
and workspace writes keep the invoking user's ownership. This does not make a
rootful engine equivalent to a rootless one: its daemon still runs as host root, so
a container-runtime escape lands as root, and membership of the `docker` group is
itself root-equivalent on the host. `auto` selection already prefers every other
OS backend over `oci`; request `oci` on a rootful engine only knowingly. The
sandbox receipt records `backend` and `confinementClass`, not the daemon mode;
consult the probe output for it.

Every sandboxed run records its exact `backend` and `confinementClass` in a
`sandboxReceipt` binding the policy digest, before/after workspace tree digests,
redacted output digest, and resource-claim check.

Receipts carry a SHA-256 `receiptDigest` (detects accidental edits) and a
`receiptMac`: HMAC-SHA256 over the canonical receipt body under a 32-byte host key.
The evidence ledger's head checkpoint (`.vld/evidence/evidence.head.json`) carries
the same kind of MAC over its entry count and head hash. The key lives outside every
project and workspace, in the invoking user's state directory (`$VLD_STATE_DIR`,
else `$XDG_STATE_HOME/vld` or `~/.local/state/vld`, `%LOCALAPPDATA%\vld` on
Windows) as `host-key`, mode 0600 in a 0700 directory; symlinked or
group/other-readable key paths are refused. The key itself is never written into a
packet, receipt, log or evidence entry; only the MAC and a short key id are.

What this protects against, honestly:

- **It does stop** a sandboxed agent or any other workspace writer that cannot read
  the host user's state directory from forging a receipt (for example turning a
  `node-permission`/`network: true`/`failed` run into `linux-ns`/`network: false`/
  `completed`) or from rewriting the ledger and recomputing its checkpoint. OS
  backends mask the home directory; `node-permission` restricts reads to the workspace.
- **It does not stop** the same OS user. An unconfined adapter, or a process that
  escapes its sandbox as the same user, can read the key and forge MACs. It is a
  MAC, not a signature: only the host that holds the key can verify it, so a
  receipt or ledger copied to another machine fails verification there.
- **It does not stop rollback**: restoring an older genuine checkpoint together
  with a matching truncation of the ledger still verifies. Anchor `headHash`
  somewhere the agent cannot write (a commit, a CI artifact) when that matters.

`verifySandboxReceipt` requires a valid MAC by default (`requireMac: true`).
Schema 1 receipts from earlier versions carry no MAC; they verify only when a caller
passes `requireMac: false`, and the result is reported as `legacyUnkeyed: true`.
Schema 2 receipts and head checkpoints without a valid MAC always fail.

Host-side Git on an agent-written worktree (status, add, commit, diff) never
follows the worktree's own `.git` link: the Git directory is resolved from the
host repository's worktree registry and exec-capable settings (`core.fsmonitor`,
hooks, `core.sshCommand`, signing) are overridden on the command line. A run that
rewrites its `.git` link fails with `WORKTREE_GIT_TAMPERED`.

`vld build` enforces the packet's `enforcement/gates.mjs` by default; `--no-gates`
is an explicit, recorded opt-out. The repair loop's wall-clock budget and package
cost ceiling bound each attempt, not just the gaps between them: every repair and
re-verify run gets the remaining time as its duration limit and an abort signal,
and an attempt that ends past either ceiling halts as `budget-exhausted` or
`cost-ceiling` even if its verification passed. Agent transcripts are harvested
from the worktree by copying only the expected per-run regular files (no symlinks,
hardlinks or special files, size-capped) into the host project's `.vld/`. Run `vld sandbox probe` to inspect
available backends on the current host and `vld sandbox conformance` to execute all
eight live denial probes.

## How the boundary is enforced

- `vld experimental <command> …` is the documented spelling. It dispatches to the
  same handlers.
- The bare spelling (`vld runtime …`, `vld build …`, `vld sandbox …`) also works and
  prints a note identifying the command as part of the experimental runtime rather
  than the deterministic compiler.
- `factory/test/core-boundary.test.mjs` fails if any compiler module imports a
  runtime, sandbox, repair, or build module directly or transitively.
- `factory/test/sandbox.test.mjs` executes the eight-probe conformance harness
  against the active sandbox backend on every CI run.

## Planned split

The intended packaging remains `@vld/core` (plan, compile, verify, change, mcp) with
a frozen zero-dependency API, and `@vld/runtime` for missions, worktrees, sandboxed
adapters, repair, `build`, and Studio.
