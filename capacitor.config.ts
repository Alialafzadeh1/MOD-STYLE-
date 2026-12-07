/**
 * Capacitor configuration for building the installable Android application
 * of MOD STYLE | مد استایل sharing the exact same backend, database, and auth.
 *
 * See DEPLOYMENT_AND_ANDROID.md for full Android Studio & APK build steps.
 */
const serverUrl = process.env.CAPACITOR_SERVER_URL || process.env.APP_URL || '';

const config = {
  appId: 'ir.modstyle.barbershop',
  appName: 'MOD STYLE',
  webDir: 'dist',
  bundledWebRuntime: false,
  backgroundColor: '#050505',
  ...(serverUrl
    ? {
        server: {
          url: serverUrl,
          cleartext: false,
          androidScheme: 'https',
        },
      }
    : {
        server: {
          androidScheme: 'https',
        },
      }),
  android: {
    backgroundColor: '#050505',
    allowMixedContent: false,
    captureInput: true,
    webContentsDebuggingEnabled: false,
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 1800,
      launchAutoHide: true,
      backgroundColor: '#050505',
      androidSplashResourceName: 'splash',
      showSpinner: false,
    },
    StatusBar: {
      style: 'DARK',
      backgroundColor: '#050505',
      overlaysWebView: false,
    },
    PushNotifications: {
      presentationOptions: ['badge', 'sound', 'alert'],
    },
    LocalNotifications: {
      smallIcon: 'ic_stat_modstyle',
      iconColor: '#D6A53B',
    },
  },
};

export default config;
