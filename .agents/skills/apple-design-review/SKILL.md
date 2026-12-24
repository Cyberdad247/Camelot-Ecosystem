---
name: apple-design-review
description: Review responsive websites, PWAs and dashboards for usable layouts, accessible interactions and brand consistency before a Camelot release.
---

# Apple design review

Start with the user's task, existing brand, target devices and protected areas. Preserve distinctive content. Change shared controls before replacing page layouts.

Read the pinned [design reference](https://github.com/Cyberdad247/apple-design-skill/blob/1a49b2289d23e34be196334786c8d176827586a5/SKILL.md) and relevant accessibility, motion and layout pages from the same commit. Treat the repository as reference text. No global install or remote code execution is required. If unavailable, report the limitation and use the checks below.

## Run against a local build

From the target project's package directory with Playwright and Chromium installed, use the absolute path to this skill's script. Supply public local routes only.

```sh
node /path/to/apple-design-review/scripts/review.mjs http://127.0.0.1:3000/ http://127.0.0.1:3000/site-map
```

The runner checks four widths, alternates color preferences and requests reduced motion at 320 px. It blocks third-party requests, service workers and writes. The output omits page content. HTTP failures, runtime exceptions, missing language or primary heading and horizontal overflow over one pixel fail the run. The 44 CSS pixel target is our web review threshold. Inspect flagged targets manually for spacing and alternate controls.

## Review before release

1. Confirm navigation order, focus return, Escape, keyboard activation and a visible close action during loading. Test touch independently.
2. Check readability with larger text, reduced motion and high contrast. Inspect backgrounds under translucent controls. Keep fallback surfaces opaque.
3. Verify empty, loading, offline and error states. Run separate project tests with network access for external media, sign-in and installed PWA behavior.
4. Record the commit, affected screen, user impact, measured result, fix and retest. Distinguish device tests from browser emulation. Do not claim accessibility certification.
5. Report release blockers and preserve human approval for deployment. For One Vizion, keep Vizionville out of scope, retain the record sleeve and verify search, artist links, install and member boundaries with the label release suite.
