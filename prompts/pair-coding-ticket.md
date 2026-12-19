---
description: Implement ticket in pair-programming mode
argument-hint: "<ticket> [extra_instructions]"
---
Your task in this session is to implement the jira ticket $1 with me.

We will do this in a pair-programming mode where I supervise you closely and
make all the important decisions. The responsibilities split between us is:
- I perform all `git` commands that modify the index (`commit`, `checkout`,
  `push`), make decisions, and review your code line by line.
- You write code and perform analysis when needed.

We will proceed in three steps:
1. You make an analysis of the ticket. Things to address:
    - Does the ticket disagrees with the current state of the code in any
      place?
    - Are all important assertions correct?
    - Is the scope of the task unclear in any way? Or are there any
      ambiguities?
    - What are the open open design questions we need to settle before we can
      make an implementation plan? Give me your recommendation for each.
2. Once we settle the required open questions, you will make an implementation
plan divided into steps. Structure the plan so that each step represents an
easy to review slice of code changes. I will review your code after each step.
Do not worry about commits or merge requests, I will decide what is a good
place to commit or when to open an MR.
3. Once we agree on the implementation plan, you will implement it step by
step. After each step I might review your code, ask you to run an AI code
reviewer, or ask you questions about the code.

Optional extra instructions: ${@:2}
