import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { CloseIcon } from './Icons';
import { verifyOrderEditCode } from '../services/firebase';

const OwnerAuthModal = ({ isOpen, orderRef, onClose, onAuthorized }) => {
    const [code, setCode] = useState('');
    const [error, setError] = useState('');
    const [notConfigured, setNotConfigured] = useState(false);
    const [verifying, setVerifying] = useState(false);

    useEffect(() => {
        if (isOpen) {
            setCode('');
            setError('');
            setNotConfigured(false);
            setVerifying(false);
        }
    }, [isOpen, orderRef]);

    if (!isOpen) return null;

    const handleSubmit = async (e) => {
        e.preventDefault();
        const trimmed = code.trim();
        if (!trimmed) {
            setError('Please enter the Owner Order Edit Code.');
            return;
        }

        setVerifying(true);
        setError('');
        setNotConfigured(false);

        const res = await verifyOrderEditCode(trimmed);
        setVerifying(false);

        if (res.notConfigured) {
            setNotConfigured(true);
            setCode('');
            return;
        }

        if (res.valid) {
            setCode('');
            onAuthorized();
        } else {
            setError('Incorrect Owner Edit Code. Access denied.');
            setCode('');
        }
    };

    return (
        <div
            className="modal-overlay"
            onClick={onClose}
            style={{
                position: 'fixed',
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
                backgroundColor: 'rgba(0,0,0,0.85)',
                zIndex: 2200,
                display: 'flex',
                justifyContent: 'center',
                alignItems: 'center',
                padding: '16px',
                backdropFilter: 'blur(6px)'
            }}
        >
            <div
                className="modal-content"
                onClick={(e) => e.stopPropagation()}
                style={{
                    backgroundColor: 'var(--surface-card, #14171f)',
                    borderRadius: '14px',
                    width: '95%',
                    maxWidth: '410px',
                    padding: '26px',
                    border: '1px solid rgba(255, 180, 0, 0.35)',
                    boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.85)'
                }}
            >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '14px' }}>
                    <div>
                        <div style={{ fontSize: '26px', marginBottom: '4px' }}>🔐</div>
                        <h3 style={{ margin: 0, fontSize: '18px', fontWeight: 800, color: '#fff' }}>
                            Owner Authorization Required
                        </h3>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        style={{
                            background: 'none',
                            border: 'none',
                            color: 'var(--text-secondary)',
                            cursor: 'pointer',
                            padding: '4px'
                        }}
                        aria-label="Close authorization modal"
                    >
                        <CloseIcon width={20} height={20} />
                    </button>
                </div>

                <p style={{ margin: '0 0 18px 0', fontSize: '13px', color: 'var(--text-secondary, #94a3b8)', lineHeight: 1.5 }}>
                    Enter the Owner Order Edit Code to edit <strong style={{ color: 'var(--color-accent, #FFB400)' }}>#{orderRef}</strong>. This code is required every time for anti-fraud protection.
                </p>

                {notConfigured && (
                    <div
                        style={{
                            backgroundColor: 'rgba(255, 180, 0, 0.12)',
                            border: '1px solid rgba(255, 180, 0, 0.45)',
                            borderRadius: '8px',
                            padding: '12px',
                            marginBottom: '16px',
                            fontSize: '13px',
                            color: '#fde68a'
                        }}
                    >
                        <div style={{ fontWeight: 700, marginBottom: '6px' }}>Order Edit Code Not Set Yet</div>
                        <div style={{ marginBottom: '8px' }}>
                            Set your secret Owner Order Edit Code in Settings before editing orders.
                        </div>
                        <Link
                            to="/settings"
                            onClick={onClose}
                            style={{
                                display: 'inline-block',
                                color: '#000',
                                backgroundColor: '#FFB400',
                                padding: '6px 12px',
                                borderRadius: '6px',
                                fontWeight: 700,
                                textDecoration: 'none',
                                fontSize: '12px'
                            }}
                        >
                            Go to Settings →
                        </Link>
                    </div>
                )}

                <form onSubmit={handleSubmit}>
                    <input
                        type="password"
                        value={code}
                        onChange={(e) => {
                            setCode(e.target.value);
                            setError('');
                        }}
                        placeholder="Enter Owner Edit Code"
                        autoFocus
                        autoComplete="off"
                        disabled={verifying}
                        style={{
                            width: '100%',
                            padding: '12px 14px',
                            fontSize: '16px',
                            textAlign: 'center',
                            letterSpacing: '4px',
                            borderRadius: '8px',
                            border: error ? '1px solid #ef4444' : '1px solid var(--surface-border, rgba(255,255,255,0.15))',
                            backgroundColor: 'var(--surface-elevated, #1d222d)',
                            color: '#fff',
                            outline: 'none',
                            boxSizing: 'border-box',
                            marginBottom: '12px'
                        }}
                    />

                    {error && (
                        <div style={{ color: '#fca5a5', fontSize: '12px', marginBottom: '12px', textAlign: 'center', fontWeight: 600 }}>
                            {error}
                        </div>
                    )}

                    <div style={{ display: 'flex', gap: '10px' }}>
                        <button
                            type="button"
                            onClick={onClose}
                            className="btn btn-secondary"
                            style={{ flex: 1, padding: '10px', fontSize: '13px' }}
                            disabled={verifying}
                        >
                            Cancel
                        </button>
                        <button
                            type="submit"
                            disabled={verifying || !code.trim()}
                            style={{
                                flex: 1,
                                padding: '10px',
                                fontSize: '13px',
                                fontWeight: 800,
                                borderRadius: '8px',
                                border: 'none',
                                backgroundColor: 'var(--color-accent, #FFB400)',
                                color: '#000',
                                cursor: verifying || !code.trim() ? 'not-allowed' : 'pointer',
                                opacity: verifying || !code.trim() ? 0.6 : 1
                            }}
                        >
                            {verifying ? 'Verifying...' : 'Verify & Edit'}
                        </button>
                    </div>
                </form>
            </div>
        </div>
    );
};

export default OwnerAuthModal;
