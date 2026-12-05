// Tailwind v4 runs as a PostCSS plugin; the theme maps to the design tokens in
// src/app/styles/theme.css (M1-04, docs/design/README.md).
const config = {
  plugins: { "@tailwindcss/postcss": {} },
};

export default config;
