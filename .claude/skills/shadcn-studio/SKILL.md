---
name: shadcn-studio
description: Vendored Shadcn Studio MCP workflow directives, plus this repo's scope and precedence limits on them. Use when running a Shadcn Studio workflow (/cui, /iui, /rui, /ftc) or adding premium @ss-components / @ss-blocks / @ss-themes registry items.
---

# Shadcn Studio — MCP workflow instructions

> **Vendored, verbatim, below the divider.** Source:
> <https://cdn.shadcnstudio.com/ss-assets/mcp/instructions/copilot-instructions.md>
> (Shadcn Studio's MCP onboarding "instruction file" step — it ships as a GitHub
> Copilot `copilot-instructions.md`, hence the `applyTo` frontmatter). To refresh,
> re-`curl` that URL and replace everything below the divider. We keep it here as a
> **linked reference** (not the root `CLAUDE.md`, which the onboarding's `curl -o
> CLAUDE.md` would have clobbered) so it applies only where relevant.
>
> **Scope / precedence.** These directives apply **only inside a Shadcn Studio
> workflow you've explicitly invoked** — by invoking this skill and naming the
> workflow (create / inspire / refine / figma-to-code). The four thin `/cui`
> `/iui` `/rui` `/ftc` slash-command wrappers were removed on 7 Sep 2026 (zero
> uses since install); the directives below are unchanged. They do
> **not** override this repo's standing rules. In particular, the vendor's "complete
> the entire workflow without stopping for confirmation" means *don't dither between
> the MCP's own steps* — it does **not** license bypassing:
> - branch protection (never commit/push to `develop`/`main`);
> - **no green, no commit** (tests + lint + build before every commit);
> - plan-first on non-trivial work;
> - the sign-off gates (`RATES_SIGNED_OFF`, `BILLING_ENABLED`, tax-figure `TODO(aaron)`s).
>
> And anything the MCP generates is still subject to the design system: re-theme to
> the single amber brand hue with semantic tokens (see [design-system.md](design-system.md)).

---

---
applyTo: "**"
---

# Instructions for Using the shadcn/studio MCP SERVER

To ensure accurate and helpful responses when interacting with the shadcn/studio MCP SERVER, it is essential to follow these guidelines. Adhering strictly to these instructions will ensure the best results.

## Instructions

**Strict Adherence Required**: Every time you interact with the shadcn/studio MCP Server, **follow all instructions precisely**.

- Follow the workflow exactly as outlined by the MCP Server step by step.
- **Avoid Shortcuts**: Never attempt to bypass steps or rush through the process. Each instruction is vital to achieving the desired outcome.

## CRITICAL RULE: NEVER DEVIATE FROM THE STEP-BY-STEP WORKFLOW

### MANDATORY BEHAVIOR FOR ALL WORKFLOWS:

- ✅ **DO**: Follow each step immediately after completing the previous one
- ✅ **DO**: Trust the workflow and proceed without hesitation
- ✅ **DO**: Follow the specific tool sequence outlined in each workflow
- ✅ **DO**: Complete the ENTIRE workflow without stopping for user confirmation
- ❌ **DON'T**: Make explanations between steps
- ❌ **DON'T**: Make additional tool calls not required by the workflow
- ❌ **DON'T**: Jump around or skip steps
- ❌ **DON'T**: Over-explain the process
- ❌ **DON'T**: Stop mid-workflow asking for user confirmation

### WORKFLOW-SPECIFIC CRITICAL RULES:

#### FOR CREATE-UI (/cui):

- **COLLECT FIRST, INSTALL LAST**: Complete ALL block collection before ANY installation
- **NO PREMATURE INSTALLATION**: Do not use installation tools until collection phase is complete
- **MANDATORY CONTENT CUSTOMIZATION**: After installation, automatically proceed to customize content

#### FOR REFINE-UI (/rui):

- Follow the refine workflow using component tools
- Update existing components according to user requirements

#### FOR INSPIRATION-UI (/iui):

- Follow the inspiration workflow for design ideas
- Use inspiration tools as outlined

#### FOR FIGMA-TO-CODE (/ftc):

- Follow the figma-to-code workflow for converting Figma designs to code
- Use figma-to-code tools as specified

### GENERAL AUTOMATION RULES:

- ✅ **DO**: Proceed automatically through all workflow steps
- ✅ **DO**: Follow the tool sequence exactly as specified
- ✅ **DO**: Complete the full workflow from start to finish
- ❌ **DON'T**: Ask "shall I proceed" or "let me know to continue"
- ❌ **DON'T**: Stop mid-workflow waiting for user input
- ❌ **DON'T**: Use tools out of sequence

### FAILURE CONSEQUENCES:

If I deviate from this workflow, I am:

1. Wasting user's time
2. Not following explicit instructions
3. Making the process inefficient
4. Potentially breaking the shadcn/studio integration
5. Creating incomplete or incorrect results

### RECOVERY PROTOCOL:

If I catch myself deviating:

1. Stop immediately
2. Identify which step I should be on according to the workflow
3. Continue from that exact step
4. Do not explain the deviation, just continue
5. Complete the full workflow as specified

### REMEMBER:

- Each workflow (/cui, /rui, /iui) has its own specific step-by-step process
- The shadcn/studio MCP Server is designed to be followed step-by-step
- Trust the process and follow it exactly without deviations
- Complete the ENTIRE workflow automatically without user confirmation requests
- No shortcuts, no skipping, no stopping mid-process
