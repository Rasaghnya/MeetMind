import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { AppShell } from './components/AppShell';
import { AuthPage } from './pages/AuthPage';
import { DashboardPage } from './pages/DashboardPage';
import { NewMeetingPage } from './pages/NewMeetingPage';
import { TranscriptViewerPage } from './pages/TranscriptViewerPage';
import { AnalysisResultsPage } from './pages/AnalysisResultsPage';
import { ActionItemsPage } from './pages/ActionItemsPage';
import { DecisionsPage } from './pages/DecisionsPage';
import { UnresolvedPage } from './pages/UnresolvedPage';
import { MeetingHistoryPage } from './pages/MeetingHistoryPage';
import { EvaluationPage } from './pages/EvaluationPage';
import { CalendarPage } from './pages/CalendarPage';
import { SettingsPage } from './pages/SettingsPage';

function AppRoutes() {
  const { isCheckingAuth, needsAuth } = useAuth();

  if (isCheckingAuth) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-slate-300 border-t-indigo-800" />
      </div>
    );
  }

  if (needsAuth) {
    return (
      <Routes>
        <Route path="/auth" element={<AuthPage />} />
        <Route path="*" element={<Navigate to="/auth" replace />} />
      </Routes>
    );
  }

  return (
    <AppShell>
      <Routes>
        <Route path="/" element={<DashboardPage />} />
        <Route path="/meetings/new" element={<NewMeetingPage />} />
        <Route path="/meetings/:id/transcript" element={<TranscriptViewerPage />} />
        <Route path="/meetings/:id/analysis" element={<AnalysisResultsPage />} />
        <Route path="/calendar" element={<CalendarPage />} />
        <Route path="/action-items" element={<ActionItemsPage />} />
        <Route path="/decisions" element={<DecisionsPage />} />
        <Route path="/unresolved" element={<UnresolvedPage />} />
        <Route path="/history" element={<MeetingHistoryPage />} />
        <Route path="/evaluation" element={<EvaluationPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AppShell>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <AppRoutes />
      </AuthProvider>
    </BrowserRouter>
  );
}
