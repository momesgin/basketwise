import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  plugins: [
    vue(),
    VitePWA({
      registerType: "autoUpdate",
      manifest: {
        name: "Basketwise",
        short_name: "Basketwise",
        description: "The cheapest exact-match grocery basket across your local stores.",
        theme_color: "#1f7a4d",
        background_color: "#ffffff",
        display: "standalone",
        icons: [{ src: "icon.svg", sizes: "any", type: "image/svg+xml" }],
      },
    }),
  ],
  server: {
    proxy: { "/api": "http://127.0.0.1:3001" },
  },
});
