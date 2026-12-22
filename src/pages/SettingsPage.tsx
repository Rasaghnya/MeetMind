import { useState, type FormEvent } from 'react';
import { Download } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiRequest, downloadAuthenticatedFile } from '../lib/api';
import { GoogleSignInButton } from '../components/GoogleSignInButton';

export function SettingsPage() {
  const { user, refreshUser, calendarConnected, calendarEmail, connectGoogleCalendar, disconnectGoogleCalendar } = useAuth();

  const [fullName, setFullName] = useState(user?.full_name || '');
  const [thinkingLevel, setThinkingLevel] = useState<'low' | 'medium' | 'high'>(user?.default_thinking_level || 'medium');
  const [includeSuggestions, setIncludeSuggestions] = useState(user?.include_ai_suggestions ?? true);
  const [defaultReminder, setDefaultReminder] = useState<number>(user?.default_reminder_minutes ?? 30);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');

  const [saving, setSaving] = useState(false);
  const [pwSaving, setPwSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await apiRequest('/api/auth/me', {
        method: 'PATCH',
        body: JSON.stringify({
          full_name: fullName.trim(),
          default_thinking_level: thinkingLevel,
          include_ai_suggestions: includeSuggestions,
          default_reminder_minutes: defaultReminder,
        }),
      });
      await refreshUser();
      setNotice('Workspace preferences saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save preferences.');
    } finally {
      setSaving(false);
    }
  };

  const handleChangePassword = async (e: FormEvent) => {
    e.preventDefault();
    setPwSaving(true);
    setError(null);
    setNotice(null);
    try {
      await apiRequest('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      setNotice('Password updated. Other active sessions have been signed out.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to change password.');
    } finally {
      setPwSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900">
          Settings
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Manage your profile, analysis depth preferences, Google Calendar connection, and data exports.
        </p>
      </div>

      {notice && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800">{notice}</div>}
      {error && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-700">{error}</div>}

      {/* Profile & Analysis Preferences */}
      <form onSubmit={(e) => void handleSaveProfile(e)} className="rounded-xl border border-slate-200 bg-white p-6 space-y-5">
        <h2 className="text-sm font-semibold text-slate-900">Profile &amp; Analysis Preferences</h2>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="block text-xs font-medium text-slate-700">Display name</label>
            <input type="text" required value={fullName} onChange={(e) => setFullName(e.target.value)} className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700">Account email</label>
            <input type="email" disabled value={user?.email || ''} className="mt-1.5 w-full rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm text-slate-500" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700">Default reasoning depth</label>
            <select value={thinkingLevel} onChange={(e) => setThinkingLevel(e.target.value as 'low' | 'medium' | 'high')} className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm">
              <option value="low">Low (fastest)</option>
              <option value="medium">Medium (balanced)</option>
              <option value="high">High (deepest nuance)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700">Default Calendar reminder</label>
            <select value={defaultReminder} onChange={(e) => setDefaultReminder(Number(e.target.value))} className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm">
              <option value={0}>At deadline time</option>
              <option value={15}>15 minutes before</option>
              <option value={30}>30 minutes before</option>
              <option value={60}>1 hour before</option>
              <option value={180}>3 hours before</option>
              <option value={1440}>1 day before</option>
            </select>
          </div>
        </div>

        <label className="flex items-center gap-2.5 text-sm text-slate-700">
          <input type="checkbox" checked={includeSuggestions} onChange={(e) => setIncludeSuggestions(e.target.checked)} className="h-4 w-4 rounded border-slate-300 text-indigo-800" />
          <span>Include clearly labeled AI suggestions separately from explicit decisions</span>
        </label>

        <div className="pt-1">
          <button type="submit" disabled={saving} className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-60">
            {saving ? 'Saving...' : 'Save Preferences'}
          </button>
        </div>
      </form>

      {/* Google Calendar Connection */}
      <section className="rounded-xl border border-slate-200 bg-white p-6">
        <h2 className="text-sm font-semibold text-slate-900">Google Calendar Connection</h2>
        {calendarConnected ? (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-4">
            <p className="text-sm text-slate-700">
              Connected to <span className="font-medium text-slate-900">{calendarEmail || 'Google Calendar'}</span>
            </p>
            <button type="button" onClick={disconnectGoogleCalendar} className="rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50">
              Disconnect Calendar
            </button>
          </div>
        ) : (
          <div className="mt-3 space-y-3">
            <p className="text-sm text-slate-600">
              Connect your Google Calendar account to import upcoming meetings and push action-item deadlines as events with reminders.
            </p>
            <GoogleSignInButton
              onClick={() => {
                setError(null);
                void connectGoogleCalendar().catch((err) => setError(err instanceof Error ? err.message : 'Connection failed.'));
              }}
              label="Connect Google Calendar"
            />
          </div>
        )}
      </section>

      {/* Password & Export */}
      <div className="grid gap-6 lg:grid-cols-2">
        <form onSubmit={(e) => void handleChangePassword(e)} className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
          <h2 className="text-sm font-semibold text-slate-900">Change Password</h2>
          <input type="password" required value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} placeholder="Current password" className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm" />
          <input type="password" required minLength={8} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="New password (min 8 chars)" className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm" />
          <button type="submit" disabled={pwSaving} className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-60">
            {pwSaving ? 'Updating...' : 'Update Password'}
          </button>
        </form>

        <section className="rounded-xl border border-slate-200 bg-white p-6">
          <h2 className="text-sm font-semibold text-slate-900">Export Workspace Data</h2>
          <p className="mt-2 text-sm text-slate-600">
            Download all meetings, transcripts, decisions, action items, unresolved points, and evidence references belonging to your account as JSON.
          </p>
          <button
            type="button"
            onClick={() => void downloadAuthenticatedFile('/api/export/workspace', 'meetmind-workspace-export.json')}
            className="mt-4 inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" /> Export All Data (JSON)
          </button>
        </section>
      </div>
    </div>
  );
}
