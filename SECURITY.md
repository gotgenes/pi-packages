# Security

## Report privately

Use [Report a vulnerability](https://github.com/gotgenes/pi-packages/security/advisories/new) if someone else could use the problem to harm a user of these packages.
For example:

- A repository, file, or web page that changes a user's permission rules or runs code without their approval.
- A way to publish or alter a release of one of these packages.

Please include the package version, the steps to reproduce it, and what an attacker gains.
I maintain this project alone, so I can't promise a response time.

## Report publicly

Open a [bug report](https://github.com/gotgenes/pi-packages/issues/new/choose) if an agent's own command or tool call gets past a permission rule.
Those reports help other users adjust their rules.
pi-permission-system decides whether an action may run; it is not a sandbox.
