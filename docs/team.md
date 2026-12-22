# People and computers

## People

Open Settings, People, add someone and send them the link. Start the office with `--lan` so that other devices can reach it.

| | Look | Tasks, messages, approving, handoffs, notes | People, settings, commands, plugins |
|---|:-:|:-:|:-:|
| Viewer | yes | | |
| Member | yes | yes | |
| Owner | yes | yes | yes |

Whoever sits at the computer itself is always an owner. The link holds a secret, and Handoffice stores only its hash. A new link makes the old one useless; removing a person ends their access at once.

A member can start agents on your computer, in folders where work already happens. Only the owner can open new folders. Invite only people you would let use it.

## Several computers

Run Handoffice with `--lan` on the second computer, make a link there for the first one, and add it under Settings, Computers. Its agents then appear in your office, and you can switch to its tasks, handoffs and notes. What you may do there depends on the role of that link.

## Networks

On a local network the traffic is plain http. Use `--cert` and `--key` for https. Do not forward the port to the internet; for access from outside use a private network such as Tailscale or WireGuard.
