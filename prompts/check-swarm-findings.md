---
description: Check review swarm results and give me your read
argument-hint: "[session-ref]"
---
I ran a separate code review swarm session that reviewed your code.

Swarm session ref: ${1:-none given}

If a ref is given above, read that session with `piss show <ref>` from the
`pi-sessions` skill; do not build the corpus or search for the session.
Otherwise, find the session using `pi-sessions`.

Check each finding the swarm manager listed and give me your read. One line per
finding addressing:
- Is this a real finding?
- What is its true severity?
- Is it worth fixing?

Then give me a short recommendation on how to proceed: are we done or should we
do another pass?
