import { useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate, Outlet } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ChatProvider } from './context/ChatContext';
import AuthPage from './pages/AuthPage';
import DocumentsPage from './pages/DocumentsPage';
import NotesPage from './pages/NotesPage';
import ChatPage from './pages/ChatPage';
import SettingsPage from './pages/SettingsPage';
import ArchivePage from './pages/ArchivePage';
import AdminPage from './pages/AdminPage';
import Sidebar from './components/Sidebar';
import { applyTheme, watchSystemTheme } from './utils/theme';
import { requestNotificationPermission } from './utils/notifications';

function ProtectedLayoutInner() {
  return (
    <div className="flex h-screen overflow-hidden bg-gray-50">
      <Sidebar />
      <div className="flex flex-col flex-1 min-w-0 overflow-hidden">
        <Outlet />
      </div>
    </div>
  );
}

function ProtectedLayout() {
  const { user, authReady } = useAuth();

  // Apply the signed-in user's saved theme/accent as soon as it's known,
  // and re-apply if the OS color scheme changes while on "System".
  useEffect(() => {
    if (!user) return;
    applyTheme(user.theme, user.accent_color);
    return watchSystemTheme(() => user.theme);
  }, [user?.theme, user?.accent_color]);

  // Ask for OS notification permission once, only if the user has notifications enabled.
  useEffect(() => {
    if (user?.notifications_enabled) requestNotificationPermission();
  }, [user?.notifications_enabled]);

  if (!authReady) return (
    <div className="flex h-screen items-center justify-center bg-gray-50">
      <div className="w-8 h-8 border-4 border-indigo-500 border-t-transparent rounded-full animate-spin" />
    </div>
  );
  if (!user) return <Navigate to="/login" replace />;
  return (
    <ChatProvider>
      <ProtectedLayoutInner />
    </ChatProvider>
  );
}

function AdminRoute() {
  const { user, authReady } = useAuth();
  if (!authReady) return null;
  if (!user?.is_admin) return <Navigate to="/workspace" replace />;
  return <Outlet />;
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Toaster
          position="top-right"
          toastOptions={{
            style: { borderRadius: '12px', fontSize: '14px' },
            success: { iconTheme: { primary: '#6366f1', secondary: '#fff' } },
          }}
        />
        <Routes>
          <Route path="/login" element={<AuthPage />} />
          <Route element={<ProtectedLayout />}>
            <Route path="/"          element={<DocumentsPage />} />
            <Route path="/workspace" element={<DocumentsPage />} />
            <Route path="/chat"      element={<ChatPage />} />
            <Route path="/notes"     element={<NotesPage />} />
            <Route path="/settings"  element={<SettingsPage />} />
            <Route path="/archive"   element={<ArchivePage />} />
            {/* Admin routes — extra client guard; server also checks is_admin */}
            <Route element={<AdminRoute />}>
              <Route path="/admin" element={<AdminPage />} />
            </Route>
          </Route>
          <Route path="*" element={<Navigate to="/workspace" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
