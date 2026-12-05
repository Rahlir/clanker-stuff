---
description: Review-fix loop until clean
argument-hint: "<what to review>"
---
Use the `code_review` tool to review:

$@

If the review finds any **critical** or **major** issues, fix them and run
`code_review` again. Repeat until there are **no critical or major issues** and
the tool **approves the changes**.

Use your own discretion when dealing with _minor_ issues. When a minor fix is
very easy to fix or significantly affects the overall code quality, fix it.

Do not overly steer the reviewer when performing the follow-up reviews. The
goal is for the external reviewer to be _as unbiased as possible_. This means
your prompt should not change much when performing the follow-up reviews.
Otherwise we risk that your judgment will affect the external reviewer and we
won't get a truly unbiased opinion.
