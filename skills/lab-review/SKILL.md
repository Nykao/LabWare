---
name: lab-review
description: Review a Lab product’s architecture, UI/UX, functionality, and ease of use as its design or implementation changes. Maintain the target Lab’s Markdown product review with evidence and verification steps.
---

# Review a Lab product

Identify the target Lab, its intended users, and what they are trying to accomplish. Read its existing review log and inspect the specification, prototype, change, or implementation under review. In a workspace with several Labs, use the named Lab’s sources and log. A shared component can affect several Labs, but a finding needs evidence for each Lab where it is recorded.

## Examine the user’s task

Trace a representative task from the user’s first action through a result they can use. For a change review, focus on the affected steps and earlier findings. Follow the data or state across component boundaries, through edits and recovery. Compare the promised outcome with what the interface exposes. Consider whether a first-time user can discover the next action, recognize an error, and recover on a supported device.

Use the strongest evidence available. Cite a requirement and section for a design question, the affected code path for an implementation finding, or the steps and observed result for a reproduced problem. Describe any predicted impact as a prediction. For evidence of usability, record what a user actually did when an observation is available.

When a working implementation exists, follow a representative change through acceptance, saving, or export, as the user would. Inspect the result they receive. If several outputs share one data source, check a consequential value against an independent reference or a known input. Record which steps ran in the core, in the interface, or with a user.

When a service connects a working core to an interface, consume one complete response as a client. For streamed work, check the final outcome and its contents. For a retry or repair, compare a successful correction with one that leaves the original problem unresolved. Deterministic provider replies can isolate the service’s behavior. Label that evidence so readers know what still needs a live-provider or usability check.

Carry the returned revision into a second ordinary edit when a user’s selection or lock should persist. If the editor stays interactive while a proposal is pending, change a nearby item before accepting. Check that the accepted result preserves that edit or gives the user a way to resolve the conflict.

For a Lab with autosave, follow a normal navigation action away from an edited project. Return or reload and check that the same draft and its latest edit can be recovered.

## Maintain the review log

Update the Lab’s existing Markdown review in place. For a first review, create `PRODUCT_REVIEW.md` alongside that Lab’s specification and identify the Lab, date, and artifact reviewed. If Labs share a review file, label each finding with its Lab. Derive checks and terminology from the product being reviewed.

Keep existing finding IDs. For a new finding, use the next available ID and describe the affected task, evidence, consequence, suggested change, and a concrete check with the expected outcome. Update a matching finding instead of duplicating it.

Keep a finding open while its question or failure remains. Record progress if a specification decision or code change addresses only part of it. Close it when evidence answers its stated check, and reopen the same ID if it recurs. Add a dated history entry naming the evidence and what changed. A repeat review of identical evidence needs only one entry unless the review yields a new observation or decision.
