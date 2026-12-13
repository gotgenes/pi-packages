import { describe, expect, it, vi } from "vitest";
import {
  bashCoveredDenies,
  buildDirectionalSessionLabels,
  buildEditedSessionLabels,
  buildForwardedScopeLabels,
  buildPathAccessSessionLabel,
  type CoveredDenies,
  describeGrantTarget,
  NO_COVERED_DENIES,
  suggestBashChainSessionPatterns,
  suggestBashPattern,
  suggestBashSessionPattern,
  suggestMcpPattern,
  suggestPathSessionPattern,
  suggestSessionPattern,
} from "#src/presentation/pattern-suggest";

describe("suggestBashPattern", () => {
  it("returns <command> <subcommand> * using the arity table", () => {
    // git arity=2: include the subcommand in the prefix.
    expect(suggestBashPattern("git status --short")).toBe("git status *");
  });

  it("appends trailing * when arity covers all tokens (multi-word script name)", () => {
    // npm run arity=3: prefix covers all three tokens → trailing wildcard.
    expect(suggestBashPattern("npm run build")).toBe("npm run build*");
  });

  it("returns the exact command when there are no arguments", () => {
    expect(suggestBashPattern("ls")).toBe("ls");
  });

  it("trims leading and trailing whitespace before lookup", () => {
    // git arity=2, tokens=["git","log"], prefix covers all → trailing wildcard.
    expect(suggestBashPattern("  git log  ")).toBe("git log*");
  });

  it("handles empty string gracefully", () => {
    expect(suggestBashPattern("")).toBe("");
  });

  it("falls back to first-word prefix for unknown commands", () => {
    expect(suggestBashPattern("mytool --verbose run")).toBe("mytool *");
  });

  it("returns first-word * for known arity-1 commands with args", () => {
    expect(suggestBashPattern("rm -rf node_modules")).toBe("rm *");
  });

  it("produces tighter pattern for docker compose than plain docker", () => {
    expect(suggestBashPattern("docker compose up --build")).toBe(
      "docker compose up *",
    );
  });

  it("strips leading comment lines and suggests based on the actual command", () => {
    expect(
      suggestBashPattern(
        "# Check debug logs\nfind /home -path '*debug*' -type f",
      ),
    ).toBe("find *");
  });

  it("strips multiple leading comment lines", () => {
    expect(suggestBashPattern("# Step 1\n# Step 2\ngit status --short")).toBe(
      "git status *",
    );
  });

  describe("cd", () => {
    it("keeps the directory in the pattern instead of every cd", () => {
      expect(suggestBashPattern("cd sub")).toBe("cd sub*");
    });

    it("keeps the exact command for a bare cd", () => {
      expect(suggestBashPattern("cd")).toBe("cd");
    });
  });

  it("returns empty for comment-only input", () => {
    expect(suggestBashPattern("# just a comment")).toBe("");
  });

  it("handles mixed comment and command lines", () => {
    expect(suggestBashPattern("# description\nrm -rf ./build; echo done")).toBe(
      "rm *",
    );
  });

  describe("wrapper commands", () => {
    describe("generalizes past the wrappers to the inner command", () => {
      it.each([
        ["nohup mytool argument", "nohup mytool *"],
        ["nohup mytool", "nohup mytool *"],
        ["nohup git status --short", "nohup git status *"],
        ["nohup ./run.sh a", "nohup ./run.sh *"],
        ["sudo aws s3 rm s3://bucket", "sudo aws s3 rm *"],
        ["sudo FOO=bar mytool a", "sudo FOO=bar mytool *"],
        ["env FOO=bar mytool argument", "env FOO=bar mytool *"],
        ["doas mytool a", "doas mytool *"],
        ["xargs mytool argument", "xargs mytool *"],
        ["xargs -0 mytool a", "xargs -0 mytool *"],
        ["xargs -n 1 mytool a", "xargs -n 1 mytool *"],
        ["xargs -L1 mytool a", "xargs -L1 mytool *"],
        ["timeout 5 mytool argument", "timeout 5 mytool *"],
        ["nice -n 5 mytool a", "nice -n 5 mytool *"],
        ["stdbuf -oL mytool a", "stdbuf -oL mytool *"],
        ["flock /tmp/l mytool a", "flock /tmp/l mytool *"],
        ["sudo -u root nohup mytool argument", "sudo -u root nohup mytool *"],
      ])("%s suggests %s", (command, pattern) => {
        expect(suggestBashPattern(command)).toBe(pattern);
      });
    });

    describe("keeps the whole command when generalizing is unproven", () => {
      it.each([
        ["shell syntax", "sudo mytool $HOME"],
        ["shell syntax", "timeout $T mytool a"],
        ["shell syntax", "nice -n $N mytool a"],
        ["shell syntax", "nice FOO=$Y mytool a"],
        ["a non-literal inner command", "nohup ~/bin/mytool a"],
        ["a non-breaking space inside a word", "nohup rm\u00a0-rf\u00a0x"],
        ["a carriage return inside a word", "sudo rm\r-rf x"],
        ["an opaque payload", "sudo bash -c mytool"],
        ["an opaque payload", "sh -c ls"],
        ["an opaque payload", "eval mytool a"],
        ["a refused peel", "sudo -s mytool"],
        ["a refused peel", "env -C /tmp mytool a"],
        ["an exec clause", "find . -exec mytool x +"],
        ["an exec clause", "fd x -x mytool"],
        ["an opaque command line", "watch mytool x"],
        ["an opaque command line", "parallel mytool ::: a"],
        ["an unadmitted option", "timeout --sig KILL 5 mytool a"],
        ["an unadmitted option", "flock -w 5 /tmp/l mytool a"],
        ["an unadmitted option", "nohup -- mytool a"],
        ["the peel depth", "nohup nohup nohup nohup nohup mytool a"],
        ["a reserved word", "nohup if a"],
        ["an xargs replacement", "xargs -I X mytool X first"],
        ["an xargs replacement", "xargs -IX nohup X a"],
        ["an xargs replacement", "xargs -i mytool a"],
        ["an xargs replacement", "xargs --replace mytool a"],
        ["an xargs replacement", "xargs --rep=X mytool X"],
        ["an xargs replacement", "xargs -0I X mytool X"],
      ])("%s: %s", (_reason, command) => {
        expect(suggestBashPattern(command)).toBe(command);
      });
    });
  });
});

describe("suggestMcpPattern", () => {
  it("suggests server:* for a qualified target (colon-separated)", () => {
    expect(suggestMcpPattern("exa:search")).toBe("exa:*");
  });

  it("suggests server_* for a munged target (underscore-separated)", () => {
    expect(suggestMcpPattern("exa_search")).toBe("exa_*");
  });

  it("suggests * for a bare 'mcp' target", () => {
    expect(suggestMcpPattern("mcp")).toBe("*");
  });

  it("suggests * for a plain tool name with no server prefix", () => {
    expect(suggestMcpPattern("search")).toBe("*");
  });

  it("prefers colon over underscore when both are present", () => {
    // Qualified names contain ':'; the colon check runs first.
    expect(suggestMcpPattern("my-server:some_tool")).toBe("my-server:*");
  });
});

describe("suggestSessionPattern", () => {
  describe("bash surface", () => {
    it("returns arity-aware subcommand pattern for multi-word command", () => {
      // git arity=2: include the subcommand token in the prefix.
      const result = suggestSessionPattern("bash", "git status --short");
      expect(result).toMatchObject({
        surface: "bash",
        pattern: "git status *",
      });
    });

    it("returns exact command for single-word bash command", () => {
      const result = suggestSessionPattern("bash", "ls");
      expect(result).toMatchObject({ surface: "bash", pattern: "ls" });
    });
  });

  describe("mcp surface", () => {
    it("returns mcp surface with server:* for qualified target", () => {
      const result = suggestSessionPattern("mcp", "exa:search");
      expect(result).toMatchObject({ surface: "mcp", pattern: "exa:*" });
    });

    it("returns mcp surface with server_* for munged target", () => {
      const result = suggestSessionPattern("mcp", "exa_search");
      expect(result).toMatchObject({ surface: "mcp", pattern: "exa_*" });
    });

    it("returns * for bare mcp target", () => {
      const result = suggestSessionPattern("mcp", "mcp");
      expect(result).toMatchObject({ surface: "mcp", pattern: "*" });
    });
  });

  describe("skill surface", () => {
    it("returns exact skill name as pattern", () => {
      const result = suggestSessionPattern("skill", "librarian");
      expect(result).toMatchObject({ surface: "skill", pattern: "librarian" });
    });
  });

  describe("path-bearing tool surfaces", () => {
    it("returns * for a path-bearing tool with no resolved path", () => {
      const result = suggestSessionPattern("read", "*");
      expect(result).toMatchObject({ surface: "read", pattern: "*" });
    });

    it("label shows tool name when pattern is *", () => {
      const result = suggestSessionPattern("find", "*");
      expect(result.label).toBe('Yes, allow tool "find" for this session');
    });
  });

  describe("non-path-bearing tool surfaces", () => {
    it("returns * for extension tools", () => {
      const result = suggestSessionPattern("my_extension_tool", "*");
      expect(result).toMatchObject({
        surface: "my_extension_tool",
        pattern: "*",
      });
    });
  });

  describe("label field", () => {
    it("bash label includes surface prefix and pattern", () => {
      const result = suggestSessionPattern("bash", "git status");
      expect(result.label).toBe(
        'Yes, allow bash "git status*" for this session',
      );
    });

    it("mcp label includes surface prefix and pattern", () => {
      const result = suggestSessionPattern("mcp", "exa:search");
      expect(result.label).toBe('Yes, allow mcp tool "exa:*" for this session');
    });

    it("skill label includes surface prefix", () => {
      const result = suggestSessionPattern("skill", "librarian");
      expect(result.label).toBe(
        'Yes, allow skill "librarian" for this session',
      );
    });

    it("tool label shows tool name when value is *", () => {
      const result = suggestSessionPattern("edit", "*");
      expect(result.label).toBe('Yes, allow tool "edit" for this session');
    });
  });
});

describe("suggestPathSessionPattern", () => {
  it("records every pattern and labels a directory pair by its contents glob", () => {
    expect(suggestPathSessionPattern("ls", ["/r/a", "/r/a/*"])).toEqual({
      surface: "ls",
      patterns: ["/r/a", "/r/a/*"],
      label: 'Yes, allow ls "/r/a/*" for this session',
    });
  });

  it("passes the caller-derived pattern through unchanged", () => {
    expect(suggestPathSessionPattern("edit", ["/outside/project/*"])).toEqual({
      surface: "edit",
      patterns: ["/outside/project/*"],
      label: 'Yes, allow edit "/outside/project/*" for this session',
    });
  });

  it("preserves a windows-shaped pattern verbatim", () => {
    // The derivation belongs to the caller's PathNormalizer (#655); this
    // module must not re-interpret the separators it is handed.
    expect(
      suggestPathSessionPattern("read", ["c:\\projects\\app\\src\\*"]),
    ).toEqual({
      surface: "read",
      patterns: ["c:\\projects\\app\\src\\*"],
      label: 'Yes, allow read "c:\\projects\\app\\src\\*" for this session',
    });
  });

  it("names the config denies its directory grant would cover", () => {
    expect(
      suggestPathSessionPattern(
        "write",
        ["/proj/src/a.ts"],
        ["/proj/src/secrets/*", "src/keys/*"],
      ),
    ).toEqual({
      surface: "write",
      patterns: ["/proj/src/a.ts"],
      label:
        'Yes, allow write "/proj/src/a.ts" for this session (config denies "/proj/src/secrets/*", "src/keys/*")',
    });
  });
});

describe("buildEditedSessionLabels", () => {
  it("names the edited bash patterns on both rows", () => {
    expect(
      buildEditedSessionLabels([
        { surface: "bash", pattern: "git push origin *" },
        { surface: "bash", pattern: "ls" },
      ]),
    ).toEqual({
      sessionLabel: 'Yes, for this session: "git push origin *", "ls"',
      widenedLabel:
        'Yes, for this session in both directions: "git push origin *", "ls"',
    });
  });

  it("names an edited directory approval by its contents", () => {
    expect(
      buildEditedSessionLabels([
        { surface: "path_read", pattern: "/r" },
        { surface: "path_read", pattern: "/r/*" },
      ]).sessionLabel,
    ).toBe('Yes, for this session: "/r/*"');
  });
});

describe("buildPathAccessSessionLabel", () => {
  it("names the target of a path-family grant", () => {
    expect(
      buildPathAccessSessionLabel([{ surface: "path", pattern: "/r/*" }]),
    ).toBe('Yes, allow access to "/r/*" for this session');
  });

  it("names the config denies the grant would cover", () => {
    expect(
      buildPathAccessSessionLabel(
        [{ surface: "path", pattern: "/r/a.ts" }],
        ["/r/secrets/*"],
      ),
    ).toBe(
      'Yes, allow access to "/r/a.ts" for this session (config denies "/r/secrets/*")',
    );
  });

  it("labels nothing off the path families, whatever the denies", () => {
    expect(
      buildPathAccessSessionLabel(
        [{ surface: "bash", pattern: "git *" }],
        ["git push *"],
      ),
    ).toBeNull();
  });
});

describe("suggestBashChainSessionPatterns", () => {
  it("records one pattern per asking unit and names them all", () => {
    expect(
      suggestBashChainSessionPatterns([
        { command: "cd sub" },
        { command: "npm test" },
      ]),
    ).toEqual({
      surface: "bash",
      patterns: ["cd sub*", "npm test*"],
      label: 'Yes, allow bash "cd sub*", "npm test*" for this session',
    });
  });

  it("records a pattern two units share once, under the single-unit label", () => {
    expect(
      suggestBashChainSessionPatterns([
        { command: "echo a" },
        { command: "echo b" },
      ]),
    ).toEqual({
      surface: "bash",
      patterns: ["echo *"],
      label: suggestSessionPattern("bash", "echo a").label,
    });
  });

  it("drops a unit that suggests no pattern", () => {
    expect(
      suggestBashChainSessionPatterns([
        { command: "# just a comment" },
        { command: "npm test" },
      ]),
    ).toEqual({
      surface: "bash",
      patterns: ["npm test*"],
      label: 'Yes, allow bash "npm test*" for this session',
    });
  });

  it("falls back to the exact command only for the unit whose pattern covers a deny", () => {
    expect(
      suggestBashChainSessionPatterns([
        { command: "git status --short" },
        { command: "rm -rf build", coveredDenies: ["rm -rf /srv/*"] },
      ]),
    ).toEqual({
      surface: "bash",
      patterns: ["git status *", "rm -rf build"],
      label:
        'Yes, allow bash "git status *", "rm -rf build" for this session (config denies "rm -rf /srv/*")',
    });
  });

  it("keeps the arity pattern for a unit whose covered denies are empty", () => {
    expect(
      suggestBashChainSessionPatterns([
        { command: "npm test", coveredDenies: [] },
        { command: "cd sub" },
      ]).patterns,
    ).toEqual(["npm test*", "cd sub*"]);
  });

  it("deduplicates after each unit's choice, so two exact units stay apart", () => {
    expect(
      suggestBashChainSessionPatterns([
        { command: "rm a", coveredDenies: ["rm -rf /srv/*"] },
        { command: "rm b", coveredDenies: ["rm -rf /srv/*"] },
      ]),
    ).toEqual({
      surface: "bash",
      patterns: ["rm a", "rm b"],
      label:
        'Yes, allow bash "rm a", "rm b" for this session (config denies "rm -rf /srv/*")',
    });
  });
});

describe("deny-aware bash session suggestions", () => {
  /** A lookup reporting `denies` for exactly the patterns named in `covers`. */
  function covering(covers: Record<string, readonly string[]>): CoveredDenies {
    return (pattern) => covers[pattern] ?? [];
  }

  describe("bashCoveredDenies", () => {
    it("reports the denies the command's arity pattern would cover", () => {
      expect(
        bashCoveredDenies(
          "systemctl restart nginx",
          covering({ "systemctl restart *": ["systemctl restart trader"] }),
        ),
      ).toEqual(["systemctl restart trader"]);
    });

    it("reports none when the lookup finds none", () => {
      expect(
        bashCoveredDenies("systemctl restart nginx", NO_COVERED_DENIES),
      ).toEqual([]);
    });

    it("does not consult the lookup for a command that suggests no pattern", () => {
      const lookup = vi.fn<CoveredDenies>(() => ["anything"]);
      expect(bashCoveredDenies("# note", lookup)).toEqual([]);
      expect(lookup).not.toHaveBeenCalled();
    });
  });

  describe("suggestBashSessionPattern", () => {
    it("keeps the arity pattern when it covers no deny", () => {
      expect(
        suggestBashSessionPattern("systemctl restart nginx", NO_COVERED_DENIES),
      ).toEqual({
        surface: "bash",
        pattern: "systemctl restart *",
        label: 'Yes, allow bash "systemctl restart *" for this session',
      });
    });

    it("grants the exact command and names the deny the arity pattern would cover", () => {
      expect(
        suggestBashSessionPattern(
          "systemctl restart nginx",
          covering({ "systemctl restart *": ["systemctl restart trader"] }),
        ),
      ).toEqual({
        surface: "bash",
        pattern: "systemctl restart nginx",
        label:
          'Yes, allow bash "systemctl restart nginx" for this session (config denies "systemctl restart trader")',
      });
    });

    it("names every covered deny once, in the order reported", () => {
      expect(
        suggestBashSessionPattern(
          "rm -rf build",
          covering({ "rm *": ["rm -rf /srv/*", "rm -rf /", "rm -rf /srv/*"] }),
        ).label,
      ).toBe(
        'Yes, allow bash "rm -rf build" for this session (config denies "rm -rf /srv/*", "rm -rf /")',
      );
    });

    it("keeps the pattern and still names the deny when the exact command is the pattern", () => {
      expect(
        suggestBashSessionPattern("reboot", covering({ reboot: ["reboot"] })),
      ).toEqual({
        surface: "bash",
        pattern: "reboot",
        label:
          'Yes, allow bash "reboot" for this session (config denies "reboot")',
      });
    });

    it("grants an exact command holding a wildcard verbatim, which is still a glob", () => {
      expect(
        suggestBashSessionPattern(
          "rm -rf build/*",
          covering({ "rm *": ["rm -rf /srv/*"] }),
        ).pattern,
      ).toBe("rm -rf build/*");
    });

    it("grants the command with its own separators, as typed", () => {
      // The arity pattern rejoins tokens with single spaces, so for a
      // tab-separated command it never matched the command itself; the exact
      // fallback keeps the tab, so the grant matches what was asked about.
      expect(
        suggestBashSessionPattern(
          "rm\t-rf build",
          covering({ "rm *": ["rm -rf /srv/*"] }),
        ).pattern,
      ).toBe("rm\t-rf build");
    });

    it("grants the command without a leading comment line", () => {
      expect(
        suggestBashSessionPattern(
          "# restart the web tier\nsystemctl restart nginx",
          covering({ "systemctl restart *": ["systemctl restart trader"] }),
        ).pattern,
      ).toBe("systemctl restart nginx");
    });
  });
});

describe("describeGrantTarget", () => {
  it("quotes the pattern when there is exactly one grant", () => {
    expect(
      describeGrantTarget([
        { surface: "external_directory_write", pattern: "/tmp/*" },
      ]),
    ).toBe('"/tmp/*"');
  });

  it("counts the grants when there are several", () => {
    expect(
      describeGrantTarget([
        { surface: "external_directory_read", pattern: "/outside/a/*" },
        { surface: "external_directory_read", pattern: "/outside/b/*" },
        { surface: "external_directory_read", pattern: "/outside/c/*" },
      ]),
    ).toBe("3 paths");
  });

  it("quotes the shared glob when several grants derive the same pattern", () => {
    expect(
      describeGrantTarget([
        { surface: "external_directory_read", pattern: "/outside/a/*" },
        { surface: "external_directory_read", pattern: "/outside/a/*" },
      ]),
    ).toBe('"/outside/a/*"');
  });

  it("lists every pattern of several bash grants rather than counting paths", () => {
    expect(
      describeGrantTarget([
        { surface: "bash", pattern: "cd sub*" },
        { surface: "bash", pattern: "npm test*" },
      ]),
    ).toBe('"cd sub*", "npm test*"');
  });

  it("names a directory approval by its contents glob", () => {
    expect(
      describeGrantTarget([
        { surface: "external_directory", pattern: "/outside/a" },
        { surface: "external_directory", pattern: "/outside/a/*" },
      ]),
    ).toBe('"/outside/a/*"');
  });
});

describe("buildDirectionalSessionLabels", () => {
  it("names the proven direction and the widened pair for a read", () => {
    expect(buildDirectionalSessionLabels("read", '"/tmp/*"')).toEqual({
      sessionLabel: 'Yes, allow reads to "/tmp/*" for this session',
      widenedLabel: 'Yes, allow reads and writes to "/tmp/*" for this session',
    });
  });

  it("names the proven direction and the widened pair for a write", () => {
    expect(buildDirectionalSessionLabels("write", '"/tmp/*"')).toEqual({
      sessionLabel: 'Yes, allow writes to "/tmp/*" for this session',
      widenedLabel: 'Yes, allow reads and writes to "/tmp/*" for this session',
    });
  });

  it("carries a multi-grant target through both labels", () => {
    expect(buildDirectionalSessionLabels("read", "3 paths")).toEqual({
      sessionLabel: "Yes, allow reads to 3 paths for this session",
      widenedLabel: "Yes, allow reads and writes to 3 paths for this session",
    });
  });

  it("names each width's own covered denies, each once", () => {
    expect(
      buildDirectionalSessionLabels("read", '"/proj/src/*"', {
        proven: ["src/keys/*"],
        family: ["src/keys/*", "src/secrets/*", "src/keys/*"],
      }),
    ).toEqual({
      sessionLabel:
        'Yes, allow reads to "/proj/src/*" for this session (config denies "src/keys/*")',
      widenedLabel:
        'Yes, allow reads and writes to "/proj/src/*" for this session (config denies "src/keys/*", "src/secrets/*")',
    });
  });

  it("leaves a width whose list is empty unlabeled", () => {
    expect(
      buildDirectionalSessionLabels("write", '"/tmp/*"', {
        proven: [],
        family: [],
      }),
    ).toEqual({
      sessionLabel: 'Yes, allow writes to "/tmp/*" for this session',
      widenedLabel: 'Yes, allow reads and writes to "/tmp/*" for this session',
    });
  });
});

describe("buildForwardedScopeLabels", () => {
  it("names the requesting subagent on the least-privilege option", () => {
    expect(
      buildForwardedScopeLabels("Explore", [
        { surface: "bash", pattern: "git *" },
      ]).subagentLabel,
    ).toBe("This subagent ('Explore') only");
  });

  it("falls back to an anonymous subagent label", () => {
    expect(
      buildForwardedScopeLabels(null, [{ surface: "bash", pattern: "git *" }])
        .subagentLabel,
    ).toBe("This subagent only");
  });

  it("names the surface and the pattern for a single grant", () => {
    expect(
      buildForwardedScopeLabels("Explore", [
        { surface: "bash", pattern: "git *" },
      ]).servingSessionLabel,
    ).toBe(
      'The whole session — allow bash "git *" for parent and all subagents',
    );
  });

  it("names every path rather than the first when a grant covers several", () => {
    expect(
      buildForwardedScopeLabels("Explore", [
        { surface: "external_directory_read", pattern: "/outside/a/*" },
        { surface: "external_directory_read", pattern: "/outside/b/*" },
      ]).servingSessionLabel,
    ).toBe(
      "The whole session — allow external_directory 2 paths for parent and all subagents",
    );
  });

  it("names every pattern of a bash chain's grants", () => {
    expect(
      buildForwardedScopeLabels("Explore", [
        { surface: "bash", pattern: "cd sub*" },
        { surface: "bash", pattern: "npm test*" },
      ]).servingSessionLabel,
    ).toBe(
      'The whole session — allow bash "cd sub*", "npm test*" for parent and all subagents',
    );
  });

  it("names the shared family rather than a directional member", () => {
    // The scope labels are built before the dialog runs, so a direction here
    // could contradict a width the human chooses inside it (#813).
    expect(
      buildForwardedScopeLabels("Explore", [
        { surface: "external_directory_write", pattern: "/tmp/*" },
      ]).servingSessionLabel,
    ).toBe(
      'The whole session — allow external_directory "/tmp/*" for parent and all subagents',
    );
  });

  it("omits the surface when the grants do not share a family", () => {
    expect(
      buildForwardedScopeLabels("Explore", [
        { surface: "external_directory_read", pattern: "/outside/a/*" },
        { surface: "path_write", pattern: "/outside/b/*" },
      ]).servingSessionLabel,
    ).toBe("The whole session — allow 2 paths for parent and all subagents");
  });
});
