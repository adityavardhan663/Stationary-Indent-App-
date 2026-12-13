import React, { useState } from 'react';
import { Lock, Eye, EyeOff, ShieldAlert, Loader2, AlertCircle, LogOut, CheckCircle2 } from 'lucide-react';
import {
  MIN_PASSWORD_LENGTH,
  MAX_PASSWORD_LENGTH,
  submitPasswordChange
} from '../utils/sessionSecurity';

export default function ForcePasswordChangePage({
  currentUser,
  onPasswordChanged,
  onLogout
}) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const result = await submitPasswordChange({
        currentPassword,
        newPassword,
        confirmPassword,
        token: currentUser?.token
      });

      if (!result.ok) {
        setError(result.error || 'Could not update password.');
        return;
      }

      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      onPasswordChanged({
        token: result.token,
        user: result.user
      });
    } catch (err) {
      setError(err.message || 'Network error while changing password.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="login-page-container">
      <div className="login-card" style={{ maxWidth: 480 }}>
        <div className="login-brand-header">
          <div className="login-logo-circle" style={{ background: 'linear-gradient(135deg, #f59e0b, #d97706)' }}>
            <ShieldAlert size={28} color="#fff" />
          </div>
          <h1 className="login-app-title">Stationery Indent Management System</h1>
          <p className="login-app-subtitle">Mandatory Password Update Required</p>
        </div>

        <div
          style={{
            marginBottom: 18,
            padding: '10px 14px',
            borderRadius: 8,
            background: '#fffbeb',
            border: '1px solid #fde68a',
            fontSize: 13,
            color: '#92400e'
          }}
        >
          Signed in as <strong>{currentUser?.name}</strong> (<code>{currentUser?.staffId}</code> &bull;{' '}
          {(currentUser?.role || '').toUpperCase()}). Please replace your temporary password before continuing.
        </div>

        {error && (
          <div className="login-error-alert" role="alert">
            <AlertCircle size={18} style={{ flexShrink: 0 }} />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="login-form" noValidate>
          <div className="login-field-group">
            <label htmlFor="force-current-pw" className="login-label">Current / Temporary Password</label>
            <div className="login-input-wrapper">
              <Lock size={17} className="login-input-icon" />
              <input
                id="force-current-pw"
                type={showCurrent ? 'text' : 'password'}
                className="login-input"
                placeholder="Enter current temporary password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                disabled={loading}
                required
              />
              <button
                type="button"
                className="login-eye-btn"
                onClick={() => setShowCurrent(!showCurrent)}
                aria-label={showCurrent ? 'Hide current password' : 'Show current password'}
              >
                {showCurrent ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </div>
          </div>

          <div className="login-field-group">
            <label htmlFor="force-new-pw" className="login-label">New Individual Password</label>
            <div className="login-input-wrapper">
              <Lock size={17} className="login-input-icon" />
              <input
                id="force-new-pw"
                type={showNew ? 'text' : 'password'}
                className="login-input"
                placeholder={`Minimum ${MIN_PASSWORD_LENGTH} characters`}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                disabled={loading}
                required
              />
              <button
                type="button"
                className="login-eye-btn"
                onClick={() => setShowNew(!showNew)}
                aria-label={showNew ? 'Hide new password' : 'Show new password'}
              >
                {showNew ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </div>
          </div>

          <div className="login-field-group">
            <label htmlFor="force-confirm-pw" className="login-label">Confirm New Password</label>
            <div className="login-input-wrapper">
              <Lock size={17} className="login-input-icon" />
              <input
                id="force-confirm-pw"
                type={showConfirm ? 'text' : 'password'}
                className="login-input"
                placeholder="Re-enter new password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                disabled={loading}
                required
              />
              <button
                type="button"
                className="login-eye-btn"
                onClick={() => setShowConfirm(!showConfirm)}
                aria-label={showConfirm ? 'Hide confirmation password' : 'Show confirmation password'}
              >
                {showConfirm ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </div>
          </div>

          <div
            style={{
              background: '#f8fafc',
              border: '1px solid #e2e8f0',
              borderRadius: 6,
              padding: '8px 12px',
              fontSize: 12,
              color: '#475569'
            }}
          >
            Policy: {MIN_PASSWORD_LENGTH}–{MAX_PASSWORD_LENGTH} characters, including uppercase, lowercase, numeric, and special characters. Cannot reuse your current password.
          </div>

          <button type="submit" className="login-submit-btn" disabled={loading}>
            {loading ? (
              <>
                <Loader2 size={18} className="animate-spin" />
                <span>Updating Password...</span>
              </>
            ) : (
              <>
                <CheckCircle2 size={18} />
                <span>Update Password &amp; Continue</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onLogout}
            disabled={loading}
            className="btn-secondary"
            style={{
              width: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
              marginTop: 4
            }}
          >
            <LogOut size={15} />
            <span>Sign Out</span>
          </button>
        </form>
      </div>
    </div>
  );
}
