# Contributing

Thanks for looking. One person runs Fareleaf in spare time, so replies can take a few weeks, and I
may say no to good work that I can't maintain.

## The license, up front

Fareleaf's code is public, but it is not "open source": nobody else may sell it (see
[LICENSE](./LICENSE)). What you send for inclusion, in a pull request or in an issue, comes in under
the plain [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0), without the no-selling
condition, and I publish it as part of the project under the project's license. That covers a
typed-out receipt or a list of receipt words as much as code.

You keep your copyright and can reuse your own work anywhere. I may change the project's license or
sell a version later, and that could include your contribution. If that doesn't sit right with you, a
bug report is just as welcome. There is no contributor agreement to sign. If you need different
terms, say so in the pull request; I can only merge what I can take under Apache 2.0.

## Nothing real, ever

Everything on GitHub is public, and copies can outlast a deletion.

- **No real receipts, reports or backup files**, even blurred or cropped. A backup holds every receipt
  and your profile.
- To show a receipt problem, type out its lines and change the shop, address, date, amounts, names and
  card digits. Keep the layout, the wording and the way numbers and dates are written.
- Take screenshots from a made-up report.

I delete issues that show real personal details. I can't delete a pull request, only hide it, so never
put real data in one. Report security problems
[privately](https://github.com/Jwtc2000/Receipts-Express/security/advisories/new), not in an issue.

## What helps

- **Bug reports**, with steps, device and browser.
- **Made-up receipts** that copy the layout of a real one from another country.
- **Receipt words in other languages**, such as "total", "tax" and month names.
- **Small fixes with a test.** No need to ask first.

**Open an issue first** for a new feature or a new dependency. For a dependency, name its license.
MIT, BSD, ISC and Apache 2.0 are fine, and anything else needs asking first. Licenses in the GPL family
don't fit, because they forbid adding a condition like the no-selling one.

**I will decline**

- accounts, analytics, ads, or anything that sends data off the device
- changes that break the rules in [AGENTS.md](./AGENTS.md), which protect saved data, old backups and
  report figures
- large restyles and rewrites
- translations of the app's screens, for now: the text isn't set up for it
- changes to the license, the name, the logo, or the build and deploy files (`.github/`, `ci/`,
  `Jenkinsfile`)

## Pull requests

1. Work in your fork. Run `npm run typecheck` and `npm test`.
2. Commit with your GitHub no-reply address. I can't take commits that use any other address, so that
   no private one is published by accident. To get yours, turn on "Keep my email addresses private"
   under Settings, Emails on GitHub, and set it as `user.email` in git.
3. Sign off each commit with `git commit -s`. This certifies the
   [Developer Certificate of Origin](https://developercertificate.org/): that you have the right to
   submit the work. Where the certificate speaks of the license indicated in the file, that means
   Apache 2.0 here. A name you go by and your no-reply address are enough.
4. Fill in the pull request template.

I can't merge a pull request until the Apache 2.0 box in the template is ticked and every commit is
signed off. GitHub's own terms otherwise treat a contribution as made under the repository's license,
and here that includes the no-selling condition.

GitHub's checks may wait for me to start them. Pull requests from forks can't get every required check,
so once I've reviewed yours I copy it to a branch here, merge it from there, and close yours with a
link. The merged commit names you as co-author, and I credit you in the [changelog](./CHANGELOG.md) if
you want that. I'm the only one who approves and merges.

## Only submit what is yours

Don't submit code copied from a project whose license Apache 2.0 can't absorb, or code your employer may
own. Work written as part of a job can belong to the employer from the start, and some contracts reach
further. If there is any chance of that, get written permission first.

## AI help

AI help is fine. I use it on this project too. If you submit it, you answer for it:

- Say that AI helped, and with what. No product names are needed.
- Be able to explain the change, and say what you tested yourself.
- Don't list AI tools as authors or co-authors, or link to chats.
- The sign-off is your own statement. Don't let an AI tool add it for you.

I close unchecked bulk output, and bug reports nobody has reproduced, without a long reply.

## Conduct

Be decent to people. I may close, lock or block without a debate.

## Forks and the name

You may fork the code under the project's license, but that does not include the Fareleaf™ name, logo or
app icon. Please give a published fork its own. The
[README](./README.md#forks-and-the-fareleaf-name) has the details.
