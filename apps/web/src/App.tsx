import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { ThemeProvider } from './context/ThemeContext';
import { AuthProvider, useAuth } from './context/AuthContext';
import { LandingPage } from './pages/LandingPage';
import { LoginPage, OnboardingPage, RegisterPage, VerifyOtpPage } from './pages/AuthPages';
import { ChatWorkspace } from './pages/ChatWorkspace';
import { SettingsPage } from './pages/SettingsPages';
import { AdminDashboard } from './pages/AdminDashboard';
import { JoinGroupPage } from './pages/JoinGroupPage';
import { AppLockGate } from './components/AppLockGate';

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#091014] text-brand-400">
        <Loader2 className="w-6 h-6 animate-spin" />
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace />;
  return <AppLockGate>{children}</AppLockGate>;
}

function AdminRoute({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) return null;
  if (!user) return <Navigate to="/login" replace />;
  if (user.role !== 'ADMIN' && user.role !== 'MODERATOR') return <Navigate to="/app" replace />;
  return <>{children}</>;
}

export default function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<LandingPage />} />
            <Route path="/register" element={<RegisterPage />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/verify-otp" element={<VerifyOtpPage />} />
            <Route path="/onboarding" element={<ProtectedRoute><OnboardingPage /></ProtectedRoute>} />

            <Route path="/app" element={<ProtectedRoute><ChatWorkspace initialSection="chats" /></ProtectedRoute>} />
            <Route path="/app/c/:conversationId" element={<ProtectedRoute><ChatWorkspace initialSection="chats" /></ProtectedRoute>} />
            <Route path="/app/contacts" element={<ProtectedRoute><ChatWorkspace initialSection="contacts" /></ProtectedRoute>} />
            <Route path="/app/calls" element={<ProtectedRoute><ChatWorkspace initialSection="calls" /></ProtectedRoute>} />
            <Route path="/app/search" element={<ProtectedRoute><ChatWorkspace initialSection="search" /></ProtectedRoute>} />
            <Route path="/app/notifications" element={<ProtectedRoute><ChatWorkspace initialSection="notifications" /></ProtectedRoute>} />

            <Route path="/app/settings/profile" element={<ProtectedRoute><SettingsPage initialTab="profile" /></ProtectedRoute>} />
            <Route path="/app/settings/privacy" element={<ProtectedRoute><SettingsPage initialTab="privacy" /></ProtectedRoute>} />
            <Route path="/app/settings/security" element={<ProtectedRoute><SettingsPage initialTab="security" /></ProtectedRoute>} />
            <Route path="/app/settings/devices" element={<ProtectedRoute><SettingsPage initialTab="devices" /></ProtectedRoute>} />
            <Route path="/app/settings/notifications" element={<ProtectedRoute><SettingsPage initialTab="notifications" /></ProtectedRoute>} />

            <Route path="/join/:code" element={<ProtectedRoute><JoinGroupPage /></ProtectedRoute>} />
            <Route path="/admin" element={<AdminRoute><AdminDashboard /></AdminRoute>} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </ThemeProvider>
  );
}
