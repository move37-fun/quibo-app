# One Questions Step Design

## Intent

The Questions step is the only place where a customer answers return questions. AI Review reports document processing and offers navigation. Both token and dashboard journeys use the same question and expense surfaces. Every expense remains inspectable and recategorizable, including when an answer excludes its original category.

## Journey

AI Review shows progress and a route to Questions without asking for van details. Questions asks whether the customer uses a van, their work-use percentage (1–100 when yes), and the existing finance/acquisition and method questions. No answer on AI Review gates entry to Questions. The Questions step also asks whether the customer ever stayed away for work. Its yes answer reveals Travel & Accommodation, followed by Food with the overnight-meal warning. Its no answer leaves those merchant expenses in Not counted as expense, including a category correction control.

## Spending decisions

Van, travel, and food payments start unselected. A selected van payment receives the one saved van work-use share; an unselected payment contributes zero. Van payments remain grouped by merchant, with payment tables open initially. No per-merchant Van / Other radio appears. Phone & Internet retains a 0–100% share and no line-selection control. Other merchants use All work, Some work, or All personal. All work selects every payment and locks their individual ticks. Some work enables line ticks and automatically becomes All work or All personal at the two extremes. All personal starts with no ticks, and selecting a line moves to Some work. Other categories have no percentage input.

## Data and safety

The saved case-level stay-away answer and van roster/share, plus existing merchant confirmations and per-line dispositions, determine the calculation. The server must apply the gates independently of UI visibility. A later category correction can rescue a misclassified payment; a stale answer may not silently restore a gated expense. Repeated loads must show the saved choices. If a needed question has no answer, the Form step remains unreachable.

## Layout and verification

Categories remain the first grouping level, merchants the second. Home paperwork has its own card. Use the existing shadcn/Base UI cards, radio groups, checkboxes, tables and alerts. Verify persisted answers, zero and full percentage boundaries, selection transitions, excluded-but-correctable merchants, both Questions routes, and no question on AI Review. Run tests, lint, typecheck, build and a live browser check.
