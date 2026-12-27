import React, { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import {
    subscribeToOrders,
    subscribeToInventory,
    updateOrderStatus,
    updateOrderDetails,
    reconcileOrderInventory,
    getServerTimestamp,
    subscribeToRiders,
    assignOrderToRider
} from '../services/firebase';
import { useToast } from '../context/ToastContext';
import { useCashierShift } from '../context/CashierShiftContext';
import { THERMAL_80MM_BASE_CSS } from '../utils/printStyles';
import ConfirmModal from '../components/ConfirmModal';
import EditOrderModal from '../components/EditOrderModal';
import OwnerAuthModal from '../components/OwnerAuthModal';
import {
    SearchIcon,
    FilterIcon,
    PrinterIcon,
    CheckIcon,
    ClockIcon,
    CloseIcon,
    RidersIcon,
    EditIcon,
    EyeIcon,
    EyeOffIcon
} from '../components/Icons';
import '../styles/admin.css';

// Helper for permanent human-readable order references
const getOrderRef = (order) => {
    if (!order) return 'FB-ORDER';
    return order.orderReference || (order.id ? `FB-${order.id.slice(0, 5).toUpperCase()}` : 'FB-ORDER');
};

// HTML escaping helper for safe thermal receipt rendering
const escapeHtml = (str) => {
    if (str === null || str === undefined) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
};

// Helper for computing added/removed item deltas between old and updated order items
const computeOrderItemDiff = (oldItems = [], newItems = []) => {
    const toKey = (it) => `${it.id || it.name || ''}::${JSON.stringify(it.selectedVariations || {})}`;
    const mapOld = new Map();
    const mapNew = new Map();

    (oldItems || []).forEach((it) => {
        const k = toKey(it);
        const prev = mapOld.get(k);
        mapOld.set(k, {
            name: it.name,
            variations: it.selectedVariations || {},
            qty: (prev?.qty || 0) + (Number(it.quantity) || 1)
        });
    });

    (newItems || []).forEach((it) => {
        const k = toKey(it);
        const prev = mapNew.get(k);
        mapNew.set(k, {
            name: it.name,
            variations: it.selectedVariations || {},
            qty: (prev?.qty || 0) + (Number(it.quantity) || 1)
        });
    });

    const changes = [];
    const allKeys = new Set([...mapOld.keys(), ...mapNew.keys()]);
    allKeys.forEach((k) => {
        const o = mapOld.get(k);
        const n = mapNew.get(k);
        const delta = (n?.qty || 0) - (o?.qty || 0);
        if (delta !== 0) {
            const meta = n || o;
            changes.push({
                type: delta > 0 ? 'add' : 'remove',
                qty: Math.abs(delta),
                name: meta.name,
                variations: meta.variations
            });
        }
    });
    return changes;
};

// Helper for Pakistani WhatsApp chat links
const formatPakistaniWhatsAppUrl = (phone, text = '') => {
    if (!phone) return '#';
    const digits = String(phone).replace(/[^0-9]/g, '');
    let cleanPhone = digits;
    if (cleanPhone.startsWith('0')) {
        cleanPhone = '92' + cleanPhone.slice(1);
    } else if (!cleanPhone.startsWith('92') && cleanPhone.length === 10) {
        cleanPhone = '92' + cleanPhone;
    }
    return `https://wa.me/${cleanPhone}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
};

// --- Countdown Timer Component (45-min kitchen prep countdown) ---
const CountdownTimer = ({ startTime, durationMinutes = 45 }) => {
    const [timeLeft, setTimeLeft] = useState(`${durationMinutes}:00`);
    const [isOverdue, setIsOverdue] = useState(false);

    useEffect(() => {
        if (!startTime) return;

        const updateTimer = () => {
            const startMs = startTime.seconds ? startTime.seconds * 1000 : new Date(startTime).getTime();
            if (isNaN(startMs)) return;

            // Clamp elapsed >= 0 so minor device-vs-server clock skew can never inflate the countdown above durationMinutes
            const elapsed = Math.max(0, Date.now() - startMs);
            const maxMs = durationMinutes * 60 * 1000;
            const remaining = maxMs - elapsed;

            if (remaining <= 0) {
                setTimeLeft('00:00');
                setIsOverdue(true);
            } else {
                const clamped = Math.min(maxMs, remaining);
                const minutes = Math.floor(clamped / 60000);
                const seconds = Math.floor((clamped % 60000) / 1000);
                setTimeLeft(`${minutes}:${seconds.toString().padStart(2, '0')}`);
                setIsOverdue(false);
            }
        };

        updateTimer();
        const interval = setInterval(updateTimer, 1000);

        return () => clearInterval(interval);
    }, [startTime, durationMinutes]);

    return (
        <div style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            color: isOverdue ? '#ef4444' : '#10b981',
            fontWeight: 700,
            fontSize: '12px',
            backgroundColor: 'rgba(0,0,0,0.4)',
            padding: '4px 8px',
            borderRadius: '4px',
            border: `1px solid ${isOverdue ? 'rgba(239, 68, 68, 0.3)' : 'rgba(16, 185, 129, 0.3)'}`
        }} title="45-minute kitchen prep countdown">
            <ClockIcon width={14} height={14} />
            <span>{isOverdue ? 'Overdue' : `${timeLeft} left`}</span>
        </div>
    );
};

const getStatusColor = (status) => {
    switch (status) {
        case 'pending': return { bg: 'rgba(245, 158, 11, 0.15)', text: '#f59e0b', border: '#f59e0b', label: 'Pending' };
        case 'preparing': return { bg: 'rgba(59, 130, 246, 0.15)', text: '#3b82f6', border: '#3b82f6', label: 'Cooking' };
        case 'ready': return { bg: 'rgba(139, 92, 246, 0.15)', text: '#8b5cf6', border: '#8b5cf6', label: 'Ready' };
        case 'out_for_delivery': return { bg: 'rgba(6, 182, 212, 0.15)', text: '#06b6d4', border: '#06b6d4', label: 'In Transit' };
        case 'delivered': return { bg: 'rgba(16, 185, 129, 0.15)', text: '#10b981', border: '#10b981', label: 'Delivered' };
        case 'cancelled': return { bg: 'rgba(239, 68, 68, 0.15)', text: '#ef4444', border: '#ef4444', label: 'Cancelled' };
        default: return { bg: 'rgba(255,255,255,0.08)', text: '#94a3b8', border: '#94a3b8', label: status || 'Unknown' };
    }
};

// --- Order Details Modal ---
const OrderDetailsModal = ({
    order,
    orderRef,
    isOpen,
    onClose,
    onUpdateStatus,
    onPrint,
    onPrintToken,
    riders,
    onAssignRider,
    onRequestCancel,
    onEdit
}) => {
    const [selectedRiderId, setSelectedRiderId] = useState(order?.assignedRiderId || '');

    useEffect(() => {
        setSelectedRiderId(order?.assignedRiderId || '');
    }, [order]);

    if (!isOpen || !order) return null;

    const handleAssignRider = () => {
        if (selectedRiderId && onAssignRider) {
            const rider = riders.find(r => r.id === selectedRiderId);
            if (rider) {
                onAssignRider(order.id, selectedRiderId, rider.name);
            }
        }
    };

    const statusColors = getStatusColor(order.status);
    const orderTakerName = order.orderTaker || order.customer?.orderTaker;
    const cashierName = order.cashierName || order.cashSettledByCashierName;

    return (
        <div className="modal-overlay" onClick={onClose} style={{
            position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
            backgroundColor: 'rgba(0,0,0,0.85)', zIndex: 2000,
            display: 'flex', justifyContent: 'center', alignItems: 'center', padding: '20px',
            backdropFilter: 'blur(6px)'
        }}>
            <div className="modal-content" onClick={e => e.stopPropagation()} style={{
                backgroundColor: 'var(--surface-card, #14171f)', borderRadius: '14px', width: '95%', maxWidth: '780px',
                maxHeight: '90vh', overflowY: 'auto', border: '1px solid var(--surface-border, rgba(255,255,255,0.1))',
                boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.8)'
            }}>
                <div style={{ padding: '28px' }}>
                    {/* Header */}
                    <div className="modal-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', borderBottom: '1px solid var(--surface-border)', paddingBottom: '16px', marginBottom: '20px' }}>
                        <div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                <h2 style={{ fontSize: '22px', color: 'var(--text-primary, #fff)', margin: 0, fontWeight: 800 }}>
                                    #{orderRef}
                                </h2>
                                <span className="badge" style={{
                                    backgroundColor: statusColors.bg,
                                    color: statusColors.text,
                                    border: `1px solid ${statusColors.border}`,
                                    padding: '3px 10px',
                                    borderRadius: '4px',
                                    fontSize: '11px',
                                    fontWeight: 700,
                                    textTransform: 'uppercase'
                                }}>
                                    {statusColors.label}
                                </span>
                                {order.orderType && (
                                    <span className="badge" style={{
                                        backgroundColor: 'var(--surface-elevated, #1d222d)',
                                        color: 'var(--text-secondary, #94a3b8)',
                                        padding: '3px 8px',
                                        borderRadius: '4px',
                                        fontSize: '11px',
                                        fontWeight: 600
                                    }}>
                                        {order.orderType === 'Delivery' ? '🛵 Delivery' : order.orderType === 'Dine-in' ? '🍽️ Dine-in' : '🛍️ Takeaway'}
                                    </span>
                                )}
                            </div>
                            <div style={{ fontSize: '12px', color: 'var(--text-muted, #64748b)', marginTop: '4px' }}>
                                System ID: {order.id}
                            </div>
                        </div>

                        <button
                            onClick={onClose}
                            style={{
                                background: 'none', border: 'none', color: 'var(--text-secondary)',
                                cursor: 'pointer', padding: '6px', borderRadius: '50%'
                            }}
                            aria-label="Close dialog"
                        >
                            <CloseIcon width={22} height={22} />
                        </button>
                    </div>

                    {/* Modal Grid */}
                    <div className="modal-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '20px', marginBottom: '20px' }}>
                        {/* Customer Information */}
                        <div className="modal-section" style={{ backgroundColor: 'var(--surface-elevated, #1d222d)', padding: '16px', borderRadius: '8px' }}>
                            <h3 style={{ fontSize: '14px', color: 'var(--color-accent, #FFB400)', margin: '0 0 12px 0', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                                Customer & Destination
                            </h3>
                            {order.orderType === 'Dine-in' ? (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px' }}>
                                        <span style={{ color: 'var(--text-secondary)' }}>Service Type:</span>
                                        <strong style={{ color: 'var(--color-accent)' }}>Dine-In</strong>
                                    </div>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '15px' }}>
                                        <span style={{ color: 'var(--text-secondary)' }}>Table Number:</span>
                                        <strong style={{ color: '#fff', fontSize: '18px' }}>
                                            Table #{order.customer?.tableNumber || 'N/A'}
                                        </strong>
                                    </div>
                                </div>
                            ) : (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px' }}>
                                        <span style={{ color: 'var(--text-secondary)' }}>Customer Name:</span>
                                        <strong style={{ color: '#fff' }}>{order.customer?.name || 'Guest'}</strong>
                                    </div>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '13px' }}>
                                        <span style={{ color: 'var(--text-secondary)' }}>Phone Number:</span>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                            <a href={`tel:${order.customer?.phone}`} style={{ color: 'var(--color-accent)', textDecoration: 'none', fontWeight: 600 }}>
                                                {order.customer?.phone || 'N/A'}
                                            </a>
                                            {order.customer?.phone && (
                                                <a
                                                    href={formatPakistaniWhatsAppUrl(
                                                        order.customer.phone,
                                                        `Hi ${order.customer?.name || 'Customer'}! This is Fine Burger regarding your order #${orderRef}.`
                                                    )}
                                                    target="_blank"
                                                    rel="noreferrer"
                                                    style={{
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        gap: '4px',
                                                        padding: '3px 8px',
                                                        backgroundColor: 'rgba(37, 211, 102, 0.15)',
                                                        color: '#25D366',
                                                        border: '1px solid rgba(37, 211, 102, 0.35)',
                                                        borderRadius: '4px',
                                                        fontSize: '11px',
                                                        fontWeight: 700,
                                                        textDecoration: 'none'
                                                    }}
                                                    title="Chat with Customer on WhatsApp"
                                                >
                                                    <span>💬</span>
                                                    <span>WhatsApp</span>
                                                </a>
                                            )}
                                        </div>
                                    </div>
                                    {order.orderType === 'Delivery' && (
                                        <>
                                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px', borderTop: '1px solid rgba(255,255,255,0.06)', paddingTop: '6px' }}>
                                                <span style={{ color: 'var(--text-secondary)' }}>Address:</span>
                                                <strong style={{ maxWidth: '65%', textAlign: 'right', color: '#fff', wordBreak: 'break-word' }}>
                                                    {order.customer?.address || 'N/A'}
                                                </strong>
                                            </div>
                                            {order.customer?.location?.lat && order.customer?.location?.lng && (
                                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '6px', backgroundColor: 'rgba(16, 185, 129, 0.1)', padding: '4px 8px', borderRadius: '4px' }}>
                                                    <span style={{ color: '#10B981', fontSize: '11px', fontWeight: 700 }}>🎯 Exact Pinned GPS</span>
                                                    <a
                                                        href={`https://www.google.com/maps/dir/?api=1&destination=${order.customer.location.lat},${order.customer.location.lng}`}
                                                        target="_blank"
                                                        rel="noreferrer"
                                                        style={{ color: 'var(--color-accent)', fontSize: '11px', fontWeight: 700, textDecoration: 'underline' }}
                                                    >
                                                        Open in Maps ↗
                                                    </a>
                                                </div>
                                            )}
                                        </>
                                    )}
                                </div>
                            )}

                            {order.assignedRiderName && (
                                <div style={{ marginTop: '12px', paddingTop: '10px', borderTop: '1px solid rgba(255,255,255,0.08)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                    <span style={{ color: 'var(--text-secondary)', fontSize: '13px' }}>Assigned Rider:</span>
                                    <span style={{ color: '#10b981', fontWeight: 700, fontSize: '13px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                        <RidersIcon width={14} height={14} /> {order.assignedRiderName}
                                    </span>
                                </div>
                            )}

                            {/* Staff Attribution */}
                            {(orderTakerName || cashierName) && (
                                <div style={{ marginTop: '12px', paddingTop: '10px', borderTop: '1px solid rgba(255,255,255,0.08)', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                                    {orderTakerName && (
                                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px' }}>
                                            <span style={{ color: 'var(--text-secondary)' }}>Order Taker / Waiter:</span>
                                            <strong style={{ color: '#10b981' }}>👨‍🍳 {orderTakerName}</strong>
                                        </div>
                                    )}
                                    {cashierName && (
                                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px' }}>
                                            <span style={{ color: 'var(--text-secondary)' }}>Cashier:</span>
                                            <strong style={{ color: '#3b82f6' }}>🏷️ {cashierName}</strong>
                                        </div>
                                    )}
                                </div>
                            )}
                        </div>

                        {/* Order Items & Payment */}
                        <div className="modal-section" style={{ backgroundColor: 'var(--surface-elevated, #1d222d)', padding: '16px', borderRadius: '8px' }}>
                            <h3 style={{ fontSize: '14px', color: 'var(--color-accent, #FFB400)', margin: '0 0 12px 0', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                                Items ({order.items?.length || 0})
                            </h3>
                            <div style={{ maxHeight: '180px', overflowY: 'auto', paddingRight: '4px' }}>
                                {order.items?.map((item, idx) => {
                                    const itemPrice = item.unitPrice || item.price;
                                    return (
                                        <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px', fontSize: '13px' }}>
                                            <div>
                                                <span style={{ color: 'var(--color-accent)', fontWeight: 700, marginRight: '6px' }}>
                                                    {item.quantity}x
                                                </span>
                                                <span style={{ color: '#fff', fontWeight: 500 }}>{item.name}</span>
                                                {item.selectedVariations && Object.values(item.selectedVariations).length > 0 && (
                                                    <div style={{ color: 'var(--text-muted)', fontSize: '11px', marginTop: '2px' }}>
                                                        {Object.values(item.selectedVariations).join(', ')}
                                                    </div>
                                                )}
                                            </div>
                                            <div style={{ color: '#fff', fontWeight: 600 }}>
                                                Rs. {itemPrice * item.quantity}
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>

                            <div style={{ borderTop: '1px solid rgba(255,255,255,0.1)', marginTop: '12px', paddingTop: '8px' }}>
                                {order.deliveryFee ? (
                                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '4px' }}>
                                        <span>Delivery Fee</span>
                                        <span>Rs. {order.deliveryFee}</span>
                                    </div>
                                ) : null}
                                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '15px', fontWeight: 800 }}>
                                    <span style={{ color: '#fff' }}>Total Amount</span>
                                    <span style={{ color: 'var(--color-accent)' }}>Rs. {order.total}</span>
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* Anti-Scam Edit Audit History */}
                    {Array.isArray(order.editHistory) && order.editHistory.length > 0 && (
                        <div style={{
                            backgroundColor: 'rgba(255, 180, 0, 0.06)',
                            border: '1px solid rgba(255, 180, 0, 0.25)',
                            borderRadius: '8px',
                            padding: '12px 14px',
                            marginBottom: '18px'
                        }}>
                            <h4 style={{ margin: '0 0 8px 0', fontSize: '12px', color: 'var(--color-accent, #FFB400)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                                🛡️ Order Edit Audit Log ({order.editHistory.length})
                            </h4>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '140px', overflowY: 'auto' }}>
                                {order.editHistory.map((entry, idx) => (
                                    <div key={idx} style={{ fontSize: '12px', color: 'var(--text-secondary)', borderTop: idx > 0 ? '1px solid rgba(255,255,255,0.06)' : 'none', paddingTop: idx > 0 ? '6px' : 0 }}>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                            <strong style={{ color: '#fff' }}>
                                                {entry.editedVia === 'POS' ? '📱 POS Mode' : '🖥️ Admin Panel'} — Rs. {entry.previousTotal} → Rs. {entry.newTotal}
                                            </strong>
                                            <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                                                {entry.editedAt ? new Date(entry.editedAt).toLocaleString() : ''}
                                            </span>
                                        </div>
                                        {entry.reason && (
                                            <div style={{ color: '#fde68a', marginTop: '2px' }}>Reason: {entry.reason}</div>
                                        )}
                                        <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '2px' }}>
                                            Before: {entry.previousItemsSummary} → After: {entry.newItemsSummary}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}

                    {/* Footer Actions */}
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', justifyContent: 'space-between', alignItems: 'center', borderTop: '1px solid var(--surface-border)', paddingTop: '16px' }}>
                        <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                            <button
                                onClick={() => onPrint(order)}
                                className="btn btn-secondary"
                                style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', padding: '10px 16px', fontSize: '13px' }}
                                title="Print Full Customer Bill (80mm)"
                            >
                                <PrinterIcon width={16} height={16} />
                                <span>Print Bill</span>
                            </button>

                            {onPrintToken && (
                                <button
                                    onClick={() => onPrintToken(order)}
                                    className="btn btn-secondary"
                                    style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '6px',
                                        padding: '10px 16px',
                                        fontSize: '13px',
                                        backgroundColor: 'rgba(255, 180, 0, 0.12)',
                                        borderColor: 'var(--color-accent, #FFB400)',
                                        color: 'var(--color-accent, #FFB400)',
                                        fontWeight: 700
                                    }}
                                    title="Print Quick Kitchen / Patora Station Token"
                                >
                                    <span>🎟️</span>
                                    <span>Print Token (KOT)</span>
                                </button>
                            )}

                            {onEdit && !['delivered', 'cancelled'].includes(order.status) && (
                                <button
                                    onClick={() => {
                                        onClose();
                                        onEdit(order.id);
                                    }}
                                    className="btn btn-secondary"
                                    style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '6px',
                                        padding: '10px 16px',
                                        fontSize: '13px',
                                        backgroundColor: 'rgba(59, 130, 246, 0.14)',
                                        borderColor: 'rgba(59, 130, 246, 0.45)',
                                        color: '#93c5fd',
                                        fontWeight: 700
                                    }}
                                    title="Owner Code Required — Edit Order Items, Quantities, or Customer Details"
                                >
                                    <EditIcon width={15} height={15} />
                                    <span>Edit Order</span>
                                </button>
                            )}
                        </div>

                        <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
                            {order.status === 'pending' && (
                                <>
                                    <button
                                        className="btn-action confirm"
                                        onClick={() => onUpdateStatus(order.id, 'preparing')}
                                        style={{ backgroundColor: '#3b82f6', color: 'white', padding: '10px 18px', borderRadius: '6px', fontWeight: 700, cursor: 'pointer', border: 'none' }}
                                    >
                                        🍳 Confirm & Cook
                                    </button>
                                    <button
                                        className="btn-action cancel"
                                        onClick={() => onRequestCancel(order.id)}
                                        style={{ backgroundColor: 'rgba(239,68,68,0.15)', color: '#ef4444', border: '1px solid #ef4444', padding: '10px 14px', borderRadius: '6px', fontWeight: 600, cursor: 'pointer' }}
                                    >
                                        Cancel Order
                                    </button>
                                </>
                            )}

                            {order.status === 'preparing' && (
                                <button
                                    className="btn-action ready"
                                    onClick={() => onUpdateStatus(order.id, 'ready')}
                                    style={{ backgroundColor: '#8b5cf6', color: 'white', padding: '10px 20px', borderRadius: '6px', fontWeight: 700, cursor: 'pointer', border: 'none' }}
                                >
                                    ✨ Mark Ready
                                </button>
                            )}

                            {order.status === 'ready' && (
                                <>
                                    {order.orderType === 'Delivery' ? (
                                        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                                            <select
                                                value={selectedRiderId}
                                                onChange={(e) => setSelectedRiderId(e.target.value)}
                                                style={{
                                                    padding: '9px 12px',
                                                    backgroundColor: 'var(--surface-elevated)',
                                                    border: '1px solid var(--surface-border)',
                                                    borderRadius: '6px',
                                                    color: 'white',
                                                    fontSize: '13px'
                                                }}
                                            >
                                                <option value="">Select Delivery Rider...</option>
                                                {riders
                                                    .slice()
                                                    .sort((a, b) => (b.isOnline ? 1 : 0) - (a.isOnline ? 1 : 0))
                                                    .map(r => (
                                                        <option key={r.id} value={r.id}>
                                                            {r.isOnline ? '🟢' : '⚪'} {r.name} {r.isOnline ? '(Online)' : '(Offline)'}
                                                        </option>
                                                    ))
                                                }
                                            </select>
                                            <button
                                                onClick={handleAssignRider}
                                                disabled={!selectedRiderId}
                                                className="btn btn-secondary"
                                                style={{ padding: '9px 14px', fontSize: '13px' }}
                                            >
                                                🛵 Dispatch Rider
                                            </button>
                                        </div>
                                    ) : null}

                                    <button
                                        className="btn-action deliver"
                                        onClick={() => onUpdateStatus(order.id, 'delivered')}
                                        style={{ backgroundColor: '#10b981', color: 'black', padding: '10px 20px', borderRadius: '6px', fontWeight: 700, cursor: 'pointer', border: 'none' }}
                                    >
                                        {order.orderType === 'Dine-in' ? '✓ Paid & Done' : order.orderType === 'Takeaway' ? '✓ Hand Over / Paid' : '✓ Mark Delivered'}
                                    </button>
                                </>
                            )}

                            {order.status === 'out_for_delivery' && (
                                <button
                                    className="btn-action deliver"
                                    onClick={() => onUpdateStatus(order.id, 'delivered')}
                                    style={{ backgroundColor: '#10b981', color: 'black', padding: '10px 20px', borderRadius: '6px', fontWeight: 700, cursor: 'pointer', border: 'none' }}
                                >
                                    ✓ Complete & Delivered
                                </button>
                            )}
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
};

const OrderManager = () => {
    const toast = useToast();
    const [orders, setOrders] = useState([]);
    const [riders, setRiders] = useState([]);
    const [loading, setLoading] = useState(true);
    const [ordersLimit, setOrdersLimit] = useState(50);
    const [loadError, setLoadError] = useState(null);
    const [retryKey, setRetryKey] = useState(0);
    const [selectedOrderId, setSelectedOrderId] = useState(null);
    const [isDrawerBalanceHidden, setIsDrawerBalanceHidden] = useState(() => {
        // Hidden by default like banking apps so bystanders at the counter cannot see cash totals
        return localStorage.getItem('fineburger_drawer_balance_hidden') !== 'false';
    });

    const toggleDrawerBalanceHidden = () => {
        setIsDrawerBalanceHidden((prev) => {
            const next = !prev;
            localStorage.setItem('fineburger_drawer_balance_hidden', String(next));
            return next;
        });
    };
    const [pendingEditOrderId, setPendingEditOrderId] = useState(null);
    const [editingOrderId, setEditingOrderId] = useState(null);
    const reconcilingIdsRef = useRef(new Set());
    const [isKdsMode, setIsKdsMode] = useState(false);

    // Auto-Print Kitchen Token preference (persisted in localStorage)
    const [autoPrintTokens, setAutoPrintTokens] = useState(() => {
        try {
            return localStorage.getItem('fb_auto_print_tokens') === 'true';
        } catch {
            return false;
        }
    });
    const autoPrintTokensRef = useRef(autoPrintTokens);
    useEffect(() => {
        autoPrintTokensRef.current = autoPrintTokens;
    }, [autoPrintTokens]);

    const handlePrintKitchenTokenRef = useRef();
    const knownOrderIdsRef = useRef(new Set());
    const knownOrderEditsRef = useRef(new Map());
    const localAdminEditedIdsRef = useRef(new Set());
    const isInitialOrdersLoadRef = useRef(true);

    const handleToggleAutoPrint = () => {
        const nextVal = !autoPrintTokens;
        setAutoPrintTokens(nextVal);
        try {
            localStorage.setItem('fb_auto_print_tokens', String(nextVal));
        } catch {}
        if (nextVal) {
            toast.success('🖨️ Auto-Print Tokens ACTIVE: Incoming orders will automatically open 80mm print ticket. Please allow popups.');
        } else {
            toast.info('Auto-Print Tokens turned OFF.');
        }
    };

    // Filters
    const [statusFilter, setStatusFilter] = useState('all');
    const [orderTypeFilter, setOrderTypeFilter] = useState('all');
    const [searchQuery, setSearchQuery] = useState('');
    const [dateFrom, setDateFrom] = useState('');
    const [dateTo, setDateTo] = useState('');

    // Cancel modal state
    const [cancellingOrderId, setCancellingOrderId] = useState(null);

    // Active Cashier & Shift drawer context
    const {
        activeCashier,
        activeShift,
        openSwitchModal,
        openCloseShiftModal
    } = useCashierShift();

    // Low stock inventory tracking & popup alert
    const [inventoryItems, setInventoryItems] = useState([]);
    const [showLowStockModal, setShowLowStockModal] = useState(false);
    const [dismissedLowStockBanner, setDismissedLowStockBanner] = useState(false);
    const prevLowStockCountRef = useRef(0);
    const hasInitializedInvRef = useRef(false);

    // Audio chime for low stock alert
    const playLowStockChime = () => {
        try {
            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            if (!AudioCtx) return;
            const ctx = new AudioCtx();
            if (ctx.state === 'suspended') ctx.resume();

            const now = ctx.currentTime;
            // Descending urgent alert tone (587Hz -> 440Hz -> 349Hz)
            [587, 440, 349].forEach((freq, idx) => {
                const osc = ctx.createOscillator();
                const gain = ctx.createGain();
                osc.type = 'sawtooth';
                osc.frequency.setValueAtTime(freq, now + idx * 0.15);
                gain.gain.setValueAtTime(0.25, now + idx * 0.15);
                gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.15 + 0.22);
                osc.connect(gain);
                gain.connect(ctx.destination);
                osc.start(now + idx * 0.15);
                osc.stop(now + idx * 0.15 + 0.22);
            });

            if (navigator.vibrate) {
                navigator.vibrate([300, 100, 300]);
            }
        } catch (e) {
            console.warn('Low stock audio alert:', e);
        }
    };

    // Automatically expand to all orders when a date range filter is applied
    useEffect(() => {
        if ((dateFrom || dateTo) && ordersLimit !== null) {
            setOrdersLimit(null);
        }
    }, [dateFrom, dateTo, ordersLimit]);

    // Orders stream (defaults to latest 50; expands on demand)
    useEffect(() => {
        setLoadError(null);
        const unsubscribeOrders = subscribeToOrders(
            (newOrders) => {
                const list = newOrders || [];
                setOrders(list);
                setLoading(false);
                setLoadError(null);

                // Automatically reconcile inventory for orders edited from Waiter POS Mode after ingredients were deducted
                list.forEach((o) => {
                    if (o.inventorySyncPending && o.ingredientsDeducted && !reconcilingIdsRef.current.has(o.id)) {
                        reconcilingIdsRef.current.add(o.id);
                        reconcileOrderInventory(o.id).finally(() => {
                            reconcilingIdsRef.current.delete(o.id);
                        });
                    }
                });

                if (isInitialOrdersLoadRef.current) {
                    list.forEach(o => {
                        knownOrderIdsRef.current.add(o.id);
                        knownOrderEditsRef.current.set(o.id, {
                            editCount: Number(o.editCount) || 0,
                            items: Array.isArray(o.items) ? o.items : []
                        });
                    });
                    isInitialOrdersLoadRef.current = false;
                } else {
                    if (autoPrintTokensRef.current && handlePrintKitchenTokenRef.current) {
                        // Auto-print tokens for both Online customer orders ('pending') AND in-store counter/POS orders ('preparing' placed by staff)
                        const incomingKitchenOrders = list.filter(o =>
                            !knownOrderIdsRef.current.has(o.id) &&
                            (o.status === 'pending' || (o.status === 'preparing' && o.placedByStaff))
                        );

                        incomingKitchenOrders.forEach((newOrder, idx) => {
                            knownOrderIdsRef.current.add(newOrder.id);
                            setTimeout(() => {
                                if (handlePrintKitchenTokenRef.current) {
                                    handlePrintKitchenTokenRef.current(newOrder, true);
                                }
                            }, idx * 400);
                            const channelLabel = newOrder.placedByStaff ? 'Counter' : 'Online';
                            toast.success(`🖨️ Auto-printed ${channelLabel} KOT token for #${getOrderRef(newOrder)}`);
                        });

                        // Auto-print UPDATED KOT when an active order is edited externally (e.g. from Waiter POS Mode)
                        const externallyEditedOrders = list.filter(o => {
                            if (!knownOrderIdsRef.current.has(o.id)) return false;
                            if (!['pending', 'preparing', 'ready'].includes(o.status)) return false;
                            const prev = knownOrderEditsRef.current.get(o.id);
                            const currentEditCount = Number(o.editCount) || 0;
                            if (!prev || currentEditCount <= prev.editCount) return false;
                            if (localAdminEditedIdsRef.current.has(o.id)) {
                                localAdminEditedIdsRef.current.delete(o.id);
                                return false;
                            }
                            return true;
                        });

                        externallyEditedOrders.forEach((editedOrder, idx) => {
                            const prev = knownOrderEditsRef.current.get(editedOrder.id);
                            const changes = computeOrderItemDiff(prev?.items || [], editedOrder.items || []);
                            const latestHistory = Array.isArray(editedOrder.editHistory) && editedOrder.editHistory.length > 0
                                ? editedOrder.editHistory[editedOrder.editHistory.length - 1]
                                : null;
                            setTimeout(() => {
                                if (handlePrintKitchenTokenRef.current) {
                                    handlePrintKitchenTokenRef.current(editedOrder, true, {
                                        isUpdated: true,
                                        changes,
                                        reason: latestHistory?.reason || ''
                                    });
                                }
                            }, idx * 450);
                            toast.info(`🖨️ Auto-printed UPDATED KOT for #${getOrderRef(editedOrder)}`);
                        });
                    }
                    list.forEach(o => {
                        knownOrderIdsRef.current.add(o.id);
                        knownOrderEditsRef.current.set(o.id, {
                            editCount: Number(o.editCount) || 0,
                            items: Array.isArray(o.items) ? o.items : []
                        });
                    });
                }
            },
            {
                limitCount: ordersLimit,
                onError: (err) => {
                    setLoadError(err?.message || 'Unable to connect to live order stream.');
                    setLoading(false);
                }
            }
        );

        return () => {
            unsubscribeOrders();
        };
    }, [ordersLimit, retryKey]);

    // Inventory & Riders streams (independent of orders pagination)
    useEffect(() => {
        const unsubscribeInventory = subscribeToInventory((items) => {
            setInventoryItems(items || []);
            const lowItems = (items || []).filter(i => (Number(i.stockLevel) || 0) <= (Number(i.lowStockThreshold) || 10));

            // Alert popup & chime trigger: first load if not dismissed in session, or when new item goes low
            if (lowItems.length > 0) {
                if (!hasInitializedInvRef.current) {
                    hasInitializedInvRef.current = true;
                    if (sessionStorage.getItem('fb_dismissed_low_stock') !== 'true') {
                        setShowLowStockModal(true);
                        playLowStockChime();
                    }
                } else if (lowItems.length > prevLowStockCountRef.current) {
                    setShowLowStockModal(true);
                    setDismissedLowStockBanner(false);
                    playLowStockChime();
                    toast.warning(`⚠️ Low Stock Alert: ${lowItems.length} kitchen ingredients running low!`);
                }
            }
            prevLowStockCountRef.current = lowItems.length;
        });

        const unsubscribeRiders = subscribeToRiders((ridersData) => {
            setRiders(ridersData || []);
        });

        return () => {
            unsubscribeInventory();
            if (unsubscribeRiders) unsubscribeRiders();
        };
    }, []);

    const lowStockInventory = inventoryItems.filter(i => (Number(i.stockLevel) || 0) <= (Number(i.lowStockThreshold) || 10));

    const handleDismissLowStockModal = () => {
        setShowLowStockModal(false);
        sessionStorage.setItem('fb_dismissed_low_stock', 'true');
    };

    const selectedOrder = orders.find(o => o.id === selectedOrderId) || null;
    const selectedOrderRef = selectedOrder ? getOrderRef(selectedOrder) : null;
    const pendingEditOrder = orders.find(o => o.id === pendingEditOrderId) || null;
    const pendingEditOrderRef = pendingEditOrder ? getOrderRef(pendingEditOrder) : null;
    const editingOrder = orders.find(o => o.id === editingOrderId) || null;
    const editingOrderRef = editingOrder ? getOrderRef(editingOrder) : null;

    // Real-time status counters
    const statusCounts = {
        all: orders.length,
        pending: orders.filter(o => o.status === 'pending').length,
        preparing: orders.filter(o => o.status === 'preparing').length,
        ready: orders.filter(o => o.status === 'ready').length,
        out_for_delivery: orders.filter(o => o.status === 'out_for_delivery').length,
        delivered: orders.filter(o => o.status === 'delivered').length,
        cancelled: orders.filter(o => o.status === 'cancelled').length
    };

    // Filtered list
    const filteredOrders = orders.filter((order) => {
        // Status filter
        if (statusFilter !== 'all' && order.status !== statusFilter) return false;

        // Type filter
        if (orderTypeFilter !== 'all' && order.orderType !== orderTypeFilter) return false;

        // Search query: check reference, customer, phone, table, id
        if (searchQuery.trim()) {
            const q = searchQuery.toLowerCase().trim();
            const ref = (order.orderReference || '').toLowerCase();
            const customerName = (order.customer?.name || '').toLowerCase();
            const customerPhone = (order.customer?.phone || '').toLowerCase();
            const tableNum = (order.customer?.tableNumber || '').toString().toLowerCase();
            const id = (order.id || '').toLowerCase();
            return ref.includes(q) || customerName.includes(q) || customerPhone.includes(q) || tableNum.includes(q) || id.includes(q);
        }

        // Date range filter
        if (dateFrom || dateTo) {
            let orderDate;
            const raw = order.createdAt;
            if (raw && typeof raw.toDate === 'function') {
                orderDate = raw.toDate();
            } else if (raw && raw.seconds !== undefined) {
                orderDate = new Date(raw.seconds * 1000);
            } else if (raw) {
                orderDate = new Date(raw);
            }
            if (!orderDate || isNaN(orderDate.getTime())) return false;
            if (dateFrom && orderDate < new Date(dateFrom)) return false;
            if (dateTo && orderDate > new Date(dateTo)) return false;
        }

        return true;
    });

    const handleStatusUpdate = async (id, newStatus, additionalData = {}) => {
        try {
            if (newStatus === 'preparing') {
                additionalData.preparingStartedAt = getServerTimestamp();
            }

            // Link in-store counter completion to active cashier shift drawer
            // Only attach active cashier shift drawer on counter completion (Dine-in / Takeaway delivered)
            const targetOrder = orders.find(o => o.id === id);
            const isCounterOrder = targetOrder?.orderType === 'Dine-in' || targetOrder?.orderType === 'Takeaway';
            if (activeShift?.id && isCounterOrder && newStatus === 'delivered') {
                additionalData.shiftId = activeShift.id;
                additionalData.cashierId = activeCashier?.id || null;
                additionalData.cashierName = activeCashier?.name || 'Counter Cashier';
            }

            await updateOrderStatus(id, newStatus, additionalData);

            if (newStatus === 'preparing') {
                toast.success('Order confirmed & cooking started!');
            } else if (newStatus === 'ready') {
                toast.success('Order marked ready for dispatch!');
            } else if (newStatus === 'out_for_delivery') {
                toast.success('Order dispatched with rider!');
            } else if (newStatus === 'delivered') {
                toast.success('Order completed successfully!');
                setSelectedOrderId(null);
            } else if (newStatus === 'cancelled') {
                toast.info('Order has been cancelled.');
                setSelectedOrderId(null);
            }
        } catch (err) {
            toast.error('Failed to update status: ' + err.message);
        }
    };

    const confirmCancelOrder = async () => {
        if (!cancellingOrderId) return;
        await handleStatusUpdate(cancellingOrderId, 'cancelled');
        setCancellingOrderId(null);
    };

    const handleSaveOrderEdit = async (orderId, updatedData, options = {}) => {
        const existingOrder = orders.find(o => o.id === orderId);
        const previousItems = options.previousItems || existingOrder?.items || [];

        // Mark locally so auto-print listener doesn't duplicate an Admin-side edit
        localAdminEditedIdsRef.current.add(orderId);
        const res = await updateOrderDetails(orderId, updatedData);
        if (res.success) {
            if (options.printUpdatedKot) {
                const changes = computeOrderItemDiff(previousItems, updatedData.items || []);
                const orderForPrint = {
                    ...(existingOrder || {}),
                    id: orderId,
                    ...updatedData,
                    customer: {
                        ...(existingOrder?.customer || {}),
                        ...(updatedData.customer || {})
                    }
                };
                handlePrintKitchenToken(orderForPrint, false, {
                    isUpdated: true,
                    changes,
                    reason: updatedData.editReason || ''
                });
                toast.success('Order updated & Updated KOT sent to printer!');
            } else {
                toast.success('Order updated successfully! Stock & totals synced.');
            }
        } else {
            localAdminEditedIdsRef.current.delete(orderId);
            toast.error('Failed to update order: ' + (res.error || 'Unknown error'));
        }
        return res;
    };

    const handleAssignRider = async (orderId, riderId, riderName) => {
        const assignedRider = riders.find(r => r.id === riderId);
        if (assignedRider && !assignedRider.isOnline) {
            const proceed = window.confirm(
                `Courier "${riderName}" is currently OFFLINE (Shift Paused).\n\nDo you still want to assign and dispatch this delivery to him?`
            );
            if (!proceed) return;
        }

        const result = await assignOrderToRider(orderId, riderId, riderName);
        if (result.success) {
            // Also transition to out_for_delivery so lifecycle progresses properly
            await handleStatusUpdate(orderId, 'out_for_delivery', { assignedRiderId: riderId, assignedRiderName: riderName });
            const offlineNote = assignedRider && !assignedRider.isOnline ? ' (Courier is offline)' : '';
            toast.success(`Dispatched order #${getOrderRef(orders.find(o => o.id === orderId))} to ${riderName}${offlineNote}`);
        } else {
            toast.error('Failed to assign rider: ' + result.error);
        }
    };

    const handlePrintReceipt = (order) => {
        const orderRef = getOrderRef(order);
        const printWindow = window.open('', '_blank');
        if (!printWindow) {
            alert('Please allow popups in your browser to print the bill.');
            return;
        }

        const cashierName = escapeHtml(order.cashierName || order.cashSettledByCashierName || activeCashier?.name || (order.placedByStaff ? 'Counter Staff' : 'Online Counter'));
        const orderTaker = escapeHtml(order.orderTaker || order.customer?.orderTaker);

        const customerSection = order.orderType === 'Dine-in'
            ? `<div class="customer">
                <div class="table-badge">TABLE #${escapeHtml(order.customer?.tableNumber || 'N/A')}</div>
                <div class="info-row"><span>Service:</span><strong>Dine-in</strong></div>
                ${orderTaker ? `<div class="info-row"><span>Order Taker:</span><strong>${orderTaker}</strong></div>` : ''}
                <div class="info-row"><span>Cashier:</span><strong>${cashierName}</strong></div>
               </div>`
            : `<div class="customer">
                <div class="info-row"><span>Customer:</span><strong>${escapeHtml(order.customer?.name || 'Guest')}</strong></div>
                ${order.customer?.phone ? `<div class="info-row"><span>Phone:</span><strong>${escapeHtml(order.customer.phone)}</strong></div>` : ''}
                ${order.orderType === 'Delivery' && order.customer?.address ? `<div class="info-row address-row"><span>Address:</span><strong>${escapeHtml(order.customer.address)}</strong></div>` : ''}
                <div class="info-row"><span>Fulfillment:</span><strong>${escapeHtml(order.orderType || 'Standard')}</strong></div>
                ${orderTaker ? `<div class="info-row"><span>Order Taker:</span><strong>${orderTaker}</strong></div>` : ''}
                <div class="info-row"><span>Cashier:</span><strong>${cashierName}</strong></div>
                ${order.assignedRiderName ? `<div class="info-row"><span>Rider:</span><strong>${escapeHtml(order.assignedRiderName)}</strong></div>` : ''}
               </div>`;

        printWindow.document.write(`
            <!DOCTYPE html>
            <html>
                <head>
                    <title>Bill #${orderRef}</title>
                    <meta charset="utf-8" />
                    <style>
                        ${THERMAL_80MM_BASE_CSS}
                        .header { text-align: center; padding-bottom: 6px; border-bottom: 2px dashed #000000; }
                        .header img { width: 44mm; max-width: 85%; height: auto; display: block; margin: 0 auto 5px; filter: grayscale(100%) contrast(300%); }
                        .header h2 { font-size: 22px; font-weight: 900; margin: 2px 0 1px; letter-spacing: 0.5px; }
                        .header .tagline { font-size: 13px; font-weight: 800; margin: 1px 0; }
                        .bill-ref {
                            text-align: center;
                            font-size: 18px;
                            font-weight: 900;
                            padding: 5px 0;
                            margin: 6px 0;
                            border-top: 2px dashed #000000;
                            border-bottom: 2px dashed #000000;
                            letter-spacing: 0.5px;
                        }
                        .timestamp { text-align: center; font-size: 12px; font-weight: 800; margin-bottom: 6px; }
                        .customer { padding: 6px 0; border-bottom: 2px dashed #000000; font-size: 13.5px; font-weight: 800; line-height: 1.45; }
                        .table-badge { font-size: 20px; font-weight: 900; text-align: center; margin: 2px 0 4px; }
                        .info-row { display: flex; justify-content: space-between; align-items: baseline; margin: 2px 0; font-size: 13.5px; font-weight: 800; }
                        .info-row span { font-weight: 800; }
                        .info-row strong { font-weight: 900; text-align: right; }
                        .address-row { display: block; }
                        .address-row strong { display: block; text-align: left; margin-top: 2px; font-size: 13px; word-break: break-word; }
                        .items { padding: 6px 0; }
                        .item-row { display: flex; justify-content: space-between; align-items: baseline; font-size: 15px; font-weight: 900; margin-bottom: 3px; }
                        .item-qty { font-size: 17px; font-weight: 900; margin-right: 4px; }
                        .item-name { font-size: 15px; font-weight: 900; }
                        .item-price { font-size: 15px; font-weight: 900; white-space: nowrap; }
                        .item-var { font-size: 12.5px; font-weight: 800; padding-left: 14px; margin-bottom: 4px; }
                        .sep { border-top: 2px dashed #000000; margin: 4px 0; }
                        .subtotal-row { display: flex; justify-content: space-between; font-size: 14px; font-weight: 800; padding: 2px 0; }
                        .total-row {
                            display: flex;
                            justify-content: space-between;
                            align-items: baseline;
                            font-size: 22px;
                            font-weight: 900;
                            border-top: 2.5px dashed #000000;
                            border-bottom: 2.5px dashed #000000;
                            padding: 6px 0;
                            margin: 6px 0 4px;
                        }
                        .payment { text-align: right; font-size: 13.5px; font-weight: 900; margin-top: 4px; }
                        .footer { text-align: center; margin-top: 10px; font-size: 13px; font-weight: 800; border-top: 2px dashed #000000; padding-top: 6px; }
                        .footer p { margin: 2px 0; }
                        @media print { .no-print { display: none !important; } }
                    </style>
                </head>
                <body>
                    <div class="header">
                        <img src="${window.location.origin}/logo.webp" alt="Fine Burger" onerror="this.style.display='none'" />
                        <h2>FINE BURGER</h2>
                        <p class="tagline">Fast Food & Grill</p>
                        <p class="tagline">Main G.T. Road, Baghbanpura, Lahore</p>
                        <p class="tagline">Tel: 042-36840007 • WA: 0325-1842184</p>
                    </div>

                    <div class="bill-ref">BILL #${orderRef}</div>
                    <div class="timestamp">${new Date().toLocaleString('en-PK', { timeZone: 'Asia/Karachi' })}</div>

                    ${customerSection}

                    <div class="items">
                        ${(order.items || []).map(item => `
                            <div style="margin-bottom: 5px;">
                                <div class="item-row">
                                    <span class="item-name"><strong class="item-qty">${escapeHtml(item.quantity)}x</strong> ${escapeHtml(item.name)}</span>
                                    <span class="item-price">Rs.${(item.unitPrice || item.price) * item.quantity}</span>
                                </div>
                                ${item.selectedVariations && Object.keys(item.selectedVariations).length > 0 ? `
                                    <div class="item-var">${escapeHtml(Object.values(item.selectedVariations).join(', '))}</div>
                                ` : ''}
                            </div>
                        `).join('')}
                    </div>

                    ${order.subtotal && order.discount ? `
                        <div class="sep"></div>
                        <div class="subtotal-row">
                            <span>Subtotal</span>
                            <span>Rs.${order.subtotal}</span>
                        </div>
                        <div class="subtotal-row" style="font-weight: 900;">
                            <span>Promo Discount</span>
                            <span>-Rs.${order.discount}</span>
                        </div>
                    ` : ''}

                    ${order.deliveryFee ? `
                        ${!(order.subtotal && order.discount) ? '<div class="sep"></div>' : ''}
                        <div class="subtotal-row">
                            <span>Delivery Fee</span>
                            <span>Rs.${order.deliveryFee}</span>
                        </div>
                    ` : ''}

                    <div class="total-row">
                        <span>TOTAL</span>
                        <span>Rs.${order.total}</span>
                    </div>
                    <p class="payment">Payment: ${order.orderType === 'Delivery' ? 'Cash on Delivery (COD)' : 'Cash / Counter'}</p>

                    <div class="footer">
                        <p>Thank you for choosing Fine Burger!</p>
                        <p>Fresh Burgers • Hot Pizza • Daily</p>
                    </div>

                    <div style="text-align:center; margin-top:12px;" class="no-print">
                        <button onclick="window.print()" style="padding:8px 18px; font-weight:bold; cursor:pointer; font-size:13px;">
                            Print Bill
                        </button>
                    </div>

                    <script>
                        window.onload = function() {
                            setTimeout(function() {
                                window.focus();
                                window.print();
                            }, 250);
                        };
                    </script>
                </body>
            </html>
        `);

        printWindow.document.close();
        printWindow.focus();
    };

    const handlePrintKitchenToken = (order, isAutoPrint = false, editMeta = null) => {
        const orderRef = getOrderRef(order);
        const isUpdated = Boolean(editMeta?.isUpdated);
        const changes = Array.isArray(editMeta?.changes) ? editMeta.changes : [];
        const editReason = editMeta?.reason ? escapeHtml(editMeta.reason) : '';

        const printWindow = window.open('', '_blank');
        if (!printWindow) {
            if (!isAutoPrint) {
                alert('Please allow popups in your browser to print the kitchen token.');
            } else {
                toast.warning(`⚠️ Popup blocked: Allow popups in browser to auto-print KOT #${orderRef}. Click "Token" button to print.`);
            }
            return false;
        }

        const cashierName = escapeHtml(order.cashierName || order.cashSettledByCashierName || activeCashier?.name || 'Counter');
        const orderTaker = escapeHtml(order.orderTaker || order.customer?.orderTaker);

        const changesHtml = isUpdated ? `
            <div class="changes-box">
                <div class="changes-title">WHAT CHANGED:</div>
                ${changes.length > 0 ? changes.map(c => `
                    <div class="change-line">
                        <span>${c.type === 'add' ? '+ ADD' : '- REMOVE'} ${escapeHtml(c.qty)}x ${escapeHtml(c.name)}</span>
                    </div>
                    ${c.variations && Object.keys(c.variations).length > 0 ? `
                        <div class="item-var">${escapeHtml(Object.values(c.variations).join(', '))}</div>
                    ` : ''}
                `).join('') : '<div class="change-line">Discount / Order Details Updated</div>'}
                ${editReason ? `<div class="change-reason">Note: ${editReason}</div>` : ''}
            </div>
        ` : '';

        printWindow.document.write(`
            <!DOCTYPE html>
            <html>
                <head>
                    <title>${isUpdated ? 'UPDATED TOKEN' : 'TOKEN'} #${escapeHtml(orderRef)}</title>
                    <meta charset="utf-8" />
                    <style>
                        ${THERMAL_80MM_BASE_CSS}
                        .token-header {
                            text-align: center;
                            border-bottom: 2.5px dashed #000000;
                            padding-bottom: 6px;
                            margin-bottom: 6px;
                        }
                        .token-badge {
                            font-size: 18px;
                            font-weight: 900;
                            letter-spacing: 1px;
                        }
                        .token-badge-updated {
                            background: #000000;
                            color: #ffffff;
                            padding: 4px 6px;
                            margin-bottom: 4px;
                            font-size: 18px;
                            font-weight: 900;
                            letter-spacing: 1px;
                            -webkit-print-color-adjust: exact;
                            print-color-adjust: exact;
                        }
                        .changes-box {
                            border: 2px solid #000000;
                            padding: 6px;
                            margin: 6px 0;
                        }
                        .changes-title {
                            font-size: 13px;
                            font-weight: 900;
                            border-bottom: 1.5px dashed #000000;
                            padding-bottom: 3px;
                            margin-bottom: 4px;
                            letter-spacing: 0.5px;
                        }
                        .change-line {
                            font-size: 16px;
                            font-weight: 900;
                            margin: 3px 0;
                            color: #000000;
                        }
                        .change-reason {
                            font-size: 12px;
                            font-weight: 800;
                            margin-top: 4px;
                            padding-top: 3px;
                            border-top: 1px dotted #000000;
                        }
                        .section-subtitle {
                            font-size: 12px;
                            font-weight: 900;
                            letter-spacing: 0.5px;
                            margin: 4px 0 2px 0;
                            text-transform: uppercase;
                        }
                        .token-ref {
                            font-size: 24px;
                            font-weight: 900;
                            margin: 2px 0;
                        }
                        .token-service {
                            font-size: 18px;
                            font-weight: 900;
                            margin: 2px 0;
                        }
                        .token-meta {
                            font-size: 13px;
                            font-weight: 800;
                            color: #000000;
                            margin: 2px 0;
                        }
                        .items-box {
                            padding: 6px 0;
                            border-bottom: 2.5px dashed #000000;
                        }
                        .item-line {
                            display: flex;
                            justify-content: space-between;
                            align-items: baseline;
                            font-size: 15px;
                            font-weight: 900;
                            margin: 5px 0;
                            color: #000000;
                        }
                        .item-qty {
                            font-size: 19px;
                            font-weight: 900;
                            margin-right: 6px;
                        }
                        .item-name {
                            font-size: 15px;
                            font-weight: 900;
                        }
                        .item-price {
                            font-size: 15px;
                            font-weight: 900;
                            white-space: nowrap;
                        }
                        .item-var {
                            font-size: 12px;
                            font-weight: 700;
                            padding-left: 14px;
                            color: #000000;
                            margin-bottom: 3px;
                        }
                        .token-footer {
                            display: flex;
                            justify-content: space-between;
                            align-items: baseline;
                            font-size: 15px;
                            font-weight: 900;
                            padding-top: 6px;
                        }
                        @media print { .no-print { display: none !important; } }
                    </style>
                </head>
                <body>
                    <div class="token-header">
                        ${isUpdated
                            ? '<div class="token-badge-updated">*** UPDATED ORDER ***</div>'
                            : '<div class="token-badge">*** KITCHEN TOKEN ***</div>'}
                        <div class="token-ref">#${escapeHtml(orderRef)}</div>
                        <div class="token-service">
                            ${order.orderType === 'Dine-in'
                                ? `TABLE #${escapeHtml(order.customer?.tableNumber || 'N/A')}`
                                : `${escapeHtml(order.orderType || 'Order')} • ${escapeHtml(order.customer?.name || 'Guest')}`}
                        </div>
                        ${orderTaker ? `<div class="token-meta"><strong>Order Taker:</strong> ${orderTaker}</div>` : ''}
                        <div class="token-meta">Cashier: ${cashierName}</div>
                        <div class="token-meta">${new Date().toLocaleTimeString('en-PK', { timeZone: 'Asia/Karachi', hour: '2-digit', minute: '2-digit', second: '2-digit' })} • ${new Date().toLocaleDateString('en-PK', { timeZone: 'Asia/Karachi' })}</div>
                    </div>

                    ${changesHtml}

                    <div class="items-box">
                        ${isUpdated ? '<div class="section-subtitle">FULL REVISED ORDER:</div>' : ''}
                        ${(order.items || []).map(item => `
                            <div>
                                <div class="item-line">
                                    <span><span class="item-qty">${escapeHtml(item.quantity)}x</span> <span class="item-name">${escapeHtml(item.name)}</span></span>
                                    <span class="item-price">Rs.${(item.unitPrice || item.price) * item.quantity}</span>
                                </div>
                                ${item.selectedVariations && Object.keys(item.selectedVariations).length > 0 ? `
                                    <div class="item-var">${escapeHtml(Object.values(item.selectedVariations).join(', '))}</div>
                                ` : ''}
                            </div>
                        `).join('')}
                    </div>

                    <div class="token-footer">
                        <span>TOTAL ITEMS: ${(order.items || []).reduce((sum, i) => sum + (Number(i.quantity) || 1), 0)}</span>
                        <span>Rs.${order.total}</span>
                    </div>

                    <div style="text-align:center; margin-top:10px;" class="no-print">
                        <button onclick="window.print()" style="padding:6px 16px; font-weight:bold; cursor:pointer; font-size:12px;">Print Token</button>
                    </div>

                    <script>
                        window.onload = function() {
                            setTimeout(function() {
                                window.focus();
                                window.print();
                            }, 200);
                        };
                    </script>
                </body>
            </html>
        `);

        printWindow.document.close();
        printWindow.focus();
    };
    handlePrintKitchenTokenRef.current = handlePrintKitchenToken;

    const formatDate = (timestamp) => {
        if (!timestamp) return 'Just now';
        const date = timestamp.seconds ? new Date(timestamp.seconds * 1000) : new Date(timestamp);
        return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    };

    return (
        <div className={isKdsMode ? 'kds-fullscreen' : ''}>
            {/* Header */}
            <div className="admin-header" style={{ padding: '16px 24px', marginBottom: '16px' }}>
                <div>
                    <h1 className="admin-title" style={{ fontSize: '22px' }}>Live Order Management</h1>
                    <p className="admin-subtitle" style={{ fontSize: '13px', marginTop: '2px' }}>
                        Operational Kitchen Display & Delivery Console
                    </p>
                </div>
                <div style={{ display: 'flex', gap: '16px', alignItems: 'center' }}>
                    {lowStockInventory.length > 0 && (
                        <button
                            type="button"
                            onClick={() => setShowLowStockModal(true)}
                            style={{
                                backgroundColor: '#ef4444',
                                color: '#fff',
                                border: 'none',
                                padding: '8px 14px',
                                borderRadius: '6px',
                                fontWeight: 700,
                                fontSize: '12px',
                                cursor: 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                gap: '6px',
                                boxShadow: '0 0 12px rgba(239, 68, 68, 0.4)'
                            }}
                            title="View Low Stock Items"
                        >
                            <span>⚠️</span>
                            <span>{lowStockInventory.length} Low Stock</span>
                        </button>
                    )}
                    <button
                        type="button"
                        onClick={handleToggleAutoPrint}
                        style={{
                            backgroundColor: autoPrintTokens ? 'rgba(16, 185, 129, 0.15)' : 'var(--surface-elevated, #1d222d)',
                            color: autoPrintTokens ? '#10b981' : 'var(--text-secondary, #aaa)',
                            border: autoPrintTokens ? '1px solid #10b981' : '1px solid var(--surface-border)',
                            padding: '8px 14px',
                            borderRadius: '6px',
                            fontWeight: 700,
                            fontSize: '12px',
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '6px',
                            transition: 'all 0.15s ease'
                        }}
                        title={autoPrintTokens ? 'Auto-print is ACTIVE. Click to turn off.' : 'Auto-print is OFF. Click to automatically print kitchen token on new orders.'}
                    >
                        <span>🖨️⚡</span>
                        <span>Auto-Print: {autoPrintTokens ? 'ON' : 'OFF'}</span>
                    </button>
                    <button
                        type="button"
                        onClick={() => setIsKdsMode(!isKdsMode)}
                        style={{
                            backgroundColor: isKdsMode ? 'var(--color-accent, #FFB400)' : 'var(--surface-elevated, #1d222d)',
                            color: isKdsMode ? '#000' : 'var(--text-primary, #fff)',
                            border: '1px solid var(--surface-border)',
                            padding: '8px 14px',
                            borderRadius: '6px',
                            fontWeight: 700,
                            fontSize: '12px',
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '6px'
                        }}
                    >
                        <span>📺</span> {isKdsMode ? 'Exit KDS View' : 'Kitchen KDS View'}
                    </button>
                    <div style={{ textAlign: 'right' }}>
                        <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>Pending Prep</div>
                        <div style={{ fontSize: '18px', fontWeight: 800, color: '#f59e0b' }}>
                            {statusCounts.pending} Orders
                        </div>
                    </div>
                </div>
            </div>

            {/* Low Stock Warning Banner */}
            {lowStockInventory.length > 0 && !dismissedLowStockBanner && (
                <div style={{
                    backgroundColor: 'rgba(239, 68, 68, 0.12)',
                    border: '1px solid rgba(239, 68, 68, 0.35)',
                    borderRadius: '8px',
                    padding: '12px 16px',
                    marginBottom: '16px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: '10px'
                }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                        <span style={{ fontSize: '20px' }}>⚠️</span>
                        <div>
                            <span style={{ color: '#ef4444', fontWeight: 700, fontSize: '13px' }}>
                                Kitchen Low Stock Alert ({lowStockInventory.length} items):
                            </span>
                            <span style={{ color: 'var(--text-primary)', fontSize: '13px', marginLeft: '6px' }}>
                                {lowStockInventory.slice(0, 3).map(i => `${i.name} (${i.stockLevel} ${i.unit || 'pcs'} left)`).join(', ')}
                                {lowStockInventory.length > 3 ? ` and ${lowStockInventory.length - 3} more...` : ''}
                            </span>
                        </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <button
                            type="button"
                            onClick={() => setShowLowStockModal(true)}
                            style={{
                                backgroundColor: '#ef4444',
                                color: '#fff',
                                border: 'none',
                                padding: '5px 12px',
                                borderRadius: '4px',
                                fontSize: '12px',
                                fontWeight: 600,
                                cursor: 'pointer'
                            }}
                        >
                            View Items
                        </button>
                        <Link
                            to="/inventory"
                            style={{
                                color: 'var(--color-accent, #FFB400)',
                                fontSize: '12px',
                                fontWeight: 600,
                                textDecoration: 'none',
                                padding: '5px 8px'
                            }}
                        >
                            Restock in Inventory ➔
                        </Link>
                        <button
                            type="button"
                            onClick={() => setDismissedLowStockBanner(true)}
                            style={{
                                background: 'none',
                                border: 'none',
                                color: 'var(--text-muted)',
                                fontSize: '16px',
                                cursor: 'pointer',
                                padding: '2px 6px'
                            }}
                            title="Dismiss Banner"
                        >
                            ✕
                        </button>
                    </div>
                </div>
            )}

            {/* Active Cashier & Shift Drawer Status Bar */}
            {activeCashier && activeShift ? (
                <div style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: '12px',
                    backgroundColor: 'var(--surface-card, #14171f)',
                    border: '1px solid #10b981',
                    borderRadius: 'var(--radius-md, 8px)',
                    padding: '12px 18px',
                    marginBottom: '16px',
                    boxShadow: '0 4px 14px rgba(0,0,0,0.25)'
                }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                        <span style={{ fontSize: '20px' }}>🟢</span>
                        <div>
                            <div style={{ fontSize: '14px', fontWeight: 800, color: 'var(--text-primary)' }}>
                                Cashier on Shift: <span style={{ color: '#10b981' }}>{activeCashier.name}</span>
                                <span style={{ fontSize: '12px', color: 'var(--text-muted)', marginLeft: '8px', fontWeight: 500 }}>({activeCashier.shiftTitle})</span>
                            </div>
                            <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '2px', display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
                                <span>Peti (Float): <strong style={{ color: '#3b82f6' }}>{isDrawerBalanceHidden ? 'Rs. ••••' : `Rs. ${activeShift.openingFloat || 0}`}</strong></span>
                                <span>•</span>
                                <span>Counter Sales: <strong style={{ color: '#10b981' }}>{isDrawerBalanceHidden ? 'Rs. ••••' : `Rs. ${activeShift.counterCashSales || 0}`}</strong></span>
                                <span>•</span>
                                <span>Rider Cash Drops: <strong style={{ color: '#10b981' }}>{isDrawerBalanceHidden ? 'Rs. ••••' : `Rs. ${activeShift.riderCashCollected || 0}`}</strong></span>
                            </div>
                        </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginRight: '4px' }}>
                            <div style={{ textAlign: 'right' }}>
                                <div style={{ fontSize: '10px', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Drawer Cash Balance</div>
                                <div style={{ fontSize: '18px', fontWeight: 900, color: 'var(--color-accent, #FFB400)', minWidth: '92px' }}>
                                    {isDrawerBalanceHidden
                                        ? 'Rs. •••••'
                                        : `Rs. ${(Number(activeShift.openingFloat) || 0) + (Number(activeShift.counterCashSales) || 0) + (Number(activeShift.riderCashCollected) || 0)}`}
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={toggleDrawerBalanceHidden}
                                style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    width: '34px',
                                    height: '34px',
                                    borderRadius: '8px',
                                    backgroundColor: 'var(--surface-elevated, #1d222d)',
                                    border: '1px solid var(--surface-border, rgba(255,255,255,0.12))',
                                    color: isDrawerBalanceHidden ? 'var(--text-secondary, #94a3b8)' : 'var(--color-accent, #FFB400)',
                                    cursor: 'pointer',
                                    flexShrink: 0
                                }}
                                title={isDrawerBalanceHidden ? 'Show Drawer Balance' : 'Hide Drawer Balance'}
                                aria-label={isDrawerBalanceHidden ? 'Show Drawer Balance' : 'Hide Drawer Balance'}
                            >
                                {isDrawerBalanceHidden ? <EyeOffIcon width={17} height={17} /> : <EyeIcon width={17} height={17} />}
                            </button>
                        </div>
                        <button
                            type="button"
                            onClick={openCloseShiftModal}
                            style={{
                                padding: '8px 12px',
                                backgroundColor: 'rgba(239, 68, 68, 0.15)',
                                border: '1px solid rgba(239, 68, 68, 0.35)',
                                color: '#ef4444',
                                fontSize: '12px',
                                fontWeight: 700,
                                borderRadius: '6px',
                                cursor: 'pointer'
                            }}
                            title="Close Shift & Handover to Owner"
                        >
                            📊 End Shift
                        </button>
                        <button
                            type="button"
                            onClick={openSwitchModal}
                            className="btn btn-secondary"
                            style={{ padding: '8px 12px', fontSize: '12px', borderRadius: '6px' }}
                            title="Switch Cashier PIN"
                        >
                            ⇄ Switch PIN
                        </button>
                    </div>
                </div>
            ) : (
                <div style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: '12px',
                    backgroundColor: 'rgba(255, 180, 0, 0.08)',
                    border: '1px solid var(--color-accent, #FFB400)',
                    borderRadius: 'var(--radius-md, 8px)',
                    padding: '12px 18px',
                    marginBottom: '16px'
                }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                        <span style={{ fontSize: '20px' }}>⚠️</span>
                        <div>
                            <strong style={{ color: 'var(--color-accent, #FFB400)', fontSize: '13px' }}>No Cashier Shift Active on this Counter Tablet</strong>
                            <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                                Enter your 4-digit Cashier PIN to open your shift drawer and attribute cash sales.
                            </div>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={openSwitchModal}
                        className="btn btn-primary"
                        style={{ padding: '8px 16px', fontSize: '13px', fontWeight: 800 }}
                    >
                        🔑 Unlock Shift Drawer
                    </button>
                </div>
            )}

            {/* Filter & Search Toolbar */}
            <div className="admin-filter-bar" style={{ marginBottom: '16px' }}>
                <div className="filter-tabs-wrapper" style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                    <button
                        className={`filter-tab-pill ${statusFilter === 'all' ? 'active' : ''}`}
                        onClick={() => setStatusFilter('all')}
                    >
                        <span>All</span>
                        <span className="filter-tab-count">{statusCounts.all}</span>
                    </button>
                    <button
                        className={`filter-tab-pill ${statusFilter === 'pending' ? 'active' : ''}`}
                        onClick={() => setStatusFilter('pending')}
                    >
                        <span>Pending</span>
                        <span className="filter-tab-count">{statusCounts.pending}</span>
                    </button>
                    <button
                        className={`filter-tab-pill ${statusFilter === 'preparing' ? 'active' : ''}`}
                        onClick={() => setStatusFilter('preparing')}
                    >
                        <span>Cooking</span>
                        <span className="filter-tab-count">{statusCounts.preparing}</span>
                    </button>
                    <button
                        className={`filter-tab-pill ${statusFilter === 'ready' ? 'active' : ''}`}
                        onClick={() => setStatusFilter('ready')}
                    >
                        <span>Ready</span>
                        <span className="filter-tab-count">{statusCounts.ready}</span>
                    </button>
                    <button
                        className={`filter-tab-pill ${statusFilter === 'out_for_delivery' ? 'active' : ''}`}
                        onClick={() => setStatusFilter('out_for_delivery')}
                    >
                        <span>In Transit</span>
                        <span className="filter-tab-count">{statusCounts.out_for_delivery}</span>
                    </button>
                    <button
                        className={`filter-tab-pill ${statusFilter === 'delivered' ? 'active' : ''}`}
                        onClick={() => setStatusFilter('delivered')}
                    >
                        <span>Delivered</span>
                        <span className="filter-tab-count">{statusCounts.delivered}</span>
                    </button>
                    <button
                        className={`filter-tab-pill ${statusFilter === 'cancelled' ? 'active' : ''}`}
                        onClick={() => setStatusFilter('cancelled')}
                    >
                        <span>Cancelled</span>
                        <span className="filter-tab-count">{statusCounts.cancelled}</span>
                    </button>
                </div>

                <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
                    <select
                        value={orderTypeFilter}
                        onChange={(e) => setOrderTypeFilter(e.target.value)}
                        style={{
                            padding: '8px 12px',
                            backgroundColor: 'var(--surface-elevated)',
                            color: 'var(--text-primary)',
                            border: '1px solid var(--surface-border)',
                            borderRadius: '6px',
                            fontSize: '13px'
                        }}
                    >
                        <option value="all">All Channels</option>
                        <option value="Delivery">🛵 Delivery</option>
                        <option value="Dine-in">🍽️ Dine-in</option>
                        <option value="Takeaway">🛍️ Takeaway</option>
                    </select>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <input
                            type="datetime-local"
                            value={dateFrom}
                            onChange={(e) => setDateFrom(e.target.value)}
                            style={{
                                padding: '7px 10px',
                                backgroundColor: 'var(--surface-elevated)',
                                color: 'var(--text-primary)',
                                border: '1px solid var(--surface-border)',
                                borderRadius: '6px',
                                fontSize: '12px'
                            }}
                            title="Filter from date/time"
                        />
                        <span style={{ color: 'var(--text-muted)', fontSize: '12px' }}>to</span>
                        <input
                            type="datetime-local"
                            value={dateTo}
                            onChange={(e) => setDateTo(e.target.value)}
                            style={{
                                padding: '7px 10px',
                                backgroundColor: 'var(--surface-elevated)',
                                color: 'var(--text-primary)',
                                border: '1px solid var(--surface-border)',
                                borderRadius: '6px',
                                fontSize: '12px'
                            }}
                            title="Filter to date/time"
                        />
                        {(dateFrom || dateTo) && (
                            <button
                                onClick={() => { setDateFrom(''); setDateTo(''); }}
                                style={{
                                    background: 'none',
                                    border: '1px solid var(--surface-border)',
                                    color: 'var(--text-muted)',
                                    cursor: 'pointer',
                                    padding: '6px 10px',
                                    borderRadius: '6px',
                                    fontSize: '11px',
                                    fontWeight: 600
                                }}
                                title="Clear date filter"
                            >
                                Clear
                            </button>
                        )}
                    </div>

                    <div className="filter-search-box">
                        <SearchIcon width={16} height={16} stroke="var(--text-muted)" />
                        <input
                            type="text"
                            className="filter-search-input"
                            placeholder="Search by FB-XXXX, customer, phone..."
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                        />
                        {searchQuery && (
                            <button
                                onClick={() => setSearchQuery('')}
                                style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', display: 'flex' }}
                            >
                                <CloseIcon width={14} height={14} />
                            </button>
                        )}
                    </div>
                </div>
            </div>

            {/* Orders Grid */}
            {loading ? (
                <div style={{ padding: '40px', textAlign: 'center', color: 'var(--text-secondary)' }}>
                    <div style={{ fontSize: '18px', fontWeight: 600, color: 'var(--text-primary)', marginBottom: '8px' }}>
                        Loading Orders...
                    </div>
                    <p style={{ margin: 0 }}>Connecting to live database stream (latest {ordersLimit || 'all'} orders)</p>
                </div>
            ) : loadError && orders.length === 0 ? (
                <div style={{
                    padding: '40px 20px',
                    textAlign: 'center',
                    backgroundColor: 'rgba(239, 68, 68, 0.08)',
                    borderRadius: 'var(--radius-lg)',
                    border: '1px solid rgba(239, 68, 68, 0.35)',
                    margin: '20px 0'
                }}>
                    <h3 style={{ margin: '0 0 8px 0', color: '#fca5a5' }}>Could Not Load Orders</h3>
                    <p style={{ margin: '0 0 16px 0', color: 'var(--text-secondary)', fontSize: '13px' }}>{loadError}</p>
                    <button
                        type="button"
                        onClick={() => {
                            setLoading(true);
                            setRetryKey((k) => k + 1);
                        }}
                        style={{
                            backgroundColor: 'var(--color-accent, #FFB400)',
                            color: '#000',
                            border: 'none',
                            borderRadius: '6px',
                            padding: '8px 18px',
                            fontWeight: 700,
                            cursor: 'pointer'
                        }}
                    >
                        Retry Connection
                    </button>
                </div>
            ) : filteredOrders.length === 0 ? (
                <div style={{
                    padding: '60px 20px',
                    textAlign: 'center',
                    backgroundColor: 'var(--surface-card)',
                    borderRadius: 'var(--radius-lg)',
                    border: '1px solid var(--surface-border)',
                    margin: '20px 0'
                }}>
                    <ClockIcon width={40} height={40} stroke="var(--text-muted)" style={{ margin: '0 auto 16px auto', display: 'block' }} />
                    <h3 style={{ margin: '0 0 8px 0', color: 'var(--text-primary)' }}>No Orders Match Your Filters</h3>
                    <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '14px' }}>
                        {searchQuery || statusFilter !== 'all' || orderTypeFilter !== 'all'
                            ? 'Try clearing the search box or changing the status tab.'
                            : 'Orders will appear here automatically when placed.'}
                    </p>
                    {ordersLimit !== null && (searchQuery || statusFilter !== 'all' || orderTypeFilter !== 'all') && (
                        <button
                            type="button"
                            onClick={() => setOrdersLimit(null)}
                            style={{
                                marginTop: '14px',
                                backgroundColor: 'rgba(255, 180, 0, 0.14)',
                                color: 'var(--color-accent, #FFB400)',
                                border: '1px solid rgba(255, 180, 0, 0.4)',
                                borderRadius: '6px',
                                padding: '8px 16px',
                                fontWeight: 700,
                                fontSize: '13px',
                                cursor: 'pointer'
                            }}
                        >
                            Search Across All Orders
                        </button>
                    )}
                </div>
            ) : (
                <div className={`order-grid ${isKdsMode ? 'kds-grid' : ''}`} style={{
                    display: 'grid',
                    gridTemplateColumns: isKdsMode ? 'repeat(auto-fit, minmax(320px, 1fr))' : 'repeat(auto-fit, minmax(280px, 1fr))',
                    gap: '16px'
                }}>
                    {filteredOrders.map((order) => {
                        const statusColors = getStatusColor(order.status);
                        const orderRef = getOrderRef(order);

                        return (
                            <div
                                key={order.id}
                                onClick={() => setSelectedOrderId(order.id)}
                                style={{
                                    backgroundColor: 'var(--surface-card)',
                                    borderRadius: '10px',
                                    padding: '16px',
                                    border: '1px solid var(--surface-border)',
                                    borderLeft: `4px solid ${statusColors.border}`,
                                    cursor: 'pointer',
                                    display: 'flex',
                                    flexDirection: 'column',
                                    justifyContent: 'space-between',
                                    transition: 'transform 0.15s ease, border-color 0.15s ease',
                                    boxShadow: '0 4px 12px rgba(0, 0, 0, 0.25)',
                                    overflow: 'hidden',
                                    boxSizing: 'border-box'
                                }}
                                onMouseEnter={e => e.currentTarget.style.borderColor = 'var(--color-accent)'}
                                onMouseLeave={e => e.currentTarget.style.borderColor = 'var(--surface-border)'}
                            >
                                <div>
                                    {/* Card Top: Order Reference & Badges */}
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '6px', flexWrap: 'wrap', marginBottom: '10px' }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                                            <h3 style={{ margin: 0, color: 'var(--color-accent, #FFB400)', fontSize: '16px', fontWeight: 800, whiteSpace: 'nowrap' }}>
                                                #{orderRef}
                                            </h3>
                                            <span style={{
                                                fontSize: '11px', fontWeight: 800, textTransform: 'uppercase',
                                                padding: '2px 8px', borderRadius: '4px',
                                                backgroundColor: statusColors.bg, color: statusColors.text,
                                                whiteSpace: 'nowrap'
                                            }}>
                                                {statusColors.label}
                                            </span>
                                        </div>

                                        <div style={{ display: 'flex', gap: '6px', alignItems: 'center', flexShrink: 0 }}>
                                            {order.orderType && (
                                                <span style={{
                                                    fontSize: '11px', fontWeight: 700, textTransform: 'uppercase',
                                                    padding: '2px 6px', borderRadius: '4px',
                                                    backgroundColor: 'var(--surface-elevated)', color: 'var(--text-secondary)',
                                                    border: '1px solid var(--surface-border)'
                                                }}>
                                                    {order.orderType === 'Delivery' ? '🛵 Delivery' : order.orderType === 'Dine-in' ? '🍽️ Dine-in' : '🛍️ Takeaway'}
                                                </span>
                                            )}
                                            <span style={{ color: 'var(--text-muted)', fontSize: '12px' }}>
                                                {formatDate(order.createdAt)}
                                            </span>
                                        </div>
                                    </div>

                                    {/* Customer / Service */}
                                    <div style={{ marginBottom: '10px' }}>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                                            <h4 style={{ margin: 0, color: 'var(--text-primary)', fontSize: '14px', fontWeight: 600 }}>
                                                {order.orderType === 'Dine-in'
                                                    ? `Table #${order.customer?.tableNumber || 'N/A'}`
                                                    : (order.customer?.name || 'Guest')}
                                            </h4>
                                            {order.customer?.phone && (
                                                <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                                                    <span style={{ color: 'var(--text-secondary)', fontSize: '12px' }}>
                                                        {order.customer.phone}
                                                    </span>
                                                    <a
                                                        href={formatPakistaniWhatsAppUrl(
                                                            order.customer.phone,
                                                            `Hi ${order.customer?.name || 'there'}! This is Fine Burger regarding your order #${orderRef}.`
                                                        )}
                                                        target="_blank"
                                                        rel="noreferrer"
                                                        onClick={e => e.stopPropagation()}
                                                        style={{
                                                            color: '#25D366',
                                                            fontSize: '11px',
                                                            textDecoration: 'none',
                                                            display: 'inline-flex',
                                                            alignItems: 'center',
                                                            justifyContent: 'center',
                                                            padding: '2px 4px',
                                                            backgroundColor: 'rgba(37, 211, 102, 0.12)',
                                                            border: '1px solid rgba(37, 211, 102, 0.3)',
                                                            borderRadius: '3px',
                                                            lineHeight: 1
                                                        }}
                                                        title="WhatsApp Customer"
                                                    >
                                                        💬
                                                    </a>
                                                </div>
                                            )}
                                        </div>

                                        {/* Waiter & Cashier Tags */}
                                        {((order.orderTaker || order.customer?.orderTaker) || (order.cashierName || order.cashSettledByCashierName)) && (
                                            <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '3px', display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                                                {(order.orderTaker || order.customer?.orderTaker) && (
                                                    <span style={{ color: '#10b981', fontWeight: 600 }}>
                                                        👨‍🍳 Waiter: {order.orderTaker || order.customer?.orderTaker}
                                                    </span>
                                                )}
                                                {(order.cashierName || order.cashSettledByCashierName) && (
                                                    <span>
                                                        🏷️ {order.cashierName || order.cashSettledByCashierName}
                                                    </span>
                                                )}
                                            </div>
                                        )}

                                        {order.assignedRiderName && (
                                            <div style={{
                                                display: 'flex', alignItems: 'center', gap: '6px',
                                                margin: '4px 0 0 0', color: '#10b981', fontSize: '12px', fontWeight: 600
                                            }}>
                                                <RidersIcon width={14} height={14} />
                                                <span>Rider: {order.assignedRiderName}</span>
                                            </div>
                                        )}
                                    </div>

                                    {/* Items List Preview */}
                                    <div style={{
                                        backgroundColor: 'var(--surface-elevated)',
                                        padding: '10px',
                                        borderRadius: '6px',
                                        marginBottom: '10px'
                                    }}>
                                        {(order.items || []).slice(0, 3).map((item, i) => (
                                            <div key={i} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px', marginBottom: '3px' }}>
                                                <span style={{ color: 'var(--text-primary)' }}>
                                                    <strong style={{ color: 'var(--color-accent)', marginRight: '6px' }}>{item.quantity}x</strong>
                                                    {item.name}
                                                </span>
                                                <span style={{ color: 'var(--text-secondary)' }}>Rs. {(item.unitPrice || item.price) * item.quantity}</span>
                                            </div>
                                        ))}
                                        {(order.items?.length || 0) > 3 && (
                                            <div style={{ color: 'var(--text-muted)', fontSize: '11px', marginTop: '4px' }}>
                                                +{order.items.length - 3} more items...
                                            </div>
                                        )}
                                    </div>

                                    {order.status === 'preparing' && order.preparingStartedAt && (
                                        <div style={{ marginBottom: '10px' }}>
                                            <CountdownTimer startTime={order.preparingStartedAt} />
                                        </div>
                                    )}
                                </div>

                                {/* Bottom Info & 1-Click Quick Actions */}
                                <div>
                                    <div style={{
                                        display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                                        paddingTop: '8px', borderTop: '1px solid var(--surface-border)'
                                    }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                            <span style={{ color: 'var(--text-secondary)', fontSize: '12px' }}>Total Amount</span>
                                            {!['delivered', 'cancelled'].includes(order.status) && (
                                                <button
                                                    type="button"
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        setPendingEditOrderId(order.id);
                                                    }}
                                                    style={{
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        gap: '4px',
                                                        padding: '2px 7px',
                                                        backgroundColor: 'rgba(59, 130, 246, 0.14)',
                                                        border: '1px solid rgba(59, 130, 246, 0.35)',
                                                        borderRadius: '4px',
                                                        color: '#93c5fd',
                                                        fontSize: '11px',
                                                        fontWeight: 700,
                                                        cursor: 'pointer'
                                                    }}
                                                    title="Owner Code Required to Edit Order"
                                                >
                                                    <EditIcon width={11} height={11} />
                                                    <span>Edit</span>
                                                </button>
                                            )}
                                            {order.editCount > 0 && (
                                                <span style={{
                                                    fontSize: '10px',
                                                    fontWeight: 700,
                                                    padding: '2px 6px',
                                                    borderRadius: '4px',
                                                    backgroundColor: 'rgba(255, 180, 0, 0.14)',
                                                    color: '#FFB400',
                                                    border: '1px solid rgba(255, 180, 0, 0.3)'
                                                }}>
                                                    Edited x{order.editCount}
                                                </span>
                                            )}
                                        </div>
                                        <span style={{ color: 'var(--color-accent)', fontWeight: 800, fontSize: '16px' }}>
                                            Rs. {order.total}
                                        </span>
                                    </div>

                                    {/* 1-Click Status Action Buttons */}
                                    <div className="card-quick-actions" onClick={e => e.stopPropagation()} style={{ marginTop: '10px' }}>
                                        {order.status === 'pending' && (
                                            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', width: '100%' }}>
                                                <div style={{ display: 'flex', gap: '6px', width: '100%' }}>
                                                    <button
                                                        className="btn-kds-mini confirm"
                                                        onClick={() => handleStatusUpdate(order.id, 'preparing')}
                                                        style={{ flex: 2, padding: '9px 10px', backgroundColor: '#3b82f6', color: '#fff', border: 'none', borderRadius: '4px', fontWeight: 700, cursor: 'pointer', fontSize: '12px', whiteSpace: 'nowrap' }}
                                                    >
                                                        Accept & Cook
                                                    </button>
                                                    <button
                                                        className="btn-kds-mini cancel"
                                                        onClick={() => setCancellingOrderId(order.id)}
                                                        style={{ flex: 1, padding: '9px 8px', backgroundColor: 'rgba(239,68,68,0.15)', color: '#ef4444', border: '1px solid #ef4444', borderRadius: '4px', fontWeight: 600, cursor: 'pointer', fontSize: '12px', whiteSpace: 'nowrap' }}
                                                    >
                                                        Cancel
                                                    </button>
                                                </div>
                                                <button
                                                    className="btn-kds-mini"
                                                    style={{
                                                        width: '100%',
                                                        padding: '8px 10px',
                                                        backgroundColor: 'rgba(255, 180, 0, 0.15)',
                                                        color: 'var(--color-accent, #FFB400)',
                                                        border: '1px solid rgba(255, 180, 0, 0.4)',
                                                        borderRadius: '4px',
                                                        cursor: 'pointer',
                                                        fontSize: '12px',
                                                        fontWeight: 700,
                                                        display: 'flex',
                                                        alignItems: 'center',
                                                        justifyContent: 'center',
                                                        gap: '6px'
                                                    }}
                                                    onClick={() => handlePrintKitchenToken(order)}
                                                    title="Print Kitchen Token (KOT)"
                                                >
                                                    <span>🎟️</span>
                                                    <span>Print Kitchen Token (KOT)</span>
                                                </button>
                                            </div>
                                        )}

                                        {order.status === 'preparing' && (
                                            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', width: '100%' }}>
                                                <button
                                                    className="btn-kds-mini ready"
                                                    onClick={() => handleStatusUpdate(order.id, 'ready')}
                                                    style={{ width: '100%', padding: '9px 12px', backgroundColor: '#8b5cf6', color: '#fff', border: 'none', borderRadius: '4px', fontWeight: 700, cursor: 'pointer', fontSize: '12px' }}
                                                >
                                                    ✨ Mark Food Ready
                                                </button>
                                                <button
                                                    className="btn-kds-mini"
                                                    style={{
                                                        width: '100%',
                                                        padding: '8px 10px',
                                                        backgroundColor: 'rgba(255, 180, 0, 0.15)',
                                                        color: 'var(--color-accent, #FFB400)',
                                                        border: '1px solid rgba(255, 180, 0, 0.4)',
                                                        borderRadius: '4px',
                                                        cursor: 'pointer',
                                                        fontSize: '12px',
                                                        fontWeight: 700,
                                                        display: 'flex',
                                                        alignItems: 'center',
                                                        justifyContent: 'center',
                                                        gap: '6px'
                                                    }}
                                                    onClick={() => handlePrintKitchenToken(order)}
                                                    title="Print Kitchen Token (KOT)"
                                                >
                                                    <span>🎟️</span>
                                                    <span>Print Token (KOT)</span>
                                                </button>
                                            </div>
                                        )}

                                        {order.status === 'ready' && (
                                            order.orderType === 'Delivery' ? (
                                                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', width: '100%' }}>
                                                    <select
                                                        value={order.assignedRiderId || ''}
                                                        onChange={(e) => {
                                                            const riderId = e.target.value;
                                                            if (!riderId) return;
                                                            const rider = riders.find(r => r.id === riderId);
                                                            if (rider) {
                                                                handleAssignRider(order.id, rider.id, rider.name);
                                                            }
                                                        }}
                                                        style={{
                                                            width: '100%',
                                                            padding: '8px 10px',
                                                            backgroundColor: 'var(--surface-elevated)',
                                                            border: '1px solid var(--surface-border)',
                                                            borderRadius: '4px',
                                                            color: '#fff',
                                                            fontSize: '11px',
                                                            fontWeight: 600,
                                                            cursor: 'pointer'
                                                        }}
                                                    >
                                                        <option value="">🛵 Assign Rider to Dispatch...</option>
                                                        {riders
                                                            .slice()
                                                            .sort((a, b) => (b.isOnline ? 1 : 0) - (a.isOnline ? 1 : 0))
                                                            .map(r => (
                                                                <option key={r.id} value={r.id}>
                                                                    {r.isOnline ? '🟢' : '⚪'} {r.name} {r.isOnline ? '(Online)' : '(Offline)'}
                                                                </option>
                                                            ))
                                                        }
                                                    </select>
                                                    <div style={{ display: 'flex', gap: '6px', width: '100%' }}>
                                                        <button
                                                            className="btn-kds-mini"
                                                            style={{ flex: 1, padding: '8px 10px', backgroundColor: 'rgba(255, 180, 0, 0.15)', color: 'var(--color-accent, #FFB400)', border: '1px solid rgba(255, 180, 0, 0.4)', borderRadius: '4px', cursor: 'pointer', fontSize: '11px', fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '4px' }}
                                                            onClick={() => handlePrintKitchenToken(order)}
                                                            title="Print Kitchen Token"
                                                        >
                                                            <span>🎟️</span>
                                                            <span>Token</span>
                                                        </button>
                                                        <button
                                                            className="btn-kds-mini deliver"
                                                            onClick={() => handleStatusUpdate(order.id, 'delivered')}
                                                            style={{ flex: 1, padding: '8px 10px', backgroundColor: '#10b981', color: '#000', border: 'none', borderRadius: '4px', fontWeight: 700, cursor: 'pointer', fontSize: '11px', whiteSpace: 'nowrap' }}
                                                            title="Direct deliver without courier"
                                                        >
                                                            ✓ Done
                                                        </button>
                                                    </div>
                                                </div>
                                            ) : (
                                                <div style={{ display: 'flex', gap: '6px', width: '100%' }}>
                                                    <button
                                                        className="btn-kds-mini deliver"
                                                        onClick={() => handleStatusUpdate(order.id, 'delivered')}
                                                        style={{ flex: 2, padding: '9px 12px', backgroundColor: '#10b981', color: '#000', border: 'none', borderRadius: '4px', fontWeight: 700, cursor: 'pointer', fontSize: '12px' }}
                                                    >
                                                        {order.orderType === 'Dine-in' ? '✓ Paid & Done' : '✓ Hand Over / Paid'}
                                                    </button>
                                                    <button
                                                        className="btn-kds-mini"
                                                        style={{ flex: 1, padding: '9px 10px', backgroundColor: 'rgba(255, 180, 0, 0.15)', color: 'var(--color-accent, #FFB400)', border: '1px solid rgba(255, 180, 0, 0.4)', borderRadius: '4px', cursor: 'pointer', fontSize: '12px', fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '4px', whiteSpace: 'nowrap' }}
                                                        onClick={() => handlePrintKitchenToken(order)}
                                                        title="Print Kitchen Token (KOT)"
                                                    >
                                                        <span>🎟️</span>
                                                        <span>Token</span>
                                                    </button>
                                                </div>
                                            )
                                        )}

                                        {order.status === 'out_for_delivery' && (
                                            <div style={{ display: 'flex', gap: '6px', width: '100%' }}>
                                                <button
                                                    className="btn-kds-mini deliver"
                                                    onClick={() => handleStatusUpdate(order.id, 'delivered')}
                                                    style={{ flex: 2, padding: '9px 12px', backgroundColor: '#10b981', color: '#000', border: 'none', borderRadius: '4px', fontWeight: 700, cursor: 'pointer', fontSize: '12px' }}
                                                >
                                                    ✓ Complete Order
                                                </button>
                                                <button
                                                    className="btn-kds-mini"
                                                    style={{ flex: 1, padding: '9px 10px', backgroundColor: 'rgba(255, 180, 0, 0.15)', color: 'var(--color-accent, #FFB400)', border: '1px solid rgba(255, 180, 0, 0.4)', borderRadius: '4px', cursor: 'pointer', fontSize: '12px', fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '4px', whiteSpace: 'nowrap' }}
                                                    onClick={() => handlePrintKitchenToken(order)}
                                                    title="Print Kitchen Token (KOT)"
                                                >
                                                    <span>🎟️</span>
                                                    <span>Token</span>
                                                </button>
                                            </div>
                                        )}

                                        {(order.status === 'delivered' || order.status === 'cancelled') && (
                                            <div style={{ display: 'flex', gap: '6px', width: '100%' }}>
                                                <button
                                                    className="btn-kds-mini"
                                                    style={{ flex: 1, padding: '8px 10px', backgroundColor: 'var(--surface-elevated)', color: 'var(--text-secondary)', border: '1px solid var(--surface-border)', borderRadius: '4px', cursor: 'pointer', fontSize: '12px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}
                                                    onClick={() => handlePrintReceipt(order)}
                                                    title="Print 80mm Full Customer Bill"
                                                >
                                                    <PrinterIcon width={14} height={14} />
                                                    <span>Print Bill</span>
                                                </button>
                                                <button
                                                    className="btn-kds-mini"
                                                    style={{ flex: 1, padding: '8px 10px', backgroundColor: 'rgba(255, 180, 0, 0.15)', color: 'var(--color-accent, #FFB400)', border: '1px solid rgba(255, 180, 0, 0.35)', borderRadius: '4px', cursor: 'pointer', fontSize: '12px', fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '4px' }}
                                                    onClick={() => handlePrintKitchenToken(order)}
                                                    title="Print Quick Kitchen / Patora Token"
                                                >
                                                    <span>🎟️</span>
                                                    <span>Token</span>
                                                </button>
                                            </div>
                                        )}
                                    </div>
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}

            {/* On-demand older orders loader (default: latest 50 orders) */}
            {!loading && ordersLimit !== null && orders.length >= ordersLimit && (
                <div style={{
                    display: 'flex',
                    justifyContent: 'center',
                    alignItems: 'center',
                    gap: '12px',
                    flexWrap: 'wrap',
                    padding: '18px',
                    marginTop: '16px',
                    backgroundColor: 'var(--surface-card)',
                    borderRadius: '10px',
                    border: '1px solid var(--surface-border)'
                }}>
                    <span style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>
                        Showing latest <strong>{orders.length}</strong> orders
                    </span>
                    <button
                        type="button"
                        onClick={() => setOrdersLimit((prev) => (prev || 50) + 50)}
                        className="btn btn-secondary"
                        style={{ padding: '7px 14px', fontSize: '13px', fontWeight: 600 }}
                    >
                        Load 50 More
                    </button>
                    <button
                        type="button"
                        onClick={() => setOrdersLimit(null)}
                        style={{
                            backgroundColor: 'rgba(255, 180, 0, 0.14)',
                            color: 'var(--color-accent, #FFB400)',
                            border: '1px solid rgba(255, 180, 0, 0.4)',
                            borderRadius: '6px',
                            padding: '7px 14px',
                            fontSize: '13px',
                            fontWeight: 700,
                            cursor: 'pointer'
                        }}
                    >
                        Load All Orders
                    </button>
                </div>
            )}

            {/* Order Details Modal */}
            <OrderDetailsModal
                order={selectedOrder}
                orderRef={selectedOrderRef}
                isOpen={!!selectedOrder}
                onClose={() => setSelectedOrderId(null)}
                onUpdateStatus={handleStatusUpdate}
                onPrint={(order) => handlePrintReceipt(order)}
                onPrintToken={(order) => handlePrintKitchenToken(order)}
                riders={riders}
                onAssignRider={handleAssignRider}
                onRequestCancel={(id) => setCancellingOrderId(id)}
                onEdit={(id) => setPendingEditOrderId(id)}
            />

            {/* Owner Authorization Modal (required every time before editing) */}
            <OwnerAuthModal
                isOpen={!!pendingEditOrder}
                orderRef={pendingEditOrderRef}
                onClose={() => setPendingEditOrderId(null)}
                onAuthorized={() => {
                    const targetId = pendingEditOrderId;
                    setPendingEditOrderId(null);
                    setEditingOrderId(targetId);
                }}
            />

            {/* Edit Order Modal */}
            <EditOrderModal
                order={editingOrder}
                orderRef={editingOrderRef}
                isOpen={!!editingOrder}
                onClose={() => setEditingOrderId(null)}
                onSave={handleSaveOrderEdit}
            />

            {/* Accessible Confirmation Modal for Cancellation */}
            <ConfirmModal
                isOpen={!!cancellingOrderId}
                title="Cancel Order"
                message="Are you sure you want to cancel this order? This action will void the kitchen ticket and restore inventory."
                confirmText="Yes, Cancel Order"
                cancelText="Keep Order"
                isDanger={true}
                onConfirm={confirmCancelOrder}
                onCancel={() => setCancellingOrderId(null)}
            />

            {/* Low Stock Warning Modal Popup */}
            {showLowStockModal && lowStockInventory.length > 0 && (
                <div style={{
                    position: 'fixed',
                    top: 0,
                    left: 0,
                    right: 0,
                    bottom: 0,
                    backgroundColor: 'rgba(0, 0, 0, 0.75)',
                    backdropFilter: 'blur(4px)',
                    zIndex: 9999,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    padding: '20px'
                }}>
                    <div style={{
                        backgroundColor: 'var(--surface-card, #1a1e28)',
                        border: '1px solid #ef4444',
                        borderRadius: '12px',
                        width: '100%',
                        maxWidth: '520px',
                        boxShadow: '0 20px 40px rgba(0,0,0,0.5)',
                        overflow: 'hidden'
                    }}>
                        <div style={{
                            backgroundColor: 'rgba(239, 68, 68, 0.15)',
                            padding: '16px 20px',
                            borderBottom: '1px solid rgba(239, 68, 68, 0.3)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between'
                        }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                <span style={{ fontSize: '24px' }}>🚨</span>
                                <div>
                                    <h3 style={{ margin: 0, color: '#ef4444', fontSize: '16px', fontWeight: 800 }}>
                                        Kitchen Inventory Low Stock Alert
                                    </h3>
                                    <p style={{ margin: '2px 0 0', fontSize: '12px', color: 'var(--text-secondary)' }}>
                                        The following ingredients are low or out of stock!
                                    </p>
                                </div>
                            </div>
                            <button
                                onClick={handleDismissLowStockModal}
                                style={{ background: 'none', border: 'none', color: 'var(--text-muted)', fontSize: '20px', cursor: 'pointer' }}
                            >
                                ✕
                            </button>
                        </div>

                        <div style={{ maxHeight: '360px', overflowY: 'auto', padding: '16px 20px' }}>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                                {lowStockInventory.map((item) => {
                                    const isOut = (Number(item.stockLevel) || 0) <= 0;
                                    return (
                                        <div key={item.id} style={{
                                            display: 'flex',
                                            justifyContent: 'space-between',
                                            alignItems: 'center',
                                            padding: '10px 14px',
                                            borderRadius: '8px',
                                            backgroundColor: isOut ? 'rgba(239, 68, 68, 0.12)' : 'var(--surface-elevated, #242936)',
                                            border: isOut ? '1px solid rgba(239, 68, 68, 0.4)' : '1px solid var(--surface-border)'
                                        }}>
                                            <div>
                                                <div style={{ fontWeight: 700, fontSize: '14px', color: 'var(--text-primary)' }}>
                                                    {item.name}
                                                </div>
                                                <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '2px' }}>
                                                    Category: {item.category || 'Supplies'} · Min Threshold: {item.lowStockThreshold || 10} {item.unit || 'pcs'}
                                                </div>
                                            </div>
                                            <div style={{ textAlign: 'right' }}>
                                                <span style={{
                                                    display: 'inline-block',
                                                    padding: '4px 8px',
                                                    borderRadius: '4px',
                                                    fontSize: '12px',
                                                    fontWeight: 800,
                                                    backgroundColor: isOut ? '#ef4444' : '#f59e0b',
                                                    color: isOut ? '#fff' : '#000'
                                                }}>
                                                    {isOut ? 'OUT OF STOCK' : `${item.stockLevel} ${item.unit || 'pcs'} left`}
                                                </span>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>

                        <div style={{
                            padding: '14px 20px',
                            borderTop: '1px solid var(--surface-border)',
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            backgroundColor: 'var(--surface-elevated, #242936)'
                        }}>
                            <button
                                type="button"
                                onClick={handleDismissLowStockModal}
                                style={{
                                    background: 'transparent',
                                    border: '1px solid var(--surface-border)',
                                    color: 'var(--text-secondary)',
                                    padding: '8px 14px',
                                    borderRadius: '6px',
                                    cursor: 'pointer',
                                    fontSize: '13px'
                                }}
                            >
                                Dismiss for Now
                            </button>
                            <Link
                                to="/inventory"
                                onClick={handleDismissLowStockModal}
                                style={{
                                    backgroundColor: 'var(--color-accent, #FFB400)',
                                    color: '#000',
                                    padding: '8px 16px',
                                    borderRadius: '6px',
                                    fontWeight: 700,
                                    fontSize: '13px',
                                    textDecoration: 'none',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '6px'
                                }}
                            >
                                <span>Manage Inventory & Restock</span>
                                <span>➔</span>
                            </Link>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default OrderManager;