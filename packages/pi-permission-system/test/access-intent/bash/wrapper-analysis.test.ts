import { describe, expect, it } from "vitest";
import type { ArgWord } from "#src/access-intent/bash/node-text";
import {
  type CommandWord,
  classifyWrapperWords,
  executedUnitOf,
  floorExemptionOf,
  inlineShellPayloadIndex,
} from "#src/access-intent/bash/wrapper-analysis";

/**
 * Split a command unit into words the way the AST walk does: whitespace
 * separated, but a quoted span is one word carrying its quotes — tree-sitter
 * emits a `string`/`raw_string` argument as a single named child.
 *
 * `program.test.ts` pins the real node adapter end to end; this stands in for it
 * so the extraction rules can be exercised without a parse.
 */
function words(unitText: string): CommandWord[] {
  const out: CommandWord[] = [];
  const pattern = /"[^"]*"|'[^']*'|\S+/g;
  let match = pattern.exec(unitText);
  while (match !== null) {
    out.push({ ...argWordOf(match[0]), text: match[0], offset: match.index });
    match = pattern.exec(unitText);
  }
  return out;
}

/**
 * The value a stand-in word reaches its program with: the surrounding quotes
 * removed, and computed when an unquoted or double-quoted `$` decides it. A
 * computed stand-in may always lead with a dash, the conservative reading.
 */
function argWordOf(text: string): ArgWord {
  const quoted = /^(['"])(.*)\1$/s.exec(text);
  const value = quoted ? quoted[2] : text;
  const computed = quoted?.[1] !== "'" && value.includes("$");
  return {
    value,
    computed,
    mayLeadWithDash: computed || value.startsWith("-"),
  };
}

describe("classifyWrapperWords", () => {
  describe("opaque payloads", () => {
    it.each([
      "eval rm",
      "bash -c rm",
      "sh -c rm",
      "dash -c rm",
      "zsh -c rm",
      "ksh -c rm",
      "bash -ec rm",
      "bash -xc rm",
      "/bin/bash -c rm",
    ])("flags %s", (unit) => {
      expect(classifyWrapperWords(words(unit))).toBe("opaque-payload");
    });

    it("does not flag a shell running a script file", () => {
      expect(classifyWrapperWords(words("bash script.sh"))).toBeUndefined();
    });

    it("does not flag a -c cluster after the end-of-options marker", () => {
      expect(classifyWrapperWords(words("bash -- -c"))).toBeUndefined();
    });
  });

  describe("indirection wrappers", () => {
    it.each([
      "sudo aws s3 ls",
      "env FOO=bar aws",
      "xargs grep foo",
      "timeout 10 grep foo",
      "nice -n 5 make",
      "doas ls",
      "flock /tmp/lock ls",
    ])("flags %s", (unit) => {
      expect(classifyWrapperWords(words(unit))).toBe("indirection");
    });

    it.each([
      "find . -exec grep foo {} ;",
      "find . -execdir rm {} ;",
      "fd -x rm",
      "fd --exec-batch rm",
    ])("flags the exec-conditional %s", (unit) => {
      expect(classifyWrapperWords(words(unit))).toBe("indirection");
    });

    it("does not flag a bare search", () => {
      expect(classifyWrapperWords(words("find . -name x"))).toBeUndefined();
    });
  });

  describe("ordinary commands", () => {
    it.each(["ls -la", "grep -c foo file", "git status"])(
      "does not flag %s",
      (unit) => {
        expect(classifyWrapperWords(words(unit))).toBeUndefined();
      },
    );

    it("does not flag an empty word list", () => {
      expect(classifyWrapperWords([])).toBeUndefined();
    });
  });
});

describe("inlineShellPayloadIndex", () => {
  /** The payload index of a unit spelled as plain whitespace-separated words. */
  function payloadIndex(unitText: string): number {
    return inlineShellPayloadIndex(words(unitText));
  }

  describe("a shell running an inline program", () => {
    it.each([
      ['bash -c "rm -rf /"', 2],
      ["sh -c 'ls'", 2],
      ["dash -c ls", 2],
      ["zsh -c ls", 2],
      ["ksh -c ls", 2],
      ['bash -ec "make build"', 2],
      ['bash -xc "make build"', 2],
      ['/bin/bash -c "ls"', 2],
      ['bash -i -c "ls"', 3],
    ])("names the argument after the -c cluster in %s", (unit, expected) => {
      expect(payloadIndex(unit)).toBe(expected);
    });

    it("names eval's first argument, which takes no flag", () => {
      expect(payloadIndex('eval "rm x"')).toBe(1);
    });
  });

  describe("a shell reached through an indirection wrapper", () => {
    // `executedUnitOf` peels indirection to name the payload, so this must peel
    // it too: otherwise `sudo bash -c 'TOKEN=…'` masks under `executedUnit` and
    // not under `command`, which is the inconsistency #923 reports.
    it.each([
      [`sudo bash -c 'x'`, 3],
      [`xargs sh -c 'x'`, 3],
      [`timeout 5 bash -c 'x'`, 4],
      [`env FOO=bar bash -c 'x'`, 4],
      [`sudo -u root bash -c 'x'`, 5],
      [`sudo timeout 5 bash -c 'x'`, 5],
      [`find . -exec sh -c 'x' ;`, 5],
    ])("names the payload of %s through the wrapper", (unit, expected) => {
      expect(payloadIndex(unit)).toBe(expected);
    });

    it.each([
      [`sudo ls`, "the wrapped command carries no inline program"],
      [`xargs grep foo`, "the wrapped command carries no inline program"],
      [`sudo python3 -c 'x'`, "the wrapped interpreter is not a shell"],
      [`xargs --unknown-opt`, "the wrapper's own options run out first"],
      [`find . -exec`, "the exec flag ends the command"],
    ])("answers -1 for %s (%s)", (unit) => {
      expect(payloadIndex(unit)).toBe(-1);
    });
  });

  describe("a unit carrying no inline program", () => {
    it.each([
      ["bash script.sh", "a shell running a script file"],
      ["bash --help", "a long option is not a -c cluster"],
      ["bash -- -c", "the -c follows the end-of-options marker"],
      ["python3 -c 'print(1)'", "an interpreter is not a shell"],
      ["node -e 'x'", "an interpreter is not a shell"],
      ["sudo ls", "an indirection wrapper hides no payload"],
      ["ls -la", "an ordinary command"],
    ])("answers -1 for %s (%s)", (unit) => {
      expect(payloadIndex(unit)).toBe(-1);
    });

    it("answers -1 for an empty word list", () => {
      expect(inlineShellPayloadIndex([])).toBe(-1);
    });
  });

  describe("a sudo layer", () => {
    it("finds the payload past a clustered value-taking option", () => {
      expect(payloadIndex(`sudo -nu root bash -c 'x'`)).toBe(5);
    });

    it("answers -1 when sudo edits its operands as files", () => {
      expect(payloadIndex(`sudo -e bash -c 'x'`)).toBe(-1);
    });
  });

  describe("an xargs layer", () => {
    it("finds the payload past an optional-argument option", () => {
      expect(payloadIndex(`xargs -i bash -c 'x'`)).toBe(4);
    });

    it("answers -1 when -J may put input in the utility position", () => {
      expect(payloadIndex(`xargs -J % bash -c 'x'`)).toBe(-1);
    });
  });

  describe("an env layer", () => {
    it("finds the payload past a clearing flag", () => {
      expect(payloadIndex(`env -i bash -c 'x'`)).toBe(4);
    });

    it("answers -1 when env moves the working directory", () => {
      expect(payloadIndex(`env -C /tmp bash -c 'x'`)).toBe(-1);
    });
  });

  describe("a payload flag with nothing after it", () => {
    // The index still names where the payload *would* be; the caller decides
    // what an out-of-range index is worth, exactly as `opaquePayload` does.
    it.each([
      ["bash -c", 2],
      ["eval", 1],
    ])("names the vacant position in %s", (unit, expected) => {
      expect(payloadIndex(unit)).toBe(expected);
    });
  });
});

describe("executedUnitOf", () => {
  /** Extract from a unit spelled as plain whitespace-separated words. */
  function executedUnit(unitText: string): string | null {
    return executedUnitOf(unitText, words(unitText))?.text ?? null;
  }

  describe("opaque payloads", () => {
    it.each([
      ['bash -c "rm -rf /"', "rm -rf /"],
      ["bash -c 'rm -rf /'", "rm -rf /"],
      ['sh -ec "make build"', "make build"],
      ['/bin/bash -c "ls"', "ls"],
      ['eval "rm x"', "rm x"],
    ])("names the inner program of %s", (unit, expected) => {
      expect(executedUnit(unit)).toBe(expected);
    });

    it("returns null when the payload argument is missing", () => {
      expect(executedUnit("bash -c")).toBeNull();
    });
  });

  describe("indirection wrappers", () => {
    it.each([
      ["sudo aws s3 rm", "aws s3 rm"],
      ["sudo -u root aws s3 rm", "aws s3 rm"],
      ["sudo -- ls -la", "ls -la"],
      ["xargs grep foo", "grep foo"],
      ["xargs -0 -n1 grep foo", "grep foo"],
      ["xargs -I{} rm {}", "rm {}"],
      ["timeout 10 grep foo", "grep foo"],
      ["timeout -s KILL 10 grep foo", "grep foo"],
      ["nice -n 5 make build", "make build"],
      ["env FOO=bar grep foo", "grep foo"],
      ["flock /tmp/lock aws s3 ls", "aws s3 ls"],
      ["watch -n 2 ls", "ls"],
    ])("names the inner command of %s", (unit, expected) => {
      expect(executedUnit(unit)).toBe(expected);
    });

    it("preserves the inner command's original spacing and quoting", () => {
      expect(executedUnit("sudo   grep  'a  b'  x")).toBe("grep  'a  b'  x");
    });

    it.each(["xargs", "sudo", "sudo -u root", "timeout 10"])(
      "returns null when %s names no inner command",
      (unit) => {
        expect(executedUnit(unit)).toBeNull();
      },
    );

    it("returns null rather than guessing past an unknown trailing option", () => {
      expect(executedUnit("xargs --unknown-opt")).toBeNull();
    });
  });

  describe("exec-conditional wrappers", () => {
    it.each([
      ["find . -name x -exec grep foo {} ;", "grep foo {}"],
      ["find . -exec rm {} +", "rm {}"],
      ["find . -execdir grep foo {} ;", "grep foo {}"],
      ["fd -x rm", "rm"],
      ["fd --exec-batch rm -f", "rm -f"],
    ])("names the per-result command of %s", (unit, expected) => {
      expect(executedUnit(unit)).toBe(expected);
    });

    it("returns null when the exec flag ends the command", () => {
      expect(executedUnit("find . -exec")).toBeNull();
    });
  });

  describe("nested wrappers", () => {
    it.each([
      ["sudo timeout 5 xargs grep foo", "grep foo"],
      ["sudo bash -c 'rm x'", "rm x"],
      ["timeout 10 sudo -u root aws s3 rm", "aws s3 rm"],
    ])("unwraps %s to its innermost command", (unit, expected) => {
      expect(executedUnit(unit)).toBe(expected);
    });
  });

  describe("a sudo layer", () => {
    it.each([
      ["sudo -nu cat rm x", "rm x"],
      ["sudo --user cat rm x", "rm x"],
      ["sudo --us root cat x", "cat x"],
      ["sudo --user=root cat x", "cat x"],
      ["sudo -uedward cat", "cat"],
    ])(
      "names the inner command of %s by sudo's option grammar",
      (unit, expected) => {
        expect(executedUnit(unit)).toBe(expected);
      },
    );

    it.each([
      ["sudo -e cat", "-e edits its operands as files"],
      ["sudo --edit true", "--edit edits its operands as files"],
      ["sudo -ne cat", "a cluster carrying e edits"],
      ["sudo --ed cat", "an abbreviation of --edit edits"],
      ["sudo -Z cat", "an unlisted option refuses"],
      ["sudo -r cat rm x", "-r takes an SELinux role, so cat is its value"],
      ["sudo -t cat rm x", "-t takes an SELinux type, so cat is its value"],
    ])("returns null for %s (%s)", (unit) => {
      expect(executedUnit(unit)).toBeNull();
    });

    it("names the refused sudo layer when an outer wrapper peels to it", () => {
      expect(executedUnit("timeout 5 sudo -e cat")).toBe("sudo -e cat");
    });
  });

  describe("an xargs layer", () => {
    it.each([
      ["xargs -i rm cat x", "rm cat x"],
      ["xargs -l rm cat x", "rm cat x"],
      ["xargs -i{} cat {}", "cat {}"],
      ["xargs -l1 cat x", "cat x"],
      ["xargs --replace cat x", "cat x"],
      ["xargs --replace=% cat %", "cat %"],
      ["xargs FOO=1 cat", "FOO=1 cat"],
      ["xargs --max-args 1 cat", "cat"],
    ])(
      "names the inner command of %s by xargs's option grammar",
      (unit, expected) => {
        expect(executedUnit(unit)).toBe(expected);
      },
    );

    it.each([
      ["xargs -J cat rm x", "-J may put input in the utility position"],
      ["xargs -J % cat %", "-J may put input in the utility position"],
      ["xargs -Z cat x", "an unlisted option refuses"],
    ])("returns null for %s (%s)", (unit) => {
      expect(executedUnit(unit)).toBeNull();
    });
  });

  describe("an env layer", () => {
    it.each([
      ["env -iu FOO cat rm x", "cat rm x"],
      ["env --unset=FOO cat x", "cat x"],
      ["env - cat x", "cat x"],
      ["env - FOO=1 cat x", "cat x"],
    ])(
      "names the inner command of %s by env's option grammar",
      (unit, expected) => {
        expect(executedUnit(unit)).toBe(expected);
      },
    );

    it.each([
      ["env -C /etc cat shadow", "-C moves where operands resolve"],
      ["env -Srm cat", "-S builds the command at run time"],
      ["env - -i cat x", "a lone dash ends the options"],
      ["env --un FOO cat x", "BSD reads -u n, so FOO runs"],
    ])("returns null for %s (%s)", (unit) => {
      expect(executedUnit(unit)).toBeNull();
    });

    it("names the refused env layer when an outer wrapper peels to it", () => {
      expect(executedUnit("sudo env -C /etc cat shadow")).toBe(
        "env -C /etc cat shadow",
      );
    });
  });

  describe("a doas layer", () => {
    it.each([
      ["doas -nu root cat x", "cat x"],
      ["doas FOO=1 cat x", "FOO=1 cat x"],
    ])(
      "names the inner command of %s by doas's option grammar",
      (unit, expected) => {
        expect(executedUnit(unit)).toBe(expected);
      },
    );

    it.each([
      ["doas -a cat rm x", "OpenBSD's -a is unlisted on opendoas"],
      ["doas -C /etc/doas.conf cat x", "-C checks a config and runs nothing"],
      ["doas -s cat x", "-s runs a shell"],
    ])("returns null for %s (%s)", (unit) => {
      expect(executedUnit(unit)).toBeNull();
    });
  });

  describe("nothing to add", () => {
    it("returns null for an ordinary command", () => {
      expect(executedUnit("grep foo")).toBeNull();
    });

    it("returns null for an empty word list", () => {
      expect(executedUnitOf("", [])).toBeNull();
    });
  });

  describe("the words of the command it runs", () => {
    it("rebases a peeled command's words onto its text", () => {
      const unit = "sudo -u root rm a/b";
      expect(executedUnitOf(unit, words(unit))).toEqual({
        text: "rm a/b",
        words: [
          { ...argWordOf("rm"), text: "rm", offset: 0 },
          { ...argWordOf("a/b"), text: "a/b", offset: 3 },
        ],
        runsInAnotherDirectory: false,
        runsOpaqueCommandLine: false,
      });
    });

    it("gives an inline shell's payload none", () => {
      const unit = "bash -c 'rm a/b'";
      expect(executedUnitOf(unit, words(unit))).toEqual({
        text: "rm a/b",
        words: [],
        runsInAnotherDirectory: false,
        runsOpaqueCommandLine: false,
      });
    });
  });

  describe("the directory the command it runs runs in", () => {
    it.each([
      "find . -execdir rm a/b \\;",
      "find . -okdir rm a/b \\;",
      "sudo find . -execdir rm a/b \\;",
      "find . -execdir sh -c 'rm a/b' \\;",
      "fd -C sub -x rm a/b",
      "fd --base-directory sub -x rm a/b",
      "fd --base-directory=sub -x rm a/b",
      "fd -Csub -x rm a/b",
      "fd -HC sub -x rm a/b",
      "fd -x rm a/b \\; -C sub",
      "fd -X rm a/b \\; --base-directory=sub",
      "sudo fd -x rm a/b \\; -C sub",
      "time fd -x cat a/b \\; -C sub",
      "timeout 5 fd -x rm a/b \\; --base-directory=sub",
    ])("is another for %s", (unit) => {
      expect(executedUnitOf(unit, words(unit))?.runsInAnotherDirectory).toBe(
        true,
      );
    });

    it.each([
      "find . -exec rm a/b \\;",
      "find . -ok rm a/b \\;",
      "fd -x rm a/b",
      "fd -H -x rm a/b",
      "fd -e C -x rm a/b",
      "fd -x rm a/b \\; -H",
      "find . -exec rm a/b \\; -C",
      "sudo rm a/b",
      "time rm a/b",
    ])("is the unit's own for %s", (unit) => {
      expect(executedUnitOf(unit, words(unit))?.runsInAnotherDirectory).toBe(
        false,
      );
    });
  });

  describe("a terminator only an exec flag ends", () => {
    it.each([
      ["time rm x \\; /etc/passwd", "rm x \\; /etc/passwd"],
      ["timeout 5 rm x + /etc/passwd", "rm x + /etc/passwd"],
      ["sudo fd -x rm a/b \\; -C sub", "rm a/b"],
      ["find . -exec rm {} \\; -print", "rm {}"],
    ])("names what %s runs as %s", (unit, expected) => {
      expect(executedUnitOf(unit, words(unit))?.text).toBe(expected);
    });
  });

  describe("whether the command it runs reaches a shell or a template", () => {
    it.each([
      "parallel rm a/b ::: x",
      "parallel --wd=sub rm a/b ::: x",
      "watch rm a/b",
      "sudo rush rm a/b",
    ])("does for %s", (unit) => {
      expect(executedUnitOf(unit, words(unit))?.runsOpaqueCommandLine).toBe(
        true,
      );
    });

    it.each(["sudo rm a/b", "find . -execdir rm a/b \\;", "time rm a/b"])(
      "does not for %s",
      (unit) => {
        expect(executedUnitOf(unit, words(unit))?.runsOpaqueCommandLine).toBe(
          false,
        );
      },
    );
  });
});

describe("floorExemptionOf", () => {
  /** Whether a unit with no write-proving redirect is exempt as a core reader. */
  function isTransparent(unitText: string): boolean {
    return (
      floorExemptionOf(words(unitText), { writesViaRedirect: false }) ===
      "core-reader"
    );
  }

  /** The exemption a unit earns, with or without a write-proving redirect. */
  function exemptionOf(
    unitText: string,
    writesViaRedirect = false,
  ): string | undefined {
    return floorExemptionOf(words(unitText), { writesViaRedirect });
  }

  describe("a wrapper running a proven pure reader", () => {
    it.each([
      "xargs grep foo",
      "xargs -0 rg pattern",
      "xargs -I{} basename {}",
      "xargs cat",
      "time cat x",
      "env FOO=bar grep x",
      "sudo grep foo /etc/hosts",
      "find . -name '*.ts' -exec wc -l {} +",
      "fd -e ts -x cat",
      "sudo -n true",
      "sudo -n :",
      "xargs false",
    ])("is transparent: %s", (unit) => {
      expect(isTransparent(unit)).toBe(true);
    });

    it("unwraps nested indirection to the innermost command", () => {
      expect(isTransparent("sudo timeout 5 xargs grep foo")).toBe(true);
    });
  });

  describe("a wrapper running anything else", () => {
    it.each([
      ["xargs pnpm test", "the inner command is not in the core"],
      ["time pnpm test", "the inner command is not in the core"],
      ["xargs git commit", "the inner command is subcommand-dependent"],
      ["xargs ./grep foo", "a path-qualified head word is never core"],
      ["xargs /usr/bin/grep foo", "a path-qualified head word is never core"],
      ["xargs sort -o /tmp/x", "`-o` withdraws sort's read claim"],
      ["xargs find . -delete", "`-delete` withdraws find's read claim"],
      ["xargs fd -x rm", "`-x` withdraws fd's read claim"],
      ["sudo ./true", "a path-qualified head word is never core"],
      ["sudo -n /bin/true", "a path-qualified head word is never core"],
      ["sudo sh -c true", "an inline shell's payload is never peeled"],
    ])("is not transparent: %s (%s)", (unit) => {
      expect(isTransparent(unit)).toBe(false);
    });
  });

  describe("an opaque payload is never transparent", () => {
    // `executedUnitOf` deliberately unwraps *through* an opaque payload to name
    // what runs, so its head word can be a core word while the payload is an
    // unparsed shell program. The predicate must refuse there, and these pin the
    // two functions disagreeing on the same input (#803).
    it.each([
      "xargs -I{} sh -c 'grep -l x {}'",
      "find . -exec sh -c 'grep x' \\;",
      "sudo bash -c 'cat /etc/shadow'",
      "eval 'grep foo'",
      "bash -c 'grep foo'",
    ])("is not transparent: %s", (unit) => {
      expect(isTransparent(unit)).toBe(false);
    });

    it("still names the payload for display", () => {
      const unit = "xargs -I{} sh -c 'grep -l x {}'";
      expect(executedUnitOf(unit, words(unit))?.text).toBe("grep -l x {}");
      expect(isTransparent(unit)).toBe(false);
    });
  });

  describe("an unresolvable inner command is never transparent", () => {
    it.each([
      ["xargs --unknown-opt", "the wrapper's own options run out first"],
      ["find . -exec", "the exec flag ends the command"],
      ["sudo timeout 5 xargs --unknown-opt", "peeling stops at the wrapper"],
    ])("is not transparent: %s (%s)", (unit) => {
      expect(isTransparent(unit)).toBe(false);
    });
  });

  describe("a unit that is not a floored wrapper", () => {
    it.each([
      ["grep foo", "an ordinary command has no floor to lift"],
      ["find . -name '*.ts'", "a bare search runs no subcommand"],
      ["cat a", "an ordinary command has no floor to lift"],
    ])("is not transparent: %s (%s)", (unit) => {
      expect(isTransparent(unit)).toBe(false);
    });

    it("is not transparent for an empty word list", () => {
      expect(
        floorExemptionOf([], { writesViaRedirect: false }),
      ).toBeUndefined();
    });
  });

  describe("a write-proving redirect", () => {
    it("withholds the exemption from an otherwise transparent wrapper", () => {
      const unit = "xargs grep foo";
      expect(floorExemptionOf(words(unit), { writesViaRedirect: false })).toBe(
        "core-reader",
      );
      expect(
        floorExemptionOf(words(unit), { writesViaRedirect: true }),
      ).toBeUndefined();
    });
  });

  describe("a computed word in a peeled layer", () => {
    it.each([
      ["sudo -u $U cat x", "an option value may split"],
      ["env FOO=$Y cat x", "an assignment argument may split"],
      ["timeout $D cat x", "a leading operand may split"],
      ["time FOO=$Y pnpm test", "a modifier's assignment may split"],
    ])("withholds every exemption from %s (%s)", (unit) => {
      expect(
        floorExemptionOf(words(unit), { writesViaRedirect: false }),
      ).toBeUndefined();
    });

    it("keeps the exemption for a computed word of the inner command", () => {
      expect(isTransparent("sudo -u root cat $X")).toBe(true);
    });
  });

  describe("an execution modifier", () => {
    describe("running any visible command", () => {
      it.each([
        "time pnpm test",
        "timeout 300 pnpm run lint",
        "timeout -s KILL 10 pnpm test",
        "timeout -sKILL -k5 10 pnpm test",
        "timeout --signal=KILL 10 pnpm test",
        "nice -n 5 pnpm test",
        "nice --adjustment=5 pnpm test",
        "stdbuf -oL pnpm test",
        "stdbuf -o L pnpm test",
        "setsid pnpm test",
        "time timeout 5 pnpm test",
        "time FOO=1 pnpm test",
        "/usr/bin/time pnpm test",
        "time ./scripts/x.sh",
        "time -f %e pnpm test",
        "time -- pnpm test",
      ])("is exempt: %s", (unit) => {
        expect(exemptionOf(unit)).toBe("execution-modifier");
      });

      it("stays exempt when the statement writes through a redirect", () => {
        // The destination is gated by the path surfaces, as for the bare
        // command; this clause inherits a verdict rather than proving a read.
        expect(exemptionOf("time pnpm test", true)).toBe("execution-modifier");
      });
    });

    describe("with a flag the modifier admits", () => {
      it.each([
        "time -p pnpm test",
        "/usr/bin/time -l yarn make",
        "/usr/bin/time -h pnpm test",
        "timeout -v 5 pnpm test",
        "timeout --verbose 5 pnpm test",
        "timeout --foreground 5 pnpm test",
        "timeout -f 5 pnpm test",
        "timeout -p 5 pnpm test",
        "timeout --preserve-status 5 pnpm test",
      ])("is exempt: %s", (unit) => {
        expect(exemptionOf(unit)).toBe("execution-modifier");
      });

      it.each([
        ["setsid -f pnpm test", "setsid's flags are unverified here"],
        ["time -pl pnpm test", "a flag cluster is not listed"],
      ])("is not exempt: %s (%s)", (unit) => {
        expect(exemptionOf(unit)).toBeUndefined();
      });
    });

    describe("running a proven pure reader", () => {
      it("records the core-reader reason first", () => {
        expect(exemptionOf("time grep foo")).toBe("core-reader");
      });

      it("falls back to the modifier reason when a redirect writes", () => {
        expect(exemptionOf("time grep foo", true)).toBe("execution-modifier");
      });
    });

    describe("refused", () => {
      it.each([
        ["time sudo rm -rf x", "a peeled layer changes who runs it"],
        ["sudo time pnpm test", "the outer layer changes who runs it"],
        ["time env A=1 pnpm test", "a peeled layer changes the environment"],
        ["time xargs pnpm test", "a peeled layer feeds hidden arguments"],
        ["nohup pnpm test", "nohup may write nohup.out"],
        ["flock /tmp/l pnpm test", "flock creates its lock file"],
        ["watch pnpm test", "watch repeats the command"],
        ["timeout 5 bash -c 'rm x'", "the payload is not re-parsed"],
        ["time eval 'rm x'", "the payload is not re-parsed"],
      ])("is not exempt: %s (%s)", (unit) => {
        expect(exemptionOf(unit)).toBeUndefined();
      });

      it.each([
        ["timeout --sig KILL 5 rm -rf /", "an abbreviation hides its value"],
        ["nice --adj 5 rm -rf /", "an abbreviation hides its value"],
        ["timeout --unknown 5 pnpm test", "an unlisted option"],
        ["/usr/bin/time -o t.txt pnpm test", "-o writes a file"],
        ["time --output=t.txt pnpm test", "--output writes a file"],
        ["time -a -o t.txt pnpm test", "-a appends to a file"],
        ["nice -5 pnpm test", "the legacy numeric form is not listed"],
      ])("is not exempt: %s (%s)", (unit) => {
        expect(exemptionOf(unit)).toBeUndefined();
      });

      it.each([
        ["time { rm -rf /tmp/x; }", "a brace group is not a command"],
        ["time (rm -rf /tmp/x)", "a subshell is not a command"],
        ["time $(echo rm) -rf x", "a computed head is not a name"],
        ['time "$CMD" x', "a computed head is not a name"],
        ["time if true", "a reserved word is not a command"],
        ["time -- -x", "a dash-led head is not a name"],
      ])("is not exempt: %s (%s)", (unit) => {
        expect(exemptionOf(unit)).toBeUndefined();
      });

      it.each([
        ["time sudo --unknown-opt", "the peel stopped at a wrapper"],
        ["time time time time time pnpm test", "the peel ran out of depth"],
        ["time", "there is no inner command"],
        ["timeout 5", "there is no inner command"],
      ])("is not exempt: %s (%s)", (unit) => {
        expect(exemptionOf(unit)).toBeUndefined();
      });
    });
  });

  describe("a sudo layer", () => {
    it.each([
      ["sudo -e cat", "-e edits its operands as files"],
      ["sudo --edit true", "--edit edits its operands as files"],
      ["sudo -ne cat", "a cluster carrying e edits"],
      ["sudo --ed cat", "an abbreviation of --edit edits"],
      ["sudo -Z cat", "an unlisted option refuses"],
      ["timeout 5 sudo -e cat", "the refused layer is still a wrapper"],
      ["sudo -nu cat rm x", "the cluster's -u takes cat as its value"],
      ["sudo --user cat rm x", "--user takes cat as its value"],
    ])("is not transparent: %s (%s)", (unit) => {
      expect(isTransparent(unit)).toBe(false);
    });

    it.each([
      ["sudo --us root cat x", "an abbreviation of --user takes root"],
      ["sudo --user=root cat x", "an attached long value"],
      ["sudo -uedward cat", "an attached short value ends the cluster"],
      ["sudo FOO=1 cat x", "sudo passes an assignment to the command"],
    ])("is transparent: %s (%s)", (unit) => {
      expect(isTransparent(unit)).toBe(true);
    });

    describe("a mode in which the named command is not what runs", () => {
      it.each([
        ["sudo -D /etc cat shadow", "-D moves where operands resolve"],
        [
          "sudo --chdir /etc cat shadow",
          "--chdir moves where operands resolve",
        ],
        ["sudo -R /x cat y", "-R moves where operands resolve"],
        ["sudo --chroot /x cat y", "--chroot moves where operands resolve"],
        ["sudo -s cat x", "-s hands the operand to a shell"],
        ["sudo --shell cat x", "--shell hands the operand to a shell"],
        ["sudo -i cat x", "-i hands the operand to a login shell"],
        ["sudo --lo cat x", "an abbreviation of --login"],
        ["sudo -h host cat x", "-h is help or a host by context"],
        ["sudo --host host cat x", "--host's arity is unsettled"],
      ])("is not transparent: %s (%s)", (unit) => {
        expect(isTransparent(unit)).toBe(false);
      });

      it.each([
        ["sudo --l cat x", "--list and --login"],
        ["sudo --pre cat x", "--preserve-env and --preserve-groups"],
      ])("is not transparent for the ambiguous %s (%s)", (unit) => {
        expect(isTransparent(unit)).toBe(false);
      });
    });

    describe("a documented option that changes nothing the peel names", () => {
      it.each([
        "sudo -E cat x",
        "sudo -H cat x",
        "sudo -AbBkNPS cat x",
        "sudo --preserve-env cat x",
        "sudo --preserve-env=PATH cat x",
        "sudo -T 5 cat x",
        "sudo --command-timeout 5 cat x",
        "sudo --close-from 3 cat x",
        "sudo --other-user bob cat x",
        "sudo --prompt pw cat x",
        "sudo --non-interactive --set-home cat x",
      ])("is transparent: %s", (unit) => {
        expect(isTransparent(unit)).toBe(true);
      });
    });
  });

  describe("an xargs layer", () => {
    it.each([
      ["xargs -J cat rm x", "-J takes cat as its replstr, so rm runs"],
      ["xargs -J % cat %", "-J may put input in the utility position"],
      ["xargs -Z cat x", "an unlisted option refuses"],
      ["xargs -i rm cat x", "-i takes only an attached value, so rm runs"],
      ["xargs -l rm cat x", "-l takes only an attached value, so rm runs"],
      ["xargs FOO=1 cat", "xargs runs a word like FOO=1 as the command"],
    ])("is not transparent: %s (%s)", (unit) => {
      expect(isTransparent(unit)).toBe(false);
    });

    it.each([
      ["xargs -i{} cat {}", "an attached optional value"],
      ["xargs -l1 cat x", "an attached optional value"],
      ["xargs --replace cat x", "a long optional argument takes no word"],
      ["xargs --replace=% cat %", "an attached long optional value"],
      ["xargs --max-args 1 cat", "--max-args takes 1 as its value"],
      ["xargs -0r grep foo", "a cluster of flags"],
      ["xargs -n1 cat x", "an attached short value"],
      ["xargs -I{} cat {}", "an attached replstr"],
    ])("is transparent: %s (%s)", (unit) => {
      expect(isTransparent(unit)).toBe(true);
    });

    describe("an option either manual lists", () => {
      it.each([
        ["xargs -E END cat x", "-E takes an EOF string"],
        ["xargs -L 2 cat", "-L takes a line count"],
        ["xargs -s 100 cat", "-s takes a size"],
        ["xargs -P 4 cat", "-P takes a process count"],
        ["xargs -d x cat", "GNU -d takes a delimiter"],
        ["xargs -a f cat", "GNU -a takes a file"],
        ["xargs --arg-file f cat", "--arg-file takes a file"],
        ["xargs --delimiter x cat", "--delimiter takes a character"],
        ["xargs --max-lines=2 cat", "an attached --max-lines count"],
        ["xargs --max-lines cat x", "--max-lines takes no following word"],
        ["xargs --max-procs 4 cat", "--max-procs takes a count"],
        ["xargs --max-chars 100 cat", "--max-chars takes a size"],
        ["xargs --process-slot-var V cat", "--process-slot-var takes a name"],
        ["xargs --max-a 1 cat", "a unique abbreviation of --max-args"],
        [
          "xargs -R 1 cat rm x",
          "BSD -R takes a count; nothing runs without -I",
        ],
        ["xargs -S 255 cat", "BSD -S takes a size; nothing runs without -I"],
        ["xargs -I {} -R 1 cat rm x", "cat reads the files rm and x"],
        ["xargs -p cat", "-p prompts before running"],
        ["xargs -o cat", "-o reopens the terminal"],
        ["xargs -x cat", "-x exits on an oversized line"],
        ["xargs -tn1 cat x", "a flag then an attached value"],
        ["xargs -eEND cat x", "an attached optional EOF string"],
        ["xargs --eof cat x", "a long optional argument takes no word"],
      ])("is transparent: %s (%s)", (unit) => {
        expect(isTransparent(unit)).toBe(true);
      });

      it.each([
        "xargs -t cat x",
        "xargs --exit cat x",
        "xargs --help cat x",
        "xargs --interactive cat x",
        "xargs --no-run-if-empty cat x",
        "xargs --null cat x",
        "xargs --open-tty cat x",
        "xargs --show-limits cat x",
        "xargs --verbose cat x",
        "xargs --version cat x",
      ])("names cat x past the flag in %s", (unit) => {
        expect(isTransparent(unit)).toBe(true);
        expect(executedUnitOf(unit, words(unit))?.text).toBe("cat x");
      });

      it.each([
        [
          "xargs -e rm cat x",
          "GNU -e takes only an attached value, so rm runs",
        ],
        [
          "xargs --max-lines rm cat x",
          "GNU --max-lines takes only an attached value, so rm runs",
        ],
        ["xargs --max-l rm cat x", "an abbreviation of --max-lines"],
        ["xargs --ver cat", "ambiguous between --verbose and --version"],
        ["xargs --e cat", "ambiguous between --eof and --exit"],
      ])("is not transparent: %s (%s)", (unit) => {
        expect(isTransparent(unit)).toBe(false);
      });
    });
  });

  describe("an env layer", () => {
    describe("a mode in which the named command is not what runs", () => {
      it.each([
        ["env -C /etc cat shadow", "-C moves where operands resolve"],
        ["env -C/etc cat shadow", "an attached -C value"],
        ["env -iC /etc cat shadow", "a cluster carrying C"],
        ["env --chdir /etc cat shadow", "--chdir moves where operands resolve"],
        ["env --chdir=/etc cat shadow", "an attached --chdir value"],
        ["env --ch /etc cat shadow", "an abbreviation of --chdir"],
        ["env -Srm cat", "-S splits its value into the command"],
        ["env --split-string rm cat", "--split-string splits its value"],
        ["env -P cat rm x", "-P chooses where the command is found"],
        ["env -P/bin cat x", "an attached -P value"],
        ["env -a cat rm x", "-a sets the argv0 a multi-call binary reads"],
        ["env --argv0 cat rm x", "--argv0 sets argv0"],
        ["env --a cat rm x", "an abbreviation of --argv0"],
        ["env --unset sh cat x", "BSD reads -u nset, so sh runs"],
        ["env --un sh cat x", "BSD reads -u n, so sh runs"],
        ["env -i --unset sh cat x", "BSD reads -u nset after -i"],
        ["env --unset cat x", "GNU unsets cat and runs x"],
        ["env -a rm cat x", "argv0 rm makes a multi-call cat run rm"],
        ["env --argv0 rm cat x", "argv0 rm makes a multi-call cat run rm"],
        [
          "env --env0-from /dev/null cat x",
          "--env0-from may set PATH from a file",
        ],
      ])("is not transparent: %s (%s)", (unit) => {
        expect(isTransparent(unit)).toBe(false);
      });

      it.each([
        ["env -Z cat x", "an unlisted option refuses"],
        ["env --i cat x", "--ignore-environment and --ignore-signal"],
        ["env --d cat x", "--debug and --default-signal"],
        ["sudo env -C /etc cat shadow", "the refused layer is still a wrapper"],
        [
          "env - -i cat x",
          "a lone dash ends the options, so -i is the command",
        ],
      ])("is not transparent: %s (%s)", (unit) => {
        expect(isTransparent(unit)).toBe(false);
      });
    });

    it.each([
      ["env -i cat x", "-i clears the environment"],
      ["env -u FOO cat x", "-u takes a name"],
      ["env -uFOO cat x", "an attached -u value"],
      ["env --unset=FOO cat x", "an attached --unset value"],
      ["env --un=FOO cat x", "an attached abbreviation of --unset"],
      ["env -iu FOO cat rm x", "the cluster's -u takes FOO"],
      ["env FOO=1 cat x", "env passes an assignment to the command"],
      ["env -i HOME=/h cat x", "a flag, then an assignment"],
      ["env - cat x", "a lone dash clears the environment"],
      ["env - FOO=1 cat x", "a lone dash, then an assignment"],
      ["env -0 cat x", "-0 is a flag"],
      ["env -v cat x", "-v is a flag"],
      ["env --ignore-environment cat x", "a long flag"],
      ["env --null cat x", "a long flag"],
      ["env --list-signal-handling cat x", "a long flag"],
      ["env --debug cat x", "a long flag"],
      ["env --help cat x", "a long flag"],
      ["env --version cat x", "a long flag"],
      ["env --ignore-signal cat x", "an optional argument takes no word"],
      ["env --ignore-signal=PIPE cat x", "an attached optional value"],
      ["env --block-signal cat x", "an optional argument takes no word"],
      ["env --default-signal cat x", "an optional argument takes no word"],
    ])("is transparent: %s (%s)", (unit) => {
      expect(isTransparent(unit)).toBe(true);
    });
  });

  describe("a wrapper naming no command", () => {
    it.each([
      ["env", "env alone prints the environment"],
      ["env -0", "a flag"],
      ["env -i", "a cleared environment"],
      ["env -v", "a flag"],
      ["env -u FOO", "-u takes a name"],
      ["env -uFOO", "an attached -u value"],
      ["env --unset=FOO", "an attached --unset value"],
      ["env -", "a lone dash ends the options"],
      ["env FOO=1", "an assignment"],
      ["env -i FOO=1", "a flag, then an assignment"],
      ["env -- FOO=1", "the end of options, then an assignment"],
      ["env --help", "a long flag"],
      ["env --block-signal", "an optional argument takes no word"],
    ])("runs nothing: %s (%s)", (unit) => {
      expect(exemptionOf(unit)).toBe("no-command");
    });

    it("needs no redirect refusal, since it classifies no read", () => {
      expect(exemptionOf("env", true)).toBe("no-command");
    });

    describe("keeps the floor", () => {
      it.each([
        ["env -u $X", 'X="FOO rm" runs rm'],
        ["env FOO=$X", 'X="1 rm" runs rm'],
        ['env FOO="$X"', "a nameref to an array splits the quoted word"],
        ["env $X", "a computed word names the command"],
        ['env "$X"', "a computed word names the command"],
        ["env 'FOO=1'", "a quoted assignment reads as the command"],
        ["env -S 'rm x'", "-S splits its value into the command"],
        ["env -C /tmp", "-C is refused"],
        ["env -P /bin", "-P is refused"],
        ["env -a x", "-a is refused"],
        ["env --env0-from /dev/null", "--env0-from is refused"],
        ["env -Z", "an unlisted option refuses"],
        ["env -u", "-u runs out of words"],
        ["env --unset FOO", "BSD reads -u nset, so FOO runs"],
        ["env --un FOO", "BSD reads -u n, so FOO runs"],
        ["env --uns FOO", "BSD reads -u ns, so FOO runs"],
        ["env -i --unset sh", "BSD reads -u nset after -i"],
        ["env --unset sh x=1", "BSD runs sh with the argument x=1"],
        ["xargs", "bare xargs runs echo"],
        ["sudo -l", "sudo's bare forms are not audited as running nothing"],
        ["doas -L", "doas's bare forms are not audited as running nothing"],
        ["sudo env", "only the outermost layer is read"],
        ["time env", "only the outermost layer is read"],
        ["nohup env", "only the outermost layer is read"],
      ])("for %s (%s)", (unit) => {
        expect(exemptionOf(unit)).toBeUndefined();
      });
    });
  });

  describe("a wrapper whose command line the peel does not see", () => {
    it.each([
      ["watch cat x", "watch hands its command line to sh -c"],
      ["watch -x cat x", "one refusal for every watch mode"],
      ["watch -n 2 cat x", "an option does not change it"],
      ["parallel cat ::: a", "parallel runs its command through a shell"],
      ["rush cat", "rush builds command lines from a template"],
      ["rust-parallel cat", "rust-parallel builds command lines too"],
      ["sudo watch cat x", "behind an outer wrapper"],
      ["timeout 5 watch cat x", "behind an execution modifier"],
    ])("is not transparent: %s (%s)", (unit) => {
      expect(isTransparent(unit)).toBe(false);
    });
  });

  describe("a doas layer", () => {
    it.each([
      ["doas -a cat rm x", "-a is unlisted, so it refuses"],
      ["doas -C /etc/doas.conf cat x", "-C checks a config and runs nothing"],
      ["doas -s cat x", "-s runs a shell"],
      ["doas --user root cat x", "doas has no long options"],
      ["doas FOO=1 cat x", "doas runs a word like FOO=1 as the command"],
    ])("is not transparent: %s (%s)", (unit) => {
      expect(isTransparent(unit)).toBe(false);
    });

    it.each([
      ["doas cat x", "no options"],
      ["doas -u root cat x", "-u takes a user"],
      ["doas -uroot cat x", "an attached -u value"],
      ["doas -nu root cat x", "the cluster's -u takes root"],
      ["doas -L cat x", "-L is a flag"],
      ["doas -- cat x", "the end of options"],
    ])("is transparent: %s (%s)", (unit) => {
      expect(isTransparent(unit)).toBe(true);
    });
  });
});
