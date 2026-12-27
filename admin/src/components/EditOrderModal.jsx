import React, { useState, useEffect, useMemo } from 'react';
import { CloseIcon, PlusIcon, TrashIcon, SearchIcon } from './Icons';
import { getMenuItems } from '../services/firebase';

const EditOrderModal = ({ order, orderRef, isOpen, onClose, onSave }) => {
    const [editReason, setEditReason] = useState('');
    const [items, setItems] = useState([]);
    const [discount, setDiscount] = useState(0);

    const [menuItems, setMenuItems] = useState([]);
    const [menuLoading, setMenuLoading] = useState(false);
    const [menuSearch, setMenuSearch] = useState('');
    const [selectedMenuItem, setSelectedMenuItem] = useState(null);
    const [selectedVariations, setSelectedVariations] = useState({});
    const [saving, setSaving] = useState(false);
    const [errorMsg, setErrorMsg] = useState('');

    useEffect(() => {
        if (!isOpen || !order) return;

        setEditReason('');
        setItems(
            (order.items || []).map((item) => ({
                ...item,
                quantity: Number(item.quantity) || 1,
                unitPrice: Number(item.unitPrice ?? item.price) || 0,
                price: Number(item.unitPrice ?? item.price) || 0,
            }))
        );
        setDiscount(Number(order.discount) || 0);
        setMenuSearch('');
        setSelectedMenuItem(null);
        setSelectedVariations({});
        setErrorMsg('');

        let cancelled = false;
        const loadMenu = async () => {
            setMenuLoading(true);
            try {
                const list = await getMenuItems();
                if (!cancelled) {
                    setMenuItems(Array.isArray(list) ? list : []);
                }
            } catch (err) {
                console.error('Failed to load menu items for order edit:', err);
            } finally {
                if (!cancelled) setMenuLoading(false);
            }
        };
        loadMenu();

        return () => {
            cancelled = true;
        };
    }, [isOpen, order?.id]);

    const filteredMenu = useMemo(() => {
        const q = menuSearch.trim().toLowerCase();
        if (!q) return menuItems.slice(0, 12);
        return menuItems
            .filter((m) => (m.name || '').toLowerCase().includes(q) || (m.category || '').toLowerCase().includes(q))
            .slice(0, 15);
    }, [menuItems, menuSearch]);

    const subtotal = useMemo(() => {
        return items.reduce((sum, item) => {
            const price = Number(item.unitPrice ?? item.price) || 0;
            const qty = Number(item.quantity) || 0;
            return sum + price * qty;
        }, 0);
    }, [items]);

    const deliveryFee = order?.orderType === 'Delivery' ? Math.max(0, Number(order?.deliveryFee) || 0) : 0;
    const effectiveDiscount = Math.min(subtotal, Math.max(0, Number(discount) || 0));
    const total = Math.max(0, subtotal - effectiveDiscount + deliveryFee);

    if (!isOpen || !order) return null;

    const isLocked = order.status === 'delivered' || order.status === 'cancelled';

    const handleSelectMenuItem = (menuItem) => {
        const hasVariations = Array.isArray(menuItem.variations) && menuItem.variations.length > 0;
        if (!hasVariations) {
            addItemToOrder(menuItem, {});
            return;
        }
        const defaults = {};
        menuItem.variations.forEach((v) => {
            if (v.name && Array.isArray(v.options) && v.options.length > 0) {
                defaults[v.name] = v.options[0];
            }
        });
        setSelectedMenuItem(menuItem);
        setSelectedVariations(defaults);
    };

    const addItemToOrder = (menuItem, variationsObj) => {
        const price = Number(menuItem.price) || 0;
        const varKey = JSON.stringify(variationsObj || {});

        setItems((prev) => {
            const existingIdx = prev.findIndex(
                (it) => it.id === menuItem.id && JSON.stringify(it.selectedVariations || {}) === varKey
            );
            if (existingIdx >= 0) {
                const updated = [...prev];
                updated[existingIdx] = {
                    ...updated[existingIdx],
                    quantity: (Number(updated[existingIdx].quantity) || 1) + 1,
                };
                return updated;
            }
            return [
                ...prev,
                {
                    id: menuItem.id,
                    name: menuItem.name,
                    price,
                    unitPrice: price,
                    quantity: 1,
                    selectedVariations: variationsObj || {},
                    image: menuItem.image || '',
                },
            ];
        });

        setSelectedMenuItem(null);
        setSelectedVariations({});
        setMenuSearch('');
    };

    const handleQtyChange = (idx, nextQty) => {
        const parsed = parseInt(nextQty, 10);
        if (isNaN(parsed) || parsed < 1) return;
        setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, quantity: parsed } : it)));
    };

    const handleRemoveItem = (idx) => {
        setItems((prev) => prev.filter((_, i) => i !== idx));
    };

    const executeSave = async (printUpdatedKot = false) => {
        setErrorMsg('');

        if (isLocked) {
            setErrorMsg('This order has already been completed or cancelled and can no longer be edited.');
            return;
        }
        if (items.length === 0) {
            setErrorMsg('Order must contain at least one item.');
            return;
        }

        setSaving(true);
        try {
            const payload = {
                orderType: order.orderType || 'Dine-in',
                paymentMethod: order.paymentMethod || 'Cash',
                orderTaker: order.orderTaker || order.customer?.orderTaker || '',
                notes: order.notes || '',
                editReason: editReason.trim(),
                items: items.map((it) => ({
                    ...it,
                    quantity: Number(it.quantity) || 1,
                    unitPrice: Number(it.unitPrice ?? it.price) || 0,
                    price: Number(it.unitPrice ?? it.price) || 0,
                })),
                subtotal,
                discount: effectiveDiscount,
                deliveryFee,
                total,
                customer: order.customer || {},
            };

            const res = await onSave(order.id, payload, {
                printUpdatedKot,
                previousItems: order.items || []
            });
            if (res?.success) {
                onClose();
            } else {
                setErrorMsg(res?.error || 'Failed to update order.');
            }
        } catch (err) {
            setErrorMsg(err.message || 'Failed to update order.');
        } finally {
            setSaving(false);
        }
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        await executeSave(true);
    };

    const inputStyle = {
        width: '100%',
        padding: '9px 12px',
        backgroundColor: 'var(--surface-card, #14171f)',
        border: '1px solid var(--surface-border, rgba(255,255,255,0.12))',
        borderRadius: '6px',
        color: '#fff',
        fontSize: '13px',
        boxSizing: 'border-box',
    };

    const labelStyle = {
        display: 'block',
        fontSize: '11px',
        fontWeight: 600,
        color: 'var(--text-secondary, #94a3b8)',
        marginBottom: '4px',
        textTransform: 'uppercase',
        letterSpacing: '0.4px',
    };

    const customerSummary =
        order.orderType === 'Dine-in'
            ? `Dine-in • Table #${order.customer?.tableNumber || 'N/A'}`
            : `${order.orderType || 'Order'} • ${order.customer?.name || 'Guest'}`;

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
                zIndex: 2100,
                display: 'flex',
                justifyContent: 'center',
                alignItems: 'center',
                padding: '16px',
                backdropFilter: 'blur(6px)',
            }}
        >
            <div
                className="modal-content"
                onClick={(e) => e.stopPropagation()}
                style={{
                    backgroundColor: 'var(--surface-card, #14171f)',
                    borderRadius: '14px',
                    width: '96%',
                    maxWidth: '680px',
                    maxHeight: '90vh',
                    overflowY: 'auto',
                    border: '1px solid var(--surface-border, rgba(255,255,255,0.12))',
                    boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.85)',
                }}
            >
                <form onSubmit={handleSubmit} style={{ padding: '22px' }}>
                    {/* Header */}
                    <div
                        style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'flex-start',
                            borderBottom: '1px solid var(--surface-border)',
                            paddingBottom: '12px',
                            marginBottom: '16px',
                        }}
                    >
                        <div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                                <h2 style={{ margin: 0, fontSize: '20px', fontWeight: 800, color: '#fff' }}>
                                    Edit Order #{orderRef}
                                </h2>
                                <span
                                    style={{
                                        padding: '3px 9px',
                                        borderRadius: '5px',
                                        fontSize: '11px',
                                        fontWeight: 700,
                                        backgroundColor: 'var(--surface-elevated, #1d222d)',
                                        color: 'var(--color-accent, #FFB400)',
                                        border: '1px solid rgba(255, 180, 0, 0.25)',
                                    }}
                                >
                                    {customerSummary}
                                </span>
                            </div>
                            <div style={{ fontSize: '12px', color: 'var(--text-muted, #64748b)', marginTop: '4px' }}>
                                Add/remove items, update quantities, or adjust discount. Item prices stay locked to menu rates.
                            </div>
                        </div>
                        <button
                            type="button"
                            onClick={onClose}
                            style={{
                                background: 'none',
                                border: 'none',
                                color: 'var(--text-secondary)',
                                cursor: 'pointer',
                                padding: '6px',
                            }}
                            aria-label="Close edit modal"
                        >
                            <CloseIcon width={22} height={22} />
                        </button>
                    </div>

                    {errorMsg && (
                        <div
                            style={{
                                backgroundColor: 'rgba(239, 68, 68, 0.15)',
                                border: '1px solid rgba(239, 68, 68, 0.4)',
                                color: '#fca5a5',
                                padding: '10px 14px',
                                borderRadius: '8px',
                                fontSize: '13px',
                                marginBottom: '14px',
                            }}
                        >
                            {errorMsg}
                        </div>
                    )}

                    {/* Items Section */}
                    <div
                        style={{
                            backgroundColor: 'var(--surface-elevated, #1d222d)',
                            padding: '14px',
                            borderRadius: '10px',
                            marginBottom: '14px',
                        }}
                    >
                        <h3
                            style={{
                                fontSize: '12px',
                                color: 'var(--color-accent, #FFB400)',
                                margin: '0 0 10px 0',
                                textTransform: 'uppercase',
                                letterSpacing: '0.5px',
                            }}
                        >
                            Order Items ({items.length})
                        </h3>

                        {/* Add Menu Item Search */}
                        <div style={{ marginBottom: '12px', position: 'relative' }}>
                            <div style={{ position: 'relative' }}>
                                <SearchIcon
                                    width={15}
                                    height={15}
                                    style={{
                                        position: 'absolute',
                                        left: '11px',
                                        top: '50%',
                                        transform: 'translateY(-50%)',
                                        color: 'var(--text-muted)',
                                    }}
                                />
                                <input
                                    type="text"
                                    value={menuSearch}
                                    onChange={(e) => setMenuSearch(e.target.value)}
                                    placeholder={menuLoading ? 'Loading menu items...' : 'Search menu to add an item...'}
                                    style={{ ...inputStyle, paddingLeft: '34px' }}
                                />
                            </div>

                            {menuSearch.trim() && (
                                <div
                                    style={{
                                        marginTop: '6px',
                                        maxHeight: '170px',
                                        overflowY: 'auto',
                                        backgroundColor: 'var(--surface-card, #14171f)',
                                        border: '1px solid var(--surface-border)',
                                        borderRadius: '8px',
                                        padding: '4px',
                                    }}
                                >
                                    {filteredMenu.length === 0 ? (
                                        <div style={{ padding: '10px', fontSize: '12px', color: 'var(--text-muted)' }}>
                                            No matching menu items found.
                                        </div>
                                    ) : (
                                        filteredMenu.map((m) => (
                                            <button
                                                key={m.id}
                                                type="button"
                                                onClick={() => handleSelectMenuItem(m)}
                                                style={{
                                                    width: '100%',
                                                    display: 'flex',
                                                    justifyContent: 'space-between',
                                                    alignItems: 'center',
                                                    padding: '8px 10px',
                                                    background: 'transparent',
                                                    border: 'none',
                                                    borderRadius: '6px',
                                                    color: '#fff',
                                                    cursor: 'pointer',
                                                    textAlign: 'left',
                                                    fontSize: '13px',
                                                }}
                                                onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = 'rgba(255,255,255,0.06)')}
                                                onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
                                            >
                                                <span>
                                                    <strong>{m.name}</strong>
                                                    {m.category && (
                                                        <span style={{ color: 'var(--text-muted)', fontSize: '11px', marginLeft: '8px' }}>
                                                            {m.category}
                                                        </span>
                                                    )}
                                                </span>
                                                <span style={{ color: 'var(--color-accent)', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                                                    Rs. {m.price}
                                                    <PlusIcon width={14} height={14} />
                                                </span>
                                            </button>
                                        ))
                                    )}
                                </div>
                            )}

                            {/* Variation Picker */}
                            {selectedMenuItem && (
                                <div
                                    style={{
                                        marginTop: '10px',
                                        padding: '12px',
                                        backgroundColor: 'rgba(255, 180, 0, 0.08)',
                                        border: '1px solid rgba(255, 180, 0, 0.35)',
                                        borderRadius: '8px',
                                    }}
                                >
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                                        <strong style={{ color: '#fff', fontSize: '13px' }}>
                                            Select options for {selectedMenuItem.name}
                                        </strong>
                                        <button
                                            type="button"
                                            onClick={() => setSelectedMenuItem(null)}
                                            style={{ background: 'none', border: 'none', color: 'var(--text-secondary)', cursor: 'pointer', fontSize: '12px' }}
                                        >
                                            Cancel
                                        </button>
                                    </div>
                                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', marginBottom: '10px' }}>
                                        {selectedMenuItem.variations.map((v, vi) => (
                                            <div key={vi} style={{ minWidth: '140px' }}>
                                                <label style={labelStyle}>{v.name}</label>
                                                <select
                                                    value={selectedVariations[v.name] || ''}
                                                    onChange={(e) =>
                                                        setSelectedVariations((prev) => ({
                                                            ...prev,
                                                            [v.name]: e.target.value,
                                                        }))
                                                    }
                                                    style={inputStyle}
                                                >
                                                    {(v.options || []).map((opt, oi) => (
                                                        <option key={oi} value={opt}>
                                                            {opt}
                                                        </option>
                                                    ))}
                                                </select>
                                            </div>
                                        ))}
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => addItemToOrder(selectedMenuItem, selectedVariations)}
                                        style={{
                                            backgroundColor: 'var(--color-accent, #FFB400)',
                                            color: '#000',
                                            border: 'none',
                                            borderRadius: '6px',
                                            padding: '7px 14px',
                                            fontWeight: 700,
                                            fontSize: '12px',
                                            cursor: 'pointer',
                                        }}
                                    >
                                        + Add to Order
                                    </button>
                                </div>
                            )}
                        </div>

                        {/* Current Items List (Read-only unit price) */}
                        {items.length === 0 ? (
                            <div style={{ padding: '16px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '13px' }}>
                                No items in this order. Search above to add items.
                            </div>
                        ) : (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                                {items.map((item, idx) => {
                                    const unitPrice = Number(item.unitPrice ?? item.price) || 0;
                                    const qty = Number(item.quantity) || 1;
                                    const lineTotal = unitPrice * qty;
                                    const varText =
                                        item.selectedVariations && Object.values(item.selectedVariations).length > 0
                                            ? Object.values(item.selectedVariations).join(', ')
                                            : '';

                                    return (
                                        <div
                                            key={`${item.id || item.name}-${idx}`}
                                            style={{
                                                display: 'flex',
                                                flexWrap: 'wrap',
                                                justifyContent: 'space-between',
                                                alignItems: 'center',
                                                gap: '10px',
                                                backgroundColor: 'var(--surface-card, #14171f)',
                                                padding: '10px 12px',
                                                borderRadius: '8px',
                                                border: '1px solid rgba(255,255,255,0.06)',
                                            }}
                                        >
                                            <div style={{ flex: '1 1 180px' }}>
                                                <div style={{ color: '#fff', fontWeight: 600, fontSize: '13px' }}>{item.name}</div>
                                                {varText && (
                                                    <div style={{ color: 'var(--text-muted)', fontSize: '11px', marginTop: '2px' }}>
                                                        {varText}
                                                    </div>
                                                )}
                                                <div style={{ color: 'var(--text-secondary)', fontSize: '11px', marginTop: '2px' }}>
                                                    Rs. {unitPrice} each
                                                </div>
                                            </div>

                                            {/* Quantity Stepper */}
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                                                <button
                                                    type="button"
                                                    onClick={() => handleQtyChange(idx, qty - 1)}
                                                    disabled={qty <= 1}
                                                    style={{
                                                        width: '28px',
                                                        height: '28px',
                                                        borderRadius: '6px',
                                                        border: '1px solid var(--surface-border)',
                                                        backgroundColor: 'var(--surface-elevated)',
                                                        color: '#fff',
                                                        cursor: qty <= 1 ? 'not-allowed' : 'pointer',
                                                        opacity: qty <= 1 ? 0.4 : 1,
                                                        fontWeight: 700,
                                                    }}
                                                >
                                                    -
                                                </button>
                                                <input
                                                    type="number"
                                                    min="1"
                                                    value={qty}
                                                    onChange={(e) => handleQtyChange(idx, e.target.value)}
                                                    style={{ ...inputStyle, width: '48px', padding: '5px 4px', textAlign: 'center' }}
                                                />
                                                <button
                                                    type="button"
                                                    onClick={() => handleQtyChange(idx, qty + 1)}
                                                    style={{
                                                        width: '28px',
                                                        height: '28px',
                                                        borderRadius: '6px',
                                                        border: '1px solid var(--surface-border)',
                                                        backgroundColor: 'var(--surface-elevated)',
                                                        color: '#fff',
                                                        cursor: 'pointer',
                                                        fontWeight: 700,
                                                    }}
                                                >
                                                    +
                                                </button>
                                            </div>

                                            {/* Line Total + Remove */}
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                                <div style={{ minWidth: '72px', textAlign: 'right', color: 'var(--color-accent)', fontWeight: 700, fontSize: '13px' }}>
                                                    Rs. {lineTotal}
                                                </div>
                                                <button
                                                    type="button"
                                                    onClick={() => handleRemoveItem(idx)}
                                                    style={{
                                                        background: 'rgba(239, 68, 68, 0.12)',
                                                        border: '1px solid rgba(239, 68, 68, 0.3)',
                                                        color: '#ef4444',
                                                        borderRadius: '6px',
                                                        padding: '6px',
                                                        cursor: 'pointer',
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                    }}
                                                    title="Remove item"
                                                >
                                                    <TrashIcon width={14} height={14} />
                                                </button>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </div>

                    {/* Totals & Discount */}
                    <div
                        style={{
                            backgroundColor: 'var(--surface-elevated, #1d222d)',
                            padding: '14px',
                            borderRadius: '10px',
                            marginBottom: '14px',
                            display: 'grid',
                            gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
                            gap: '12px',
                            alignItems: 'end',
                        }}
                    >
                        <div>
                            <label style={labelStyle}>Items Subtotal</label>
                            <div style={{ fontSize: '16px', fontWeight: 700, color: '#fff', padding: '7px 0' }}>
                                Rs. {subtotal}
                            </div>
                        </div>

                        <div>
                            <label style={labelStyle}>Discount (Rs.)</label>
                            <input
                                type="number"
                                min="0"
                                max={subtotal}
                                value={discount}
                                onChange={(e) => setDiscount(e.target.value)}
                                style={inputStyle}
                            />
                        </div>

                        {deliveryFee > 0 && (
                            <div>
                                <label style={labelStyle}>Delivery Fee</label>
                                <div style={{ fontSize: '15px', fontWeight: 600, color: 'var(--text-secondary)', padding: '7px 0' }}>
                                    Rs. {deliveryFee}
                                </div>
                            </div>
                        )}

                        <div style={{ textAlign: 'right' }}>
                            <label style={labelStyle}>Updated Total</label>
                            <div style={{ fontSize: '20px', fontWeight: 800, color: 'var(--color-accent, #FFB400)', padding: '3px 0' }}>
                                Rs. {total}
                            </div>
                        </div>
                    </div>

                    {/* Optional Audit Reason */}
                    <div style={{ marginBottom: '16px' }}>
                        <label style={labelStyle}>Reason for Edit (Optional — Audit Log)</label>
                        <input
                            type="text"
                            value={editReason}
                            onChange={(e) => setEditReason(e.target.value)}
                            placeholder="e.g. Customer added drink / changed item"
                            style={inputStyle}
                        />
                    </div>

                    {/* Footer Actions */}
                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', flexWrap: 'wrap' }}>
                        <button
                            type="button"
                            onClick={onClose}
                            className="btn btn-secondary"
                            style={{ padding: '10px 16px', fontSize: '13px' }}
                            disabled={saving}
                        >
                            Cancel
                        </button>
                        <button
                            type="button"
                            onClick={() => executeSave(false)}
                            disabled={saving || items.length === 0 || isLocked}
                            style={{
                                backgroundColor: 'rgba(59, 130, 246, 0.16)',
                                color: '#93c5fd',
                                border: '1px solid rgba(59, 130, 246, 0.45)',
                                borderRadius: '8px',
                                padding: '10px 16px',
                                fontWeight: 700,
                                fontSize: '13px',
                                cursor: saving || items.length === 0 || isLocked ? 'not-allowed' : 'pointer',
                                opacity: saving || items.length === 0 || isLocked ? 0.55 : 1,
                            }}
                        >
                            {saving ? 'Saving...' : 'Save Only'}
                        </button>
                        <button
                            type="submit"
                            disabled={saving || items.length === 0 || isLocked}
                            style={{
                                backgroundColor: 'var(--color-accent, #FFB400)',
                                color: '#000',
                                border: 'none',
                                borderRadius: '8px',
                                padding: '10px 20px',
                                fontWeight: 800,
                                fontSize: '13px',
                                cursor: saving || items.length === 0 || isLocked ? 'not-allowed' : 'pointer',
                                opacity: saving || items.length === 0 || isLocked ? 0.6 : 1,
                            }}
                        >
                            {isLocked ? 'Order Completed (Locked)' : saving ? 'Saving...' : '🎟️ Save & Print Updated KOT'}
                        </button>
                    </div>
                </form>
            </div>
        </div>
    );
};

export default EditOrderModal;
