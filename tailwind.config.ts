import type { Config } from "tailwindcss";
import themeShades from "./scripts/theme-shades.json";

// Modo oscuro: los colores que cambian con el tema salen de variables por papel
// (fondo, letra, borde) que define src/app/theme-colors.css (generado por
// scripts/theme-colors.mjs). En claro valen lo mismo que la paleta de Tailwind.
type Role = keyof typeof themeShades.shades;
const themed = (role: Role) =>
  Object.fromEntries(
    [...themeShades.grays, ...themeShades.colored].map((hue) => [
      hue,
      Object.fromEntries(
        themeShades.shades[role][themeShades.grays.includes(hue) ? "gray" : "colored"].map((shade) => [
          shade,
          `rgb(var(--${role}-${hue}-${shade}) / <alpha-value>)`,
        ]),
      ),
    ]),
  );

/**
 * bg-white: la superficie de las tarjetas (oscura en modo oscuro). Con poca
 * opacidad (bg-white/20, el vidrio sobre las tarjetas de color) sigue blanco.
 */
const surfaceWhiteColor = ({ opacityValue }: { opacityValue?: string }) => {
  if (opacityValue === undefined) return "rgb(var(--bg-white))";
  const alpha = Number(opacityValue);
  return Number.isNaN(alpha) || alpha >= 0.5 ? `rgb(var(--bg-white) / ${opacityValue})` : `rgb(255 255 255 / ${opacityValue})`;
};
// Tailwind acepta un color que es función (lo llama con la opacidad), pero sus tipos no lo dicen
const surfaceWhite = surfaceWhiteColor as unknown as string;

export default {
  darkMode: "class",
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      backgroundColor: { ...themed("bg"), white: surfaceWhite },
      gradientColorStops: { ...themed("bg"), white: surfaceWhite },
      textColor: { ...themed("tx"), brand: { DEFAULT: "rgb(var(--tx-brand) / <alpha-value>)" } },
      borderColor: { ...themed("bd"), DEFAULT: "rgb(var(--bd-gray-default) / <alpha-value>)" },
      ringColor: themed("bd"),
      ringOffsetColor: { white: "rgb(var(--bg-white) / <alpha-value>)" },
      colors: {
        background: "var(--background)",
        foreground: "var(--foreground)",
        // Tema de la app (ver globals.css): tinta, fondo y color de marca
        ink: {
          DEFAULT: "rgb(var(--ink) / <alpha-value>)",
          2: "rgb(var(--ink-2) / <alpha-value>)",
          3: "rgb(var(--ink-3) / <alpha-value>)",
          4: "rgb(var(--ink-4) / <alpha-value>)",
        },
        canvas: "rgb(var(--canvas) / <alpha-value>)",
        brand: {
          DEFAULT: "rgb(var(--brand) / <alpha-value>)",
          dark: "rgb(var(--brand-dark) / <alpha-value>)",
          soft: "rgb(var(--brand-soft) / <alpha-value>)",
        },
        notion: {
          bg: "var(--notion-bg)",
          sidebar: "var(--notion-sidebar)",
          hover: "var(--notion-hover)",
          selected: "var(--notion-selected)",
          text: "var(--notion-text)",
          "text-2": "var(--notion-text-2)",
          "text-3": "var(--notion-text-3)",
          border: "var(--notion-border)",
          "border-2": "var(--notion-border-2)",
          blue: "#2383E2",
          "blue-bg": "rgba(35,131,226,0.14)",
          red: "#EB5757",
          "red-bg": "rgba(235,87,87,0.14)",
          yellow: "#DFAB01",
          "yellow-bg": "rgba(223,171,1,0.14)",
          green: "#0F7B6C",
          "green-bg": "rgba(15,123,108,0.14)",
          purple: "#9065B0",
          "purple-bg": "rgba(144,101,176,0.14)",
        },
      },
      fontFamily: {
        notion: [
          "var(--font-geist-sans)",
          "ui-sans-serif",
          "-apple-system",
          "BlinkMacSystemFont",
          '"Segoe UI"',
          "Helvetica",
          "Arial",
          "sans-serif",
        ],
        "notion-mono": [
          "SFMono-Regular",
          "Menlo",
          "Consolas",
          '"PT Mono"',
          '"Liberation Mono"',
          "Courier",
          "monospace",
        ],
      },
      fontSize: {
        "notion-xs": ["11px", { lineHeight: "1.4" }],
        "notion-sm": ["12px", { lineHeight: "1.5" }],
        "notion-base": ["14px", { lineHeight: "1.5" }],
        "notion-content": ["16px", { lineHeight: "1.5" }],
      },
      boxShadow: {
        // Sombras que apenas se notan (estilo «Fintech moderna»): la tarjeta se
        // separa del fondo por su color, no por la sombra
        sm: "0 1px 2px rgb(20 20 43 / 0.05)",
        md: "0 1px 2px rgb(20 20 43 / 0.05), 0 8px 20px -12px rgb(20 20 43 / 0.14)",
        hero: "0 12px 24px -14px rgb(76 48 230 / 0.5)",
        "notion-sm":
          "rgba(15,15,15,0.1) 0px 0px 0px 1px, rgba(15,15,15,0.1) 0px 2px 4px",
        notion:
          "rgba(15,15,15,0.05) 0px 0px 0px 1px, rgba(15,15,15,0.1) 0px 3px 6px, rgba(15,15,15,0.2) 0px 9px 24px",
        "notion-float":
          "rgba(15,15,15,0.1) 0px 0px 0px 1px, rgba(15,15,15,0.2) 0px 5px 10px, rgba(15,15,15,0.4) 0px 15px 40px",
      },
      borderRadius: {
        notion: "3px",
        "notion-md": "6px",
        "notion-lg": "8px",
      },
      keyframes: {
        "slide-in-from-bottom": {
          "0%": { transform: "translateY(100%)", opacity: "0" },
          "100%": { transform: "translateY(0)", opacity: "1" },
        },
        "fade-in": {
          "0%": { opacity: "0" },
          "100%": { opacity: "1" },
        },
        "slide-in-left": {
          "0%": { transform: "translateX(-8px)", opacity: "0" },
          "100%": { transform: "translateX(0)", opacity: "1" },
        },
      },
      animation: {
        "slide-in-from-bottom-4": "slide-in-from-bottom 0.3s ease-out",
        "fade-in": "fade-in 0.15s ease-out",
        "slide-in-left": "slide-in-left 0.15s ease-out",
      },
    },
  },
  plugins: [],
} satisfies Config;
