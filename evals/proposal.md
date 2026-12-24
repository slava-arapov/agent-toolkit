## Stage 2.6 — Test review
In the main thread, before adding a test, identify the user-visible failure
it would catch and check whether existing coverage would already catch it.
Prefer the smallest clear set that protects the contract.

After implementation review and again after each feedback iteration, inspect
the final behavior against tests from the entire task, including untracked
files, earlier iterations and unchanged cases for the affected behavior.
Do this even if the latest edit changed only production code. Leave unrelated
coverage alone.

- For each case, ask what could break in the product while the other tests
  still pass. Drop obsolete expectations, redundant examples and checks
  that only exercise their own setup, a library or incidental call order.
  Replace a weak check with a behavior test only if it fills a real gap.
- Keep distinct boundaries, failure paths and meaningful regression examples
  even when outputs match. Weigh the likelihood and impact of the failure
  against maintenance cost. Avoid churn in an already adequate suite.
- Run the affected tests after cleanup. Report gaps and checks you could not run.
