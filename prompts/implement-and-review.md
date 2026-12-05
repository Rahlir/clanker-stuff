---
description: Implement a feature, then review-fix loop until clean
argument-hint: "<task>"
---
Implement:

$@

After implementation is complete, use the `code_review` tool to review your
changes. If the review finds any **critical** or **major** issues, fix them
and run `code_review` again. Repeat until no critical or major issues remain
and the `code_review` tool approves the changes.

Use your own discretion when dealing with _minor_ issues. When a minor fix is
very easy to fix or significantly affects the overall code quality, fix it.

Do not overly steer the reviewer when performing the follow-up reviews. The
goal is for the external reviewer to be _as unbiased as possible_. This means
your prompt should not change much when performing the follow-up reviews.
Otherwise we risk that your judgment will affect the external reviewer and we
won't get a truly unbiased opinion.
