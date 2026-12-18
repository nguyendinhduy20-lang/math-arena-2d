import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.matharena.fighter2d',
  appName: 'Toán Chiến 2D',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
    cleartext: true,
  },
  android: {
    backgroundColor: '#0a0705',
    allowMixedContent: true,
    webContentsDebuggingEnabled: false,
  },
};

export default config;
