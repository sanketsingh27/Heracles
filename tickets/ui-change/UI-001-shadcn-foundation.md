# UI-001: Set up Radix shadcn and map the Heracles theme

Status: Implemented and independently reviewed  
PR: 1  
Depends on: None

## Probe

`src/main.tsx:3` loads `styles/globals.css`, which already imports Tailwind, Heracles tokens, and typography. `styles/globals.css:17` already defines the `.dark` variant. `utils/cx.ts:36` extends Tailwind Merge so typography classes survive alongside text colors. A stock `cn` utility and second set of global tokens would bypass that setup. The [shadcn CLI](https://ui.shadcn.com/docs/cli) supports `init --base radix` and `add --dry-run`.

## Work

Preview Radix shadcn setup and required registry items in an isolated worktree. Put shared components under `components/ui`. Keep the current Vite config, aliases, stylesheet entry, fonts, spacing, and Remix icons. Map shadcn background, foreground, borders, ring, and radius to the existing Heracles values. Route `cn` through `cx` instead of adding a second merge policy. Prepare only the controls used in UI-002 and UI-003; add `Card` with UI-005 if needed. Keep date and file controls native.

Likely files: `components.json`, `components/ui/`, `styles/globals.css`, `styles/theme.css`, `utils/cx.ts`, `package.json`, and `package-lock.json`.

## Registry preview

`npx --yes shadcn@latest add button badge input label textarea table spinner select radio-group accordion sheet --dry-run` previewed the 11 matching `components/ui/*.tsx` files. The listed dependencies were `class-variance-authority` and the Radix slot, label, select, radio-group, accordion, and dialog packages. The copied recipes use Remix icons instead of the preview's Lucide imports. The MIT notice is retained in `components/ui/LICENSE.shadcn`.

## Acceptance

- [ ] Record the dry-run file and dependency list and retain the required license notices. No template overwrites, second reset, second dark selector, new icon set, or provider changes.
- [ ] Render a replacement button, field, select, accordion, and the Radix Sheet in the local app as part of the PR 1 browser pass. Check the existing theme in light and dark, visible keyboard focus, and that a Heracles typography class and text color both apply.
- [ ] `npm run check` and `npm run build` pass on the final PR. Apply the [common PR gate](README.md#gate-for-each-pr).
