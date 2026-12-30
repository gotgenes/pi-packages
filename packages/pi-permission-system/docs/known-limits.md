# Known limits

What the `path` and `external_directory` rules do not catch in a `bash` command.

A rule over bash text is not a boundary.
The extension reads the common ways a command names a path and checks those, which catches ordinary mistakes.
It does not confine the command: a shell can reach a file in ways its text does not show.
Without a sandbox, these checks are all there is between an allowed `bash` call and your files.
If you need to know that a command cannot reach a file, run Pi in a container, a VM, or another sandbox.

The file tools (`read`, `write`, `edit`, `ls`, `find`, `grep`) hand over their path as an argument, so the first three sections do not apply to them.

Each entry below says what gets through, with a command that shows it.
Unless an entry names another rule, the command runs with `"external_directory": "deny"` and everything else allowed.
Most are left as they are on purpose; [ADR 0017] says which gaps are still fixed, and why the rest are not.
If one of these affects you, [open an issue](https://github.com/gotgenes/pi-packages/issues): a report from a user is a reason to fix it.

## Paths the command does not spell out

- **A path held in a variable.**
  `D=~/old; rm -rf "$D"`

  To be asked about deletions like this, add `"rm *$*": "ask"` under `bash`, after your broader rules.
  It covers `rm` only: `find "$D" -delete` still runs.

- **A path the shell computes.**
  `rm -rf "$(cat list.txt)"`, `cat ${HOME:-/tmp}/x`, `rm -rf "${HOME:?}/old"`

  Plain `$HOME/x` and `$PWD/x` are read.
  The `rm *$*` rule above asks for the two deletions here as well.

- **A path inside another program.**
  `python3 -c 'open("/etc/hosts").read()'`, a heredoc fed to an interpreter, `./clean.sh`, `make clean`

  A shell given its script inline (`bash -c '…'`, `eval '…'`) asks instead.

- **Another user's home directory.**
  `cat ~root/x`

## Paths written in a form that is not read

- **A backslash or `$'…'` inside a path.**
  `cat /et\c/passwd` gets past a `path` deny on `/etc/passwd`.
  Ordinary quotes are understood, so `cat /et'c'/passwd` is denied.

- **Braces that decide where a path leads.**
  Braces are not expanded, so a path that leaves the working directory only because of what is inside them is not seen by `external_directory`: `cat {..,y}/z`, `cat src/{../../x,y}`, `rm -rf {/tmp/a,/tmp/b}`.
  When the part before the braces already leads outside, as in `cat ../{x,z}`, a rule on everything outside the working directory catches it.

- **A wildcard or braces, against a rule that names one path.**
  `cat .e*` and `cat .{env,foo}` get past a `path` deny on `.env`, and `rm -rf ~/ol*` gets past one on `~/old`.
  The rule is compared with the text as typed, not with the files it stands for.
  With `"external_directory": "deny"`, `rm -rf ~/ol*` is denied.

- **A value attached to a short option.**
  `tar -f/tmp/x -t` is not checked, while `tar -f /tmp/x -t` and `tar --file=/tmp/x -t` are.

- **A `name=path` argument.**
  `make PREFIX=/usr/local install`

- **A `file://` URL.**
  `curl file:///etc/passwd`

## Paths that lead somewhere else

- **A symlink followed by `..`.**
  The extension removes the `..` before it follows the link, and the system does the opposite.
  If `~/ok/link` points at `~/vault/inner`, then `cat ~/ok/link/../secret` reads `~/vault/secret` but is checked as `~/ok/secret`.

- **A `..` that cannot be resolved.**
  After a `cd` to a directory the extension cannot work out, and for a path such as `/tmp/../x` on Windows, a path is compared as typed.
  With `path` allowing `src/*`, `cd "$D" && cat src/../secrets/x` is allowed.

- **A directory change that is not followed.**
  A `cd` inside `if`, a loop, or `$(…)`, a `pushd`, and an option such as `tar -C` do not change where later paths are looked up.
  `if true; then cd /etc; cat ./passwd; fi`, `pushd /etc && cat ./passwd`, and `tar -C /etc -cf - passwd` get past a `path` deny on `/etc/passwd`.
  With `"external_directory": "deny"`, naming `/etc` is denied in each.

- **A `cd` that fails or is skipped.**
  A `cd` that is followed is taken to succeed.
  `false && cd build; cat ../x` reads a file outside the working directory, and is checked as if it ran in `build`.

- **A `cd` to a computed directory.**
  `cd "$(git rev-parse --show-toplevel)/.." && rm -rf other`

  To be asked about these, add `"cd *$*": "ask"` under `bash`.

- **A new file with a bare name.**
  `touch notes.txt` gets past a `path` deny on `notes.txt` when the file does not exist yet, because nothing marks the word as a path.
  A redirect (`echo x > notes.txt`), a name with a slash (`touch ./notes.txt`), and a file that already exists are all checked.

## How rules behave

- **A deny on what is inside a directory does not cover the directory.**
  With `"~/old/*": "deny"` under `path`, `rm -rf ~/old/cache` is denied, and `rm -rf ~/old` is not.
  Write both `"~/old": "deny"` and `"~/old/*": "deny"`.
  A command on a parent, such as `rm -rf ~` or `grep -r key ~`, is still not covered, and neither is the `grep` tool run on one.
  A deny on everything outside the working directory (`"external_directory": "deny"`) covers a parent there; one that names only `~/old` does not.

- **Behind a wrapper, a search pattern is read as a path.**
  `grep /foo f` runs, but `time grep /foo f` is denied, because `/foo` is taken for a path outside the working directory.
  It can also loosen a `bash` rule: `time sed s/a/b/ f` is matched as if `s/a/b/` were a file in the working directory, so an allow on `sed /path/to/project/*` covers it.
  The same goes for `rg`, `awk`, and other commands that take a pattern first.

- **A write inside `bash -c` or `eval` is not self-protected.**
  `bash -c 'echo x > .pi/agents/a.md'` gets an ordinary ask, which [auto-approve](configuration.md#auto-approve) or an authorizer link can answer.
  The same write outside the quotes asks a human ([Self-protection](configuration.md#self-protection)).

## Gaps with an open issue

These are due to be fixed or are still being decided.
An entry leaves this list when its fix ships.

Paths:

- `rm -rf $HOME`, with no quotes and nothing after it, gets past an `external_directory` deny; `rm -rf "$HOME"` does not ([#1209]).
- `cd -P /etc && cat ./passwd` gets past a `path` deny on `/etc/passwd` ([#1210]).
- A path in `dd if=` or `of=` is never checked ([#1244]).
  Until it is, `"dd *": "ask"` under `bash` asks about every `dd`.
- `rm -rf ~/My\ Files` gets past a `path` deny on `~/My Files`; `rm -rf ~/"My Files"` does not ([#1245]).

Which command a wrapper runs:

- With `"rm *": "deny"` under `bash`, `/usr/bin/time --out cat rm x` is read as running `cat`, because GNU `time` accepts the shortened `--out` ([#1057]).
- With the same rule, `find . -exec cat {} \; -exec rm -rf x \;` is read as running only `cat` ([#1187]).
- When a non-breaking space joins `nohup` to the next word, approving the command for the session offers `nohup *`, which covers more than what ran ([#1065]).

[ADR 0017]: https://github.com/gotgenes/pi-packages/blob/main/packages/pi-permission-system/docs/decisions/0017-bash-path-reading-is-best-effort.md
[#1057]: https://github.com/gotgenes/pi-packages/issues/1057
[#1065]: https://github.com/gotgenes/pi-packages/issues/1065
[#1187]: https://github.com/gotgenes/pi-packages/issues/1187
[#1209]: https://github.com/gotgenes/pi-packages/issues/1209
[#1210]: https://github.com/gotgenes/pi-packages/issues/1210
[#1244]: https://github.com/gotgenes/pi-packages/issues/1244
[#1245]: https://github.com/gotgenes/pi-packages/issues/1245
