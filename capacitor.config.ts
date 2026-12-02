import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.hyperdroid.app',
  appName: 'HyperDroid',
  webDir: 'dist',
  android: {
    allowMixedContent: false,
    backgroundColor: '#0B0C0A'
  },
  server: {
    androidScheme: 'https'
  }
};

export default config;
