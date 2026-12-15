import * as Sentry from '@sentry/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createRouter, RouterProvider } from '@tanstack/react-router';
import { PostHogProvider } from 'posthog-js/react';
import { StrictMode } from 'react';
import ReactDOM from 'react-dom/client';
import { PathNotFound } from './components/path-not-found';
import { useNotificationStore } from './components/profile/notification-prefs.store';
import { routeTree } from './routeTree.gen';

if ('serviceWorker' in navigator) {
  window.addEventListener('load', async () => {
    try {
      const registration = await navigator.serviceWorker.register('/sw.js');
      console.log('Service Worker registered:', registration);

      // Update service worker with stored preferences
      const prefs = useNotificationStore.getState().prefs;
      if (prefs.enabled) {
        const sync = await navigator.storage.getDirectory();
        const fileHandle = await sync.getFileHandle('notification-prefs.json', {
          create: true,
        });
        const writable = await fileHandle.createWritable();
        await writable.write(JSON.stringify(prefs));
        await writable.close();
      }
    } catch (error) {
      console.error('Service Worker registration failed:', error);
    }
  });
}

Sentry.init({
  dsn: import.meta.env.VITE_SENTRY_DSN,
  sendDefaultPii: true,
  beforeBreadcrumb(breadcrumb) {
    const url = breadcrumb.data?.url;
    if (typeof url === 'string' && /\/telegram\/link\/?(?:[?#]|$)/.test(url)) {
      return null;
    }
    return breadcrumb;
  },
});

const postHogOptions = {
  api_host: import.meta.env.VITE_PUBLIC_POSTHOG_HOST,
  session_recording: {
    // The Telegram settings API returns a short-lived credential in its response.
    recordBody: false,
    recordHeaders: false,
  },
};

const queryClient = new QueryClient();

// Set up a Router instance
const router = createRouter({
  routeTree,
  defaultPreload: 'intent',
  defaultNotFoundComponent: PathNotFound,
});

// Register things for typesafety
declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

const rootElement = document.getElementById('app')!;

if (!rootElement.innerHTML) {
  const root = ReactDOM.createRoot(rootElement, {
    // Callback called when an error is thrown and not caught by an ErrorBoundary.
    onUncaughtError: Sentry.reactErrorHandler((error, errorInfo) => {
      console.warn('Uncaught error', error, errorInfo.componentStack);
    }),
    // Callback called when React catches an error in an ErrorBoundary.
    onCaughtError: Sentry.reactErrorHandler(),
    // Callback called when React automatically recovers from errors.
    onRecoverableError: Sentry.reactErrorHandler(),
  });

  root.render(
    <StrictMode>
      <PostHogProvider
        apiKey={import.meta.env.VITE_PUBLIC_POSTHOG_KEY}
        options={postHogOptions}
      >
        <QueryClientProvider client={queryClient}>
          <RouterProvider router={router} />
        </QueryClientProvider>
      </PostHogProvider>
    </StrictMode>,
  );
}
