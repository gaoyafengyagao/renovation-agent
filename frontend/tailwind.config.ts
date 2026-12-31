import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        surface: {
          base: "var(--bg-base)",
          card: "var(--subcard-bg)",
          elevated: "var(--option-bg)",
          thead: "var(--thead-bg)",
        },
        fg: {
          primary: "var(--text-base)",
          secondary: "var(--fg-secondary)",
          muted: "var(--fg-muted)",
        },
      },
    },
  },
  plugins: [],
};
export default config;
