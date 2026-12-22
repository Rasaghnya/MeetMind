import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { GoogleSignInButton } from '../components/GoogleSignInButton';

const STUDIO_IMAGE = '/src/assets/images/meetmind_auth_studio_1797923789556.jpg';

export function AuthPage() {
  const { loginWithEmail, registerWithEmail, loginWithGoogle } = useAuth();
  const navigate = useNavigate();

  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [imgFailed, setImgFailed] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (mode === 'register') {
        await registerWithEmail(fullName.trim(), email.trim(), password);
      } else {
        await loginWithEmail(email.trim(), password);
      }
      navigate('/', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError(null);
    setGoogleBusy(true);
    try {
      await loginWithGoogle();
      navigate('/', { replace: true });
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Google sign-in was cancelled or blocked. Please allow pop-ups and try again.'
      );
    } finally {
      setGoogleBusy(false);
    }
  };

  return (
    <div className="grid min-h-screen bg-white lg:grid-cols-2">
      {/* Left: Editorial Form Column */}
      <div className="flex flex-col justify-between px-6 py-10 sm:px-12 lg:px-16">
        <div className="font-display text-xl font-bold tracking-tight text-slate-900">
          MeetMind
        </div>

        <div className="mx-auto my-12 w-full max-w-md">
          <h1 className="font-display text-3xl font-semibold tracking-tight text-slate-900">
            Turn meeting transcripts into verified records.
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-slate-600">
            Analyze conversations, separate explicit decisions from AI interpretations, trace every task to exact transcript lines, and sync deadlines to Google Calendar with reminders.
          </p>

          <div className="mt-8">
            <GoogleSignInButton
              onClick={handleGoogleSignIn}
              disabled={googleBusy || busy}
              label={googleBusy ? 'Connecting to Google...' : 'Sign in with Google'}
              className="w-full"
            />
            <p className="mt-2.5 text-xs text-slate-500">
              You can connect Google Calendar anytime from the Calendar page or Settings after signing in.
            </p>
            {error && /access_denied|403|Testing mode/i.test(error) && (
              <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs leading-relaxed text-amber-900">
                <p className="font-semibold">Google Sign-In is restricted in Testing mode</p>
                <p className="mt-1">
                  Your account must be added under <span className="font-medium">Google Auth Platform → Audience → Test users</span> in Google Cloud Console before Google allows sign-in. You can create an account or sign in with email and password below immediately.
                </p>
              </div>
            )}
          </div>

          <div className="my-6 flex items-center gap-4">
            <div className="h-px flex-1 bg-slate-200" />
            <span className="text-xs font-medium text-slate-400">or use email</span>
            <div className="h-px flex-1 bg-slate-200" />
          </div>

          <div className="mb-5 flex rounded-lg bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError(null);
              }}
              className={`flex-1 rounded-md py-1.5 text-xs font-medium transition-colors ${
                mode === 'login' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Sign in
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setError(null);
              }}
              className={`flex-1 rounded-md py-1.5 text-xs font-medium transition-colors ${
                mode === 'register' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Create account
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'register' && (
              <div>
                <label htmlFor="auth-name" className="block text-xs font-medium text-slate-700">
                  Full name
                </label>
                <input
                  id="auth-name"
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Priya Nair"
                  className="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-700 focus:outline-none"
                />
              </div>
            )}

            <div>
              <label htmlFor="auth-email" className="block text-xs font-medium text-slate-700">
                Work email
              </label>
              <input
                id="auth-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@company.com"
                className="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-700 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="auth-password" className="block text-xs font-medium text-slate-700">
                Password
              </label>
              <input
                id="auth-password"
                type="password"
                required
                minLength={mode === 'register' ? 8 : 1}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={mode === 'register' ? 'At least 8 characters' : 'Enter your password'}
                className="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-700 focus:outline-none"
              />
            </div>

            {error && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={busy || googleBusy}
              className="w-full rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-60"
            >
              {busy ? 'Please wait...' : mode === 'register' ? 'Create MeetMind Account' : 'Sign in with Email'}
            </button>
          </form>
        </div>

        <p className="text-xs text-slate-400">
          MeetMind · Evidence-backed meeting analysis and action tracking
        </p>
      </div>

      {/* Right: Calm Architectural Photography */}
      <div className="relative hidden overflow-hidden bg-slate-100 lg:block">
        {!imgFailed ? (
          <img
            src={STUDIO_IMAGE}
            alt="Minimalist architectural boardroom table in natural daylight"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="h-full w-full object-cover"
          />
        ) : (
          <div className="h-full w-full bg-gradient-to-br from-slate-200 via-slate-100 to-indigo-100" />
        )}
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-950/80 via-slate-950/35 to-transparent p-10 text-white">
          <p className="max-w-md text-sm leading-relaxed text-slate-100">
            Every decision, action item, owner, and deadline stays linked to the exact line spoken in the room—never invented, always reviewable.
          </p>
          <p className="mt-3 text-xs text-slate-300">
            Explicit decisions · Inferred interpretations · Precision &amp; recall evaluation
          </p>
        </div>
      </div>
    </div>
  );
}
