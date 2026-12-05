import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.taskify.app',
  appName: 'Taskify',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
  plugins: {
    LocalNotifications: {
      iconColor: '#4F46E5',
      sound: 'taskify_alarm.wav',
    },
  },
};

export default config;
