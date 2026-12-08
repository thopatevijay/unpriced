// The app's only hand-written inline script, with its CSP hash (M4-01). The root layout renders it on static
// and dynamic routes alike; Next.js stamps nonces on its own scripts only, so the nonce policy allows this one
// by hash. csp.test.ts recomputes the hash: editing the script without updating it fails the test.

// Theme before first paint (docs/design/README.md §12): data-theme on <html> from prefers-color-scheme,
// following later changes. No `dark:` variants; tokens.css switches on the attribute.
export const THEME_SCRIPT = `(function(){var m=matchMedia('(prefers-color-scheme: dark)');function s(){document.documentElement.setAttribute('data-theme',m.matches?'dark':'light')}s();m.addEventListener('change',s)})();`;

/** `sha256-<base64>` of THEME_SCRIPT. */
export const THEME_SCRIPT_HASH = "sha256-hbFsjOS6Cxt4McP9T1VbwT49+YHFIPMeYs0n3WwcdQ4=";
