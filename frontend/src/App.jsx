import { BrowserRouter, Routes, Route, Navigate, Outlet, useOutletContext } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ChatProvider } from './context/ChatContext';
import AuthPage from './pages/AuthPage';
import DocumentsPage from './pages/DocumentsPage';
import ChatPage from './pages/ChatPage';
import ChatWorkspace from './pages/ChatWorkspace';
import NotesPage from './pages/NotesPage';
import Sidebar from './components/Sidebar';
import { createNote } from './api/notesApi';
import toast from 'react-hot-toast';

function ProtectedLayoutInner() {
  const handleSaveNote = async (msg) => {
    try {
      const title = msg.content.slice(0, 60) + (msg.content.length > 60 ? '…' : '');
      await createNote(title, msg.content, msg.chat_id ?? null, msg.id ?? null);
      toast.success('Saved as note!');
    } catch {
      toast.error('Failed to save note');
    }
  };

  return (
    <div className="flex h-screen overflow-hidden bg-gray-50">
      <Sidebar />
      <div className="flex flex-col flex-1 min-w-0 overflow-hidden">
        <Outlet context={{ onSaveNote: handleSaveNote }} />
      </div>
    </div>
  );
}

function ProtectedLayout() {
  const { user } = useAuth();
  if (!user) return <Navigate to="/login" replace />;
  return (
    <ChatProvider>
      <ProtectedLayoutInner />
    </ChatProvider>
  );
}

function WorkspaceRoute() {
  const { onSaveNote } = useOutletContext() || {};
  return <ChatWorkspace onSaveNote={onSaveNote} />;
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
            {/* Legacy routes */}
            <Route path="/" element={<DocumentsPage />} />
            <Route path="/chat" element={<ChatPage />} />
            {/* New workspace routes */}
            <Route path="/workspace" element={<WorkspaceRoute />} />
            <Route path="/notes" element={<NotesPage />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
