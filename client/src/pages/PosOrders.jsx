import React, { useState, useEffect, useMemo } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { useStaffMode } from '../contexts/StaffModeContext';
import {
    subscribeToPosOrderById,
    verifyPosOrderEditCode,
    updatePosOrderDetails
} from '../services/firebase';
import PosEditOrderModal from '../components/PosEditOrderModal';
import '../styles/Orders.css';

const STATUS_BADGE = {
    pending: { label: 'Pending', bg: 'rgba(245, 158, 11, 0.16)', color: '#fbbf24' },
    preparing: { label: 'Cooking', bg: 'rgba(59, 130, 246, 0.16)', color: '#60a5fa' },
    ready: { label: 'Ready', bg: 'rgba(139, 92, 246, 0.18)', color: '#c084fc' },
    out_for_delivery: { label: 'In Transit', bg: 'rgba(14, 165, 233, 0.16)', color: '#38bdf8' },
    delivered: { label: 'Completed', bg: 'rgba(16, 185, 129, 0.16)', color: '#34d399' },
    cancelled: { label: 'Cancelled', bg: 'rgba(239, 68, 68, 0.16)', color: '#f87171' },
};

const PosOrders = ({ menuItems = [] }) => {
    const { isStaffMode } = useStaffMode();
    const [savedRefs, setSavedRefs] = useState([]);
    const [liveOrdersMap, setLiveOrdersMap] = useState({});
    const [filterTab, setFilterTab] = useState('active'); // 'active' | 'all'
    const [statusBanner, setStatusBanner] = useState('');

    // Owner Authorization Gate (never persisted — asked every single time)
    const [authTargetOrder, setAuthTargetOrder] = useState(null);
    const [ownerCodeInput, setOwnerCodeInput] = useState('');
    const [authError, setAuthError] = useState('');
    const [verifyingCode, setVerifyingCode] = useState(false);

    // Active Edit Modal state (holds verified code in memory ONLY for this edit session)
    const [editingOrderId, setEditingOrderId] = useState(null);
    const [verifiedEditCode, setVerifiedEditCode] = useState('');

    useEffect(() => {
        if (!isStaffMode) return;
        try {
            const parsed = JSON.parse(localStorage.getItem('fb_pos_orders') || '[]');
            setSavedRefs(Array.isArray(parsed) ? parsed : []);
        } catch {
            setSavedRefs([]);
        }
    }, [isStaffMode]);

    // Subscribe to each device-local POS order in real time
    useEffect(() => {
        if (!isStaffMode || savedRefs.length === 0) return;

        const unsubscribers = savedRefs
            .filter((entry) => entry?.orderId)
            .map((entry) =>
                subscribeToPosOrderById(entry.orderId, (liveOrder) => {
                    if (liveOrder) {
                        setLiveOrdersMap((prev) => ({ ...prev, [entry.orderId]: liveOrder }));
                    }
                })
            );

        return () => {
            unsubscribers.forEach((unsub) => {
                if (typeof unsub === 'function') unsub();
            });
        };
    }, [isStaffMode, savedRefs]);

    const mergedOrders = useMemo(() => {
        return savedRefs
            .map((entry) => {
                const live = liveOrdersMap[entry.orderId];
                if (live) {
                    return {
                        ...live,
                        id: live.id || entry.orderId,
                        orderReference: live.orderReference || entry.orderReference,
                        placedAt: entry.placedAt,
                    };
                }
                return {
                    id: entry.orderId,
                    orderReference: entry.orderReference,
                    orderType: entry.orderType,
                    customer: {
                        tableNumber: entry.tableNumber,
                        name: entry.customerName,
                        orderTaker: entry.orderTaker,
                    },
                    orderTaker: entry.orderTaker,
                    total: entry.total,
                    placedAt: entry.placedAt,
                    status: 'preparing',
                    _syncing: true,
                };
            })
            .filter(Boolean);
    }, [savedRefs, liveOrdersMap]);

    const activeOrders = useMemo(
        () => mergedOrders.filter((o) => ['pending', 'preparing', 'ready'].includes(o.status)),
        [mergedOrders]
    );

    const displayedOrders = filterTab === 'active' ? activeOrders : mergedOrders;
    const editingOrder = editingOrderId ? mergedOrders.find((o) => o.id === editingOrderId) : null;

    if (!isStaffMode) {
        return <Navigate to="/menu" replace />;
    }

    const handleRequestEdit = (order) => {
        if (!['pending', 'preparing', 'ready'].includes(order.status)) return;
        setAuthTargetOrder(order);
        setOwnerCodeInput('');
        setAuthError('');
    };

    const handleVerifyOwnerCode = async (e) => {
        e.preventDefault();
        const trimmed = ownerCodeInput.trim();
        if (!trimmed) {
            setAuthError('Please enter the Owner Order Edit Code.');
            return;
        }

        setVerifyingCode(true);
        setAuthError('');
        const res = await verifyPosOrderEditCode(trimmed);
        setVerifyingCode(false);

        if (res.valid) {
            const targetId = authTargetOrder.id;
            setVerifiedEditCode(trimmed);
            setOwnerCodeInput('');
            setAuthTargetOrder(null);
            setEditingOrderId(targetId);
        } else {
            setAuthError('Incorrect Owner Edit Code. Ask the Owner or Manager to enter it.');
            setOwnerCodeInput('');
        }
    };

    const handleCloseEditModal = () => {
        setEditingOrderId(null);
        setVerifiedEditCode('');
    };

    const handleSavePosEdit = async (orderId, payload) => {
        const res = await updatePosOrderDetails(orderId, payload, verifiedEditCode);
        if (res.success) {
            setVerifiedEditCode('');
            setStatusBanner('✅ Order updated and synced with Kitchen & Admin POS!');
            setTimeout(() => setStatusBanner(''), 4000);
        }
        return res;
    };

    return (
        <div className="orders-container" style={{ maxWidth: '920px', margin: '0 auto', padding: '24px 16px 60px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '20px' }}>
                <div>
                    <h1 style={{ margin: 0, fontSize: '24px', color: '#fff' }}>📋 Active POS Orders (This Device)</h1>
                    <p style={{ margin: '4px 0 0 0', fontSize: '13px', color: '#94a3b8' }}>
                        Only orders placed on this tablet/phone are shown. Owner Code is required to edit active orders.
                    </p>
                </div>
                <Link
                    to="/menu"
                    className="btn btn-primary"
                    style={{ padding: '10px 16px', fontSize: '13px', fontWeight: 700, textDecoration: 'none' }}
                >
                    + New POS Order
                </Link>
            </div>

            {statusBanner && (
                <div
                    style={{
                        backgroundColor: 'rgba(16, 185, 129, 0.14)',
                        border: '1px solid rgba(16, 185, 129, 0.45)',
                        color: '#6ee7b7',
                        padding: '12px 16px',
                        borderRadius: '10px',
                        fontSize: '13px',
                        fontWeight: 600,
                        marginBottom: '18px',
                    }}
                >
                    {statusBanner}
                </div>
            )}

            {/* Filter Pills */}
            <div style={{ display: 'flex', gap: '8px', marginBottom: '20px' }}>
                <button
                    type="button"
                    onClick={() => setFilterTab('active')}
                    style={{
                        padding: '8px 16px',
                        borderRadius: '8px',
                        border: filterTab === 'active' ? 'none' : '1px solid rgba(255,255,255,0.14)',
                        backgroundColor: filterTab === 'active' ? '#FFB400' : 'rgba(255,255,255,0.05)',
                        color: filterTab === 'active' ? '#000' : '#cbd5e1',
                        fontWeight: 700,
                        fontSize: '13px',
                        cursor: 'pointer',
                    }}
                >
                    Active ({activeOrders.length})
                </button>
                <button
                    type="button"
                    onClick={() => setFilterTab('all')}
                    style={{
                        padding: '8px 16px',
                        borderRadius: '8px',
                        border: filterTab === 'all' ? 'none' : '1px solid rgba(255,255,255,0.14)',
                        backgroundColor: filterTab === 'all' ? '#FFB400' : 'rgba(255,255,255,0.05)',
                        color: filterTab === 'all' ? '#000' : '#cbd5e1',
                        fontWeight: 700,
                        fontSize: '13px',
                        cursor: 'pointer',
                    }}
                >
                    All Recent ({mergedOrders.length})
                </button>
            </div>

            {displayedOrders.length === 0 ? (
                <div
                    style={{
                        textAlign: 'center',
                        padding: '50px 20px',
                        backgroundColor: '#14171f',
                        borderRadius: '14px',
                        border: '1px solid rgba(255,255,255,0.08)',
                    }}
                >
                    <div style={{ fontSize: '42px', marginBottom: '10px' }}>🍽️</div>
                    <h3 style={{ color: '#fff', margin: '0 0 8px 0' }}>
                        {filterTab === 'active' ? 'No Active POS Orders on This Device' : 'No POS Orders Placed on This Device Yet'}
                    </h3>
                    <p style={{ color: '#94a3b8', fontSize: '13px', margin: '0 0 18px 0' }}>
                        Place a Dine-in or Takeaway order from the Menu and it will appear here in real time.
                    </p>
                    <Link to="/menu" className="btn btn-primary" style={{ textDecoration: 'none' }}>
                        Open Menu
                    </Link>
                </div>
            ) : (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(290px, 1fr))', gap: '16px' }}>
                    {displayedOrders.map((order) => {
                        const badge = STATUS_BADGE[order.status] || STATUS_BADGE.preparing;
                        const refCode = order.orderReference || `FB-${String(order.id).slice(0, 5).toUpperCase()}`;
                        const canEdit = ['pending', 'preparing', 'ready'].includes(order.status) && !order._syncing;
                        const timeLabel = order.createdAt?.seconds
                            ? new Date(order.createdAt.seconds * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                            : order.placedAt
                                ? new Date(order.placedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                                : '';

                        return (
                            <div
                                key={order.id}
                                style={{
                                    backgroundColor: '#14171f',
                                    borderRadius: '12px',
                                    padding: '16px',
                                    border: '1px solid rgba(255,255,255,0.1)',
                                    display: 'flex',
                                    flexDirection: 'column',
                                    justifyContent: 'space-between',
                                    gap: '12px',
                                }}
                            >
                                <div>
                                    {/* Top Header */}
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '10px' }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                            <span style={{ color: '#FFB400', fontWeight: 800, fontSize: '16px' }}>#{refCode}</span>
                                            <span
                                                style={{
                                                    padding: '2px 8px',
                                                    borderRadius: '4px',
                                                    fontSize: '11px',
                                                    fontWeight: 800,
                                                    textTransform: 'uppercase',
                                                    backgroundColor: badge.bg,
                                                    color: badge.color,
                                                }}
                                            >
                                                {badge.label}
                                            </span>
                                        </div>
                                        <span style={{ fontSize: '11px', color: '#94a3b8' }}>{timeLabel}</span>
                                    </div>

                                    {/* Table / Customer Info */}
                                    <div style={{ marginBottom: '10px', fontSize: '14px', color: '#fff', fontWeight: 700 }}>
                                        {order.orderType === 'Dine-in'
                                            ? `🍽️ Table #${order.customer?.tableNumber || 'N/A'}`
                                            : `🛍️ ${order.customer?.name || 'Takeaway'}`}
                                        {(order.orderTaker || order.customer?.orderTaker) && (
                                            <span style={{ display: 'block', fontSize: '12px', fontWeight: 500, color: '#94a3b8', marginTop: '2px' }}>
                                                Waiter: {order.orderTaker || order.customer?.orderTaker}
                                            </span>
                                        )}
                                    </div>

                                    {/* Items */}
                                    {Array.isArray(order.items) && order.items.length > 0 && (
                                        <div
                                            style={{
                                                backgroundColor: '#0c0e14',
                                                borderRadius: '8px',
                                                padding: '10px',
                                                display: 'flex',
                                                flexDirection: 'column',
                                                gap: '5px',
                                            }}
                                        >
                                            {order.items.map((it, idx) => (
                                                <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px', gap: '8px' }}>
                                                    <span style={{ color: '#e2e8f0' }}>
                                                        <strong style={{ color: '#FFB400' }}>{it.quantity}x</strong> {it.name}
                                                    </span>
                                                    <span style={{ color: '#94a3b8', whiteSpace: 'nowrap' }}>
                                                        Rs. {(Number(it.unitPrice ?? it.price) || 0) * (Number(it.quantity) || 1)}
                                                    </span>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </div>

                                {/* Footer: Total & Edit / Locked */}
                                <div style={{ borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: '10px' }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                            <span style={{ fontSize: '12px', color: '#94a3b8' }}>Total</span>
                                            {order.editCount > 0 && (
                                                <span style={{
                                                    fontSize: '10px',
                                                    fontWeight: 700,
                                                    padding: '2px 6px',
                                                    borderRadius: '4px',
                                                    backgroundColor: 'rgba(255, 180, 0, 0.14)',
                                                    color: '#FFB400',
                                                }}>
                                                    Edited x{order.editCount}
                                                </span>
                                            )}
                                        </div>
                                        <span style={{ fontSize: '17px', fontWeight: 800, color: '#FFB400' }}>Rs. {order.total}</span>
                                    </div>

                                    {canEdit ? (
                                        <button
                                            type="button"
                                            onClick={() => handleRequestEdit(order)}
                                            style={{
                                                width: '100%',
                                                padding: '10px 12px',
                                                borderRadius: '8px',
                                                border: '1px solid rgba(59, 130, 246, 0.45)',
                                                backgroundColor: 'rgba(59, 130, 246, 0.15)',
                                                color: '#93c5fd',
                                                fontWeight: 700,
                                                fontSize: '13px',
                                                cursor: 'pointer',
                                            }}
                                        >
                                            🔐 Edit Order (Owner Code Required)
                                        </button>
                                    ) : (
                                        <div
                                            style={{
                                                width: '100%',
                                                textAlign: 'center',
                                                padding: '8px 10px',
                                                borderRadius: '8px',
                                                backgroundColor: 'rgba(255,255,255,0.04)',
                                                color: '#64748b',
                                                fontSize: '12px',
                                                fontWeight: 600,
                                                boxSizing: 'border-box',
                                            }}
                                        >
                                            {order.status === 'delivered'
                                                ? '🔒 Order Completed — Editing Disabled'
                                                : order.status === 'cancelled'
                                                    ? '🔒 Order Cancelled — Editing Disabled'
                                                    : 'Syncing live status...'}
                                        </div>
                                    )}
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}

            {/* Owner / Manager Code Verification Modal (Asked every single time) */}
            {authTargetOrder && (
                <div
                    onClick={() => {
                        setAuthTargetOrder(null);
                        setOwnerCodeInput('');
                        setAuthError('');
                    }}
                    style={{
                        position: 'fixed',
                        inset: 0,
                        backgroundColor: 'rgba(0,0,0,0.85)',
                        zIndex: 9998,
                        display: 'flex',
                        justifyContent: 'center',
                        alignItems: 'center',
                        padding: '16px',
                        backdropFilter: 'blur(6px)',
                    }}
                >
                    <div
                        onClick={(e) => e.stopPropagation()}
                        style={{
                            backgroundColor: '#14171f',
                            borderRadius: '14px',
                            width: '100%',
                            maxWidth: '390px',
                            padding: '24px',
                            border: '1px solid rgba(255, 180, 0, 0.4)',
                            boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.85)',
                        }}
                    >
                        <div style={{ textAlign: 'center', marginBottom: '16px' }}>
                            <div style={{ fontSize: '32px', marginBottom: '6px' }}>🔐</div>
                            <h3 style={{ margin: 0, color: '#fff', fontSize: '18px', fontWeight: 800 }}>
                                Owner / Manager Code Required
                            </h3>
                            <p style={{ margin: '6px 0 0 0', fontSize: '13px', color: '#94a3b8', lineHeight: 1.45 }}>
                                Hand device to Owner/Manager to unlock editing for{' '}
                                <strong style={{ color: '#FFB400' }}>
                                    #{authTargetOrder.orderReference || String(authTargetOrder.id).slice(0, 5).toUpperCase()}
                                </strong>
                            </p>
                        </div>

                        <form onSubmit={handleVerifyOwnerCode}>
                            <input
                                type="password"
                                value={ownerCodeInput}
                                onChange={(e) => {
                                    setOwnerCodeInput(e.target.value);
                                    setAuthError('');
                                }}
                                placeholder="Enter Owner Edit Code"
                                autoFocus
                                autoComplete="off"
                                disabled={verifyingCode}
                                style={{
                                    width: '100%',
                                    padding: '13px',
                                    fontSize: '18px',
                                    textAlign: 'center',
                                    letterSpacing: '5px',
                                    borderRadius: '8px',
                                    border: authError ? '1px solid #ef4444' : '1px solid rgba(255,255,255,0.16)',
                                    backgroundColor: '#0c0e14',
                                    color: '#FFB400',
                                    outline: 'none',
                                    boxSizing: 'border-box',
                                    marginBottom: '12px',
                                }}
                            />

                            {authError && (
                                <div style={{ color: '#fca5a5', fontSize: '12px', textAlign: 'center', fontWeight: 600, marginBottom: '12px' }}>
                                    {authError}
                                </div>
                            )}

                            <div style={{ display: 'flex', gap: '10px' }}>
                                <button
                                    type="button"
                                    disabled={verifyingCode}
                                    onClick={() => {
                                        setAuthTargetOrder(null);
                                        setOwnerCodeInput('');
                                        setAuthError('');
                                    }}
                                    style={{
                                        flex: 1,
                                        padding: '11px',
                                        borderRadius: '8px',
                                        border: '1px solid rgba(255,255,255,0.14)',
                                        backgroundColor: 'rgba(255,255,255,0.06)',
                                        color: '#e2e8f0',
                                        fontWeight: 600,
                                        cursor: 'pointer',
                                    }}
                                >
                                    Cancel
                                </button>
                                <button
                                    type="submit"
                                    disabled={verifyingCode || !ownerCodeInput.trim()}
                                    style={{
                                        flex: 1,
                                        padding: '11px',
                                        borderRadius: '8px',
                                        border: 'none',
                                        backgroundColor: '#FFB400',
                                        color: '#000',
                                        fontWeight: 800,
                                        cursor: verifyingCode || !ownerCodeInput.trim() ? 'not-allowed' : 'pointer',
                                        opacity: verifyingCode || !ownerCodeInput.trim() ? 0.55 : 1,
                                    }}
                                >
                                    {verifyingCode ? 'Checking...' : 'Unlock Edit'}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* Owner-Authorized POS Edit Modal */}
            <PosEditOrderModal
                order={editingOrder}
                orderRef={editingOrder?.orderReference || (editingOrder ? `FB-${String(editingOrder.id).slice(0, 5).toUpperCase()}` : '')}
                menuItems={menuItems}
                isOpen={!!editingOrder}
                onClose={handleCloseEditModal}
                onSave={handleSavePosEdit}
            />
        </div>
    );
};

export default PosOrders;
