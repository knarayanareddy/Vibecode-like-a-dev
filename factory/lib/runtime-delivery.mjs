/**
 * M5 candidate, deterministic integration verification, independent approval and
 * queue host. It has no project-command runner, push, local merge, forge or PR
 * adapter. All lifecycle records are appended by runtime.mjs, never by a caller.
 */

import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { DELIVERY_POLICY_V2_SCHEMA_VERSION, loadDeliveryPolicy } from './delivery-policy.mjs';
import { digest, ensureProjectDir, extensionError, ID_PATTERN } from './extension-utils.mjs';
import { trustedWorktreeGitDir, worktreeGit } from './safe-git.mjs';
import { readMission } from './missions.mjs';
import {
  approveRuntimeCandidate,
  queueRuntimeCandidate,
  recordRuntimeReview,
  recordRuntimeVerification,
  runtimeStatus,
  submitRuntimeCandidate
} from './runtime.mjs';
import {
  normalizeModelId,
  requiresHumanReview,
  REVIEW_SCHEMA_VERSION,
  validateReviewReport
} from './review.mjs';
import { checkResourceClaims, runSandboxed, workspaceTreeDigest } from './sandbox/index.mjs';
import { runtimeWorkspaceAllocation, withRuntimeIntegrationWorkspace, withRuntimeIntegrationWorkspaceAsync } from './workspaces.mjs';
import { verifyPacket } from './verify.mjs';

const COMMIT = /^[a-f0-9]{40}$/;

function git(directory, args, code) {
  try {
    return execFileSync('git', ['-C', directory, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch (error) {
    throw extensionError(`candidate Git identity could not be verified`, code);
  }
}

function gitSucceeds(directory, args) {
  try {
    execFileSync('git', ['-C', directory, ...args], { stdio: ['ignore', 'ignore', 'ignore'] });
    return true;
  } catch {
    return false;
  }
}

function now() {
  return new Date().toISOString();
}

function packageFor(status, packageId, expected) {
  const workPackage = status.packages.find((entry) => entry.id === packageId);
  if (!workPackage) throw extensionError(`runtime mission has no work package "${packageId}"`, 'UNKNOWN_WORK_PACKAGE');
  if (expected && workPackage.state !== expected) throw extensionError(`work package "${packageId}" must be ${expected}, not ${workPackage.state}`, 'RUNTIME_DELIVERY_STATE');
  return workPackage;
}

function candidateFor(status, packageId, candidateId = null) {
  const candidates = (status.delivery ?? []).filter((entry) => entry.packageId === packageId && entry.candidate).map((entry) => entry.candidate);
  const candidate = candidateId ? candidates.find((entry) => entry.id === candidateId) : candidates.at(-1);
  if (!candidate) throw extensionError('runtime package has no frozen candidate receipt', 'RUNTIME_CANDIDATE_NOT_FOUND');
  return candidate;
}

function verificationFor(status, packageId, candidateId) {
  return (status.delivery ?? []).filter((entry) => entry.packageId === packageId && entry.verification?.candidateId === candidateId).map((entry) => entry.verification).at(-1) ?? null;
}

function approvalFor(status, packageId, candidateId) {
  return (status.delivery ?? []).filter((entry) => entry.packageId === packageId && entry.approval?.candidateId === candidateId).map((entry) => entry.approval).at(-1) ?? null;
}

function reviewsFor(status, packageId, candidateId) {
  return (status.delivery ?? [])
    .filter((entry) => entry.packageId === packageId && entry.review?.candidateId === candidateId)
    .map((entry) => ({ sequence: entry.sequence, review: entry.review }));
}

function packetSpecFor(mission, projectDir) {
  const specFile = path.join(projectDir, mission.packet.path, 'spec.json');
  const specText = readFileSync(specFile, 'utf8');
  return { specText, spec: JSON.parse(specText) };
}

function outputReceipt({ summary }) {
  const redacted = String(summary).replace(/[\r\n\0]/g, ' ').slice(0, 500);
  return { digest: digest(redacted), bytes: Buffer.byteLength(redacted), summary: redacted };
}

function packetCheck(worktree, mission, candidate) {
  const packet = path.join(worktree, mission.packet.path);
  let report;
  let actualDigest = null;
  try {
    report = verifyPacket(packet, { strict: false });
    actualDigest = digest(readFileSync(path.join(packet, 'spec.json'), 'utf8'));
  } catch {
    report = { ok: false, errors: ['packet verifier could not read the integration packet'] };
  }
  const passed = Boolean(report.ok) && actualDigest === candidate.packetDigest;
  const summary = passed
    ? 'frozen packet verifies in the integration worktree'
    : actualDigest !== candidate.packetDigest
      ? 'integration packet digest differs from the frozen candidate tuple'
      : `packet verification failed with ${Math.min(report.errors?.length ?? 1, 9)} finding(s)`;
  const output = outputReceipt({ passed, summary });
  return { id: 'vld-packet', kind: 'vld-packet', passed, output };
}

function requirePolicyTuple(policy, candidate) {
  if (policy.digest !== candidate.policyDigest) throw extensionError('delivery policy digest differs from the frozen candidate policy', 'STALE_DELIVERY_POLICY');
}

/** Freeze the exact branch-head candidate from an active changes-ready package. */
export function submitRuntimeDeliveryCandidate({ missionFile, packageId, candidateSha, policyFile, leaseToken, adapterRunId = null, projectDir = '.' } = {}) {
  const policy = loadDeliveryPolicy(policyFile, { projectDir });
  const status = runtimeStatus({ missionFile, projectDir });
  const workPackage = packageFor(status, packageId, 'changes_ready');
  if (!workPackage.run || !workPackage.lease) throw extensionError('candidate submission requires a live package lease', 'RUNTIME_CANDIDATE_STATE');
  if (!COMMIT.test(String(candidateSha ?? ''))) throw extensionError('candidate SHA must be a full lowercase Git commit', 'INVALID_CANDIDATE_SHA');
  const isV2 = policy.policy.schemaVersion === DELIVERY_POLICY_V2_SCHEMA_VERSION;
  let linkedRun = null;
  if (adapterRunId !== null) {
    if (!ID_PATTERN.test(String(adapterRunId))) throw extensionError('adapter run id is invalid', 'INVALID_CANDIDATE');
    linkedRun = (status.agentRuns ?? []).find((entry) => entry.id === adapterRunId && entry.packageId === packageId);
    if (!linkedRun || linkedRun.outcome !== 'completed') throw extensionError('candidate adapter run is not a completed receipt for this package', 'INVALID_CANDIDATE');
  } else if (isV2 && policy.policy.verification.requireSandboxReceipt === true) {
    throw extensionError('v2 delivery policy requires an adapterRunId backed by a verified sandbox receipt', 'SANDBOX_RECEIPT_REQUIRED');
  }
  const workspace = runtimeWorkspaceAllocation({ missionFile, packageId, projectDir });
  // The package worktree is agent-writable; host Git there must not follow its `.git`
  // link into agent-authored config (core.fsmonitor etc.). See safe-git.mjs.
  const trustedDir = (() => {
    try {
      return trustedWorktreeGitDir(ensureProjectDir(projectDir), workspace.worktree);
    } catch (error) {
      throw extensionError(`candidate workspace Git identity could not be verified: ${error.message}`, 'INVALID_CANDIDATE_SHA');
    }
  })();
  const wtGit = (args, code) => {
    try {
      return worktreeGit(workspace.worktree, trustedDir, args);
    } catch (error) {
      if (error?.code === 'WORKTREE_GIT_TAMPERED') throw error;
      throw extensionError('candidate Git identity could not be verified', code);
    }
  };
  const wtGitSucceeds = (args) => {
    try {
      worktreeGit(workspace.worktree, trustedDir, args, { stdio: ['ignore', 'ignore', 'ignore'] });
      return true;
    } catch (error) {
      if (error?.code === 'WORKTREE_GIT_TAMPERED') throw error;
      return false;
    }
  };
  const tip = wtGit(['rev-parse', '--verify', 'HEAD^{commit}'], 'INVALID_CANDIDATE_SHA');
  if (tip !== candidateSha) throw extensionError('candidate SHA must equal the current allocated workspace branch HEAD', 'CANDIDATE_NOT_BRANCH_HEAD');
  if (wtGit(['status', '--porcelain'], 'CANDIDATE_WORKSPACE_DIRTY')) throw extensionError('candidate workspace must be clean before submission', 'CANDIDATE_WORKSPACE_DIRTY');
  if (!wtGitSucceeds(['merge-base', '--is-ancestor', workspace.baseCommit, candidateSha])) throw extensionError('candidate SHA is not descended from its frozen workspace base', 'CANDIDATE_BASE_MISMATCH');
  if (!wtGitSucceeds(['merge-base', '--is-ancestor', candidateSha, workspace.branch])) throw extensionError('candidate SHA is not reachable from the allocated package branch', 'CANDIDATE_BRANCH_MISMATCH');
  const loaded = readMission(missionFile, { projectDir });
  if (isV2) {
    if (policy.policy.verification.requireSandboxReceipt === true) {
      const sbx = linkedRun?.sandbox;
      if (!sbx || sbx.mode !== 'write-workspace') {
        throw extensionError('candidate adapter run does not carry a write-workspace sandbox receipt', 'SANDBOX_RECEIPT_REQUIRED');
      }
      if (policy.policy.verification.requireOsSandbox === true && sbx.confinementClass === 'runtime-permission') {
        throw extensionError('v2 delivery policy requires an OS-level sandbox receipt (oci, bwrap, linux-ns or darwin-seatbelt)', 'SANDBOX_RECEIPT_INSUFFICIENT');
      }
      const currentTree = workspaceTreeDigest(workspace.worktree);
      const repairedReceiptDigest = policy.policy.verification.repairSandboxReceiptDigest;
      const repairedWorkspaceDigest = policy.policy.verification.repairWorkspaceDigestAfter;
      if (repairedReceiptDigest || repairedWorkspaceDigest) {
        if (!repairedReceiptDigest || !repairedWorkspaceDigest) {
          throw extensionError('repaired delivery policy must bind both the repair receipt digest and repaired workspace digest', 'SANDBOX_RECEIPT_REQUIRED');
        }
        if (currentTree !== repairedWorkspaceDigest) {
          throw extensionError('candidate workspace tree was modified outside the attested repair sandbox run', 'SANDBOX_RECEIPT_MISMATCH');
        }
      } else if (currentTree !== sbx.workspaceDigestAfter) {
        throw extensionError('candidate workspace tree was modified outside the attested sandbox run', 'SANDBOX_RECEIPT_MISMATCH');
      }
    }
    if (policy.policy.verification.enforceResourceClaims !== false) {
      const missionPkg = loaded.mission.workPackages.find((p) => p.id === packageId);
      const diffOut = wtGit(['diff', '--no-ext-diff', '--name-only', `${workspace.baseCommit}..${candidateSha}`], 'CANDIDATE_DIFF_FAILED');
      const changedFiles = diffOut.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
      const claimCheck = checkResourceClaims(changedFiles, missionPkg?.resourceClaims?.paths ?? []);
      if (!claimCheck.ok) {
        throw extensionError(`candidate modifies path(s) outside package resourceClaims: ${claimCheck.violations.join(', ')}`, 'CANDIDATE_RESOURCE_CLAIM_VIOLATION');
      }
    }
  }
  const transcriptRun = linkedRun
    ?? (status.agentRuns ?? []).filter((entry) => entry.packageId === packageId && entry.outcome === 'completed').at(-1)
    ?? null;
  const candidate = {
    id: `candidate-${randomUUID()}`,
    missionId: loaded.mission.id,
    packageId,
    candidateSha,
    baseSha: workspace.baseCommit,
    targetRef: loaded.mission.target.ref,
    targetSha: loaded.mission.target.commit,
    packetDigest: loaded.mission.packet.digest,
    policyDigest: policy.digest,
    adapterRunId,
    transcriptDigest: transcriptRun?.transcriptDigest ?? null,
    implementerModelId: linkedRun?.modelId ?? transcriptRun?.modelId ?? null,
    // Roadmap 4.3: every candidate carries a verifiable provenance block —
    // which model produced it, the prompt hash over its model requests, the
    // tool-call transcript digest and the token/cost ledger for the run.
    provenance: {
      modelId: (linkedRun ?? transcriptRun)?.modelId ?? null,
      promptHash: (linkedRun ?? transcriptRun)?.promptHash ?? null,
      transcriptDigest: (linkedRun ?? transcriptRun)?.transcriptDigest ?? null,
      usage: (linkedRun ?? transcriptRun)?.usage ?? null
    },
    generatedAt: now()
  };
  return submitRuntimeCandidate({
    missionFile,
    projectDir,
    packageId,
    runId: workPackage.run.id,
    leaseToken,
    actor: { role: 'implementer', id: workPackage.run.holderId },
    candidate
  });
}

/** Verify an exact candidate via a disposable detached local integration worktree. */
export function verifyRuntimeDeliveryCandidate({ missionFile, packageId, policyFile, projectDir = '.' } = {}) {
  const policy = loadDeliveryPolicy(policyFile, { projectDir });
  const status = runtimeStatus({ missionFile, projectDir });
  packageFor(status, packageId, 'verifying');
  const candidate = candidateFor(status, packageId);
  requirePolicyTuple(policy, candidate);
  const loaded = readMission(missionFile, { projectDir });
  let verification;
  if (loaded.mission.target.commit !== candidate.targetSha || loaded.mission.packet.digest !== candidate.packetDigest) {
    verification = {
      id: `verification-${randomUUID()}`,
      candidateId: candidate.id,
      candidateSha: candidate.candidateSha,
      targetSha: candidate.targetSha,
      policyDigest: candidate.policyDigest,
      integrationTree: candidate.targetSha,
      outcome: 'invalidated',
      generatedAt: now(),
      checks: [{ id: 'vld-packet', kind: 'vld-packet', passed: false, output: outputReceipt({ passed: false, summary: 'frozen mission target or packet authority changed before integration' }) }]
    };
  } else {
    const integration = withRuntimeIntegrationWorkspace({
      missionFile,
      projectDir,
      packageId,
      candidateSha: candidate.candidateSha,
      callback: ({ worktree, mission }) => packetCheck(worktree, mission, candidate)
    });
    if (!integration.integrated) {
      verification = {
        id: `verification-${randomUUID()}`,
        candidateId: candidate.id,
        candidateSha: candidate.candidateSha,
        targetSha: candidate.targetSha,
        policyDigest: candidate.policyDigest,
        integrationTree: candidate.targetSha,
        outcome: 'conflict',
        generatedAt: now(),
        checks: [{ id: 'vld-packet', kind: 'vld-packet', passed: false, output: outputReceipt({ passed: false, summary: 'candidate could not be integrated cleanly at the frozen target' }) }]
      };
    } else {
      const check = integration.result;
      verification = {
        id: `verification-${randomUUID()}`,
        candidateId: candidate.id,
        candidateSha: candidate.candidateSha,
        targetSha: candidate.targetSha,
        policyDigest: candidate.policyDigest,
        integrationTree: integration.integrationTree,
        outcome: check.passed ? 'passed' : 'failed',
        generatedAt: now(),
        checks: [check]
      };
    }
  }
  return recordRuntimeVerification({ missionFile, projectDir, packageId, verification });
}

/**
 * Verify a candidate under either v1 (packet-only) or v2 (packet + drift guard +
 * sandboxed gates + sandboxed declared verifier commands + resource claims).
 */
export async function verifyRuntimeDeliveryCandidateAsync({ missionFile, packageId, policyFile, projectDir = '.' } = {}) {
  const policy = loadDeliveryPolicy(policyFile, { projectDir });
  if (policy.policy.schemaVersion !== DELIVERY_POLICY_V2_SCHEMA_VERSION) {
    return verifyRuntimeDeliveryCandidate({ missionFile, packageId, policyFile, projectDir });
  }
  const status = runtimeStatus({ missionFile, projectDir });
  packageFor(status, packageId, 'verifying');
  const candidate = candidateFor(status, packageId);
  requirePolicyTuple(policy, candidate);
  const loaded = readMission(missionFile, { projectDir });
  const verCfg = policy.policy.verification;
  const backend = verCfg.sandboxBackend ?? 'auto';

  if (loaded.mission.target.commit !== candidate.targetSha || loaded.mission.packet.digest !== candidate.packetDigest) {
    return recordRuntimeVerification({
      missionFile,
      projectDir,
      packageId,
      verification: {
        id: `verification-${randomUUID()}`,
        candidateId: candidate.id,
        candidateSha: candidate.candidateSha,
        targetSha: candidate.targetSha,
        policyDigest: candidate.policyDigest,
        integrationTree: candidate.targetSha,
        outcome: 'invalidated',
        generatedAt: now(),
        checks: [{ id: 'vld-packet', kind: 'vld-packet', passed: false, output: outputReceipt({ summary: 'frozen mission target or packet authority changed before integration' }) }]
      }
    });
  }

  const integration = await withRuntimeIntegrationWorkspaceAsync({
    missionFile,
    projectDir,
    packageId,
    candidateSha: candidate.candidateSha,
    callback: async ({ worktree, mission, workPackage }) => {
      const checks = [packetCheck(worktree, mission, candidate)];
      const packetDir = path.join(worktree, mission.packet.path);

      if (verCfg.enforceResourceClaims !== false) {
        const diffOut = git(worktree, ['diff', '--name-only', '--cached'], 'INTEGRATION_DIFF_FAILED');
        const changed = diffOut.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
        const claimRes = checkResourceClaims(changed, workPackage?.resourceClaims?.paths ?? []);
        checks.push({
          id: 'resource-claims',
          kind: 'resource-claims',
          passed: claimRes.ok,
          output: outputReceipt({
            summary: claimRes.ok
              ? `all ${changed.length} integrated file(s) fall within package resourceClaims`
              : `resourceClaims violated by ${claimRes.violations.length} file(s)`
          })
        });
      }

      if (verCfg.verifyDriftGuard) {
        const specCheckFile = path.join(packetDir, 'spec-check.mjs');
        if (existsSync(specCheckFile)) {
          const run = await runSandboxed({
            executable: process.execPath,
            args: [specCheckFile, '--repo', worktree, '--strict', '--require-assertions'],
            workspace: worktree,
            mode: 'read-only',
            network: false,
            backend,
            requireOs: Boolean(verCfg.requireOsSandbox),
            policyDigest: policy.digest,
            limits: { durationMs: 30_000, outputBytes: 131_072 }
          });
          checks.push({
            id: 'vld-drift-guard',
            kind: 'vld-drift-guard',
            passed: run.ok,
            sandboxReceiptDigest: run.receipt.receiptDigest,
            output: outputReceipt({ summary: run.ok ? 'spec-check strict verification passed in read-only sandbox' : `spec-check failed (${run.outcome})` })
          });
        }
      }

      if (verCfg.verifyGates) {
        const gatesFile = path.join(packetDir, 'enforcement', 'gates.mjs');
        if (existsSync(gatesFile)) {
          const run = await runSandboxed({
            executable: process.execPath,
            args: [gatesFile, '--repo', worktree, '--strict'],
            workspace: worktree,
            mode: 'read-only',
            network: false,
            backend,
            requireOs: Boolean(verCfg.requireOsSandbox),
            policyDigest: policy.digest,
            limits: { durationMs: 30_000, outputBytes: 131_072 }
          });
          checks.push({
            id: 'vld-gates',
            kind: 'vld-gates',
            passed: run.ok,
            sandboxReceiptDigest: run.receipt.receiptDigest,
            output: outputReceipt({ summary: run.ok ? 'gate runner passed in read-only sandbox' : `gate runner failed (${run.outcome})` })
          });
        }
      }

      for (const cmd of verCfg.commands ?? []) {
        const run = await runSandboxed({
          executable: cmd.executable,
          args: cmd.args,
          workspace: worktree,
          mode: 'read-only',
          network: false,
          allowChildProcess: Boolean(cmd.allowChildProcess),
          extraReadPaths: cmd.extraReadPaths ?? [],
          backend,
          requireOs: Boolean(verCfg.requireOsSandbox),
          policyDigest: policy.digest,
          limits: { durationMs: cmd.timeoutMs ?? 60_000, outputBytes: 262_144 }
        });
        checks.push({
          id: cmd.id,
          kind: 'sandboxed-command',
          passed: run.ok,
          sandboxReceiptDigest: run.receipt.receiptDigest,
          output: outputReceipt({ summary: run.ok ? `sandboxed check ${cmd.id} passed (${run.backend})` : `sandboxed check ${cmd.id} ${run.outcome} (${run.backend})` })
        });
      }
      return checks;
    }
  });

  if (!integration.integrated) {
    return recordRuntimeVerification({
      missionFile,
      projectDir,
      packageId,
      verification: {
        id: `verification-${randomUUID()}`,
        candidateId: candidate.id,
        candidateSha: candidate.candidateSha,
        targetSha: candidate.targetSha,
        policyDigest: candidate.policyDigest,
        integrationTree: candidate.targetSha,
        outcome: 'conflict',
        generatedAt: now(),
        checks: [{ id: 'vld-packet', kind: 'vld-packet', passed: false, output: outputReceipt({ summary: 'candidate could not be integrated cleanly at the frozen target' }) }]
      }
    });
  }

  const checks = integration.result;
  return recordRuntimeVerification({
    missionFile,
    projectDir,
    packageId,
    verification: {
      id: `verification-${randomUUID()}`,
      candidateId: candidate.id,
      candidateSha: candidate.candidateSha,
      targetSha: candidate.targetSha,
      policyDigest: candidate.policyDigest,
      integrationTree: integration.integrationTree,
      outcome: checks.every((c) => c.passed) ? 'passed' : 'failed',
      generatedAt: now(),
      checks
    }
  });
}

/**
 * Record one independent review of an exact frozen candidate (roadmap P3.5).
 *
 * The review follows the ADR-0012 review protocol: six mandatory categories
 * with requirement-cited findings, session isolation, and no self-review. The
 * reviewer must run on a different provider+model than the implementer model
 * recorded in the candidate; the verdict comes from the report, never
 * negotiated; high or critical findings block the queue, and escalation
 * packets (tier >= 2 or money/regulated/destructiveWrites) need human
 * sign-off recorded with or after the review.
 */
export function recordRuntimeDeliveryReview({
  missionFile,
  packageId,
  candidateId,
  policyFile,
  reviewerModelId,
  reviewerKind = 'agent',
  categories,
  verdict,
  humanSignoff = null,
  testWeakeningJustified = false,
  riskDigest = null,
  actor,
  projectDir = '.'
} = {}) {
  const policy = loadDeliveryPolicy(policyFile, { projectDir });
  const status = runtimeStatus({ missionFile, projectDir });
  const workPackage = packageFor(status, packageId);
  if (workPackage.state !== 'in_review' && workPackage.state !== 'approved') {
    throw extensionError(`review requires a package in review or approved, not ${workPackage.state}`, 'RUNTIME_REVIEW_STATE');
  }
  const candidate = candidateFor(status, packageId, candidateId);
  requirePolicyTuple(policy, candidate);
  const normalizedReviewer = normalizeModelId(reviewerModelId);
  if (!normalizedReviewer) throw extensionError('review requires a reviewer provider:model id', 'INVALID_REVIEW_MODEL');
  const implementerModelId = candidate.implementerModelId ?? null;
  if (implementerModelId && normalizedReviewer === normalizeModelId(implementerModelId)) {
    throw extensionError(`reviewer model "${normalizedReviewer}" must differ from the implementer model recorded in the candidate`, 'SELF_REVIEW_FORBIDDEN');
  }
  const loaded = readMission(missionFile, { projectDir });
  const { specText, spec } = packetSpecFor(loaded.mission, projectDir);
  if (digest(specText) !== candidate.packetDigest) throw extensionError('review packet digest differs from the frozen candidate packet', 'STALE_CANDIDATE');
  const requirementIds = (spec.requirements ?? []).map((requirement) => requirement.id);
  const escalation = requiresHumanReview(spec);
  const reviewerId = String(actor?.id ?? '').trim();
  if (!actor || typeof actor !== 'object' || actor.role !== 'reviewer' || !ID_PATTERN.test(reviewerId)) {
    throw extensionError('runtime review actor must be a reviewer with a valid id', 'INVALID_RUNTIME_ACTOR');
  }
  const report = {
    schemaVersion: REVIEW_SCHEMA_VERSION,
    reviewerId,
    reviewerKind,
    authorId: workPackage.run?.holderId ?? null,
    sessionIsolated: true,
    verdict,
    categories,
    ...(humanSignoff ? { humanSignoff } : {}),
    ...(testWeakeningJustified ? { testWeakeningJustified: true } : {})
  };
  const checked = validateReviewReport(report, {
    knownRequirements: requirementIds,
    authorId: report.authorId,
    requireHumanEscalation: escalation.required
  });
  if (!checked.ok) {
    throw extensionError(`review report rejected:\n${checked.errors.map((e) => `- ${e}`).join('\n')}`, 'INVALID_REVIEW_REPORT');
  }
  const review = {
    id: `review-${randomUUID()}`,
    candidateId: candidate.id,
    candidateSha: candidate.candidateSha,
    targetSha: candidate.targetSha,
    policyDigest: candidate.policyDigest,
    reviewerId,
    reviewerKind,
    reviewerModelId: normalizedReviewer,
    implementerModelId,
    requiresHumanSignoff: escalation.required,
    verdict,
    categories,
    blockingFindings: checked.blockingFindings,
    humanSignoff: humanSignoff ?? null,
    riskDigest: riskDigest ?? null,
    reviewedAt: now()
  };
  return recordRuntimeReview({ missionFile, projectDir, packageId, review, actor });
}

/** Record an independent human/local reviewer approval for an exact tuple. */
export function approveRuntimeDeliveryCandidate({ missionFile, packageId, candidateId, policyFile, actor, reason, projectDir = '.' } = {}) {
  const policy = loadDeliveryPolicy(policyFile, { projectDir });
  const status = runtimeStatus({ missionFile, projectDir });
  packageFor(status, packageId, 'in_review');
  const candidate = candidateFor(status, packageId, candidateId);
  requirePolicyTuple(policy, candidate);
  const verification = verificationFor(status, packageId, candidate.id);
  if (!verification || verification.outcome !== 'passed') throw extensionError('approval requires a passed frozen candidate verification', 'RUNTIME_APPROVAL_STATE');
  const loaded = readMission(missionFile, { projectDir });
  if (loaded.mission.target.commit !== candidate.targetSha || loaded.mission.packet.digest !== candidate.packetDigest) throw extensionError('candidate approval is invalid because target or packet authority changed', 'STALE_CANDIDATE');
  const approval = {
    id: `approval-${randomUUID()}`,
    candidateId: candidate.id,
    candidateSha: candidate.candidateSha,
    targetSha: candidate.targetSha,
    policyDigest: candidate.policyDigest,
    reviewerId: actor?.id,
    approvedAt: now(),
    reason
  };
  return approveRuntimeCandidate({ missionFile, projectDir, packageId, approval, actor });
}

/** Queue an approved tuple after re-reading its target/packet authority. */
export function queueRuntimeDeliveryCandidate({ missionFile, packageId, candidateId, policyFile, actor, projectDir = '.' } = {}) {
  const policy = loadDeliveryPolicy(policyFile, { projectDir });
  const status = runtimeStatus({ missionFile, projectDir });
  packageFor(status, packageId, 'approved');
  const candidate = candidateFor(status, packageId, candidateId);
  requirePolicyTuple(policy, candidate);
  if (!approvalFor(status, packageId, candidate.id)) throw extensionError('queue requires an independent approval receipt', 'RUNTIME_QUEUE_STATE');
  const loaded = readMission(missionFile, { projectDir });
  if (loaded.mission.target.commit !== candidate.targetSha || loaded.mission.packet.digest !== candidate.packetDigest) throw extensionError('candidate queue is invalid because target or packet authority changed', 'STALE_CANDIDATE');
  // P3.5 review gates: high or critical findings block the queue outright at
  // every tier, and escalation packets (tier >= 2 or money/regulated/
  // destructiveWrites) need an independent review with a human sign-off
  // recorded with or after it before they may queue.
  const reviews = reviewsFor(status, packageId, candidate.id);
  const latestReview = reviews.at(-1) ?? null;
  const { spec } = packetSpecFor(loaded.mission, projectDir);
  const signoffRequired = latestReview ? latestReview.review.requiresHumanSignoff : requiresHumanReview(spec).required;
  if (signoffRequired && reviews.length === 0) {
    throw extensionError('this packet requires an independent review of the frozen candidate before queue', 'REVIEW_REQUIRED');
  }
  const blockingCount = reviews.reduce((sum, entry) => sum + (entry.review.blockingFindings ?? 0), 0);
  if (blockingCount > 0) {
    throw extensionError(`queue is blocked by ${blockingCount} high or critical review finding(s)`, 'REVIEW_FINDINGS_BLOCK');
  }
  if (signoffRequired && latestReview) {
    const approvalEntry = (status.delivery ?? []).filter((entry) => entry.packageId === packageId && entry.approval?.candidateId === candidate.id).at(-1);
    const approvedAfterReview = Boolean(approvalEntry) && approvalEntry.sequence > latestReview.sequence;
    // Own-property read: a polluted Object.prototype must never satisfy sign-off.
    const signedWithReview = Object.hasOwn(latestReview.review, 'humanSignoff') && Boolean(latestReview.review.humanSignoff);
    if (!approvedAfterReview && !signedWithReview) {
      throw extensionError('this packet requires human sign-off recorded with or after the independent review', 'HUMAN_SIGNOFF_REQUIRED');
    }
  }
  const queue = {
    id: `queue-${randomUUID()}`,
    candidateId: candidate.id,
    candidateSha: candidate.candidateSha,
    targetSha: candidate.targetSha,
    policyDigest: candidate.policyDigest,
    queuedAt: now()
  };
  return queueRuntimeCandidate({ missionFile, projectDir, packageId, queue, actor });
}

/** Return only Runtime-derived candidate/verification/review/queue receipts. */
export function runtimeDeliveryStatus({ missionFile, projectDir = '.' } = {}) {
  const status = runtimeStatus({ missionFile, projectDir });
  return { ok: status.ok, runtime: status.runtime, mission: status.mission, packages: status.packages, delivery: status.delivery ?? [], warnings: status.warnings };
}
