import type { PathNormalizer } from "#src/path/path-normalizer";
import { SkillFiles, type SkillLocation } from "#src/path/skill-files";
import type { ScopedPermissionResolver } from "#src/policy/permission-resolver";
import { pickMostRestrictive } from "#src/policy/restrictiveness";
import { buildSkillPathAskPayload } from "#src/presentation/skill-ask-payload";
import { toRecord } from "#src/value-guards";
import type { GateDescriptor } from "./descriptor";
import { accessFactsFromValue } from "./helpers";
import type { ToolCallContext } from "./types";

/**
 * Describe the check a `read` of a skill's file answers to: the skill's rule.
 *
 * Returns `null` when the gate does not apply: the tool is not `read`, or the
 * path belongs to no known skill.
 *
 * Constraint: the rule is resolved here, at the call, never carried from the
 * prompt that listed the skill, so a rule edited while the agent runs decides
 * the next read.
 *
 * Constraint: when the path belongs to several skills the most restrictive
 * rule decides, so a link in one skill to another's file loosens neither rule.
 */
export function describeSkillReadGate(
  tcc: ToolCallContext,
  resolver: ScopedPermissionResolver,
  normalizer: PathNormalizer,
  getActiveSkillEntries: () => readonly SkillLocation[],
): GateDescriptor | null {
  if (tcc.toolName !== "read") {
    return null;
  }

  const inputRecord = toRecord(tcc.input);
  const path = typeof inputRecord.path === "string" ? inputRecord.path : "";
  if (!path) {
    return null;
  }

  const verdicts = new SkillFiles(normalizer, getActiveSkillEntries())
    .ownersOf(normalizer.forToolPath("read", path))
    .map((name) => ({
      name,
      check: resolver.resolve({
        kind: "tool",
        surface: "skill",
        input: { name },
        agentName: tcc.agentName ?? undefined,
      }),
    }));
  const worst = pickMostRestrictive(verdicts.map(({ check }) => check));
  const decisive = verdicts.find(({ check }) => check === worst);
  if (!decisive) {
    return null;
  }

  const { name: skillName, check } = decisive;
  const payload = buildSkillPathAskPayload(skillName, path, tcc.agentName);

  return {
    surface: "skill",
    input: { name: skillName },
    payload,
    promptDetails: {
      source: "skill_read",
      agentName: tcc.agentName,
      toolCallId: tcc.toolCallId,
      toolName: tcc.toolName,
      skillName,
      path,
      accessIntent: accessFactsFromValue("skill", skillName),
    },
    logContext: {
      source: "skill_read",
      toolCallId: tcc.toolCallId,
      skillName,
      agentName: tcc.agentName,
      path,
    },
    decision: {
      surface: "skill",
      value: skillName,
    },
    preCheck: check,
  };
}
