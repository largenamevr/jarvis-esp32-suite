import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  base: './',
  define: {
    global: 'globalThis',
  },
  plugins: [react({ include: /\.[jt]sx?$/ })],
  esbuild: {
    loader: 'jsx',
    include: /.*\.(js|jsx)$/,
    exclude: /node_modules/,
  },
  optimizeDeps: {
    esbuildOptions: {
      loader: { '.js': 'jsx' },
    },
  },
  resolve: {
    alias: {
      'react-native': 'react-native-web',
      'react-native-svg': path.resolve(__dirname, 'src/shims/react-native-svg.jsx'),
      '@react-native-async-storage/async-storage': path.resolve(__dirname, 'src/shims/async-storage.js'),
      'expo-status-bar': path.resolve(__dirname, 'src/shims/expo-status-bar.js'),
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
