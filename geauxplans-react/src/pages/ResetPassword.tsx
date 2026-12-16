import React, { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { resetPassword } from '../services/authService';
import { supabase } from '../lib/supabase';

const ResetPassword: React.FC = () => {
  const navigate = useNavigate();

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);
  const [hasRecoverySession, setHasRecoverySession] = useState<boolean | null>(null);
  // Why the link failed, in plain words (from Supabase's error in the URL).
  const [linkProblem, setLinkProblem] = useState('');
  // A scanner-safe link (?token_hash=...&type=recovery) waiting for the client's click.
  const [pendingToken, setPendingToken] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);

  // Three kinds of reset link can arrive here:
  // 1. ?token_hash=...&type=recovery — the reset email template's link. Nothing is
  //    used up until the client clicks "Continue", so email security scanners
  //    (Microsoft Defender / Safe Links) that open links ahead of the client can't
  //    spend it.
  // 2. #access_token=...&type=recovery — Supabase's default link; supabase-js
  //    (detectSessionInUrl) turns it into a session on load.
  // 3. ?code=... — the PKCE form; exchanged here.
  // A link Supabase refused arrives as #error=...&error_code=otp_expired.
  useEffect(() => {
    let cancelled = false;
    const query = new URLSearchParams(window.location.search);
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const errorCode = hash.get('error_code') || query.get('error_code');
    const errorText = hash.get('error_description') || query.get('error_description');
    const tokenHash = query.get('token_hash');
    const code = query.get('code');

    if (errorCode || errorText) {
      setLinkProblem(
        errorCode === 'otp_expired'
          ? 'This reset link was already used or has expired. Links in email are sometimes opened by email security scanners before you click them, which uses them up.'
          : (errorText || 'This password reset link is invalid or has expired.').replace(/\+/g, ' ')
      );
      setHasRecoverySession(false);
      return;
    }

    if (tokenHash && (query.get('type') || 'recovery') === 'recovery') {
      setPendingToken(tokenHash);
      return;
    }

    const settle = () =>
      supabase.auth.getSession().then(({ data: { session } }) => {
        if (!cancelled) setHasRecoverySession(!!session);
      });

    if (code) {
      supabase.auth
        .exchangeCodeForSession(code)
        .then(({ error: exchangeError }) => {
          if (cancelled) return;
          if (exchangeError) {
            setLinkProblem(exchangeError.message);
            setHasRecoverySession(false);
          } else setHasRecoverySession(true);
        })
        .catch(() => settle());
    } else {
      settle();
    }

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY' || session) {
        setHasRecoverySession(true);
      }
    });

    return () => {
      cancelled = true;
      subscription.unsubscribe();
    };
  }, []);

  const continueWithLink = async () => {
    if (!pendingToken) return;
    setVerifying(true);
    const { error: verifyError } = await supabase.auth.verifyOtp({ token_hash: pendingToken, type: 'recovery' });
    setVerifying(false);
    // Drop the token from the address bar so a refresh doesn't try it again.
    window.history.replaceState(null, '', window.location.pathname);
    setPendingToken(null);
    if (verifyError) {
      setLinkProblem(
        /expired|invalid/i.test(verifyError.message)
          ? 'This reset link was already used or has expired. Request a new one below.'
          : verifyError.message
      );
      setHasRecoverySession(false);
    } else {
      setHasRecoverySession(true);
    }
  };

  const card: React.CSSProperties = {
    maxWidth: '400px',
    margin: '0 auto',
    padding: '40px',
    border: '1px solid #eaeaea',
    borderRadius: '8px',
    textAlign: 'center',
  };

  if (pendingToken) {
    return (
      <main>
        <section className="plans-section">
          <div className="container">
            <div style={card}>
              <h1 style={{ marginBottom: '20px' }}>Reset Password</h1>
              <p style={{ color: '#707070', marginBottom: '30px' }}>Click below to choose a new password.</p>
              <button type="button" className="btn btn-primary btn-lg" style={{ width: '100%' }} disabled={verifying} onClick={continueWithLink}>
                {verifying ? 'Checking your link...' : 'Continue to reset password'}
              </button>
            </div>
          </div>
        </section>
      </main>
    );
  }

  if (hasRecoverySession === null) {
    return (
      <main>
        <section className="plans-section">
          <div className="container">
            <div style={card}>
              <p style={{ color: '#707070' }}>Checking your reset link...</p>
            </div>
          </div>
        </section>
      </main>
    );
  }

  if (hasRecoverySession === false) {
    return (
      <main>
        <section className="plans-section">
          <div className="container">
            <div style={card}>
              <h1 style={{ marginBottom: '20px', color: '#721c24' }}>Invalid Link</h1>
              <p style={{ color: '#707070', marginBottom: '30px' }}>
                {linkProblem || 'This password reset link is invalid or has expired.'}
              </p>
              <Link to="/forgot-password" className="btn btn-primary">
                Request New Reset Link
              </Link>
            </div>
          </div>
        </section>
      </main>
    );
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (password !== confirmPassword) {
      setError('Passwords do not match');
      return;
    }

    if (password.length < 8) {
      setError('Password must be at least 8 characters long');
      return;
    }

    setIsLoading(true);

    try {
      const response = await resetPassword('', password);
      if (response.success) {
        setSuccess(true);
        setTimeout(() => {
          navigate('/login');
        }, 3000);
      } else {
        setError(response.error || 'Failed to reset password');
      }
    } catch (err) {
      setError('An error occurred. Please try again.');
    } finally {
      setIsLoading(false);
    }
  };

  if (success) {
    return (
      <main>
        <section className="plans-section">
          <div className="container">
            <div
              style={{
                maxWidth: '400px',
                margin: '0 auto',
                padding: '40px',
                border: '1px solid #eaeaea',
                borderRadius: '8px',
                textAlign: 'center',
              }}
            >
              <h1 style={{ marginBottom: '20px', color: '#28a745' }}>Password Reset!</h1>
              <p style={{ color: '#707070', marginBottom: '20px' }}>
                Your password has been successfully reset.
              </p>
              <p style={{ color: '#707070', marginBottom: '30px' }}>
                Redirecting you to login...
              </p>
              <Link to="/login" className="btn btn-primary">
                Go to Login
              </Link>
            </div>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main>
      <section className="plans-section">
        <div className="container">
          <div
            style={{
              maxWidth: '400px',
              margin: '0 auto',
              padding: '40px',
              border: '1px solid #eaeaea',
              borderRadius: '8px',
            }}
          >
            <h1 style={{ textAlign: 'center', marginBottom: '10px' }}>Reset Password</h1>
            <p style={{ textAlign: 'center', color: '#707070', marginBottom: '30px' }}>
              Enter your new password below.
            </p>

            {error && (
              <div
                style={{
                  backgroundColor: '#f8d7da',
                  color: '#721c24',
                  padding: '12px 15px',
                  borderRadius: '4px',
                  marginBottom: '20px',
                  border: '1px solid #f5c6cb',
                }}
              >
                {error}
              </div>
            )}

            <form onSubmit={handleSubmit}>
              <div style={{ marginBottom: '20px' }}>
                <label style={{ display: 'block', marginBottom: '5px', fontWeight: '600' }}>
                  New Password *
                </label>
                <div style={{ position: 'relative' }}>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    minLength={8}
                    autoComplete="new-password"
                    style={{
                      width: '100%',
                      padding: '12px',
                      paddingRight: '50px',
                      border: '1px solid #eaeaea',
                      borderRadius: '4px',
                      fontSize: '16px',
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    style={{
                      position: 'absolute',
                      right: '12px',
                      top: '50%',
                      transform: 'translateY(-50%)',
                      background: 'none',
                      border: 'none',
                      cursor: 'pointer',
                      padding: '0',
                      color: '#707070',
                      fontSize: '14px',
                    }}
                  >
                    {showPassword ? 'Hide' : 'Show'}
                  </button>
                </div>
                <small style={{ color: '#707070' }}>Must be at least 8 characters</small>
              </div>

              <div style={{ marginBottom: '20px' }}>
                <label style={{ display: 'block', marginBottom: '5px', fontWeight: '600' }}>
                  Confirm New Password *
                </label>
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  required
                  minLength={8}
                  autoComplete="new-password"
                  style={{
                    width: '100%',
                    padding: '12px',
                    border: '1px solid #eaeaea',
                    borderRadius: '4px',
                    fontSize: '16px',
                  }}
                />
              </div>

              <button
                type="submit"
                className="btn btn-primary btn-lg"
                style={{ width: '100%' }}
                disabled={isLoading}
              >
                {isLoading ? 'Resetting...' : 'Reset Password'}
              </button>
            </form>

            <p style={{ textAlign: 'center', marginTop: '20px' }}>
              <Link to="/login">Back to Login</Link>
            </p>
          </div>
        </div>
      </section>
    </main>
  );
};

export default ResetPassword;
