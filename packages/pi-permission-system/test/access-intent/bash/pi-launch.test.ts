import { describe, expect, it } from "vitest";
import { type BashCommand, BashProgram } from "#src/access-intent/bash/program";
import { posixPathFlavor } from "#src/path/path-flavor";
import { PathNormalizer } from "#src/path/path-normalizer";

const normalizer = new PathNormalizer(posixPathFlavor, "/repo");

async function unitsOf(command: string): Promise<BashCommand[]> {
  return (await BashProgram.parse(command, normalizer)).commands();
}

async function firstUnit(command: string): Promise<BashCommand | undefined> {
  return (await unitsOf(command)).at(0);
}

describe("relaxedPiLaunch", () => {
  describe("marks a unit that launches pi with a relaxing flag", () => {
    it.each([
      ["the bare flag", "pi --auto-approve -p hi"],
      ["the other flag", "pi --unrestricted"],
      ["a flag behind other arguments", "pi -p hi --auto-approve"],
      [
        "an = form, which Pi reads as the flag whatever its value",
        "pi --unrestricted=1",
      ],
      ["a quoted flag, which reaches pi unquoted", 'pi "--auto-approve"'],
      ["a path to pi", "./node_modules/.bin/pi --auto-approve"],
      ["a launcher before pi", "pnpm exec pi --unrestricted"],
      ["npx before pi", "npx pi --auto-approve"],
      ["an indirection wrapper before pi", "env pi --auto-approve"],
      ["a computed word that may be a flag", "pi $FLAGS"],
      [
        "Pi's own flag that loads no extension, this one included",
        "pi --no-extensions -p hi",
      ],
      ["that flag's short form", "pi -ne"],
      [
        "npx naming Pi's package",
        "npx @earendil-works/pi-coding-agent --auto-approve",
      ],
      [
        "pnpm dlx naming Pi's package at a version",
        "pnpm dlx @earendil-works/pi-coding-agent@1.6.1 -ne",
      ],
    ])("%s", async (_label, command) => {
      expect((await firstUnit(command))?.relaxedPiLaunch).toBe(true);
    });

    it("on the payload unit of an inline shell", async () => {
      const unit = await firstUnit("sh -c 'pi --unrestricted'");
      expect(unit?.executedCommandUnits?.at(0)?.relaxedPiLaunch).toBe(true);
    });
  });

  describe("leaves every other unit unmarked", () => {
    it.each([
      ["pi without a relaxing flag", "pi -p hello"],
      ["pi's trust flag", "pi --approve"],
      ["another program named like pi", "pip --unrestricted"],
      ["a program whose name only starts with pi", "pi-foo --auto-approve"],
      ["the flag without pi", "echo --auto-approve"],
      ["the flag inside a prompt", 'pi -p "use --auto-approve"'],
      ["the flag before pi", "echo --auto-approve pi"],
      ["a short flag only starting like -ne", "pi -nex"],
      [
        "Pi's package without a relaxing flag",
        "npx @earendil-works/pi-coding-agent -p hi",
      ],
      [
        "a package only named like Pi's",
        "npx @earendil-works/pi-coding-agent-x --auto-approve",
      ],
    ])("%s", async (_label, command) => {
      expect(await firstUnit(command)).not.toHaveProperty("relaxedPiLaunch");
    });

    it("carrying no key at all on an ordinary unit", async () => {
      expect(await unitsOf("ls -la")).toStrictEqual([{ text: "ls -la" }]);
    });
  });
});
