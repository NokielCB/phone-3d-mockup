import { defineConfig } from 'vite';
import { webCapturePlugin } from './server/capture.js';

export default defineConfig({
  plugins: [webCapturePlugin()],
});
