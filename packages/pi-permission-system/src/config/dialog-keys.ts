/**
 * The inline permission dialog's key bindings, and the defaults they start from.
 *
 * The action ids are the `permissionDialogKeys` config keys, so the config
 * surface and the decision model speak one vocabulary rather than two that a
 * translation layer has to keep in step.
 */

/**
 * The dialog's actions, named by what they do: five decisions, plus editing
 * the proposed pattern and saving it as a rule.
 *
 * Distinct from the character that selects one: a binding is configurable and
 * an identity is not, so a rebound dialog still does the same things.
 */
export type PromptAction =
  | "approve"
  | "approveSession"
  | "approveSessionBoth"
  | "deny"
  | "denyWithReason"
  | "editPattern"
  | "saveRule";

/**
 * The actions added after users had remapped the five decisions.
 *
 * Constraint: each yields its default character to an override of one of the
 * five, or of the other yielding action, and is then left unbound (reached with
 * ↑/↓), so no remap made before these actions existed is refused on upgrade,
 * and no remap binds two rows to one character.
 */
const YIELDING_ACTIONS = ["editPattern", "saveRule"] as const;

type YieldingAction = (typeof YIELDING_ACTIONS)[number];

/**
 * Every action's bound character: always set for the five decisions, and
 * absent for an edit or save action whose default an override took.
 */
export type DialogKeyBindings = Readonly<
  Record<Exclude<PromptAction, YieldingAction>, string> &
    Partial<Record<YieldingAction, string>>
>;

/** What a config file may say: any subset of the actions. */
export type DialogKeyOverrides = Partial<Record<PromptAction, string>>;

/** The config slice the resolver reads. */
export interface DialogKeysConfig {
  readonly permissionDialogKeys?: DialogKeyOverrides;
}

/** The bindings to use, and what had to be refused to arrive at them. */
export interface DialogKeyResolution {
  readonly keys: DialogKeyBindings;
  /** One sentence per refused override; empty when every one applied. */
  readonly issues: readonly string[];
}

/** The actions in the order a config's overrides are considered. */
const ACTION_ORDER: readonly PromptAction[] = [
  "approve",
  "approveSession",
  "approveSessionBoth",
  "deny",
  "denyWithReason",
  "editPattern",
  "saveRule",
];

/** The shipped bindings; the five decisions' are unchanged since the dialog was introduced. */
export const DEFAULT_DIALOG_KEYS: Readonly<Record<PromptAction, string>> = {
  approve: "y",
  approveSession: "s",
  approveSessionBoth: "b",
  deny: "n",
  denyWithReason: "r",
  editPattern: "e",
  saveRule: "p",
};

const LOWERCASE_LETTERS = "abcdefghijklmnopqrstuvwxyz";
const DIGITS = "0123456789";

/**
 * pi-tui's symbol keys, minus `+`.
 *
 * `+` separates a modifier from its key in a key identifier, and pi-tui below
 * 1.2.0, which the `>=1.0.0` peer range still admits, splits `"+"` into two
 * empty halves, so the binding matches nothing there.
 * Constraint: this module imports nothing from the SDK, so the roster is a
 * literal. A parity test in `test/config/dialog-keys.test.ts` derives it from
 * pi-tui's exported `Key` constant and fails if the two drift.
 */
const SYMBOLS = "`-=[]\\;',./!@#$%^&*()_|~{}:<>?";

/**
 * Every character a decision may be bound to.
 *
 * Uppercase is excluded deliberately rather than normalized: pi-tui lowercases
 * a key identifier, so a `"Y"` binding would answer to a lowercase `y` and
 * never to the keystroke the user asked for.
 */
export const BINDABLE_DIALOG_KEY_CHARACTERS: ReadonlySet<string> = new Set(
  Array.from(LOWERCASE_LETTERS + DIGITS + SYMBOLS),
);

/** Whether `value` is a single character the dialog can bind a decision to. */
export function isBindableDialogKey(value: string): boolean {
  return BINDABLE_DIALOG_KEY_CHARACTERS.has(value);
}

/**
 * The characters the dialog answers to before any decision does.
 *
 * `handleInput` maps these to navigation ahead of the decision table, so a
 * decision bound to one would simply never fire.
 */
export const RESERVED_DIALOG_KEYS: readonly string[] = ["j", "k"];

/**
 * The bindings a config asks for, reconciled against the defaults.
 *
 * Constraint: tolerant by design. An unusable, reserved, or colliding override
 * is refused and its decision keeps the shipped letter, so a mistyped hotkey
 * costs the user their remap and nothing else. The refusals come back as
 * sentences for the caller to surface; the permission policy never sees them.
 */
export function resolveDialogKeys(
  config: DialogKeysConfig,
): DialogKeyResolution {
  const overrides = config.permissionDialogKeys;
  const issues: string[] = [];
  const accepted = new Map<PromptAction, string>();

  for (const action of ACTION_ORDER) {
    const value = overrides?.[action];
    if (value === undefined) continue;
    if (!isBindableDialogKey(value)) {
      issues.push(
        refusal(
          action,
          value,
          "is not a bindable key. Use one lowercase letter, digit, or symbol",
        ),
      );
      continue;
    }
    if (RESERVED_DIALOG_KEYS.includes(value)) {
      issues.push(
        refusal(action, value, "is reserved for moving the dialog's highlight"),
      );
      continue;
    }
    accepted.set(action, value);
  }

  // Constraint: this settles rather than checks once. Dropping an override
  // restores its default, and that default can collide with an override that
  // survived the previous look. Each round drops at least one override and
  // there are at most seven, and the all-defaults state it terminates at is
  // collision-free. A yielding action's default never contests (see
  // `YIELDING_ACTIONS`).
  for (let round = ACTION_ORDER.length; round > 0; round--) {
    const contested = contestedCharacters(accepted);
    if (contested.size === 0) break;
    for (const [action, value] of accepted) {
      if (!contested.has(value)) continue;
      accepted.delete(action);
      issues.push(
        refusal(action, value, "is already bound to another decision"),
      );
    }
  }

  const bound = (action: PromptAction): string =>
    accepted.get(action) ?? DEFAULT_DIALOG_KEYS[action];
  const decisions = {
    approve: bound("approve"),
    approveSession: bound("approveSession"),
    approveSessionBoth: bound("approveSessionBoth"),
    deny: bound("deny"),
    denyWithReason: bound("denyWithReason"),
  };
  // An accepted override of a yielding action never matches a decision's key
  // or the other yielding action's override (the loop above settled that), so
  // only a default can give way here: to a decision, or to the other yielding
  // action's override.
  const taken = new Set<string>([
    ...Object.values(decisions),
    ...YIELDING_ACTIONS.flatMap((action) => accepted.get(action) ?? []),
  ]);
  const yielded: Partial<Record<YieldingAction, string>> = {};
  for (const action of YIELDING_ACTIONS) {
    const override = accepted.get(action);
    if (override !== undefined) {
      yielded[action] = override;
    } else if (!taken.has(DEFAULT_DIALOG_KEYS[action])) {
      yielded[action] = DEFAULT_DIALOG_KEYS[action];
    }
  }
  return { keys: { ...decisions, ...yielded }, issues };
}

function isYielding(action: PromptAction): action is YieldingAction {
  return (YIELDING_ACTIONS as readonly PromptAction[]).includes(action);
}

/** The characters two decisions would answer to, given the accepted overrides. */
function contestedCharacters(
  accepted: ReadonlyMap<PromptAction, string>,
): ReadonlySet<string> {
  const seen = new Set<string>();
  const contested = new Set<string>();
  for (const action of ACTION_ORDER) {
    const value =
      accepted.get(action) ??
      (isYielding(action) ? undefined : DEFAULT_DIALOG_KEYS[action]);
    if (value === undefined) continue;
    if (seen.has(value)) contested.add(value);
    seen.add(value);
  }
  return contested;
}

function refusal(action: PromptAction, value: string, why: string): string {
  return `permissionDialogKeys.${action}: "${value}" ${why}; keeping the default "${DEFAULT_DIALOG_KEYS[action]}".`;
}
